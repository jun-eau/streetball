# Sunset Streetball: Gauntlet — Workspace Rules & Handoff Spec

## Project Overview
A 1-player, portrait 2D Canvas roguelike basketball game designed for one-handed pull-back slingshot play across **any device** (small phones, tall phones, tablets, and desktop browsers) and hosted as a zero-build static PWA on **GitHub Pages** (`https://jun-eau.github.io/streetball/`).

All physics, court layout, and pointer input operate inside a fixed **`450×800` virtual logical court** (`WORLD_W × WORLD_H`) that scales uniformly to fit any viewport while keeping HTML HUD and overlays pinned to the scaled court bounds via CSS custom properties (`--court-w`, `--court-h`, `--court-left`, `--court-top`).

## Core Virtual Constants & Physics Invariants
- **Court & Input Tunables (`src/constants.js`):** `WORLD_W=450`, `WORLD_H=800`, `BALL_R=17`, `FLOOR_Y=724`, `CEILING_Y=108`, `RAINMAKER_Y=152`, `GRAVITY=1550`, `FIXED_DT=1/240`, `MAX_PULL_PX=105`, `DEAD_ZONE_PX=13` (launch scale multiplied by `150/105` so max shot power is unchanged with a shorter thumb pull).
- **Zero External Assets / Zero Bundler Required:** Procedural Canvas 2D visuals, Web Audio API synth, and `navigator.vibrate()` haptics via native ES Modules (`<script type="module" src="src/main.js">`).
- **120Hz Physics Determinism:** Fixed-timestep physics (`1/240s` sub-steps) for identical trajectories across 60Hz and 120Hz displays.
- **Mobile Rendering Budget:**
  - Cap `devicePixelRatio` at `2`.
  - Pre-render all static biome scenery once per round/resize onto offscreen `bgCanvas` and stamp via a single `drawImage()`.
  - **Never use `ctx.shadowBlur`** (use concentric translucent strokes/circles instead).
  - Keep pre-allocated object pools / ring buffers for particles (`240`) and trails (`14`).
- **Touch, Lifecycle & Storage Safety:** `touch-action: none`, `overscroll-behavior: none`, `window` blur / `visibilitychange` aim cancellation, scrollable `.summary-card` / `#draft-overlay` on compact screens, and `try/catch` wrappers around `localStorage` (`BEST_KEY`, `BEST_SHOT_KEY`, `MUTED_KEY`).
- **Unified Physics-Stepped Aiming Preview:** Dotted trajectory preview steps through the exact same forces as live shots (left wall when `wall_rider` active & not `dead_walls`, bouncy ceiling when active & not `dead_walls`, portals, boost rings, low-G bubbles, `heavy_air`, power shot, `heavy_hitter`, split forks, descending rim-magnet). Default stops at the Apex Diamond (`pastApexLimit = 0`), `long_sight` extends (`pastApexLimit = 65`, `maxSteps = 230`), `short_aim` cuts at `0.65 × apexStep`.
- **Solved Gameplay Edge Cases (Do Not Regress):**
  - **Bulletproof Swept Rim-Plane Scoring:** Single continuous swept segment check across `planeY = ry + 6` (`b.state === 'FLYING'`, `!isCapped`, `b.y > prevY`, `prevY <= planeY && b.y >= planeY`, `Math.abs(crossX - h.x) <= h.rimW * 0.5`). No `enteredRim` state machine.
  - **Mid-Air Portals, Boost Rings & Low-G Bubbles:** Never spawn in the `'low'` floor dead-zone. Portals spawn Blue Entry in `inX ∈ [0.28·W, 0.52·W]`, `inY ∈ [0.34·H, 0.56·H]` and Orange Exit in `outX ∈ [0.54·W, min(0.78·W, rimLeftX - 42)]`, `outY ∈ [0.20·H, 0.38·H]` (`dist >= 110`). Boost Rings & Low-G Bubbles claim only `['mid', 'high']` with `y <= 0.60·H`.
  - **Split Ball:** Track `activeBalls` as a group; do not reset the shot until all split balls resolve (`4.5s` anti-stall cap).
  - **Rings:** Trigger in *any* flight direction after `0.18s`; store player-spawned rings in `roundSpawnedRings` (`ring_master` Lv3 uses per-ball `hitRingRefs`).
  - **Magnet:** Target `(hoop.x, hoop.y - 8)`, activate only on descent (`vy > -50`).
  - **3-Arc Solvability Check:** Verify at least 1 clean arc exists on every spawn before locking ball/obstacle placement.

