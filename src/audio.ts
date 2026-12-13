import { foley } from './foley.js'
import { shrineContact, type ShrineCue } from './shrine-sound.js'
export type { ShrineCue } from './shrine-sound.js'

export type Surface = 'stone' | 'wood' | 'gravel' | 'grass' | 'water'
export interface SoundFrame {
  /** Player feet in metres. Use the physical position, before applying camera bob. */
  x: number
  y: number
  z: number
  yaw: number
  grounded: boolean
  /** Positive downward speed in m/s at contact, if supplied by physics. */
  landingSpeed?: number
  surface: Surface
  /** Amount of enclosure and proximity to running water, each in [0, 1]. */
  indoor: number
  water: number
  /** Gain of the optional ventilation and pump sound. */
  machinery?: number
}

const clamp = (x: number) => Math.max(0, Math.min(1, x))
const random = (min: number, max: number) => min + Math.random() * (max - min)
const starts: Record<Surface, number> = { stone: 0, wood: 6, gravel: 10, grass: 14, water: 18 }

/** Two decorrelated noise channels for wind, distant foliage and close cloth friction. */
function noise(context: AudioContext) {
  const buffer = context.createBuffer(2, Math.round(context.sampleRate * 4.7), context.sampleRate)
  for (let c = 0; c < 2; c++) {
    const channel = buffer.getChannelData(c)
    for (let i = 0; i < channel.length; i++) channel[i] = random(-1, 1)
  }
  return buffer
}

/** First wall returns, then a short, diffuse tail. No direct sound in this impulse. */
function room(context: AudioContext) {
  const rate = context.sampleRate
  const ir = context.createBuffer(2, Math.ceil(rate * 0.41), rate)
  const onset = Math.round(rate * 0.033)
  const decay = Math.exp(-1 / (rate * 0.072))
  for (let c = 0; c < 2; c++) {
    const samples = ir.getChannelData(c)
    for (const [delay, amount] of [
      [0.013, 0.32],
      [0.024, -0.23],
      [0.043, 0.18],
      [0.059, 0.11],
    ]) {
      samples[Math.round(rate * (delay + random(-0.002, 0.002)))] = amount
    }
    let low = 0,
      gain = 0.048 * Math.pow(decay, onset)
    for (let i = onset; i < samples.length; i++) {
      low += 0.41 * (random(-1, 1) - low)
      samples[i] += low * gain
      gain *= decay
    }
  }
  const effect = context.createConvolver()
  effect.normalize = false
  effect.buffer = ir
  return effect
}

class Mixer {
  readonly context = new AudioContext({ latencyHint: 'interactive' })
  readonly ready: Promise<void>
  readonly master = this.context.createGain()
  private readonly footsteps = this.context.createGain()
  private readonly exterior = this.context.createGain()
  private readonly distance = this.context.createGain()
  private readonly motor = this.context.createGain()
  private readonly wet = this.context.createGain()
  private rustle?: AudioBuffer
  private readonly wind = this.context.createBiquadFilter()
  private readonly leaves = this.context.createGain()
  private readonly current = this.context.createStereoPanner()
  private readonly last = [-1, -1]
  private readonly contacts = new Set<AudioBufferSourceNode>()
  private eaves?: ConvolverNode
  private nextBird = random(1.5, 4)
  private bird = 0
  private sprite?: AudioBuffer

  constructor() {
    const ctx = this.context
    this.master.gain.value = this.distance.gain.value = this.wet.gain.value = 0
    this.master.connect(ctx.destination)
    this.footsteps.connect(this.master)
    this.exterior.connect(this.master)
    this.current.connect(this.distance).connect(this.master)
    this.motor.gain.value = 0
    this.motor.connect(this.master)
    this.ready = this.prepare()
  }

