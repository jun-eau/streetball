/* =========================================================================
 * TIER 1 DOMAIN MODULE — Court generation, cached biomes & Canvas rendering
 * Imports ONLY: constants.js, state.js (ZERO horizontal imports)
 * ========================================================================= */
import {
  BASE_BALLS,
  BIOMES,
  OT_BOSS_COUNTERS,
  TOY_META,
  WORLD_W,
  WORLD_H,
  BALL_R,
  FLOOR_Y,
  CEILING_Y,
  RAINMAKER_Y,
  GRAVITY,
  MAX_PULL_PX,
  PARTICLE_POOL_SIZE,
  TRAIL_LEN,
  getTargetForRound
} from './constants.js';
import { state, getPlaystyleLevel, hasPlaystyle, isOnFire, hasBossCounter, isSuperBall, hasRiskDownside, getTargetModifierMult } from './state.js';

// Pre-allocated scratch buffers for zero-GC tapered comet ribbon trails
const MAX_RIBBON_PTS = TRAIL_LEN + 1;
const ribX = new Float32Array(MAX_RIBBON_PTS);
const ribY = new Float32Array(MAX_RIBBON_PTS);
const ribLX = new Float32Array(MAX_RIBBON_PTS);
const ribLY = new Float32Array(MAX_RIBBON_PTS);
const ribRX = new Float32Array(MAX_RIBBON_PTS);
const ribRY = new Float32Array(MAX_RIBBON_PTS);

function perkCount(id) { return state.run.perks[id] || 0; }
function hasPerk(id) { return perkCount(id) > 0; }
function hasBoost(id) { return state.run.activeBoosts.some(b => b.id === id && b.roundsLeft > 0); }
function hasTwist(t) { return state.run.otTwists.includes(t); }

function roundedRectPath(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function createTrailBuffer() {
  const buf = new Array(TRAIL_LEN);
  for (let i = 0; i < TRAIL_LEN; i++) buf[i] = { x: 0, y: 0 };
  return buf;
}

/* =========================================================================
 * VERLET SPRING NET (5x5 Mesh)
 * ========================================================================= */
class VerletNet {
  constructor(cols = 5, rows = 5) {
    this.cols = cols;
    this.rows = rows;
    this.nodes = [];
    this.sticks = [];
  }

  build(leftX, rightX, rimY, height) {
    this.nodes = [];
    this.sticks = [];
    const w = rightX - leftX;
    for (let r = 0; r < this.rows; r++) {
      const t = r / (this.rows - 1);
      const inset = t * (w * 0.18);
      const rowLeft = leftX + inset;
      const rowW = w - inset * 2;
      const y = rimY + t * height;
      for (let c = 0; c < this.cols; c++) {
        const x = rowLeft + (c / (this.cols - 1)) * rowW;
        this.nodes.push({ x, y, oldX: x, oldY: y, pinned: r === 0 });
      }
    }
    const idx = (r, c) => r * this.cols + c;
    const add = (a, b) => {
      const na = this.nodes[a], nb = this.nodes[b];
      this.sticks.push({ a, b, dist: Math.hypot(nb.x - na.x, nb.y - na.y) });
    };
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        if (c < this.cols - 1) add(idx(r, c), idx(r, c + 1));
        if (r < this.rows - 1) add(idx(r, c), idx(r + 1, c));
        if (r < this.rows - 1 && c < this.cols - 1) {
          add(idx(r, c), idx(r + 1, c + 1));
          add(idx(r, c + 1), idx(r + 1, c));
        }
      }
    }
  }

  syncTop(leftX, rightX, rimY) {
    if (this.nodes.length < this.cols) return;
    const w = rightX - leftX;
    for (let c = 0; c < this.cols; c++) {
      const n = this.nodes[c];
      const tx = leftX + (c / (this.cols - 1)) * w;
      n.x = tx; n.y = rimY; n.oldX = tx; n.oldY = rimY;
    }
  }

  update(dt, gravity, windX, balls) {
    if (!this.nodes.length) return;
    const damp = 0.962;
    const gStep = gravity * 0.45 * dt * dt;
    const wStep = windX * 0.65 * dt * dt;

    for (let i = 0; i < this.nodes.length; i++) {
      const n = this.nodes[i];
      if (n.pinned) continue;
      const vx = (n.x - n.oldX) * damp;
      const vy = (n.y - n.oldY) * damp;
      n.oldX = n.x; n.oldY = n.y;
      n.x += vx + wStep;
      n.y += vy + gStep;
    }

    for (let bIdx = 0; bIdx < balls.length; bIdx++) {
      const b = balls[bIdx];
      if (b.state !== 'FLYING' && b.state !== 'SCORED') continue;
      const ir = b.r * 1.05;
      const ir2 = ir * ir;
      for (let i = 0; i < this.nodes.length; i++) {
        const n = this.nodes[i];
        if (n.pinned) continue;
        const dx = n.x - b.x;
        const dy = n.y - b.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < ir2 && d2 > 0.0001) {
          const d = Math.sqrt(d2);
          const push = ir - d;
          n.x += (dx / d) * push * 0.7 + b.vx * dt * 0.16;
          n.y += (dy / d) * push * 0.7 + b.vy * dt * 0.16;
          b.vx *= 0.996; b.vy *= 0.997;
        }
      }
    }

    for (let iter = 0; iter < 4; iter++) {
      for (let i = 0; i < this.sticks.length; i++) {
        const s = this.sticks[i];
        const a = this.nodes[s.a], b = this.nodes[s.b];
        const dx = b.x - a.x, dy = b.y - a.y;
        const d = Math.hypot(dx, dy) || 0.0001;
        const diff = (s.dist - d) / d;
        if (a.pinned && !b.pinned) { b.x += dx * diff; b.y += dy * diff; }
        else if (!a.pinned && b.pinned) { a.x -= dx * diff; a.y -= dy * diff; }
        else if (!a.pinned && !b.pinned) {
          const ox = dx * diff * 0.5, oy = dy * diff * 0.5;
          a.x -= ox; a.y -= oy; b.x += ox; b.y += oy;
        }
      }
    }
  }

  draw(ctx, color) {
    if (!this.sticks.length) return;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineWidth = 1.9;
    ctx.strokeStyle = color;
    ctx.beginPath();
    for (let i = 0; i < this.sticks.length; i++) {
      const s = this.sticks[i];
      ctx.moveTo(this.nodes[s.a].x, this.nodes[s.a].y);
      ctx.lineTo(this.nodes[s.b].x, this.nodes[s.b].y);
    }
    ctx.stroke();
    ctx.restore();
  }
}

/* =========================================================================
 * BIOME DECK, SCENERY & OFFSCREEN BACKGROUND CACHE
 * ========================================================================= */
// Shared geometry anchors for baked supports & live ambient elements
const PIER_WHEEL_X = WORLD_W * 0.72;
const PIER_WHEEL_Y = FLOOR_Y - 122;
const PIER_WHEEL_R = 58;
const SNOWY_CHIMNEY_X = WORLD_W * 0.12 + 58;
const SNOWY_CHIMNEY_Y = FLOOR_Y - 58 - 30;
const BOBOMB_POLE_X = 172;
const BOBOMB_POLE_TOP_Y = FLOOR_Y - 224;

export function initBiomeDeck() {
  state.run.biomeIdx = 0;
  const bag = [];
  for (let i = 1; i < BIOMES.length; i++) bag.push(i);
  bag.sort(() => Math.random() - 0.5);
  state.run.biomeBag = bag;
}

export function drawBiomeFromBag(excludeIdx = -1) {
  const run = state.run;
  if (run.biomeBag.length === 0) {
    const bag = [];
    for (let i = 0; i < BIOMES.length; i++) bag.push(i);
    bag.sort(() => Math.random() - 0.5);
    if (bag[0] === run.biomeIdx && bag.length > 1) {
      const swap = bag[0];
      bag[0] = bag[bag.length - 1];
      bag[bag.length - 1] = swap;
    }
    run.biomeBag = bag;
  }
  let pickIdx = run.biomeBag.findIndex(b => b !== excludeIdx && b !== run.biomeIdx);
  if (pickIdx === -1) pickIdx = 0;
  return run.biomeBag.splice(pickIdx, 1)[0];
}

export function initScenery() {
  const {
    stars, buildings, rainDrops, snowFlakes, embers, windRibbons, crowd,
    petals, bubbles, sandMotes, smokePuffs, bobombs, seagull, mantaRay
  } = state.scenery;

  stars.length = 0;
  for (let i = 0; i < 60; i++) {
    stars.push({ x: Math.random() * WORLD_W, y: Math.random() * (WORLD_H * 0.58), r: Math.random() * 1.4 + 0.4, a: Math.random() * 0.65 + 0.25, p: Math.random() * 6.28 });
  }

  buildings.length = 0;
  let bx = -10;
  while (bx < WORLD_W + 20) {
    const bw = 28 + Math.random() * 44;
    const bh = 68 + Math.random() * (WORLD_H * 0.19);
    const wins = [];
    const cols = Math.floor(bw / 10), rows = Math.floor(bh / 14);
    for (let r = 1; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (Math.random() < 0.28) wins.push({ rx: 5 + c * 9, ry: 8 + r * 13, warm: Math.random() < 0.7 });
      }
    }
    buildings.push({ x: bx, w: bw, h: bh, wins });
    bx += bw - 3;
  }

  rainDrops.length = 0;
  for (let i = 0; i < 44; i++) {
    rainDrops.push({ x: Math.random() * WORLD_W, y: Math.random() * FLOOR_Y, len: 14 + Math.random() * 16, spd: 560 + Math.random() * 240 });
  }

  snowFlakes.length = 0;
  for (let i = 0; i < 46; i++) {
    snowFlakes.push({ x: Math.random() * WORLD_W, y: Math.random() * FLOOR_Y, r: 1.4 + Math.random() * 2.2, spd: 34 + Math.random() * 38, phase: Math.random() * 6.28 });
  }

  embers.length = 0;
  for (let i = 0; i < 34; i++) {
    embers.push({ x: Math.random() * WORLD_W, y: FLOOR_Y - Math.random() * (FLOOR_Y * 0.6), r: 1.5 + Math.random() * 2, spd: 42 + Math.random() * 55, phase: Math.random() * 6.28 });
  }

  windRibbons.length = 0;
  for (let i = 0; i < 8; i++) {
    windRibbons.push({ x: Math.random() * WORLD_W, y: 120 + Math.random() * (FLOOR_Y - 220), len: 52 + Math.random() * 58, phase: Math.random() * 6.28 });
  }

  crowd.length = 0;
  const count = Math.max(10, Math.floor(WORLD_W / 32));
  for (let i = 0; i < count; i++) {
    crowd.push({ x: (i + 0.5) * (WORLD_W / count) + (Math.random() * 8 - 4), r: 7 + Math.random() * 3, phase: Math.random() * 6.28 });
  }

  // V5.4 pre-allocated ambient scenery pools
  const petalTints = ['#FBCFE8', '#F9A8D4', '#F472B6', '#FCE7F3'];
  petals.length = 0;
  for (let i = 0; i < 24; i++) {
    petals.push({
      x: Math.random() * WORLD_W,
      y: CEILING_Y + Math.random() * (FLOOR_Y - CEILING_Y),
      vx: -26 - Math.random() * 24,
      vy: 26 + Math.random() * 32,
      r: 3 + Math.random() * 2.5,
      angle: Math.random() * Math.PI * 2,
      vAngle: (Math.random() - 0.5) * 4.2,
      tint: petalTints[i % petalTints.length]
    });
  }

  bubbles.length = 0;
  for (let i = 0; i < 22; i++) {
    bubbles.push({
      x: 18 + Math.random() * (WORLD_W - 36),
      y: CEILING_Y + Math.random() * (FLOOR_Y - CEILING_Y),
      r: 2.2 + Math.random() * 4.8,
      vy: 22 + Math.random() * 34,
      wobble: Math.random() * Math.PI * 2
    });
  }

  sandMotes.length = 0;
  for (let i = 0; i < 24; i++) {
    sandMotes.push({
      x: Math.random() * WORLD_W,
      y: FLOOR_Y - 220 + Math.random() * 210,
      vx: 18 + Math.random() * 26,
      vy: -6 + Math.random() * 12,
      r: 1.4 + Math.random() * 2.0,
      alpha: 0.25 + Math.random() * 0.4
    });
  }

  smokePuffs.length = 0;
  for (let i = 0; i < 8; i++) {
    const t = i / 8;
    smokePuffs.push({
      x: SNOWY_CHIMNEY_X + t * 22,
      y: SNOWY_CHIMNEY_Y - t * 92,
      r: 6 + t * 14,
      alpha: (1 - t) * 0.34,
      speed: 14 + Math.random() * 6
    });
  }

  seagull.x = -60; seagull.y = 190; seagull.vx = 38; seagull.wingPhase = 0; seagull.timer = 2;
  mantaRay.x = -120; mantaRay.y = 310; mantaRay.vx = 22; mantaRay.flapPhase = 0; mantaRay.timer = 1.5;

  bobombs.length = 0;
  bobombs.push(
    { x: 96,  minX: 60,  maxX: 146, dir: 1,  speed: 16, phase: 0 },
    { x: 238, minX: 204, maxX: 288, dir: -1, speed: 19, phase: 1.9 },
    { x: 322, minX: 298, maxX: 356, dir: 1,  speed: 14, phase: 3.4 }
  );
}

