# Sunset Streetball: Gauntlet — Workspace Rules & Handoff Spec

## Project Overview
A 1-player, portrait 2D Canvas roguelike basketball game designed for one-handed pull-back slingshot play across **any device** (small phones, tall phones, tablets, and desktop browsers) and hosted as a zero-build static PWA on **GitHub Pages** (`https://jun-eau.github.io/streetball/`).

All physics, court layout, and pointer input operate inside a fixed **`450×800` virtual logical court** (`WORLD_W × WORLD_H`) that scales uniformly to fit any viewport while keeping HTML HUD and overlays pinned to the scaled court bounds via CSS custom properties (`--court-w`, `--court-h`, `--court-left`, `--court-top`).

## Core Virtual Constants & Physics Invariants
- **Court & Input Tunables (`src/constants.js`):** `WORLD_W=450`, `WORLD_H=800`, `BALL_R=17`, `FLOOR_Y=724`, `CEILING_Y=116`, `RAINMAKER_Y=160`, `GRAVITY=1550`, `FIXED_DT=1/240`, `MAX_PULL_PX=105`, `DEAD_ZONE_PX=13` (launch scale multiplied by `150/105` so max shot power is unchanged with a shorter thumb pull).
- **Zero External Assets / Zero Bundler Required:** Procedural Canvas 2D visuals, Web Audio API synth, and `navigator.vibrate()` haptics via native ES Modules (`<script type="module" src="src/main.js">`).
- **120Hz Physics Determinism:** Fixed-timestep physics (`1/240s` sub-steps) for identical trajectories across 60Hz and 120Hz displays.
- **Mobile Rendering Budget:**
  - Cap `devicePixelRatio` at `2`.
  - Pre-render all static biome scenery once per round/resize onto offscreen `bgCanvas` and stamp via a single `drawImage()`.
  - **Never use `ctx.shadowBlur`** (use concentric translucent strokes/circles instead).
  - Keep pre-allocated object pools / ring buffers for particles (`240`) and trails (`14`).
- **Touch, Lifecycle & Storage Safety:** `touch-action: none`, `overscroll-behavior: none`, `window` blur / `visibilitychange` aim cancellation, scrollable `.summary-card`, `#draft-overlay`, and `.build-card` on compact screens, and `try/catch` wrappers around `localStorage` (`BEST_KEY`, `BEST_SHOT_KEY`, `MUTED_KEY`).
- **Unified Physics-Stepped Aiming Preview:** Dotted trajectory preview steps through the exact same forces as live shots (left wall when `wall_rider` active & not `dead_walls`, bouncy ceiling when active & not `dead_walls`, portals, boost rings, low-G bubbles, `heavy_air`, power shot, `heavy_hitter`, split forks, descending rim-magnet). Default stops at the Apex Diamond (`pastApexLimit = 0`), `long_sight` extends (`pastApexLimit = 65`, `maxSteps = 230`), `short_aim` cuts at `0.65 × apexStep`.
- **Solved Gameplay Edge Cases (Do Not Regress):**
  - **Bulletproof Swept Rim-Plane Scoring:** Single continuous swept segment check across `planeY = ry + 6` (`b.state === 'FLYING'`, `!isCapped`, `b.y > prevY`, `prevY <= planeY && b.y >= planeY`, `Math.abs(crossX - h.x) <= h.rimW * 0.5`). No `enteredRim` state machine.
  - **Mid-Air Portals, Boost Rings & Low-G Bubbles:** Never spawn in the `'low'` floor dead-zone. Portals spawn Blue Entry in `inX ∈ [0.28·W, 0.52·W]`, `inY ∈ [0.34·H, 0.56·H]` and Orange Exit in `outX ∈ [0.54·W, min(0.78·W, rimLeftX - 42)]`, `outY ∈ [0.20·H, 0.38·H]` (`dist >= 110`). Boost Rings & Low-G Bubbles claim only `['mid', 'high']` with `y <= 0.60·H`.
  - **Split Ball:** Track `activeBalls` as a group; do not reset the shot until all split balls resolve (`4.5s` anti-stall cap).
  - **Rings:** Trigger in *any* flight direction after `0.18s`; store player-spawned rings in `roundSpawnedRings` (`ring_master` Lv3 uses per-ball `hitRingRefs`).
  - **Magnet:** Target `(hoop.x, hoop.y - 8)`, activate only on descent (`vy > -50`).
  - **3-Arc Solvability Check:** Verify at least 1 clean arc exists on every spawn before locking ball/obstacle placement.