  private async prepare() {
    // Keep context activation in the gesture. Give input and rendering a turn
    // before building the ambient loops and the room's impulse response.
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    const ctx = this.context
    if (ctx.state === 'closed') return
    this.rustle = noise(ctx)
    const hall = room(ctx)
    this.footsteps.connect(hall)
    this.motor.connect(hall)
    hall.connect(this.wet).connect(this.master)
    this.wind.type = 'bandpass'
    this.wind.Q.value = 0.68
    this.wind.frequency.value = 215
    const windLevel = ctx.createGain()
    windLevel.gain.value = 0.079
    this.loop(this.rustle, 0, this.rustle.duration, 0.81)
      .connect(this.wind)
      .connect(windLevel)
      .connect(this.exterior)
    const canopy = ctx.createBiquadFilter()
    canopy.type = 'bandpass'
    canopy.frequency.value = 1660
    canopy.Q.value = 0.65
    this.leaves.gain.value = 0.012
    this.loop(this.rustle, 0, this.rustle.duration, 1.17)
      .connect(canopy)
      .connect(this.leaves)
      .connect(this.exterior)
    // Broad-band ventilation and a quieter compressor rasp. The two staggered
    // loops share no tonal source and follow the room's early reflections.
    for (const [hz, level] of [
      [112, 1.75],
      [305, 0.26],
      [1085, 0.087],
    ]) {
      const band = ctx.createBiquadFilter()
      band.type = 'bandpass'
      band.frequency.value = hz
      band.Q.value = hz === 112 ? 2.45 : 1.4
      const weight = ctx.createGain()
      weight.gain.value = level
      this.loop(this.rustle, 0, this.rustle.duration, random(0.58, 1.08))
        .connect(band)
        .connect(weight)
        .connect(this.motor)
    }
    const binary = atob(foley)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    return ctx.decodeAudioData(bytes.buffer).then((sprite) => {
      if (ctx.state === 'closed') return
      this.sprite = sprite
      // Short equal-power crossfade at the loop boundary protects against MP3 padding.
      const overlap = Math.floor(0.12 * ctx.sampleRate)
      const stream = ctx.createBuffer(1, Math.floor(5.72 * ctx.sampleRate), ctx.sampleRate)
      const water = stream.getChannelData(0),
        source = sprite.getChannelData(0)
      const start = Math.floor(15.88 * ctx.sampleRate)
      water.set(source.subarray(start, start + water.length))
      for (let i = 0; i < overlap; i++) {
        const angle = (i / overlap) * Math.PI * 0.5
        water[i] = water[i] * Math.sin(angle) + source[start + stream.length + i] * Math.cos(angle)
      }
      // The two banks have different rates and start offsets, so they drift independently.
      for (const side of [-1, 1]) {
        const pan = ctx.createStereoPanner()
        pan.pan.value = side * 0.65
        this.loop(stream, 0, stream.duration, side < 0 ? 0.94 : 1.13, side < 0 ? 0 : 2.6)
          .connect(pan)
          .connect(this.current)
      }
    })
  }

  private loop(buffer: AudioBuffer, start: number, end: number, rate: number, offset = 0) {
    const node = this.context.createBufferSource()
    node.buffer = buffer
    node.loop = true
    node.loopStart = start
    node.loopEnd = end
    node.playbackRate.value = rate
    node.start(0, offset)
    return node
  }

  private play(
    offset: number,
    seconds: number,
    rate: number,
    level: number,
    pan: number,
    bus: GainNode,
    delay = 0,
  ) {
    if (!this.sprite) return
    const ctx = this.context
    const source = ctx.createBufferSource()
    const gain = ctx.createGain()
    const panner = ctx.createStereoPanner()
    panner.pan.value = pan
    source.buffer = this.sprite
    source.playbackRate.value = rate
    const when = ctx.currentTime + delay
    const end = when + seconds / rate
    gain.gain.setValueAtTime(0, when)
    gain.gain.linearRampToValueAtTime(level, when + 0.003)
    gain.gain.setValueAtTime(level, end - 0.045)
    gain.gain.linearRampToValueAtTime(0, end)
    source.connect(gain).connect(panner).connect(bus)
    source.start(when, offset, seconds)
  }

