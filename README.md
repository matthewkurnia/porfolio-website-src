# Matthew Kurnia: portfolio website

Next.js (App Router) + TypeScript. Hosted on Vercel, with the domain through Spaceship.

The landing page has an interactive **boids** flock behind the HTML. It's simulated and drawn with **WebGPU** compute and render shaders.

## Running locally

Requirements: [Bun](https://bun.sh) (package manager + script runner). Next.js itself still runs on Node.js ≥ 20.9.

```bash
bun install
bun dev
```

Open http://localhost:3000.

- **Debug / tuning panel:** open http://localhost:3000/?debug. It shows FPS, frame time, grid cell count and world size, plus live sliders for every boid parameter. Copy values you like into `lib/boids/config.ts`.
- **Interactions:** move the mouse (faster movement pulls the flock harder), hold the button down (nearby boids drift in), release (they scatter).

Other scripts:

```bash
bun run build         # production build
bun run start         # serve the production build
bun run lint          # oxlint
bun run format        # oxfmt: format everything in place
bun run format:check  # oxfmt: check only (CI)
bun run typecheck     # tsc --noEmit
bun run knip          # knip: unused files, exports and dependencies
```

### Browser support

The boids need WebGPU: Chrome/Edge 113+, Safari 26+ (macOS/iOS), Firefox 141+ on Windows, or Firefox 145+ on Apple-silicon macOS. Firefox on Linux/Android still has it behind a flag. Without WebGPU the page works as normal with a plain background (a `[boids] WebGPU not available` message is logged to the console). On WSL, test in a Windows browser.

## Deploying (Vercel + Spaceship)

1. Push this repo to GitHub and import it in Vercel. It detects Next.js on its own, and Bun from `bun.lock`, so no config is needed. If the repo root isn't this folder, set **Root Directory** to it.
2. In Vercel → Project → Settings → Domains, add your domain.
3. In Spaceship's DNS settings, add the records Vercel asks for (usually an `A` record for the apex pointing to Vercel's IP, and a `CNAME` for `www` pointing to `cname.vercel-dns.com`). Or switch the nameservers to Vercel's.

## Project layout

```
app/
  layout.tsx            root layout, metadata
  page.tsx              landing page (HTML content above the boids)
  globals.css           global styles + .boids-canvas positioning
components/
  BoidsBackground.tsx   client component: mounts the engine on a fixed canvas
lib/boids/
  config.ts             ALL tunables (sim, interaction, art), with docs
  engine.ts             WebGPU setup, buffers, pipelines, frame loop
  input.ts              window-level pointer tracking (move / hold / release)
  debug.ts              lil-gui panel for ?debug (lazy-loaded)
  art/chevron.ts        placeholder sprite sheet (4-frame chevron flap)
  shaders/
    common.wgsl.ts      Boid + SimParams structs, wrap helpers
    sim.wgsl.ts         count → scan → scatter → simulate compute passes
    art.wgsl.ts         ART DIRECTION hooks (vertex deform, frame pick, colour)
    render.wgsl.ts      instanced boid quads → offscreen scene texture
    present.wgsl.ts     scene texture → canvas (future post-processing goes here)
```

## Boids: how it works

The decision notes and research are in `../references/boids/` (`web-tech-decision.md` and `CLAUDE.md`).

### Simulation (all on the GPU, no CPU readback)

Each frame, in one command encoder:

1. **clear** the per-cell counters
2. **count**: each boid finds its grid cell and takes a slot with `atomicAdd`
3. **scan**: one-workgroup prefix sum turns the counts into cell start offsets (any cell count)
4. **scatter**: copies each whole boid into a cell-sorted buffer
5. **simulate**: each boid checks only the 3×3 cells around it (toroidal wrap), with a neighbour cap so dense clumps can't blow up the cost. Steering is Reynolds-style (alignment, cohesion, inverse-square separation) plus a smooth wander. Each boid also gets its own speed range (`sim.speedVariance`) so the flock isn't uniform. A gentle centre bias (`sim.centerWeight`, `sim.centerInner`) keeps most boids on-screen. It's zero in the middle of the screen, ramps up toward the viewport edge, and is at full strength in the off-screen buffer, so it never reads as everyone rushing to the middle. The result is written back in sorted order, so memory stays mostly sorted from frame to frame.

