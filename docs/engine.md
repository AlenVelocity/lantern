# Building a scene

## What belongs in a scene?

Lantern provides the renderer, movement, collision boxes, interaction targeting, lighting tools, sound and map transitions. Your scene supplies the visible geometry, surface shaders, walkable layout, interaction callbacks and interface. In the [starter gallery](../examples/starter.ts), Lantern selects the sculpture when you approach it. The gallery decides how to build the sculpture and what color it turns when you interact.

The engine repository includes that gallery. Akane Shrine and Low Water are separate game scenes you can [play online](https://3d.lh3k.dev/).

## Adaptive resolution on low-refresh displays

If a host measures frame intervals during loading, it can call `world.budget.calibrate(intervals)` before rendering. Pass at least six consecutive intervals in seconds from unloaded, visible `requestAnimationFrame` callbacks. For example, a browser running at 30 Hz can deliver a frame every 33 ms even on an empty page. Calibration preserves resolution at that cadence and still lowers it when rendering misses deadlines.

The hint is optional. Avoid measuring the scene itself because a heavy scene could look like a capped browser. A sustained increase in frame rate clears the hint. Call `calibrate([])` to clear it manually.

## Quickstart

Use Node.js 22.12 or newer with npm. Run these commands in a terminal to generate a clean project, then open the local address printed by Vite.

```sh
npx @nyaughh/lantern my-world
cd my-world
npm install
npm run dev
```

In an existing Three.js project, install `@nyaughh/lantern` with npm. The [package](https://www.npmjs.com/package/@nyaughh/lantern) expects Three.js r184. The [starter](https://lantern.lh3k.dev/gallery/starter.html) is a small interactive gallery. The camera, baked lighting, interaction targeting and movement APIs are the same building blocks used in both larger worlds.

## World lifecycle

Create a `World` for an HTML canvas with a CSS width and height. Each instance owns its WebGL renderer, scene, controls, camera and render targets. Use one Three.js installation across the host and engine. [src/index.ts](../src/index.ts) exports the runtime. Import the CPU baker separately from `@nyaughh/lantern/bake`.

- Coordinates are metres, Y up, with yaw zero looking down negative Z. Animation time and frame delta are seconds. The 90 Hz controller interpolates the eye position between steps. The loop caps catch-up after stalls.
- Use `world.start()` to own requestAnimationFrame or call `world.draw(dt)` from a host loop. `world.onFrame(dt, time)` runs after player motion and before rendering. This is where a cutscene can take over the camera.
- Set `world.controls.enabled = false` before showing a modal. That releases pointer lock and clears movement. Call `world.controls.lock()` inside a user gesture to resume mouse look. `world.stop()` suspends the loop, and `start()` resumes. A stopped canvas redraws on resize.
- `world.dispose()` removes listeners and releases attached geometry, materials, texture uniforms and rendering resources. Do not share owned resources with another live renderer. Dispose custom render targets and detached objects yourself.
- For a client-rendered Next.js page, create the world in an effect after the canvas mounts, then dispose it in the cleanup. Keep server API access and portfolio data in the host. This project has no Next.js or backend dependency.

## Travel and pause

[MapDirector](../src/director.ts) owns the canvases in a host element. Register each destination with `director.register(id, build)`. The factory receives a canvas and returns a map containing `w` and optionally `sound`. Async factories should resolve when the world is ready to draw.

Call `await director.travel(id, arrival, prepare)` to switch. The optional arrival supplies a position and look angles. The optional `prepare(map)` runs before the first frame. The current world stays visible and paused until the incoming one renders successfully. Selecting the active destination reuses it. Wait for travel to finish before starting another trip.

Travel ends paused. Call `director.resume()` from a user gesture to request pointer lock, or `resume(false)` to skip it. `pause()` stops drawing, clears movement and suspends audio. The optional `PauseEffect` animates the frozen canvas layer and respects reduced motion. If your app uses a native dialog, handle Escape in the capture phase and guard against repeat events and duplicate cancellation when pointer lock ends. On keyboard resume, wait for a fresh gesture to recapture the pointer. `controls.restoreMovement(keys)` carries directional keys held during the fade into the first physics tick. Dispose the effect and director when the host unmounts.

[MenuSound](../src/menu-sound.ts) keeps a separate Web Audio context so suspending the world leaves the interface audible. Instantiate it once per application. Call `unlock()` from the first player gesture and `play(cue)` on an action. The available cues are `open`, `move`, `select`, `toggle`, `back`, `travel` and `resume`. The renderer builds small stereo buffers on demand, reuses them, limits overlap to three sources and skips repeated navigation events within 55 ms. Set `volume` between zero and one. Setting it to zero stops current effects. Use `silence()` on focus loss and `dispose()` on teardown.

Keep dialogs, shortcuts and settings in your app. For basic travel, give the host element a size, position its canvases absolutely and register factories that create a fresh world for each canvas.

```ts
import { MapDirector, PauseEffect, type WorldMap } from '@nyaughh/lantern'

const host = document.querySelector<HTMLElement>('#viewport')!
const director = new MapDirector<'garden' | 'tower', WorldMap>(host)
const effect = new PauseEffect(host)
director.register('garden', createGarden).register('tower', createTower)

await director.travel('garden', { position: [0, 0, 4], yaw: 0 })
function onResume() {
  effect.set(false)
  director.resume()
}
function onPause() {
  director.pause()
  effect.set(true)
}
```

Supply `createGarden` and `createTower` from your app. Each can return a `{ w: new World({ canvas }) }` object after constructing its scene. Bind `onResume` to a button. Call `onPause` from each world's `onPause` callback.

## Geometry and interaction

Use [Batch](../src/batch.ts) for repeated static pieces with one material. `add` transforms geometry and normals into a common coordinate system. `segment` stretches a unit-height Y-aligned shape along a line. `mesh` produces a single indexed draw. Place world-space primitives in the batch and leave the resulting mesh at identity when your shader expects world-space vertices. For bigger areas, split by spatial cell as well as material so offscreen groups can be culled.

Avoid coplanar overlaps between visible faces. Project lintels beyond plaster and stagger intersecting braces. A small lip where two surfaces meet can prevent both depth flicker and bright gaps.

Use `world.player.box(min,max)` to register a static solid. Call the returned function to remove it. The controller follows `start.ground(x,z)` and supports steps and jumps. Use simplified boxes for objects the player can touch. It has no rigid-body simulation, skeletal animation or triangle collision.

Use `world.interact({position, label, distance, use})` for a point in world space. The selector chooses the best-aligned on-screen point within range. `onFocus` receives that target or undefined. Selection does not test occlusion by intervening geometry. Draw your prompt from `onFocus` and trigger the target’s `use()` callback from a touch button.

For a scripted action, set `world.controls.frozen = true` to stop input without releasing pointer lock. Override the camera in `world.onFrame`. Restore input and the player’s view both on completion and if the action is interrupted.

## Lighting data path

1. Define `Grid` and `BakeBox[]` from your layout. Albedo is linear RGB reflectance from 0 to 1. Emission and sky are linear radiance. The sun direction points from the scene toward the sun. The offline sun color is irradiance. Runtime `light.color` supplies irradiance divided by π.
2. Call `bake(grid, boxes, options)` during a build. It constructs a bounding volume hierarchy, samples a sphere at each probe and traces cosine-weighted diffuse bounces with sun visibility tests. Rebake after changing the proxy geometry, sun or baked lights.
3. Keep the returned `Float32Array` with its grid bounds and size. The order is RGB, X fastest, then Y, then Z. Pass `light: { probes: { grid, data } }` when creating the world. Lantern uploads a half-float 3D texture with trilinear interpolation. Without probes it uses a constant sky fill.
4. Include `lightGLSL` and spread `world.light.uniforms` into a ShaderMaterial. `irradiance(p,n)` returns approximate indirect fill with a normal-dependent factor. `visibility(p,n)` filters the cached sun depth map. Combine them in linear color space as in the starter material.
5. Set `mesh.castShadow = true` for static casters. Cutouts can supply `mesh.userData.shadowCutout`. Set `world.light.dirty = true` after adding or moving a caster. Animated leaves use a rest-pose shadow. Moving the sun requires updating both the shadow camera and the baked lighting. Recreate the lighting setup for a new sun direction.

The post pass uses a half-float scene buffer where supported, otherwise an 8-bit fallback. At quarter width and height it integrates 16 shadow samples per view ray, estimates contact occlusion from local depth and gathers highlights. The final pass performs edge smoothing, haze compositing, filmic mapping, grain and display gamma conversion. The default presentation is SDR. An [optional WebGPU bridge](hdr.md) preserves highlights on supported HDR displays.

## Additional rendering tools

**Surface lighting.** The [chart packer](../src/atlas.ts) assigns UV regions to large box faces. Use `surfaceTracer` from [the baker](../src/bake.ts) to sample a hemisphere at each texel. Filter patches separately and sample between the outermost texel centers to avoid bleeding at their borders.

**Reflections.** Coplanar surfaces can share a [Planar](../src/planar.ts) mirror. Add world-space `Box3` bounds to `mirror.receivers` for each reflective surface. The camera frustum determines when to draw the pass, so reflections remain visible through doors and windows. Empty bounds disable this culling. A shifted near plane clips geometry below the mirror. Filtered mipmaps reduce shimmer at grazing angles.

**Anti-aliasing.** The optional [temporal resolve](../src/temporal.ts) shifts the projection through eight sample positions and reprojects history onto stable pixel centers. Depth rejection and neighborhood clamping limit ghosting. Animated objects and transparent water can still blur because they lack motion vectors.

## Movement and sound

Create a `Soundscape` and call `unlock()` from a user gesture. Set `volume` between 0 and 1. The owner calls `dispose()` on teardown. See [foley credits](credits.md).

Use [Gait](../src/gait.ts) to synchronize audio, camera motion and contact effects. Return `surface`, `indoor`, `water` and optionally `machinery` and `speed` from `environment(x, z)`. Call `gait.update(dt, prefs)` once in `world.onFrame` before any cinematic camera override. It advances the soundscape automatically. Use `onContact` for footfalls and landing splashes. Crouching lowers the eye and slows walking while retaining the standing collider.

## Regression checks

`npm test` covers [map transitions](../test/director.test.ts) and [reflection culling and camera reprojection](../test/reflection.test.ts). For changes to rendering or simulation, compare the same camera path on both revisions. See [performance measurements](performance.md) for test conditions and limitations.

## Wind and foliage

Run `npm run dev` and visit `/foliage.html`. Toggle the meadow to see how the grass follows the ridge. The grass, oats and poppies share the same gusts and bend by different amounts. Set the wind speed to zero to check the roots. Switch focus from **First person** to **Lamp** to keep the lamp sharp while blurring the distant trees.

Advance the shared wind once per frame, including when the same scene renders into a mirror.

```ts
import { Wind, foliageMaterial, meadow } from '@nyaughh/lantern'

const wind = new Wind()
wind.velocity.value.set(1, 0.25)
const grass = foliageMaterial({ wind, bend: 0.25 })
world.scene.add(meadow(grass, { width: 10, depth: 6, count: 8000, seed: 3 }))
world.onFrame = dt => wind.advance(dt)
```

Patch dimensions, bend and ground height are in metres. The ground callback receives local X and Z. Divide a large field into patches so Three.js can cull them individually. If the host scrolls scenery by negative X instead of moving a camera, pass the positive distance travelled as the second argument of `advance`. The third argument compensates Z movement. Set velocity to zero for still air.

Use `foliagePatch(count, material, place, segments, padding)` for authored plants. The callback receives the instance index, an identity matrix and a white tint. Write the matrix translation at the stem, with X spanning its width and Y spanning its height. The values are copied immediately. Supply an sRGB RGBA texture as `map` for cutout leaves instead of tapered blades. The shader uses vertex tint, forward light transmission and scene fog. It does not sample the shadow map or cast animated shadows. Use simplified static casters for cached lighting.

Padding expands the bounding sphere in local metres. Allow at least `1.31 * abs(bend) * wind.velocity.value.length()` divided by the smallest world scale of the patch. The default is one metre. Dispose detached patches, their geometry and any owned materials and textures after their final use.

## Using an existing Three.js camera

Import `Pipeline` and `Lighting` from `@nyaughh/lantern` when the host owns movement,
the perspective camera and the frame loop. Use a dedicated renderer with the canvas
as its output. Resize the pipeline with the internal drawing dimensions whenever they change.

```ts
const light = new Lighting()
const pipeline = new Pipeline(renderer, light)
pipeline.resize(canvas.width, canvas.height)
pipeline.temporal = true
pipeline.closeUp.value = 0.6
pipeline.setFocusRange(4, 12)

function draw(cut: boolean) {
  if (cut) pipeline.resetHistory()
  light.refresh(renderer, scene)
  pipeline.render(renderer, scene, camera)
}
```

The two distances in metres mark the start and end of the transition to full
background blur along the view axis. The defaults are 0.53 and 1.56.
Set the strength to zero to skip the blur pass. Reset history once before the
first frame of a new shot, including teleports. Leave history intact during
continuous motion. Dispose both the pipeline and lighting when done.