  private shoe(surface: Surface, foot: number, level: number, rate: number, delay = 0) {
    const count = surface === 'stone' ? 3 : 2
    let clip = starts[surface] + foot + Math.floor(random(0, count)) * 2
    if (this.last[foot] === clip) clip = starts[surface] + ((clip - starts[surface] + 2) % (count * 2))
    this.last[foot] = clip
    const pan = foot ? 0.18 : -0.18
    this.play(
      clip * 0.5,
      0.5,
      rate * random(0.935, 1.055),
      level * random(0.89, 1.06),
      pan,
      this.footsteps,
      delay,
    )
  }

  private friction(level: number, delay: number, hz: number) {
    if (!this.rustle) return
    const ctx = this.context
    const swish = ctx.createBufferSource()
    swish.buffer = this.rustle
    const shape = ctx.createBiquadFilter()
    shape.type = 'bandpass'
    shape.frequency.value = hz
    shape.Q.value = 0.66
    const gain = ctx.createGain()
    const when = ctx.currentTime + delay
    gain.gain.setValueAtTime(0, when)
    gain.gain.linearRampToValueAtTime(level, when + (hz < 250 ? 0.013 : 0.058))
    gain.gain.exponentialRampToValueAtTime(0.00001, when + 0.25)
    swish.connect(shape).connect(gain).connect(this.footsteps)
    swish.start(when, random(0, 4), 0.26)
  }

  step(surface: Surface, foot: number, speed: number) {
    const effort = clamp(speed / 5.5)
    this.shoe(surface, foot, 0.17 + 0.24 * effort, 0.92 + 0.15 * effort)
    this.friction(0.016 + 0.025 * effort, 0.095, random(680, 1320))
  }

  jump(surface: Surface, foot: number) {
    this.shoe(surface, foot, 0.19, 1.14)
    this.friction(0.063, 0.018, 870)
  }

  land(surface: Surface, foot: number, downSpeed: number) {
    const force = clamp(downSpeed / 8)
    this.shoe(surface, foot, 0.18 + 0.36 * force, 1 - 0.18 * force)
    this.shoe(surface, 1 - foot, 0.1 + 0.24 * force, 0.98 - 0.12 * force, 0.052)
    this.friction(0.45 * force, 0, 125)
    this.friction(0.048 * force, 0.06, 850)
  }

  shrine(cue: ShrineCue) {
    const ctx = this.context
    if (!this.eaves) {
      // A light early return from the porch even when the player is outdoors.
      this.eaves = room(ctx)
      const send = ctx.createGain()
      send.gain.value = 0.46
      this.eaves.connect(send).connect(this.master)
    }
    const source = ctx.createBufferSource()
    source.buffer = shrineContact(ctx, cue)
    source.connect(this.master)
    source.connect(this.eaves)
    this.contacts.add(source)
    source.onended = () => {
      this.contacts.delete(source)
      source.disconnect()
    }
    source.start()
  }

  stopShrine() {
    for (const source of this.contacts) source.stop()
    this.contacts.clear()
    this.eaves?.disconnect()
    this.eaves = undefined
  }

  mix(frame: SoundFrame) {
    const t = this.context.currentTime,
      enclosure = clamp(frame.indoor)
    this.wet.gain.setTargetAtTime(0.76 * enclosure, t, 0.12)
    this.exterior.gain.setTargetAtTime(1 - 0.88 * enclosure, t, 0.27)
    this.motor.gain.setTargetAtTime(
      0.37 * clamp(frame.machinery ?? 0) * (0.9 + 0.1 * Math.sin(t * 2.8)),
      t,
      0.16,
    )
    this.distance.gain.setTargetAtTime(0.16 * clamp(frame.water), t, 0.22)
    this.current.pan.setTargetAtTime(0.25 * Math.sin(frame.yaw + 0.3), t, 0.13)
    const breeze = 0.5 + 0.27 * Math.sin(t * 0.54) + 0.23 * Math.sin(t * 1.31 + 2)
    this.wind.frequency.setTargetAtTime(159 + 173 * breeze, t, 0.21)
    this.leaves.gain.setTargetAtTime(0.007 + 0.015 * breeze * breeze, t, 0.19)
    if (this.sprite && t >= this.nextBird) {
      this.nextBird = t + random(6, 17)
      this.bird = (this.bird + Math.floor(random(1, 4))) % 4
      this.play(
        11 + 1.2 * this.bird,
        1.2,
        random(0.88, 1.06),
        random(0.054, 0.105),
        random(-0.86, 0.86),
        this.exterior,
      )
    }
  }
}

