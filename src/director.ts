import type { World } from './index.js'
import type { Quality } from './quality.js'

/** Maps may add any scene-specific services to this contract. */
export interface WorldMap {
  w: World
  sound?: { suspend(): void; resume(): void }
}
export interface Arrival {
  position: [number, number, number]
  yaw?: number
  pitch?: number
}
export type MapFactory<T extends WorldMap> = (canvas: HTMLCanvasElement) => Promise<T> | T

/** Owns active and staging canvases. Incoming maps must be ready to draw when
 * their factory resolves. The outgoing map survives until the first good frame. */
export class MapDirector<K extends string, T extends WorldMap> {
  private current?: { id: K; map: T; canvas: HTMLCanvasElement }
  private staging?: HTMLCanvasElement
  private loading = false
  private disposed = false
  private playing = false
  private quality: Quality = 'auto'
  private readonly factories = new Map<K, MapFactory<T>>()
  constructor(private readonly host: HTMLElement) {}
  get id() {
    return this.current?.id
  }
  get active() {
    return this.current?.map
  }
  get canvas() {
    return this.current?.canvas
  }
  get busy() {
    return this.loading
  }
  get running() {
    return this.playing
  }
  register(id: K, build: MapFactory<T>) {
    if (this.disposed) throw Error('Map director is disposed')
    if (this.factories.has(id)) throw Error('Duplicate map ' + id)
    this.factories.set(id, build)
    return this
  }
  setQuality(mode: Quality) {
    this.quality = mode
    this.active?.w.setQuality(mode)
  }
  pause() {
    this.playing = false
    const map = this.active
    if (!map) return
    map.w.controls.enabled = false
    map.w.stop()
    map.sound?.suspend()
  }
  resume(lock = true) {
    const map = this.active
    if (!map || this.loading || this.playing) return
    this.playing = true
    this.canvas?.focus({ preventScroll: true })
    map.w.controls.enabled = true
    map.sound?.resume()
    if (lock) map.w.controls.lock()
    map.w.start()
  }
  /** Travel always lands paused. The host decides when to enable input, allowing
   * loading curtains or a title screen to finish. Re-selecting a map reuses it. */
  async travel(id: K, arrival?: Arrival, prepare?: (map: T) => void) {
    if (this.disposed) throw Error('Map director is disposed')
    if (this.loading) throw Error('Travel in progress')
    const build = this.factories.get(id)
    if (!build) throw Error('Unknown map ' + id)
    this.loading = true
    const previous = this.current
    const reuse = previous?.id === id
    const canvas = reuse ? previous.canvas : this.host.ownerDocument.createElement('canvas')
    let map: T | undefined
    try {
      this.pause()
      if (this.disposed) throw Error('Map director is disposed')
      if (!reuse) {
        this.staging = canvas
        canvas.tabIndex = 0
        canvas.style.width = '100%'
        canvas.style.height = '100%'
        canvas.style.visibility = 'hidden'
        canvas.setAttribute('aria-label', id)
        this.host.prepend(canvas)
      }
      map = reuse ? previous.map : await build(canvas)
      if (this.disposed) throw Error('Map director is disposed')
      map.w.stop()
      if (!reuse) map.sound?.suspend()
      map.w.controls.enabled = false
      map.w.setQuality(this.quality)
      if (arrival) map.w.player.teleport(arrival.position, arrival.yaw, arrival.pitch)
      prepare?.(map)
      if (this.disposed) throw Error('Map director is disposed')
      map.w.draw(0)
      if (this.disposed) throw Error('Map director is disposed')
      canvas.style.visibility = ''
      if (!reuse && previous) this.release(previous)
      this.current = { id, map, canvas }
      return map
    } catch (error) {
      if (!reuse) {
        if (map) this.release({ map, canvas })
        else canvas.remove()
      }
      throw error
    } finally {
      this.loading = false
      this.staging = undefined
    }
  }
  private release({ map, canvas }: { map: T; canvas: HTMLCanvasElement }) {
    map.w.dispose()
    canvas.remove()
    // The canvas belongs exclusively to this director. Retire its WebGL
    // context immediately, even if the browser delays garbage collection.
    map.w.renderer.forceContextLoss()
  }
  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.staging?.remove()
    try {
      this.pause()
    } finally {
      if (this.current) this.release(this.current)
      this.current = undefined
      this.factories.clear()
    }
  }
}

/** The compositor animates the frozen image without another GPU scene draw.
 * Put WebGL and optional WebGPU canvases together inside this element. */
export class PauseEffect {
  private readonly effect: Animation
  constructor(layer: HTMLElement, duration = 720) {
    this.effect = layer.animate(
      [
        { filter: 'grayscale(0) contrast(1) brightness(1)', transform: 'scale(1)' },
        {
          filter: 'grayscale(.54) contrast(1.085) brightness(.965)',
          transform: 'scale(1.012)',
          offset: 0.5,
        },
        { filter: 'grayscale(1) contrast(1.12) brightness(.9)', transform: 'scale(1.026)' },
      ],
      { duration: Math.max(1, duration), easing: 'cubic-bezier(.42,0,.42,1)', fill: 'both' },
    )
    this.effect.pause()
    this.effect.currentTime = 0
    this.effect.cancel()
  }
  set(paused: boolean, instant = false) {
    const a = this.effect
    if (!paused && a.playState === 'idle') return
    a.onfinish = null
    if (instant || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      if (!paused) {
        a.cancel()
        return
      }
      a.pause()
      a.currentTime = a.effect!.getComputedTiming().endTime ?? 1
      return
    }
    const speed = paused ? 1 : -1
    if (paused && a.playState === 'finished' && a.playbackRate > 0) return
    if (a.playState === 'idle') a.currentTime = 0
    if (!paused && Number(a.currentTime) <= 0) {
      a.cancel()
      return
    }
    a.playbackRate = speed
    if (!paused)
      a.onfinish = () => {
        if (a.playbackRate < 0) a.cancel()
      }
    a.play()
  }
  dispose() {
    this.effect.cancel()
  }
}
