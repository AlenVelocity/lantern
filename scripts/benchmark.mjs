import { parseArgs } from 'node:util'
import { chromium } from 'playwright'

// Set BENCH_URL to use a local benchmark-enabled scene.
// node scripts/benchmark.mjs --quality=auto --seconds=30 --min-fps=50
const errors = []
let browser

async function benchmark() {
  const { values } = parseArgs({
    options: {
      discrete: { type: 'boolean', default: false },
      quality: { type: 'string', default: 'high' },
      seconds: { type: 'string', default: '15' },
      warmup: { type: 'string', default: '3' },
      'min-fps': { type: 'string', default: '0' },
    },
  })
  const { quality, discrete } = values
  const seconds = Number(values.seconds)
  const warmup = Number(values.warmup)
  const minFps = Number(values['min-fps'])
  if (!['high', 'auto'].includes(quality)) throw new Error('Use --quality=high or --quality=auto')
  if (![seconds, warmup, minFps].every(Number.isFinite) || seconds <= 0 || warmup < 0 || minFps < 0) {
    throw new Error('Use positive --seconds and nonnegative --warmup and --min-fps')
  }
  const url = new URL(process.env.BENCH_URL || process.env.URL || 'https://3d.lh3k.dev/?map=shrine')
  url.searchParams.set('bench', '1')
  const args = ['--enable-gpu', '--ignore-gpu-blocklist']
  if (discrete) args.push('--force-high-performance-gpu')
  browser = await chromium.launch({ channel: 'chrome', headless: true, args })
  const viewport = { width: 1920, height: 1080 }
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 })
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  await page.goto(url.href, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => window.benchmark?.ready === true, null, { timeout: 60_000 })
  const result = await page.evaluate(
    async ({ quality, seconds, warmup }) => {
      const api = window.benchmark
      await api.start(quality)
      const canvas =
        document.querySelector('#view') ??
        [...document.querySelectorAll('canvas')].sort((a, b) => b.width * b.height - a.width * a.height)[0]
      const gl = canvas?.getContext('webgl2')
      if (!gl) throw new Error('Could not inspect the WebGL 2 canvas')
      const debug = gl.getExtension('WEBGL_debug_renderer_info')
      const renderer = gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)

      // Sample consecutive display callbacks. Count complete intervals only,
      // excluding both startup and the callback that ends warmup.
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))
      const deadline = performance.now() + warmup * 1000
      let start = await frame()
      while (start < deadline) start = await frame()
      // Insert one non-blocking command fence after each draw. Drain the final
      // fence before computing throughput so queued work cannot count as finished.
      const initial = api.stats().frames
      const times = []
      const queue = []
      let maxBacklog = 0,
        completed = 0
      function poll() {
        while (queue.length) {
          const status = gl.clientWaitSync(queue[0], 0, 0)
          if (status === gl.WAIT_FAILED) throw new Error('GPU fence failed')
          if (status === gl.TIMEOUT_EXPIRED) break
          gl.deleteSync(queue.shift())
          completed++
        }
      }
      let minWidth = Infinity,
        minHeight = Infinity,
        peakDraws = 0,
        peakTriangles = 0
      let previous = start
      do {
        const now = await frame()
        poll()
        const sample = api.stats()
        minWidth = Math.min(sample.width, minWidth)
        minHeight = Math.min(sample.height, minHeight)
        peakDraws = Math.max(peakDraws, sample.draws)
        peakTriangles = Math.max(peakTriangles, sample.triangles)
        queue.push(gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0))
        maxBacklog = Math.max(maxBacklog, queue.length)
        times.push(now - previous)
        previous = now
      } while (previous - start < seconds * 1000)

      const drawsCompleted = api.stats().frames - initial
      if (drawsCompleted !== times.length) throw new Error('Render count differs from callback count')
      gl.flush()
      const drainStart = performance.now()
      while (queue.length) {
        await frame()
        poll()
        if (performance.now() - drainStart > 4000) throw new Error('GPU backlog timeout')
      }
      const fenceMs = performance.now() - drainStart
      const { width, height, draws, triangles } = api.stats()
      if (
        gl.isContextLost() ||
        ![width, height, draws, triangles].every((n) => Number.isFinite(n) && n > 0)
      ) {
        throw new Error('Lost WebGL context or invalid render statistics')
      }
      const elapsedMs = previous - start
      times.sort((a, b) => a - b)
      const percentile = (p) => times[Math.ceil(p * times.length) - 1]
      return {
        renderer,
        width,
        height,
        draws,
        triangles,
        minWidth,
        minHeight,
        peakDraws,
        peakTriangles,
        frames: drawsCompleted,
        elapsedMs,
        maxBacklog,
        fenceMs,
        fps: (completed * 1000) / (elapsedMs + fenceMs),
        frameMs: { median: percentile(0.5), p95: percentile(0.95), p99: percentile(0.99) },
        framesOver25ms: times.filter((ms) => ms > 25).length,
      }
    },
    { quality, seconds, warmup },
  )
  if (result.fps < minFps) errors.push(`FPS below requested minimum of ${minFps}`)
  return {
    url: url.href,
    chrome: browser.version(),
    discrete,
    quality,
    viewport,
    dpr: 1,
    warmupSeconds: warmup,
    ...result,
  }
}

let report
try {
  report = await benchmark()
} catch (error) {
  errors.push(error.message)
} finally {
  await browser?.close()
}
console.log(
  JSON.stringify(
    { ...report, errors },
    (_, value) => (typeof value === 'number' ? Number(value.toFixed(3)) : value),
    2,
  ),
)
if (errors.length) process.exitCode = 1
