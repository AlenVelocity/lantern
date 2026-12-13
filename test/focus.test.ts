import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  Mesh,
  PerspectiveCamera,
  Scene,
  ShaderMaterial,
  WebGLRenderTarget,
  type WebGLRenderer,
} from 'three'
import { Lighting } from '../src/lighting.js'
import { Pipeline } from '../src/post.js'

// Capture pass inputs at draw time. The pipeline reuses the same screen quad.
function setup() {
  const scene = new Scene()
  const eye = new PerspectiveCamera(55, 16 / 9, 0.055, 600)
  const light = new Lighting()
  let target: WebGLRenderTarget | null = null
  const draws: { target: WebGLRenderTarget | null; material?: ShaderMaterial }[] = []
  const record = (subject: Scene | Mesh) => {
    const material = subject instanceof Mesh ? (subject.material as ShaderMaterial) : undefined
    draws.push({ target, material })
  }
  const renderer = {
    extensions: { has: () => true },
    getRenderTarget: () => target,
    setRenderTarget: (t: WebGLRenderTarget | null) => {
      target = t
    },
    render: record,
    compileAsync: async (subject: Scene | Mesh) => {
      record(subject)
    },
  } as unknown as WebGLRenderer
  const pipeline = new Pipeline(renderer, light)
  pipeline.resize(1537, 865)
  return { renderer, pipeline, scene, eye, draws, light }
}

test('only opted-in maps warm the half-size focus target and its shader', async () => {
  const { renderer, pipeline, scene, eye, draws, light } = setup()
  const previous = new WebGLRenderTarget()
  renderer.setRenderTarget(previous)
  await pipeline.prepare(renderer, scene, eye)
  assert.equal(draws.length, 3)
  draws.length = 0
  await pipeline.prepare(renderer, scene, eye, true)
  assert.equal(renderer.getRenderTarget(), previous)
  const warm = draws.find((d) => d.target?.width === 769)
  assert.ok(warm?.target && warm.material)
  assert.equal(warm.target.height, 433)
  assert.equal(warm.target.depthBuffer, false)
  draws.length = 0
  pipeline.render(renderer, scene, eye)
  assert.equal(draws.length, 3)
  assert.ok(!draws.some((d) => d.target === warm.target))
  draws.length = 0
  pipeline.closeUp.value = 1
  pipeline.render(renderer, scene, eye)
  assert.equal(draws.length, 4)
  assert.equal(draws[1].target, warm.target)
  assert.equal(draws[1].material, warm.material)
  assert.equal(draws[1].material.uniforms.hdr.value, draws[0].target!.texture)
  assert.equal(draws[3].material!.uniforms.blurred.value, warm.target.texture)
  previous.dispose()
  pipeline.dispose()
  light.dispose()
})

test('close focus follows temporal color, camera depth and internal resolution', () => {
  const { renderer, pipeline, scene, eye, draws, light } = setup()
  pipeline.resize(1280, 720)
  pipeline.temporal = true
  pipeline.closeUp.value = 0.5
  for (let i = 0; i < 2; i++) {
    draws.length = 0
    pipeline.render(renderer, scene, eye)
    const [frame, resolved, focus, , output] = draws
    assert.equal(focus.target!.width, 640)
    assert.equal(focus.target!.height, 360)
    assert.equal(output.target, null)
    for (const pass of [focus, output]) {
      const u = pass.material!.uniforms
      assert.equal(u.hdr.value, resolved.target!.texture)
      assert.equal(u.depths.value, frame.target!.depthTexture)
      assert.equal(u.sampleShift.value, resolved.material!.uniforms.sampleShift.value)
      assert.equal(u.focusRadius.value, 1.8)
      const { x, y } = u.focusPlanes.value
      const project = (d: number) => (eye.far / (eye.far - eye.near)) * (1 - eye.near / d)
      assert.equal(x, project(0.53))
      assert.equal(y, project(1.56))
    }
  }
  draws.length = 0
  pipeline.closeUp.value = 0
  pipeline.render(renderer, scene, eye)
  assert.equal(draws.length, 4)
  const u = draws.at(-1)!.material!.uniforms
  assert.equal(u.blurred.value, null)
  assert.equal(u.focusRadius.value, 0)
  pipeline.dispose()
  light.dispose()
})

test('a host camera can change focus distance and cut without blending the previous shot', () => {
  const { renderer, pipeline, scene, eye, light } = setup()
  for (const pair of [[0, 1], [2, 2], [3, 1], [1, Infinity], [NaN, 1]])
    assert.throws(() => pipeline.setFocusRange(pair[0], pair[1]), RangeError)
  pipeline.setFocusRange(4, 12)
  pipeline.closeUp.value = 1
  pipeline.temporal = true
  const history: boolean[] = []
  const shifts: number[][] = []
  renderer.render = (subject) => {
    if (!(subject instanceof Mesh)) return
    const u = (subject.material as ShaderMaterial).uniforms
    if (u.valid) {
      history.push(u.valid.value)
      shifts.push(u.sampleShift.value.toArray())
    }
    if (u.focusPlanes) {
      const project = (d: number) => (eye.far / (eye.far - eye.near)) * (1 - eye.near / d)
      assert.deepEqual(u.focusPlanes.value.toArray(), [project(4), project(12)])
    }
  }
  pipeline.render(renderer, scene, eye)
  pipeline.render(renderer, scene, eye)
  pipeline.resetHistory()
  eye.near = 0.2
  eye.updateProjectionMatrix()
  pipeline.render(renderer, scene, eye)
  assert.deepEqual(history, [false, true, false])
  assert.deepEqual(shifts[2], shifts[0])
  pipeline.dispose()
  light.dispose()
})