Grid cells are at least `visionRadius` wide, and the grid is resized from the world size every frame, so changing the radius live in the debug panel just works.

### Starting formation

On load, boids spawn in a randomised, deliberately **asymmetric** spiral "galaxy" fitted to the viewport (`lib/boids/formation.ts`):

- Each of the 2–4 arms rolls its own angle, winding, length, thickness, density falloff and share of boids.
- The core sits off-centre, a few random clumps form knots along the arms, and a quadratic bend plus two layers of sine warp make the shape lopsided.
- Boids start orbiting the core, and about 10% are scattered across the world as dust. Flocking then breaks the spiral up over the first few seconds.

### World and wrapping

World units are CSS pixels, with the origin at the centre of the screen and +y up. The world **wraps** (toroidal) and is **larger than the viewport**: its area is `count × areaPerBoid`, and it's never smaller than `minViewportScale ×` the viewport on each axis. The wrap seam is therefore always off-screen, and density looks the same on phones and on large monitors.

### Interaction

The canvas has `pointer-events: none` and sits under the page (`z-index: 0`), so the HTML gets every input as usual. `lib/boids/input.ts` listens on `window` (passive) to see the same events. To keep a press on an element from affecting the boids, add `data-boids-ignore` to it (the debug panel does this).

- **Mouse follow: synthetic boid.** The cursor acts as an extra boid with the cursor's smoothed velocity. Boids within `mouse.influenceRadius` count it in their alignment and cohesion averages with weight `strength × falloff × mouse.maxWeight`, where `strength = clamp(cursorSpeed / mouse.maxCursorSpeed, 0, 1)` and `falloff = (1 − dist / radius)^mouse.falloffExponent`, so boids further from the cursor are affected less. At full strength it outweighs a whole neighbourhood, and `mouse.forceBoost` raises the steering gain on top of that. A still cursor has no effect.
- **Hold:** boids within `press.radius` blend their velocity toward the pointer (`press.attractSpeed`, `press.attractRate`).
- **Release:** boids within `release.radius` get an instant, randomised push away from the release point on that frame: up to `release.scatterSpeed` (falling to `edgeFactor` at the edge), with a random angle (`jitter`) and a random speed cut (`speedJitter`) per boid. `release.override` blends between replacing the boid's velocity (1) and adding the push to it (0). Speeds above `maxSpeed` ease back down (`sim.speedRecovery`) instead of being clamped, so the burst reads clearly. Boids also stretch along their heading while overspeed (`art.speedStretch`).
- A touch that turns into a scroll (`pointercancel`) cancels the hold without a scatter.

### Art direction

- **Sprite sheet:** `config.art.sprite`. Frames are laid out in a grid, facing **right (+x)**, white with alpha (tinted in the shader). The placeholder is drawn in code (`art/chevron.ts`), and `source` can also be a PNG URL (put it in `public/`). Mipmaps are generated, so small boids don't shimmer. Keep `frameSize` a power of two.
- **Frame-by-frame animation:** `artFrame()` in `shaders/art.wgsl.ts`. By default it loops the sheet at `art.fps`, driven by each boid's `phase` clock, which ticks faster when the boid flies faster (so scattered boids flap faster), and offset per boid.
- **Procedural / vertex animation:** `artVertex()` receives each quad corner in boid space and can move it freely (bend into turns, squash and stretch, wobble).
- **Colour / fragment:** `artFragment()` gets the premultiplied sprite sample and per-boid data (`seed`, `speed`, `phase`, quad UV).
- Size, size jitter, aspect, palette and background are in `config.art`.

### Post-processing (not built yet; the hook is ready)

Boids are drawn into an offscreen `rgba16float` **scene texture**, and a separate present pass copies it to the canvas. To add screen-space effects, edit `fs` in `shaders/present.wgsl.ts` (time and resolution are already passed in), or chain more passes between the scene and present passes in `engine.ts`.

## Roadmap / ideas

- WebGL2 fallback for browsers without WebGPU (the engine sits behind the `BoidsEngine` interface)
- Post-processing pass
- Respect `prefers-reduced-motion`
- Real portfolio content
