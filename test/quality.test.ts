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
