import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { charts } from '../src/atlas.js'
import { surfaceTracer, type BakeBox, type BakeOptions, type Vec3 } from '../src/bake.js'

const origin: Vec3 = [0, 0, 0]
const black: Vec3 = [0, 0, 0]
const light: BakeOptions = {
  sunDir: [0, 2, 0],
  sunColor: [Math.PI, Math.PI, Math.PI],
  sky: [0.25, 0.5, 1],
  samples: 64,
  seed: 314,
}

test('paired faces use YZ, ZX and XY dimensions even after packing sorts them', () => {
  const box: BakeBox = { min: [-1, 3, 4], max: [1, 6, 9], albedo: black }
  const map = charts([box], 2, 10)
  const byFace = map.faces.slice().sort((a, b) => a.face - b.face)
  assert.deepEqual(
    byFace.map((f) => [f.face, f.width, f.height]),
    [
      [0, 6, 10],
      [1, 6, 10],
      [2, 10, 4],
      [3, 10, 4],
      [4, 4, 6],
      [5, 4, 6],
    ],
  )
  assert.ok(map.height > 10)
  assert.deepEqual(charts([box], 2, 10), map)
  assert.throws(() => charts([box], 2, 9), RangeError)
})

test('thin edges are omitted and small retained faces have at least two texels per side', () => {
  const sheet: BakeBox = { min: origin, max: [0.1, 0.72, 0.6], albedo: black }
  const faces = charts([sheet], 1).faces
  assert.deepEqual(
    faces.map((f) => [f.face, f.width, f.height]),
    [
      [0, 2, 2],
      [1, 2, 2],
    ],
  )
  assert.deepEqual(charts([], 4, 32), { width: 32, height: 1, faces: [] })
})

// Moving one wall around a fixed sample isolates both the axis and the sign
// of each hemisphere. The wall is wide enough to catch even grazing rays.
function wall(face: number): BakeBox {
  const min: Vec3 = [-1e5, -1e5, -1e5]
  const max: Vec3 = [1e5, 1e5, 1e5]
  const axis = Math.floor(face / 2)
  min[axis] = face % 2 ? -2 : 1
  max[axis] = min[axis] + 1
  return { min, max, albedo: black }
}

test('surface samples follow the six signed BoxGeometry normals and exclude direct sun', () => {
  for (let face = 0; face < 6; face++) {
    const trace = surfaceTracer([wall(face)], light)
    assert.deepEqual(trace(origin, face, 17), black)
    assert.deepEqual(trace(origin, face ^ 1, 17), light.sky)
  }
  const trace = surfaceTracer([], light)
  for (const face of [-1, 0.5, 6, NaN]) assert.throws(() => trace(origin, face, 0), RangeError)
})

test('a sealed chamber blocks skylight while an exposed side admits it', () => {
  const chamber = [0, 1, 2, 3, 4, 5].map((face) => {
    const panel = wall(face)
    // Stop the walls at the roofline so rays can escape through the opening.
    for (let i = 0; i < 3; i++) {
      panel.min[i] = Math.max(-2, panel.min[i])
      panel.max[i] = Math.min(2, panel.max[i])
    }
    return panel
  })
  const sealed = surfaceTracer(chamber, light)
  for (let face = 0; face < 6; face++) assert.deepEqual(sealed(origin, face, face), black)
  const open = surfaceTracer(
    chamber.filter((_, i) => i !== 2),
    light,
  )
  const skylight = open(origin, 2, 42)
  assert.ok(skylight[2] > 0 && skylight[2] < 1)
  assert.deepEqual(open(origin, 3, 43), black)
  assert.deepEqual(open(origin, 2, 42), skylight)
})

test('surface lighting distinguishes visible emission from a sunlit diffuse bounce', () => {
  const floor: BakeBox = { ...wall(3), albedo: [0.5, 0.25, 0], emission: [0, 0, 0.5] }
  const darkSky = { ...light, sky: black }
  const visible = surfaceTracer([floor], { ...darkSky, bounces: 0 })
  const reflected = surfaceTracer([floor], { ...darkSky, bounces: 1 })
  assert.deepEqual(visible(origin, 3, 1), floor.emission)
  assert.deepEqual(reflected(origin, 3, 1), [0.5, 0.25, 0.5])
})
