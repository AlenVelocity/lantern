import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MapDirector, PauseEffect, type Arrival } from '../src/director.js'
import type { Quality, World } from '../src/index.js'

// Drive the public lifecycle without a DOM, GPU context or audio device.
function map() {
  const state = {
    starts: 0,
    stops: 0,
    draws: 0,
    locks: 0,
    resumes: 0,
    suspended: false,
    disposed: 0,
    contextsLost: 0,
    quality: 'auto' as Quality,
    arrival: undefined as Arrival | undefined,
  }
  const w = {
    controls: { enabled: true, lock: () => state.locks++ },
    player: {
      teleport(position: Arrival['position'], yaw?: number, pitch?: number) {
        state.arrival = { position, yaw, pitch }
      },
    },
    renderer: { forceContextLoss: () => state.contextsLost++ },
    setQuality(mode: Quality) {
      state.quality = mode
    },
    start: () => state.starts++,
    stop: () => state.stops++,
    draw: () => state.draws++,
    dispose: () => state.disposed++,
  } as unknown as World
  const sound = {
    suspend() {
      state.suspended = true
    },
    resume() {
      state.suspended = false
      state.resumes++
    },
  }
  return { w, sound, state }
}

function mount() {
  const children: HTMLCanvasElement[] = []
  const focused: HTMLCanvasElement[] = []
  const host = {
    prepend(el: HTMLCanvasElement) {
      children.unshift(el)
    },
    ownerDocument: {
      createElement(name: string) {
        assert.equal(name, 'canvas')
        const element = {
          style: {},
          setAttribute() {},
          focus() {
            focused.push(element)
          },
          remove() {
            const i = children.indexOf(element)
            if (i !== -1) children.splice(i, 1)
          },
        } as unknown as HTMLCanvasElement
        return element
      },
    },
  } as unknown as HTMLElement
  const director = new MapDirector<'tank' | 'deck', ReturnType<typeof map>>(host)
  return { director, children, focused }
}

function pendingMap() {
  let finish!: (value: ReturnType<typeof map>) => void
  const pending = new Promise<ReturnType<typeof map>>((resolve) => {
    finish = resolve
  })
  return { pending, finish }
}

test('a map stays visible until its replacement has drawn a good frame', async () => {
  const { director, children } = mount()
  const tank = map(),
    deck = map()
  const { pending, finish } = pendingMap()
  director.register('tank', () => tank).register('deck', () => pending)
  await director.travel('tank')
  const previous = director.canvas
  director.resume()
  const arrival: Arrival = { position: [2, 0, -4], yaw: 0.7, pitch: -0.1 }
  let prepared = false
  const switching = director.travel('deck', arrival, (next) => {
    assert.equal(next, deck)
    assert.equal(next.state.suspended, true)
    assert.deepEqual(next.state.arrival, arrival)
    assert.equal(next.state.quality, 'balanced')
    prepared = true
  })
  assert.equal(director.busy, true)
  assert.equal(director.running, false)
  assert.equal(tank.state.suspended, true)
  assert.equal(tank.w.controls.enabled, false)
  assert.equal(director.canvas, previous)
  assert.equal(children.length, 2)
  const staging = children[0]
  director.setQuality('balanced')
  director.resume()
  assert.equal(director.running, false)
  await assert.rejects(director.travel('tank'), /in progress/)
  const draw = deck.w.draw
  deck.w.draw = (dt) => {
    assert.equal(prepared, true)
    assert.equal(dt, 0)
    assert.equal(staging.style.visibility, 'hidden')
    assert.equal(director.active, tank)
    assert.equal(tank.state.disposed, 0)
    assert.ok(children.includes(previous!))
    draw(dt)
  }
  finish(deck)
  assert.equal(await switching, deck)
  assert.equal(director.busy, false)
  assert.equal(director.id, 'deck')
  assert.equal(director.canvas, staging)
  assert.equal(director.running, false)
  assert.equal(deck.w.controls.enabled, false)
  assert.equal(deck.state.draws, 1)
  assert.notEqual(staging.style.visibility, 'hidden')
  assert.deepEqual(children, [staging])
  assert.equal(tank.state.disposed, 1)
  assert.equal(tank.state.contextsLost, 1)
  director.dispose()
})

test('returning to the active map reuses its canvas, teleports and lands paused', async () => {
  const { director, children } = mount()
  const tank = map()
  let builds = 0
  director.register('tank', () => {
    builds++
    return tank
  })
  await director.travel('tank')
  const canvas = director.canvas
  director.resume(false)
  const arrival: Arrival = { position: [5, 0, 8], yaw: -0.11, pitch: 0.08 }
  assert.equal(await director.travel('tank', arrival), tank)
  assert.equal(builds, 1)
  assert.equal(director.running, false)
  assert.equal(director.canvas, canvas)
  assert.deepEqual(children, [canvas])
  assert.deepEqual(tank.state.arrival, arrival)
  assert.equal(tank.state.draws, 2)
  assert.equal(tank.state.disposed, 0)
  assert.equal(tank.state.suspended, true)
  director.dispose()
})

test('pause and resume synchronize controls, focus, pointer lock and sound', async () => {
  const { director, focused } = mount()
  const tank = map()
  director.register('tank', () => tank)
  director.setQuality('low')
  await director.travel('tank')
  assert.equal(tank.state.quality, 'low')
  assert.equal(tank.state.suspended, true)
  director.resume(false)
  director.resume()
  assert.equal(director.running, true)
  assert.equal(tank.w.controls.enabled, true)
  assert.equal(tank.state.starts, 1)
  assert.equal(tank.state.resumes, 1)
  assert.equal(tank.state.locks, 0)
  assert.deepEqual(focused, [director.canvas])
  const stops = tank.state.stops
  director.pause()
  assert.equal(tank.state.stops, stops + 1)
  assert.equal(tank.state.suspended, true)
  assert.equal(tank.w.controls.enabled, false)
  director.resume()
  assert.equal(tank.state.locks, 1)
  assert.equal(tank.state.suspended, false)
  director.dispose()
  assert.equal(tank.state.suspended, true)
  assert.equal(tank.w.controls.enabled, false)
})