// Pre-renders static 3-layer flat-2D biome art & floor-apron textures ONCE per round/resize
export function bakeBackground(biomeIdx = state.run.biomeIdx) {
  const { bgCanvas, bgCtx } = state.render;
  if (!bgCanvas || !bgCtx) return;

  const { scale, dpr } = state.view;
  const bgScale = Math.max(1, Math.min((scale || 1) * (dpr || 1), 2.5));
  const { buildings } = state.scenery;
  const b = BIOMES[biomeIdx] || BIOMES[0];

  bgCanvas.width = Math.round(WORLD_W * bgScale);
  bgCanvas.height = Math.round(WORLD_H * bgScale);
  bgCtx.setTransform(bgScale, 0, 0, bgScale, 0, 0);

  const sky = bgCtx.createLinearGradient(0, 0, 0, FLOOR_Y);
  sky.addColorStop(0, b.sky[0]);
  sky.addColorStop(0.45, b.sky[1]);
  sky.addColorStop(0.78, b.sky[2]);
  sky.addColorStop(1, b.sky[3]);
  bgCtx.fillStyle = sky;
  bgCtx.fillRect(0, 0, WORLD_W, FLOOR_Y);

  if (biomeIdx === 0) {
    // 1. Sunset Streetball (Brooklyn Dusk)
    const sunX = WORLD_W * 0.30, sunY = FLOOR_Y - 122, sunR = 72;
    const sunGlow = bgCtx.createRadialGradient(sunX, sunY, 16, sunX, sunY, sunR * 2.5);
    sunGlow.addColorStop(0, 'rgba(255, 190, 110, 0.38)');
    sunGlow.addColorStop(1, 'rgba(255, 120, 70, 0)');
    bgCtx.fillStyle = sunGlow;
    bgCtx.beginPath(); bgCtx.arc(sunX, sunY, sunR * 2.5, 0, Math.PI * 2); bgCtx.fill();
    bgCtx.fillStyle = '#FDBA74';
    bgCtx.beginPath(); bgCtx.arc(sunX, sunY, sunR, 0, Math.PI * 2); bgCtx.fill();
    bgCtx.fillStyle = '#FB923C';
    bgCtx.beginPath(); bgCtx.arc(sunX, sunY, sunR, 0.15, Math.PI - 0.15); bgCtx.fill();

    // Far violet-haze towers
    bgCtx.fillStyle = '#2A1D3D';
    [
      [0, 178, 52], [44, 210, 40], [80, 160, 56], [134, 198, 48],
      [182, 232, 42], [220, 175, 58], [276, 206, 46], [318, 168, 60], [376, 195, 74]
    ].forEach(([x, h, w]) => bgCtx.fillRect(x, FLOOR_Y - h, w, h));

    // Distant elevated bridge span silhouette
    bgCtx.strokeStyle = '#1B1630'; bgCtx.lineWidth = 4;
    bgCtx.beginPath(); bgCtx.moveTo(0, FLOOR_Y - 134); bgCtx.lineTo(WORLD_W, FLOOR_Y - 134); bgCtx.stroke();
    bgCtx.lineWidth = 2;
    for (let x = 22; x < WORLD_W; x += 110) {
      bgCtx.fillStyle = '#1B1630';
      bgCtx.fillRect(x - 4, FLOOR_Y - 166, 8, 60);
      bgCtx.beginPath(); bgCtx.moveTo(x, FLOOR_Y - 164); bgCtx.quadraticCurveTo(x + 55, FLOOR_Y - 118, x + 110, FLOOR_Y - 164); bgCtx.stroke();
    }

    // Mid navy brownstones with warm lit windows
    bgCtx.fillStyle = '#111426';
    for (let i = 0; i < buildings.length; i++) {
      const bl = buildings[i], by = FLOOR_Y - bl.h;
      bgCtx.fillRect(bl.x, by, bl.w, bl.h);
      for (let j = 0; j < bl.wins.length; j++) {
        const w = bl.wins[j];
        bgCtx.fillStyle = w.warm ? 'rgba(255,196,112,0.40)' : 'rgba(160,200,255,0.22)';
        bgCtx.fillRect(bl.x + w.rx, by + w.ry, 4, 6);
      }
      bgCtx.fillStyle = '#111426';
    }

    // Rooftop water tower silhouette
    const wtX = WORLD_W * 0.80, wtY = FLOOR_Y - 122;
    bgCtx.fillStyle = '#0D1020';
    bgCtx.fillRect(wtX - 14, wtY - 26, 28, 26);
    bgCtx.beginPath(); bgCtx.moveTo(wtX - 17, wtY - 26); bgCtx.lineTo(wtX, wtY - 40); bgCtx.lineTo(wtX + 17, wtY - 26); bgCtx.closePath(); bgCtx.fill();
    bgCtx.strokeStyle = '#0D1020'; bgCtx.lineWidth = 2;
    bgCtx.beginPath(); bgCtx.moveTo(wtX - 10, wtY); bgCtx.lineTo(wtX - 14, wtY + 26); bgCtx.moveTo(wtX + 10, wtY); bgCtx.lineTo(wtX + 14, wtY + 26); bgCtx.stroke();

    // Soft streetlamps
    [WORLD_W * 0.14, WORLD_W * 0.56].forEach((lx) => {
      bgCtx.strokeStyle = '#1E2438'; bgCtx.lineWidth = 4;
      bgCtx.beginPath(); bgCtx.moveTo(lx, FLOOR_Y); bgCtx.lineTo(lx, FLOOR_Y - 118); bgCtx.lineTo(lx + 16, FLOOR_Y - 124); bgCtx.stroke();
      const halo = bgCtx.createRadialGradient(lx + 16, FLOOR_Y - 120, 2, lx + 16, FLOOR_Y - 120, 40);
      halo.addColorStop(0, 'rgba(255,225,150,0.52)'); halo.addColorStop(1, 'rgba(255,180,80,0)');
      bgCtx.fillStyle = halo; bgCtx.beginPath(); bgCtx.arc(lx + 16, FLOOR_Y - 120, 40, 0, Math.PI * 2); bgCtx.fill();
    });

    // Warm-railed chain-link fence
    const fh = Math.min(66, WORLD_H * 0.08), fTop = FLOOR_Y - fh;
    bgCtx.strokeStyle = 'rgba(255,255,255,0.10)'; bgCtx.lineWidth = 1;
    bgCtx.beginPath();
    for (let x = -fh; x < WORLD_W + fh; x += 14) {
      bgCtx.moveTo(x, FLOOR_Y); bgCtx.lineTo(x + fh, fTop);
      bgCtx.moveTo(x + fh, FLOOR_Y); bgCtx.lineTo(x, fTop);
    }
    bgCtx.stroke();
    bgCtx.strokeStyle = 'rgba(251, 146, 60, 0.36)'; bgCtx.lineWidth = 2.5;
    bgCtx.beginPath(); bgCtx.moveTo(0, fTop); bgCtx.lineTo(WORLD_W, fTop); bgCtx.stroke();

  } else if (biomeIdx === 1) {
    // 2. Midnight Neon (Synthwave Rooftop)
    const horY = FLOOR_Y - 134;
    // Sliced vaporwave retro sun
    const sx = WORLD_W * 0.5, sy = horY - 12, sr = 76;
    bgCtx.save();
    bgCtx.beginPath(); bgCtx.arc(sx, sy, sr, Math.PI, 0); bgCtx.closePath(); bgCtx.clip();
    const sGrad = bgCtx.createLinearGradient(0, sy - sr, 0, sy);
    sGrad.addColorStop(0, '#FDE047'); sGrad.addColorStop(0.55, '#FB7185'); sGrad.addColorStop(1, '#D946EF');
    bgCtx.fillStyle = sGrad; bgCtx.fillRect(sx - sr, sy - sr, sr * 2, sr);
    bgCtx.fillStyle = '#1A0B33';
    for (let k = 0; k < 5; k++) bgCtx.fillRect(sx - sr, sy - 6 - k * 13, sr * 2, 2 + k * 0.7);
    bgCtx.restore();

    // Distant city & neon billboard silhouette
    bgCtx.fillStyle = '#0D0720';
    bgCtx.fillRect(28, horY - 46, 54, 46);
    bgCtx.fillRect(344, horY - 58, 72, 58);
    // Billboard on right
    bgCtx.fillStyle = '#110A2B'; bgCtx.strokeStyle = '#22D3EE'; bgCtx.lineWidth = 2;
    bgCtx.fillRect(326, horY - 102, 78, 36); bgCtx.strokeRect(326, horY - 102, 78, 36);
    bgCtx.fillStyle = '#F472B6';
    bgCtx.fillRect(336, horY - 90, 58, 5);
    bgCtx.fillStyle = '#22D3EE';
    bgCtx.fillRect(342, horY - 79, 44, 4);

    // Stepped perspective grid
    const ng = bgCtx.createLinearGradient(0, horY - 30, 0, FLOOR_Y);
    ng.addColorStop(0, 'rgba(217,70,239,0)'); ng.addColorStop(0.4, 'rgba(217,70,239,0.22)'); ng.addColorStop(1, 'rgba(34,211,238,0.16)');
    bgCtx.fillStyle = ng; bgCtx.fillRect(0, horY - 30, WORLD_W, FLOOR_Y - horY + 30);
    bgCtx.strokeStyle = 'rgba(217,70,239,0.38)'; bgCtx.lineWidth = 1.3;
    for (let i = 0; i <= 8; i++) {
      const t = (i / 8) * (i / 8), y = horY + t * (FLOOR_Y - horY);
      bgCtx.beginPath(); bgCtx.moveTo(0, y); bgCtx.lineTo(WORLD_W, y); bgCtx.stroke();
    }
    bgCtx.strokeStyle = 'rgba(34,211,238,0.26)';
    for (let i = -6; i <= 6; i++) {
      bgCtx.beginPath(); bgCtx.moveTo(WORLD_W * 0.5 + i * 24, horY); bgCtx.lineTo(WORLD_W * 0.5 + i * 118, FLOOR_Y); bgCtx.stroke();
    }

    // Rooftop water tower & vents
    const wtX = WORLD_W * 0.14, wtY = FLOOR_Y - 112;
    bgCtx.fillStyle = '#090717'; bgCtx.strokeStyle = 'rgba(34,211,238,0.32)'; bgCtx.lineWidth = 1.5;
    bgCtx.fillRect(wtX - 20, wtY - 40, 40, 40); bgCtx.strokeRect(wtX - 20, wtY - 40, 40, 40);
    bgCtx.beginPath(); bgCtx.moveTo(wtX - 24, wtY - 40); bgCtx.lineTo(wtX, wtY - 62); bgCtx.lineTo(wtX + 24, wtY - 40); bgCtx.closePath(); bgCtx.fill(); bgCtx.stroke();
    bgCtx.beginPath(); bgCtx.moveTo(wtX - 15, wtY); bgCtx.lineTo(wtX - 22, FLOOR_Y); bgCtx.moveTo(wtX + 15, wtY); bgCtx.lineTo(wtX + 22, FLOOR_Y); bgCtx.stroke();
    bgCtx.fillRect(220, FLOOR_Y - 22, 34, 22); bgCtx.fillRect(268, FLOOR_Y - 16, 22, 16);

  } else if (biomeIdx === 2) {
    // 3. Golden Hour Pier (Boardwalk Hoops)
    const sunX = WORLD_W * 0.34, sunY = FLOOR_Y - 56, sunR = Math.min(80, WORLD_W * 0.18);
    const sh = bgCtx.createRadialGradient(sunX, sunY, sunR * 0.4, sunX, sunY, sunR * 2.3);
    sh.addColorStop(0, 'rgba(255,215,110,0.55)'); sh.addColorStop(0.5, 'rgba(245,140,60,0.22)'); sh.addColorStop(1, 'rgba(245,140,60,0)');
    bgCtx.fillStyle = sh; bgCtx.beginPath(); bgCtx.arc(sunX, sunY, sunR * 2.3, 0, Math.PI * 2); bgCtx.fill();
    bgCtx.fillStyle = '#FDE047'; bgCtx.beginPath(); bgCtx.arc(sunX, sunY, sunR, Math.PI, 0); bgCtx.fill();

    // Distant ocean band & stepped flat golden shimmer bars
    const seaY = FLOOR_Y - 56;
    bgCtx.fillStyle = '#1E3A5F'; bgCtx.fillRect(0, seaY, WORLD_W, 56);
    bgCtx.fillStyle = 'rgba(253, 224, 71, 0.46)';
    for (let k = 0; k < 5; k++) {
      const rw = 112 - k * 16;
      bgCtx.fillRect(sunX - rw * 0.5, seaY + 4 + k * 9, rw, 4);
    }

    // Baked Ferris wheel A-frame support struts (wheel rotates live at PIER_WHEEL_X/Y)
    bgCtx.strokeStyle = '#2B1B14'; bgCtx.lineWidth = 5; bgCtx.lineCap = 'round';
    bgCtx.beginPath();
    bgCtx.moveTo(PIER_WHEEL_X - 38, FLOOR_Y); bgCtx.lineTo(PIER_WHEEL_X, PIER_WHEEL_Y);
    bgCtx.moveTo(PIER_WHEEL_X + 38, FLOOR_Y); bgCtx.lineTo(PIER_WHEEL_X, PIER_WHEEL_Y);
    bgCtx.stroke();

    // Distant pier pilings & boardwalk rail
    bgCtx.fillStyle = '#2B1B14'; bgCtx.fillRect(0, FLOOR_Y - 34, WORLD_W, 6); bgCtx.fillRect(0, FLOOR_Y - 19, WORLD_W, 4);
    for (let px = 18; px < WORLD_W; px += 64) bgCtx.fillRect(px, FLOOR_Y - 40, 10, 40);

  } else if (biomeIdx === 3) {
    // 4. Subway Underpass (Metro Concrete)
    // Arched concrete tunnel bays + ceramic tile stripe
    bgCtx.fillStyle = '#19202B';
    for (let ax = 0; ax < WORLD_W; ax += 150) {
      bgCtx.beginPath();
      bgCtx.moveTo(ax + 16, FLOOR_Y);
      bgCtx.lineTo(ax + 16, 210);
      bgCtx.quadraticCurveTo(ax + 75, 130, ax + 134, 210);
      bgCtx.lineTo(ax + 134, FLOOR_Y);
      bgCtx.closePath();
      bgCtx.fill();
    }
    bgCtx.fillStyle = '#334155';
    bgCtx.fillRect(0, FLOOR_Y - 138, WORLD_W, 18);
    bgCtx.fillStyle = '#EAB308';
    bgCtx.fillRect(0, FLOOR_Y - 130, WORLD_W, 4);
    bgCtx.strokeStyle = 'rgba(255,255,255,0.045)'; bgCtx.lineWidth = 1;
    for (let y = 100; y < FLOOR_Y; y += 22) { bgCtx.beginPath(); bgCtx.moveTo(0, y); bgCtx.lineTo(WORLD_W, y); bgCtx.stroke(); }
    for (let x = 0; x < WORLD_W; x += 44) { bgCtx.beginPath(); bgCtx.moveTo(x, 100); bgCtx.lineTo(x, FLOOR_Y); bgCtx.stroke(); }

    // Caged ceiling lamps casting flat translucent triangular cones
    [WORLD_W * 0.24, WORLD_W * 0.68].forEach((lx) => {
      const cone = bgCtx.createLinearGradient(lx, 95, lx, FLOOR_Y);
      cone.addColorStop(0, 'rgba(250,204,21,0.22)'); cone.addColorStop(1, 'rgba(250,204,21,0)');
      bgCtx.fillStyle = cone;
      bgCtx.beginPath(); bgCtx.moveTo(lx - 14, 95); bgCtx.lineTo(lx + 14, 95); bgCtx.lineTo(lx + 88, FLOOR_Y); bgCtx.lineTo(lx - 88, FLOOR_Y); bgCtx.closePath(); bgCtx.fill();
      bgCtx.fillStyle = '#374151'; bgCtx.fillRect(lx - 18, 88, 36, 9);
      bgCtx.fillStyle = '#FDE047'; bgCtx.fillRect(lx - 12, 97, 24, 4);
    });

    // Riveted steel I-beams with yellow/black transit bands
    [16, WORLD_W * 0.45, WORLD_W - 28].forEach((px) => {
      bgCtx.fillStyle = '#11161F'; bgCtx.fillRect(px, 0, 16, FLOOR_Y);
      bgCtx.fillStyle = 'rgba(255,255,255,0.08)'; bgCtx.fillRect(px + 2, 0, 3, FLOOR_Y);
      bgCtx.fillStyle = '#FACC15';
      bgCtx.fillRect(px, FLOOR_Y - 58, 16, 22);
      bgCtx.fillStyle = '#111827';
      bgCtx.fillRect(px, FLOOR_Y - 52, 16, 5);
      bgCtx.fillRect(px, FLOOR_Y - 42, 16, 5);
    });

  } else if (biomeIdx === 4) {
    // 5. Zero-G Sky Arena (Orbital Stadium)
    const n1 = bgCtx.createRadialGradient(WORLD_W * 0.3, WORLD_H * 0.35, 10, WORLD_W * 0.3, WORLD_H * 0.35, WORLD_W * 0.6);
    n1.addColorStop(0, 'rgba(56,189,248,0.22)'); n1.addColorStop(0.55, 'rgba(139,92,246,0.14)'); n1.addColorStop(1, 'rgba(0,0,0,0)');
    bgCtx.fillStyle = n1; bgCtx.fillRect(0, 0, WORLD_W, FLOOR_Y);

    // Geometric ringed planet high-right & crescent moon high-left
    bgCtx.save();
    bgCtx.translate(340, 225); bgCtx.rotate(-0.28);
    bgCtx.fillStyle = '#38BDF8'; bgCtx.beginPath(); bgCtx.arc(0, 0, 22, 0, Math.PI * 2); bgCtx.fill();
    bgCtx.fillStyle = '#0B132B'; bgCtx.beginPath(); bgCtx.arc(6, 5, 21, 0, Math.PI * 2); bgCtx.fill();
    bgCtx.strokeStyle = 'rgba(125, 211, 252, 0.72)'; bgCtx.lineWidth = 4;
    bgCtx.beginPath(); bgCtx.ellipse(0, 0, 38, 9, 0, 0, Math.PI * 2); bgCtx.stroke();
    bgCtx.restore();

    bgCtx.fillStyle = '#E0F2FE';
    bgCtx.beginPath(); bgCtx.arc(82, 198, 12, 0, Math.PI * 2); bgCtx.fill();
    bgCtx.fillStyle = b.sky[1];
    bgCtx.beginPath(); bgCtx.arc(87, 195, 11, 0, Math.PI * 2); bgCtx.fill();

    // Angled corner orbital stadium trusses
    bgCtx.strokeStyle = 'rgba(148, 163, 184, 0.25)'; bgCtx.lineWidth = 3;
    bgCtx.beginPath();
    bgCtx.moveTo(0, 220); bgCtx.lineTo(58, 116); bgCtx.moveTo(0, 270); bgCtx.lineTo(84, 116);
    bgCtx.moveTo(WORLD_W, 220); bgCtx.lineTo(WORLD_W - 58, 116); bgCtx.moveTo(WORLD_W, 270); bgCtx.lineTo(WORLD_W - 84, 116);
    bgCtx.stroke();

    // Curved planetary limb with 2-band atmospheric glow
    const pr = WORLD_W * 1.35, py = FLOOR_Y + pr - 28;
    const atm = bgCtx.createRadialGradient(WORLD_W * 0.5, py, pr - 8, WORLD_W * 0.5, py, pr + 40);
    atm.addColorStop(0, 'rgba(56,189,248,0.52)'); atm.addColorStop(0.55, 'rgba(99,102,241,0.18)'); atm.addColorStop(1, 'rgba(56,189,248,0)');
    bgCtx.fillStyle = atm; bgCtx.beginPath(); bgCtx.arc(WORLD_W * 0.5, py, pr + 40, Math.PI, 0); bgCtx.fill();
    bgCtx.fillStyle = '#070E24'; bgCtx.beginPath(); bgCtx.arc(WORLD_W * 0.5, py, pr, Math.PI, 0); bgCtx.fill();

  } else if (biomeIdx === 5) {
    // 6. Snowy Mountain Lodge (Alpine Twilight)
    // Far cool-slate mountain ridge
    bgCtx.fillStyle = '#25395B';
    bgCtx.beginPath();
    bgCtx.moveTo(0, FLOOR_Y); bgCtx.lineTo(WORLD_W * 0.14, FLOOR_Y - 170); bgCtx.lineTo(WORLD_W * 0.34, FLOOR_Y - 110);
    bgCtx.lineTo(WORLD_W * 0.58, FLOOR_Y - 235); bgCtx.lineTo(WORLD_W * 0.86, FLOOR_Y - 125); bgCtx.lineTo(WORLD_W, FLOOR_Y - 180);
    bgCtx.lineTo(WORLD_W, FLOOR_Y); bgCtx.closePath(); bgCtx.fill();
    // Mid deep-spruce mountain ridge
    bgCtx.fillStyle = '#172542';
    bgCtx.beginPath();
    bgCtx.moveTo(0, FLOOR_Y); bgCtx.lineTo(WORLD_W * 0.22, FLOOR_Y - 190); bgCtx.lineTo(WORLD_W * 0.48, FLOOR_Y - 82);
    bgCtx.lineTo(WORLD_W * 0.76, FLOOR_Y - 210); bgCtx.lineTo(WORLD_W, FLOOR_Y - 96); bgCtx.lineTo(WORLD_W, FLOOR_Y);
    bgCtx.closePath(); bgCtx.fill();
    // Crisp snow caps
    bgCtx.fillStyle = 'rgba(226, 232, 240, 0.34)';
    bgCtx.beginPath(); bgCtx.moveTo(WORLD_W * 0.22, FLOOR_Y - 190); bgCtx.lineTo(WORLD_W * 0.16, FLOOR_Y - 140); bgCtx.lineTo(WORLD_W * 0.28, FLOOR_Y - 145); bgCtx.closePath(); bgCtx.fill();
    bgCtx.beginPath(); bgCtx.moveTo(WORLD_W * 0.76, FLOOR_Y - 210); bgCtx.lineTo(WORLD_W * 0.69, FLOOR_Y - 160); bgCtx.lineTo(WORLD_W * 0.82, FLOOR_Y - 165); bgCtx.closePath(); bgCtx.fill();

    // Cozy A-frame cabin + chimney
    const cx = WORLD_W * 0.12, cy = FLOOR_Y - 58;
    bgCtx.fillStyle = '#3B2318'; bgCtx.fillRect(cx + 52, cy - 30, 12, 26); // chimney
    bgCtx.fillStyle = '#2C1B12'; bgCtx.fillRect(cx, cy, 74, 58);
    bgCtx.beginPath(); bgCtx.moveTo(cx - 12, cy); bgCtx.lineTo(cx + 37, cy - 34); bgCtx.lineTo(cx + 86, cy); bgCtx.closePath(); bgCtx.fill();
    bgCtx.fillStyle = '#E2E8F0';
    bgCtx.beginPath(); bgCtx.moveTo(cx - 12, cy); bgCtx.lineTo(cx + 37, cy - 34); bgCtx.lineTo(cx + 86, cy); bgCtx.lineTo(cx + 76, cy + 4); bgCtx.lineTo(cx + 37, cy - 23); bgCtx.lineTo(cx - 2, cy + 4); bgCtx.closePath(); bgCtx.fill();
    const cg = bgCtx.createRadialGradient(cx + 37, cy + 26, 4, cx + 37, cy + 26, 44);
    cg.addColorStop(0, 'rgba(251,191,36,0.45)'); cg.addColorStop(1, 'rgba(251,191,36,0)');
    bgCtx.fillStyle = cg; bgCtx.beginPath(); bgCtx.arc(cx + 37, cy + 26, 44, 0, Math.PI * 2); bgCtx.fill();
    bgCtx.fillStyle = '#FDE047';
    bgCtx.fillRect(cx + 14, cy + 16, 16, 18); bgCtx.fillRect(cx + 44, cy + 16, 16, 18);
    bgCtx.fillStyle = '#2C1B12';
    bgCtx.fillRect(cx + 21, cy + 16, 2, 18); bgCtx.fillRect(cx + 14, cy + 24, 16, 2);
    bgCtx.fillRect(cx + 51, cy + 16, 2, 18); bgCtx.fillRect(cx + 44, cy + 24, 16, 2);

    // Foreground silhouette pines
    bgCtx.fillStyle = '#0F1C2E';
    [WORLD_W * 0.42, WORLD_W * 0.52, WORLD_W * 0.64, WORLD_W * 0.84].forEach((tx, k) => {
      const th = 58 + (k % 2) * 22;
      bgCtx.beginPath(); bgCtx.moveTo(tx, FLOOR_Y - th); bgCtx.lineTo(tx - 18, FLOOR_Y); bgCtx.lineTo(tx + 18, FLOOR_Y); bgCtx.closePath(); bgCtx.fill();
    });
    // Banked soft snowdrifts
    bgCtx.fillStyle = '#CBD5E1';
    bgCtx.beginPath();
    bgCtx.moveTo(0, FLOOR_Y);
    bgCtx.quadraticCurveTo(90, FLOOR_Y - 14, 185, FLOOR_Y - 4);
    bgCtx.quadraticCurveTo(310, FLOOR_Y - 16, WORLD_W, FLOOR_Y - 2);
    bgCtx.lineTo(WORLD_W, FLOOR_Y); bgCtx.closePath(); bgCtx.fill();

  } else if (biomeIdx === 6) {
    // 7. Volcanic Foundry (Obsidian Forge)
    const mg = bgCtx.createLinearGradient(0, FLOOR_Y - 140, 0, FLOOR_Y);
    mg.addColorStop(0, 'rgba(234,88,12,0)'); mg.addColorStop(1, 'rgba(234,88,12,0.46)');
    bgCtx.fillStyle = mg; bgCtx.fillRect(0, FLOOR_Y - 140, WORLD_W, 140);

    // Overhead crucible & bright lava column into far forge pit
    const lx = WORLD_W * 0.54;
    bgCtx.fillStyle = '#FB923C'; bgCtx.fillRect(lx - 9, 130, 18, FLOOR_Y - 130);
    bgCtx.fillStyle = '#FDE047'; bgCtx.fillRect(lx - 4, 130, 8, FLOOR_Y - 130);
    bgCtx.fillStyle = '#1E1110';
    bgCtx.beginPath();
    bgCtx.moveTo(lx - 32, 96); bgCtx.lineTo(lx + 32, 96);
    bgCtx.lineTo(lx + 20, 134); bgCtx.lineTo(lx - 20, 134);
    bgCtx.closePath(); bgCtx.fill();

    // Layered basalt cavern arches framing sides
    bgCtx.fillStyle = '#1B0A08';
    bgCtx.beginPath();
    bgCtx.moveTo(0, 0); bgCtx.lineTo(WORLD_W, 0); bgCtx.lineTo(WORLD_W, 150);
    bgCtx.quadraticCurveTo(WORLD_W * 0.5, 58, 0, 150); bgCtx.closePath(); bgCtx.fill();
    bgCtx.fillStyle = '#140808';
    bgCtx.beginPath();
    bgCtx.moveTo(0, 0); bgCtx.lineTo(95, 0); bgCtx.quadraticCurveTo(38, FLOOR_Y * 0.5, 62, FLOOR_Y); bgCtx.lineTo(0, FLOOR_Y); bgCtx.closePath(); bgCtx.fill();
    bgCtx.beginPath();
    bgCtx.moveTo(WORLD_W, 0); bgCtx.lineTo(WORLD_W - 95, 0); bgCtx.quadraticCurveTo(WORLD_W - 38, FLOOR_Y * 0.5, WORLD_W - 62, FLOOR_Y); bgCtx.lineTo(WORLD_W, FLOOR_Y); bgCtx.closePath(); bgCtx.fill();

    // Heavy silhouetted hanging chains
    bgCtx.strokeStyle = 'rgba(255, 160, 120, 0.24)'; bgCtx.lineWidth = 4; bgCtx.setLineDash([8, 6]);
    [WORLD_W * 0.22, WORLD_W * 0.72].forEach((cx) => {
      bgCtx.beginPath(); bgCtx.moveTo(cx, 0); bgCtx.lineTo(cx, FLOOR_Y - 120); bgCtx.stroke();
    });
    bgCtx.setLineDash([]);

  } else if (biomeIdx === 7) {
    // 8. Rainy Tokyo Alley (Lo-Fi Night)
    bgCtx.fillStyle = '#08111E';
    bgCtx.fillRect(0, 120, WORLD_W * 0.25, FLOOR_Y - 120);
    bgCtx.fillRect(WORLD_W * 0.72, 148, WORLD_W * 0.28, FLOOR_Y - 148);
    // Mid-distant stacked rooftops
    bgCtx.fillStyle = '#0F1C30';
    bgCtx.fillRect(WORLD_W * 0.24, FLOOR_Y - 160, 96, 160);
    bgCtx.fillRect(WORLD_W * 0.46, FLOOR_Y - 128, 122, 128);
    // Utility poles & sagging powerlines
    bgCtx.strokeStyle = '#1E293B'; bgCtx.lineWidth = 3;
    bgCtx.beginPath();
    bgCtx.moveTo(96, FLOOR_Y); bgCtx.lineTo(96, 198);
    bgCtx.moveTo(82, 212); bgCtx.lineTo(110, 212);
    bgCtx.moveTo(356, FLOOR_Y); bgCtx.lineTo(356, 224);
    bgCtx.stroke();
    bgCtx.strokeStyle = 'rgba(15, 23, 42, 0.85)'; bgCtx.lineWidth = 1.4;
    bgCtx.beginPath();
    bgCtx.moveTo(96, 212); bgCtx.quadraticCurveTo(226, 254, 356, 228);
    bgCtx.moveTo(96, 222); bgCtx.quadraticCurveTo(226, 268, 356, 238);
    bgCtx.stroke();
    // Vertical neon signs (crisp geometric blocks)
    [
      { x: WORLD_W * 0.05, y: 170, w: 26, h: 92, c: '#22D3EE' },
      { x: WORLD_W * 0.15, y: 242, w: 22, h: 74, c: '#F472B6' },
      { x: WORLD_W * 0.77, y: 210, w: 24, h: 86, c: '#FACC15' }
    ].forEach((s) => {
      bgCtx.fillStyle = 'rgba(10, 18, 32, 0.90)';
      bgCtx.strokeStyle = s.c; bgCtx.lineWidth = 2;
      roundedRectPath(bgCtx, s.x, s.y, s.w, s.h, 5);
      bgCtx.fill(); bgCtx.stroke();
      bgCtx.fillStyle = s.c;
      for (let sy = s.y + 12; sy < s.y + s.h - 10; sy += 16) bgCtx.fillRect(s.x + 6, sy, s.w - 12, 4);
    });
    // Hanging paper lanterns
    [[118, 240, '#EF4444'], [138, 250, '#F59E0B'], [320, 262, '#F472B6']].forEach(([lx, ly, lc]) => {
      bgCtx.fillStyle = lc;
      roundedRectPath(bgCtx, lx - 6, ly, 12, 16, 5); bgCtx.fill();
    });

  } else if (biomeIdx === 8) {
    // 9. Red Rock Mirage (Desert Canyon Dusk)
    const sunX = WORLD_W * 0.56, sunY = FLOOR_Y - 110, sunR = 82;
    bgCtx.fillStyle = 'rgba(253, 186, 116, 0.25)';
    bgCtx.beginPath(); bgCtx.arc(sunX, sunY, sunR * 1.4, 0, Math.PI * 2); bgCtx.fill();
    bgCtx.fillStyle = '#FED7AA';
    bgCtx.beginPath(); bgCtx.arc(sunX, sunY, sunR, 0, Math.PI * 2); bgCtx.fill();

    // Far plum mesas
    bgCtx.fillStyle = '#58224A';
    bgCtx.beginPath();
    bgCtx.moveTo(0, FLOOR_Y); bgCtx.lineTo(0, FLOOR_Y - 180); bgCtx.lineTo(82, FLOOR_Y - 180);
    bgCtx.lineTo(106, FLOOR_Y - 122); bgCtx.lineTo(186, FLOOR_Y - 122); bgCtx.lineTo(208, FLOOR_Y - 210);
    bgCtx.lineTo(278, FLOOR_Y - 210); bgCtx.lineTo(304, FLOOR_Y - 135); bgCtx.lineTo(WORLD_W, FLOOR_Y - 135);
    bgCtx.lineTo(WORLD_W, FLOOR_Y); bgCtx.closePath(); bgCtx.fill();

    // Mid terracotta buttes
    bgCtx.fillStyle = '#7C2D2B';
    bgCtx.beginPath();
    bgCtx.moveTo(0, FLOOR_Y); bgCtx.lineTo(36, FLOOR_Y - 130); bgCtx.lineTo(120, FLOOR_Y - 130);
    bgCtx.lineTo(148, FLOOR_Y - 72); bgCtx.lineTo(290, FLOOR_Y - 72); bgCtx.lineTo(322, FLOOR_Y - 154);
    bgCtx.lineTo(410, FLOOR_Y - 154); bgCtx.lineTo(WORLD_W, FLOOR_Y - 90);
    bgCtx.lineTo(WORLD_W, FLOOR_Y); bgCtx.closePath(); bgCtx.fill();

    // Fore umber ridge, saguaro cacti & wooden canyon fenceposts
    bgCtx.fillStyle = '#3B1814';
    bgCtx.beginPath();
    bgCtx.moveTo(0, FLOOR_Y); bgCtx.lineTo(0, FLOOR_Y - 36);
    bgCtx.quadraticCurveTo(160, FLOOR_Y - 58, 320, FLOOR_Y - 30);
    bgCtx.lineTo(WORLD_W, FLOOR_Y - 46); bgCtx.lineTo(WORLD_W, FLOOR_Y); bgCtx.closePath(); bgCtx.fill();
    // Saguaros
    [[78, FLOOR_Y - 42, 46], [362, FLOOR_Y - 36, 38]].forEach(([cx, cy, ch]) => {
      bgCtx.fillStyle = '#26100E';
      roundedRectPath(bgCtx, cx - 4, cy - ch, 8, ch + 8, 4); bgCtx.fill();
      roundedRectPath(bgCtx, cx - 14, cy - ch * 0.65, 12, 6, 3); bgCtx.fill();
      roundedRectPath(bgCtx, cx - 14, cy - ch * 0.85, 6, ch * 0.24, 3); bgCtx.fill();
      roundedRectPath(bgCtx, cx + 2, cy - ch * 0.5, 12, 6, 3); bgCtx.fill();
      roundedRectPath(bgCtx, cx + 8, cy - ch * 0.72, 6, ch * 0.26, 3); bgCtx.fill();
    });
    // Rustic fenceposts
    bgCtx.fillStyle = '#2B110E';
    bgCtx.fillRect(140, FLOOR_Y - 22, 130, 3);
    for (let fx = 148; fx <= 262; fx += 38) bgCtx.fillRect(fx, FLOOR_Y - 32, 5, 32);

  } else if (biomeIdx === 9) {
    // 10. Sakura Courtyard (Kyoto Twilight)
    // Soft moon
    bgCtx.fillStyle = 'rgba(253, 242, 248, 0.22)';
    bgCtx.beginPath(); bgCtx.arc(WORLD_W * 0.64, 210, 44, 0, Math.PI * 2); bgCtx.fill();
    bgCtx.fillStyle = '#FCE7F3';
    bgCtx.beginPath(); bgCtx.arc(WORLD_W * 0.64, 210, 28, 0, Math.PI * 2); bgCtx.fill();

    // Distant twilight hills
    bgCtx.fillStyle = '#2B1B3B';
    bgCtx.beginPath();
    bgCtx.moveTo(0, FLOOR_Y); bgCtx.quadraticCurveTo(120, FLOOR_Y - 110, 260, FLOOR_Y - 62);
    bgCtx.quadraticCurveTo(370, FLOOR_Y - 118, WORLD_W, FLOOR_Y - 76);
    bgCtx.lineTo(WORLD_W, FLOOR_Y); bgCtx.closePath(); bgCtx.fill();

    // Multi-tier curved pagoda roof silhouette
    const pgX = 330, pgY = FLOOR_Y - 60;
    bgCtx.fillStyle = '#1D142C';
    for (let t = 0; t < 4; t++) {
      const rw = 54 - t * 9, ry = pgY - t * 28;
      bgCtx.fillRect(pgX - rw * 0.34, ry - 18, rw * 0.68, 22);
      bgCtx.beginPath();
      bgCtx.moveTo(pgX - rw * 0.65, ry - 14);
      bgCtx.quadraticCurveTo(pgX, ry - 30, pgX + rw * 0.65, ry - 14);
      bgCtx.lineTo(pgX + rw * 0.52, ry - 10);
      bgCtx.lineTo(pgX - rw * 0.52, ry - 10);
      bgCtx.closePath(); bgCtx.fill();
    }
    bgCtx.fillRect(pgX - 1.5, pgY - 142, 3, 28);

    // Vermilion Torii gate silhouette on right-mid horizon
    const tx = 248, ty = FLOOR_Y - 12;
    bgCtx.fillStyle = '#BE123C';
    bgCtx.fillRect(tx - 24, ty - 64, 7, 76);
    bgCtx.fillRect(tx + 17, ty - 64, 7, 76);
    bgCtx.fillRect(tx - 32, ty - 52, 64, 6);
    bgCtx.fillRect(tx - 38, ty - 68, 76, 8);
    bgCtx.fillStyle = '#881337';
    bgCtx.fillRect(tx - 40, ty - 71, 80, 4);

    // Traditional stone lantern with warm glow on left baseline
    const lx = 74, ly = FLOOR_Y;
    const lg = bgCtx.createRadialGradient(lx, ly - 44, 4, lx, ly - 44, 34);
    lg.addColorStop(0, 'rgba(253, 224, 71, 0.52)'); lg.addColorStop(1, 'rgba(253, 224, 71, 0)');
    bgCtx.fillStyle = lg; bgCtx.beginPath(); bgCtx.arc(lx, ly - 44, 34, 0, Math.PI * 2); bgCtx.fill();
    bgCtx.fillStyle = '#64748B';
    bgCtx.fillRect(lx - 12, ly - 10, 24, 10);
    bgCtx.fillRect(lx - 6, ly - 34, 12, 24);
    bgCtx.fillRect(lx - 12, ly - 52, 24, 18);
    bgCtx.fillStyle = '#FEF08A';
    bgCtx.fillRect(lx - 6, ly - 48, 12, 10);
    bgCtx.fillStyle = '#475569';
    bgCtx.beginPath(); bgCtx.moveTo(lx - 18, ly - 52); bgCtx.lineTo(lx, ly - 64); bgCtx.lineTo(lx + 18, ly - 52); bgCtx.closePath(); bgCtx.fill();

    // Stylized overhanging dark cherry-blossom branch (top-left, keeping y > 160 clear of HUD)
    bgCtx.strokeStyle = '#1E1120'; bgCtx.lineWidth = 7; bgCtx.lineCap = 'round';
    bgCtx.beginPath(); bgCtx.moveTo(-6, 178); bgCtx.quadraticCurveTo(54, 182, 108, 222); bgCtx.stroke();
    bgCtx.lineWidth = 4;
    bgCtx.beginPath(); bgCtx.moveTo(46, 188); bgCtx.quadraticCurveTo(68, 212, 82, 228); bgCtx.stroke();
    [[14, 174, 16], [34, 178, 18], [58, 188, 16], [82, 206, 15], [102, 220, 14], [46, 204, 13], [78, 228, 12]].forEach(([px, py, pr], k) => {
      bgCtx.fillStyle = k % 2 === 0 ? '#F9A8D4' : '#FBCFE8';
      bgCtx.beginPath(); bgCtx.arc(px, py, pr, 0, Math.PI * 2); bgCtx.fill();
    });

  } else if (biomeIdx === 10) {
    // 11. Emerald Penthouse (1920s Art Deco Rooftop)
    // Stepped Chrysler-inspired Art Deco spires with gold geometric trim
    const drawDecoTower = (x, w, h, hasCrown) => {
      const y = FLOOR_Y - h;
      bgCtx.fillStyle = '#07241F';
      bgCtx.fillRect(x, y, w, h);
      bgCtx.fillStyle = '#0B352D';
      bgCtx.fillRect(x + w * 0.14, y - 24, w * 0.72, 24);
      bgCtx.fillStyle = '#0F453B';
      bgCtx.fillRect(x + w * 0.30, y - 44, w * 0.40, 20);
      if (hasCrown) {
        bgCtx.fillStyle = '#EAB308';
        bgCtx.beginPath(); bgCtx.moveTo(x + w * 0.5, y - 78); bgCtx.lineTo(x + w * 0.42, y - 44); bgCtx.lineTo(x + w * 0.58, y - 44); bgCtx.closePath(); bgCtx.fill();
      }
      // Crisp gold trim & vertical lit window columns
      bgCtx.strokeStyle = 'rgba(234, 179, 8, 0.55)'; bgCtx.lineWidth = 1.5;
      bgCtx.strokeRect(x + 2, y, w - 4, h);
      bgCtx.fillStyle = 'rgba(254, 240, 138, 0.32)';
      for (let wx = x + 10; wx < x + w - 10; wx += 14) {
        for (let wy = y + 14; wy < FLOOR_Y - 40; wy += 18) {
          bgCtx.fillRect(wx, wy, 4, 11);
        }
      }
    };
    drawDecoTower(16, 76, 210, false);
    drawDecoTower(150, 96, 265, true);
    drawDecoTower(312, 86, 224, false);

    // Ornate gold chevron Art Deco rooftop railing along baseline
    bgCtx.fillStyle = '#061C18'; bgCtx.fillRect(0, FLOOR_Y - 36, WORLD_W, 36);
    bgCtx.strokeStyle = '#EAB308'; bgCtx.lineWidth = 2;
    bgCtx.beginPath(); bgCtx.moveTo(0, FLOOR_Y - 36); bgCtx.lineTo(WORLD_W, FLOOR_Y - 36); bgCtx.stroke();
    bgCtx.lineWidth = 1.6;
    for (let rx = 0; rx < WORLD_W; rx += 30) {
      bgCtx.beginPath();
      bgCtx.moveTo(rx, FLOOR_Y); bgCtx.lineTo(rx + 15, FLOOR_Y - 30); bgCtx.lineTo(rx + 30, FLOOR_Y);
      bgCtx.stroke();
    }

  } else if (biomeIdx === 11) {
    // 12. Abyssal Glass Dome (Underwater Stadium)
    // 4 diagonal flat translucent sunlit turquoise water shafts
    bgCtx.fillStyle = 'rgba(103, 232, 249, 0.08)';
    [[40, 58], [148, 66], [262, 52], [358, 60]].forEach(([rx, rw]) => {
      bgCtx.beginPath();
      bgCtx.moveTo(rx, 0); bgCtx.lineTo(rx + rw, 0);
      bgCtx.lineTo(rx + rw + 68, FLOOR_Y); bgCtx.lineTo(rx + 42, FLOOR_Y);
      bgCtx.closePath(); bgCtx.fill();
    });

    // Layered silhouette coral reefs & sea fans outside dome glass
    bgCtx.fillStyle = '#052236';
    bgCtx.beginPath();
    bgCtx.moveTo(0, FLOOR_Y); bgCtx.quadraticCurveTo(90, FLOOR_Y - 96, 178, FLOOR_Y - 32);
    bgCtx.quadraticCurveTo(290, FLOOR_Y - 110, WORLD_W, FLOOR_Y - 40);
    bgCtx.lineTo(WORLD_W, FLOOR_Y); bgCtx.closePath(); bgCtx.fill();
    // Stylized coral fans
    [[64, FLOOR_Y - 34, '#0E7490'], [376, FLOOR_Y - 28, '#0284C7']].forEach(([cx, cy, cc]) => {
      bgCtx.strokeStyle = cc; bgCtx.lineWidth = 4; bgCtx.lineCap = 'round';
      for (let k = -2; k <= 2; k++) {
        bgCtx.beginPath(); bgCtx.moveTo(cx, cy + 28); bgCtx.lineTo(cx + k * 14, cy - 22 + Math.abs(k) * 8); bgCtx.stroke();
      }
    });

    // Curved glass-dome structural steel ribs
    bgCtx.strokeStyle = 'rgba(148, 163, 184, 0.28)'; bgCtx.lineWidth = 5;
    bgCtx.beginPath(); bgCtx.arc(WORLD_W * 0.5, FLOOR_Y + 40, WORLD_W * 0.96, Math.PI * 1.15, Math.PI * 1.85); bgCtx.stroke();
    bgCtx.lineWidth = 3;
    [WORLD_W * 0.16, WORLD_W * 0.5, WORLD_W * 0.84].forEach((rx) => {
      bgCtx.beginPath(); bgCtx.moveTo(rx, FLOOR_Y); bgCtx.quadraticCurveTo(WORLD_W * 0.5, 110, WORLD_W * 0.5, 0); bgCtx.stroke();
    });

  } else if (biomeIdx === 12) {
    // 13. Bob-omb Battlefield (Mario 64 Tribute)
    // Puffy sunlit white clouds with cool-blue underside shading
    const drawCloud = (cx, cy, s) => {
      bgCtx.fillStyle = '#BFDBFE';
      bgCtx.beginPath();
      bgCtx.arc(cx - 18 * s, cy + 5 * s, 14 * s, 0, Math.PI * 2);
      bgCtx.arc(cx + 18 * s, cy + 5 * s, 14 * s, 0, Math.PI * 2);
      bgCtx.arc(cx, cy + 4 * s, 18 * s, 0, Math.PI * 2);
      bgCtx.fill();
      bgCtx.fillStyle = '#FFFFFF';
      bgCtx.beginPath();
      bgCtx.arc(cx - 18 * s, cy + 1 * s, 14 * s, 0, Math.PI * 2);
      bgCtx.arc(cx + 18 * s, cy + 1 * s, 14 * s, 0, Math.PI * 2);
      bgCtx.arc(cx, cy - 4 * s, 18 * s, 0, Math.PI * 2);
      bgCtx.fill();
    };
    drawCloud(88, 178, 0.9);
    drawCloud(310, 168, 1.1);
    drawCloud(212, 232, 0.72);

    // Classic floating blocky sky island high on far left
    const ix = 26, iy = 252;
    bgCtx.fillStyle = '#B45309';
    bgCtx.beginPath();
    bgCtx.moveTo(ix, iy + 12); bgCtx.lineTo(ix + 64, iy + 12);
    bgCtx.lineTo(ix + 54, iy + 32); bgCtx.lineTo(ix + 38, iy + 38);
    bgCtx.lineTo(ix + 24, iy + 32); bgCtx.lineTo(ix + 10, iy + 26);
    bgCtx.closePath(); bgCtx.fill();
    bgCtx.fillStyle = '#D97706'; bgCtx.fillRect(ix + 8, iy + 12, 42, 12);
    bgCtx.fillStyle = '#22C55E'; roundedRectPath(bgCtx, ix - 4, iy, 72, 14, 5); bgCtx.fill();
    bgCtx.fillStyle = '#4ADE80'; roundedRectPath(bgCtx, ix - 2, iy, 68, 6, 3); bgCtx.fill();

    // Soft rolling green distant hills
    bgCtx.fillStyle = '#15803D';
    bgCtx.beginPath();
    bgCtx.moveTo(0, FLOOR_Y); bgCtx.quadraticCurveTo(90, FLOOR_Y - 110, 210, FLOOR_Y - 68);
    bgCtx.quadraticCurveTo(330, FLOOR_Y - 122, WORLD_W, FLOOR_Y - 58);
    bgCtx.lineTo(WORLD_W, FLOOR_Y); bgCtx.closePath(); bgCtx.fill();

    // Iconic tiered Bob-omb Mountain with winding tan spiral dirt path & summit pole
    const mx = 166;
    bgCtx.fillStyle = '#166534';
    bgCtx.beginPath();
    bgCtx.moveTo(46, FLOOR_Y); bgCtx.lineTo(84, FLOOR_Y - 116); bgCtx.lineTo(248, FLOOR_Y - 116); bgCtx.lineTo(296, FLOOR_Y); bgCtx.closePath(); bgCtx.fill();
    bgCtx.fillStyle = '#22C55E';
    bgCtx.beginPath();
    bgCtx.moveTo(80, FLOOR_Y - 112); bgCtx.lineTo(116, FLOOR_Y - 196); bgCtx.lineTo(216, FLOOR_Y - 196); bgCtx.lineTo(252, FLOOR_Y - 112); bgCtx.closePath(); bgCtx.fill();
    // Flat crown summit
    bgCtx.fillStyle = '#4ADE80';
    roundedRectPath(bgCtx, 114, FLOOR_Y - 204, 104, 14, 6); bgCtx.fill();
    // Winding tan spiral dirt path
    bgCtx.strokeStyle = '#E5C07B'; bgCtx.lineWidth = 10; bgCtx.lineCap = 'round';
    bgCtx.beginPath();
    bgCtx.moveTo(222, FLOOR_Y - 14);
    bgCtx.quadraticCurveTo(106, FLOOR_Y - 56, 224, FLOOR_Y - 96);
    bgCtx.quadraticCurveTo(118, FLOOR_Y - 142, 198, FLOOR_Y - 186);
    bgCtx.stroke();
    // Summit flag pole (flag flutters live!)
    bgCtx.fillStyle = '#E2E8F0';
    bgCtx.fillRect(BOBOMB_POLE_X - 1.5, BOBOMB_POLE_TOP_Y, 3, 24);

    // Small arched timber bridge & wooden stake posts along baseline
    bgCtx.fillStyle = '#92400E';
    bgCtx.beginPath();
    bgCtx.moveTo(278, FLOOR_Y); bgCtx.quadraticCurveTo(318, FLOOR_Y - 26, 358, FLOOR_Y);
    bgCtx.lineTo(348, FLOOR_Y); bgCtx.quadraticCurveTo(318, FLOOR_Y - 14, 288, FLOOR_Y);
    bgCtx.closePath(); bgCtx.fill();
    bgCtx.fillRect(36, FLOOR_Y - 24, 6, 24); bgCtx.fillRect(374, FLOOR_Y - 22, 6, 22);

    // Chain Chomp silhouette on far right baseline (tethered to stake)
    const chX = 414, chY = FLOOR_Y - 24;
    bgCtx.strokeStyle = '#1E293B'; bgCtx.lineWidth = 3;
    bgCtx.beginPath(); bgCtx.moveTo(377, FLOOR_Y - 12); bgCtx.lineTo(chX - 18, chY + 8); bgCtx.stroke();
    bgCtx.fillStyle = '#0F172A';
    bgCtx.beginPath(); bgCtx.arc(chX, chY, 20, 0, Math.PI * 2); bgCtx.fill();
    bgCtx.fillStyle = 'rgba(255,255,255,0.22)';
    bgCtx.beginPath(); bgCtx.arc(chX - 6, chY - 8, 6, 0, Math.PI * 2); bgCtx.fill();
    // Crisp white teeth wedge
    bgCtx.fillStyle = '#FFFFFF';
    bgCtx.beginPath();
    bgCtx.moveTo(chX - 20, chY - 2); bgCtx.lineTo(chX - 6, chY + 3); bgCtx.lineTo(chX - 19, chY + 9);
    bgCtx.closePath(); bgCtx.fill();
  }

  // Raised Rainmaker Zone Line (Top 17%) — Unlocked via Rainmaker Playstyle
  if (hasPlaystyle('rainmaker')) {
    bgCtx.save();
    bgCtx.strokeStyle = 'rgba(253, 224, 71, 0.28)';
    bgCtx.lineWidth = 1.4;
    bgCtx.setLineDash([6, 8]);
    bgCtx.beginPath(); bgCtx.moveTo(0, RAINMAKER_Y); bgCtx.lineTo(WORLD_W, RAINMAKER_Y); bgCtx.stroke();
    bgCtx.setLineDash([]);
    bgCtx.font = '800 9px -apple-system, BlinkMacSystemFont, sans-serif';
    bgCtx.fillStyle = 'rgba(253, 224, 71, 0.65)';
    bgCtx.fillText('RAINMAKER', 12, RAINMAKER_Y - 5);
    bgCtx.restore();
  }

  // Custom Floor-Apron Textures (y = FLOOR_Y to WORLD_H)
  const flH = WORLD_H - FLOOR_Y;
  if (biomeIdx === 4) {
    // Zero-G glowing hexagonal hover-deck
    bgCtx.fillStyle = '#040814';
    bgCtx.fillRect(0, FLOOR_Y, WORLD_W, flH);
    bgCtx.strokeStyle = 'rgba(56, 189, 248, 0.16)'; bgCtx.lineWidth = 1;
    for (let hx = 10; hx < WORLD_W + 24; hx += 34) {
      bgCtx.beginPath();
      bgCtx.moveTo(hx, FLOOR_Y + 8); bgCtx.lineTo(hx + 16, FLOOR_Y + 26); bgCtx.lineTo(hx + 32, FLOOR_Y + 8);
      bgCtx.moveTo(hx + 16, FLOOR_Y + 26); bgCtx.lineTo(hx + 16, WORLD_H);
      bgCtx.stroke();
    }
    const padW = WORLD_W * 0.28;
    [WORLD_W * 0.04, WORLD_W * 0.36, WORLD_W * 0.68].forEach((px) => {
      bgCtx.fillStyle = 'rgba(56,189,248,0.22)';
      roundedRectPath(bgCtx, px - 2, FLOOR_Y - 2, padW + 4, 12, 6); bgCtx.fill();
      bgCtx.fillStyle = '#1E293B'; bgCtx.strokeStyle = '#38BDF8'; bgCtx.lineWidth = 1.8;
      roundedRectPath(bgCtx, px, FLOOR_Y, padW, 8, 4); bgCtx.fill(); bgCtx.stroke();
    });
  } else {
    const fl = bgCtx.createLinearGradient(0, FLOOR_Y, 0, WORLD_H);
    fl.addColorStop(0, b.floor[0]); fl.addColorStop(1, b.floor[1]);
    bgCtx.fillStyle = fl; bgCtx.fillRect(0, FLOOR_Y, WORLD_W, flH);

    if (biomeIdx === 0) {
      // Faded asphalt streetball key markings
      bgCtx.strokeStyle = 'rgba(255, 255, 255, 0.12)'; bgCtx.lineWidth = 2;
      bgCtx.strokeRect(110, FLOOR_Y + 6, 230, flH - 12);
      bgCtx.beginPath(); bgCtx.arc(225, FLOOR_Y + 6, 48, 0, Math.PI); bgCtx.stroke();
    } else if (biomeIdx === 1) {
      // Crisp cyan floor-apron grid sheen
      bgCtx.fillStyle = 'rgba(34, 211, 238, 0.14)'; bgCtx.fillRect(0, FLOOR_Y, WORLD_W, 8);
      bgCtx.strokeStyle = 'rgba(34, 211, 238, 0.18)'; bgCtx.lineWidth = 1;
      for (let gx = 0; gx <= WORLD_W; gx += 45) { bgCtx.beginPath(); bgCtx.moveTo(gx, FLOOR_Y); bgCtx.lineTo(gx, WORLD_H); bgCtx.stroke(); }
    } else if (biomeIdx === 2) {
      // Boardwalk wooden plank seams
      bgCtx.strokeStyle = 'rgba(15, 10, 8, 0.45)'; bgCtx.lineWidth = 1.5;
      for (let py = FLOOR_Y + 18; py < WORLD_H; py += 18) { bgCtx.beginPath(); bgCtx.moveTo(0, py); bgCtx.lineTo(WORLD_W, py); bgCtx.stroke(); }
      for (let px = 38; px < WORLD_W; px += 52) { bgCtx.beginPath(); bgCtx.moveTo(px, FLOOR_Y); bgCtx.lineTo(px, WORLD_H); bgCtx.stroke(); }
    } else if (biomeIdx === 3) {
      // Tactile yellow subway-platform safety strip
      bgCtx.fillStyle = '#EAB308'; bgCtx.fillRect(0, FLOOR_Y + 2, WORLD_W, 9);
      bgCtx.fillStyle = 'rgba(0,0,0,0.22)';
      for (let tx = 6; tx < WORLD_W; tx += 12) bgCtx.fillRect(tx, FLOOR_Y + 4, 4, 5);
    } else if (biomeIdx === 5) {
      // Frosty snow baseline rim
      bgCtx.fillStyle = 'rgba(226, 232, 240, 0.25)'; bgCtx.fillRect(0, FLOOR_Y, WORLD_W, 8);
    } else if (biomeIdx === 6) {
      // Dark iron floor grating with warm magma strips underneath
      bgCtx.fillStyle = 'rgba(251, 146, 60, 0.26)';
      for (let gx = 12; gx < WORLD_W; gx += 32) bgCtx.fillRect(gx, FLOOR_Y + 8, 18, flH - 16);
      bgCtx.fillStyle = '#180B09';
      for (let gx = 0; gx < WORLD_W; gx += 16) bgCtx.fillRect(gx, FLOOR_Y, 4, flH);
      for (let gy = FLOOR_Y + 16; gy < WORLD_H; gy += 16) bgCtx.fillRect(0, gy, WORLD_W, 4);
    } else if (biomeIdx === 7) {
      // Flat pink/cyan puddle reflection bands
      bgCtx.fillStyle = 'rgba(244, 114, 182, 0.26)'; roundedRectPath(bgCtx, 42, FLOOR_Y + 12, 92, 6, 3); bgCtx.fill();
      bgCtx.fillStyle = 'rgba(34, 211, 238, 0.24)'; roundedRectPath(bgCtx, 250, FLOOR_Y + 10, 128, 7, 3.5); bgCtx.fill();
    } else if (biomeIdx === 8) {
      // Dusty sandstone strata layers
      bgCtx.fillStyle = 'rgba(245, 158, 11, 0.14)'; bgCtx.fillRect(0, FLOOR_Y + 10, WORLD_W, 10);
      bgCtx.fillStyle = 'rgba(180, 83, 9, 0.18)'; bgCtx.fillRect(0, FLOOR_Y + 34, WORLD_W, 14);
    } else if (biomeIdx === 9) {
      // Slate-stone courtyard tiles
      bgCtx.strokeStyle = 'rgba(255, 255, 255, 0.08)'; bgCtx.lineWidth = 1.5;
      for (let tx = 0; tx < WORLD_W; tx += 46) { bgCtx.beginPath(); bgCtx.moveTo(tx, FLOOR_Y); bgCtx.lineTo(tx, WORLD_H); bgCtx.stroke(); }
      bgCtx.beginPath(); bgCtx.moveTo(0, FLOOR_Y + 32); bgCtx.lineTo(WORLD_W, FLOOR_Y + 32); bgCtx.stroke();
    } else if (biomeIdx === 10) {
      // Obsidian & brass Art Deco inlay lines
      bgCtx.strokeStyle = 'rgba(234, 179, 8, 0.42)'; bgCtx.lineWidth = 1.5;
      bgCtx.strokeRect(18, FLOOR_Y + 8, WORLD_W - 36, flH - 16);
      bgCtx.beginPath(); bgCtx.moveTo(18, FLOOR_Y + flH * 0.5); bgCtx.lineTo(WORLD_W - 18, FLOOR_Y + flH * 0.5); bgCtx.stroke();
    } else if (biomeIdx === 11) {
      // Dark-steel observatory deck plates
      bgCtx.strokeStyle = 'rgba(34, 211, 238, 0.16)'; bgCtx.lineWidth = 1.5;
      for (let dx = 0; dx < WORLD_W; dx += 56) { bgCtx.beginPath(); bgCtx.moveTo(dx, FLOOR_Y); bgCtx.lineTo(dx, WORLD_H); bgCtx.stroke(); }
      bgCtx.fillStyle = 'rgba(148, 163, 184, 0.35)';
      for (let rx = 28; rx < WORLD_W; rx += 56) { bgCtx.fillRect(rx - 2, FLOOR_Y + 6, 4, 4); }
    } else if (biomeIdx === 12) {
      // Two-tone N64 checkered grass turf strip + cobblestone courtyard apron
      for (let gx = 0; gx < WORLD_W; gx += 28) {
        bgCtx.fillStyle = (Math.floor(gx / 28) % 2 === 0) ? '#22C55E' : '#16A34A';
        bgCtx.fillRect(gx, FLOOR_Y, 28, 12);
      }
      bgCtx.fillStyle = '#57534E'; bgCtx.fillRect(0, FLOOR_Y + 12, WORLD_W, flH - 12);
      bgCtx.strokeStyle = '#292524'; bgCtx.lineWidth = 2;
      for (let cy = FLOOR_Y + 12; cy < WORLD_H; cy += 22) {
        bgCtx.beginPath(); bgCtx.moveTo(0, cy); bgCtx.lineTo(WORLD_W, cy); bgCtx.stroke();
        const off = ((Math.floor((cy - FLOOR_Y) / 22)) % 2) * 20;
        for (let cx = off; cx < WORLD_W; cx += 40) {
          bgCtx.beginPath(); bgCtx.moveTo(cx, cy); bgCtx.lineTo(cx, cy + 22); bgCtx.stroke();
        }
      }
    }

    bgCtx.strokeStyle = b.accent; bgCtx.globalAlpha = 0.86; bgCtx.lineWidth = 2.5;
    bgCtx.beginPath(); bgCtx.moveTo(0, FLOOR_Y); bgCtx.lineTo(WORLD_W, FLOOR_Y); bgCtx.stroke();
    bgCtx.globalAlpha = 1;
  }
}

