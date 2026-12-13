export type ShrineCue = 'coin' | 'shake' | 'clap' | 'bow'

const length: Record<ShrineCue, number> = { coin: 0.465, shake: 1.16, clap: 0.148, bow: 0.355 }
const range = (min: number, max: number) => min + (max - min) * Math.random()
const rate = 32000

/** One physical contact. Each take varies the fine structure of skin, fibre and metal. */
export function shrineContact(context: AudioContext, cue: ShrineCue) {
  const buffer = context.createBuffer(1, Math.ceil(rate * length[cue]), rate)
  const samples = buffer.getChannelData(0)

  // A short band of friction noise. The two-pole bandpass has unity peak gain.
  // Compensate for its bandwidth so a narrower contact keeps its weight.
  function friction(at: number, hz: number, q: number, rise: number, decay: number, level: number) {
    const w = (2 * Math.PI * hz) / rate
    const alpha = Math.sin(w) / (2 * q)
    const a = (2 * Math.cos(w)) / (1 + alpha),
      b = (alpha - 1) / (1 + alpha)
    const scale = Math.sqrt(alpha / (1 + alpha)) * level
    let x1 = 0,
      x2 = 0,
      y1 = 0,
      y2 = 0,
      gain = 1
    const start = Math.round(at * rate),
      end = Math.min(samples.length, start + (rise + 6 * decay) * rate)
    const release = Math.exp(-1 / (decay * rate))
    for (let i = start; i < end; i++) {
      const noise = range(-1, 1)
      const y = scale * (noise - x2) + a * y1 + b * y2
      x2 = x1
      x1 = noise
      y2 = y1
      y1 = y
      const t = (i - start) / (rate * rise)
      if (t > 1) gain *= release
      samples[i] += y * Math.min(1, t) * gain
    }
  }

  // Impulse response of one flexing part of an object. Only the first sample
  // injects energy. The irregular modes die out independently after a strike.
  function mode(at: number, hz: number, decay: number, level: number) {
    const w = (2 * Math.PI * hz) / rate,
      r = Math.exp(-1 / (decay * rate))
    const a = 2 * Math.cos(w) * r,
      b = -r * r
    const start = Math.round(at * rate),
      end = Math.min(samples.length, start + decay * rate * 5)
    let older = 0,
      last = Math.sin(w) * level
    for (let i = start; i < end; i++) {
      samples[i] += last
      const next = a * last + b * older
      older = last
      last = next
    }
  }

  function wood(at: number, force: number) {
    friction(at, 1690, 0.62, 0.00022, 0.0036, force * 0.39)
    mode(at, 272, 0.017, force * 0.28)
    mode(at, 578, 0.013, -force * 0.29)
    mode(at, 947, 0.008, force * 0.16)
  }
  function metal(at: number, force: number, small: boolean) {
    friction(at, 3150, 0.9, 0.00038, 0.0029, 0.38 * force)
    // Several tiny points of contact around the rim scatter the initial impact.
    for (let i = 0; i < 8; i++) {
      const f = (small ? 2460 : 1270) + i * 507 + range(-206, 206)
      const weight = (range(0.11, 0.26) * force) / (1 + f * 0.00022)
      const decay = small ? range(0.009, 0.028) : range(0.017, 0.059)
      mode(at + range(0, 0.0014), f, decay, i % 2 ? weight : -weight)
    }
  }

  if (cue === 'coin') {
    // The edge skitters over a slat before the coin drops into the hollow box.
    wood(0, 0.91)
    metal(0.001, 0.82, true)
    const rim = range(0.089, 0.109)
    friction(rim - 0.019, 1670, 0.8, 0.018, 0.021, 0.14)
    wood(rim, 0.45)
    metal(rim, 0.57, true)
    const bottom = rim + range(0.139, 0.179)
    friction(bottom, 686, 0.85, 0.00094, 0.034, 0.27)
    mode(bottom, 228, 0.024, 0.095)
    metal(bottom + 0.007, 0.32, true)
    metal(bottom + 0.041, 0.17, true)
  } else if (cue === 'shake') {
    // Rope drag precedes the clapper. Loose parts collide in uneven clusters
    // at each reversal of the pull, losing momentum as the rope settles.
    friction(0, 430, 0.69, 0.067, 0.11, 0.145)
    friction(0.016, 1640, 0.83, 0.042, 0.079, 0.067)
    for (const [turn, force] of [
      [0.09, 1],
      [0.318, 0.84],
      [0.541, 0.58],
      [0.716, 0.29],
    ]) {
      const t = turn + range(-0.017, 0.017)
      friction(t, 382, 1.1, 0.009, 0.052, 0.21 * force)
      friction(t, 2180, 0.75, 0.028, 0.068, 0.09 * force)
      wood(t, 0.26 * force)
      for (let i = 0; i < 7; i++) {
        const impact = t + 0.16 * (i / 7) ** 1.4 + range(0, 0.027)
        metal(impact, force * range(0.44, 0.84) * (1 - i * 0.113), false)
      }
    }
  } else if (cue === 'clap') {
    // The palms trap a short puff of air. Fingers land a few milliseconds
    // apart, giving each clap a slightly different edge and width.
    friction(0, range(540, 850), 1.32, 0.00046, 0.009, 0.86)
    friction(0.0004, range(1060, 1510), 1.08, 0.0006, 0.015, 0.63)
    friction(0.0012, 2720, 0.64, 0.00077, 0.019, 0.42)
    for (let i = 0; i < 4; i++) {
      friction(0.0019 * i + range(0, 0.0012), range(1710, 3840), 0.83, 0.00037, 0.0029, 0.54 - i * 0.089)
    }
    friction(0.004, 4200, 0.7, 0.001, 0.027, 0.093)
  } else {
    // Sleeves brushing together as the player bows.
    friction(0, 620, 0.52, 0.064, 0.061, 0.059)
    friction(0.013, 1440, 0.58, 0.04, 0.082, 0.047)
    friction(0.104, 874, 0.66, 0.047, 0.04, 0.054)
  }

  const limit = cue === 'shake' ? 0.24 : cue === 'clap' ? 0.33 : 0.32
  for (let i = 0; i < samples.length; i++) {
    const fade = Math.min(1, (samples.length - 1 - i) / (rate * 0.012))
    samples[i] = limit * Math.tanh(samples[i] * 1.48) * fade
  }
  return buffer
}
