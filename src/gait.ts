import { MathUtils, Vector3 } from 'three'
import type { World } from './index.js'
import type { Soundscape, SoundFrame, Surface } from './audio.js'

export interface WalkingSurface extends Pick<SoundFrame, 'surface' | 'indoor' | 'water' | 'machinery'> {
  speed?: number
}
export interface WalkingOptions {
  environment: (x: number, z: number) => WalkingSurface
  onContact?: (x: number, z: number, surface: Surface, impact: number) => void
  baseFov?: number
  portraitFov?: number
}

/** Connect physical travel, sound cadence and first-person motion. Call once per
 * rendered frame, after Walker.apply and before any cinematic camera override. */
export class Gait {
  private readonly prev = new Vector3()
  private crouch = 0
  private fov
  private yaw
  private pitch
  private amplitude = 0
  private lean = 0
  private landingDepth = 0
  private landingAge = 0
  private airborne = false
  private initialized = false
  constructor(
    private w: World,
    private sound: Soundscape,
    private options: WalkingOptions,
  ) {
    this.fov = w.camera.fov
    this.yaw = w.player.yaw
    this.pitch = w.player.pitch
  }
  reset() {
    this.initialized = false
    this.airborne = false
    this.lean = this.amplitude = this.crouch = this.landingDepth = this.landingAge = 0
  }
  update(dt: number, prefs: { movement: boolean; crouching: boolean }) {
    const { player, camera, controls } = this.w
    const { x, z } = camera.position,
      y = player.position.y
    const { grounded } = player,
      { prev } = this
    const { surface, indoor, water, machinery, speed = 2.31 } = this.options.environment(x, z)
    const distance = Math.hypot(x - prev.x, z - prev.z)
    const reset = !this.initialized || distance > 0.9 || Math.abs(y - prev.y) > 0.8
    if (reset) {
      this.reset()
      this.initialized = true
      prev.set(x, y, z)
    }
    const velocity = dt > 0 && !reset ? Math.min(5, distance / dt) : 0
    const phase = this.sound.phase
    if (this.landingDepth) this.landingAge += dt
    if (!prefs.movement || this.landingAge > 0.5) this.landingDepth = 0
    if (controls.enabled) {
      this.sound.update(reset ? 0 : dt, {
        x,
        y,
        z,
        yaw: player.yaw,
        grounded,
        landingSpeed: player.landingSpeed,
        surface,
        indoor,
        water,
        machinery,
      })
      if (grounded && this.airborne && player.landingSpeed > 0) {
        this.landingDepth = prefs.movement ? Math.min(0.105, player.landingSpeed * 0.013) : 0
        this.landingAge = 0
        this.options.onContact?.(x, z, surface, 1.7)
      }
      this.airborne = !grounded
      if (grounded && Math.floor(phase / Math.PI) !== Math.floor(this.sound.phase / Math.PI)) {
        const d = this.sound.phase < Math.PI ? 0.14 : -0.14
        this.options.onContact?.(x + d * Math.cos(player.yaw), z - d * Math.sin(player.yaw), surface, 0.86)
      }
      player.speed = speed * (prefs.crouching ? 0.54 : 1)
    }
    const damp = (a: number, b: number, k: number) => MathUtils.damp(a, b, k, dt)
    this.amplitude = damp(this.amplitude, grounded ? Math.min(1.48, velocity / 2.31) : 0, 11)
    if (dt > 0 && !reset)
      this.lean = damp(
        this.lean,
        ((x - prev.x) * Math.cos(player.yaw) - (z - prev.z) * Math.sin(player.yaw)) / dt,
        10,
      )
    const step = this.sound.phase,
      amp = this.amplitude
    prev.set(x, y, z)
    this.crouch = damp(this.crouch, prefs.crouching ? 0.59 : 0, 12)
    camera.position.y -= this.crouch
    // A consistent response for small corrections and broad turns. Teleports
    // reset the view explicitly. A fast mouse sweep should never bypass damping.
    const easing = prefs.movement && dt > 0 && !reset ? 1 - Math.exp(-86 * dt) : 1
    this.yaw += (player.yaw - this.yaw) * easing
    this.pitch += (player.pitch - this.pitch) * easing
    camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ')
    const target =
      (camera.aspect < 0.87 ? (this.options.portraitFov ?? 74) : (this.options.baseFov ?? 63)) +
      (prefs.movement ? MathUtils.smoothstep(amp, 1, 1.41) * 3.4 : 0)
    this.fov = reset ? target : damp(this.fov, target, 5)
    if (Math.abs(camera.fov - this.fov) > 0.001) {
      camera.fov = this.fov
      camera.updateProjectionMatrix()
    }
    if (prefs.movement && controls.enabled) {
      // Start at zero displacement and velocity, compress over 60 ms, then
      // recover smoothly. Only the landing offset follows this curve.
      const t = this.landingAge / 0.06
      const land = this.landingDepth ? this.landingDepth * (t * Math.exp(1 - t)) ** 2 : 0
      const sway = 0.031 * Math.sin(step) * amp
      camera.position.x += sway * Math.cos(player.yaw)
      camera.position.z -= sway * Math.sin(player.yaw)
      camera.position.y +=
        -Math.cos(2 * step) * 0.022 * amp - land + 0.0023 * Math.sin(this.w.time.value * 1.91)
      camera.rotation.z += -0.005 * this.lean + 0.0065 * amp * Math.sin(step - 0.4)
      camera.rotation.x += 0.0028 * amp * Math.sin(2 * step) - land * 0.083
    }
  }
}
