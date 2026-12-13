import { Group, InstancedMesh, Vector3 } from 'three'
import { World, Wind, meadow, foliageMaterial, foliagePatch, seeded } from '../src/index.js'
import { oats, poppy } from './ridge-textures.js'
import { ground, ridge } from './ridge.js'

const world = new World({
  canvas: document.querySelector('canvas')!,
  start: { position: [0, ground(0, 5), 5], pitch: -0.055, ground },
  fov: 49,
})
// Keep the comparison still, with the lamp in frame even on a portrait display.
world.controls.enabled = false
world.beforeRender = (_, __, camera) => {
  camera.rotation.y = Math.max(0, 0.39 - camera.aspect * 0.32)
}
world.pipeline.shafts.value = 0
ridge(world.scene)

const wind = new Wind()
const field = new Group()
world.scene.add(field)
const lightDirection = new Vector3(0.32, 0.14, -1)
const grass = foliageMaterial({
  wind,
  base: 0x10221c,
  tip: 0x996024,
  bend: 0.16,
  lightDirection,
})
for (let i = -3; i <= 3; i++)
  for (let j = -3; j <= 0; j++) {
    const patch = meadow(grass, {
      width: 8,
      depth: 8,
      count: 6700,
      bladeWidth: 0.026,
      height: 0.48,
      seed: 101 + i + j * 7,
      ground: (x, z) => ground(x + i * 8, z + j * 8),
    })
    patch.position.set(i * 8, 0, j * 8)
    field.add(patch)
  }
// Taller plants use a cutout and their own bend, but share the same gusts.
const ears = foliageMaterial({
  wind,
  map: oats(),
  lightDirection,
  base: 0x372011,
  tip: 0xe3ab62,
  bend: 0.26,
  cutoff: 0.22,
})
const random = seeded(26)
const scale = new Vector3()
field.add(
  foliagePatch(
    1950,
    ears,
    (_, m, c) => {
      const x = (random() - 0.5) * 24,
        z = 4 - random() * 14
      const h = 0.63 + 0.32 * random() + 0.16 * Math.sin(x * 2 + z)
      m.makeRotationY((random() - 0.5) * 2.5).scale(scale.set(0.195, h, 1))
      // Lean the tip without tilting the root.
      m.elements[4] += (random() - 0.5) * 0.38
      m.setPosition(x, ground(x, z) - 0.02, z)
      c.setScalar(0.18 + 0.68 * random())
    },
    4,
  ),
)
const petals = foliageMaterial({
  wind,
  map: poppy(),
  lightDirection,
  base: 0x556633,
  tip: 0xffffff,
  bend: 0.185,
  cutoff: 0.35,
})
field.add(
  foliagePatch(
    420,
    petals,
    (_, m, c) => {
      const x = (random() - 0.5) * 15,
        z = 3.7 - random() * 9
      const h = 0.39 + 0.34 * random() + 0.18 * Math.sin(x * 1.7 + z)
      m.makeRotationY((random() - 0.5) * 1.9).scale(scale.set(0.14, h, 1))
      m.elements[4] += (random() - 0.5) * 0.32
      m.setPosition(x, ground(x, z) - 0.016, z)
      c.setScalar(0.45 + random() * 0.7)
    },
    4,
  ),
)
const slider = document.querySelector<HTMLInputElement>('#wind')!
const plants = document.querySelector<HTMLInputElement>('#field')!
const focus = document.querySelector<HTMLSelectElement>('#focus')!
if (matchMedia('(prefers-reduced-motion: reduce)').matches) slider.value = '0'
function update() {
  field.visible = plants.checked
  slider.disabled = !plants.checked
  wind.velocity.value.set(slider.valueAsNumber, 0)
  if (focus.value === 'lamp') world.pipeline.setFocusRange(3.4, 12)
  else world.pipeline.setFocusRange(0.53, 1.56)
  world.pipeline.closeUp.value = focus.value === 'off' ? 0 : 1
}
for (const input of [slider, plants, focus]) input.oninput = update
update()
world.onFrame = (dt) => wind.advance(dt)
// World releases shared geometry and materials. Also release the instance buffers.
world.onDispose = () => {
  for (const patch of field.children) if (patch instanceof InstancedMesh) patch.dispose()
}
world.start()
window.addEventListener('pagehide', (event) => {
  if (!event.persisted) world.dispose()
})
