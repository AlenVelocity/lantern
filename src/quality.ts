export type Quality = 'auto' | 'high' | 'balanced' | 'low'

// At 80% the demos retain temporal reconstruction, contact shadows and
// close focus. Cross that boundary only if the GPU cannot keep up there.
const scales = [1, 0.8, 0.68, 0.55]

/** Frame-time feedback for the internal buffers. Display output stays fixed.
 * Supply a high-refresh hint from unloaded frames if the host has one. */
export class Budget {
  highRefresh = false
  private cadence = 1
  private quicker = 0

  /** Supply seconds between unloaded frame callbacks, e.g. during asset
   * loading. A slow render alone cannot distinguish load from a frame cap. */
  calibrate(intervals: readonly number[]) {
    const samples = intervals.filter((dt) => dt > 0 && Number.isFinite(dt)).sort((a, b) => a - b)
    this.cadence = 1
    this.quicker = 0
    if (samples.length < 6) return
    // The lower quartile ignores sporadic decode/GC stalls. Require a
    // stable cluster before giving a slower display a larger time budget.
    const period = samples[Math.floor(samples.length / 4)]
    if (period < 1 / 55 || period > 1 / 23) return
    const steady = samples.filter((dt) => Math.abs(dt - period) < period * 0.09)
    if (steady.length >= samples.length * 0.7) this.cadence = Math.min(2.5, period * 60)
  }

  private tier = 0
  private initial = true
  // The first few callbacks can fill the browser's GPU queue at display speed.
  private ignore = 7
  private count = 0
  private span = 0
  private longest = 0
  private second = 0
  private slow = 0
  private fast = 0
  scale = 1
  mode: Quality = 'auto'

  set(mode: Quality) {
    this.mode = mode
    this.scale = mode === 'low' ? 0.6 : mode === 'balanced' ? 0.8 : 1
    this.tier = 0
    this.initial = true
    this.ignore = 7
    this.slow = this.fast = 0
    this.clearWindow()
  }

  private clearWindow() {
    this.count = this.span = this.longest = this.second = 0
  }

  sample(seconds: number) {
    if (this.mode !== 'auto' || seconds <= 0 || seconds > 0.3) return false
    if (this.ignore > 0) {
      this.ignore--
      return false
    }
    this.count++
    this.span += seconds
    this.second = Math.max(this.second, Math.min(this.longest, seconds))
    this.longest = Math.max(this.longest, seconds)

    // Settle on the title screen. Thereafter require whole windows of
    // evidence so a shader warmup or a brief camera sweep cannot flip tiers.
    if (this.count < 10 || (!this.initial && this.span < 0.5)) return false
    const ms = ((this.span - this.longest - this.second) * 1000) / (this.count - 2)
    this.clearWindow()
    const initial = this.initial
    this.initial = false
    // Retire a power-saving cap after several faster windows. Keep span
    // and warm-up in wall time, only scale the cost used for tier selection.
    this.quicker = ms < 13.5 * this.cadence ? this.quicker + 1 : 0
    if (this.quicker >= 3) this.cadence = 1
    const cost = ms / this.cadence
    const limit = this.tier === 0 && this.highRefresh && this.cadence === 1 ? 13.7 : 18.8
    this.slow = cost > limit ? this.slow + 1 : 0
    // A higher tier must have room to absorb its extra pixels. Require
    // sustained headroom before allocating a larger set of history buffers.
    const headroom = this.highRefresh && this.tier === 1 ? 9.2 : 12.2
    this.fast = cost < headroom ? this.fast + 1 : 0
    if (this.slow >= (initial ? 1 : 3) && this.tier < scales.length - 1) {
      this.tier = cost > 30 ? Math.max(2, this.tier + 1) : this.tier + 1
    } else if (this.fast >= 12 && this.tier > 0) {
      this.tier--
    } else return false
    this.scale = scales[this.tier]
    this.ignore = 5
    this.slow = this.fast = 0
    return true
  }
}