## Shipped V5.0 Architecture
- **Clean Round 1 Baseline (No Starting Decks):** Every run starts from scratch with 5 Standard Balls, **no** Left Wall bounce, and **no** Rainmaker gold line until unlocked via Playstyles.
- **5-Act, 15-Round Gauntlet & 3-Round Courts:**
  - `GAUNTLET_ROUNDS = 15`, `GAUNTLET_TARGETS = [10, 14, 19, 24, 31, 40, 50, 62, 76, 94, 115, 140, 170, 205, 250]`.
  - New Court Fork every 3 rounds (`R3, R6, R9, R12, R18, R21...`), tracked by `getCourtPosition(r)` (`1`, `2`, `3`).
  - Intra-court 3-round escalation: `pos 1` (`● ○ ○`) court signature hazard → `pos 2` (`● ● ○`) adds 1 compatible secondary toy → `pos 3` (`● ● ★`) `'COURT FINALE · MOVING HOOP'` (R12 also adds secondary toy; R15 Final Boss of `twins` / `orbit` / `shrink_portals`).
  - Victory triggers at `R15` (`!run.overtime`). `SUPER` ball upgrades, `PRO SWAP`, and `CLEANSE` unlock at `R8+`.
  - **Clean Overtime Entry (R16+):** `onOvertime()` resets `courtTargetMult = 1`, `courtIsHighStakes = false`, `draftRerolled = false`, `bankFirstShotBonus = 0` (and clears `carryoverPts` if `overkill_bank` is not equipped), rolls a fresh biome + `rollStandardToys()`, and enters R16 with zero hidden rewards or bonuses.
  - **Standard vs. High-Stakes Court Forks:** 2-card forks pit a **Standard** court (`1.0×` goals, 3 rounds, light obstacle) against a **High-Stakes** court (`1.20×` goals committed across all 3 rounds, compatible dual hazards, guaranteed Playstyle / Risk & Reward / R8+ Cleanse or Super reward). Cooldowns apply to `courtBaseToys` only on court exit (`roundNum % 3 === 0`).
- **Doubling-Every-OT-Court Exponential Curve & Boss Counter-Rules:**
  - R16+ scales via `Math.round(250 * Math.pow(1.26, r - 15))`, with `1.25×` OT Boss spikes every 3rd round (`R18, R21, R24, R27, R30...`: `R16=315, R18=625, R21=1250, R24=2501, R27=5004, R30=10010`).
  - Each OT Boss rolls a non-repeating counter-rule from `OT_BOSS_COUNTERS` (`dead_walls`, `swish_only`, `heavy_air`, `no_rings`).
- **V5.1 Rebalance & Every-Draft Reroll:**
  - **Every-Draft Reroll (`draftRerolled`):** 1 reroll charge on every 3-card draft (`🎲 REROLL` → disabled `REROLLED`, Swap-Cancel safe, excludes discarded `offerKey`s). Zero refill pills on Next Court Forks or Build Inspector.
  - **Solar Naming Separation:** Ball upgrade renamed `fire` → `solar` (`Solar` / `Supernova`, `☀️`, `#FBBF24`); boost renamed `hot_rack` → `solar_rack` (`Solar Rack`); `ON FIRE • x2` and `Quick Fire` stay strictly for the Swish streak. `power_shot` dialed to `1.35x`.
  - **Pure Physical Soft Rim:** Removed from mid-air descending magnet pull; softens rim-post restitution (`0.40` / `0.28`), damps horizontal kick-out (`0.84` / `0.74`), and adds `+2px` per stack to swept rim-plane half-width.
  - **Base Ball Buffs & Multi-Ring Stacking:** Standard `+3` Clean Swish; Iron Ball (`heavy`) `+4` on every make; Ghost Ball (`ghost` only, excluding `tempGhost`) `+(1 + phasedCount)x` per unique obstacle/backboard phased through; rings stack multiplicatively per ball (never double-counted, capped at `8 / 12 / 16`; `ring_master` Lv.3 preserves `rg.hit = false` for Split).
  - **Playstyle Tuning:** `overkill_bank` grants active next-round first-make multiplier (`bankFirstShotBonus`, shown as `🏦 x...` chip); `pure_sniper` `+0.75x` (caps `3.5 / 5 / 7`, only misses reset); `bank_shot_pro` Lv.3 `x3`; `gravity_slam` `+3px` swept rim forgiveness.
