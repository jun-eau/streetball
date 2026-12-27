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
- **Unified Bounce & Obstacle Aim Preview:** Dotted trajectory preview steps at **`FIXED_DT` (`1/240s`)** (matching live physics parity) through `integrateBallForces()` and `resolvePreviewableCollisions()` using exact live physics math and `b.r` (`12.5` for Dart Ball, `17` standard)—simulating left wall (`wall_rider` & not `dead_walls`), bouncy ceiling (including Lv.3 `roof_shot` `tempSmasher` & Drop Ball ceiling plunge), portals, boost rings, low-G bubbles, `heavy_air`, power shot, `heavy_hitter`, floor bounces (Bounce Pads, Alley-Oop Lv1–3, Superball), bumpers, orbiting guards, blockers (`collideOBBCircle` + `getBlockerPosAt`), glass panes (`collideOBBCircle` + `getGlassPosAt`), right wall (Superball), rim posts (`soft_rim`), backboard (`bank_shot_pro` + `sweet_spot` auto-bank), Magnet homing, and deterministic future positions (`getHoopPosAt`, `getGlassPosAt`, `getBlockerPosAt`, `getOrbitPosAt`, `tOffset = (step + 1) * simDt`) without mutating live court state. Renders crisp `bounce` / `smash` / `phase` / `stop` contact markers. Default stops at Apex Diamond (or `52`-step downward bounce tail); `long_sight` extends (`pastApexLimit = 140`, `maxSteps = 480`, resetting on up to `4` upward bounces, stopping on hoop score); `short_aim` cuts at `0.65 × apexStep` with `apex: null` and `contacts: []`.
- **Solved Gameplay Edge Cases (Do Not Regress):**
  - **Airtight Relative Swept Scoring Gate + Per-Hoop Corridor Catch (`V6.8.1`):** Uses `prevRel = prevY - (prevRy + 6)` and `currRel = b.y - (ry + 6)` (`h.prevRy` tracked in `updateHoopGeometry()` / `getHoopPosAt()`), scoring on `currRel > prevRel && prevRel <= 0 && currRel >= 0` with `Math.abs(crossX - hx) <= h.rimW * 0.5 + extraHalfW`. Backed by a per-hoop `aboveRimHoopIdx` corridor catch (armed only inside `rimW*0.5 + extraHalfW + 4` above rim; disarmed on exit, below `ry + 28`, or upward travel below rim) requiring `aboveRimHoopIdx === h.idx && b.vy > 0 && b.y ∈ [ry + 2, ry + 24]` and both `b.x`/`prevX` within the rim corridor—blocking side-of-net/under-rim false scores and Twin Rim state leaks.
  - **Expanded Anti-Repeat Ball Spawns & Overhead Launch-Cone Guardrail:** `pickBallSpawn()` samples `[0.14·W, min(0.56·W, rimLeftX - 4·BALL_R)] × [max(CEILING_Y + 70, hoopY - 12), min(FLOOR_Y - 2.5·BALL_R, 0.72·H)]` across `28` attempts enforcing `>= 90px` distance from `(lastSpawnX, lastSpawnY)`. `isBallSpotSolvable()` rejects spots with an unbroken bumper inside the immediate overhead launch cone (`bp.y < sy && sy - bp.y < 120 && bp.x ∈ [sx - 28, sx + 105] && dist < 125`).
  - **OBB Rotated Obstacles, No-Weld Clearance, Hoop Anchoring & Act Ramp (`V6.8.2`):** `collideOBBCircle()` powers live play and preview for vertical (`0°`), `/` (`+PI/4`), `\` (`-PI/4`), and horizontal (`PI/2`) Glass Panes and Moving Blockers (`getBlockerPosAt()` sweeping along `(-sin a, cos a)` with `amp: 68–78` and full-footprint dashed rails `amp + h*0.5` with perpendicular end-caps). Glass/blockers spawn **before** bumpers so `isBumperPosClear()` keeps bumpers `>= 95px` apart, `>= 72px` from blocker rails, `>= 65px` from glass panes, and `>= 70px` from rim mouths. Horizontal hatches clamp `rightStopX <= boardX - 6 - h*0.5`; **only over-hoop** glass panes (horizontal lid & tight over-rim diagonal `variant === 0`) and hoop-relative hatches/sweepers (`hoopAnchor: true`) ride vertically with Moving Hoops, while raised front-rim (`hoop.y - 54`), out-in-front, and all vertical glass panes stay stationary (`hoopAnchor: false`). Rotation chances ramp across Acts: `0%` (`R1–R6`, speed `1.75–1.95`), `45%` (`R7–R15`, speed `2.0–2.35`), and `65%` (`R16+`, speed `2.35–2.7`).
  - **Twin Rims Post-Shot Switch (`V6.8`):** Mid-throw Twin Rim scores record `twinScoredThisShot` / `lastTwinHoopScoredIdx` without flipping `twinLocked` until all balls in the throw resolve (`!anyActiveFlying`), keeping Split shots valid on the active hoop while preserving `TWIN RIMS x3`.
  - **Mid-Air Portals, Boost Rings & Low-G Bubbles:** Never spawn in the `'low'` floor dead-zone. Portals spawn Blue Entry in `inX ∈ [0.28·W, 0.52·W]`, `inY ∈ [0.34·H, 0.56·H]` and Orange Exit in `outX ∈ [0.54·W, min(0.78·W, rimLeftX - 42)]`, `outY ∈ [0.20·H, 0.38·H]` (`dist >= 110`). Boost Rings & Low-G Bubbles claim only `['mid', 'high']` with `y <= 0.60·H`.
  - **Split Ball:** Track `activeBalls` as a group; do not reset the shot until all split balls resolve (`4.5s` anti-stall cap).
  - **Rings:** Trigger in *any* flight direction after `0.18s`; store player-spawned rings in `roundSpawnedRings` (`ring_master` Lv3 uses per-ball `hitRingRefs`). Ring Ball pushes its own newly spawned ring into `b.hitRingRefs` so it can never self-collect it on the same throw.
  - **Magnet Ball (`V7.0`):** High-arc cylinder homing at apex **or** Bouncy Ceiling bounce from anywhere on the court (preview + live). Lifts `ty = (hTarget.y - 6) - farT * 68` (`farT = clamp((|tx - b.x| - 22) / 58, 0, 1)`) with `gravLift = farT * (GRAVITY / strength) * 0.85` and `minVy = 240*(1-farT) - 340*farT` so mid/long-range shots arc cleanly over the left rim post and dive through the hoop center while extreme flat/low throws still miss. `Super Magnet` awards `+8` Base (`'SUPER MAGNET +8'`) on locked Swish instead of `x1.5`.
  - **Boomerang Ball (`V7.0`):** Unlimited 240Hz sight line (`isShort = false`, `maxSteps = 960`, traces full curve until scored/stopped/OOB). Chunky painted-wood curved silhouette (`radius: 19.5`, rack dot `#B45309`, ribbon `#F59E0B` / `#FDE047` Super) with `#92400E` outline, `#D97706` wood fill, `#F59E0B` bevel, and `#FEF3C7`/`#DC2626` wingtip bands; enlarged `Horseshoe` (`SUPER`) scales proportionally to `r = 19.5`. Wind-immune post-apex/ceiling curve using a locked constant acceleration vector (`activateBoomerangCurve()`, `0.68x` glide gravity, right-edge hook margin `WORLD_W + b.r * 4.5`); `Horseshoe` stops instantly on either uncapped rim post (`vx=vy=omega=0`, `state='DONE'`), counts as a Swish/Ringer even under `swish_only`, and awards `'RINGER +6'` & `'HORSESHOE x2'`.
  - **Drop Ball:** Plunges straight down (`vx = 0`, `vy = 780 / 980`) at apex **or** immediately upon hitting a Bouncy Ceiling (`CEILING_Y`), synced in live + preview.
  - **3-Arc Solvability Check:** Verify at least 1 clean arc exists on every spawn before locking ball/obstacle placement.

