import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BoxGeometry, Mesh, MeshBasicMaterial, Points, Scene, Vector3, type WebGLRenderer } from 'three'
import { Batch, Budget, Lighting } from '../src/index.js'

test('short spikes keep full scale, persistent load drops scale, manual mode holds', () => {
  const q = new Budget()
  q.set('auto')
  for (let i = 0; i < 90; i++) q.sample(1 / 60)
  for (let i = 0; i < 3; i++) q.sample(0.04)
  assert.equal(q.scale, 1)
  for (let i = 0; i < 240; i++) q.sample(1 / 30)
  assert.equal(q.scale, 0.55)
  for (let i = 0; i < 3700; i++) q.sample(1 / 120)
  assert.equal(q.scale, 1)
  q.set('high')
  for (let i = 0; i < 300; i++) q.sample(0.06)
  assert.equal(q.scale, 1)
})

test('batch transforms and offsets the indices of consecutive shapes', () => {
  const cube = new BoxGeometry()
  const mesh = new Batch()
    .add(cube, 'white', [0, 0, 0])
    .segment(cube, 'white', [1, 0, 0], [4, 0, 0], 0.25)
    .mesh(new MeshBasicMaterial())
  const g = mesh.geometry
  assert.equal(g.getIndex()?.count, 72)
  g.computeBoundingBox()
  assert.deepEqual(g.boundingBox!.min.toArray(), [-0.5, -0.5, -0.5])
  assert.ok(g.boundingBox!.max.distanceTo(new Vector3(4, 0.5, 0.5)) < 1e-6)
})

test('a failed shadow pass restores nested casters, particles, layers and render target', () => {
  const lights = new Lighting(),
    scene = new Scene(),
    a = new Mesh(),
    b = new Mesh(),
    m = b.material,
    points = new Points()
  a.add(b)
  scene.add(a, points)
  b.castShadow = true
  a.layers.mask = 7
  let target: unknown = 'main'
  const renderer = {
    getRenderTarget: () => target,
    setRenderTarget: (v: unknown) => {
      target = v
    },
    render: () => {
      assert.equal(a.visible, true)
      assert.equal(a.layers.mask, 0)
      assert.equal(b.layers.mask, 1)
      assert.equal(points.layers.mask, 0)
      assert.notEqual(b.material, m)
      throw new Error('render failed')
    },
  } as unknown as WebGLRenderer
  assert.throws(() => lights.refresh(renderer, scene), /render failed/)
  assert.equal(a.layers.mask, 7)
  assert.equal(points.layers.mask, 1)
  assert.equal(target, 'main')
  assert.equal(b.material, m)
  assert.equal(lights.dirty, true)
  lights.dispose()
})
