# Lantern

Lantern is a first-person engine built on Three.js and WebGL 2. It combines baked lighting, temporal anti-aliasing, adaptive resolution, first-person controls and surface-aware sound. The TypeScript engine and the Meridian starter are MIT licensed.

[Website](https://lantern.lh3k.dev/) · [Engine guide](https://lantern.lh3k.dev/engine.html) · [Starter gallery](https://lantern.lh3k.dev/gallery/starter.html) · [Play the two worlds](https://3d.lh3k.dev/)

## Start a world

Use Node.js 22.12 or newer with npm. Choose a new directory for the project.

```sh
npx @nyaughh/lantern my-world
cd my-world
npm install
npm run dev
```

Open the local URL printed by Vite. Click or tap to walk. Face the sculpture and press E to change its color. Edit `examples/starter.ts` and run `npm run build` to produce a static site.

## Add Lantern to an existing project

```sh
npm install @nyaughh/lantern three@^0.184.0
```

Provide a canvas with a CSS size. Add Three.js objects to the world, then start the loop.

```ts
import { World } from '@nyaughh/lantern'
import { BoxGeometry, Mesh, MeshNormalMaterial } from 'three'

const canvas = document.querySelector('canvas')!
const world = new World({ canvas, start: { position: [0, 0, 4] } })
const cube = new Mesh(new BoxGeometry(), new MeshNormalMaterial())
cube.position.y = 1.5
world.scene.add(cube)
canvas.addEventListener('click', () => world.controls.lock())
world.start()
```

Call `world.dispose()` when the view is removed. The CPU light baker has a separate entry point at `@nyaughh/lantern/bake`.

## What ships

| Layer | Includes |
| --- | --- |
| Three.js | WebGL renderer, scene graph, cameras, geometry and materials |
| Lantern | 90 Hz movement, collision helpers, controls, interactions, map transitions, sound, shadows, probe lighting, reflections, temporal rendering, adaptive quality and optional HDR output |
| Meridian | A small editable gallery that demonstrates movement, lighting, batching and interaction |

Akane Shrine and Low Water are separate games built with Lantern. Their world geometry, textures, animation, menus and map scripts stay outside the engine package. The website includes preview footage of those worlds. The engine license covers the engine and starter. See [SOUNDS.md](SOUNDS.md) for the included CC0 recordings.

## Develop the engine

Run `npm ci`, then `npm run dev` to open the gallery. Use `npm test` for the engine tests, `npm run build` for the library, declarations and gallery, and `npm run build:web` for the complete documentation site. See [Contributing](CONTRIBUTING.md).