## Shipped V7.0 Architecture
- **Clean Round 1 Baseline (No Starting Decks):** Every run starts from scratch with 5 Standard Balls, **no** Left Wall bounce, and **no** Rainmaker gold line until unlocked via Playstyles.
- **5-Act, 15-Round Gauntlet & 3-Round Courts:**
  - `GAUNTLET_ROUNDS = 15`, `GAUNTLET_TARGETS = [8, 11, 15, 18, 24, 31, 42, 55, 70, 90, 115, 148, 190, 250, 330]`.
  - New Court Fork every 3 rounds (`R3, R6, R9, R12, R18, R21...`), tracked by `getCourtPosition(r)` (`1`, `2`, `3`).
  - Intra-court 3-round escalation: `pos 1` (`● ○ ○`) court signature hazard → `pos 2` (`● ● ○`) adds 1 compatible secondary toy → `pos 3` (`● ● ★`) `'COURT FINALE · MOVING HOOP'` (R12 also adds secondary toy; R15 Final Boss of `twins` / `orbit` / `shrink_portals`).
  - Victory triggers at `R15` (`!run.overtime`). All-copies `SUPER` ball evolutions unlock at **`R6+`** (`generateBallOrSuperOffer()`); Risk `CLEANSE` unlocks at `R8+`.
  - **Clean Overtime Entry (R16+):** `onOvertime()` resets `courtTargetMult = 1`, `courtIsHighStakes = false`, `draftRerolled = false` (and clears `carryoverPts` if `overkill_bank` is not equipped), rolls a fresh biome + `rollStandardToys()`, and enters R16 with zero hidden rewards or bonuses.
  - **Standard vs. High-Stakes Court Forks:** 2-card forks pit a **Standard** court (`1.0×` goals, 3 rounds, light obstacle) against a **High-Stakes** court (`1.20×` goals committed across all 3 rounds, compatible dual hazards, guaranteed Playstyle / Risk & Reward / R8+ Cleanse or R6+ Super reward). Cooldowns apply to `courtBaseToys` only on court exit (`roundNum % 3 === 0`).