- **V5.2 Expanded Roster & Context-Aware Pruning:**
  - **6 Base Balls:** `standard`, `heavy`, `super`, `ghost`, `ring`, **`dart`** (`Dart Ball`: `1.22x` launch speed, `0.68x` gravity, wind immune).
  - **5 Ball Upgrades + SUPERs:** `split` / `Triple Split`, `magnet` / `Strong Magnet`, `solar` / `Supernova`, `giant` / `Titan`, **`backspin` / `Pro Spin`** (inward backboard & rim grip + `x1.5` / `x2.5` on bank/rim makes).
  - **12 Playstyles (`PLAYSTYLES`, 3-slot engine, Lv.1–Lv.3, OT Lv.2 entry):** `rainmaker`, `wall_rider`, `alley_oop`, `pure_sniper`, `pinball_wizard`, `bank_shot_pro`, `roof_shot`, `ring_master`, `overkill_bank`, `gravity_slam`, **`warp_master`** (guaranteed Portal Pair; `x2 / x3+curve / x4+ghost+warpSmasher`), **`wrecking_crew`** (`2 / 2 / 3` Glass Panes; `+5/+1x` Lv.1, `+8/+1.5x` Lv.2+ & full-speed glass, Lv.3 all-ball smasher).
  - **8 Core Perks:** `long_sight`, `soft_rim`, `extra_ball`, `clutch_closer`, `quick_fire`, `heavy_hitter`, **`second_wind`** (once-per-court Hail Mary ball on final miss), **`hot_hand`** (`+3 * (makeStreak - 1)` base pts starting at streak 2).
  - **5 Risk & Reward Cards:** `short_aim`, `tiny_rim`, `swish_only`, `wind_run`, **`floor_is_lava`** (clean air makes `x2`, floor touch ends ball immediately; mutually exclusive with `alley_oop`).
  - **8 Temp Boosts (hard-capped at 4 rounds):** `power_shot`, `solar_rack`, `loaded_rack`, `mega_rim`, `bouncy_roof`, `double_fever`, **`ghost_rack`** (all balls phase without `PHASE x`), **`split_fever`** (all balls Split; Split balls Triple Split).
  - **Context Pruning:** `roof_shot` prunes `bouncy_roof` & `'roof'`; `alley_oop` prunes `'pad'`; `warp_master` prunes `'portals'`; `wrecking_crew` prunes `'glass'`.
- **Organic Booster-Pack Draft RNG:**
  - Weighted category pool (`ball: 0.30, playstyle: 0.26, perk: 0.18, boost: 0.14, risk: 0.12`) with 4 guardrails: (1) zero duplicate `offerKey`s & zero incompatible perks (`long_sight` + `short_aim`) in one hand, (2) max 2 cards per category, (3) R1 guaranteed Playstyle + 2-draft Playstyle pity timer (`draftsSincePlaystyle`), (4) deep-OT fallback + Fisher-Yates shuffle.
  - Clean Playstyle New/Upgrade split: `65%` New / `35%` Upgrade when `< 3` slots, `55%` Upgrade / `45%` New when full.
- **V5.3 Flat-2D Core Art & Effects Overhaul (Zero `ctx.shadowBlur`):**
  - Curved-seam cel-shaded balls for all 6 base types + distinct rotating geometric upgrade overlays.
  - Zero-GC tapered comet ribbon trails via pre-allocated `Float32Array` scratch buffers (`ribX/Y/LX/LY/RX/RY`).
  - Pro streetball translucent glass backboard with angled steel wall mount, shooter's box (cyan for `bank_shot_pro`), L-bracket mount, beveled orange-red rim, and Swish net flash (`swishFlash`).
  - Pre-allocated particle shapes (`'circle'`, `'shard'`, `'spark'`) with rotation (`angle`/`vAngle`); localized neon bounce ripples from `pad.hitX`/`ceilingHitX`; redesigned starburst bumpers, iris portals, chevron boost rings, frosted glass panes, hazard-striped blocker drones, octagonal bullseye switches, and low-G bubbles.
  - Read-only `computeAimPreview()` `hits` Sets driving pulsing white-gold target lock-on highlights, outlined tapered aim dots, circular thumb power gauge arc (`r = 25`), 2-tier `'hero'`/`'pill'` arcade callouts, and subtle `ON FIRE` court-edge framing.
- **V5.4 13-Court Scenic Overhaul & Ambient Pools:**
  - 13 flat-2D vector-poster biomes in `BIOMES` (`sunset`, `neon`, `pier`, `subway`, `zerog`, `snowy`, `volcanic`, `tokyo`, `redrock`, `sakura`, `emerald`, `abyssal`, `bobomb`) baked once per round/resize into `bgCanvas` with custom floor-apron textures and drawn dynamically via the Tetris-bag deck (`initBiomeDeck` / `drawBiomeFromBag`).
  - Lightweight zero-GC pre-allocated ambient animations in `state.scenery`: `petals`, `bubbles`, `sandMotes`, `smokePuffs`, `seagull`, `mantaRay`, `bobombs` (plus rotating Ferris wheel on `pier`, searchlights on `emerald`, puddle shimmer on `tokyo`, rain, snow, embers, subway train, and swaying festoon lights).
