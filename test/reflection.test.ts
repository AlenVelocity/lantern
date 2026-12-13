import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  Box3,
  DepthTexture,
  Matrix4,
  Mesh,
  PerspectiveCamera,
  Scene,
  Vector3,
  WebGLRenderTarget,
  type ShaderMaterial,
  type WebGLRenderer,
} from 'three'
import { Planar } from '../src/planar.js'
import { TemporalResolve } from '../src/temporal.js'
const poolY = -0.048

function capture(render: (subject: Mesh | Scene, camera: PerspectiveCamera) => void) {
  let target: unknown = 'display'
  return {
    extensions: { has: () => true },
    getRenderTarget: () => target,
    setRenderTarget: (value: unknown) => {
      target = value
    },
    render,
  } as unknown as WebGLRenderer
}

test('visible water keeps its reflection across doors, windows and the deck', () => {
  let draws = 0
  const renderer = capture((_, camera) => {
    draws++
    assert.ok(Math.abs(camera.position.y - (2 * poolY - 1.65)) < 1e-8)
    assert.ok(camera.projectionMatrix.elements.every(Number.isFinite))
  })
  const mirror = new Planar(renderer, poolY)
  const scene = new Scene()
  const eye = new PerspectiveCamera(63, 16 / 9, 0.055, 600)
  mirror.receivers.push(new Box3(new Vector3(-4.15, poolY, -8.35), new Vector3(4.15, poolY, 8.35)))
  const target = new Vector3(0, poolY, 0)
  for (const [x, z] of [
    [9.59, 1.7],
    [9.61, 1.7],
    [14, 0],
    [-10, -6],
    [5.7, -14],
    [-5.4, 13.2],
  ]) {
    eye.position.set(x, 1.65, z)
    eye.lookAt(target)
    mirror.draw(renderer, scene, eye, 256, 144)
    assert.equal(mirror.uniforms.reflectionOn.value, 1)
    const point = target.clone().applyMatrix4(mirror.uniforms.reflectionVP.value)
    assert.ok(Math.hypot(point.x, point.y) < 1e-7)
  }
  eye.lookAt(-5.4, 1.65, 30)
  mirror.draw(renderer, scene, eye, 256, 144)
  assert.equal(mirror.uniforms.reflectionOn.value, 0)
  assert.equal(draws, 6)
  mirror.dispose()
})

test('the mirror never reads its own target and restores visibility after an error', () => {
  const scene = new Scene(),
    eye = new PerspectiveCamera()
  const water = new Mesh(),
    hidden = new Mesh()
  hidden.visible = false
  scene.add(water, hidden)
  eye.position.set(0, 2, 3)
  eye.lookAt(0, 0, 0)
  let fail = false
  const renderer = capture(() => {
    assert.equal(water.visible, false)
    assert.equal(mirror.uniforms.reflected.value, null)
    assert.equal(mirror.uniforms.reflectionOn.value, 0)
    if (fail) throw new Error('reflection failure')
  })
  const mirror = new Planar(renderer)
  mirror.exclude.add(water).add(hidden)
  mirror.draw(renderer, scene, eye, 128, 72)
  assert.ok(mirror.uniforms.reflected.value)
  fail = true
  eye.position.x += 1
  assert.throws(() => mirror.draw(renderer, scene, eye, 128, 72), /reflection failure/)
  assert.equal(mirror.uniforms.reflectionOn.value, 0)
  assert.equal(water.visible, true)
  assert.equal(hidden.visible, false)
  assert.equal(renderer.getRenderTarget(), 'display')
  mirror.dispose()
})

test('static geometry reprojects to the same display pixel throughout the jitter cycle', () => {
  const eye = new PerspectiveCamera(63, 16 / 9, 0.055, 600)
  eye.position.set(12, 1.65, 1)
  eye.lookAt(0, 0, 0)
  eye.updateMatrixWorld()
  const projection = eye.projectionMatrix.clone()
  const point = new Vector3(1.2, 0.5, -2)
  const original = point.clone().project(eye)
  const taa = new TemporalResolve()
  const target = new WebGLRenderTarget(960, 540, { depthTexture: new DepthTexture(960, 540) })
  const renderer = capture((mesh) => {
    const u = ((mesh as Mesh).material as ShaderMaterial).uniforms
    if (u.valid.value) {
      const old = point.clone().project(eye).applyMatrix4(u.oldFromClip.value)
      assert.ok(old.distanceTo(original) < 1e-8)
    }
  })
  for (let i = 0; i < 9; i++) {
    taa.jitter(eye, 960, 540)
    const current = point.clone().project(eye)
    assert.ok(Math.abs(current.x - original.x - 2 * taa.sampleShift.x) < 1e-8)
    assert.ok(Math.abs(current.y - original.y - 2 * taa.sampleShift.y) < 1e-8)
    taa.resolve(
      renderer,
      eye,
      target,
      new Matrix4().multiplyMatrices(eye.matrixWorld, eye.projectionMatrixInverse),
    )
    taa.restore(eye)
    assert.ok(eye.projectionMatrix.equals(projection))
  }
  taa.reset()
  assert.equal(taa.sampleShift.length(), 0)
  taa.dispose()
  target.dispose()
})
