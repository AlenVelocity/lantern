# HDR presentation

Lantern can preserve highlights above reference white all the way to a WebGPU canvas. **The tests below verify values in the presentation texture. Physical HDR brightness remains unverified.** The compositor, operating system, display settings and panel determine the final luminance.

## Enable it

The scene uses WebGL 2. When supported, [the pipeline](../src/post.ts) renders to half-float targets even on SDR screens. HDR display output is optional and uses a second canvas in the same position and CSS size. Start the overlay hidden, use `pointer-events: none` on it and keep input on the WebGL canvas.

```ts
const enabled = await world.pipeline.setHDR(canvas, overlay, true, () => world.draw())
world.draw()
```

Check `enabled` and, after rendering, `world.pipeline.hdrActive`. Pass `false` to `setHDR` and redraw to switch back. The callback above redraws SDR on device loss or a display change, including while the simulation is paused.

Activation requires a half-float scene target, a secure context, a positive [dynamic-range media query](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@media/dynamic-range) and a WebGPU canvas that reports [extended tone mapping](https://developer.chrome.com/blog/new-in-webgpu-129) through [getConfiguration](https://developer.chrome.com/blog/new-in-webgpu-131). A browser may report SDR even on HDR-capable hardware.

## Precision and cost

[The presenter](../src/hdr.ts) applies a filmic curve with a shoulder approaching four times reference white. It packs each channel into the 8-bit WebGL canvas. Codes 0–192 cover shadows through white. Codes 193–255 cover the next two stops logarithmically. Dithering reduces visible banding. The transfer is lossy.

WebGPU uses [copyExternalImageToTexture](https://developer.mozilla.org/en-US/docs/Web/API/GPUQueue/copyExternalImageToTexture) and a fullscreen shader to decode the frame into an `rgba16float` canvas. It prefers `srgb-linear` and applies the extended sRGB transfer function when only `srgb` is available. The runtime never reads frames back into JavaScript. The extra texture copy and rendering pass can still cost significant GPU time. Measure with HDR enabled on the target hardware.

## Reproduce the checks

From a source checkout, run `npm ci` and choose an installed browser. The [Playwright harness](../scripts/hdr-test.mjs) intercepts localhost requests and transpiles the presentation module in memory. It needs no development server.

```sh
node scripts/hdr-test.mjs
node scripts/hdr-test.mjs --channel=msedge
node scripts/hdr-test.mjs --native-only
```

The default channel is Chrome. For Playwright Chromium, run `npx playwright install chromium` and pass `--channel=chromium`. Inspect the JSON `status` field. Missing graphics support can produce a skip. A failed assertion exits with an error.

The harness first reads the browser's native media query. On SDR it verifies that the presenter declines activation. With `--native-only` it then skips the HDR checks. The default test overrides that one media query inside the test page to exercise the actual GPU shaders. No system display settings change.

The test draws a 16 × 8 gradient with an asymmetric bottom row to catch orientation errors. It adds copy permission to the canvas texture for test-only readback and compares each channel to both the packed WebGL byte and the ideal curve. It also checks resizing, an injected copy failure, fallback to nonlinear sRGB, a simulated display change, destruction of the test device and successful reactivation.

### Observed results

On Windows, headless Chrome 158.0.8127.108 and Edge 159.0.4402.55 both reported `nativeHigh: false`. Both passed with the media query override and returned the following red-channel values in the first `srgb-linear` run. Values are relative to reference white, before display composition.

| Linear test input | 0 | 1 | 2 | 4 | 8 | 15 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Presentation texture | 0 | 0.867 | 1.453 | 2.111 | 2.750 | 3.209 |

Across the tested patterns, the largest absolute error against the decoded bytes was 0.00192 for linear output and 0.00418 for nonlinear output converted back to linear. Including quantization and dithering, the maximum error against the ideal curve was 0.06474. These measurements cover the bridge in isolation. They do not establish a frame rate, panel luminance or display calibration.
