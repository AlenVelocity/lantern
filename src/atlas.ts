import type { BakeBox } from './bake.js'

export interface Chart {
  box: number
  face: number
  x: number
  y: number
  width: number
  height: number
}
/** Allocate a separate patch for each non-degenerate face. Sample only between
 * outermost texel centers so adjacent patches never bleed through linear filtering. */
export function charts(boxes: BakeBox[], density = 4, width = 512) {
  const faces: Chart[] = []
  for (const [box, b] of boxes.entries()) {
    const size = b.max.map((v, j) => v - b.min[j])
    for (let face = 0; face < 6; face++) {
      const u = size[((face >> 1) + 1) % 3],
        v = size[((face >> 1) + 2) % 3]
      if (u * v < 0.35 || Math.min(u, v) < 0.18) continue
      faces.push({
        box,
        face,
        width: Math.max(2, Math.ceil(density * u)),
        height: Math.max(2, Math.ceil(density * v)),
        x: 0,
        y: 0,
      })
    }
  }
  let x = 0,
    y = 0,
    row = 0
  for (const f of faces.sort((a, b) => b.height - a.height)) {
    if (f.width > width) throw new RangeError('Face wider than the lightmap')
    if (x + f.width > width) {
      x = 0
      y += row
      row = 0
    }
    f.x = x
    f.y = y
    row = Math.max(row, f.height)
    x += f.width
  }
  return { width, height: Math.max(1, y + row), faces }
}