- **Balatro-Style Accelerating Per-Court Overtime Curve & Boss Counter-Rules (`V7.0`):**
  - R16+ scales per round via `1.24 + 0.08 * court + 0.015 * court * court` where `court = Math.floor((k - 16) / 3)`, with `1.25×` OT Boss spikes every 3rd round (`R15=330, R18=786, R21=1871, R24=5824, R27=24531, R30=143063, R33=1170447`).
  - Each OT Boss rolls a non-repeating counter-rule from `OT_BOSS_COUNTERS` (`dead_walls`, `swish_only`, `heavy_air`, `no_backboard` — backboard removed for pure rim shots).
- **V7.0 Unified 11-Ball Roster, Distinct Sprites & All-Copies SUPER Evolutions (Zero Ball-Upgrade Stacking):**
  - `persistentRack` and `roundQueue` store plain ball ID strings; `state.run.superBalls` tracks R6+ all-copies evolutions (`isSuperBall(id)`).
  - **11 Distinct Cel-Shaded Balls & Rack Colors (`BASE_BALLS`, `SPECIAL_BALL_IDS`, zero `ctx.shadowBlur`):** `standard` (`#F26A1B` basketball), `heavy` (`#64748B` cannonball / `Titan Iron` molten cracks), `super` (`#D946EF` marbled rubber / `Turbo` iridescent shimmer), `ghost` (`#A78BFA` wavy-tailed ghost / `Phantom` spectral flame + crown), `ring` (`#E879F9` Saturn ring / `Gold Ring Ball` double golden halo), `dart` (`#06B6D4` feathered dart / `Laser Dart` plasma needle, `radius: 12.5`, `+6` Swish), `split` (`#38BDF8` 2/3 clustered mini-orbs in bubble), `magnet` (`#EF4444` red/blue dipole orb, high-arc cylinder homing / `Super Magnet` crackling lightning + `+8` base Swish), `drop` (`#1D4ED8` anchor plumb-bob / `Meteor Drop` fiery reentry cone), `straight` (`#F8FAFC` ivory cue ball / `Railgun` dark-chrome lime core, `radius: 15.5`, `+3` base, `x1.5/x2`), `boomerang` (`#B45309` chunky painted-wood curved boomerang, `radius: 19.5`, unlimited 240Hz sight line / `Horseshoe` metallic-gold U-shape instant-stop rim ringer `+6` & `x2`).
  - **1-Tap Ball Swap UI:** New Balls replace 1 Standard when `stdCount > 0` (`NEW BALL · REPLACES 1 STANDARD (N LEFT)`), or open `REPLACE WHICH BALL?` (`showSwapBallPanel`) when `stdCount === 0`.
