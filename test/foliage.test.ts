import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Color, Matrix4, Texture } from 'three'
import { Wind, foliageMaterial, meadow, foliagePatch } from '../src/foliage.js'

test('scrolling patches share one wind clock and retain independent materials', () => {
  const wind = new Wind()
  const a = foliageMaterial({ wind }),
    b = foliageMaterial({ wind, map: new Texture() })
  wind.advance(0.25, 2, -3)
  assert.equal(a.uniforms.clock.value, 0.25)
  assert.equal(a.uniforms.velocity, b.uniforms.velocity)
  assert.deepEqual(b.uniforms.windOffset.value.toArray(), [2, -3])
  assert.notEqual(a.uniforms.tip, b.uniforms.tip)
  assert.equal(b.defines.LEAF_MAP, 1)
  assert.throws(() => wind.advance(Infinity), RangeError)
  assert.equal(wind.time.value, 0.25)
})
test('seeded terrain placement is repeatable and each root sits on the surface', () => {
  const mat = foliageMaterial({ wind: new Wind() })
  const opts = { count: 120, width: 8, depth: 2, seed: 13, ground: (x: number, z: number) => x + z }
  const a = meadow(mat, opts),
    b = meadow(mat, opts)
  assert.deepEqual(a.instanceMatrix.array, b.instanceMatrix.array)
  assert.notDeepEqual(a.instanceMatrix.array, meadow(mat, { ...opts, seed: 11 }).instanceMatrix.array)
  const m = new Matrix4()
  for (let i = 0; i < a.count; i++) {
    a.getMatrixAt(i, m)
    const [x, y, z] = m.elements.slice(12, 15)
    assert.ok(Math.abs(x) <= 4 && Math.abs(z) <= 1 && Math.abs(y - x - z) < 1e-6)
  }
  assert.throws(() => meadow(mat, { ...opts, width: NaN }), RangeError)
})
test('placement resets scratch values and culling includes wind travel', () => {
  const mat = foliageMaterial({ wind: new Wind() })
  const patch = foliagePatch(
    2,
    mat,
    (i, m, c) => {
      if (!i) {
        m.makeTranslation(8, 3, 0)
        c.set(0xff0000)
      }
    },
    1,
    2,
  )
  const m = new Matrix4(),
    c = new Color()
  patch.getMatrixAt(1, m)
  patch.getColorAt(1, c)
  assert.ok(m.equals(new Matrix4()))
  assert.equal(c.getHex(), 0xffffff)
  const padded = patch.boundingSphere!.radius
  patch.computeBoundingSphere()
  assert.equal(padded, patch.boundingSphere!.radius + 2)
  assert.throws(() => foliagePatch(-1, mat, () => {}), RangeError)
})
