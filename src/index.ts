import { BufferGeometry, Material, PerspectiveCamera, Scene, Texture, Vector3, WebGLRenderer } from 'three'
import { Lighting, type LightOptions } from './lighting.js'
import { Walker, type WalkerOptions } from './walk.js'
import { Controls } from './input.js'
import { Budget, type Quality } from './quality.js'
import { Pipeline } from './post.js'
export { Pipeline } from './post.js'
export * from './lighting.js'
export * from './quality.js'
export * from './walk.js'
export * from './input.js'
export * from './batch.js'
export * from './atlas.js'
export * from './audio.js'
export * from './planar.js'
export * from './hdr.js'

export interface WorldOptions {
  canvas: HTMLCanvasElement
  light?: LightOptions
  start?: WalkerOptions
  fov?: number
  quality?: Quality
  /** Internal pixel count limit, excluding the final screen resolve. */
  pixelBudget?: number
}
export interface Interaction {
  position: Vector3
  label: string
  distance?: number
  use: () => void
}

/** A self-contained viewport. The host supplies scene content and any UI. */
export class World {
  readonly renderer
  readonly scene = new Scene()
  readonly camera
  readonly light
  readonly player
  readonly controls
  readonly pipeline
  readonly time = { value: 0 }
  readonly budget = new Budget()
  readonly targets = new Set<Interaction>()
  focus?: Interaction
  onPause?: () => void
  beforeRender?: (renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera) => void
  onDispose?: () => void
  onFrame?: (dt: number, time: number) => void
  onFocus?: (target?: Interaction) => void
  private started = false
  private running = false
  private last = 0
  private debt = 0
  private raf = 0
  private width = 1
  private height = 1
  private readonly resizeObserver
  private readonly forward = new Vector3()
  private readonly offset = new Vector3()
  private readonly previousEye = new Vector3()
  private interpolating = false
  private readonly events = new AbortController()

