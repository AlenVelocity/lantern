/**
 * Run node scripts/hdr-test.mjs [--channel=chrome|msedge|chromium] [--native-only].
 * Transpile the actual presentation module in memory and serve it exclusively
 * through Playwright interception. No Vite server, browser flags or OS changes.
 * Readback and fault injection live only in this test. See docs/hdr.md.
 */
import { readFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { chromium } from 'playwright'
import ts from 'typescript'

const { values } = parseArgs({
  options: {
    channel: { type: 'string', default: 'chrome' },
    'native-only': { type: 'boolean', default: false },
  },
})
const sourceText = await readFile(new URL('../src/hdr.ts', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(sourceText, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
})
const browser = await chromium.launch({ channel: values.channel, headless: true })
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/*', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/hdr.js') return route.fulfill({ contentType: 'text/javascript', body: outputText })
    if (path !== '/') return route.abort()
    return route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><canvas width="16" height="8"></canvas><canvas hidden></canvas>',
    })
  })
  await page.goto('http://localhost/')
  const report = await page.evaluate(validate, values['native-only'])
  if (errors.length) throw new Error(errors.join('\n'))
  console.log(JSON.stringify({ channel: values.channel, version: browser.version(), ...report }, null, 2))
} finally {
  await browser.close()
}

async function validate(nativeOnly) {
  const { createHDRPresenter, hdrGLSL } = await import('/hdr.js')
  function check(ok, message) {
    if (!ok) throw new Error(message)
  }
  const [source, output] = document.querySelectorAll('canvas')
  const gl = source.getContext('webgl2', {
    alpha: false,
    antialias: false,
    powerPreference: 'high-performance',
  })
  const query = '(dynamic-range: high)'
  const nativeHigh = matchMedia(query).matches
  const report = { nativeHigh, overridden: false, measurements: [] }
  const skip = (reason) => ({ ...report, status: 'skipped', reason })
  if (!gl) return skip('WebGL 2 unavailable')
  if (!nativeHigh) {
    const first = await createHDRPresenter(source, output)
    check(first === null && output.hidden, 'Expected SDR fallback on the native display')
    report.sdrFallback = true
    if (nativeOnly) return skip('The native media query reports SDR')
  }
  if (!navigator.gpu || !(await navigator.gpu.requestAdapter())) return skip('No WebGPU adapter')
  const context = output.getContext('webgpu')
  if (!context?.getConfiguration) return skip('Cannot inspect an extended canvas configuration')

  // Override only the capability signal. The WebGL and WebGPU APIs still run
  // in the browser. Native-only mode never replaces the media query.
  const simulated = new EventTarget()
  simulated.matches = true
  const nativeQuery = window.matchMedia.bind(window)
  function simulateDisplay() {
    window.matchMedia = (q) => (q === query ? simulated : nativeQuery(q))
    report.overridden = true
  }
  if (!nativeHigh) simulateDisplay()

  // Add COPY_SRC to the real swap texture to allow numerical assertions.
  // Force the older sRGB transfer path in one subsequent run.
  let forceSRGB = false
  const configure = GPUCanvasContext.prototype.configure
  GPUCanvasContext.prototype.configure = function (options) {
    if (forceSRGB && options.colorSpace === 'srgb-linear') throw new TypeError('Testing nonlinear fallback')
    return configure.call(this, {
      ...options,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
    })
  }

  const program = gl.createProgram()
  function attach(kind, body) {
    const shader = gl.createShader(kind)
    gl.shaderSource(shader, '#version 300 es\nprecision highp float;\n' + body)
    gl.compileShader(shader)
    check(gl.getShaderParameter(shader, gl.COMPILE_STATUS), gl.getShaderInfoLog(shader))
    gl.attachShader(program, shader)
  }
  attach(
    gl.VERTEX_SHADER,
    `
    void main(){
      vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
      gl_Position=vec4(p*2.-1.,0.,1.);
    }`,
  )
  attach(
    gl.FRAGMENT_SHADER,
    hdrGLSL +
      `
    out vec4 color;
    uniform bool extended;
    void main(){
      float x=floor(gl_FragCoord.x);
      vec3 c=vec3(x,x*.1,gl_FragCoord.y>.99?6.:.5);
      color=vec4(extended?encodeHDR(c):vec3(.125,.25,.5),1.);
    }`,
  )
  gl.linkProgram(program)
  check(gl.getProgramParameter(program, gl.LINK_STATUS), gl.getProgramInfoLog(program))
  gl.useProgram(program)
  const enabled = gl.getUniformLocation(program, 'extended')
  function draw(extended) {
    gl.uniform1i(enabled, extended ? 1 : 0)
    gl.viewport(0, 0, source.width, source.height)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }
  let losses = 0
  const create = () =>
    createHDRPresenter(source, output, () => {
      losses++
      draw(false)
    })
  function assertSDR(presenter) {
    const pixel = new Uint8Array(4)
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
    check(!presenter.active && output.hidden && pixel[0] === 32, 'Expected an SDR redraw')
  }

  const decode = (code) => (code <= 192 ? (code / 192) ** 2.2 : 2 ** ((code - 192) / 31.5))
  const inverseSRGB = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  function ideal(x) {
    const high = Math.max(0, x - 0.9)
    return Math.min(1, (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14)) + (3 * high) / (high + 5)
  }
  function half(bits) {
    // Only finite, non-negative half floats are expected here.
    const exponent = bits >>> 10
    check(exponent < 31, 'Invalid presentation component')
    const mantissa = bits & 1023
    return exponent ? (1024 + mantissa) * 2 ** (exponent - 25) : mantissa * 2 ** -24
  }
  async function sample(presenter, test) {
    check(presenter?.active, 'Could not activate an extended canvas')
    draw(true)
    check(presenter.present(), 'Presentation failed')
    check(!output.hidden && output.width === source.width && output.height === source.height, 'Wrong size')
    const { device, format, colorSpace, toneMapping } = context.getConfiguration()
    check(format === 'rgba16float' && toneMapping.mode === 'extended', 'Canvas lost HDR configuration')
    if (forceSRGB) check(colorSpace === 'srgb', 'Wrong fallback transfer function')
    const encoder = device.createCommandEncoder()
    const readback = device.createBuffer({
      size: 2048,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    })
    encoder.copyTextureToBuffer(
      { texture: context.getCurrentTexture() },
      { buffer: readback, bytesPerRow: 256 },
      [16, 8],
    )
    device.queue.submit([encoder.finish()])
    const packed = new Uint8Array(16 * 8 * 4)
    gl.readPixels(0, source.height - 8, 16, 8, gl.RGBA, gl.UNSIGNED_BYTE, packed)
    await readback.mapAsync(GPUMapMode.READ)
    const fp16 = new Uint16Array(readback.getMappedRange())
    const red = []
    let maxDecodeError = 0,
      maxCurveError = 0
    for (let y = 0; y < 8; y++)
      for (let x = 0; x < 16; x++) {
        const input = [x, x * 0.1, source.height - y - 0.5 > 0.99 ? 6 : 0.5]
        for (let c = 0; c < 3; c++) {
          const raw = half(fp16[y * 128 + x * 4 + c])
          const value = colorSpace === 'srgb' ? inverseSRGB(raw) : raw
          // WebGL reads rows from the bottom. WebGPU copies from the top.
          const code = packed[((7 - y) * 16 + x) * 4 + c]
          maxDecodeError = Math.max(maxDecodeError, Math.abs(value - decode(code)))
          maxCurveError = Math.max(maxCurveError, Math.abs(value - ideal(input[c])))
          if (!y && !c && [0, 1, 2, 4, 8, 15].includes(x)) red.push([x, value])
        }
      }
    readback.unmap()
    readback.destroy()
    check(
      maxDecodeError < 0.006 && maxCurveError < 0.09,
      'Incorrect transport, transfer function or orientation',
    )
    check(red.at(-1)[1] > 3 && red.every((p, i) => !i || p[1] > red[i - 1][1]), 'Clipped highlights')
    report.measurements.push({
      test,
      colorSpace,
      format,
      mode: toneMapping.mode,
      red,
      maxDecodeError,
      maxCurveError,
    })
  }

  let presenter = await create()
  await sample(presenter, nativeHigh ? 'native' : 'simulated display')
  source.width = 23
  source.height = 12
  await sample(presenter, 'resized')
  const copy = GPUQueue.prototype.copyExternalImageToTexture
  GPUQueue.prototype.copyExternalImageToTexture = () => {
    throw new Error('Injected copy failure')
  }
  draw(true)
  if (!presenter.present()) draw(false)
  GPUQueue.prototype.copyExternalImageToTexture = copy
  assertSDR(presenter)
  report.copyFailureRecovery = true

  if (!nativeOnly) {
    if (nativeHigh) simulateDisplay()
    forceSRGB = true
    presenter = await create()
    await sample(presenter, 'sRGB fallback')
    simulated.matches = false
    simulated.dispatchEvent(new Event('change'))
    assertSDR(presenter)
    check(losses === 1, 'Missing display change callback')
    report.displayChangeRecovery = true
    simulated.matches = true
    forceSRGB = false
  }
  presenter = await create()
  draw(true)
  check(presenter?.present(), 'Cannot reactivate the presenter')
  const { device } = context.getConfiguration()
  const before = losses
  device.destroy()
  await device.lost
  check(losses === before + 1, 'Missing device-loss callback')
  assertSDR(presenter)
  report.deviceLossRecovery = true
  presenter = await create()
  await sample(presenter, 're-enabled after device loss')
  presenter.dispose()
  check(!presenter.active && output.hidden, 'Presenter did not release the canvas')
  return { ...report, status: 'passed' }
}
