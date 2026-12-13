import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { PerspectiveCamera, Vector3 } from 'three'
import { Walker, type Move } from '../src/walk.js'

const still: Move = { forward: 0, right: 0, jump: false, sprint: false }
function advance(w: Walker, frames: number, input: Partial<Move> = {}) {
  const move = { ...still, ...input }
  for (let i = 0; i < frames; i++) w.step(1 / 60, move)
}

function close(a: number, b: number) {
  assert.ok(Math.abs(a - b) < 1e-5, `${a} != ${b}`)
}

test('yaw controls heading and diagonal movement preserves speed', () => {
  const forward = new Walker({ yaw: Math.PI / 2 })
  const diagonal = new Walker()
  advance(forward, 60, { forward: 1 })
  advance(diagonal, 60, { forward: 1, right: 1 })
  assert.ok(forward.position.x < -3)
  close(forward.position.z, 0)
  close(forward.position.length(), diagonal.position.length())
  const camera = new PerspectiveCamera()
  forward.apply(camera)
  close(camera.getWorldDirection(new Vector3()).x, -1)
  close(camera.position.y, forward.height)
  forward.look(20, -10000)
  assert.ok(forward.pitch > 1.5 && forward.pitch < Math.PI / 2)
  assert.ok(forward.yaw < Math.PI / 2)
})

test('a thin wall blocks a sprint, allows sliding and can be removed', () => {
  const w = new Walker({ speed: 30 })
  const remove = w.box([-50, 0, -1.001], [50, 10, -1])
  advance(w, 30, { forward: 1, right: 1, sprint: true })
  close(w.position.z, -0.71)
  assert.ok(w.position.x > 10)
  remove()
  advance(w, 15, { forward: 1 })
  assert.ok(w.position.z < -1.1)
})

test('the player cannot be pushed through an inside corner', () => {
  const w = new Walker()
  w.box([-3, 0, -2], [3, 5, -1])
  w.box([1, 0, -3], [2, 5, 3])
  advance(w, 120, { forward: 1, right: 1, sprint: true })
  close(w.position.x, 0.71)
  close(w.position.z, -0.71)
})

test('stairs ease the view over low risers, then stop at a high riser', () => {
  const w = new Walker()
  const camera = new PerspectiveCamera()
  w.box([-1, 0, -2], [1, 0.25, -1])
  w.box([-1, 0, -3], [1, 0.5, -2])
  w.box([-1, 0, -4], [1, 1.1, -3])
  advance(w, 16, { forward: 1 })
  close(w.position.y, 0.25)
  w.apply(camera)
  assert.ok(camera.position.y < w.height + 0.1)
  advance(w, 80, { forward: 1 })
  close(w.position.y, 0.5)
  close(w.position.z, -2.71)
  w.apply(camera)
  close(camera.position.y, w.height + 0.5)
  advance(w, 60, { forward: -1 })
  close(w.position.y, 0)
})

test('headroom limits both stepping up and jumping', () => {
  const w = new Walker()
  w.box([-1, 0, -3], [1, 0.25, -1])
  w.box([-1, 1.92, -4], [1, 2, 1])
  advance(w, 45, { forward: 1 })
  close(w.position.z, -0.71)
  advance(w, 1, { jump: true })
  assert.equal(w.grounded, false)
  advance(w, 1)
  close(w.position.y, 0.15)
  advance(w, 30)
  close(w.position.y, 0)
  assert.equal(w.grounded, true)
})

test('jump onto a platform, then fall off the far side', () => {
  const w = new Walker()
  w.box([-2, 0, -3], [2, 0.6, -1])
  advance(w, 8, { forward: 1 })
  advance(w, 1, { jump: true, forward: 1 })
  advance(w, 34, { forward: 1 })
  close(w.position.y, 0.6)
  assert.ok(w.grounded)
  advance(w, 50, { forward: 1 })
  close(w.position.y, 0)
  assert.ok(w.grounded)
})

test('walks uphill, then teleport clears speed and resets the camera', () => {
  const w = new Walker({ ground: (x, z) => 0.2 * x - 0.1 * z })
  advance(w, 60, { forward: 1, right: 1 })
  close(w.position.y, w.position.x * 0.2 - w.position.z * 0.1)
  w.teleport([2, 3, 0], 2, -0.4)
  assert.equal(w.grounded, false)
  advance(w, 90)
  close(w.position.x, 2)
  close(w.position.y, 0.4)
  close(w.position.z, 0)
  close(w.yaw, 2)
  close(w.pitch, -0.4)
})
