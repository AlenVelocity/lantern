/// <reference types="@webgpu/types" />

/**
 * Presentation for an opaque WebGL 2 canvas and a separate WebGPU overlay.
 * Feed encodeHDR the exposed, linear frame before SDR tone mapping. A filmic
 * curve preserves the usual midtones and rolls highlights toward 4× white.
 *
 * The bridge through the default RGBA8 buffer is lossy. Codes 0–192 cover
 * black through reference white, 193–255 the next two stops. This keeps
 * highlights distinguishable without reading the frame back to JavaScript.
 */
export const hdrGLSL: string = /* glsl */ `
  vec3 encodeHDR(vec3 c) {
    c = clamp(c, 0., 1024.);
    vec3 base = min(vec3(1.), (c*(2.51*c+.03))/(c*(2.43*c+.59)+.14));
    vec3 high = max(c-.9, vec3(0.));
    vec3 display = base + 3.*high/(high+5.);
    vec3 code = 192.*pow(min(display,vec3(1.)),vec3(1./2.2))
              + 31.5*log2(max(display,vec3(1.)));
    float noise = fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
    return (code + noise - .5)/255.;
  }
`

const decode = /* wgsl */ `
  @group(0) @binding(0) var packedFrame: texture_2d<f32>;
  @vertex fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
    let corners = array(vec2f(-1.,-1.),vec2f(3.,-1.),vec2f(-1.,3.));
    return vec4f(corners[i], 0., 1.);
  }

  @fragment fn fragment(@builtin(position) p: vec4f) -> @location(0) vec4f {
    let code = textureLoad(packedFrame, vec2i(p.xy), 0).rgb * 255.;
    let linear = select(pow(code / 192., vec3f(2.2)), exp2((code - 192.) / 31.5),
                        code > vec3f(192.));
    if (linearCanvas) { return vec4f(linear, 1.); }
    // Older browsers accept only nonlinear sRGB. Continue its transfer
    // function above white so the compositor sees the same light values.
    let srgb = select(1.055 * pow(linear, vec3f(1./2.4)) - .055,
                      12.92 * linear, linear <= vec3f(.0031308));
    return vec4f(srgb, 1.);
  }
`

export interface HDRPresenter {
  readonly active: boolean
  /** Call immediately after the WebGL composite. On false, redraw that pass in SDR. */
  present(): boolean
  dispose(): void
}

/**
 * Returns null when the browser or current display cannot advertise HDR.
 * The host positions output over source and keeps input on source. A device
 * loss or display change hides the overlay and calls onLost for an SDR redraw.
 * Extended canvas configuration is testable. Actual display luminance depends
 * on the browser compositor, OS and panel and cannot be verified by this API.
 *
 * @see https://developer.chrome.com/blog/new-in-webgpu-129
 * @see https://developer.chrome.com/blog/new-in-webgpu-131
 * @see https://www.w3.org/TR/webgpu/#dom-gpuqueue-copyexternalimagetotexture
 */
export async function createHDRPresenter(
  source: HTMLCanvasElement,
  output: HTMLCanvasElement,
  onLost?: () => void,
): Promise<HDRPresenter | null> {
  if (source === output) return null
  output.hidden = true
  if (!globalThis.isSecureContext || !navigator.gpu) return null
  const display = matchMedia('(dynamic-range: high)')
  if (!display.matches) return null
  const gl = source.getContext('webgl2')
  const context = output.getContext('webgpu')
  if (!gl || gl.isContextLost() || !context?.getConfiguration) return null
  const adapter = await navigator.gpu
    .requestAdapter({ powerPreference: 'high-performance' })
    .catch(() => null)
  const device = await adapter?.requestDevice().catch(() => null)
  if (!device) return null

  let active = true
  let ready = false
  let texture: GPUTexture | undefined
  let group: GPUBindGroup
  function dispose() {
    if (!active) return
    active = false
    output.hidden = true
    display.removeEventListener('change', lost)
    device!.removeEventListener('uncapturederror', lost)
    texture?.destroy()
    context!.unconfigure()
    device!.destroy()
  }
  function lost() {
    if (!active) return
    dispose()
    if (ready) onLost?.()
  }
  device.lost.then(lost)
  device.addEventListener('uncapturederror', lost)
  display.addEventListener('change', lost)
  try {
    device.pushErrorScope('validation')
    const options: GPUCanvasConfiguration = {
      device,
      format: 'rgba16float',
      alphaMode: 'opaque',
      toneMapping: { mode: 'extended' },
    }
    try {
      // TypeScript 5.9's DOM types predate the linear canvas color spaces.
      context.configure({ ...options, colorSpace: 'srgb-linear' as PredefinedColorSpace })
    } catch {
      context.configure({ ...options, colorSpace: 'srgb' })
    }
    const config = context.getConfiguration()
    const space: string | undefined = config?.colorSpace
    if (
      config?.toneMapping?.mode !== 'extended' ||
      config.format !== 'rgba16float' ||
      (space !== 'srgb-linear' && space !== 'srgb')
    )
      throw new Error('Unsupported canvas configuration')
    const module = device.createShaderModule({
      code: `const linearCanvas = ${space === 'srgb-linear'};\n` + decode,
    })
    const pipeline = await device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: { module, entryPoint: 'vertex' },
      fragment: { module, entryPoint: 'fragment', targets: [{ format: 'rgba16float' }] },
    })
    const resize = () => {
      const { width, height } = source
      if (!width || !height || Math.max(width, height) > device.limits.maxTextureDimension2D)
        throw new RangeError('Invalid HDR dimensions')
      output.width = width
      output.height = height
      texture?.destroy()
      texture = device.createTexture({
        size: [width, height],
        format: 'rgba8unorm',
        usage:
          GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
      })
      group = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: texture.createView() }],
      })
    }
    resize()
    context.getCurrentTexture()
    if ((await device.popErrorScope()) || !active || !display.matches) throw new Error('HDR unavailable')
    ready = true
    return {
      get active() {
        return active
      },
      dispose,
      present() {
        if (!active) return false
        try {
          if (gl.isContextLost() || !display.matches || gl.drawingBufferColorSpace !== 'srgb') {
            dispose()
            return false
          }
          const { width, height } = source
          if (width !== texture?.width || height !== texture.height) resize()
          // Match both sRGB tags, keep bytes in a non-sRGB texture, and
          // bypass filtering. Only the WGSL pass decodes the packed values.
          device.queue.copyExternalImageToTexture({ source }, { texture: texture!, colorSpace: 'srgb' }, [
            width,
            height,
          ])
          const commands = device.createCommandEncoder()
          const pass = commands.beginRenderPass({
            colorAttachments: [
              {
                view: context.getCurrentTexture().createView(),
                loadOp: 'clear',
                clearValue: [0, 0, 0, 1],
                storeOp: 'store',
              },
            ],
          })
          pass.setPipeline(pipeline)
          pass.setBindGroup(0, group)
          pass.draw(3)
          pass.end()
          device.queue.submit([commands.finish()])
          output.hidden = false
          return true
        } catch {
          dispose()
          return false
        }
      },
    }
  } catch {
    dispose()
    return null
  }
}