/** Optional local Web Audio layer. The simulation clock also works with no audio device. */
export class Soundscape {
  private mixer?: Mixer
  private disposed = false
  private level = 0.8
  private angle = Math.PI * 0.72
  private speed = 0
  private previous?: SoundFrame
  private falling = 0
  private airborne = 0

  /** Radians. Left and right contacts occur at multiples of pi, even while muted. */
  get phase() {
    return this.angle
  }
  get volume() {
    return this.level
  }
  set volume(value: number) {
    this.level = Number.isFinite(value) ? clamp(value) : 0
    if (!this.level) this.stopShrine()
    if (this.mixer)
      this.mixer.master.gain.setTargetAtTime(this.level, this.mixer.context.currentTime, 0.035)
  }

  /** Call inside a user gesture. No network requests or audio allocation before this. */
  async unlock() {
    if (this.disposed || typeof AudioContext === 'undefined') return
    const mixer = (this.mixer ??= new Mixer())
    this.volume = this.level
    await Promise.all([mixer.context.resume(), mixer.ready])
  }
  /** Call at first coin impact, start of a rope pull, each hand contact or a bow. */
  shrine(cue: ShrineCue) {
    if (this.level && this.mixer?.context.state === 'running') this.mixer.shrine(cue)
  }
  /** Cancel any contacts and their reflections when leaving an interaction. */
  stopShrine() {
    this.mixer?.stopShrine()
  }
  suspend() {
    void this.mixer?.context.suspend()
    this.previous = undefined
  }
  resume() {
    if (!this.mixer) return
    const { master, context } = this.mixer
    const now = context.currentTime
    master.gain.cancelScheduledValues(now)
    master.gain.setValueAtTime(0, now)
    master.gain.setTargetAtTime(this.level, now, 0.086)
    void context.resume()
  }
  dispose() {
    this.disposed = true
    this.stopShrine()
    void this.mixer?.context.close()
    this.mixer = undefined
    this.previous = undefined
  }

  update(dt: number, frame: SoundFrame) {
    if (this.disposed) return
    const mix = this.mixer?.context.state === 'running' ? this.mixer : undefined
    mix?.mix(frame)
    const old = this.previous
    this.previous = { ...frame }
    const d = old ? Math.hypot(frame.x - old.x, frame.z - old.z) : 0
    if (
      !old ||
      dt <= 0 ||
      dt > 0.3 ||
      d > Math.max(0.8, dt * 14) ||
      Math.abs(frame.y - old.y) > Math.max(0.75, dt * 24)
    ) {
      this.falling = this.speed = this.airborne = 0
      return
    }
    const foot = this.angle < Math.PI ? 0 : 1
    const dy = (frame.y - old.y) / dt
    this.speed += (d / dt - this.speed) * (1 - Math.exp(-dt * 14))
    if (!frame.grounded) {
      if (old.grounded && dy > 0.4) mix?.jump(old.surface, foot)
      this.falling = Math.max(this.falling, -dy)
      this.airborne += dt
      return
    }
    if (!old.grounded) {
      // Standalone callers can still provide positions alone. The walker knows
      // the velocity before contact even if no render landed on that tick.
      const impact = frame.landingSpeed ?? Math.max(this.falling, -dy)
      if (this.airborne > 0.06 && impact > 0) mix?.land(frame.surface, foot, impact)
      this.falling = this.airborne = 0
      return
    }
    const stride = Math.min(1.96, 0.81 + 0.21 * this.speed)
    this.angle = (this.angle + (d * Math.PI) / stride) % (2 * Math.PI)
    if ((this.angle < Math.PI ? 0 : 1) !== foot) mix?.step(frame.surface, foot, this.speed)
  }
}
