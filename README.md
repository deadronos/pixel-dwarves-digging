# Pixel Dwarves Digging

An autonomous, side-on pixel excavation sim. Set colony directives and watch
dwarves dig out, haul and stockpile a 160 × 80 block world. Built with
React 19, TypeScript 7, Vite and React Three Fiber.

## Run it

    npm install
    npm run dev

## Play

The colony runs itself at 10 ticks per second. Drag to pan and scroll to
zoom. On touch, drag with one finger and pinch to zoom. Use the terrain
toolbar (`−`, `+`, **Fit**, **Recenter**) to zoom, frame the entire map,
or return to the colony's activity immediately, even when follow mode is
off. The camera follows the busiest work area by default and resumes after
6 seconds without camera input.

- **Bottom bar:** pause, speed (1×/2×/4×), and directives for work, building,
  hauling and material priority.
- **Inspector:** colony and storage status (Colony tab), plus prestige and
  permanent upgrades (Upgrades tab). Choose **Surface shipments** in the
  Colony tab to dispatch surplus from the main stockpile. The same tab has
  switches for depot freight, spoil workshops, and a second mining crew.
- **Recovery alerts:** the HUD shows what each waiting dwarf needs. Select
  an alert to center the map on the dwarf's gold ring.
- **Settings (⚙):** save, export/import a JSON save, new run (keeps upgrades),
  reset everything, and toggle the dynamic camera.

Clear every mineable block for a full prestige, or find a relic for a smaller
early reset. See [docs/game-design.md](docs/game-design.md) for the full rules.

## Develop

    npm run typecheck
    npm run lint
    npm test -- --run
    npm run build

CI also runs the Chromium recovery smoke test on each pull request and push
to `main`. To run it locally:

    npx playwright install --only-shell chromium
    npm run test:browser

Pushing a `v*` tag deploys to GitHub Pages after the same checks pass.

Contributor and coding-agent guidance starts at [AGENTS.md](AGENTS.md).
