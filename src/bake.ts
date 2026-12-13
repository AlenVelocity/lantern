export type Vec3 = [number, number, number]

/** Axis-aligned solid with diffuse reflectance and optional emitted radiance. */
export interface BakeBox {
  min: Vec3
  max: Vec3
  albedo: Vec3
  emission?: Vec3
}

/** Bounds locate the first and last probe centers. A singleton axis samples min. */
export interface Grid {
  min: Vec3
  max: Vec3
  size: Vec3
}

export interface BakeOptions {
  /** World-space direction from a surface toward the sun. */
  sunDir: Vec3
  /** Irradiance at normal incidence, e.g. directional light color times intensity. */
  sunColor: Vec3
  /** Constant sky radiance on rays escaping the scene, in linear RGB. */
  sky: Vec3
  /** Paths per probe. Defaults to 96. */
  samples?: number
  /** Diffuse reflections per path. Defaults to 2. Zero sees sky and emitters only. */
  bounces?: number
  /** Seed for the per-probe sampling sequences. Defaults to 1. */
  seed?: number
}

interface Node {
  min: Vec3
  max: Vec3
  exit: number
  box?: BakeBox
}

// Flatten a bounding volume hierarchy in depth-first order. Each missed bound
// jumps past both children, so millions of rays can traverse without a stack.
function hierarchy(boxes: BakeBox[]): Node[] {
  const nodes: Node[] = []
  function build(items: BakeBox[]) {
    const min: Vec3 = [Infinity, Infinity, Infinity]
    const max: Vec3 = [-Infinity, -Infinity, -Infinity]
    for (const box of items) {
      for (let i = 0; i < 3; i++) {
        min[i] = Math.min(min[i], box.min[i])
        max[i] = Math.max(max[i], box.max[i])
      }
    }
    const node: Node = { min, max, exit: 0 }
    nodes.push(node)
    if (items.length === 1) {
      node.box = items[0]
    } else {
      let axis = 0
      for (let i = 1; i < 3; i++) {
        if (max[i] - min[i] > max[axis] - min[axis]) axis = i
      }
      items.sort((a, b) => a.min[axis] + a.max[axis] - (b.min[axis] + b.max[axis]))
      const mid = items.length >> 1
      build(items.slice(0, mid))
      build(items.slice(mid))
    }
    node.exit = nodes.length
  }
  if (boxes.length) build(boxes.slice())
  return nodes
}

interface Hit {
  distance: number
  axis: number
}

// Omitting hit performs a cheaper any-hit query for sun visibility. Finite
// reciprocals avoid 0 * Infinity when a parallel ray lies on a slab boundary.
function trace(nodes: Node[], p: Vec3, d: Vec3, hit?: Hit): BakeBox | undefined {
  const ix = d[0] ? 1 / d[0] : Number.MAX_VALUE
  const iy = d[1] ? 1 / d[1] : Number.MAX_VALUE
  const iz = d[2] ? 1 / d[2] : Number.MAX_VALUE
  let nearest = Infinity
  let surface: BakeBox | undefined
  for (let i = 0; i < nodes.length;) {
    const node = nodes[i]
    const { min, max } = node
    const x0 = (min[0] - p[0]) * ix,
      x1 = (max[0] - p[0]) * ix
    const y0 = (min[1] - p[1]) * iy,
      y1 = (max[1] - p[1]) * iy
    const z0 = (min[2] - p[2]) * iz,
      z1 = (max[2] - p[2]) * iz
    const x = Math.min(x0, x1),
      y = Math.min(y0, y1),
      z = Math.min(z0, z1)
    const near = Math.max(x, y, z)
    const far = Math.min(Math.max(x0, x1), Math.max(y0, y1), Math.max(z0, z1))
    if (near >= nearest || far < Math.max(0, near)) {
      i = node.exit
      continue
    }
    if (node.box && near >= 0) {
      if (!hit) return node.box
      surface = node.box
      nearest = hit.distance = near
      hit.axis = near === x ? 0 : near === y ? 1 : 2
    }
    i++
  }
  return surface
}