- **V7.0 Rebalanced Playstyles, Perks, Modular Risk Pacts, Exploit Guards & Boosts:**
  - **Exploit Guards:** Ball refunds are capped at **1 per throw** (`shotRefunded`) and **5 per round** (`roundRefunds`, `'REFUND CAP'` tag thereafter); bounce counting uses a **`0.06s` cooldown** (`bounceCd` via `registerBounce(b, isBumperOrBarrier)`) to prevent 240Hz rattle inflation; `setupRound()` clamps `carryoverPts` using Overkill Bank perk's real `30% / 50%` cap ratio; Route Forks pass `standardReward.offerKey` to `generateHighStakesReward(excludeKeys)` to guarantee zero duplicate offers.
  - **Every-Draft Reroll (`draftRerolled`):** 1 reroll charge on every draft (`🎲 REROLL` → disabled `REROLLED`, Swap-Cancel safe, locked to `🎲 NO MULLIGANS` while `no_mulligans` is uncleansed).
  - **9 Playstyles (`PLAYSTYLES`, max `3` slots or `4` with `fourth_slot`, Lv.1–Lv.3, OT Lv.2 entry with `Includes LV.1` context):** `rainmaker`, `wall_rider` (pure bounce `0.75 / 0.88 / 1.02` + `x1.5 / x2 / x3`), `alley_oop` (`2 / 3 / 4` stacking floor bounces, `+1x / +1.5x / +2x` per bounce, `4.0s` window, `5.5s` flight cap), `pure_sniper` (`+0.75x`, caps `3.5 / 5 / 7`), `pinball_wizard` (`+5 / +8 / +12` per bumper/orbit/blocker hit via `bumperBounces`, `+2` other ricochets, `+0.5x / +0.75x / +1x` per total bounce), `bank_shot_pro` (`+4 / +8 / +12` base + `x1.5 / x2 / x2.5`), `roof_shot` (`x1.75 / x2.25 / x3`, Lv.2 rightward-only `1.15x` speed boost), `ring_master` (guarantees a wider `2.15x` starting ring on every court + `3 / 4` spawned rings + `+3 / +5 / +8` base pts per ring + stack caps `x16 / x32 / x64`, min `x2.5 / x3 / x4`), `gravity_slam` (requires `b.y < activeHoop.y - 24`, `+6 / +12 / +18` base + `x1.5 / x2 / x2.25`, `+3px / +6px` rim forgiveness, Lv.2 rim-ins count as Swishes, Lv.3 strong pull to active rim center).
  - **11 Core Perks:** `long_sight`, `soft_rim` (pure physical post softening `0.40 / 0.28`, damping `0.84 / 0.74`, `+2px`/stack rim half-width), `extra_ball`, `clutch_closer`, `quick_fire`, `heavy_hitter` (`+6` smash/shatter, Iron `+10%` speed & `+2` dunk pts), `hot_hand` (`+0.2x` mult per consecutive make starting at streak 2, max `x3.0`), `big_backboard` (`+36px` top / `+6px` bottom per stack, max 2, clamped to `y >= 4` with fixed sheen offsets so high/moving hoops never squish), `sweet_spot` (front backboard auto-banks ballistically into `(hoop.x, hoop.y - 4)`—including dead-straight laser banks for `Straight-Shot`), `overkill_bank` (2-tier gold perk: Stack 1 `30%` cap, Stack 2 `+15%` per unused ball / `50%` cap), `full_arsenal` (gold, `+3` Base Score per unique Special Ball in `persistentRack` + `+3` more per unlocked Super Ball in `superBalls`).
  - **Modular 7×7 Risk & Reward Pacts (`RISK_REWARDS` + `RISK_DOWNSIDES`, tracked in `riskRewards` / `riskDownsides`, R8+ Cleansable downsides):**
    - Rewards: `base_plus8` (`+8` base score before mults), `all_x25` (`x2.5` all shots), `swish_x2` (`x2` Swishes), `swish_refund`, `extra_balls2`, `goal_discount30` (`0.70x` goals), `fourth_slot` (4th Playstyle slot).
    - Downsides: `cap_lv2` (`getPlaystyleLevel()` capped at `2`, restoring `3` on Cleanse), `short_aim`, `tiny_rim`, `swish_only`, `heavy_quota` (`1.20x` goals), `no_mulligans`, `tunnel_vision` (2-card drafts). Blocks only direct contradictions (`goal_discount30` + `heavy_quota`, `short_aim` + `long_sight`).
  - **5 Temp Boosts (hard-capped at 4 rounds):** `power_shot` (`1.35x` power + `+3` base pts, 3R), `loaded_rack` (`+2` balls, 2R), `mega_rim` (`+40%` rim, 3R), `bouncy_roof` (2R), `double_fever` (`x2`, 2R).
  - **Context Pruning:** `roof_shot` prunes `bouncy_roof` & `'roof'`; `alley_oop` prunes `'pad'`.
