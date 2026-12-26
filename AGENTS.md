# Sunset Streetball: Gauntlet — Workspace Rules & Handoff Spec

## Project Overview
A 1-player, portrait 2D Canvas roguelike basketball game designed for one-handed pull-back slingshot play across **any device** (small phones, tall phones, tablets, and desktop browsers) and hosted as a zero-build static PWA on **GitHub Pages**.

All physics, court layout, and pointer input operate inside a fixed **`450×800` virtual logical court** (`WORLD_W × WORLD_H`) that scales uniformly to fit any viewport while keeping HTML HUD and overlays pinned to the scaled court bounds via CSS custom properties (`--court-w`, `--court-h`, `--court-left`, `--court-top`).

## Non-Negotiable Architecture & Performance Invariants
- **Zero External Assets / Zero Bundler Required:** Procedural Canvas 2D visuals, Web Audio API synth, and `navigator.vibrate()` haptics. When refactoring out of the single-file `index.html`, use native ES Modules (`<script type="module" src="src/main.js">`) so GitHub Pages serves it directly with no build step.
- **120Hz Physics Determinism:** Keep fixed-timestep physics (`1/240s` sub-steps) so trajectories are identical on 60Hz and 120Hz displays.
- **Mobile Rendering Budget:**
  - Cap `devicePixelRatio` at `2`.
  - Pre-render all static biome scenery once per round onto the offscreen `bgCanvas` and stamp via a single `drawImage()`.
  - **Never use `ctx.shadowBlur`** (use concentric translucent strokes/circles instead).
  - Keep pre-allocated object pools / ring buffers for particles and trails (no per-frame `.filter()` allocations).
- **Touch & Storage Safety:** Keep `touch-action: none`, `overscroll-behavior: none`, and `try/catch` wrappers around `localStorage`.
- **Unified Physics-Stepped Aiming Preview:** The dotted trajectory preview MUST step through the exact same physics rules as live shots (left-wall bounce, bouncy ceiling, portals, boost rings, low-G bubbles, power shot, split forks, descending rim-magnet).
- **Solved Gameplay Edge Cases (Do Not Regress):**
  - **Split Ball:** Track `activeBalls` as a group; do not reset the shot until all split balls resolve (with a `4.5s` anti-stall cap).
  - **Rattle-Proof Scoring:** Wider top rim entry cylinder, no `enteredRim` reset on micro-bounces, swept segment intersection across the net plane.
  - **Rings:** Trigger in *any* flight direction after `0.18s`; store player-spawned rings in `roundSpawnedRings` so they survive shot resets.
  - **Magnet:** Target `(hoop.x, hoop.y - 8)`, activate only on descent (`vy > -50`) with mild radial damping so it settles instead of orbiting away.
  - **3-Arc Solvability Check:** Verify at least 1 clean arc exists on every spawn before locking ball/obstacle placement.

## UX & Copy Rules
- **Plain-English, 2-Second Readability:** No dense jargon on draft cards. Every card gets a bold icon, 2–3 word title, and one short plain-English line (Risk & Reward cards split explicitly into green `+` and red `-`).
- **HUD Cleanup Needed for Standalone PWA:** In v2.2, the top-left HUD had `padding-left: 70px` strictly to clear the Gemini mobile app's floating `X` button. Remove or shrink that extra left offset for standalone GitHub Pages / PWA play.

## Current Baseline (v2.2) & Active v3.0 Backlog
Baseline `index.html` includes: 8 cached biomes (Tetris-bag shuffle), 5 base balls × 4 upgrades (+ Tier-2 SUPER upgrades), 15 capped perks, 6 temporary boosts, 2-card Next Court forks, 3 R10 Bosses, and Overtime (R11+).

Prioritized fixes & v3.0 goals from OT R101 playtest:
1. **Fix "Basement Portals":** Stop Blue Portals, Boost Rings, and Low-G Bubbles from claiming the low-floor zone; spawn entries in mid-air throw lanes.
2. **Exponential Overtime Curve (R11+):** Replace linear late-game target scaling with exponential growth (`~1.3×–1.45×` per round + Boss spikes every 3rd round) so cracked builds peak dramatically around R20–R28 instead of running infinitely.
3. **Hard Perk Slot Cap (5–6 Slots):** Stop runs from collecting every perk in the game; once full, drafts offer **Level Up** or **Swap** decisions.
4. **Boost Duration Cap & HUD Layout:** Cap temporary boost durations (no stacking to 10 rounds) and reposition the `ON FIRE` pill so it never overlaps the perk tray.
5. **Rival Archetypes & Starting Racks:** Add 4–5 selectable Starting Racks ("Decks"), viable **Ground-Bounce (Alley-Oop)** and **One-Shot Sniper** builds, and Overtime Boss counter-rules (e.g., Dead Left Wall).

## Verification Workflow
- Serve locally via `npx serve .` or `python -m http.server 8000`.
- Verify UI, HUD alignment, overlays, and physics across all 3 reference viewports before committing:
  - Small mobile: `375×667`
  - Tall mobile: `448×997` (`deviceScaleFactor: 2`)
  - Desktop landscape: `1280×800`

## File Structure & Import Rules
Strictly acyclic 3-tier ES-module DAG (**Tier 0 → Tier 1 → Tier 2**). Horizontal imports within a tier and upward imports are forbidden:

```text
Root
├── index.html           Clean PWA markup + <script type="module" src="src/main.js">
├── styles.css           Layout, HUD, draft cards, route forks & summary overlays
├── manifest.json        Standalone portrait PWA manifest
└── icon.svg             App icon (any + maskable)

Tier 0 — Leaf Modules (ZERO imports from other src/* files; audio.js reads/writes state.muted only)
  ├── src/constants.js   Pure static data (BIOMES, BASE_BALLS, BALL_UPGRADES, PERKS, TEMP_BOOSTS, physics tunables)
  ├── src/state.js       Single mutable runtime state object (shared across modules)
  └── src/audio.js       Web Audio API synth + safe navigator.vibrate() haptics

Tier 1 — Domain Modules (May import ONLY Tier 0; NEVER import each other or main.js)
  ├── src/court.js       Imports: constants, state
  ├── src/physics.js     Imports: constants, state, audio
  └── src/ui.js          Imports: constants, state, audio (calls back via initUI handlers)

Tier 2 — Orchestrator (Imports Tier 0 + Tier 1; wires callbacks, input & game loop)
  └── src/main.js        Imports: constants, state, audio, court, physics, ui
```

All future v3.0 tickets must preserve this DAG and keep `src/court.js`, `src/physics.js`, and `src/ui.js` decoupled.