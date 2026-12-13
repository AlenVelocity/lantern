# Contributing to Lantern

Show how an engine feature works with a small scene. Keep reusable behavior in `src/` and scene-specific art, prompts and actions in the host. The [starter gallery](examples/starter.ts) is a compact example of that boundary.

1. Run `npm ci` and `npm run dev`. Open `/starter.html` on the local server. Check movement, collisions and the sculpture interaction.
2. Add a regression test under `test/` when changing simulation, baking or resource lifetime. Use deterministic seeds.
3. Run `npm test` and `npm run build`. Keep generated output and package archives out of Git.
4. For rendering changes, compare the same scene, camera position, browser, GPU and resolution on both revisions. Include a screenshot, draw count and p95 frame interval. Record the quality mode and internal resolution. The [hosted benchmark](docs/performance.md) measures the deployed version. Use a local build of your scene to evaluate a patch.

Keep code and assets redistributable. Include source and license information for new dependencies. Report visual bugs with the browser version, GPU, quality setting, camera location and steps to reproduce them.
