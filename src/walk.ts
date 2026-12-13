import { Box3, MathUtils, Vector3, type PerspectiveCamera } from 'three'

type Point = [number, number, number]
export interface WalkerOptions {
  /** World-space position at the feet, in metres. */
  position?: Point
  /** Radians, with yaw zero facing -Z. */
  yaw?: number
  pitch?: number
  /** Eye height in metres and walking speed in metres per second. */
  height?: number
  speed?: number
  /** Initial jump velocity in metres per second. */
  jumpSpeed?: number
  ground?: (x: number, z: number) => number
}

export interface Move {
  forward: number
  right: number
  sprint: boolean
  jump: boolean
}

const radius = 0.29
const stepHeight = 0.32
const epsilon = 1e-6
const verticalLimit = Math.PI / 2 - 0.01
const clamp = MathUtils.clamp

function overlaps(box: Box3, x: number, z: number) {
  const dx = x - clamp(x, box.min.x, box.max.x)
  const dz = z - clamp(z, box.min.z, box.max.z)
  return dx * dx + dz * dz < radius * radius - epsilon
}

/** Upright, circular player on a height field with static axis-aligned solids. */
export class Walker {
  readonly position = new Vector3()
  readonly height: number
  speed: number
  readonly jumpSpeed: number
  yaw = 0
  pitch = 0
  grounded = false

  private readonly ground: (x: number, z: number) => number
  private readonly boxes = new Set<Box3>()
  private readonly velocity = new Vector3()
  private eyeOffset = 0
  private impact = 0

  /** Downward speed in m/s at ground contact. Retained while grounded so a
   * render spanning several physics steps can still read the impact. */
  get landingSpeed() {
    return this.impact
  }

  constructor(options: WalkerOptions = {}) {
    this.height = options.height ?? 1.65
    this.speed = options.speed ?? 3.4
    this.jumpSpeed = options.jumpSpeed ?? 5.9
    this.ground = options.ground ?? (() => 0)
    this.teleport(options.position ?? [0, 0, 0], options.yaw, options.pitch)
  }

  /** Register a solid in world coordinates. Call the returned function to remove it. */
  box(min: Point, max: Point): () => void {
    const solid = new Box3(new Vector3(...min), new Vector3(...max))
    if (solid.isEmpty()) throw new RangeError('Box maximum must be at least its minimum')
    this.boxes.add(solid)
    return () => {
      this.boxes.delete(solid)
    }
  }

  teleport(position: Point, yaw = this.yaw, pitch = this.pitch) {
    this.position.set(...position)
    this.velocity.set(0, 0, 0)
    this.eyeOffset = 0
    this.impact = 0
    this.yaw = yaw
    this.pitch = clamp(pitch, -verticalLimit, verticalLimit)
    const floor = this.floor(this.position.y + epsilon)
    this.grounded = this.position.y <= floor + epsilon
    if (this.grounded) this.position.y = floor
  }

  look(dx: number, dy: number) {
    this.yaw -= dx * 0.0024
    this.pitch = clamp(this.pitch - dy * 0.0024, -verticalLimit, verticalLimit)
  }

  apply(camera: PerspectiveCamera) {
    camera.position.copy(this.position)
    camera.position.y += this.height + this.eyeOffset
    camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ')
  }

  /** Supply a fixed interval in seconds, typically 1/60. */
  step(dt: number, move: Move) {
    if (dt <= 0) return
    const v = this.velocity
    const speed = (this.speed * (move.sprint ? 1.7 : 1)) / Math.max(1, Math.hypot(move.forward, move.right))
    const c = Math.cos(this.yaw),
      s = Math.sin(this.yaw)
    const response = 1 - Math.exp(-(this.grounded ? 18 : 5) * dt)
    v.x += ((move.right * c - move.forward * s) * speed - v.x) * response
    v.z += ((-move.forward * c - move.right * s) * speed - v.z) * response
    if (this.grounded && move.jump) {
      v.y = this.jumpSpeed
      this.grounded = false
    }
    // Keep even a fast sprint from crossing a thin wall in one test.
    const n = Math.max(1, Math.ceil((Math.hypot(v.x, v.z) * dt) / (radius * 0.5)))
    for (let i = 0; i < n; i++) this.integrate(dt / n)
  }