## Shipped V3.0 Architecture
- **Clean Round 1 Baseline:** Every run starts from scratch with 5 Standard Balls, **no** Left Wall bounce, and **no** Rainmaker gold line until unlocked via Playstyles.
- **3-Slot Playstyle Engine (`PLAYSTYLES`):** 10 build-defining Playstyles (`rainmaker`, `wall_rider`, `alley_oop`, `pure_sniper`, `pinball_wizard`, `bank_shot_pro`, `roof_shot`, `ring_master`, `overkill_bank`, `gravity_slam`), each Lv.1–Lv.3 with full-width HUD sockets and a 1-tap **"Replace which Playstyle?"** Swap panel when all 3 slots are full.
- **Balls, Perks & Boosts:** 5 base balls × 4 upgrades (+ Tier-2 SUPER upgrades), 6 Core Perks (`long_sight`, `soft_rim`, `extra_ball`, `clutch_closer`, `quick_fire`, `heavy_hitter`), 4 Risk & Reward cards, and 6 Temp Boosts (hard-capped at **4 rounds**).
- **Standard vs. High-Stakes Court Forks:** Even-round 2-card forks pit a **Standard** court (`1.0×` goal, 1 light obstacle) against a **High-Stakes** court (`1.25×` goal, tougher/dual compatible hazards, guaranteed Playstyle / Risk & Reward / R7+ Cleanse or Super reward).
- **Exponential Overtime & Boss Counter-Rules:** `GAUNTLET_TARGETS = [10, 14, 18, 23, 29, 36, 44, 54, 66, 85]` for R1–10; R11+ scales via `Math.round(85 * Math.pow(1.36, r - 10))` with `1.25×` OT Boss spikes every 3rd round (`R13, R16, R19...`). Each OT Boss rolls a non-repeating counter-rule from `OT_BOSS_COUNTERS` (`dead_walls`, `swish_only`, `heavy_air`, `no_rings`).
- **HUD, Reliability & Sharing:** Stacked full-width `#playstyles-row`, normal-flow `#status-pill` below `#perks-row` (zero overlap), 2-tap accidental-restart guard, persisted mute toggle (`MUTED_KEY`), `2×2` Run Summary stats with Highest Single-Shot tracker (`BEST_SHOT_KEY`), and 1-tap **SHARE RUN** recap button.
- **UX & Copy Rules:** Plain-English, 2-second readability on every card; bold icon, 2–3 word title, and concise line (Risk & Reward cards split explicitly into green `+` and red `-`).

## Verification Workflow
- Serve locally via `npx serve .` or a lightweight Node static server.
- Run `node --check` on all 7 modules and confirm zero `ctx.shadowBlur` and strictly acyclic imports.
- Verify UI, HUD alignment, overlays, and physics across all 4 reference viewports before committing:
  - Narrow mobile (Galaxy S22): `360×780` (`deviceScaleFactor: 2`)
  - Small mobile: `375×667` (`deviceScaleFactor: 2`)
  - Tall mobile: `448×997` (`deviceScaleFactor: 2`)
  - Desktop landscape: `1280×800` (`deviceScaleFactor: 1`)

## Future Ideas / Post-V3.0 Backlog
- **Daily Seeded Run:** Shared daily seed for friend leaderboard comparisons.
- **Additional Playstyles & Biomes:** Expand synergy archetypes and cached seasonal court themes.
- **Run History / Best-Build Cards:** Optional local archive of top runs and peak shots.

## File Structure & Import Rules
Strictly acyclic 3-tier ES-module DAG (**Tier 0 → Tier 1 → Tier 2**). Horizontal imports within a tier and upward imports are forbidden:

```text
Root
├── index.html           Clean PWA markup, OG/iOS meta + <script type="module" src="src/main.js">
├── styles.css           Layout, stacked HUD, Playstyle sockets, forks & scrollable summary overlays
├── manifest.json        Standalone portrait PWA manifest
└── icon.svg             App icon (any + maskable)

Tier 0 — Leaf Modules (ZERO imports from other src/* files; audio.js reads/writes state.muted only)
  ├── src/constants.js   Pure static data (BIOMES, PLAYSTYLES, BASE_BALLS, BALL_UPGRADES, PERKS, TEMP_BOOSTS, GAUNTLET_TARGETS, OT_BOSS_COUNTERS, physics tunables)
  ├── src/state.js       Single mutable runtime state object + getPlaystyleLevel, hasPlaystyle, isOnFire, hasBossCounter
  └── src/audio.js       Web Audio API synth + safe navigator.vibrate() haptics

Tier 1 — Domain Modules (May import ONLY Tier 0; NEVER import each other or main.js)
  ├── src/court.js       Imports: constants, state
  ├── src/physics.js     Imports: constants, state, audio
  └── src/ui.js          Imports: constants, state, audio (calls back via initUI handlers)

Tier 2 — Orchestrator (Imports Tier 0 + Tier 1; wires callbacks, input & game loop)
  └── src/main.js        Imports: constants, state, audio, court, physics, ui
```

All future tickets must preserve this DAG and keep `src/court.js`, `src/physics.js`, and `src/ui.js` decoupled.