for (const phase of ['build', 'prepare', 'draw']) {
  test(`failure during ${phase} cleans up staging and preserves the previous map`, async () => {
    const { director, children } = mount()
    const tank = map(),
      deck = map()
    const fail = () => {
      throw new Error('map failed')
    }
    director.register('tank', () => tank).register('deck', async () => (phase === 'build' ? fail() : deck))
    await director.travel('tank')
    const canvas = director.canvas
    director.resume()
    if (phase === 'draw') deck.w.draw = fail
    await assert.rejects(
      director.travel('deck', undefined, phase === 'prepare' ? fail : undefined),
      /map failed/,
    )
    assert.equal(director.busy, false)
    assert.equal(director.active, tank)
    assert.equal(director.canvas, canvas)
    assert.deepEqual(children, [canvas])
    assert.equal(tank.state.disposed, 0)
    assert.equal(tank.state.contextsLost, 0)
    assert.equal(deck.state.disposed, phase === 'build' ? 0 : 1)
    assert.equal(deck.state.contextsLost, phase === 'build' ? 0 : 1)
    director.resume(false)
    assert.equal(director.running, true)
    director.dispose()
  })
}

test('disposal during an asynchronous build retires the late map without starting or drawing it', async () => {
  const { director, children } = mount()
  const tank = map(),
    deck = map()
  const { pending, finish } = pendingMap()
  director.register('tank', () => tank).register('deck', () => pending)
  await director.travel('tank')
  const loading = director.travel('deck')
  assert.equal(children.length, 2)
  director.dispose()
  director.dispose()
  assert.equal(director.active, undefined)
  assert.equal(tank.state.disposed, 1)
  assert.equal(children.length, 0, 'An unresolved factory must not keep its staging canvas mounted')
  finish(deck)
  await assert.rejects(loading, /disposed/)
  assert.equal(director.busy, false)
  assert.equal(director.active, undefined)
  assert.equal(children.length, 0)
  assert.equal(deck.state.draws, 0)
  assert.equal(deck.state.starts, 0)
  assert.equal(deck.state.disposed, 1)
  assert.equal(deck.state.contextsLost, 1)
  assert.throws(() => director.register('deck', map), /disposed/)
  await assert.rejects(director.travel('tank'), /disposed/)
})

for (const phase of ['prepare', 'draw']) {
  test(`disposal in ${phase} cannot revive a map or release it twice`, async () => {
    for (const id of ['tank', 'deck'] as const) {
      const { director, children } = mount()
      director.register('tank', map).register('deck', map)
      const first = await director.travel('tank')
      const dispose = () => director.dispose()
      let incoming = first
      const travel = director.travel(id, undefined, (next) => {
        incoming = next
        if (phase === 'prepare') dispose()
        else next.w.draw = dispose
      })
      await assert.rejects(travel, /disposed/)
      assert.equal(director.active, undefined)
      assert.equal(director.busy, false)
      assert.equal(children.length, 0)
      assert.equal(first.state.disposed, 1)
      assert.equal(incoming.state.disposed, 1)
      assert.equal(incoming.state.contextsLost, 1)
      assert.equal(incoming.state.draws, id === 'tank' ? 1 : 0)
    }
  })
}

test('a failing outgoing sound hook does not block a later trip', async () => {
  const { director, children } = mount()
  director.register('tank', map).register('deck', map)
  const tank = await director.travel('tank')
  director.resume(false)
  const suspend = tank.sound.suspend
  tank.sound.suspend = () => {
    throw new Error('sound unavailable')
  }
  await assert.rejects(director.travel('deck'), /sound unavailable/)
  assert.equal(director.busy, false)
  assert.equal(director.active, tank)
  assert.deepEqual(children, [director.canvas])
  tank.sound.suspend = suspend
  await director.travel('deck')
  assert.equal(director.id, 'deck')
  assert.equal(tank.state.disposed, 1)
  director.dispose()
})

test('duplicate registrations and unknown destinations leave the current map running', async () => {
  const { director, children } = mount()
  director.register('tank', map)
  const tank = await director.travel('tank')
  director.resume()
  assert.throws(() => director.register('tank', map), /Duplicate/)
  await assert.rejects(director.travel('deck'), /Unknown map/)
  assert.equal(director.active, tank)
  assert.equal(director.running, true)
  assert.equal(director.busy, false)
  assert.deepEqual(children, [director.canvas])
  director.dispose()
})

test('instant pause effects go to the end state and release it on resume or disposal', () => {
  const animation = {
    effect: { getComputedTiming: () => ({ endTime: 320 }) },
    playState: 'idle',
    currentTime: 0,
    pause() {
      this.playState = 'paused'
    },
    cancel() {
      this.playState = 'idle'
    },
  }
  const layer = { animate: () => animation } as unknown as HTMLElement
  const effect = new PauseEffect(layer, 320)
  assert.equal(animation.playState, 'idle')
  effect.set(true, true)
  assert.equal(animation.playState, 'paused')
  assert.equal(animation.currentTime, 320)
  effect.set(false, true)
  assert.equal(animation.playState, 'idle')
  effect.set(true, true)
  effect.dispose()
  assert.equal(animation.playState, 'idle')
})
