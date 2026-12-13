import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { PerspectiveCamera, Vector3 } from 'three'
import { Gait, Soundscape, Walker, World, type SoundFrame } from '../src/index.js'

// Observe the gain input without allocating an audio device.
function captureImpacts(sound: Soundscape) {
  const impacts: number[] = []
  Object.assign(sound, {
    mixer: {
      context: { state: 'running' },
      mix() {},
      jump() {},
      land(_surface: string, _foot: number, speed: number) {
        impacts.push(speed)
      },
    },
  })
  return impacts
}

function jumpAt(rates: number[], movement = true) {
  const camera = new PerspectiveCamera()
  const player = new Walker({ jumpSpeed: 4.48 })
  const sound = new Soundscape()
  const impacts = captureImpacts(sound)
  let jump = true
  // Exercise World.draw's actual fixed step and interpolation. Only the
  // renderer, lighting, input device and audio output are stand-ins.
  const world = {
    camera,
    player,
    time: { value: 0 },
    debt: 0,
    previousEye: new Vector3(),
    targets: new Set(),
    controls: {
      enabled: true,
      sample() {
        const move = { forward: 0, right: 0, sprint: false, jump }
        jump = false
        return move
      },
    },
    light: { refresh() {} },
    renderer: { info: { reset() {} } },
    pipeline: { render() {} },
  } as unknown as World
  const contacts: number[] = []
  const gait = new Gait(world, sound, {
    environment: () => ({ surface: 'stone', water: 0, indoor: 0 }),
    onContact: () => contacts.push(world.time.value),
  })
  let onset = 0,
    peak = 0,
    peakTime = 0,
    settled = 0
  world.onFrame = (dt) => {
    const eye = camera.position.y
    gait.update(dt, { movement, crouching: false })
    const dip = eye - camera.position.y
    if (!movement) {
      assert.equal(dip, 0)
      assert.equal(camera.rotation.x, player.pitch)
    }
    if (!contacts.length) return
    const age = world.time.value - contacts[0]
    if (age === 0) onset = dip
    if (dip > peak) {
      peak = dip
      peakTime = age
    }
    if (age > 0.5) settled = Math.max(settled, Math.abs(dip))
  }
  const draw = World.prototype.draw.bind(world)
  draw(0)
  for (let i = 0; world.time.value < 1.2; i++) draw(1 / rates[i % rates.length])
  assert.equal(contacts.length, 1)
  assert.equal(impacts.length, 1)
  assert.equal(impacts[0], player.landingSpeed)
  return { onset, peak, peakTime, settled, speed: impacts[0] }
}

test('a landing keeps its physical speed and eases the view across different render rates', () => {
  const reference = jumpAt([90])
  assert.ok(reference.speed > 4 && reference.speed < 4.5)
  for (const rates of [[30], [60], [120], [144], [240], [300], [240, 60, 90, 30]]) {
    const result = jumpAt(rates)
    assert.equal(result.speed, reference.speed)
    // Allow the small idle breathing motion and frame sampling around the peak.
    assert.ok(Math.abs(result.onset) < 0.003)
    assert.ok(result.peak > 0.048 && Math.abs(result.peak - reference.peak) < 0.004)
    assert.ok(result.peakTime >= 0.04 && result.peakTime <= 0.08)
    assert.ok(result.settled < 0.003)
  }
})

test('turning camera movement off preserves the jump, audio and contact without a dip', () => {
  const normal = jumpAt([144])
  const reduced = jumpAt([144], false)
  assert.equal(reduced.speed, normal.speed)
  assert.equal(reduced.peak, 0)
})

test('a new jump and teleport both clear the previous impact', () => {
  const walker = new Walker({ position: [0, 1, 0] })
  const idle = { forward: 0, right: 0, sprint: false, jump: false }
  for (let i = 0; i < 90; i++) walker.step(1 / 90, idle)
  assert.ok(walker.landingSpeed > 0)
  walker.step(1 / 90, { ...idle, jump: true })
  assert.equal(walker.landingSpeed, 0)
  for (let i = 0; i < 90; i++) walker.step(1 / 90, idle)
  assert.ok(walker.landingSpeed > 0)
  walker.teleport([1, 0, 0])
  assert.equal(walker.landingSpeed, 0)
})

test('position-only Soundscape clients retain the fall-speed estimate', () => {
  const sound = new Soundscape()
  const impacts = captureImpacts(sound)
  const frame: SoundFrame = {
    x: 0,
    y: 0.6,
    z: 0,
    yaw: 0,
    grounded: false,
    surface: 'wood',
    indoor: 1,
    water: 0,
  }
  sound.update(0, frame)
  sound.update(0.1, { ...frame, y: 0.2 })
  sound.update(0.1, { ...frame, y: 0, grounded: true })
  assert.equal(impacts.length, 1)
  assert.ok(Math.abs(impacts[0] - 4) < 1e-6)
})