- **Organic Booster-Pack Draft RNG:**
  - Weighted category pool (`ball: 0.30, playstyle: 0.26, perk: 0.18, boost: 0.14, risk: 0.12`) with 4 guardrails: (1) zero duplicate `offerKey`s & zero incompatible perks (`long_sight` + `short_aim`) in one hand, (2) max 2 cards per category, (3) R1 guaranteed Playstyle + 2-draft Playstyle pity timer (`draftsSincePlaystyle`), (4) deep-OT fallback + Fisher-Yates shuffle.
  - Clean Playstyle New/Upgrade split: `65%` New / `35%` Upgrade when `< maxSlots`, `75%` Upgrade / `25%` New when full.
- **V5.3 Flat-2D Core Art & Effects Overhaul (Zero `ctx.shadowBlur`):**
  - Curved-seam cel-shaded balls for all 9 unified ball types + crisp golden `SUPER` halo rings.
  - Zero-GC tapered comet ribbon trails via pre-allocated `Float32Array` scratch buffers (`ribX/Y/LX/LY/RX/RY`).
  - Pro streetball translucent glass backboard with angled steel wall mount, shooter's box (cyan for `bank_shot_pro`), L-bracket mount, beveled orange-red rim, and Swish net flash (`swishFlash`).
  - Pre-allocated particle shapes (`'circle'`, `'shard'`, `'spark'`) with rotation (`angle`/`vAngle`); localized neon bounce ripples from `pad.hitX`/`ceilingHitX`; redesigned starburst bumpers, iris portals, chevron boost rings, frosted glass panes, hazard-striped blocker drones, octagonal bullseye switches, and low-G bubbles.
  - Read-only `computeAimPreview()` `hits` Sets driving pulsing white-gold target lock-on highlights, outlined tapered aim dots, circular thumb power gauge arc (`r = 25`), 2-tier `'hero'`/`'pill'` arcade callouts, and subtle `ON FIRE` court-edge framing.
- **13-Court Scenic Overhaul & Ambient Pools:**
  - 13 flat-2D vector-poster biomes in `BIOMES` (`sunset`, `neon`, `pier`, `subway`, `zerog`, `snowy`, `volcanic`, `tokyo`, `redrock`, `sakura`, `emerald`, `abyssal`, `bobomb`) baked once per round/resize into `bgCanvas` with custom floor-apron textures and drawn dynamically via the Tetris-bag deck (`initBiomeDeck` / `drawBiomeFromBag`).
  - Lightweight zero-GC pre-allocated ambient animations in `state.scenery`: `petals`, `bubbles`, `sandMotes`, `smokePuffs`, `seagull`, `mantaRay`, `bobombs` (plus rotating Ferris wheel on `pier`, searchlights on `emerald`, puddle shimmer on `tokyo`, rain, snow, embers, subway train, and swaying festoon lights).
