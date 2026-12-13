import type { Move, Walker } from './walk.js'

export type Action = 'use' | 'pause'
const codes = new Set([
  'KeyW',
  'KeyS',
  'KeyA',
  'KeyD',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'ShiftLeft',
  'ShiftRight',
  'Space',
  'KeyE',
  'Escape',
])

function pointer(e: PointerEvent) {
  return { id: e.pointerId, x: e.clientX, y: e.clientY, time: e.timeStamp, distance: 0 }
}

/** Keyboard, pointer lock, drag-to-look, and simultaneous touch movement and look. */
export class Controls {
  /** Scale look deltas for both pointer and touch. */
  sensitivity = 1
  private readonly canvas: HTMLCanvasElement
  private readonly events = new AbortController()
  private readonly keys = new Set<string>()
  private readonly oldTouchAction: string
  private active = true
  private held = false
  private hadLock = false
  private jump = false
  private stick?: ReturnType<typeof pointer>
  private look?: ReturnType<typeof pointer>
  private forward = 0
  private right = 0

  constructor(canvas: HTMLCanvasElement, walker: Walker, onAction: (key: Action) => void) {
    this.canvas = canvas
    this.oldTouchAction = canvas.style.touchAction
    canvas.style.touchAction = 'none'
    const doc = canvas.ownerDocument
    const view = doc.defaultView!
    const options = { signal: this.events.signal }
    const locked = () => doc.pointerLockElement === canvas
    this.hadLock = locked()

    view.addEventListener(
      'keydown',
      (e) => {
        if (!this.enabled || !codes.has(e.code) || e.altKey || e.ctrlKey || e.metaKey) return
        if (
          !locked() &&
          e.target instanceof HTMLElement &&
          (e.target.isContentEditable || e.target.closest('input,select,textarea,button,a[href]'))
        )
          return
        // Browsers can deliver Escape to the page or consume it to release
        // pointer lock. The lock change below covers that second case.
        if (e.defaultPrevented) return
        e.preventDefault()
        if (e.repeat) return
        this.keys.add(e.code)
        if (e.code === 'Space') this.jump = true
        if (e.code === 'KeyE') onAction('use')
        if (e.code === 'Escape') onAction('pause')
      },
      options,
    )
    view.addEventListener('keyup', (e) => this.keys.delete(e.code), options)
    view.addEventListener('blur', () => this.clear(), options)
    doc.addEventListener(
      'pointerlockchange',
      () => {
        const lost = this.hadLock && !locked()
        this.hadLock = locked() && this.active
        if (locked() && !this.active) doc.exitPointerLock()
        if (lost && this.active) {
          this.clear()
          onAction('pause')
        }
      },
      options,
    )
    doc.addEventListener(
      'mousemove',
      (e) => {
        if (this.enabled && locked())
          walker.look(e.movementX * this.sensitivity, e.movementY * this.sensitivity)
      },
      options,
    )

    canvas.addEventListener(
      'pointerdown',
      (e) => {
        if (!this.enabled || e.button !== 0) return
        if (locked()) {
          onAction('use')
          return
        }
        const bounds = canvas.getBoundingClientRect()
        if (e.pointerType === 'touch' && e.clientX < bounds.left + bounds.width / 2) {
          if (this.stick) return
          this.stick = pointer(e)
        } else {
          if (this.look) return
          this.look = pointer(e)
        }
        canvas.setPointerCapture(e.pointerId)
      },
      options,
    )
    canvas.addEventListener(
      'pointermove',
      (e) => {
        if (!this.enabled || locked()) return
        if (this.stick?.id === e.pointerId) {
          const dx = e.clientX - this.stick.x,
            dy = e.clientY - this.stick.y
          const distance = Math.hypot(dx, dy)
          this.stick.distance = Math.max(this.stick.distance, distance)
          const scale = distance < 6 ? 0 : 1 / Math.max(54, distance)
          this.right = dx * scale
          this.forward = -dy * scale
        }
        if (this.look?.id === e.pointerId) {
          const dx = e.clientX - this.look.x,
            dy = e.clientY - this.look.y
          this.look.x = e.clientX
          this.look.y = e.clientY
          this.look.distance += Math.hypot(dx, dy)
          const scale = e.pointerType === 'touch' ? 2.4 : 1
          walker.look(dx * scale * this.sensitivity, dy * scale * this.sensitivity)
        }
      },
      options,
    )
    const release = (e: PointerEvent) => {
      const p = this.stick?.id === e.pointerId ? this.stick : this.look
      if (!p || p.id !== e.pointerId) return
      if (p === this.stick) {
        this.stick = undefined
        this.right = this.forward = 0
      } else this.look = undefined
      if (this.enabled && e.type === 'pointerup' && p.distance < 7 && e.timeStamp - p.time < 350) {
        onAction('use')
      }
    }
    canvas.addEventListener('pointerup', release, options)
    canvas.addEventListener('pointercancel', release, options)
    canvas.addEventListener('lostpointercapture', release, options)
  }

  /** Temporarily suppress movement and look while retaining pointer lock and Escape. */
  get frozen() {
    return this.held
  }
  set frozen(value: boolean) {
    this.held = value
    if (value) this.clear()
  }

  get enabled() {
    return this.active && !this.held
  }
  set enabled(value: boolean) {
    this.active = value && !this.events.signal.aborted
    if (!this.active) {
      this.held = false
      this.hadLock = false
      this.clear()
      const doc = this.canvas.ownerDocument
      if (doc.pointerLockElement === this.canvas) doc.exitPointerLock()
    }
  }

  /** Call from a user gesture. Dragging still works if the browser denies the request. */
  lock() {
    const doc = this.canvas.ownerDocument
    if (!this.enabled || doc.pointerLockElement || !this.canvas.requestPointerLock) return
    if (doc.defaultView?.matchMedia('(pointer: coarse) and (not (any-pointer: fine))').matches) return
    try {
      this.canvas
        .requestPointerLock()
        ?.then(() => {
          if (doc.pointerLockElement !== this.canvas) return
          if (!this.active) doc.exitPointerLock()
          else this.hadLock = true
        })
        .catch(() => {})
    } catch {
      /* Some embedded browsers reject pointer lock synchronously. */
    }
  }

  /** Restore only directional keys that are still held when a UI fade ends. */
  restoreMovement(keys: Iterable<string>) {
    if (!this.enabled) return
    for (const code of keys)
      if (/^(Key[WASD]|Arrow(Up|Down|Left|Right)|ShiftLeft|ShiftRight)$/.test(code)) this.keys.add(code)
  }

  requestJump() {
    if (this.enabled) this.jump = true
  }

  /** Read once per physics tick. A short tap of Space survives until the next tick. */
  sample(): Move {
    const down = (key: string, other: string) => +(this.keys.has(key) || this.keys.has(other))
    const jump = this.jump
    this.jump = false
    return {
      forward: this.forward + down('KeyW', 'ArrowUp') - down('KeyS', 'ArrowDown'),
      right: this.right + down('KeyD', 'ArrowRight') - down('KeyA', 'ArrowLeft'),
      sprint: !!down('ShiftLeft', 'ShiftRight'),
      jump,
    }
  }

  private clear() {
    this.keys.clear()
    this.jump = false
    this.stick = this.look = undefined
    this.right = this.forward = 0
  }

  dispose() {
    this.events.abort()
    this.enabled = false
    this.canvas.style.touchAction = this.oldTouchAction
  }
}
