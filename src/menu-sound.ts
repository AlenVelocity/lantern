export type MenuCue = 'open' | 'move' | 'select' | 'back' | 'resume' | 'toggle' | 'travel'

const duration: Record<MenuCue, number> = {
  open: 0.51,
  move: 0.079,
  select: 0.21,
  back: 0.23,
  resume: 0.41,
  toggle: 0.119,
  travel: 0.67,
}

// Render once per cue. All excitation comes from short bursts of filtered noise.
// The lower bands stay centred while the bristles travel across the stereo field.
function render(context: AudioContext, cue: MenuCue) {
  const rate = 32000
  const buffer = context.createBuffer(2, Math.ceil(duration[cue] * rate), rate)
  const left = buffer.getChannelData(0),
    right = buffer.getChannelData(1)
  const noise = () => Math.random() * 2 - 1
  const gentle = cue === 'open' || cue === 'resume'

  // A damped band of the contact noise. Short, overlapping decays simulate wood
  // flexing beneath the strike, with a separate, drier layer for surface roughness.
  function impact(start: number, hz: number, damping: number, decay: number, gain: number) {
    let low = 0,
      band = 0
    const offset = Math.round(start * rate),
      step = 2 * Math.sin((Math.PI * hz) / rate)
    const attack = Math.min(0.007, decay * 0.16)
    for (let j = 0; j < decay * rate * 6 && offset + j < left.length; j++) {
      const t = j / rate
      low += step * band
      band += step * (noise() - low - damping * band)
      const energy = gain * Math.min(1, t / attack) * Math.exp(-t / decay)
      const sample = energy * band * Math.sqrt(damping / step)
      left[offset + j] += sample
      right[offset + j] += sample
    }
  }
  function tap(start: number, strength: number, size: number) {
    impact(start, 1980 / size, 0.74, 0.0042, strength * 0.65)
    impact(start + 0.0012, 671 / size, 0.29, 0.009 * size, strength)
    impact(start + 0.0027, 389 / size, 0.47, 0.018 * size, strength * 0.54)
  }
  function thud(start: number, strength: number) {
    impact(start, 218, 0.89, 0.027, strength * 0.52)
    impact(start, 94, 0.62, 0.053, strength)
    impact(start + 0.008, 56, 0.86, 0.072, strength * 0.8)
  }

  function brush(start: number, length: number, gain: number, reverse = false) {
    const offset = Math.round(start * rate),
      count = Math.round(length * rate)
    let air = 0,
      body = 0,
      bottom = 0,
      hairs = 0,
      pressure = 0,
      target = 0,
      next = 0
    for (let i = 0; i < count; i++) {
      const f = i / count,
        t = reverse ? 1 - f : f
      // Bunches of fibres slide and release at slightly different intervals.
      if (i >= next) {
        next = i + 24 + Math.floor(Math.random() * 256)
        target = 0.49 + Math.random() * 0.72
      }
      pressure += 0.039 * (target - pressure)
      const dry = noise()
      air += (dry - air) * (gentle ? 0.07 + 0.14 * (1 - t) : 0.095 + 0.34 * (1 - t))
      body += (air - body) * 0.078
      bottom += (body - bottom) * 0.017
      hairs += (noise() - hairs) * 0.49
      // Opening and closing are continuous strokes with a rounded onset and
      // very little scratch at the tip. Reserve impacts for explicit selections.
      const u = Math.min(1, t * 5)
      const attack = gentle ? u * u * (3 - 2 * u) : Math.min(1, t * 7.5)
      const env = gain * attack * (1 - t) ** 2
      const pan = (reverse ? 1 : -1) * (0.61 - 1.28 * f) * (gentle ? 0.68 : 1)
      const stroke = env * ((body - bottom) * 2.6 + (air - body) * pressure * (gentle ? 0.32 : 0.58))
      const detail = env * hairs * pressure * (gentle ? 0.015 : 0.076)
      left[offset + i] += stroke * (1 - pan) + detail
      right[offset + i] += stroke * (1 + pan) - detail
    }
  }
  switch (cue) {
    case 'move':
      tap(0, 0.84, 0.85)
      brush(0.003, 0.059, 0.27)
      break
    case 'select':
      tap(0, 0.76, 1.25)
      thud(0.004, 0.59)
      brush(0.014, 0.175, 0.61)
      break
    case 'toggle':
      impact(0, 1380, 0.65, 0.012, 0.69)
      brush(0.002, 0.045, 0.46)
      tap(0.027, 0.82, 0.71)
      break
    case 'open':
      brush(0, 0.485, 0.78)
      brush(0.022, 0.23, 0.19)
      break
    case 'resume':
      brush(0, 0.267, 0.71, true)
      brush(0.16, 0.242, 0.34)
      break
    case 'back':
      tap(0, 0.42, 1.53)
      brush(0.003, 0.217, 0.93)
      break
    case 'travel':
      brush(0, 0.22, 0.88)
      brush(0.064, 0.21, 0.54, true)
      brush(0.18, 0.46, 0.96)
      thud(0.201, 0.46)
      break
  }
  const peak = gentle ? 0.11 : cue === 'move' ? 0.17 : cue === 'toggle' || cue === 'back' ? 0.22 : 0.31
  for (const samples of [left, right]) {
    for (let i = 0; i < samples.length; i++) {
      const release = Math.min(1, (samples.length - 1 - i) / (rate * 0.009))
      samples[i] = peak * Math.tanh(samples[i] * 1.54) * release
    }
  }
  return buffer
}

