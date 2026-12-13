import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { Soundscape, type SoundFrame } from '../src/audio.js'

const frame = (): SoundFrame => ({
  x: 0,
  y: 0,
  z: 0,
  yaw: 0,
  grounded: true,
  surface: 'stone',
  indoor: 0,
  water: 0,
})

test('sound can be imported, muted and simulated without a browser or audio hardware', async () => {
  const sound = new Soundscape()
  sound.volume = 2
  assert.equal(sound.volume, 1)
  sound.volume = -1
  assert.equal(sound.volume, 0)
  await sound.unlock()
  const start = sound.phase
  const f = frame()
  sound.update(0, f)
  f.x += 0.08
  sound.update(1 / 60, f)
  assert.notEqual(sound.phase, start)
  sound.dispose()
  const end = sound.phase
  f.x += 0.08
  sound.update(1 / 60, f)
  sound.dispose()
  assert.equal(sound.phase, end)
})

test('footfall cadence tracks ground movement and stays consistent across frame rates', () => {
  function contacts(fps: number, speed: number) {
    const sound = new Soundscape()
    const f = frame()
    sound.update(0, f)
    let count = 0
    for (let i = 0; i < fps * 6; i++) {
      const wasLeft = sound.phase < Math.PI
      f.z -= speed / fps
      sound.update(1 / fps, f)
      assert.ok(sound.phase >= 0 && sound.phase < Math.PI * 2)
      if (wasLeft !== sound.phase < Math.PI) count++
    }
    return count
  }
  assert.equal(contacts(60, 0), 0)
  const walking = contacts(60, 3.4)
  assert.ok(walking >= 12 && walking <= 15)
  assert.equal(contacts(30, 3.4), walking)
  assert.equal(contacts(144, 3.4), walking)
  assert.ok(contacts(60, 5.78) > walking)
})

test('teleports, jumps and a paused tab cannot manufacture walking contacts', () => {
  const sound = new Soundscape()
  const f = frame()
  const start = sound.phase
  sound.update(0, f)
  f.x += 20
  sound.update(1 / 60, f)
  assert.equal(sound.phase, start)
  for (let i = 1; i < 44; i++) {
    const t = i / 60
    f.y = Math.max(0, 5.9 * t - 9 * t * t)
    f.grounded = f.y === 0
    if (!f.grounded) f.x += 0.05
    sound.update(1 / 60, f)
  }
  assert.equal(sound.phase, start)
  sound.suspend()
  f.x += 0.3
  sound.resume()
  sound.update(1 / 60, f)
  assert.equal(sound.phase, start)
  f.x += 0.4
  sound.update(2, f)
  assert.equal(sound.phase, start)
})
