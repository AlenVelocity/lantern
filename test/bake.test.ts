import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { bake, type BakeBox, type BakeOptions, type Grid, type Vec3 } from '../src/bake.js'

const black: Vec3 = [0, 0, 0]
const single: Grid = { min: black, max: black, size: [1, 1, 1] }
const light: BakeOptions = {
  sky: black,
  sunDir: [0, 2, 0],
  sunColor: [Math.PI, 2 * Math.PI, 3 * Math.PI],
}

test('a clear sky is reproduced in linear RGB without direct sunlight', () => {
  const sky: Vec3 = [2, 0.5, 0.25]
  assert.deepEqual(bake(single, [], { ...light, sky }), new Float32Array(sky))
})

test('a sunlit plane fills one hemisphere with reflected light unless occluded', () => {
  const floor: BakeBox = {
    min: [-1e6, -2, -1e6],
    max: [1e6, -1, 1e6],
    albedo: [1, 0.5, 0.25],
  }
  const roof: BakeBox = {
    min: [-1e6, 1, -1e6],
    max: [1e6, 2, 1e6],
    albedo: black,
  }
  assert.deepEqual([...bake(single, [floor], { ...light, bounces: 0 })], black)
  assert.deepEqual([...bake(single, [floor], light)], [0.5, 0.5, 0.375])
  assert.deepEqual([...bake(single, [roof, floor], light)], black)
})

test('emissive chamber accumulates one reflected term per diffuse bounce', () => {
  const chamber: BakeBox[] = []
  for (let axis = 0; axis < 3; axis++) {
    for (const side of [-1, 1]) {
      const min: Vec3 = [-2, -2, -2],
        max: Vec3 = [2, 2, 2]
      if (side > 0) min[axis] = 1
      else max[axis] = -1
      chamber.push({ min, max, albedo: [0.5, 0.25, 0], emission: [1, 1, 1] })
    }
  }
  assert.deepEqual([...bake(single, chamber, { ...light, bounces: 0 })], [1, 1, 1])
  assert.deepEqual([...bake(single, chamber, { ...light, bounces: 1 })], [1.5, 1.25, 1])
  assert.deepEqual([...bake(single, chamber, light)], [1.75, 1.3125, 1])
})

test('RGB probes are ordered by X, then Y, then Z and select the nearest face', () => {
  const grid: Grid = { min: [-1, -1, -1], max: [1, 1, 1], size: [2, 2, 2] }
  // Split the space into eight octants. Only positive sides of each divider
  // emit light, in a different channel for each axis.
  const walls: BakeBox[] = []
  for (let axis = 0; axis < 3; axis++) {
    const low: Vec3 = [-100, -100, -100],
      high: Vec3 = [100, 100, 100]
    const emission: Vec3 = [0, 0, 0]
    emission[axis] = 1
    low[axis] = -0.5
    high[axis] = 0
    walls.push({ min: [...low], max: [...high], albedo: black })
    low[axis] = 0
    high[axis] = 0.5
    walls.push({ min: low, max: high, albedo: black, emission })
  }
  const probes = bake(grid, walls, light)
  assert.equal(probes.length, 24)
  for (let k = 0; k < 8; k++) {
    for (let axis = 0; axis < 3; axis++) {
      assert.equal(probes[3 * k + axis] > 0.1, Boolean(k & (1 << axis)))
    }
  }
})

test('solid probes borrow from the nearest valid layer and average ties', () => {
  const grid: Grid = { min: [-3, 0, 0], max: [3, 0, 0], size: [7, 1, 1] }
  const left: BakeBox = { min: [-2, -50, -50], max: [0, 50, 50], albedo: black }
  const right: BakeBox = { min: [0, -50, -50], max: [2, 50, 50], albedo: black, emission: [2, 0, 0] }
  const probes = bake(grid, [left, right], light)
  const red = [...probes].filter((_, i) => i % 3 === 0)
  assert.ok(red[6] > 0)
  assert.deepEqual(red, [0, 0, 0, red[6] / 2, red[6], red[6], red[6]])
  assert.deepEqual([...bake(single, [right], light)], black)
})

test('seeded paths are repeatable and the input scene is preserved', () => {
  const scene: BakeBox[] = [
    { min: [1, -1, -1], max: [2, 1, 1], albedo: black, emission: [1, 0, 0] },
    { min: [-2, -1, -1], max: [-1, 1, 1], albedo: black, emission: [0, 0, 1] },
  ]
  const before = structuredClone(scene)
  const first = bake(single, scene, { ...light, seed: 23 })
  assert.deepEqual(first, bake(single, scene, { ...light, seed: 23 }))
  assert.notDeepEqual(first, bake(single, scene, { ...light, seed: 42 }))
  assert.deepEqual(scene, before)
})

test('invalid grids, sampling settings and non-physical inputs are rejected', () => {
  assert.throws(() => bake({ ...single, size: [0, 1, 1] }, [], light), RangeError)
  assert.throws(() => bake(single, [], { ...light, samples: 0 }), RangeError)
  assert.throws(() => bake(single, [], { ...light, bounces: 1.5 }), RangeError)
  assert.throws(() => bake(single, [], { ...light, sunDir: black }), RangeError)
  assert.throws(() => bake(single, [], { ...light, sky: [0, NaN, 0] }), RangeError)
  assert.throws(() => bake(single, [{ min: black, max: black, albedo: black }], light), RangeError)
})
