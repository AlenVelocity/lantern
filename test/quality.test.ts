import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Budget } from '../src/quality.js'

function run(budget: Budget, count: number, fps: number) {
  let changes = 0
  for (let i = 0; i < count; i++) if (budget.sample(1 / fps)) changes++
  return changes
}

test('adaptive keeps 60 Hz displays sharp and reserves headroom on a faster display', () => {
  for (const highRefresh of [false, true]) {
    const q = new Budget()
    q.highRefresh = highRefresh
    q.set('auto')
    assert.equal(run(q, 18, 60), highRefresh ? 1 : 0)
    assert.equal(q.scale, highRefresh ? 0.8 : 1)
    assert.equal(run(q, 1200, 80), 0)
    assert.equal(q.scale, highRefresh ? 0.8 : 1)
    assert.equal(run(q, 1000, 144), highRefresh ? 1 : 0)
    assert.equal(q.scale, 1)
  }
})

test('adaptive rejects isolated stalls and short changes of view', () => {
  const q = new Budget()
  q.highRefresh = true
  q.set('auto')
  run(q, 7, 240)
  for (const ms of [34, 8, 9, 61, 8, 8, 9, 9, 8, 8, 9, 9]) q.sample(ms / 1000)
  assert.equal(q.scale, 1)
  assert.equal(run(q, 16, 40), 0)
  assert.equal(run(q, 600, 120), 0)
  assert.equal(q.scale, 1)
  assert.equal(run(q, 120, 60), 1)
  assert.equal(q.scale, 0.8)
  // A short burst of headroom between two heavy views cannot undo the drop.
  assert.equal(run(q, 420, 144), 0)
  assert.equal(run(q, 150, 65), 0)
  assert.equal(q.scale, 0.8)
})

test('adaptive reaches its floor on sustained load and fixed modes never resize', () => {
  const q = new Budget()
  q.set('auto')
  assert.equal(run(q, 140, 30), 2)
  assert.equal(q.scale, 0.55)
  for (const [mode, scale] of [
    ['low', 0.6],
    ['balanced', 0.8],
    ['high', 1],
  ] as const) {
    q.set(mode)
    assert.equal(run(q, 240, 25) + run(q, 3000, 240), 0)
    assert.equal(q.scale, scale)
  }
})

test('unloaded 30 Hz callbacks preserve detail while renders that miss deadlines still downscale', () => {
  const q = new Budget()
  q.calibrate([0.033, 0.034, 0.033, 0.068, 0.033, 0.034, 0.033, 0.033])
  assert.equal(run(q, 300, 30), 0)
  assert.equal(q.scale, 1)
  assert.ok(run(q, 300, 15) > 0)
  assert.equal(q.scale, 0.55)
})

test('short, stalled or irregular samples cannot hide a slow renderer', () => {
  for (const intervals of [
    [1 / 30, 1 / 30],
    [0, NaN, Infinity, ...Array(5).fill(1 / 30)],
    Array(10).fill(0.2),
    [0.017, 0.033, 0.041, 0.025, 0.033, 0.016, 0.034, 0.023],
  ]) {
    const q = new Budget()
    q.calibrate(intervals)
    run(q, 140, 30)
    assert.equal(q.scale, 0.55)
  }
})

test('faster callbacks retire a previous frame cap', () => {
  const q = new Budget()
  q.calibrate(Array(10).fill(1 / 30))
  assert.equal(run(q, 160, 60), 0)
  assert.ok(run(q, 160, 30) > 0)
})