function sampleProbe(
  nodes: Node[],
  origin: Vec3,
  sun: Vec3,
  light: BakeOptions,
  samples: number,
  bounces: number,
  seed: number,
  face?: number,
): Vec3 {
  // Give each probe a private sequence so occlusion changes elsewhere don't
  // perturb its samples. A rotated Fibonacci lattice covers the whole sphere.
  function random() {
    seed = (seed + 0x9e3779b9) | 0
    let h = Math.imul(seed ^ (seed >>> 16), 0x21f0aaad)
    h = Math.imul(h ^ (h >>> 15), 0x735a2d97)
    return ((h ^ (h >>> 15)) >>> 0) / 4294967296
  }
  const phase = random() * 2 * Math.PI
  const offset = random()
  const goldenAngle = Math.PI * (3 - Math.sqrt(5))
  const hit: Hit = { distance: 0, axis: 0 }
  const p: Vec3 = [0, 0, 0],
    d: Vec3 = [0, 0, 0]
  const weight: Vec3 = [1, 1, 1],
    sum: Vec3 = [0, 0, 0]
  for (let s = 0; s < samples; s++) {
    const phi = phase + s * goldenAngle
    d[1] = 1 - 2 * ((s + offset) / samples)
    const radial = Math.sqrt(1 - d[1] * d[1])
    d[0] = Math.cos(phi) * radial
    d[2] = Math.sin(phi) * radial
    if (face !== undefined) {
      // A cosine-weighted hemisphere is the irradiance integral divided by π.
      const axis = face >> 1
      const u = (s + offset) / samples
      d[axis] = (face % 2 === 0 ? 1 : -1) * Math.sqrt(1 - u)
      d[(axis + 1) % 3] = Math.sqrt(u) * Math.cos(phi)
      d[(axis + 2) % 3] = Math.sqrt(u) * Math.sin(phi)
    }
    for (let i = 0; i < 3; i++) {
      p[i] = origin[i]
      weight[i] = 1
    }
    for (let depth = 0; ; depth++) {
      const box = trace(nodes, p, d, hit)
      const radiance = box ? box.emission : light.sky
      if (radiance) {
        for (let i = 0; i < 3; i++) sum[i] += weight[i] * radiance[i]
      }
      if (!box || depth === bounces) break

      for (let i = 0; i < 3; i++) {
        weight[i] *= box.albedo[i]
        p[i] += d[i] * hit.distance
      }
      if (weight[0] + weight[1] + weight[2] === 0) break
      const axis = hit.axis
      const sign = d[axis] < 0 ? 1 : -1
      const face = sign > 0 ? box.max[axis] : box.min[axis]
      p[axis] = face + sign * Math.max(1, Math.abs(face)) * 1e-10
      const cosine = sign * sun[axis]
      if (cosine > 0 && !trace(nodes, p, sun)) {
        for (let i = 0; i < 3; i++) {
          sum[i] += (weight[i] * light.sunColor[i] * cosine) / Math.PI
        }
      }

      // Cosine-weighted sampling cancels the Lambertian cosine and 1/pi.
      const u = random(),
        angle = random() * Math.PI * 2
      d[axis] = sign * Math.sqrt(1 - u)
      d[(axis + 1) % 3] = Math.sqrt(u) * Math.cos(angle)
      d[(axis + 2) % 3] = Math.sqrt(u) * Math.sin(angle)
    }
  }
  return [sum[0] / samples, sum[1] / samples, sum[2] / samples]
}

// Grow the valid field into solids one cell at a time. Average all neighbors
// in the previous layer so that ties don't depend on traversal direction.
function fill(data: Float32Array, size: Vec3, depth: Uint32Array, queue: Uint32Array, end: number) {
  const [nx, ny] = size
  const plane = nx * ny
  const count = depth.length
  const donors = new Uint8Array(count)
  for (let head = 0; head < end; head++) {
    const a = queue[head]
    const x = a % nx,
      y = Math.floor(a / nx) % ny
    const next = depth[a] + 1
    function visit(b: number) {
      if (!depth[b]) {
        queue[end++] = b
        depth[b] = next
      }
      if (depth[b] !== next) return
      for (let i = 0; i < 3; i++) data[b * 3 + i] += data[a * 3 + i]
      donors[b]++
    }
    if (donors[a] > 1) {
      for (let i = 0; i < 3; i++) data[a * 3 + i] /= donors[a]
    }
    if (x > 0) visit(a - 1)
    if (x + 1 < nx) visit(a + 1)
    if (y > 0) visit(a - nx)
    if (y + 1 < ny) visit(a + nx)
    if (a >= plane) visit(a - plane)
    if (a + plane < count) visit(a + plane)
  }
}

