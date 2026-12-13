# Lantern performance

These measurements cover two scenes in the [hosted game](https://3d.lh3k.dev/) built with Lantern. Hardware, scene content and internal resolution all affect the result. The starter gallery has a different workload.

## Akane Shrine · Adaptive in 0.4.2

We compared a frozen 0.4.1 file with a 0.4.2 production build served on localhost. Both ran the same scripted inputs in headless Chrome on one laptop at 2560 × 1600. After two seconds idle, the tests measured a 3.6-second turn from spawn and a 5.6-second sprint with Shift+W. The p95 column gives the interval below which 95% of frame intervals fell.

| Intel Graphics | 0.4.1 fps | 0.4.2 fps | 0.4.1 p95 | 0.4.2 p95 |
| --- | ---: | ---: | ---: | ---: |
| Turn | 57.2 | 87.2 | 20.9 ms | 12.6 ms |
| Sprint | 62.5 | 92.1 | 16.8 ms | 12.6 ms |

**Adaptive changed the workload.** On Intel, 0.4.1 stayed at 2429 × 1518 internally during both movements. Version 0.4.2 settled at 1943 × 1214, about 36% fewer pixels. On the RTX 5070 Ti Laptop, 0.4.2 kept 2429 × 1518 and reached the 240 fps callback ceiling during both movements. These short runs measure play with adaptive resolution. They cannot isolate gains at fixed resolution or predict sustained performance on other hardware.

A separate 0.4.2 test toggled visibility culling for 13 batches at ten viewpoints. Total submitted triangles fell from 8,187,062 to 4,911,043, about 40%. This counts geometry submitted across all views. The frame rate also depends on shading, post-processing and the rest of the scene.

## Run the hosted benchmark

With dependencies and Google Chrome installed, run the [benchmark CLI](../scripts/benchmark.mjs) from the repository root.

```sh
node scripts/benchmark.mjs
node scripts/benchmark.mjs --discrete
node scripts/benchmark.mjs --quality=auto
```

The default target is `https://3d.lh3k.dev/?map=shrine`. The CLI measures the current deployment on a 15-second camera route at 1920 × 1080 with a three-second warmup. This is a separate test from the 2560 × 1600 input comparison above. Use `--seconds=60` for four loops or `--min-fps=60` for a threshold. Set `BENCH_URL` to test another deployment that exposes the same benchmark interface.

The CLI enables acceleration, bypasses Chrome’s GPU blocklist in the test browser and records the actual adapter. After warmup it verifies that a scene frame ran at each display callback and inserts a WebGL fence after each frame. Throughput includes the final queue drain. Percentiles describe browser callback intervals. They do not measure GPU execution time or when the display presents each frame.

[Quality settings](../src/quality.ts) apply after the pixel cap. High, Balanced and Low fix linear scale at 100%, 80% and 60%. Adaptive can step between 100%, 80%, 68% and 55% based on frame timing. Record the internal resolution and the output size when comparing runs.

## Low Water · 0.4.0

The 0.4.0 production build ran once on each adapter. The test uses the same route as in 0.3.0. The 15-second route traversed the basin, courtyard, deck, pump gallery and lab in headless Chrome 158.0.8127.108 on Windows. Each run used a production build on the same laptop, ANGLE and Direct3D 11. Display and internal resolution stayed at 1920 × 1080, DPR 1. The measured runs used SDR presentation.

| GPU | Setting | Throughput | Median interval | p95 | p99 |
| --- | --- | ---: | ---: | ---: | ---: |
| [RTX 5070 Ti Laptop](hall-rtx.json) | High | 239.9 fps | 4.2 ms | 4.3 ms | 4.3 ms |
| [Intel Graphics](hall-intel.json) | High | 133.4 fps | 8.3 ms | 12.5 ms | 12.6 ms |

### Low Water in 0.3.0

These earlier runs show how much the results can vary on the same laptop.

| GPU | Setting | Throughput | Median interval | p95 | p99 |
| --- | --- | ---: | ---: | ---: | ---: |
| [RTX 5070 Ti Laptop · 1](worlds-rtx.json) | High | 190.5 fps | 4.2 ms | 12.5 ms | 25 ms |
| [Intel Graphics · 1](worlds-intel.json) | High | 118.6 fps | 8.3 ms | 12.6 ms | 16.8 ms |
| [RTX 5070 Ti Laptop · 2](worlds-rtx-2.json) | High | 113.1 fps | 4.2 ms | 21 ms | 33.4 ms |
| [Intel Graphics · 2](worlds-intel-2.json) | High | 100.3 fps | 8.3 ms | 12.6 ms | 87.4 ms |

The peak across these runs was 107 draw calls and 679,930 triangles, including the mirrored view and post passes. Each adapter ran twice. The 240 Hz callback limit caps throughput. Frame intervals vary between runs, so compare the 95th and 99th percentiles as well as the average.

**System load matters.** An earlier development run on Intel fell to 14.1 fps. A separate Chrome process was observed consuming nearly all of the integrated GPU during investigation. The cause was not isolated. Treat the production figures as measured examples. They cover Low Water only and exclude map transitions, first load, shader compilation, initial shadow generation, active audio, the normal HUD, hardware HDR and display-compositor timing. Physical phones have not been benchmarked. Touch checks used desktop emulation.

## Akane Shrine · 0.4.0

The 15-second shrine walk passes the staircase, lanterns, pagoda overlook and prayer hall before returning to the entrance. The benchmark ran on both adapters in headless Chrome 158 on Windows with High quality, SDR and a three-second warmup. Both runs held 1920 × 1080 at DPR 1, with temporal anti-aliasing active. Peak scene work reached 33 draw calls and 890,302 triangles. No run recorded a callback interval above 25 ms. These measurements exclude startup, travel, audio, ritual interactions and HDR presentation.

| GPU | Throughput | Median interval | p95 | p99 |
| --- | ---: | ---: | ---: | ---: |
| [RTX 5070 Ti Laptop](akane-rtx.json) | 239.9 fps | 4.2 ms | 4.3 ms | 4.3 ms |
| [Intel Graphics · 1](akane-intel.json) | 81.4 fps | 12.5 ms | 16.7 ms | 16.7 ms |
| [Intel Graphics · 2](akane-intel-2.json) | 97.3 fps | 8.4 ms | 12.6 ms | 12.6 ms |

The two Intel High runs bracket the change that precompiles the offering shaders. The [Adaptive run](akane-auto.json) on Intel measured 102.1 fps and retained full resolution for the entire route.

The previous scene reached [239.9 fps on NVIDIA](pass-rtx.json) and [95.1 fps on Intel](pass-intel.json). The new Intel results fall on either side of the earlier measurement. Scene content, background work and power state can all affect results. These samples do not establish a general increase in sustained frame rate.

### Startup and movement

In local development profiling on the same NVIDIA laptop, loading the shrine module through the first completed draw took about 2.7 seconds before these changes and 1.1 seconds afterward. The measurement started before importing scene code into a fresh headless browser page and ended after a one-pixel WebGL readback at 1080p. It includes local asset loading, scene construction, shader compilation and the first frame. It excludes the full application shell and internet delivery. Driver caches and other work on the machine can change these figures.

A precomputed cedar texture replaced over 400,000 canvas paths at startup. The scene decodes textures and compiles shaders while other work proceeds. Foliage cards skip unused normal buffers. On entering or resuming play, the first simulation frame accounts for time already spent handling the gesture. In a development run with Shift+W, the first positive movement interval fell from about 96 ms to under 4 ms. The ordinary camera response also reaches 90% of a small look adjustment in about 27 ms instead of 43 ms, calculated from the [damping rate](../src/gait.ts). That calculation excludes browser, GPU and display latency.

### Visibility check

In 0.4.0 a culling test compared 10 fixed 1280 × 720 views with time frozen and temporal history disabled. Eight large meshes keep the same geometry and vary the submitted index range according to camera visibility. Across all poses, submitted triangles fell from 8,159,606 to 5,614,610, a 31.2% reduction. The largest mean absolute RGB difference observed on repeat checks was under 0.004 levels on a 0–255 scale. This comparison isolates culling within one build. It measures geometry submission and image agreement, independently of frame rate.

A separate Low Water test checked the reflection signal at ten views, including four former cutoffs. With time frozen on the upper façade, the largest mean change over the eight sample positions was 0.944 levels out of 255. At most 0.003% of pixels in the crop changed by more than 16 levels. The separate seawall test compared eight views against the same scene with every reef submitted. All eight image pairs matched exactly on the test GPU.

## Earlier builds

In 0.2.0, the same High route measured [239.9 fps on NVIDIA](tide-rtx.json) and [158.4 fps on Intel](tide-intel.json). The [previous adaptive Intel run](tide-intel-auto.json) was 158.7 fps. Changes in 0.3.0 include a more detailed sea and reflections drawn from more exterior viewpoints. This comparison measures the combined cost of the changes and run-to-run variation.

The older [NVIDIA](rtx.json) and [Intel](intel.json) files refer to the original, lower-detail shrine scene.
