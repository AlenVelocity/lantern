import { Color, FogExp2, Mesh, MeshBasicMaterial, PlaneGeometry, Vector3 } from 'three'
import { World, Wind, meadow, foliageMaterial } from '../src/index.js'

const world = new World({
  canvas: document.querySelector('canvas')!,
  start: { position: [0, 0, 5], pitch: -0.12 },
})
const wind = new Wind()
const slider = document.querySelector('input')!
if (matchMedia('(prefers-reduced-motion: reduce)').matches) slider.value = '0'
slider.oninput = () => wind.velocity.value.set(slider.valueAsNumber, 0)
wind.velocity.value.set(slider.valueAsNumber, 0)
world.scene.background = new Color('#ffdbaa')
world.scene.fog = new FogExp2('#ffdbaa', 0.067)
world.pipeline.shafts.value = 0
const grass = foliageMaterial({
  wind,
  base: 0x294127,
  tip: 0xffdb79,
  bend: 0.28,
  lightDirection: new Vector3(-0.4, 0.23, -1),
})
function ground(x: number, z: number) {
  return Math.sin(x * 0.31 + z * 0.4) * 0.55 + Math.cos(z * 0.71) * 0.23
}
const surface = new PlaneGeometry(56, 42, 150, 120).rotateX(-Math.PI / 2).translate(0, 0, -10)
const p = surface.attributes.position
for (let i = 0; i < p.count; i++) p.setY(i, ground(p.getX(i), p.getZ(i)) - 0.04)
world.scene.add(new Mesh(surface, new MeshBasicMaterial({ color: 0x35411d })))
for (let i = -3; i <= 3; i++)
  for (let j = -3; j <= 0; j++) {
    const patch = meadow(grass, {
      width: 8,
      depth: 8,
      count: 5000,
      seed: 101 + i + j * 7,
      ground: (x, z) => ground(x + i * 8, z + j * 8),
    })
    patch.position.set(i * 8, 0, j * 8)
    world.scene.add(patch)
  }
world.onFrame = (dt) => wind.advance(dt)
world.start()
window.addEventListener('pagehide', (event) => {
  if (!event.persisted) world.dispose()
})