  constructor(private readonly options: WorldOptions) {
    const { canvas, light, start, quality = 'auto', fov = 61 } = options
    this.renderer = new WebGLRenderer({
      canvas,
      powerPreference: 'high-performance',
      alpha: false,
      antialias: false,
    })
    this.renderer.info.autoReset = false
    this.camera = new PerspectiveCamera(fov, 1, 0.055, 600)
    this.light = new Lighting(light)
    this.pipeline = new Pipeline(this.renderer, this.light)
    this.player = new Walker(start)
    this.controls = new Controls(canvas, this.player, (action) => {
      if (action === 'pause') this.onPause?.()
      else this.focus?.use()
    })
    this.budget.set(quality)
    this.resizeObserver = new ResizeObserver(() => {
      this.resize()
      if (!this.running && this.started) this.draw()
    })
    this.resizeObserver.observe(canvas)
    this.resize()
    canvas.addEventListener(
      'webglcontextrestored',
      () => {
        this.light.dirty = true
      },
      { signal: this.events.signal },
    )
    document.addEventListener(
      'visibilitychange',
      () => {
        this.last = 0
      },
      { signal: this.events.signal },
    )
  }
  private resize() {
    const { canvas, pixelBudget = 2560 * 1440 } = this.options
    const w = Math.max(canvas.clientWidth, 1),
      h = Math.max(canvas.clientHeight, 1)
    const ratio = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(pixelBudget / (w * h)))
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    const width = Math.round(w * ratio),
      height = Math.round(h * ratio)
    if (width !== canvas.width || height !== canvas.height) this.renderer.setSize(width, height, false)
    this.width = Math.max(1, Math.round(width * this.budget.scale))
    this.height = Math.max(1, Math.round(height * this.budget.scale))
    this.pipeline.resize(this.width, this.height)
    this.pipeline.aa.value = this.budget.scale > 0.65
    this.pipeline.occlusion.value = this.budget.scale > 0.7
  }
  setQuality(mode: Quality) {
    // Preserve a settled adaptive tier across same-world travel.
    if (mode === this.budget.mode) return
    this.budget.set(mode)
    this.resize()
  }
  stats() {
    const { calls, triangles } = this.renderer.info.render
    return { width: this.width, height: this.height, draws: calls, triangles }
  }
  interact(target: Interaction) {
    this.targets.add(target)
    return () => {
      this.targets.delete(target)
    }
  }
  private select() {
    this.camera.getWorldDirection(this.forward)
    let best: Interaction | undefined,
      score = -1
    for (const target of this.targets) {
      this.offset.subVectors(target.position, this.camera.position)
      const distance = this.offset.length()
      if (distance > (target.distance ?? 3)) continue
      const dot = this.forward.dot(this.offset.normalize())
      if (dot <= 0.25 || dot <= score) continue
      const screen = this.offset.copy(target.position).project(this.camera)
      if (Math.abs(screen.x) <= 1 && Math.abs(screen.y) <= 1 && Math.abs(screen.z) <= 1) {
        best = target
        score = dot
      }
    }
    if (this.focus !== best) {
      this.focus = best
      this.onFocus?.(best)
    }
  }
  draw(dt = 0) {
    const step = 1 / 90
    this.debt += Math.min(0.09, dt)
    while (this.debt >= step) {
      if (this.controls.enabled) {
        this.player.apply(this.camera)
        this.previousEye.copy(this.camera.position)
        this.player.step(step, this.controls.sample())
        this.interpolating = true
      } else this.interpolating = false
      this.debt -= step
    }
    this.time.value += dt
    this.player.apply(this.camera)
    // Fixed simulation steps with a smooth camera at arbitrary display rates.
    if (
      this.interpolating &&
      this.controls.enabled &&
      this.camera.position.distanceToSquared(this.previousEye) < 0.09
    ) {
      this.camera.position.lerp(this.previousEye, 1 - this.debt / step)
    }
    this.onFrame?.(dt, this.time.value)
    if (this.targets.size || this.focus) this.select()
    this.light.refresh(this.renderer, this.scene)
    this.renderer.info.reset()
    this.beforeRender?.(this.renderer, this.scene, this.camera)
    this.pipeline.render(this.renderer, this.scene, this.camera)
  }
  private tick = (ms: number) => {
    if (!this.running) return
    // The browser can timestamp the first callback before the starting
    // gesture finishes. A long unlock or resume must not become a catch-up
    // movement on the very next frame. Stay on the RAF clock thereafter.
    const elapsed = this.last ? Math.max(0, ms - this.last) * 0.001 : 0
    this.last = this.last ? Math.max(ms, this.last) : Math.max(ms, performance.now())
    if (this.budget.sample(elapsed)) this.resize()
    this.draw(Math.min(elapsed, 0.1))
    if (this.running) this.raf = requestAnimationFrame(this.tick)
  }
  start() {
    if (this.running) return
    this.running = this.started = true
    this.last = 0
    this.raf = requestAnimationFrame(this.tick)
  }
  stop() {
    this.running = false
    cancelAnimationFrame(this.raf)
  }
  /** Owns resources in scene, including material texture uniforms. */
  dispose() {
    this.stop()
    this.resizeObserver.disconnect()
    this.events.abort()
    this.controls.dispose()
    this.targets.clear()
    const resources = new Set<Material | Texture | BufferGeometry>()
    this.scene.traverse((o) => {
      if ('geometry' in o && o.geometry instanceof BufferGeometry) resources.add(o.geometry)
      if (!('material' in o)) return
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        if (!(m instanceof Material)) continue
        resources.add(m)
        for (const value of Object.values(m)) if (value instanceof Texture) resources.add(value)
        if ('uniforms' in m)
          for (const u of Object.values(m.uniforms as Record<string, { value: unknown }>)) {
            if (u.value instanceof Texture) resources.add(u.value)
          }
      }
    })
    resources.delete(this.light.uniforms.probes.value)
    resources.delete(this.light.uniforms.shadowDepth.value)
    resources.forEach((r) => r.dispose())
    this.onDispose?.()
    this.scene.clear()
    this.pipeline.dispose()
    this.light.dispose()
    this.renderer.dispose()
  }
}
export * from './director.js'
export * from './gait.js'
export * from './menu-sound.js'
export * from './foliage.js'