- **Scoreboard-First HUD, Build Inspector & Summary Polish:**
  - Court-scaled `clamp()` typography anchored to `var(--court-w)`, 2-line `.hud-left` (`#round-pill` + `#court-pips` + `#stakes-pill` (`+20%`) + comma-formatted `#total-score-lbl`; chunky centered tabular hero `.progress-wrap`; `#overtime-tag` below bar).
  - 1.8s `#court-toast` banner (fires only on `isNewCourt`, with crimson/gold `HIGH-STAKES · +20% GOALS` kicker when active).
  - Compact `#playstyles-row` chips + `ⓘ` cue; tapping `#playstyles-row` or `#perks-row` opens `#build-overlay` (`z-index: 40`, live or mid-draft, showing Playstyles with next-level preview, Perks/Boosts, and Ball Rack in shot order).
  - Z-index layering: `#court-toast (15) < #draft-overlay (20) < #hud (25) < #gameover-overlay (30) < #build-overlay (40)`; lightened `#draft-overlay` top gradient; 2-tap `#restart-btn` guard across `PLAYING` and `DRAFT`.
  - Floor-apron loaded-ball pill (`x = 14, y = FLOOR_Y + 10`, dims to `0.24` alpha on drag) above `rackY = FLOOR_Y + 52`.
  - Corner-badge draft icons (`.draft-icon-badge` / `.fork-icon-badge`), Playstyle upgrade delta (`Now (LV.X)`), comma-formatted scores (`fmtNum`), `NEW!` badges on both Best Run & Best Shot, `#summary-rack` colored dots, and 1-tap `SHARE RUN` recap.
- **UX & Copy Rules:** Plain-English, 2-second readability on every card; bold icon, 2–3 word title, and concise line (Risk & Reward cards split explicitly into green `+` and red `-`).

## Verification Workflow
- Serve locally via `npx serve .` or a lightweight Node static server.
- Run `node --check` on all 7 modules and confirm zero `ctx.shadowBlur` and strictly acyclic imports.
- Verify UI, HUD alignment, overlays, and physics across all 4 reference viewports before committing:
  - Narrow mobile (Galaxy S22): `360×780` (`deviceScaleFactor: 2`)
  - Small mobile: `375×667` (`deviceScaleFactor: 2`)
  - Tall mobile: `448×997` (`deviceScaleFactor: 2`)
  - Desktop landscape: `1280×800` (`deviceScaleFactor: 1`)

## Future Ideas / Post-V4.0 Backlog
- **Daily Seeded Run:** Shared daily seed for friend leaderboard comparisons.
- **Additional Playstyles & Biomes:** Expand synergy archetypes and cached seasonal court themes.
- **Run History / Best-Build Cards:** Optional local archive of top runs and peak shots.

## File Structure & Import Rules
Strictly acyclic 3-tier ES-module DAG (**Tier 0 → Tier 1 → Tier 2**). Horizontal imports within a tier and upward imports are forbidden:

```text
Root
├── index.html           Clean PWA markup, OG/iOS meta + <script type="module" src="src/main.js">
├── styles.css           Layout, Scoreboard HUD, court pips, Playstyle chips, reroll, forks & build/summary overlays
├── manifest.json        Standalone portrait PWA manifest
└── icon.svg             App icon (any + maskable)

Tier 0 — Leaf Modules (ZERO imports from other src/* files; audio.js reads/writes state.muted only)
  ├── src/constants.js   Pure static data (BIOMES, PLAYSTYLES, BASE_BALLS, BALL_UPGRADES, PERKS, TEMP_BOOSTS, GAUNTLET_ROUNDS, GAUNTLET_TARGETS, getCourtPosition, isOvertimeBossRound, getTargetForRound, OT_BOSS_COUNTERS, physics tunables)
  ├── src/state.js       Single mutable runtime state object + getPlaystyleLevel, hasPlaystyle, isOnFire, hasBossCounter
  └── src/audio.js       Web Audio API synth (including playReroll) + safe navigator.vibrate() haptics

Tier 1 — Domain Modules (May import ONLY Tier 0; NEVER import each other or main.js)
  ├── src/court.js       Imports: constants, state
  ├── src/physics.js     Imports: constants, state, audio
  └── src/ui.js          Imports: constants, state, audio (calls back via initUI handlers)

Tier 2 — Orchestrator (Imports Tier 0 + Tier 1; wires callbacks, input, organic draft RNG & game loop)
  └── src/main.js        Imports: constants, state, audio, court, physics, ui
```

All future tickets must preserve this DAG and keep `src/court.js`, `src/physics.js`, and `src/ui.js` decoupled.