/* =========================================================================
 * HOOPS, SPAWNER & ROUND SETUP
 * ========================================================================= */
function computeRimWidth() {
  let mult = 2.25;
  if (hasRiskDownside('tiny_rim')) mult *= 0.85;
  if (hasBoost('mega_rim')) mult *= 1.40;
  if (state.run.bossType === 'shrink_portals') {
    mult *= Math.max(0.74, 1 - state.run.shrinkCount * 0.065);
  }
  return mult * (BALL_R * 2);
}

function createHoop(baseX, baseY, idx = 0) {
  const rimW = computeRimWidth();
  const bbStacks = perkCount('big_backboard');
  const topExt = bbStacks * 36;
  const botExt = bbStacks * 6;
  const h = {
    idx,
    baseX, baseY, x: baseX, y: baseY,
    prevRy: baseY,
    rimW,
    rimRadius: Math.max(3.8, BALL_R * 0.23),
    rimLeftX: baseX - rimW * 0.5,
    rimRightX: baseX + rimW * 0.5,
    boardX: baseX + rimW * 0.5 + 10,
    boardTop: Math.max(4, baseY - BALL_R * 4.2 - topExt),
    boardBottom: baseY + BALL_R * 1.3 + botExt,
    netHeight: BALL_R * 3.1,
    net: new VerletNet(5, 5),
    flexOffset: 0, flexVel: 0,
    swishFlash: 0,
    shielded: false,
    twinLocked: false,
    motionTime: 0
  };
  h.net.build(h.rimLeftX + 2, h.rimRightX - 2, h.y, h.netHeight);
  return h;
}

// Target curve lives in constants.js (Tier 0) — imported & re-exported here
export { getTargetForRound };

