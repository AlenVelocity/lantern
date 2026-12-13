import { BoxGeometry, Color, Euler, ShaderMaterial, TorusGeometry } from 'three'
import { Batch, lightGLSL, World } from '../src/index.js'

const world = new World({
  canvas: document.querySelector('canvas')!,
  start: { position: [1.6, 0, 5.4], yaw: 0.29, pitch: 0.035 },
  light: { direction: [-1, 1.15, 0.55], span: 20, color: [2.2, 1.85, 1.5] },
})
world.scene.background = new Color('#b9e4f9')

function finish(tint: Color) {
  return new ShaderMaterial({
    vertexColors: true,
    uniforms: { ...world.light.uniforms, tint: { value: tint } },
    vertexShader: `
      varying vec3 p, n, paint;
      void main(){
        p = (modelMatrix * vec4(position, 1.)).xyz;
        n = mat3(modelMatrix) * normal;
        paint = color;
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
      }`,
    fragmentShader:
      lightGLSL +
      `
      varying vec3 p, n, paint;
      uniform vec3 tint;
      void main(){
        vec3 N = normalize(n), H = normalize(sun + normalize(cameraPosition - p));
        vec3 direct = sunlight * visibility(p, N) * max(0., dot(N, sun));
        vec3 lit = paint * tint * (irradiance(p, N) + direct);
        gl_FragColor = vec4(lit + direct * pow(max(0., dot(N, H)), 48.), 1.);
      }`,
  })
}

const room = new Batch(),
  cube = new BoxGeometry()
function block(x: number, y: number, z: number, w: number, h: number, d: number, color: string) {
  room.add(cube, color, [x, y + h / 2, z], [w, h, d])
  world.player.box([x - w / 2, y, z - d / 2], [x + w / 2, y + h, z + d / 2])
}
const stone = '#ded6c6'
block(0, -0.2, 0, 11, 0.2, 14, '#c2b3a0')
for (const side of [-1, 1]) {
  block(0, 0, side * 6.9, 11, 4.6, 0.2, stone)
  block(side * 5.4, 0, 0, 0.2, 1.4, 14, stone)
  for (let i = -6; i <= 6; i++) block(side * 5.4, 1.4, i, 0.2, 3.2, 0.14, '#443630')
}
for (let i = -8; i <= 8; i++) block(i * 0.66, 4.6, 0, 0.17, 0.25, 14, '#976342')
block(0, 0, 0, 2.1, 0.68, 1.4, '#30383a')
world.player.box([-1.1, 0.68, -0.65], [1.1, 3, 0.65])
world.scene.add(room.mesh(finish(new Color('white'))))

// Half a twist turns a full circle of elliptical ribs into a continuous band.
const art = new Batch(),
  ring = new TorusGeometry(1, 0.084, 10, 64)
for (let i = 0; i < 52; i++) {
  const a = (i * Math.PI * 2) / 52
  art.add(
    ring,
    'white',
    [0.78 * Math.sin(a), 0.78 * Math.cos(a), 0],
    [0.22, 0.5, 0.36],
    new Euler(a / 2, Math.PI / 2, -a, 'ZXY'),
  )
}
const palette = ['#ff4818', '#2b68ff', '#12bf89', '#ffad18']
const tint = new Color(palette[0])
const sculpture = art.mesh(finish(tint))
sculpture.position.set(0, 1.69, 0)
sculpture.rotation.y = -0.22
world.scene.add(sculpture)
let index = 0
world.interact({
  position: sculpture.position,
  distance: 7,
  label: 'Change color',
  use: () => tint.set(palette[++index % palette.length]),
})
const touch = matchMedia('(pointer: coarse)').matches

world.onFocus = (target) => {
  document.querySelector('output')!.value = target
    ? (touch ? 'Tap' : 'E or click') + ' · ' + target.label
    : ''
}
world.start()