- **Scoreboard-First HUD, Build Inspector & Summary Polish:**
  - Court-scaled `clamp()` typography anchored to `var(--court-w)`, 2-line `.hud-left` (`#round-pill` + `#court-pips` + smart `#stakes-pill` (`+X%` crimson / `-X%` emerald discount via `getTargetModifierMult(true)`) + comma-formatted `#total-score-lbl` (`TOTAL`); chunky centered tabular hero `.progress-wrap`; `#overtime-tag` below bar).
  - 1.8s `#court-toast` banner (fires only on `isNewCourt`, with crimson/gold `HIGH-STAKES · +20% GOALS` kicker when active).
  - Compact `#playstyles-row` chips + `ⓘ` cue; tapping `#playstyles-row` or `#perks-row` opens `#build-overlay` (`z-index: 40`, live or mid-draft, showing Playstyles with next-level preview, Perks/Boosts, and Ball Rack in shot order).
  - Z-index layering: `#court-toast (15) < #draft-overlay (20) < #hud (25) < #gameover-overlay (30) < #build-overlay (40)`; lightened `#draft-overlay` top gradient; 2-tap `#restart-btn` guard across `PLAYING` and `DRAFT`.
  - Floor-apron loaded-ball pill (`x = 14, y = FLOOR_Y + 10`, dims to `0.24` alpha on drag) above `rackY = FLOOR_Y + 52`.
  - Corner-badge draft icons (`.draft-icon-badge` / `.fork-icon-badge`), top-first primary descriptions above muted context footers (`Now (LV.X)` / `Includes LV.1` / `Base`), comma-formatted scores (`fmtNum`), streamlined End Screen (`FINAL BUZZER` / `OT ELIMINATED` / `GAUNTLET CONQUERED!`, gold `★ NEW BEST RUN!` subline, 2-box `Reached` + `Best Shot` grid with `NEW!` badge, compact `🎯 ACC` + `🔥 BEST STREAK` fun-stats strip), `#summary-rack` colored dots, and 1-tap `SHARE RUN` recap.
  - **Run Telemetry Logger & Secret Export (`src/logger.js`, `V7.0`):** Discrete-event logging of runs (current + last 5 completed in `localStorage` under `'streetball_run_logs_v1'`, zero per-frame overhead). Secret export via typing `logs` on desktop or 5 rapid taps on `#round-pill` / `YOUR BUILD` title triggers `.json` download + `.log-export-toast` with 1-tap `COPY JSON`.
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
  ├── src/constants.js   Pure static data (BIOMES, PLAYSTYLES, BASE_BALLS, SPECIAL_BALL_IDS, PERKS, TEMP_BOOSTS, GAUNTLET_ROUNDS, GAUNTLET_TARGETS, getCourtPosition, isOvertimeBossRound, getTargetForRound, OT_BOSS_COUNTERS, physics tunables)
  ├── src/state.js       Single mutable runtime state object + getPlaystyleLevel, hasPlaystyle, isOnFire, hasBossCounter, isSuperBall, hasRiskReward, hasRiskDownside, getMaxPlaystyleSlots, getTargetModifierMult
  ├── src/audio.js       Web Audio API synth (including playReroll) + safe navigator.vibrate() haptics
  └── src/logger.js      Discrete-event Run Telemetry Logger & JSON export (ZERO project imports)

Tier 1 — Domain Modules (May import ONLY Tier 0; NEVER import each other or main.js)
  ├── src/court.js       Imports: constants, state
  ├── src/physics.js     Imports: constants, state, audio, logger
  └── src/ui.js          Imports: constants, state, audio, logger (calls back via initUI handlers)

Tier 2 — Orchestrator (Imports Tier 0 + Tier 1; wires callbacks, input, organic draft RNG & game loop)
  └── src/main.js        Imports: constants, state, audio, logger, court, physics, ui
```

All future tickets must preserve this DAG and keep `src/court.js`, `src/physics.js`, and `src/ui.js` decoupled.