function bossStatusLabel(baseLabel) {
  if (!state.run.bossCounter) return { text: baseLabel, dur: 2800 };
  const def = OT_BOSS_COUNTERS.find(c => c.id === state.run.bossCounter);
  return { text: def ? `${baseLabel} · ${def.name}` : baseLabel, dur: 3200 };
}

function registerFirstSightPill(toyKey, x, y) {
  const run = state.run;
  if (run.seenToys.has(toyKey)) return;
  const meta = TOY_META[toyKey];
  if (!meta || !meta.pill) return;
  run.seenToys.add(toyKey);
  run.activePills.push({ text: meta.pill, x: Math.max(66, Math.min(WORLD_W - 66, x)), y: Math.max(128, y) });
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  if (l2 === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function isBumperPosClear(cx, cy, ignoreBumper = null) {
  const { hoops, bumpers, blockers, glassPanes } = state.court;
  for (let i = 0; i < bumpers.length; i++) {
    const bp = bumpers[i];
    if (bp === ignoreBumper || bp.broken) continue;
    if (Math.hypot(cx - bp.x, cy - bp.y) < 95) return false;
  }
  for (let i = 0; i < blockers.length; i++) {
    const bl = blockers[i];
    if (bl.stunned) continue;
    const angle = bl.angle || 0;
    const axisX = -Math.sin(angle), axisY = Math.cos(angle);
    const rbx = bl.baseX !== undefined ? bl.baseX : bl.x;
    const rby = bl.baseY !== undefined ? bl.baseY : bl.y;
    const halfRail = bl.amp + bl.h * 0.5;
    if (distToSegment(cx, cy, rbx - halfRail * axisX, rby - halfRail * axisY, rbx + halfRail * axisX, rby + halfRail * axisY) < 72) {
      return false;
    }
  }
  for (let i = 0; i < glassPanes.length; i++) {
    const gp = glassPanes[i];
    if (gp.broken) continue;
    const angle = gp.angle || 0;
    const axisX = -Math.sin(angle), axisY = Math.cos(angle);
    const halfH = gp.h * 0.5;
    if (distToSegment(cx, cy, gp.x - halfH * axisX, gp.y - halfH * axisY, gp.x + halfH * axisX, gp.y + halfH * axisY) < 65) {
      return false;
    }
  }
  for (let i = 0; i < hoops.length; i++) {
    const h = hoops[i];
    if (Math.hypot(cx - h.x, cy - (h.y - 18)) < 70) return false;
  }
  return true;
}

// Helper to place a Pinball Bumper with full obstacle/rail/rim clearance
function tryPlaceBumper(x, y, r = 19) {
  const { bumpers } = state.court;
  const cx = Math.max(WORLD_W * 0.30, Math.min(WORLD_W * 0.72, x));
  const cy = Math.max(RAINMAKER_Y + 42, Math.min(FLOOR_Y - 82, y));
  if (!isBumperPosClear(cx, cy)) return false;
  bumpers.push({ x: cx, y: cy, r, pulse: 0, broken: false });
  return true;
}

export function setupRound(preserveScore = false, onStatusPill = null) {
  const run = state.run;
  const {
    hoops, bumpers, orbitBumpers, bouncePads, rings, blockers,
    glassPanes, switches, tetherPulses, lowGBubbles, portals, boostRings
  } = state.court;

  bakeBackground(run.biomeIdx);
  run.targetScore = Math.max(1, Math.round(getTargetForRound(run.roundNum) * getTargetModifierMult(true)));

  if (!preserveScore) {
    // Clamp carryover to Overkill Bank perk's actual cap ratio (30% / 50%)
    const obStacks = perkCount('overkill_bank');
    const obRatio = obStacks >= 2 ? 0.50 : 0.30;
    const maxCarry = Math.floor(run.targetScore * obRatio);
    run.roundScore = Math.min(run.carryoverPts, maxCarry);
    run.carryoverPts = 0;

    run.roundQueue = [...run.persistentRack];
    if (hasBoost('loaded_rack')) {
      for (let k = 0; k < 2; k++) run.roundQueue.push('standard');
    }

    run.shotIndexInRound = 0;
    run.shotScoredCount = 0;
    run.shotRefunded = false;
    run.roundRefunds = 0;
    run.shrinkCount = 0;
    run.activeTwinIdx = 0;
    run.lastTwinScoredIdx = -1;
    run.twinScoredThisShot = false;
    run.lastTwinHoopScoredIdx = -1;
    run.lastSpawnX = null;
    run.lastSpawnY = null;
    run.bumpersBrokenThisRound = 0;
    run.phase = 'PLAYING';
    run.activePills = [];
    state.roundSpawnedRings.length = 0;
    state.activeBalls.length = 0;
    state.nextShotTimer = 0;
  }

  hoops.length = 0;
  bumpers.length = 0;
  orbitBumpers.length = 0;
  bouncePads.length = 0;
  rings.length = 0;
  blockers.length = 0;
  glassPanes.length = 0;
  switches.length = 0;
  tetherPulses.length = 0;
  lowGBubbles.length = 0;
  portals.length = 0;
  boostRings.length = 0;
  run.windX = 0;
  run.hasBouncyCeiling = false;

  // Dynamic Hoop Placement (R1 is standard; R2+ varies height & horizontal depth)
  const rimW = computeRimWidth();
  const rightMargin = run.roundNum === 1
    ? Math.max(22, WORLD_W * 0.06)
    : Math.max(22, WORLD_W * (0.05 + Math.random() * 0.11));
  const mainHoopX = WORLD_W - rightMargin - 12 - rimW * 0.5;
  const mainHoopY = run.roundNum === 1
    ? Math.max(210, WORLD_H * 0.36)
    : Math.max(190, Math.min(FLOOR_Y - 190, WORLD_H * (0.28 + Math.random() * 0.22)));

  if (run.bossType === 'twins') {
    const h0 = createHoop(WORLD_W - Math.max(24, WORLD_W * 0.06) - 12 - rimW * 0.5, Math.max(195, WORLD_H * 0.30), 0);
    const h1 = createHoop(h0.x - WORLD_W * 0.14, Math.max(305, WORLD_H * 0.49), 1);
    h0.twinLocked = (run.activeTwinIdx !== 0);
    h1.twinLocked = (run.activeTwinIdx !== 1);
    hoops.push(h0, h1);
    if (onStatusPill) {
      const s = bossStatusLabel(run.overtime ? 'OT BOSS: TWIN RIMS' : 'FINAL BOSS: TWIN RIMS');
      onStatusPill(s.text, s.dur);
    }
  } else {
    hoops.push(createHoop(mainHoopX, mainHoopY, 0));
    if (run.bossType === 'orbit') {
      orbitBumpers.push({ angle: 0, dist: rimW * 0.72, r: 11 });
      orbitBumpers.push({ angle: Math.PI, dist: rimW * 0.72, r: 11 });
      if (onStatusPill) {
        const s = bossStatusLabel(run.overtime ? 'OT BOSS: ORBITING GUARDS' : 'FINAL BOSS: ORBITING GUARDS');
        onStatusPill(s.text, s.dur);
      }
    } else if (run.bossType === 'shrink_portals') {
      if (onStatusPill) {
        const s = bossStatusLabel(run.overtime ? 'OT BOSS: SHRINKER + PORTALS' : 'FINAL BOSS: SHRINKER + PORTALS');
        onStatusPill(s.text, s.dur);
      }
    } else if (run.bossType === 'moving') {
      if (onStatusPill) onStatusPill('COURT FINALE · MOVING HOOP', 2000);
    }
  }

  // 4-Zone Anti-Clutter Spawner: High Sky, Mid-Court, Low Floor, Rim Front
  const zones = {
    high:  { x: WORLD_W * (0.48 + Math.random() * 0.14), y: Math.max(RAINMAKER_Y + 46, mainHoopY - 68), used: false },
    mid:   { x: WORLD_W * (0.44 + Math.random() * 0.12), y: mainHoopY + 28, used: false },
    low:   { x: WORLD_W * (0.40 + Math.random() * 0.18), y: FLOOR_Y - 90, used: false },
    front: { x: hoops[0].rimLeftX - 42,                  y: mainHoopY - 8, used: false }
  };

  const claimZone = (preferred) => {
    for (let i = 0; i < preferred.length; i++) {
      const z = zones[preferred[i]];
      if (!z.used) { z.used = true; return z; }
    }
    return zones.mid;
  };

  const toys = run.activeToys;
  const rmLvl = getPlaystyleLevel('ring_master');
  const ringMult = rmLvl === 3 ? 4 : (rmLvl === 2 ? 3 : (rmLvl === 1 ? 2.5 : 2));
  const ringRad = rmLvl > 0 ? BALL_R * 2.15 : BALL_R * 1.75;
  const deadWalls = hasBossCounter('dead_walls');

  if (!deadWalls && (toys.includes('roof') || hasBoost('bouncy_roof') || hasPlaystyle('roof_shot'))) {
    run.hasBouncyCeiling = true;
    if (toys.includes('roof')) registerFirstSightPill('roof', WORLD_W * 0.5, CEILING_Y + 26);
  }
  if (toys.includes('ring')) {
    const z = claimZone(['high', 'mid']);
    rings.push({ x: z.x, y: z.y, r: ringRad, hit: false, phase: 0, mult: ringMult });
  }
  if (hasPlaystyle('ring_master') && rings.length === 0) {
    const z = claimZone(['high', 'mid']);
    rings.push({ x: z.x, y: z.y, r: ringRad, hit: false, phase: 0, mult: ringMult });
  }
  if (hasTwist('DOUBLE RINGS')) {
    rings.push({ x: WORLD_W * 0.44, y: Math.max(RAINMAKER_Y + 55, mainHoopY - 12), r: rmLvl > 0 ? ringRad : BALL_R * 1.7, hit: false, phase: 1.5, mult: ringMult });
  }
  if (toys.includes('pad') || hasTwist('BOUNCY FLOOR') || hasPlaystyle('alley_oop')) {
    const fullFloor = hasTwist('BOUNCY FLOOR') || hasPlaystyle('alley_oop');
    const px = fullFloor ? 10 : WORLD_W * 0.34;
    const pw = fullFloor ? WORLD_W - 20 : WORLD_W * 0.38;
    bouncePads.push({ x: px, w: pw, y: FLOOR_Y, pulse: 0 });
    if (toys.includes('pad')) registerFirstSightPill('pad', px + pw * 0.5, FLOOR_Y - 22);
  }
  if (toys.includes('wind') || hasTwist('STRONG WIND')) {
    const dir = (run.roundNum % 2 === 0) ? -1 : 1;
    run.windX = dir * (hasTwist('STRONG WIND') ? 235 : 195);
  }
  const rotChance = run.roundNum >= 16 ? 0.65 : (run.roundNum >= 7 ? 0.45 : 0);
  const pickObstacleAngle = () => {
    if (Math.random() >= rotChance) return 0;
    if (Math.random() < 0.5) return Math.PI / 2;
    return Math.random() < 0.5 ? Math.PI / 4 : -Math.PI / 4;
  };
  const pickBlockerSpeed = () => {
    if (run.roundNum >= 16) return 2.35 + Math.random() * 0.35;
    if (run.roundNum >= 7) return 2.0 + Math.random() * 0.35;
    return 1.75 + Math.random() * 0.20;
  };

  // Spawn glass and blockers BEFORE bumpers so bumper placement sees every rail and pane
  if (toys.includes('glass')) {
    const gAngle = pickObstacleAngle();
    let gx, gy, gw = 10, gh = 78;
    let hoopAnchor = false;
    if (gAngle === Math.PI / 2) {
      // Horizontal lid tightly above hoop — must shatter to score
      gx = hoops[0].x - 4;
      gy = hoops[0].y - 34;
      gh = hoops[0].rimW + 18;
      hoopAnchor = true;
    } else if (Math.abs(gAngle) === Math.PI / 4) {
      const variant = Math.floor(Math.random() * 3);
      if (variant === 0) {
        // Tight over-rim diagonal lid — anchored directly above hoop
        gx = Math.min(hoops[0].x - 14, hoops[0].boardX - 28);
        gy = hoops[0].y - 46;
        gh = 84;
        hoopAnchor = true;
      } else if (variant === 1) {
        // Raised front-rim diagonal in the descending shot arc — stationary
        gx = Math.min(hoops[0].rimLeftX - 26, hoops[0].boardX - 28);
        gy = Math.max(CEILING_Y + 56, hoops[0].y - 54);
        gh = 80;
        hoopAnchor = false;
      } else {
        // Out-in-front diagonal — stationary
        gx = hoops[0].rimLeftX - 78;
        gy = Math.max(CEILING_Y + 56, hoops[0].y - 34);
        gh = 82;
        hoopAnchor = false;
      }
      if (gAngle === -Math.PI / 4) {
        gx = Math.min(gx, hoops[0].boardX - 28);
      }
    } else {
      const vMode = Math.random();
      if (vMode < 0.35) {
        gx = hoops[0].rimLeftX - 28;
        gy = hoops[0].y + 8;
        gh = 76;
        hoopAnchor = false;
      } else if (vMode < 0.65) {
        gx = hoops[0].rimLeftX - 24;
        gy = hoops[0].y + 42;
        gh = 70;
        hoopAnchor = false;
      } else {
        const isMidDivider = Math.random() < 0.5 && !zones.mid.used;
        const z = claimZone(isMidDivider ? ['mid', 'front'] : ['front', 'mid']);
        gx = z.x;
        gy = z.y;
        gh = 78;
        hoopAnchor = false;
      }
    }
    const relY = hoopAnchor ? (gy - hoops[0].baseY) : 0;
    glassPanes.push({ x: gx, y: gy, w: gw, h: gh, angle: gAngle, hoopAnchor, relY, broken: false });
    registerFirstSightPill('glass', gx, gy - 50);
  }
  if (toys.includes('blocker')) {
    const bAngle = pickObstacleAngle();
    const bSpeed = pickBlockerSpeed();
    let baseX, baseY, bw = 14, bh = 64, bAmp = 78;
    let hoopAnchor = false;
    if (bAngle === Math.PI / 2) {
      // Horizontal sliding hatch directly above hoop, clamped safely clear of backboard
      bh = 62;
      bAmp = 68;
      const rightStopX = Math.min(hoops[0].x - 4, hoops[0].boardX - 6 - bh * 0.5);
      baseX = rightStopX - bAmp;
      baseY = Math.max(CEILING_Y + 32, hoops[0].y - 46);
      hoopAnchor = true;
    } else if (bAngle === Math.PI / 4) {
      // +45° (/) diagonal sweeper in front-above rim
      baseX = hoops[0].rimLeftX - 46;
      baseY = Math.max(CEILING_Y + 74, Math.min(FLOOR_Y - 108, hoops[0].y - 38));
      bh = 64;
      bAmp = 74;
      hoopAnchor = true;
    } else if (bAngle === -Math.PI / 4) {
      // -45° (\) opposite diagonal sweeper above/in front of rim
      baseX = hoops[0].rimLeftX - 42;
      baseY = Math.max(CEILING_Y + 74, Math.min(FLOOR_Y - 108, hoops[0].y - 44));
      bh = 64;
      bAmp = 68;
      hoopAnchor = true;
    } else {
      const z = claimZone(['front', 'mid']);
      baseX = z.x;
      baseY = Math.max(CEILING_Y + 96, Math.min(FLOOR_Y - 108, z.y));
      bh = 64;
      bAmp = 78;
      hoopAnchor = false;
    }
    const baseRelY = hoopAnchor ? (baseY - hoops[0].baseY) : 0;
    blockers.push({
      baseX, baseY,
      x: baseX, y: baseY,
      w: bw, h: bh,
      angle: bAngle,
      amp: bAmp,
      speed: bSpeed,
      phase: 0,
      hoopAnchor,
      baseRelY,
      stunned: false
    });
  }
  if (toys.includes('bumpers')) {
    const radii = [19, 18];
    for (let k = 0; k < radii.length; k++) {
      for (let tries = 0; tries < 16; tries++) {
        const bx = WORLD_W * (0.30 + Math.random() * 0.42);
        const by = RAINMAKER_Y + 46 + Math.random() * (FLOOR_Y - 88 - (RAINMAKER_Y + 46));
        if (tryPlaceBumper(bx, by, radii[k])) break;
      }
    }
  }
  if (toys.includes('shield')) {
    hoops[0].shielded = true;
    const z = claimZone(['high', 'mid']);
    switches.push({ x: z.x, y: z.y, r: 18, triggered: false });
    registerFirstSightPill('shield', z.x, z.y - 30);
  }
  if (toys.includes('lowg')) {
    const z = claimZone(['mid', 'high']);
    const gy = Math.min(z.y, WORLD_H * 0.60);
    lowGBubbles.push({ x: z.x, y: gy, r: 60, phase: 0 });
    registerFirstSightPill('lowg', z.x, gy - 70);
  }
  const spawnPortalPair = () => {
    const inMinX = WORLD_W * 0.28, inMaxX = WORLD_W * 0.52;
    const inMinY = WORLD_H * 0.34, inMaxY = WORLD_H * 0.56;
    const outMinX = WORLD_W * 0.54;
    const outMaxX = Math.max(outMinX, Math.min(WORLD_W * 0.78, hoops[0].rimLeftX - 42));
    const outMinY = WORLD_H * 0.20, outMaxY = WORLD_H * 0.38;

    let inX = inMinX, inY = inMaxY, outX = outMaxX, outY = outMinY;
    for (let attempt = 0; attempt < 24; attempt++) {
      const cxIn = inMinX + Math.random() * (inMaxX - inMinX);
      const cyIn = inMinY + Math.random() * (inMaxY - inMinY);
      const cxOut = outMinX + Math.random() * (outMaxX - outMinX);
      const cyOut = outMinY + Math.random() * (outMaxY - outMinY);
      if (Math.hypot(cxOut - cxIn, cyOut - cyIn) >= 110) {
        inX = cxIn; inY = cyIn; outX = cxOut; outY = cyOut;
        break;
      }
    }
    if (Math.hypot(outX - inX, outY - inY) < 110) {
      inX = inMinX;
      inY = inMaxY;
      outX = outMaxX;
      outY = outMinY;
    }
    portals.push({ x: inX, y: inY, outX, outY, r: 24, phase: 0 });
    return { inX, inY };
  };

  if (toys.includes('portals') || run.bossType === 'shrink_portals') {
    const { inX, inY } = spawnPortalPair();
    registerFirstSightPill('portals', inX, inY - 36);
  }
  if (toys.includes('boost')) {
    const z = claimZone(['mid', 'high']);
    const by = Math.min(z.y, WORLD_H * 0.60);
    // Fun-first rule: always bias Boost Ring exit arrow toward hoop/backboard!
    const aimAng = Math.atan2((hoops[0].y - 36) - by, (hoops[0].x + 12) - z.x);
    boostRings.push({ x: z.x, y: by, r: 26, angle: aimAng, pulse: 0 });
    registerFirstSightPill('boost', z.x, by - 38);
  }

  // Pinball Wizard adds spaced bumpers (Lv1/Lv2: +2, Lv3: +3; >= 95px spacing)
  const pwLvl = getPlaystyleLevel('pinball_wizard');
  const pwCount = pwLvl >= 3 ? 3 : (pwLvl > 0 ? 2 : 0);
  for (let k = 0; k < pwCount; k++) {
    for (let tries = 0; tries < 14; tries++) {
      const bx = WORLD_W * (0.34 + Math.random() * 0.34);
      const by = RAINMAKER_Y + 55 + Math.random() * (FLOOR_Y - RAINMAKER_Y - 150);
      if (tryPlaceBumper(bx, by, 17)) break;
    }
  }
}

export function pickBallSpawn(isSolvableFn = () => true) {
  const run = state.run;
  const { hoops, bumpers, boostRings, portals } = state.court;

  if (run.roundQueue.length === 0) {
    state.readyBall = null;
    return null;
  }

  const isClearOfLaunchers = (x, y) => {
    for (let i = 0; i < boostRings.length; i++) {
      const br = boostRings[i];
      if (Math.hypot(x - br.x, y - br.y) < br.r + BALL_R + 18) return false;
    }
    for (let i = 0; i < portals.length; i++) {
      const pt = portals[i];
      if (Math.hypot(x - pt.x, y - pt.y) < pt.r + BALL_R + 18) return false;
    }
    return true;
  };

  const base = run.roundQueue[0];
  const minX = WORLD_W * 0.14;
  const maxX = Math.min(WORLD_W * 0.56, hoops[0].rimLeftX - BALL_R * 4.0);
  const minY = Math.max(CEILING_Y + 70, hoops[0].y - 12);
  const maxY = Math.min(FLOOR_Y - BALL_R * 2.5, WORLD_H * 0.72);

  let sx = minX + Math.random() * Math.max(8, maxX - minX);
  let sy = minY + Math.random() * Math.max(8, maxY - minY);
  let foundFar = false;

  for (let attempt = 0; attempt < 28; attempt++) {
    const candX = minX + Math.random() * Math.max(8, maxX - minX);
    const candY = minY + Math.random() * Math.max(8, maxY - minY);
    if (!isClearOfLaunchers(candX, candY)) continue;
    const tooClose = run.lastSpawnX !== null && Math.hypot(candX - run.lastSpawnX, candY - run.lastSpawnY) < 90;
    if (tooClose) continue;
    if (!foundFar) {
      sx = candX;
      sy = candY;
      foundFar = true;
    }
    if (isSolvableFn(candX, candY, base)) {
      sx = candX;
      sy = candY;
      break;
    }
  }

  if (!isClearOfLaunchers(sx, sy) || (run.lastSpawnX !== null && Math.hypot(sx - run.lastSpawnX, sy - run.lastSpawnY) < 90)) {
    const prefX = (run.lastSpawnX !== null && run.lastSpawnX < (minX + maxX) * 0.5) ? maxX : minX;
    const prefY = (run.lastSpawnY !== null && run.lastSpawnY < (minY + maxY) * 0.5) ? maxY : minY;
    const corners = [
      [prefX, prefY],
      [prefX === maxX ? minX : maxX, prefY],
      [prefX, prefY === maxY ? minY : maxY],
      [prefX === maxX ? minX : maxX, prefY === maxY ? minY : maxY]
    ];
    let pickedCorner = null;
    for (let ci = 0; ci < corners.length; ci++) {
      const [cx, cy] = corners[ci];
      if (!isClearOfLaunchers(cx, cy)) continue;
      if (run.lastSpawnX === null || Math.hypot(cx - run.lastSpawnX, cy - run.lastSpawnY) >= 90) {
        pickedCorner = corners[ci];
        break;
      }
      if (!pickedCorner) pickedCorner = corners[ci];
    }
    if (pickedCorner) {
      sx = pickedCorner[0];
      sy = pickedCorner[1];
    } else {
      for (let extra = 0; extra < 40; extra++) {
        const cx = minX + Math.random() * Math.max(8, maxX - minX);
        const cy = minY + Math.random() * Math.max(8, maxY - minY);
        if (isClearOfLaunchers(cx, cy)) { sx = cx; sy = cy; break; }
      }
    }
  }
  run.lastSpawnX = sx;
  run.lastSpawnY = sy;

  for (let i = 0; i < bumpers.length; i++) {
    const bp = bumpers[i];
    if (!bp.broken && Math.hypot(sx - bp.x, sy - bp.y) < 110) {
      const newX = Math.min(WORLD_W * 0.68, bp.x + 48);
      if (isBumperPosClear(newX, bp.y, bp)) {
        bp.x = newX;
      }
    }
  }

  const r = (BASE_BALLS[base] && BASE_BALLS[base].radius) || BALL_R;
  state.readyBall = {
    base,
    tempGhost: false,
    tempSmasher: false,
    hitLeftWall: false,
    touchedCeiling: false,
    hitRingRefs: [],
    ringsPassed: 0,
    phasedRefs: [],
    phasedCount: 0,
    usedPortal: false,
    magnetLocked: false,
    boomerangActive: false,
    boomerangAx: 0,
    boomerangAy: 0,
    horseshoeScored: false,
    dropTriggered: false,
    hasApex: false,
    apexX: 0,
    apexY: 0,
    x: sx, y: sy,
    vx: 0, vy: 0,
    r,
    angle: 0, omega: 0,
    state: 'READY',
    aboveRimHoopIdx: -1,
    touchedRim: false,
    touchedBoard: false,
    touchedFloor: false,
    bounces: 0,
    bumperBounces: 0,
    bounceCd: 0,
    floorBounces: 0,
    flightTime: 0,
    ringMultHit: 1,
    shatteredSomething: false,
    peakY: WORLD_H,
    hasSplit: false,
    ringDropped: false,
    slamUsed: false,
    portalCd: 0,
    boostCd: 0,
    trailBuf: createTrailBuffer(),
    trailHead: 0,
    trailCount: 0,
    isLastBall: run.roundQueue.length === 1
  };
  return state.readyBall;
}

/* =========================================================================
 * OPTIMIZED RENDERER (OFFSCREEN CACHE + ZERO shadowBlur)
 * ========================================================================= */
function drawCourtBackground(ctx, dt) {
  const { bgCanvas } = state.render;
  const {
    stars, rainDrops, snowFlakes, embers, windRibbons, subwayTrain,
    petals, bubbles, sandMotes, smokePuffs, seagull, mantaRay, bobombs
  } = state.scenery;
  const run = state.run;

  ctx.drawImage(bgCanvas, 0, 0, WORLD_W, WORLD_H);

  // Glowing neon Left Wall rail (Wall Rider) or muted crimson dampener (Dead Walls)
  const deadWalls = hasBossCounter('dead_walls');
  if (hasPlaystyle('wall_rider')) {
    if (deadWalls) {
      ctx.fillStyle = 'rgba(185, 28, 28, 0.22)';
      ctx.fillRect(0, CEILING_Y, 6, FLOOR_Y - CEILING_Y);
      ctx.fillStyle = 'rgba(239, 68, 68, 0.62)';
      ctx.fillRect(0, CEILING_Y, 3, FLOOR_Y - CEILING_Y);
    } else {
      ctx.fillStyle = 'rgba(56, 189, 248, 0.20)';
      ctx.fillRect(0, CEILING_Y, 8, FLOOR_Y - CEILING_Y);
      for (let sy = CEILING_Y + 8; sy < FLOOR_Y - 12; sy += 28) {
        ctx.fillStyle = '#38BDF8';
        roundedRectPath(ctx, 0, sy, 4, 20, 2);
        ctx.fill();
      }
      ctx.fillStyle = '#1E293B';
      ctx.fillRect(0, CEILING_Y, 7, 8);
      ctx.fillRect(0, FLOOR_Y - 8, 7, 8);
    }
  }

  if (run.leftWallFlash.life > 0) {
    const a = run.leftWallFlash.life, gy = run.leftWallFlash.y;
    ctx.fillStyle = `rgba(56, 189, 248, ${a * 0.45})`;
    ctx.fillRect(0, gy - 52 * (1.3 - a * 0.3), 7, 104 * (1.3 - a * 0.3));
  }

  // Subtle ON FIRE Court Frame (left/right edge amber-orange strips, respecting Wall Rider)
  if (isOnFire()) {
    const firePulse = 0.26 + 0.16 * (0.5 + 0.5 * Math.sin(run.clock * 6));
    const leftX = hasPlaystyle('wall_rider') ? 4 : 0;
    ctx.fillStyle = `rgba(251, 146, 60, ${firePulse * 0.55})`;
    ctx.fillRect(leftX, CEILING_Y, 7, FLOOR_Y - CEILING_Y);
    ctx.fillRect(WORLD_W - 7, CEILING_Y, 7, FLOOR_Y - CEILING_Y);
    ctx.fillStyle = `rgba(253, 186, 116, ${firePulse})`;
    ctx.fillRect(leftX, CEILING_Y, 3, FLOOR_Y - CEILING_Y);
    ctx.fillRect(WORLD_W - 3, CEILING_Y, 3, FLOOR_Y - CEILING_Y);
  }

  // Bouncy Ceiling Segmented Neon Rail (with localized impact ripple)
  if (run.hasBouncyCeiling) {
    const glowA = 0.20 + run.ceilingPulse * 0.32;
    ctx.fillStyle = `rgba(45, 212, 191, ${glowA})`;
    ctx.fillRect(8, CEILING_Y - 5, WORLD_W - 16, 12);
    for (let sx = 18; sx < WORLD_W - 22; sx += 34) {
      ctx.fillStyle = run.ceilingPulse > 0.25 ? '#99F6E4' : '#2DD4BF';
      roundedRectPath(ctx, sx, CEILING_Y - 2, 26, 5, 2.5);
      ctx.fill();
    }
    ctx.fillStyle = '#334155';
    roundedRectPath(ctx, 8, CEILING_Y - 5, 10, 11, 2); ctx.fill();
    roundedRectPath(ctx, WORLD_W - 18, CEILING_Y - 5, 10, 11, 2); ctx.fill();
    if (run.ceilingPulse > 0) {
      const t = 1 - run.ceilingPulse;
      const hx = Math.max(20, Math.min(WORLD_W - 20, run.ceilingHitX || WORLD_W * 0.5));
      const span = 18 + t * 92;
      ctx.fillStyle = `rgba(153, 246, 228, ${run.ceilingPulse * 0.85})`;
      roundedRectPath(ctx, Math.max(12, hx - span), CEILING_Y - 3, Math.min(WORLD_W - 24, span * 2), 6, 3);
      ctx.fill();
    }
  } else if (deadWalls && (hasPlaystyle('roof_shot') || hasBoost('bouncy_roof') || run.activeToys.includes('roof'))) {
    ctx.save();
    ctx.strokeStyle = 'rgba(239, 68, 68, 0.6)';
    ctx.lineWidth = 2.5;
    ctx.setLineDash([8, 6]);
    ctx.beginPath(); ctx.moveTo(10, CEILING_Y); ctx.lineTo(WORLD_W - 10, CEILING_Y); ctx.stroke();
    ctx.restore();
  }

  const bi = run.biomeIdx;
  if (bi === 0 || bi === 4) {
    for (let i = 0; i < stars.length; i++) {
      const s = stars[i], tw = 0.65 + 0.35 * Math.sin(run.clock * 2 + s.p);
      ctx.fillStyle = `rgba(255,255,255,${s.a * tw})`;
      ctx.fillRect(s.x - s.r, s.y - s.r, s.r * 2, s.r * 2);
    }
  } else if (bi === 1 || bi === 7) {
    ctx.strokeStyle = bi === 7 ? 'rgba(186, 230, 253, 0.32)' : 'rgba(34, 211, 238, 0.28)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (let i = 0; i < rainDrops.length; i++) {
      const r = rainDrops[i];
      r.y += r.spd * dt; r.x -= r.spd * 0.22 * dt;
      if (r.y > FLOOR_Y) { r.y = -20; r.x = Math.random() * (WORLD_W + 100); }
      ctx.moveTo(r.x, r.y); ctx.lineTo(r.x - r.len * 0.22, r.y + r.len);
    }
    ctx.stroke();
    if (bi === 7) {
      // Subtle pulsing horizontal shimmer on neon floor-edge puddles
      const pAlpha = 0.14 + 0.14 * (0.5 + 0.5 * Math.sin(run.clock * 3.5));
      ctx.fillStyle = `rgba(244, 114, 182, ${pAlpha})`;
      ctx.fillRect(46, FLOOR_Y + 13, 84, 3);
      ctx.fillStyle = `rgba(34, 211, 238, ${pAlpha})`;
      ctx.fillRect(256, FLOOR_Y + 12, 116, 3);
    }
  } else if (bi === 2) {
    // Rotating flat-2D Ferris wheel spokes, rim & hanging gondolas
    ctx.save();
    ctx.translate(PIER_WHEEL_X, PIER_WHEEL_Y);
    const wAng = run.clock * 0.22;
    ctx.strokeStyle = '#3B2318'; ctx.lineWidth = 3.5;
    ctx.beginPath(); ctx.arc(0, 0, PIER_WHEEL_R, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.45)'; ctx.lineWidth = 1.5;
    for (let k = 0; k < 8; k++) {
      const a = wAng + (k / 8) * Math.PI * 2;
      const gx = Math.cos(a) * PIER_WHEEL_R, gy = Math.sin(a) * PIER_WHEEL_R;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(gx, gy); ctx.stroke();
      ctx.fillStyle = k % 2 === 0 ? '#FBBF24' : '#FB7185';
      roundedRectPath(ctx, gx - 4, gy, 8, 8, 2); ctx.fill();
    }
    ctx.fillStyle = '#2B1B14'; ctx.beginPath(); ctx.arc(0, 0, 6, 0, Math.PI * 2); ctx.fill();
    ctx.restore();

    // Occasional gliding flat seagull silhouette
    if (seagull.timer > 0) {
      seagull.timer -= dt;
      if (seagull.timer <= 0) { seagull.x = -36; seagull.y = 170 + Math.random() * 90; seagull.wingPhase = 0; }
    } else {
      seagull.x += seagull.vx * dt;
      seagull.wingPhase += dt * 7;
      const flap = Math.sin(seagull.wingPhase) * 5;
      ctx.strokeStyle = 'rgba(43, 27, 20, 0.72)'; ctx.lineWidth = 2.2; ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(seagull.x - 10, seagull.y + flap);
      ctx.quadraticCurveTo(seagull.x - 4, seagull.y - 4, seagull.x, seagull.y);
      ctx.quadraticCurveTo(seagull.x + 4, seagull.y - 4, seagull.x + 10, seagull.y + flap);
      ctx.stroke();
      if (seagull.x > WORLD_W + 40) seagull.timer = 4 + Math.random() * 5;
    }

    // Swaying festoon bulb string arcs
    const midY = 148 + Math.sin(run.clock * 1.6) * 7;
    ctx.strokeStyle = 'rgba(255, 235, 180, 0.32)'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(0, 118); ctx.quadraticCurveTo(WORLD_W * 0.5, midY, WORLD_W, 114); ctx.stroke();
    for (let k = 1; k <= 7; k++) {
      const t = k / 8;
      const bx = 2 * (1 - t) * t * (WORLD_W * 0.5) + t * t * WORLD_W;
      const by = (1 - t) * (1 - t) * 118 + 2 * (1 - t) * t * midY + t * t * 114;
      ctx.fillStyle = 'rgba(253, 224, 71, 0.28)'; ctx.beginPath(); ctx.arc(bx, by + 3, 9, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#FEF08A'; ctx.beginPath(); ctx.arc(bx, by + 3, 3, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = 'rgba(25, 52, 118, 0.44)';
    ctx.beginPath(); ctx.moveTo(0, FLOOR_Y);
    for (let x = 0; x <= WORLD_W; x += 26) ctx.lineTo(x, FLOOR_Y - 14 + Math.sin(x * 0.035 + run.clock * 2.6) * 4);
    ctx.lineTo(WORLD_W, FLOOR_Y); ctx.closePath(); ctx.fill();
  } else if (bi === 3 && subwayTrain.active) {
    const ty = FLOOR_Y - 76;
    ctx.fillStyle = '#0F172A'; ctx.fillRect(subwayTrain.x, ty, 320, 62);
    ctx.fillStyle = 'rgba(253, 224, 71, 0.65)';
    for (let wx = 16; wx < 300; wx += 44) ctx.fillRect(subwayTrain.x + wx, ty + 14, 28, 22);
  } else if (bi === 5) {
    // Rising cabin chimney smoke puffs
    for (let i = 0; i < smokePuffs.length; i++) {
      const sp = smokePuffs[i];
      sp.y -= sp.speed * dt;
      sp.x += Math.sin(run.clock * 1.4 + i) * 7 * dt;
      sp.r += 2.2 * dt;
      sp.alpha -= 0.045 * dt;
      if (sp.y < SNOWY_CHIMNEY_Y - 102 || sp.alpha <= 0) {
        sp.x = SNOWY_CHIMNEY_X;
        sp.y = SNOWY_CHIMNEY_Y;
        sp.r = 6;
        sp.alpha = 0.34;
      }
      ctx.fillStyle = `rgba(226, 232, 240, ${sp.alpha})`;
      ctx.beginPath(); ctx.arc(sp.x, sp.y, sp.r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = 'rgba(241, 245, 249, 0.78)';
    for (let i = 0; i < snowFlakes.length; i++) {
      const sf = snowFlakes[i];
      sf.y += sf.spd * dt;
      sf.x += Math.sin(run.clock * 1.5 + sf.phase) * 18 * dt;
      if (sf.y > FLOOR_Y) { sf.y = -8; sf.x = Math.random() * WORLD_W; }
      ctx.beginPath(); ctx.arc(sf.x, sf.y, sf.r, 0, Math.PI * 2); ctx.fill();
    }
  } else if (bi === 6) {
    for (let i = 0; i < embers.length; i++) {
      const em = embers[i];
      em.y -= em.spd * dt;
      em.x += Math.sin(run.clock * 2.5 + em.phase) * 24 * dt;
      if (em.y < 100) { em.y = FLOOR_Y - 4; em.x = Math.random() * WORLD_W; }
      ctx.fillStyle = i % 2 === 0 ? 'rgba(251, 146, 60, 0.75)' : 'rgba(253, 224, 71, 0.65)';
      ctx.beginPath(); ctx.arc(em.x, em.y, em.r, 0, Math.PI * 2); ctx.fill();
    }
  } else if (bi === 8) {
    // Red Rock drifting warm golden sand motes
    for (let i = 0; i < sandMotes.length; i++) {
      const sm = sandMotes[i];
      sm.x += sm.vx * dt; sm.y += sm.vy * dt;
      if (sm.x > WORLD_W + 6) sm.x = -6;
      if (sm.y < FLOOR_Y - 240) sm.y = FLOOR_Y - 20;
      if (sm.y > FLOOR_Y - 8) sm.y = FLOOR_Y - 220;
      ctx.fillStyle = `rgba(253, 224, 150, ${sm.alpha})`;
      ctx.beginPath(); ctx.arc(sm.x, sm.y, sm.r, 0, Math.PI * 2); ctx.fill();
    }
  } else if (bi === 9) {
    // Sakura tumbling flat pink petals
    for (let i = 0; i < petals.length; i++) {
      const pt = petals[i];
      pt.x += (pt.vx + Math.sin(run.clock * 1.6 + i) * 14) * dt;
      pt.y += pt.vy * dt;
      pt.angle += pt.vAngle * dt;
      if (pt.x < -12) pt.x = WORLD_W + 12;
      if (pt.y > FLOOR_Y) { pt.y = CEILING_Y + Math.random() * 40; pt.x = Math.random() * WORLD_W; }
      ctx.save();
      ctx.translate(pt.x, pt.y); ctx.rotate(pt.angle);
      ctx.fillStyle = pt.tint;
      ctx.beginPath(); ctx.ellipse(0, 0, pt.r, pt.r * 0.55, 0, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
  } else if (bi === 10) {
    // Emerald slow-sweeping Art Deco golden searchlight cones
    const sweep1 = Math.sin(run.clock * 0.45) * 0.34;
    const sweep2 = Math.sin(run.clock * 0.45 + 1.8) * 0.34;
    [[90, sweep1 - 0.12], [350, sweep2 + 0.12]].forEach(([bx, ang]) => {
      ctx.save();
      ctx.translate(bx, FLOOR_Y - 36); ctx.rotate(ang);
      ctx.fillStyle = 'rgba(253, 224, 71, 0.08)';
      ctx.beginPath(); ctx.moveTo(-6, 0); ctx.lineTo(6, 0); ctx.lineTo(68, -560); ctx.lineTo(-68, -560); ctx.closePath(); ctx.fill();
      ctx.restore();
    });
  } else if (bi === 11) {
    // Abyssal gliding manta ray silhouette
    if (mantaRay.timer > 0) {
      mantaRay.timer -= dt;
      if (mantaRay.timer <= 0) { mantaRay.x = -60; mantaRay.y = 260 + Math.random() * 140; }
    } else {
      mantaRay.x += mantaRay.vx * dt;
      mantaRay.flapPhase += dt * 3.0;
      const tip = Math.sin(mantaRay.flapPhase) * 8;
      ctx.fillStyle = 'rgba(2, 18, 34, 0.56)';
      ctx.beginPath();
      ctx.moveTo(mantaRay.x + 24, mantaRay.y);
      ctx.lineTo(mantaRay.x - 4, mantaRay.y - 20 + tip);
      ctx.lineTo(mantaRay.x - 16, mantaRay.y - 3);
      ctx.lineTo(mantaRay.x - 36, mantaRay.y);
      ctx.lineTo(mantaRay.x - 16, mantaRay.y + 3);
      ctx.lineTo(mantaRay.x - 4, mantaRay.y + 20 - tip);
      ctx.closePath(); ctx.fill();
      if (mantaRay.x > WORLD_W + 70) mantaRay.timer = 2.5 + Math.random() * 3.5;
    }
    // Rising crisp translucent bubbles
    for (let i = 0; i < bubbles.length; i++) {
      const bb = bubbles[i];
      bb.y -= bb.vy * dt;
      const bx = bb.x + Math.sin(run.clock * 1.8 + bb.wobble) * 7;
      if (bb.y < CEILING_Y - 10) { bb.y = FLOOR_Y - 8; bb.x = 18 + Math.random() * (WORLD_W - 36); }
      ctx.strokeStyle = 'rgba(186, 230, 253, 0.50)'; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.arc(bx, bb.y, bb.r, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = 'rgba(224, 242, 254, 0.35)';
      ctx.beginPath(); ctx.arc(bx - bb.r * 0.3, bb.y - bb.r * 0.3, bb.r * 0.28, 0, Math.PI * 2); ctx.fill();
    }
  } else if (bi === 12) {
    // Fluttering red summit flag on Bob-omb Mountain
    const flutter = Math.sin(run.clock * 6) * 2.5;
    ctx.fillStyle = '#EF4444';
    ctx.beginPath();
    ctx.moveTo(BOBOMB_POLE_X, BOBOMB_POLE_TOP_Y);
    ctx.lineTo(BOBOMB_POLE_X + 18, BOBOMB_POLE_TOP_Y + 6 + flutter);
    ctx.lineTo(BOBOMB_POLE_X, BOBOMB_POLE_TOP_Y + 12);
    ctx.closePath(); ctx.fill();

    // 3 tiny marching Bob-omb silhouettes with gold wind-up key & flickering fuse spark
    for (let i = 0; i < bobombs.length; i++) {
      const bo = bobombs[i];
      bo.x += bo.dir * bo.speed * dt;
      if (bo.x > bo.maxX) { bo.x = bo.maxX; bo.dir = -1; }
      if (bo.x < bo.minX) { bo.x = bo.minX; bo.dir = 1; }
      const bob = Math.abs(Math.sin(run.clock * 9 + bo.phase)) * 2.2;
      const by = FLOOR_Y - 7 - bob;
      // Gold wind-up key
      ctx.fillStyle = '#FACC15';
      ctx.fillRect(bo.x - bo.dir * 8, by - 2, bo.dir * 4, 4);
      // Body + feet
      ctx.fillStyle = '#0F172A';
      ctx.beginPath(); ctx.arc(bo.x, by, 6.5, 0, Math.PI * 2); ctx.fill();
      ctx.fillRect(bo.x - 4, FLOOR_Y - 3, 3, 3);
      ctx.fillRect(bo.x + 1, FLOOR_Y - 3, 3, 3);
      // Fuse spark
      if (Math.sin(run.clock * 22 + bo.phase) > -0.2) {
        ctx.fillStyle = '#FB923C';
        ctx.beginPath(); ctx.arc(bo.x, by - 9, 2.2, 0, Math.PI * 2); ctx.fill();
      }
    }
  }

  if (run.windX !== 0) {
    const dir = Math.sign(run.windX);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.26)'; ctx.lineWidth = 2; ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i < windRibbons.length; i++) {
      const wr = windRibbons[i];
      wr.x += run.windX * 1.15 * dt;
      if (dir > 0 && wr.x > WORLD_W + 80) wr.x = -80;
      if (dir < 0 && wr.x < -80) wr.x = WORLD_W + 80;
      ctx.moveTo(wr.x, wr.y);
      ctx.quadraticCurveTo(wr.x + wr.len * 0.5 * dir, wr.y + Math.sin(run.clock * 4 + wr.phase) * 9, wr.x + wr.len * dir, wr.y);
    }
    ctx.stroke();
  }
}

function drawLockRingEllipse(ctx, x, y, rx, ry, clock) {
  const pulse = 1 + Math.sin(clock * 14) * 0.09;
  ctx.save();
  ctx.strokeStyle = 'rgba(254, 249, 195, 0.92)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.ellipse(x, y, rx * pulse, ry * pulse, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function drawLockRingCircle(ctx, x, y, r, clock) {
  const pulse = 1 + Math.sin(clock * 14) * 0.09;
  ctx.save();
  ctx.strokeStyle = 'rgba(254, 249, 195, 0.92)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(x, y, r * pulse, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function drawRingList(ctx, list, color, hitSet = null, clock = 0) {
  for (let i = 0; i < list.length; i++) {
    const r = list[i];
    if (r.hit) continue;
    const ry = r.y + Math.sin(r.phase) * 4;
    const ringColor = r.color || ((r.mult >= 3) ? '#F59E0B' : color);
    const flash = r.flash > 0 ? Math.min(1, r.flash) : 0;
    const swell = 1 + flash * 0.22;
    const drawR = r.r * swell;
    ctx.save();
    ctx.globalAlpha = 0.28;
    ctx.strokeStyle = ringColor;
    ctx.lineWidth = 9;
    ctx.beginPath(); ctx.ellipse(r.x, ry, drawR * 0.45, drawR, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = ringColor;
    ctx.lineWidth = 3.2;
    ctx.beginPath(); ctx.ellipse(r.x, ry, drawR * 0.45, drawR, 0, 0, Math.PI * 2); ctx.stroke();
    if (r.persistent) {
      ctx.strokeStyle = '#FEF08A';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.ellipse(r.x, ry, drawR * 0.34, drawR * 0.84, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
    }
    if (flash > 0) {
      ctx.globalAlpha = flash * 0.9;
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 4.6;
      ctx.beginPath(); ctx.ellipse(r.x, ry, drawR * 0.45, drawR, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = '#FEF9C3';
      ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.ellipse(r.x, ry, drawR * 0.56, drawR * 1.12, 0, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.restore();
    if (hitSet && hitSet.has(r)) {
      drawLockRingEllipse(ctx, r.x, ry, drawR * 0.45 + 7, drawR + 7, clock);
    }
  }
}

function drawStarburst4(ctx, r) {
  const inner = r * 0.36;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * Math.PI * 2 - Math.PI * 0.5;
    const rad = i % 2 === 0 ? r : inner;
    if (i === 0) ctx.moveTo(Math.cos(ang) * rad, Math.sin(ang) * rad);
    else ctx.lineTo(Math.cos(ang) * rad, Math.sin(ang) * rad);
  }
  ctx.closePath();
}

function drawCourtToys(ctx, aimPreview = null) {
  const {
    hoops, bumpers, orbitBumpers, bouncePads, rings, blockers,
    glassPanes, switches, tetherPulses, lowGBubbles, portals, boostRings
  } = state.court;
  const run = state.run;
  const hits = aimPreview && aimPreview.hits ? aimPreview.hits : null;

  // Low-G Bubbles (crescent glass reflection + 3 rising flat upward chevrons)
  for (let i = 0; i < lowGBubbles.length; i++) {
    const g = lowGBubbles[i], r = g.r * (1 + Math.sin(g.phase) * 0.03);
    ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
    ctx.beginPath(); ctx.arc(g.x, g.y, r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(125, 211, 252, 0.65)'; ctx.lineWidth = 2.2; ctx.stroke();

    ctx.save();
    ctx.beginPath(); ctx.arc(g.x, g.y, r - 3, 0, Math.PI * 2); ctx.clip();
    // Flat upper-left crescent reflection
    ctx.strokeStyle = 'rgba(224, 242, 254, 0.55)'; ctx.lineWidth = 4; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.arc(g.x, g.y, r - 10, Math.PI * 1.08, Math.PI * 1.48); ctx.stroke();
    // 3 gently rising chevrons
    ctx.strokeStyle = 'rgba(186, 230, 253, 0.72)'; ctx.lineWidth = 2.6; ctx.lineJoin = 'round';
    for (let c = 0; c < 3; c++) {
      const prog = (run.clock * 0.62 + c / 3) % 1;
      const cy = g.y + r * 0.75 - prog * (r * 1.5);
      ctx.globalAlpha = Math.sin(prog * Math.PI) * 0.8;
      ctx.beginPath(); ctx.moveTo(g.x - 14, cy + 7); ctx.lineTo(g.x, cy - 5); ctx.lineTo(g.x + 14, cy + 7); ctx.stroke();
    }
    ctx.restore();
  }

  // Portals (segmented geometric iris rings + inward/outward chevrons + curved warp tether)
  for (let i = 0; i < portals.length; i++) {
    const pt = portals[i];
    const midX = (pt.x + pt.outX) * 0.5;
    const midY = Math.min(pt.y, pt.outY) - 28;
    ctx.save();
    ctx.strokeStyle = 'rgba(125, 211, 252, 0.30)';
    ctx.lineWidth = 1.8;
    ctx.setLineDash([5, 7]);
    ctx.lineDashOffset = -run.clock * 32;
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y);
    ctx.quadraticCurveTo(midX, midY, pt.outX, pt.outY);
    ctx.stroke();
    ctx.setLineDash([]);

    // Entry Portal (Cyan, inward chevrons)
    ctx.fillStyle = 'rgba(34, 211, 238, 0.20)';
    ctx.beginPath(); ctx.arc(pt.x, pt.y, pt.r + 5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(8, 51, 68, 0.72)';
    ctx.beginPath(); ctx.arc(pt.x, pt.y, pt.r - 5, 0, Math.PI * 2); ctx.fill();
    ctx.save();
    ctx.translate(pt.x, pt.y); ctx.rotate(pt.phase);
    ctx.strokeStyle = '#22D3EE'; ctx.lineWidth = 3.2; ctx.lineCap = 'round';
    for (let s = 0; s < 4; s++) {
      const a0 = (s / 4) * Math.PI * 2;
      ctx.beginPath(); ctx.arc(0, 0, pt.r, a0 + 0.16, a0 + Math.PI * 0.42); ctx.stroke();
      ctx.save(); ctx.rotate(a0);
      ctx.strokeStyle = '#A5F3FC'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(pt.r - 4, -4); ctx.lineTo(pt.r - 10, 0); ctx.lineTo(pt.r - 4, 4); ctx.stroke();
      ctx.restore();
      ctx.strokeStyle = '#22D3EE'; ctx.lineWidth = 3.2;
    }
    ctx.restore();

    // Exit Portal (Orange, outward chevrons)
    ctx.fillStyle = 'rgba(251, 146, 60, 0.20)';
    ctx.beginPath(); ctx.arc(pt.outX, pt.outY, pt.r + 5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(67, 20, 7, 0.72)';
    ctx.beginPath(); ctx.arc(pt.outX, pt.outY, pt.r - 5, 0, Math.PI * 2); ctx.fill();
    ctx.save();
    ctx.translate(pt.outX, pt.outY); ctx.rotate(-pt.phase);
    ctx.strokeStyle = '#FB923C'; ctx.lineWidth = 3.2; ctx.lineCap = 'round';
    for (let s = 0; s < 4; s++) {
      const a0 = (s / 4) * Math.PI * 2;
      ctx.beginPath(); ctx.arc(0, 0, pt.r, a0 + 0.16, a0 + Math.PI * 0.42); ctx.stroke();
      ctx.save(); ctx.rotate(a0);
      ctx.strokeStyle = '#FED7AA'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(pt.r - 10, -4); ctx.lineTo(pt.r - 4, 0); ctx.lineTo(pt.r - 10, 4); ctx.stroke();
      ctx.restore();
      ctx.strokeStyle = '#FB923C'; ctx.lineWidth = 3.2;
    }
    ctx.restore();

    if (hits && hits.portals.has(pt)) {
      drawLockRingCircle(ctx, pt.x, pt.y, pt.r + 10, run.clock);
    }
    ctx.restore();
  }

  // Boost Rings (angled gate + 2 animated neon-green chevrons sliding forward)
  for (let i = 0; i < boostRings.length; i++) {
    const br = boostRings[i];
    ctx.save();
    ctx.translate(br.x, br.y); ctx.rotate(br.angle);
    ctx.fillStyle = 'rgba(74, 222, 128, 0.16)';
    ctx.beginPath(); ctx.arc(0, 0, br.r + 5 + br.pulse * 6, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#14532D'; ctx.lineWidth = 6;
    ctx.beginPath(); ctx.arc(0, 0, br.r, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = '#4ADE80'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(0, 0, br.r, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, br.r - 2, 0, Math.PI * 2); ctx.clip();
    ctx.strokeStyle = '#BBF7D0'; ctx.lineWidth = 2.8; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (let c = 0; c < 2; c++) {
      const prog = (run.clock * 1.45 + c * 0.5) % 1;
      const cx = -18 + prog * 36;
      ctx.globalAlpha = Math.sin(prog * Math.PI);
      ctx.beginPath(); ctx.moveTo(cx - 7, -9); ctx.lineTo(cx + 3, 0); ctx.lineTo(cx - 7, 9); ctx.stroke();
    }
    ctx.restore();
    if (hits && hits.boostRings.has(br)) {
      drawLockRingCircle(ctx, br.x, br.y, br.r + 10, run.clock);
    }
  }

  // Bounce Pads (segmented neon rail + end-caps + localized impact ripple)
  for (let i = 0; i < bouncePads.length; i++) {
    const p = bouncePads[i];
    ctx.fillStyle = 'rgba(34, 211, 238, 0.18)';
    roundedRectPath(ctx, p.x - 4, p.y - 8, p.w + 8, 16, 8); ctx.fill();
    const segCount = Math.max(2, Math.floor((p.w - 16) / 28));
    const segW = (p.w - 16) / segCount;
    for (let s = 0; s < segCount; s++) {
      ctx.fillStyle = p.pulse > 0.25 ? '#A5F3FC' : '#22D3EE';
      roundedRectPath(ctx, p.x + 8 + s * segW + 2, p.y - 4, Math.max(6, segW - 4), 7, 3);
      ctx.fill();
    }
    ctx.fillStyle = '#334155';
    roundedRectPath(ctx, p.x, p.y - 6, 8, 11, 2); ctx.fill();
    roundedRectPath(ctx, p.x + p.w - 8, p.y - 6, 8, 11, 2); ctx.fill();
    if (p.pulse > 0) {
      const t = 1 - p.pulse;
      const hx = typeof p.hitX === 'number' ? Math.max(p.x + 10, Math.min(p.x + p.w - 10, p.hitX)) : (p.x + p.w * 0.5);
      const span = 14 + t * Math.min(90, p.w * 0.45);
      const left = Math.max(p.x + 6, hx - span);
      const right = Math.min(p.x + p.w - 6, hx + span);
      ctx.fillStyle = `rgba(165, 243, 252, ${p.pulse * 0.9})`;
      roundedRectPath(ctx, left, p.y - 5, Math.max(8, right - left), 5, 2.5);
      ctx.fill();
    }
  }

  drawRingList(ctx, rings, '#FACC15', hits ? hits.rings : null, run.clock);
  drawRingList(ctx, state.roundSpawnedRings, '#FEF08A', hits ? hits.rings : null, run.clock);

  // Glass Panes (rotated frosted translucent + diagonal shine bands + steel mounting clips)
  for (let i = 0; i < glassPanes.length; i++) {
    const gp = glassPanes[i];
    if (gp.broken) continue;
    const gx = -gp.w * 0.5, gy = -gp.h * 0.5;
    ctx.save();
    ctx.translate(gp.x, gp.y);
    ctx.rotate(gp.angle || 0);
    ctx.fillStyle = 'rgba(186, 230, 253, 0.26)';
    roundedRectPath(ctx, gx, gy, gp.w, gp.h, 3);
    ctx.fill();
    ctx.save();
    roundedRectPath(ctx, gx, gy, gp.w, gp.h, 3);
    ctx.clip();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.34)';
    ctx.beginPath();
    ctx.moveTo(gx - 4, gy + gp.h * 0.22); ctx.lineTo(gx + gp.w + 4, gy + gp.h * 0.08);
    ctx.lineTo(gx + gp.w + 4, gy + gp.h * 0.18); ctx.lineTo(gx - 4, gy + gp.h * 0.32);
    ctx.closePath(); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(gx - 4, gy + gp.h * 0.62); ctx.lineTo(gx + gp.w + 4, gy + gp.h * 0.48);
    ctx.lineTo(gx + gp.w + 4, gy + gp.h * 0.55); ctx.lineTo(gx - 4, gy + gp.h * 0.69);
    ctx.closePath(); ctx.fill();
    ctx.restore();
    ctx.strokeStyle = '#BAE6FD'; ctx.lineWidth = 2;
    roundedRectPath(ctx, gx, gy, gp.w, gp.h, 3); ctx.stroke();
    ctx.fillStyle = '#334155';
    roundedRectPath(ctx, gx - 2, gy - 4, gp.w + 4, 7, 2); ctx.fill();
    roundedRectPath(ctx, gx - 2, gy + gp.h - 3, gp.w + 4, 7, 2); ctx.fill();
    ctx.restore();
  }

  // Shield Switches (octagonal target button with concentric bullseye + energy beam)
  for (let i = 0; i < switches.length; i++) {
    const sw = switches[i];
    if (hoops.length > 0 && (hoops[0].shielded || tetherPulses.length > 0)) {
      ctx.save();
      ctx.strokeStyle = sw.triggered ? 'rgba(74,222,128,0.4)' : 'rgba(239,68,68,0.34)';
      ctx.lineWidth = 6; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(sw.x, sw.y); ctx.lineTo(hoops[0].x, hoops[0].y - 6); ctx.stroke();
      ctx.strokeStyle = sw.triggered ? 'rgba(74,222,128,0.9)' : 'rgba(248,113,113,0.9)';
      ctx.lineWidth = 2.2; ctx.setLineDash([7, 6]); ctx.lineDashOffset = -run.clock * 32;
      ctx.beginPath(); ctx.moveTo(sw.x, sw.y); ctx.lineTo(hoops[0].x, hoops[0].y - 6); ctx.stroke();
      ctx.restore();
    }
    ctx.save();
    ctx.translate(sw.x, sw.y);
    ctx.fillStyle = sw.triggered ? 'rgba(34,197,94,0.22)' : 'rgba(239,68,68,0.22)';
    ctx.beginPath(); ctx.arc(0, 0, sw.r + 7, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath();
    for (let k = 0; k < 8; k++) {
      const ang = (k / 8) * Math.PI * 2 + Math.PI / 8;
      if (k === 0) ctx.moveTo(Math.cos(ang) * sw.r, Math.sin(ang) * sw.r);
      else ctx.lineTo(Math.cos(ang) * sw.r, Math.sin(ang) * sw.r);
    }
    ctx.closePath();
    ctx.fillStyle = sw.triggered ? '#15803D' : '#991B1B'; ctx.fill();
    ctx.strokeStyle = sw.triggered ? '#86EFAC' : '#FCA5A5'; ctx.lineWidth = 2.2; ctx.stroke();
    ctx.fillStyle = sw.triggered ? '#22C55E' : '#EF4444';
    ctx.beginPath(); ctx.arc(0, 0, sw.r * 0.62, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath(); ctx.arc(0, 0, sw.r * 0.28, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    if (hits && hits.switches.has(sw)) {
      drawLockRingCircle(ctx, sw.x, sw.y, sw.r + 10, run.clock);
    }
  }

  for (let i = 0; i < tetherPulses.length; i++) {
    const tp = tetherPulses[i];
    const px = tp.x1 + (tp.x2 - tp.x1) * tp.t, py = tp.y1 + (tp.y2 - tp.y1) * tp.t;
    ctx.fillStyle = 'rgba(74, 222, 128, 0.4)'; ctx.beginPath(); ctx.arc(px, py, 14, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#FFFFFF'; ctx.beginPath(); ctx.arc(px, py, 6, 0, Math.PI * 2); ctx.fill();
  }

  // Pinball Bumpers (dark indigo core + cyan outer ring + 4-pt starburst emblem)
  for (let i = 0; i < bumpers.length; i++) {
    const b = bumpers[i];
    if (b.broken) continue;
    const r = b.r + b.pulse * 5;
    if (b.pulse > 0) {
      ctx.strokeStyle = `rgba(244, 114, 182, ${b.pulse * 0.85})`;
      ctx.lineWidth = 2.8;
      ctx.beginPath(); ctx.arc(b.x, b.y, r + 6 + (1 - b.pulse) * 14, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.fillStyle = b.pulse > 0.2 ? 'rgba(244,114,182,0.24)' : 'rgba(34,211,238,0.18)';
    ctx.beginPath(); ctx.arc(b.x, b.y, r + 6, 0, Math.PI * 2); ctx.fill();
    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.fillStyle = '#1E1B4B';
    ctx.strokeStyle = b.pulse > 0.2 ? '#F472B6' : '#22D3EE';
    ctx.lineWidth = 3.5;
    ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    drawStarburst4(ctx, r * 0.62);
    ctx.fillStyle = b.pulse > 0.2 ? '#FFFFFF' : '#67E8F9';
    ctx.fill();
    ctx.restore();
  }

  // Orbit Bumpers (dark core + crimson ring + starburst)
  if (orbitBumpers.length > 0 && hoops.length > 0) {
    const h0 = hoops[0];
    for (let i = 0; i < orbitBumpers.length; i++) {
      const ob = orbitBumpers[i];
      const ox = h0.x + Math.cos(ob.angle) * ob.dist, oy = h0.y + Math.sin(ob.angle) * ob.dist;
      ctx.save();
      ctx.translate(ox, oy);
      ctx.fillStyle = 'rgba(244, 63, 94, 0.22)';
      ctx.beginPath(); ctx.arc(0, 0, ob.r + 5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#1E1B4B'; ctx.strokeStyle = '#F43F5E'; ctx.lineWidth = 2.6;
      ctx.beginPath(); ctx.arc(0, 0, ob.r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      drawStarburst4(ctx, ob.r * 0.62);
      ctx.fillStyle = '#FDA4AF'; ctx.fill();
      ctx.restore();
    }
  }

  // Blockers (full-footprint dashed guide rail with end-caps + rotated floating barrier drone)
  for (let i = 0; i < blockers.length; i++) {
    const bl = blockers[i];
    if (bl.stunned) continue;
    const angle = bl.angle || 0;
    const axisX = -Math.sin(angle), axisY = Math.cos(angle);
    const perpX = Math.cos(angle), perpY = Math.sin(angle);
    const rbx = bl.baseX !== undefined ? bl.baseX : bl.x;
    const rby = (bl.hoopAnchor && hoops.length > 0)
      ? (hoops[0].y + bl.baseRelY)
      : (bl.baseY !== undefined ? bl.baseY : bl.y);
    const halfRail = bl.amp + bl.h * 0.5;
    const rx1 = rbx - halfRail * axisX, ry1 = rby - halfRail * axisY;
    const rx2 = rbx + halfRail * axisX, ry2 = rby + halfRail * axisY;
    ctx.save();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 6]);
    ctx.beginPath();
    ctx.moveTo(rx1, ry1);
    ctx.lineTo(rx2, ry2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(rx1 - 5 * perpX, ry1 - 5 * perpY);
    ctx.lineTo(rx1 + 5 * perpX, ry1 + 5 * perpY);
    ctx.moveTo(rx2 - 5 * perpX, ry2 - 5 * perpY);
    ctx.lineTo(rx2 + 5 * perpX, ry2 + 5 * perpY);
    ctx.stroke();
    ctx.restore();

    const bx = -bl.w * 0.5, by = -bl.h * 0.5;
    const thrustLen = 7 + Math.sin(run.clock * 18 + bl.phase) * 3;
    ctx.save();
    ctx.translate(bl.x, bl.y);
    ctx.rotate(angle);
    // 2 pulsing thruster cones on trailing edge
    ctx.fillStyle = 'rgba(251, 146, 60, 0.78)';
    ctx.beginPath();
    ctx.moveTo(-5, by + bl.h); ctx.lineTo(-3, by + bl.h + thrustLen); ctx.lineTo(-1, by + bl.h);
    ctx.moveTo(1, by + bl.h); ctx.lineTo(3, by + bl.h + thrustLen); ctx.lineTo(5, by + bl.h);
    ctx.closePath(); ctx.fill();

    ctx.fillStyle = '#1E293B';
    roundedRectPath(ctx, bx, by, bl.w, bl.h, 4); ctx.fill();
    ctx.save();
    roundedRectPath(ctx, bx + 1, by + 6, bl.w - 2, bl.h - 12, 2);
    ctx.clip();
    ctx.fillStyle = '#FACC15';
    ctx.fillRect(bx, by + 6, bl.w, bl.h - 12);
    ctx.fillStyle = '#111827';
    for (let y = by + 2; y < by + bl.h; y += 13) {
      ctx.beginPath();
      ctx.moveTo(bx - 2, y); ctx.lineTo(bx + bl.w + 2, y + 6);
      ctx.lineTo(bx + bl.w + 2, y + 12); ctx.lineTo(bx - 2, y + 6);
      ctx.closePath(); ctx.fill();
    }
    ctx.restore();
    ctx.strokeStyle = '#64748B'; ctx.lineWidth = 1.6;
    roundedRectPath(ctx, bx, by, bl.w, bl.h, 4); ctx.stroke();
    // Metallic end-caps
    ctx.fillStyle = '#475569';
    roundedRectPath(ctx, bx - 1.5, by - 1, bl.w + 3, 7, 2); ctx.fill();
    roundedRectPath(ctx, bx - 1.5, by + bl.h - 6, bl.w + 3, 7, 2); ctx.fill();
    ctx.restore();
  }

  for (let i = 0; i < run.activePills.length; i++) {
    const pl = run.activePills[i];
    ctx.save();
    ctx.font = '800 10px -apple-system, BlinkMacSystemFont, sans-serif';
    const tw = ctx.measureText(pl.text).width;
    ctx.fillStyle = 'rgba(11, 16, 33, 0.85)';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.lineWidth = 1;
    roundedRectPath(ctx, pl.x - tw * 0.5 - 8, pl.y - 10, tw + 16, 20, 10);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#F8FAFC'; ctx.textAlign = 'center';
    ctx.fillText(pl.text, pl.x, pl.y + 3.5);
    ctx.restore();
  }
}

function drawHoopsBack(ctx) {
  const { hoops } = state.court;
  const isBankPro = hasPlaystyle('bank_shot_pro');
  for (let i = 0; i < hoops.length; i++) {
    const h = hoops[i];
    const bh = h.boardBottom - h.boardTop;
    ctx.save();
    if (h.twinLocked) ctx.globalAlpha = 0.42;

    if (hasBossCounter('no_backboard')) {
      ctx.fillStyle = '#334155';
      ctx.fillRect(h.rimRightX, h.y + 1, WORLD_W + 4 - h.rimRightX, 5);
      ctx.fillStyle = '#475569';
      ctx.fillRect(h.rimRightX, h.y + 1, WORLD_W + 4 - h.rimRightX, 1.5);
      ctx.restore();
      continue;
    }

    // Dark angled steel support strut + wall bracket connecting backboard to WORLD_W
    ctx.strokeStyle = '#1E293B'; ctx.lineWidth = 7; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(h.boardX + 8, h.y - BALL_R * 1.1);
    ctx.lineTo(WORLD_W + 4, h.y - BALL_R * 1.1);
    ctx.moveTo(h.boardX + 8, h.y - BALL_R * 2.5);
    ctx.lineTo(WORLD_W + 4, h.y - BALL_R * 1.3);
    ctx.stroke();
    ctx.strokeStyle = '#475569'; ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(h.boardX + 8, h.y - BALL_R * 1.1 - 2);
    ctx.lineTo(WORLD_W + 4, h.y - BALL_R * 1.1 - 2);
    ctx.stroke();
    // Wall bracket plate
    ctx.fillStyle = '#334155';
    roundedRectPath(ctx, WORLD_W - 6, h.y - BALL_R * 2.2, 8, BALL_R * 2.0, 2);
    ctx.fill();

    // Translucent tempered-glass backboard
    ctx.fillStyle = 'rgba(226, 232, 240, 0.22)';
    roundedRectPath(ctx, h.boardX, h.boardTop, 9, bh, 3);
    ctx.fill();
    ctx.save();
    roundedRectPath(ctx, h.boardX, h.boardTop, 9, bh, 3);
    ctx.clip();
    // Two diagonal flat specular shine stripes anchored to h.y (no vertical squish)
    ctx.fillStyle = 'rgba(255, 255, 255, 0.34)';
    ctx.beginPath();
    ctx.moveTo(h.boardX - 2, h.y - 42); ctx.lineTo(h.boardX + 11, h.y - 54);
    ctx.lineTo(h.boardX + 11, h.y - 44); ctx.lineTo(h.boardX - 2, h.y - 32);
    ctx.closePath(); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(h.boardX - 2, h.y - 6); ctx.lineTo(h.boardX + 11, h.y - 16);
    ctx.lineTo(h.boardX + 11, h.y - 11); ctx.lineTo(h.boardX - 2, h.y - 1);
    ctx.closePath(); ctx.fill();
    ctx.restore();
    ctx.strokeStyle = '#E2E8F0'; ctx.lineWidth = 2;
    roundedRectPath(ctx, h.boardX, h.boardTop, 9, bh, 3);
    ctx.stroke();

    // Dark metal L-bracket mount beneath right rim post
    ctx.fillStyle = '#334155';
    ctx.beginPath();
    ctx.moveTo(h.rimRightX, h.y + 1);
    ctx.lineTo(h.boardX + 1, h.y + 1);
    ctx.lineTo(h.boardX + 1, h.y + 14);
    ctx.lineTo(h.boardX - 4, h.y + 14);
    ctx.lineTo(h.rimRightX, h.y + 5);
    ctx.closePath();
    ctx.fill();

    // Shooter's target box anchored to rim (bold red; crisp cyan for Bank Shot Pro)
    if (isBankPro) {
      ctx.fillStyle = 'rgba(34, 211, 238, 0.30)';
      ctx.fillRect(h.boardX - 4, h.y - 36, 10, 34);
      ctx.strokeStyle = '#22D3EE'; ctx.lineWidth = 2.2;
      ctx.strokeRect(h.boardX - 2.5, h.y - 34, 6.5, 30);
    } else {
      ctx.fillStyle = '#EF4444';
      ctx.fillRect(h.boardX - 1.5, h.y - 34, 3.5, 30);
    }
    ctx.restore();
  }
}

function drawHoopsFront(ctx) {
  const run = state.run;
  const { hoops } = state.court;
  const onFire = isOnFire();
  const isTwins = run.bossType === 'twins';

  for (let i = 0; i < hoops.length; i++) {
    const h = hoops[i], ry = h.y + h.flexOffset;
    const swishRatio = h.swishFlash > 0 ? Math.min(1, h.swishFlash / 0.28) : 0;
    ctx.save();
    if (h.twinLocked) ctx.globalAlpha = 0.42;

    const netColor = swishRatio > 0
      ? '#FEF9C3'
      : (onFire ? 'rgba(255, 224, 150, 0.94)' : 'rgba(245, 248, 255, 0.88)');
    h.net.draw(ctx, netColor);

    if (swishRatio > 0) {
      const expand = (1 - swishRatio) * 16;
      ctx.strokeStyle = `rgba(254, 249, 195, ${swishRatio * 0.9})`;
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.ellipse(h.x, ry + 2, h.rimW * 0.5 + expand, 8 + expand * 0.45, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    if (onFire || (isTwins && !h.twinLocked)) {
      ctx.strokeStyle = 'rgba(255, 185, 55, 0.34)';
      ctx.lineWidth = h.rimRadius * 4.2; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(h.rimLeftX, ry); ctx.lineTo(h.rimRightX, ry); ctx.stroke();
    }
    // Thicker orange-red rim with darker bottom bevel & bright top highlight
    const rimMain = (isTwins && !h.twinLocked) ? '#FACC15' : '#F97316';
    const rimBevel = (isTwins && !h.twinLocked) ? '#A16207' : '#C2410C';
    ctx.strokeStyle = rimBevel;
    ctx.lineWidth = h.rimRadius * 2.25; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(h.rimLeftX, ry + 1.5); ctx.lineTo(h.rimRightX, ry + 1.5); ctx.stroke();
    ctx.strokeStyle = onFire ? '#FBBF24' : rimMain;
    ctx.lineWidth = h.rimRadius * 1.95;
    ctx.beginPath(); ctx.moveTo(h.rimLeftX, ry); ctx.lineTo(h.rimRightX, ry); ctx.stroke();
    ctx.strokeStyle = '#FED7AA';
    ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(h.rimLeftX + 3, ry - 1.8); ctx.lineTo(h.rimRightX - 3, ry - 1.8); ctx.stroke();
    ctx.restore();

    if (h.shielded || h.twinLocked) {
      ctx.save();
      ctx.fillStyle = h.shielded ? 'rgba(239, 68, 68, 0.25)' : 'rgba(100, 116, 139, 0.25)';
      roundedRectPath(ctx, h.rimLeftX - 4, ry - 10, h.rimW + 8, 8, 4); ctx.fill();
      ctx.strokeStyle = h.shielded ? '#EF4444' : '#94A3B8';
      ctx.lineWidth = 4; ctx.setLineDash([7, 4]);
      ctx.beginPath(); ctx.moveTo(h.rimLeftX - 2, ry - 6); ctx.lineTo(h.rimRightX + 2, ry - 6); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = h.shielded ? '#DC2626' : '#475569';
      ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(h.x, ry - 16); ctx.lineTo(h.x + 9, ry - 10); ctx.lineTo(h.x + 7, ry - 1);
      ctx.lineTo(h.x, ry + 3); ctx.lineTo(h.x - 7, ry - 1); ctx.lineTo(h.x - 9, ry - 10);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.restore();
    }
  }
}

function getRibbonColor(b, isOnFireRun) {
  if (b.base === 'drop' && b.dropTriggered && isSuperBall('drop')) return '#F97316';
  if (b.base === 'boomerang') return isSuperBall('boomerang') ? '#FDE047' : '#F59E0B';
  if (b.base === 'straight') return isSuperBall('straight') ? '#A3E635' : '#F8FAFC';
  if (b.base === 'ring') return isSuperBall('ring') ? '#FACC15' : '#E879F9';
  if (b.base === 'magnet') return '#EF4444';
  if (isOnFireRun) return '#FB923C';
  if (b.base === 'super') return '#E879F9';
  if (b.base === 'dart') return '#22D3EE';
  if (b.base === 'split') return '#38BDF8';
  if (b.base === 'drop') return '#1D4ED8';
  if (b.base === 'ghost' || b.tempGhost) return '#C4B5FD';
  return '#F97316';
}

function drawRibbonTrail(ctx, b, outerColor) {
  if ((b.state !== 'FLYING' && b.state !== 'SCORED') || b.trailCount < 2) return;
  const startIdx = (b.trailHead - b.trailCount + TRAIL_LEN) % TRAIL_LEN;
  const n = b.trailCount + 1;
  for (let i = 0; i < b.trailCount; i++) {
    const pt = b.trailBuf[(startIdx + i) % TRAIL_LEN];
    ribX[i] = pt.x;
    ribY[i] = pt.y;
  }
  ribX[b.trailCount] = b.x;
  ribY[b.trailCount] = b.y;

  const drawPass = (maxHalfW, color, alpha) => {
    for (let i = 0; i < n; i++) {
      const prev = i > 0 ? i - 1 : 0;
      const next = i < n - 1 ? i + 1 : n - 1;
      let tx = ribX[next] - ribX[prev];
      let ty = ribY[next] - ribY[prev];
      const len = Math.hypot(tx, ty) || 1;
      const nx = -ty / len;
      const ny = tx / len;
      const t = i / (n - 1);
      const hw = 0.6 + (maxHalfW - 0.6) * (t * t);
      ribLX[i] = ribX[i] + nx * hw;
      ribLY[i] = ribY[i] + ny * hw;
      ribRX[i] = ribX[i] - nx * hw;
      ribRY[i] = ribY[i] - ny * hw;
    }
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(ribLX[0], ribLY[0]);
    for (let i = 1; i < n; i++) ctx.lineTo(ribLX[i], ribLY[i]);
    for (let i = n - 1; i >= 0; i--) ctx.lineTo(ribRX[i], ribRY[i]);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };

  const outerHalfW = b.r * 0.75;
  drawPass(outerHalfW, outerColor, 0.36);
  drawPass(outerHalfW * 0.38, '#FFFFFF', 0.44);
}

function drawSingleBall(ctx, b) {
  const run = state.run;
  const isOnFireRun = isOnFire();
  const isSuper = isSuperBall(b.base);
  const r = b.r;
  const isFlying = b.state === 'FLYING' || b.state === 'SCORED';

  drawRibbonTrail(ctx, b, getRibbonColor(b, isOnFireRun));

  ctx.save();
  ctx.translate(b.x, b.y);

  // Visual tell: Pure Sniper golden crosshair ring on non-split balls
  if (hasPlaystyle('pure_sniper') && !b.hasSplit && b.base !== 'split' && (b.state === 'READY' || b.state === 'FLYING')) {
    const cr = r + 7;
    ctx.strokeStyle = 'rgba(253, 224, 71, 0.62)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(0, 0, cr, 0, Math.PI * 2);
    ctx.moveTo(-cr - 4, 0); ctx.lineTo(-cr + 3, 0);
    ctx.moveTo(cr - 3, 0); ctx.lineTo(cr + 4, 0);
    ctx.moveTo(0, -cr - 4); ctx.lineTo(0, -cr + 3);
    ctx.moveTo(0, cr - 3); ctx.lineTo(0, cr + 4);
    ctx.stroke();
  }

  // Visual tell: Gravity Slam cyan down-chevron under airborne slam-ready ball
  if (hasPlaystyle('gravity_slam') && b.state === 'FLYING' && !b.slamUsed) {
    const cy = r + 9 + Math.sin(run.clock * 10) * 2;
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
    ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath(); ctx.moveTo(-6, cy - 3); ctx.lineTo(0, cy + 3); ctx.lineTo(6, cy - 3); ctx.stroke();
  }

  // === 1. Non-Circular Break-Out Silhouettes ===

  // Boomerang (chunky painted wooden curved boomerang) / Horseshoe (metallic-gold U)
  if (b.base === 'boomerang') {
    const spin = isFlying ? b.angle : (run.clock * 1.6);
    ctx.save();
    ctx.rotate(spin);
    if (isSuper) {
      // Metallic-gold U-shaped horseshoe scaled proportionally to r with nail holes
      ctx.lineCap = 'round';
      const hsR = r * 0.68;
      ctx.strokeStyle = '#78350F';
      ctx.lineWidth = r * 0.66;
      ctx.beginPath();
      ctx.arc(0, r * 0.05, hsR, Math.PI * 0.78, Math.PI * 0.22, false);
      ctx.stroke();
      ctx.strokeStyle = '#B45309';
      ctx.lineWidth = r * 0.52;
      ctx.beginPath();
      ctx.arc(0, r * 0.05, hsR, Math.PI * 0.78, Math.PI * 0.22, false);
      ctx.stroke();
      ctx.strokeStyle = '#FACC15';
      ctx.lineWidth = r * 0.37;
      ctx.beginPath();
      ctx.arc(0, r * 0.01, hsR, Math.PI * 0.80, Math.PI * 0.20, false);
      ctx.stroke();
      // Specular highlight arc
      ctx.strokeStyle = '#FEF9C3';
      ctx.lineWidth = r * 0.13;
      ctx.beginPath();
      ctx.arc(0, -r * 0.05, hsR, Math.PI * 1.08, Math.PI * 1.68, false);
      ctx.stroke();
      // 4 dark nail holes
      ctx.fillStyle = '#451A03';
      const nails = [Math.PI * 0.96, Math.PI * 1.28, Math.PI * 1.72, Math.PI * 2.04];
      for (let i = 0; i < nails.length; i++) {
        ctx.beginPath();
        ctx.arc(Math.cos(nails[i]) * hsR, r * 0.03 + Math.sin(nails[i]) * hsR, r * 0.095, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      // Chunky curved wooden boomerang (~1.25*r arms, ~0.46*r limb thickness, rounded wingtips)
      const p0x = -r * 0.68, p0y = -r * 0.66;
      const cpx = r * 1.04,  cpy = -r * 0.04;
      const p1x = -r * 0.58, p1y = r * 0.70;
      const woodW = r * 0.46;
      const outlineW = woodW + 4.4;

      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // Dark wood outer outline
      ctx.strokeStyle = '#92400E';
      ctx.lineWidth = outlineW;
      ctx.beginPath();
      ctx.moveTo(p0x, p0y);
      ctx.quadraticCurveTo(cpx, cpy, p1x, p1y);
      ctx.stroke();

      // Main warm painted-wood fill
      ctx.strokeStyle = '#D97706';
      ctx.lineWidth = woodW;
      ctx.beginPath();
      ctx.moveTo(p0x, p0y);
      ctx.quadraticCurveTo(cpx, cpy, p1x, p1y);
      ctx.stroke();

      // Subtle upper bevel highlight along centerline
      ctx.strokeStyle = '#F59E0B';
      ctx.lineWidth = woodW * 0.36;
      ctx.beginPath();
      ctx.moveTo(p0x + r * 0.03, p0y - r * 0.06);
      ctx.quadraticCurveTo(cpx - r * 0.05, cpy - r * 0.08, p1x + r * 0.05, p1y - r * 0.05);
      ctx.stroke();

      // Painted wingtip bands (#FEF3C7 cream + #DC2626 red-ochre) aligned to curve tangents
      const drawBand = (t, bandLen, color) => {
        const omt = 1 - t;
        const bx = omt * omt * p0x + 2 * omt * t * cpx + t * t * p1x;
        const by = omt * omt * p0y + 2 * omt * t * cpy + t * t * p1y;
        const tx = 2 * omt * (cpx - p0x) + 2 * t * (p1x - cpx);
        const ty = 2 * omt * (cpy - p0y) + 2 * t * (p1y - cpy);
        const ang = Math.atan2(ty, tx);
        ctx.save();
        ctx.translate(bx, by);
        ctx.rotate(ang);
        ctx.fillStyle = color;
        ctx.fillRect(-bandLen * 0.5, -woodW * 0.46, bandLen, woodW * 0.92);
        ctx.restore();
      };
      drawBand(0.11, r * 0.16, '#FEF3C7');
      drawBand(0.22, r * 0.14, '#DC2626');
      drawBand(0.89, r * 0.16, '#FEF3C7');
      drawBand(0.78, r * 0.14, '#DC2626');
    }
    ctx.restore();
    ctx.restore();
    return;
  }

  // Ghost Ball (wavy-tailed cartoon ghost; Phantom adds spectral flame + tiny golden crown)
  if (b.base === 'ghost' || b.tempGhost) {
    const faceAng = (isFlying && Math.hypot(b.vx, b.vy) > 40) ? Math.atan2(b.vy, b.vx) : 0;
    const tailAng = (isFlying && Math.hypot(b.vx, b.vy) > 40) ? faceAng + Math.PI : Math.PI * 0.5;
    const wave = Math.sin(run.clock * 11) * 2.2;
    ctx.save();
    ctx.globalAlpha = isSuper ? 0.88 : 0.85;
    ctx.save();
    ctx.rotate(tailAng - Math.PI * 0.5);
    // Spectral flame tail for Phantom Super
    if (isSuper) {
      ctx.fillStyle = 'rgba(34, 211, 238, 0.42)';
      ctx.beginPath();
      ctx.moveTo(-r * 0.82, r * 0.1);
      ctx.quadraticCurveTo(-r * 0.45 + wave, r * 1.38, 0, r * 1.15 - wave * 0.6);
      ctx.quadraticCurveTo(r * 0.45 + wave, r * 1.42, r * 0.82, r * 0.1);
      ctx.closePath();
      ctx.fill();
    }
    // Classic wavy ghost sheet silhouette
    ctx.fillStyle = isSuper ? 'rgba(139, 92, 246, 0.90)' : 'rgba(167, 139, 250, 0.85)';
    ctx.strokeStyle = isSuper ? '#67E8F9' : '#EDE9FE';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(0, -r * 0.10, r * 0.86, Math.PI, 0, false);
    ctx.lineTo(r * 0.86, r * 0.62);
    ctx.quadraticCurveTo(r * 0.64, r * 0.98 + wave * 0.4, r * 0.42, r * 0.62);
    ctx.quadraticCurveTo(r * 0.20, r * 0.96 - wave * 0.4, 0, r * 0.64);
    ctx.quadraticCurveTo(-r * 0.22, r * 0.98 + wave * 0.4, -r * 0.44, r * 0.62);
    ctx.quadraticCurveTo(-r * 0.66, r * 0.96 - wave * 0.4, -r * 0.86, r * 0.62);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    // Cute soft highlight on head
    ctx.fillStyle = 'rgba(255, 255, 255, 0.34)';
    ctx.beginPath(); ctx.arc(-r * 0.3, -r * 0.36, r * 0.28, 0, Math.PI * 2); ctx.fill();
    // Eyes looking toward flight direction
    const ex = Math.cos(faceAng) * 3.0;
    const ey = Math.sin(faceAng) * 2.2 - r * 0.14;
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.ellipse(ex - 4.2, ey, 3.0, 3.6, 0, 0, Math.PI * 2);
    ctx.ellipse(ex + 4.2, ey, 3.0, 3.6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = isSuper ? '#0E7490' : '#1E1B4B';
    ctx.beginPath();
    ctx.arc(ex - 3.6 + Math.cos(faceAng) * 1.1, ey + Math.sin(faceAng) * 0.8, 1.55, 0, Math.PI * 2);
    ctx.arc(ex + 4.8 + Math.cos(faceAng) * 1.1, ey + Math.sin(faceAng) * 0.8, 1.55, 0, Math.PI * 2);
    ctx.fill();
    // Tiny floating golden crown for Phantom Super
    if (isSuper) {
      const bob = Math.sin(run.clock * 7) * 1.5;
      ctx.fillStyle = '#FACC15';
      ctx.strokeStyle = '#92400E';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(-6, -r * 0.92 + bob);
      ctx.lineTo(-7, -r * 1.32 + bob);
      ctx.lineTo(-2.5, -r * 1.08 + bob);
      ctx.lineTo(0, -r * 1.40 + bob);
      ctx.lineTo(2.5, -r * 1.08 + bob);
      ctx.lineTo(7, -r * 1.32 + bob);
      ctx.lineTo(6, -r * 0.92 + bob);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
    ctx.restore();
    return;
  }

  // Dart Ball (sleek feathered dart) / Laser Dart (glowing cyan plasma needle)
  if (b.base === 'dart') {
    const ang = (isFlying && Math.hypot(b.vx, b.vy) > 40) ? Math.atan2(b.vy, b.vx) : -0.35;
    ctx.save();
    ctx.rotate(ang);
    if (isSuper) {
      // Glowing cyan plasma needle with white laser core
      ctx.fillStyle = 'rgba(34, 211, 238, 0.30)';
      ctx.beginPath();
      ctx.moveTo(r * 1.45, 0);
      ctx.lineTo(-r * 0.95, -r * 0.62);
      ctx.lineTo(-r * 0.72, 0);
      ctx.lineTo(-r * 0.95, r * 0.62);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#22D3EE';
      ctx.strokeStyle = '#0E7490';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(r * 1.35, 0);
      ctx.lineTo(r * 0.15, -r * 0.34);
      ctx.lineTo(-r * 1.12, -r * 0.56);
      ctx.lineTo(-r * 0.80, -r * 0.14);
      ctx.lineTo(-r * 1.18, 0);
      ctx.lineTo(-r * 0.80, r * 0.14);
      ctx.lineTo(-r * 1.12, r * 0.56);
      ctx.lineTo(r * 0.15, r * 0.34);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // White laser core
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 2.6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-r * 0.78, 0);
      ctx.lineTo(r * 1.05, 0);
      ctx.stroke();
    } else {
      // Tail fins
      ctx.fillStyle = '#0284C7';
      ctx.strokeStyle = '#082F49';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(-r * 0.25, -r * 0.20);
      ctx.lineTo(-r * 1.15, -r * 0.78);
      ctx.lineTo(-r * 0.85, -r * 0.16);
      ctx.closePath();
      ctx.fill(); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-r * 0.25, r * 0.20);
      ctx.lineTo(-r * 1.15, r * 0.78);
      ctx.lineTo(-r * 0.85, r * 0.16);
      ctx.closePath();
      ctx.fill(); ctx.stroke();
      // Fuselage body
      ctx.fillStyle = '#22D3EE';
      ctx.strokeStyle = '#0E7490';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(r * 1.25, 0);
      ctx.lineTo(r * 0.20, -r * 0.38);
      ctx.lineTo(-r * 0.92, -r * 0.22);
      ctx.lineTo(-r * 0.92, r * 0.22);
      ctx.lineTo(r * 0.20, r * 0.38);
      ctx.closePath();
      ctx.fill(); ctx.stroke();
      // White fuselage stripe
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(-r * 0.65, -r * 0.10, r * 1.15, r * 0.20);
    }
    ctx.restore();
    ctx.restore();
    return;
  }

  // Split Ball (2 clustered sky-blue mini-orbs, or 3 in triangle for Triple Split, inside bubble membrane)
  if (b.base === 'split' && !b.hasSplit) {
    // Outer translucent bubble membrane
    ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
    ctx.beginPath(); ctx.arc(0, 0, r + 1.5, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = isSuper ? '#FDE047' : 'rgba(186, 230, 253, 0.82)';
    ctx.lineWidth = isSuper ? 2.0 : 1.7;
    ctx.beginPath(); ctx.arc(0, 0, r + 1.5, 0, Math.PI * 2); ctx.stroke();
    // Tiny mini-orbs rotating gently inside
    const rot = run.clock * 1.4;
    const offsets = isSuper
      ? [
          { x: Math.cos(rot) * 6.2, y: Math.sin(rot) * 6.2 },
          { x: Math.cos(rot + Math.PI * 2 / 3) * 6.2, y: Math.sin(rot + Math.PI * 2 / 3) * 6.2 },
          { x: Math.cos(rot + Math.PI * 4 / 3) * 6.2, y: Math.sin(rot + Math.PI * 4 / 3) * 6.2 }
        ]
      : [
          { x: Math.cos(rot) * 5.8, y: Math.sin(rot) * 5.8 },
          { x: -Math.cos(rot) * 5.8, y: -Math.sin(rot) * 5.8 }
        ];
    const mr = isSuper ? 6.6 : 7.4;
    for (let i = 0; i < offsets.length; i++) {
      const o = offsets[i];
      ctx.fillStyle = '#38BDF8';
      ctx.strokeStyle = '#0369A1';
      ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.arc(o.x, o.y, mr, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = 'rgba(224, 242, 254, 0.65)';
      ctx.beginPath(); ctx.arc(o.x - mr * 0.3, o.y - mr * 0.3, mr * 0.34, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
    return;
  }

  // === 2. Back-Layer Accents Behind Circular Orbs ===

  // Drop Ball steel top loop & Meteor reentry fireball cone
  if (b.base === 'drop') {
    if (b.dropTriggered && isSuper) {
      // Jagged blazing orange-gold reentry fireball cone pointing straight down
      const f = Math.sin(run.clock * 28) * 3;
      ctx.fillStyle = 'rgba(239, 68, 68, 0.68)';
      ctx.beginPath();
      ctx.moveTo(-r - 7, 2);
      ctx.lineTo(-r - 3, -r - 12 - f);
      ctx.lineTo(-r * 0.45, -r - 5);
      ctx.lineTo(0, -r - 22 + f);
      ctx.lineTo(r * 0.45, -r - 5);
      ctx.lineTo(r + 3, -r - 12 + f);
      ctx.lineTo(r + 7, 2);
      ctx.lineTo(0, r + 14);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#FB923C';
      ctx.beginPath();
      ctx.moveTo(-r - 3, 2);
      ctx.lineTo(-r * 0.6, -r - 7);
      ctx.lineTo(0, -r - 14 - f * 0.5);
      ctx.lineTo(r * 0.6, -r - 7);
      ctx.lineTo(r + 3, 2);
      ctx.lineTo(0, r + 9);
      ctx.closePath();
      ctx.fill();
    }
    // Small steel top loop (plumb-bob anchor weight)
    ctx.strokeStyle = '#94A3B8';
    ctx.lineWidth = 2.8;
    ctx.beginPath(); ctx.arc(0, -r - 1.5, 4.4, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 1.0;
    ctx.beginPath(); ctx.arc(0, -r - 1.5, 5.8, 0, Math.PI * 2); ctx.stroke();
  }

  // Ring Ball: Saturn ring BACK half behind orb
  if (b.base === 'ring') {
    ctx.save();
    ctx.rotate(-0.34);
    if (isSuper) {
      ctx.strokeStyle = '#B45309'; ctx.lineWidth = 5.0;
      ctx.beginPath(); ctx.ellipse(0, 0, r * 1.56, r * 0.44, 0, Math.PI, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = '#FEF08A'; ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.ellipse(0, 0, r * 1.32, r * 0.34, 0, Math.PI, Math.PI * 2); ctx.stroke();
    } else {
      ctx.strokeStyle = '#E879F9'; ctx.lineWidth = 4.2;
      ctx.beginPath(); ctx.ellipse(0, 0, r * 1.48, r * 0.40, 0, Math.PI, Math.PI * 2); ctx.stroke();
    }
    ctx.restore();
  }

  // Magnet Ball pulsing dashed field arcs
  if (b.base === 'magnet') {
    ctx.save();
    ctx.rotate(run.clock * (b.magnetLocked ? 4.4 : 2.0));
    ctx.strokeStyle = b.magnetLocked ? '#FEF08A' : 'rgba(254, 240, 138, 0.72)';
    ctx.lineWidth = b.magnetLocked ? 3.0 : 2.0;
    ctx.setLineDash([5, 4]);
    ctx.beginPath(); ctx.arc(0, 0, r + (b.magnetLocked ? 5.5 : 4), 0.25, Math.PI - 0.25); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, r + (b.magnetLocked ? 5.5 : 4), Math.PI + 0.25, Math.PI * 2 - 0.25); ctx.stroke();
    ctx.restore();
  }

  // Electric iridescent shimmer ring for Turbo Superball
  if (b.base === 'super' && isSuper) {
    ctx.strokeStyle = '#22D3EE';
    ctx.lineWidth = 2.0;
    ctx.setLineDash([6, 4]);
    ctx.lineDashOffset = -run.clock * 36;
    ctx.beginPath(); ctx.arc(0, 0, r + 4.8, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
  }

  // Subtle crisp golden outer halo ring for SUPER circular evolutions
  if (isSuper) {
    ctx.strokeStyle = '#FDE047';
    ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.arc(0, 0, r + 2.6, 0, Math.PI * 2); ctx.stroke();
  }

  // === 3. Cel-Shaded Circular Orb Body ===
  ctx.save();
  ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.clip();

  if (b.base === 'heavy') {
    ctx.fillStyle = '#475569'; ctx.fillRect(-r, -r, r * 2, r * 2);
    ctx.fillStyle = '#1E293B';
    ctx.beginPath(); ctx.arc(r * 0.36, r * 0.38, r * 1.1, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#64748B';
    ctx.beginPath(); ctx.arc(-r * 0.28, -r * 0.28, r * 0.85, 0, Math.PI * 2); ctx.fill();
    // Diagonal metallic sheen
    ctx.fillStyle = 'rgba(226, 232, 240, 0.30)';
    ctx.beginPath();
    ctx.moveTo(-r, -r * 0.2); ctx.lineTo(-r * 0.2, -r);
    ctx.lineTo(r * 0.2, -r); ctx.lineTo(-r, r * 0.2);
    ctx.closePath(); ctx.fill();
  } else if (b.base === 'super') {
    ctx.fillStyle = '#D946EF'; ctx.fillRect(-r, -r, r * 2, r * 2);
    ctx.fillStyle = '#86198F';
    ctx.beginPath(); ctx.arc(r * 0.42, r * 0.42, r * 1.05, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#E879F9';
    ctx.beginPath(); ctx.arc(-r * 0.3, -r * 0.3, r * 0.78, 0, Math.PI * 2); ctx.fill();
  } else if (b.base === 'ring') {
    if (isSuper) {
      ctx.fillStyle = '#FACC15'; ctx.fillRect(-r, -r, r * 2, r * 2);
      ctx.fillStyle = '#B45309';
      ctx.beginPath(); ctx.arc(r * 0.42, r * 0.42, r * 1.05, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#FEF08A';
      ctx.beginPath(); ctx.arc(-r * 0.3, -r * 0.3, r * 0.72, 0, Math.PI * 2); ctx.fill();
    } else {
      ctx.fillStyle = '#E879F9'; ctx.fillRect(-r, -r, r * 2, r * 2);
      ctx.fillStyle = '#A21CAF';
      ctx.beginPath(); ctx.arc(r * 0.42, r * 0.42, r * 1.05, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#F5D0FE';
      ctx.beginPath(); ctx.arc(-r * 0.3, -r * 0.3, r * 0.72, 0, Math.PI * 2); ctx.fill();
    }
  } else if (b.base === 'split') {
    // Post-split single crisp mini-orb
    ctx.fillStyle = '#38BDF8'; ctx.fillRect(-r, -r, r * 2, r * 2);
    ctx.fillStyle = '#0284C7';
    ctx.beginPath(); ctx.arc(r * 0.42, r * 0.42, r * 1.05, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(224, 242, 254, 0.55)';
    ctx.beginPath(); ctx.arc(-r * 0.32, -r * 0.34, r * 0.52, 0, Math.PI * 2); ctx.fill();
  } else if (b.base === 'magnet') {
    // Classic Red/Blue dipole orb
    ctx.fillStyle = '#EF4444'; ctx.fillRect(-r, -r, r, r * 2);
    ctx.fillStyle = '#38BDF8'; ctx.fillRect(0, -r, r, r * 2);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.25)';
    ctx.beginPath(); ctx.arc(r * 0.42, r * 0.44, r * 1.02, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.32)';
    ctx.beginPath(); ctx.arc(-r * 0.38, -r * 0.36, r * 0.36, 0, Math.PI * 2); ctx.fill();
  } else if (b.base === 'drop') {
    // Heavy navy/steel plumb-bob anchor weight
    ctx.fillStyle = '#1E3A8A'; ctx.fillRect(-r, -r, r * 2, r * 2);
    ctx.fillStyle = '#0F172A';
    ctx.beginPath(); ctx.arc(r * 0.38, r * 0.42, r * 1.05, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(96, 165, 250, 0.28)';
    ctx.beginPath(); ctx.arc(-r * 0.34, -r * 0.34, r * 0.62, 0, Math.PI * 2); ctx.fill();
  } else if (b.base === 'straight') {
    if (isSuper) {
      // Dark-chrome plasma cue ball
      ctx.fillStyle = '#1E293B'; ctx.fillRect(-r, -r, r * 2, r * 2);
      ctx.fillStyle = '#020617';
      ctx.beginPath(); ctx.arc(r * 0.38, r * 0.40, r * 1.05, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(163, 230, 53, 0.20)';
      ctx.beginPath(); ctx.arc(-r * 0.30, -r * 0.32, r * 0.66, 0, Math.PI * 2); ctx.fill();
    } else {
      // Glossy ivory Cue Ball
      ctx.fillStyle = '#F8FAFC'; ctx.fillRect(-r, -r, r * 2, r * 2);
      ctx.fillStyle = '#CBD5E1';
      ctx.beginPath(); ctx.arc(r * 0.38, r * 0.40, r * 1.02, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath(); ctx.arc(-r * 0.30, -r * 0.34, r * 0.46, 0, Math.PI * 2); ctx.fill();
    }
  } else {
    // standard: vibrant orange basketball
    ctx.fillStyle = '#F26A1B'; ctx.fillRect(-r, -r, r * 2, r * 2);
    ctx.fillStyle = '#C2410C';
    ctx.beginPath(); ctx.arc(r * 0.42, r * 0.42, r * 1.05, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#FB923C';
    ctx.beginPath(); ctx.arc(-r * 0.3, -r * 0.3, r * 0.80, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(255, 237, 213, 0.50)';
    ctx.beginPath(); ctx.arc(-r * 0.36, -r * 0.38, r * 0.32, 0, Math.PI * 2); ctx.fill();
  }

  // === 4. Rotating Inner Motifs & Seams ===
  if (b.base === 'drop') {
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = Math.max(2.6, r * 0.16);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(-r * 0.42, -r * 0.16);
    ctx.lineTo(0, r * 0.28);
    ctx.lineTo(r * 0.42, -r * 0.16);
    ctx.stroke();
    ctx.strokeStyle = (b.dropTriggered && isSuper) ? '#FEF08A' : '#93C5FD';
    ctx.lineWidth = Math.max(1.8, r * 0.1);
    ctx.beginPath();
    ctx.moveTo(-r * 0.28, -r * 0.48);
    ctx.lineTo(0, -r * 0.18);
    ctx.lineTo(r * 0.28, -r * 0.48);
    ctx.stroke();
  } else if (b.base === 'magnet') {
    // Crisp silver equator seam (unrotated vertical split matches dipole orb)
    ctx.fillStyle = '#E2E8F0';
    ctx.fillRect(-1.6, -r, 3.2, r * 2);
    if (isSuper) {
      // Crackling electric-gold zigzag lightning across the seam
      const j = Math.sin(run.clock * 32) * 2.4;
      ctx.strokeStyle = '#FDE047';
      ctx.lineWidth = 2.2;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.85);
      ctx.lineTo(-4.5 + j, -r * 0.35);
      ctx.lineTo(4.0 - j, 0);
      ctx.lineTo(-4.0 + j, r * 0.38);
      ctx.lineTo(0, r * 0.85);
      ctx.stroke();
    }
  } else {
    ctx.rotate(b.angle);
    if (b.base === 'heavy') {
      // Riveted steel equatorial band
      ctx.fillStyle = '#334155';
      ctx.fillRect(-r, -3.5, r * 2, 7);
      ctx.strokeStyle = '#94A3B8'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(-r, -3.5); ctx.lineTo(r, -3.5); ctx.moveTo(-r, 3.5); ctx.lineTo(r, 3.5); ctx.stroke();
      ctx.fillStyle = '#CBD5E1';
      for (let k = -2; k <= 2; k++) {
        ctx.beginPath(); ctx.arc(k * 6, 0, 1.5, 0, Math.PI * 2); ctx.fill();
      }
      if (isSuper) {
        // Molten orange-gold heat cracks for Titan Iron
        ctx.strokeStyle = '#FB923C';
        ctx.lineWidth = 2.4;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-r * 0.55, -r * 0.6); ctx.lineTo(-r * 0.15, -r * 0.25); ctx.lineTo(r * 0.22, -r * 0.58);
        ctx.moveTo(-r * 0.35, r * 0.68); ctx.lineTo(r * 0.08, r * 0.30); ctx.lineTo(r * 0.56, r * 0.45);
        ctx.stroke();
        ctx.strokeStyle = '#FDE047';
        ctx.lineWidth = 1.1;
        ctx.stroke();
      }
    } else if (b.base === 'super') {
      // 90s marbled rubber swirl bands + glossy white wet-shine dot
      ctx.strokeStyle = '#22D3EE'; ctx.lineWidth = 3.2; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(0, -r * 0.72, r * 0.74, 0.25, Math.PI - 0.25); ctx.stroke();
      ctx.strokeStyle = '#67E8F9'; ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.arc(0, r * 0.76, r * 0.70, Math.PI + 0.3, Math.PI * 2 - 0.3); ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath(); ctx.arc(-r * 0.34, -r * 0.36, r * 0.18, 0, Math.PI * 2); ctx.fill();
    } else if (b.base === 'ring') {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
      ctx.beginPath(); ctx.arc(-r * 0.34, -r * 0.36, r * 0.20, 0, Math.PI * 2); ctx.fill();
    } else if (b.base === 'straight') {
      if (isSuper) {
        // Railgun glowing neon-lime core ring
        ctx.strokeStyle = '#A3E635';
        ctx.lineWidth = 3.0;
        ctx.beginPath(); ctx.arc(0, 0, r * 0.54, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = '#ECFCCB';
        ctx.beginPath(); ctx.arc(0, 0, r * 0.20, 0, Math.PI * 2); ctx.fill();
      } else {
        // 3 pro-billiards measles dots (red/lime)
        const dots = [
          { x: -r * 0.42, y: -r * 0.28, c: '#EF4444' },
          { x: r * 0.44,  y: -r * 0.14, c: '#EF4444' },
          { x: -r * 0.04, y: r * 0.46,  c: '#84CC16' }
        ];
        for (let i = 0; i < dots.length; i++) {
          ctx.fillStyle = dots[i].c;
          ctx.beginPath(); ctx.arc(dots[i].x, dots[i].y, 2.7, 0, Math.PI * 2); ctx.fill();
        }
      }
      ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.beginPath(); ctx.arc(-r * 0.36, -r * 0.38, 2.2, 0, Math.PI * 2); ctx.fill();
    } else if (b.base === 'split') {
      ctx.fillStyle = '#E0F2FE';
      ctx.beginPath(); ctx.arc(-r * 0.34, -r * 0.36, r * 0.16, 0, Math.PI * 2); ctx.fill();
    } else {
      // standard: True curved basketball seam arcs in #1E1B2E
      ctx.strokeStyle = '#1E1B2E';
      ctx.lineWidth = Math.max(1.6, r * 0.095);
      ctx.beginPath(); ctx.moveTo(-r, 0); ctx.lineTo(r, 0); ctx.stroke();
      ctx.beginPath(); ctx.arc(-r * 0.92, 0, r * 0.82, -Math.PI * 0.42, Math.PI * 0.42); ctx.stroke();
      ctx.beginPath(); ctx.arc(r * 0.92, 0, r * 0.82, Math.PI * 0.58, Math.PI * 1.42); ctx.stroke();
    }
  }
  ctx.restore();

  // Crisp outer perimeter stroke
  ctx.strokeStyle = b.base === 'heavy' ? '#1E293B' : (b.base === 'straight' && !isSuper ? '#64748B' : (b.base === 'drop' && b.dropTriggered && isSuper ? '#FEF08A' : 'rgba(15, 23, 42, 0.55)'));
  ctx.lineWidth = b.base === 'heavy' ? 2.2 : 1.5;
  ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.stroke();

  // Ring Ball: Saturn ring FRONT half in front of orb
  if (b.base === 'ring') {
    ctx.save();
    ctx.rotate(-0.34);
    if (isSuper) {
      ctx.strokeStyle = '#FACC15'; ctx.lineWidth = 4.6;
      ctx.beginPath(); ctx.ellipse(0, 0, r * 1.56, r * 0.44, 0, 0, Math.PI); ctx.stroke();
      ctx.strokeStyle = '#FEF08A'; ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.ellipse(0, 0, r * 1.32, r * 0.34, 0, 0, Math.PI); ctx.stroke();
    } else {
      ctx.strokeStyle = '#F5D0FE'; ctx.lineWidth = 4.2;
      ctx.beginPath(); ctx.ellipse(0, 0, r * 1.48, r * 0.40, 0, 0, Math.PI); ctx.stroke();
      ctx.strokeStyle = '#E879F9'; ctx.lineWidth = 2.0;
      ctx.beginPath(); ctx.ellipse(0, 0, r * 1.48, r * 0.40, 0, 0, Math.PI); ctx.stroke();
    }
    ctx.restore();
  }

  ctx.restore();
}

function drawLivingApexAim(ctx, aimPreview) {
  const input = state.input;
  const readyBall = state.readyBall;
  if (!input.active || !readyBall) return;

  const run = state.run;
  const isPower = hasBoost('power_shot');
  const pullFrac = Math.min(1, input.pullDist / MAX_PULL_PX);

  ctx.save();
  // Circular Thumb Power Gauge Arc at drag origin (r = 25)
  const gR = 25;
  ctx.strokeStyle = 'rgba(7, 11, 22, 0.58)';
  ctx.lineWidth = 4.5;
  ctx.beginPath(); ctx.arc(input.startX, input.startY, gR, 0, Math.PI * 2); ctx.stroke();
  if (pullFrac > 0.02) {
    const startAng = -Math.PI * 0.5;
    const endAng = startAng + pullFrac * Math.PI * 2;
    ctx.strokeStyle = isPower ? '#FBBF24' : (pullFrac > 0.8 ? '#FB923C' : '#F8FAFC');
    ctx.lineWidth = 3.5; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.arc(input.startX, input.startY, gR, startAng, endAng); ctx.stroke();
  }

  ctx.strokeStyle = input.valid ? (isPower ? '#F97316' : 'rgba(255,165,90,0.55)') : 'rgba(255,255,255,0.15)';
  ctx.lineWidth = isPower ? 3.2 : 2;
  ctx.setLineDash([4, 5]);
  ctx.beginPath(); ctx.moveTo(input.startX, input.startY); ctx.lineTo(input.startX - input.pullX, input.startY - input.pullY); ctx.stroke();
  ctx.setLineDash([]);

  if (input.valid && aimPreview) {
    const pts = aimPreview.points;
    for (let i = 0; i < pts.length; i++) {
      const frac = (i + 1) / Math.max(1, pts.length);
      const alpha = (1 - frac * 0.58) * 0.94;
      const rad = Math.max(1.8, 3.8 * (1 - frac * 0.48));
      ctx.globalAlpha = alpha;
      ctx.fillStyle = isPower ? '#FED7AA' : '#FFFFFF';
      ctx.strokeStyle = 'rgba(7, 11, 22, 0.65)';
      ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.arc(pts[i].x, pts[i].y, rad, 0, Math.PI * 2);
      ctx.fill(); ctx.stroke();
    }
    ctx.globalAlpha = 1;

    if (aimPreview.contacts && aimPreview.contacts.length > 0) {
      for (let i = 0; i < aimPreview.contacts.length; i++) {
        const c = aimPreview.contacts[i];
        if (c.kind === 'bounce') {
          ctx.save();
          ctx.strokeStyle = 'rgba(7, 11, 22, 0.72)';
          ctx.lineWidth = 3.4;
          ctx.beginPath(); ctx.arc(c.x, c.y, 6, 0, Math.PI * 2); ctx.stroke();
          ctx.strokeStyle = '#67E8F9';
          ctx.lineWidth = 1.9;
          ctx.beginPath(); ctx.arc(c.x, c.y, 6, 0, Math.PI * 2); ctx.stroke();
          ctx.fillStyle = '#FFFFFF';
          ctx.beginPath(); ctx.arc(c.x, c.y, 2, 0, Math.PI * 2); ctx.fill();
          ctx.restore();
        } else if (c.kind === 'smash') {
          const s = 6;
          ctx.save();
          ctx.translate(c.x, c.y);
          ctx.lineCap = 'round';
          ctx.strokeStyle = 'rgba(7, 11, 22, 0.8)';
          ctx.lineWidth = 4.2;
          ctx.beginPath();
          ctx.moveTo(-s, -s); ctx.lineTo(s, s);
          ctx.moveTo(s, -s); ctx.lineTo(-s, s);
          ctx.stroke();
          ctx.strokeStyle = '#FDE047';
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.moveTo(-s, -s); ctx.lineTo(s, s);
          ctx.moveTo(s, -s); ctx.lineTo(-s, s);
          ctx.stroke();
          ctx.restore();
        } else if (c.kind === 'phase') {
          ctx.save();
          ctx.strokeStyle = 'rgba(196, 181, 253, 0.9)';
          ctx.lineWidth = 2;
          ctx.setLineDash([3, 3]);
          ctx.beginPath(); ctx.arc(c.x, c.y, 7, 0, Math.PI * 2); ctx.stroke();
          ctx.setLineDash([]);
          ctx.restore();
        } else if (c.kind === 'stop') {
          ctx.save();
          ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
          ctx.strokeStyle = 'rgba(251, 191, 36, 0.85)';
          ctx.lineWidth = 1.6;
          ctx.beginPath(); ctx.arc(c.x, c.y, 3.5, 0, Math.PI * 2);
          ctx.fill(); ctx.stroke();
          ctx.restore();
        }
      }
    }

    if (aimPreview.apex) {
      const ap = aimPreview.apex;
      const inRain = hasPlaystyle('rainmaker') && ap.y <= RAINMAKER_Y;
      const s = 7 + Math.sin(run.clock * 8) * 1.5;

      if (readyBall.base === 'ring') {
        ctx.strokeStyle = 'rgba(250, 204, 21, 0.78)'; ctx.lineWidth = 2.2;
        ctx.beginPath(); ctx.ellipse(ap.x, ap.y, BALL_R * 0.7, BALL_R * 1.4, 0, 0, Math.PI * 2); ctx.stroke();
      }

      ctx.save();
      ctx.translate(ap.x, ap.y); ctx.rotate(Math.PI * 0.25);
      if (inRain) {
        ctx.fillStyle = 'rgba(250, 204, 21, 0.38)';
        ctx.fillRect(-(s + 6) * 0.5, -(s + 6) * 0.5, s + 6, s + 6);
      }
      ctx.strokeStyle = 'rgba(7, 11, 22, 0.65)'; ctx.lineWidth = 1.5;
      ctx.fillStyle = inRain ? '#FDE047' : '#FFFFFF';
      ctx.fillRect(-s * 0.5, -s * 0.5, s, s);
      ctx.strokeRect(-s * 0.5, -s * 0.5, s, s);
      ctx.restore();

      if (readyBall.base === 'drop') {
        const isLong = hasPerk('long_sight');
        let endY = ap.y + 70;
        if (isLong && pts.length > 0) {
          const lastPt = pts[pts.length - 1];
          if (lastPt.y > ap.y) endY = lastPt.y;
        }
        ctx.save();
        ctx.strokeStyle = isSuperBall('drop') ? '#F97316' : '#38BDF8';
        ctx.lineWidth = 2.4;
        ctx.setLineDash([5, 5]);
        ctx.beginPath(); ctx.moveTo(ap.x, ap.y); ctx.lineTo(ap.x, endY); ctx.stroke();
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(ap.x - 6, endY - 7); ctx.lineTo(ap.x, endY + 2); ctx.lineTo(ap.x + 6, endY - 7);
        ctx.stroke();
        ctx.restore();
      }

      if (readyBall.base === 'magnet') {
        const hoops = state.court.hoops;
        const targetHoop = hoops.find(h => !h.twinLocked && !h.shielded) || hoops[0];
        ctx.save();
        ctx.strokeStyle = '#FDE047';
        ctx.lineWidth = 2.4;
        ctx.beginPath(); ctx.arc(ap.x, ap.y, 12 + Math.sin(run.clock * 8) * 1.5, 0, Math.PI * 2); ctx.stroke();
        if (!hasPerk('long_sight') && targetHoop) {
          const tx = targetHoop.x, ty = targetHoop.y - 6;
          const dx = tx - ap.x, dy = ty - ap.y;
          const d = Math.hypot(dx, dy) || 1;
          const len = Math.min(72, d * 0.48);
          const ex = ap.x + (dx / d) * len;
          const ey = ap.y + (dy / d) * len;
          const cx = (ap.x + ex) * 0.5 + (dy / d) * 10;
          const cy = (ap.y + ey) * 0.5 - (dx / d) * 10;
          ctx.strokeStyle = 'rgba(253, 224, 71, 0.85)';
          ctx.lineWidth = 2.2;
          ctx.setLineDash([4, 5]);
          ctx.beginPath(); ctx.moveTo(ap.x, ap.y); ctx.quadraticCurveTo(cx, cy, ex, ey); ctx.stroke();
          ctx.setLineDash([]);
        }
        ctx.restore();
      }

      if (readyBall.base === 'split') {
        const isTripleSplit = isSuperBall('split');
        const gBase = 1.0;
        const g = GRAVITY * gBase * (hasTwist('LOW-G') ? 0.72 : 1.0) * (hasBossCounter('heavy_air') ? 1.25 : 1.0);
        const wind = run.windX;
        for (let k = 1; k <= 5; k++) {
          const dtF = k * 0.055;
          const fx1 = ap.x + ap.vx * 1.12 * dtF + 0.5 * wind * dtF * dtF;
          const fy1 = ap.y + 0.5 * g * dtF * dtF;
          const fx2 = ap.x + ap.vx * 0.84 * dtF + 0.5 * wind * dtF * dtF;
          const fy2 = ap.y + 75 * dtF + 0.5 * g * dtF * dtF;
          ctx.fillStyle = `rgba(56, 189, 248, ${0.85 - k * 0.14})`;
          ctx.beginPath(); ctx.arc(fx1, fy1, 2.8, 0, Math.PI * 2); ctx.arc(fx2, fy2, 2.8, 0, Math.PI * 2);
          if (isTripleSplit) {
            const fx3 = ap.x + ap.vx * 0.98 * dtF + 0.5 * wind * dtF * dtF;
            const fy3 = ap.y - 45 * dtF + 0.5 * g * dtF * dtF;
            ctx.arc(fx3, fy3, 2.8, 0, Math.PI * 2);
          }
          ctx.fill();
        }
      }
    }
  }
  ctx.restore();
}

function drawRackAndCrowd(ctx, dt) {
  const { crowd } = state.scenery;
  const run = state.run;

  if (run.crowdHype > 0) run.crowdHype = Math.max(0, run.crowdHype - dt * 1.1);

  ctx.fillStyle = 'rgba(6, 9, 18, 0.86)';
  for (let i = 0; i < crowd.length; i++) {
    const c = crowd[i];
    const jump = run.crowdHype > 0 ? Math.abs(Math.sin(run.clock * 14 + c.phase)) * 12 * run.crowdHype : 0;
    const cy = WORLD_H - 8 - jump;
    ctx.beginPath(); ctx.arc(c.x, cy - c.r * 1.1, c.r * 0.72, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(c.x, cy + 4, c.r * 1.35, Math.PI, 0); ctx.fill();
  }

  const startX = 24;
  const rackY = FLOOR_Y + 52;
  const maxShow = Math.min(run.roundQueue.length, 11);
  for (let i = 0; i < maxShow; i++) {
    const ballId = run.roundQueue[i];
    const bDef = BASE_BALLS[ballId];
    const sizeRatio = (bDef.radius || BALL_R) / BALL_R;
    const r = (i === 0 ? 10.5 : 8.5) * sizeRatio;
    const bx = startX + i * 24;
    const jiggle = ballId === 'super' ? Math.abs(Math.sin(run.clock * 6 + i)) * 3.5 : 0;

    if (isSuperBall(ballId)) {
      ctx.strokeStyle = '#FDE047';
      ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.arc(bx, rackY - jiggle, r + 2.6, 0, Math.PI * 2); ctx.stroke();
    }

    ctx.fillStyle = bDef.color;
    ctx.beginPath(); ctx.arc(bx, rackY - jiggle, r, 0, Math.PI * 2); ctx.fill();
    if (i === 0) { ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 2; ctx.stroke(); }
  }

  // Active Loaded-Ball Pill in top-left of floor apron (zero shadowBlur)
  if (state.readyBall && run.phase === 'PLAYING') {
    const rb = state.readyBall;
    const bDef = BASE_BALLS[rb.base];
    const isSuper = isSuperBall(rb.base);
    const displayName = (isSuper && bDef.superName) ? bDef.superName : bDef.name;
    const leftCount = run.roundQueue.length;
    const label = `${displayName.toUpperCase()} · ${leftCount} LEFT`;

    ctx.save();
    ctx.globalAlpha = state.input.active ? 0.24 : 1;
    ctx.font = '800 10.5px -apple-system, BlinkMacSystemFont, sans-serif';
    const textW = ctx.measureText(label).width;
    const pillX = 14;
    const pillY = FLOOR_Y + 10;
    const pillH = 20;
    const pillW = 8 + 10 + 6 + textW + 10;

    ctx.fillStyle = 'rgba(11, 16, 33, 0.88)';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = 1;
    roundedRectPath(ctx, pillX, pillY, pillW, pillH, 10);
    ctx.fill();
    ctx.stroke();

    const dotX = pillX + 13;
    const dotY = pillY + pillH * 0.5;
    if (isSuper) {
      ctx.strokeStyle = '#FDE047';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(dotX, dotY, 6.8, 0, Math.PI * 2);
      ctx.stroke();
    }
    const dotR = 5 * ((bDef.radius || BALL_R) / BALL_R);
    ctx.fillStyle = bDef.color;
    ctx.beginPath();
    ctx.arc(dotX, dotY, dotR, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#F8FAFC';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, pillX + 24, dotY + 0.5);
    ctx.restore();
  }
}

function drawOnboardingHint(ctx) {
  const run = state.run;
  if (run.hasShotOnce || state.input.active || run.phase !== 'PLAYING' || !state.readyBall) return;
  const pulse = (Math.sin(run.clock * 3.2) + 1) * 0.5;
  const bx = WORLD_W * 0.58, by = FLOOR_Y - 62, off = pulse * 32;
  ctx.save();
  ctx.globalAlpha = 0.82; ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 2;
  ctx.setLineDash([4, 4]);
  ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx - off * 0.75, by + off); ctx.stroke();
  ctx.setLineDash([]);
  ctx.beginPath(); ctx.arc(bx - off * 0.75, by + off, 7, 0, Math.PI * 2); ctx.stroke();
  ctx.font = '700 11px -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.textAlign = 'center'; ctx.fillStyle = 'rgba(255,255,255,0.88)';
  ctx.fillText('DRAG BACK ANYWHERE TO SHOOT', bx, FLOOR_Y - 16);
  ctx.restore();
}

function updateAndDrawJuice(ctx, dt) {
  const { particlePool, callouts, shockwaves } = state.pools;
  const run = state.run;

  for (let i = shockwaves.length - 1; i >= 0; i--) {
    const sw = shockwaves[i];
    sw.life -= dt;
    if (sw.life <= 0) { shockwaves.splice(i, 1); continue; }
    const t = 1 - sw.life / sw.maxLife;
    ctx.strokeStyle = sw.color; ctx.globalAlpha = 1 - t; ctx.lineWidth = 3.2 * (1 - t);
    ctx.beginPath(); ctx.arc(sw.x, sw.y, sw.r + (sw.maxR - sw.r) * t, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // Pre-allocated particle shapes: 'circle', 'shard' (glass triangles), 'spark' (velocity streaks)
  for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
    const p = particlePool[i];
    if (!p.active) continue;
    p.life -= dt;
    if (p.life <= 0) { p.active = false; continue; }
    p.vy += GRAVITY * 0.35 * dt;
    p.x += p.vx * dt; p.y += p.vy * dt;
    const a = p.life / p.maxLife;
    ctx.globalAlpha = a;
    ctx.fillStyle = p.color;
    if (p.shape === 'shard') {
      const sz = p.r * (0.65 + a * 0.55);
      ctx.save();
      ctx.translate(p.x, p.y); ctx.rotate(p.angle);
      ctx.beginPath();
      ctx.moveTo(sz * 1.4, 0);
      ctx.lineTo(-sz * 0.9, -sz * 0.62);
      ctx.lineTo(-sz * 0.4, sz * 0.85);
      ctx.closePath(); ctx.fill();
      ctx.restore();
    } else if (p.shape === 'spark') {
      const ang = Math.atan2(p.vy, p.vx);
      const len = Math.max(4, Math.min(18, Math.hypot(p.vx, p.vy) * 0.045));
      ctx.save();
      ctx.translate(p.x, p.y); ctx.rotate(ang);
      roundedRectPath(ctx, -len * 0.5, -1.5, len, 3, 1.5);
      ctx.fill();
      ctx.restore();
    } else {
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r * a, 0, Math.PI * 2); ctx.fill();
    }
  }
  ctx.globalAlpha = 1;

  // 2-tier arcade callouts: 'hero' (scale bounce), 'pill' (dark rounded badge), 'text'
  for (let i = callouts.length - 1; i >= 0; i--) {
    const c = callouts[i];
    if (c.delay > 0) { c.delay -= dt; continue; }
    c.life -= dt;
    if (c.life <= 0) { callouts.splice(i, 1); continue; }
    const prog = 1 - c.life / c.maxLife;
    c.y -= (c.style === 'pill' ? 18 : 26) * dt;
    const a = prog < 0.72 ? 1 : (1 - prog) / 0.28;
    ctx.save();
    ctx.globalAlpha = Math.max(0, a);

    if (c.style === 'pill') {
      const pop = prog < 0.14 ? (0.75 + (prog / 0.14) * 0.30) : (prog < 0.24 ? (1.05 - ((prog - 0.14) / 0.10) * 0.05) : 1);
      ctx.translate(c.x, c.y); ctx.scale(pop, pop);
      ctx.font = '900 10.5px -apple-system, BlinkMacSystemFont, sans-serif';
      const label = c.text.toUpperCase();
      const tw = ctx.measureText(label).width;
      const pw = tw + 14;
      const ph = 18;
      ctx.fillStyle = 'rgba(7, 11, 22, 0.90)';
      ctx.strokeStyle = c.color;
      ctx.lineWidth = 1.6;
      roundedRectPath(ctx, -pw * 0.5, -ph * 0.5, pw, ph, 9);
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = c.color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, 0, 0.5);
    } else if (c.style === 'hero') {
      const pop = prog < 0.15 ? (0.62 + (prog / 0.15) * 0.62) : (prog < 0.28 ? (1.24 - ((prog - 0.15) / 0.13) * 0.24) : 1);
      ctx.translate(c.x, c.y); ctx.scale(pop, pop);
      ctx.font = `900 ${Math.round(24 * c.scale)}px -apple-system, BlinkMacSystemFont, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.strokeStyle = 'rgba(7, 11, 22, 0.94)'; ctx.lineWidth = 5;
      ctx.strokeText(c.text, 0, 0);
      ctx.fillStyle = c.color; ctx.fillText(c.text, 0, 0);
    } else {
      ctx.font = `900 ${Math.round(18 * c.scale)}px -apple-system, BlinkMacSystemFont, sans-serif`;
      ctx.textAlign = 'center';
      ctx.strokeStyle = 'rgba(11, 16, 33, 0.9)'; ctx.lineWidth = 4;
      ctx.strokeText(c.text, c.x, c.y);
      ctx.fillStyle = c.color; ctx.fillText(c.text, c.x, c.y);
    }
    ctx.restore();
  }

  if (run.missFlash > 0) {
    run.missFlash = Math.max(0, run.missFlash - dt);
    ctx.fillStyle = `rgba(239, 68, 68, ${(run.missFlash / 0.24) * 0.22})`;
    ctx.fillRect(0, 0, WORLD_W, WORLD_H);
  }
}

export function drawCourt(dt, aimPreview = null) {
  const ctx = state.render.ctx;
  if (!ctx) return;
  drawCourtBackground(ctx, dt);
  drawCourtToys(ctx, aimPreview);
  drawHoopsBack(ctx);
}

export function drawBallsAndEffects(dt, aimPreview = null) {
  const ctx = state.render.ctx;
  if (!ctx) return;
  if (state.readyBall) drawSingleBall(ctx, state.readyBall);
  for (let i = 0; i < state.activeBalls.length; i++) drawSingleBall(ctx, state.activeBalls[i]);
  drawHoopsFront(ctx);
  drawLivingApexAim(ctx, aimPreview);
  drawRackAndCrowd(ctx, dt);
  drawOnboardingHint(ctx);
  updateAndDrawJuice(ctx, dt);
}