function validate(grid: Grid, boxes: BakeBox[], light: BakeOptions, samples: number, bounces: number) {
  const finite = (v: Vec3) => v.length === 3 && v.every(Number.isFinite)
  const color = (c: Vec3) => finite(c) && c.every((n) => n >= 0)
  if (
    !finite(grid.min) ||
    !finite(grid.max) ||
    !finite(grid.size) ||
    grid.size.some((n, i) => !Number.isSafeInteger(n) || n < 1 || grid.min[i] > grid.max[i])
  ) {
    throw new RangeError('Invalid probe grid bounds or size')
  }
  if (
    !Number.isSafeInteger(samples) ||
    samples < 1 ||
    !Number.isSafeInteger(bounces) ||
    bounces < 0 ||
    !Number.isFinite(light.seed ?? 1)
  )
    throw new RangeError('Invalid sample count, bounce count or seed')
  if (
    !finite(light.sunDir) ||
    Math.hypot(...light.sunDir) === 0 ||
    !color(light.sunColor) ||
    !color(light.sky)
  )
    throw new RangeError('Invalid sun direction or light color')
  for (const box of boxes) {
    if (
      !finite(box.min) ||
      !finite(box.max) ||
      box.min.some((n, i) => n >= box.max[i]) ||
      !color(box.albedo) ||
      box.albedo.some((n) => n > 1) ||
      (box.emission && !color(box.emission))
    ) {
      throw new RangeError('Invalid bake box bounds, albedo or emission')
    }
  }
}

/**
 * Bake mean incident radiance, excluding direct sunlight. Returns packed linear
 * RGB with X varying fastest, then Y, then Z. Probes in or on solid boxes are
 * filled from valid neighbors. A grid entirely inside solids returns black.
 */
export function bake(grid: Grid, boxes: BakeBox[], options: BakeOptions): Float32Array {
  const { samples = 96, bounces = 2, seed = 1, sunDir } = options
  validate(grid, boxes, options, samples, bounces)
  const length = Math.hypot(...sunDir)
  const sun: Vec3 = [sunDir[0] / length, sunDir[1] / length, sunDir[2] / length]
  const nodes = hierarchy(boxes)
  const { size, min, max } = grid
  const [nx, ny, nz] = size
  const count = nx * ny * nz
  const data = new Float32Array(count * 3)
  const queue = new Uint32Array(count),
    depth = new Uint32Array(count)
  const coord = (i: number, j: number) => min[i] + ((max[i] - min[i]) * j) / Math.max(1, size[i] - 1)
  let valid = 0
  for (let k = 0; k < count; k++) {
    const x = coord(0, k % nx)
    const y = coord(1, Math.floor(k / nx) % ny)
    const z = coord(2, Math.floor(k / (nx * ny)))
    if (
      boxes.some(
        (b) =>
          x >= b.min[0] &&
          x <= b.max[0] &&
          y >= b.min[1] &&
          y <= b.max[1] &&
          z >= b.min[2] &&
          z <= b.max[2],
      )
    )
      continue
    queue[valid++] = k
    depth[k] = 1
    const rng = seed ^ Math.imul(k, 0x85ebca6b)
    data.set(sampleProbe(nodes, [x, y, z], sun, options, samples, bounces, rng), k * 3)
  }
  if (valid !== count) fill(data, size, depth, queue, valid)
  return data
}
/** Build a reusable path tracer for the six axis-aligned surface hemispheres.
 * Faces follow BoxGeometry order +X, -X, +Y, -Y, +Z, -Z. */
export function surfaceTracer(boxes: BakeBox[], options: BakeOptions) {
  const { samples = 96, bounces = 2, sunDir, seed = 1 } = options
  validate({ size: [1, 1, 1], min: [0, 0, 0], max: [0, 0, 0] }, boxes, options, samples, bounces)
  const len = Math.hypot(...sunDir)
  const sun = sunDir.map((n) => n / len) as Vec3
  const nodes = hierarchy(boxes)
  return (p: Vec3, face: number, id: number): Vec3 => {
    if (!Number.isInteger(face) || face < 0 || face > 5) throw new RangeError('Unknown box face')
    return sampleProbe(nodes, p, sun, options, samples, bounces, seed ^ Math.imul(id, 0x85ebca6b), face)
  }
}