  private floor(limit: number) {
    const { x, z } = this.position
    let y = this.ground(x, z)
    for (const b of this.boxes) {
      if (b.max.y > y && b.max.y <= limit && overlaps(b, x, z)) y = b.max.y
    }
    return y
  }

  private ceiling() {
    const { x, y, z } = this.position
    let top = Infinity
    for (const b of this.boxes) {
      if (b.min.y >= y + this.height + 0.12 - epsilon && b.min.y < top && overlaps(b, x, z)) top = b.min.y
    }
    return top - this.height - 0.12
  }

  private integrate(dt: number) {
    const p = this.position,
      v = this.velocity
    const { x, y, z } = p
    const maxRise = y + (this.grounded ? stepHeight : 0) + epsilon
    p.x += v.x * dt
    p.z += v.z * dt
    // A discontinuity in a height field acts like a wall. Preserve tangential movement.
    if (this.ground(p.x, p.z) > maxRise) {
      if (this.ground(p.x, z) <= maxRise) p.z = z
      else if (this.ground(x, p.z) <= maxRise) p.x = x
      else {
        p.x = x
        p.z = z
      }
    }

    // Re-check headroom after projection, especially at door frames and inside corners.
    for (let pass = 0; pass < 4; pass++) {
      const limit = Math.min(maxRise, this.ceiling() + epsilon)
      let blocked = false
      for (const b of this.boxes) {
        if (b.max.y <= limit || b.min.y >= y + this.height + 0.12 - epsilon) continue
        if (!overlaps(b, p.x, p.z)) continue
        this.slide(b)
        blocked = true
      }
      if (!blocked && this.ground(p.x, p.z) <= limit) break
      if (pass === 3) {
        p.x = x
        p.z = z
      }
    }

    const ceiling = this.ceiling()
    const floor = this.floor(Math.min(maxRise, ceiling + epsilon))
    this.eyeOffset *= Math.exp(-13 * dt)
    if (this.grounded && floor >= y - stepHeight - epsilon) {
      // Feet change levels instantly. Ease the view over stair edges.
      this.eyeOffset = clamp(this.eyeOffset + y - floor, -stepHeight, stepHeight)
      p.y = floor
    } else {
      v.y -= 18 * dt
      p.y += v.y * dt
      if (p.y >= ceiling) {
        p.y = ceiling
        v.y = 0
      }
      this.grounded = p.y <= floor
      this.impact = this.grounded ? Math.max(0, -v.y) : 0
      if (this.grounded) {
        p.y = floor
        v.y = 0
      }
    }
    this.eyeOffset = Math.min(this.eyeOffset, ceiling - p.y)
  }

  private slide(b: Box3) {
    const p = this.position,
      v = this.velocity
    let nx = p.x - clamp(p.x, b.min.x, b.max.x)
    let nz = p.z - clamp(p.z, b.min.z, b.max.z)
    let distance = Math.hypot(nx, nz)
    if (distance > 0) {
      nx /= distance
      nz /= distance
    } else {
      // A newly registered solid can contain the centre. Exit through its nearest side.
      const dx = Math.min(p.x - b.min.x, b.max.x - p.x)
      const dz = Math.min(p.z - b.min.z, b.max.z - p.z)
      if (dx < dz) nx = p.x - b.min.x < b.max.x - p.x ? -1 : 1
      else nz = p.z - b.min.z < b.max.z - p.z ? -1 : 1
      distance = -Math.min(dx, dz)
    }
    p.x += nx * (radius - distance)
    p.z += nz * (radius - distance)
    const inward = Math.min(0, v.x * nx + v.z * nz)
    v.x -= nx * inward
    v.z -= nz * inward
  }
}