/** The interface keeps a separate clock while the map's audio is suspended. */
export class MenuSound {
  private context?: AudioContext
  private master?: GainNode
  private readonly buffers = new Map<MenuCue, AudioBuffer>()
  private readonly voices = new Set<AudioBufferSourceNode>()
  private disposed = false
  private level = 1
  private lastMove = -Infinity

  get volume() {
    return this.level
  }
  set volume(value: number) {
    this.level = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0
    if (!this.level) this.silence()
    if (this.master) this.master.gain.value = this.level
  }

  /** Call directly from a user gesture. Silent fallback for environments without Web Audio. */
  unlock() {
    if (this.disposed || typeof AudioContext === 'undefined') return
    try {
      if (!this.context) {
        const ctx = new AudioContext({ latencyHint: 'interactive' })
        this.context = ctx
        this.master = ctx.createGain()
        this.master.gain.value = this.level
        this.master.connect(ctx.destination)
      }
      if (this.context.state !== 'running') void this.context.resume().catch(() => {})
    } catch {
      // A host may deny audio creation even with a valid user gesture.
    }
  }
  play(cue: MenuCue) {
    const ctx = this.context
    if (!ctx || !this.master || !this.level || this.disposed) return
    if (cue === 'move') {
      if (ctx.currentTime - this.lastMove < 0.055) return
      this.lastMove = ctx.currentTime
    }
    let buffer = this.buffers.get(cue)
    if (!buffer) {
      buffer = render(ctx, cue)
      this.buffers.set(cue, buffer)
    }
    // Each channel is bounded at .31. Three concurrent gestures retain headroom.
    if (this.voices.size >= 3) {
      const first = this.voices.values().next().value!
      first.stop()
      this.voices.delete(first)
    }
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.playbackRate.value = 1 + (Math.random() - 0.5) * (cue === 'move' ? 0.108 : 0.04)
    source.connect(this.master)
    source.onended = () => {
      this.voices.delete(source)
      source.disconnect()
    }
    this.voices.add(source)
    source.start()
  }
  silence() {
    for (const source of this.voices) source.stop()
    this.voices.clear()
    this.lastMove = -Infinity
  }
  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.silence()
    this.buffers.clear()
    this.master?.disconnect()
    void this.context?.close().catch(() => {})
    this.context = undefined
    this.master = undefined
  }
}
