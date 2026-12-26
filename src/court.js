/* =========================================================================
 * TIER 1 DOMAIN MODULE — Court generation, cached biomes & Canvas rendering
 * Imports ONLY: constants.js, state.js (ZERO horizontal imports)
 * ========================================================================= */
import {
  BASE_BALLS,
  BALL_UPGRADES,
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
  PARTICLE_POOL_SIZE,
  TRAIL_LEN,
  getTargetForRound
} from './constants.js';
import { state, getPlaystyleLevel, hasPlaystyle, isOnFire, hasBossCounter } from './state.js';

function perkCount(id) { return state.run.perks[id] || 0; }
function hasPerk(id) { return perkCount(id) > 0; }
function hasRiskDownside(id) { return hasPerk(id) && !state.run.cleansedRisks[id]; }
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
export function initBiomeDeck() {
  state.run.biomeIdx = 0;
  state.run.biomeBag = [1, 2, 3, 4, 5, 6, 7].sort(() => Math.random() - 0.5);
}

export function drawBiomeFromBag(excludeIdx = -1) {
  const run = state.run;
  if (run.biomeBag.length === 0) {
    run.biomeBag = [0, 1, 2, 3, 4, 5, 6, 7].sort(() => Math.random() - 0.5);
    if (run.biomeBag[0] === run.biomeIdx) {
      const swap = run.biomeBag[0];
      run.biomeBag[0] = run.biomeBag[7];
      run.biomeBag[7] = swap;
    }
  }
  let pickIdx = run.biomeBag.findIndex(b => b !== excludeIdx && b !== run.biomeIdx);
  if (pickIdx === -1) pickIdx = 0;
  return run.biomeBag.splice(pickIdx, 1)[0];
}

export function initScenery() {
  const { stars, buildings, rainDrops, snowFlakes, embers, windRibbons, crowd } = state.scenery;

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
}

// Pre-renders static biome art onto state.render.bgCanvas ONCE per round/resize
export function bakeBackground(biomeIdx = state.run.biomeIdx) {
  const { bgCanvas, bgCtx } = state.render;
  if (!bgCanvas || !bgCtx) return;

  const { scale, dpr } = state.view;
  const bgScale = Math.max(1, Math.min((scale || 1) * (dpr || 1), 2.5));
  const { buildings } = state.scenery;
  const b = BIOMES[biomeIdx];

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
    const sunGlow = bgCtx.createRadialGradient(WORLD_W * 0.3, FLOOR_Y - 20, 10, WORLD_W * 0.3, FLOOR_Y - 20, WORLD_W * 0.7);
    sunGlow.addColorStop(0, 'rgba(255, 165, 85, 0.34)');
    sunGlow.addColorStop(1, 'rgba(255, 165, 85, 0)');
    bgCtx.fillStyle = sunGlow;
    bgCtx.fillRect(0, FLOOR_Y - WORLD_W * 0.72, WORLD_W, WORLD_W * 0.72);

    bgCtx.fillStyle = '#111426';
    for (let i = 0; i < buildings.length; i++) {
      const bl = buildings[i], by = FLOOR_Y - bl.h;
      bgCtx.fillRect(bl.x, by, bl.w, bl.h);
      for (let j = 0; j < bl.wins.length; j++) {
        const w = bl.wins[j];
        bgCtx.fillStyle = w.warm ? 'rgba(255,196,112,0.36)' : 'rgba(160,200,255,0.22)';
        bgCtx.fillRect(bl.x + w.rx, by + w.ry, 4, 6);
      }
      bgCtx.fillStyle = '#111426';
    }
    [WORLD_W * 0.14, WORLD_W * 0.56].forEach((lx) => {
      bgCtx.strokeStyle = '#1E2438'; bgCtx.lineWidth = 4;
      bgCtx.beginPath(); bgCtx.moveTo(lx, FLOOR_Y); bgCtx.lineTo(lx, FLOOR_Y - 118); bgCtx.lineTo(lx + 16, FLOOR_Y - 124); bgCtx.stroke();
      const halo = bgCtx.createRadialGradient(lx + 16, FLOOR_Y - 120, 2, lx + 16, FLOOR_Y - 120, 40);
      halo.addColorStop(0, 'rgba(255,225,150,0.52)'); halo.addColorStop(1, 'rgba(255,180,80,0)');
      bgCtx.fillStyle = halo; bgCtx.beginPath(); bgCtx.arc(lx + 16, FLOOR_Y - 120, 40, 0, Math.PI * 2); bgCtx.fill();
    });
    const fh = Math.min(66, WORLD_H * 0.08), fTop = FLOOR_Y - fh;
    bgCtx.strokeStyle = 'rgba(255,255,255,0.11)'; bgCtx.lineWidth = 1;
    bgCtx.beginPath();
    for (let x = -fh; x < WORLD_W + fh; x += 14) {
      bgCtx.moveTo(x, FLOOR_Y); bgCtx.lineTo(x + fh, fTop);
      bgCtx.moveTo(x + fh, FLOOR_Y); bgCtx.lineTo(x, fTop);
    }
    bgCtx.stroke();
    bgCtx.strokeStyle = 'rgba(255,255,255,0.2)'; bgCtx.lineWidth = 2;
    bgCtx.beginPath(); bgCtx.moveTo(0, fTop); bgCtx.lineTo(WORLD_W, fTop); bgCtx.stroke();

  } else if (biomeIdx === 1) {
    const horY = FLOOR_Y - 128;
    const ng = bgCtx.createLinearGradient(0, horY - 40, 0, FLOOR_Y);
    ng.addColorStop(0, 'rgba(217,70,239,0)'); ng.addColorStop(0.4, 'rgba(217,70,239,0.24)'); ng.addColorStop(1, 'rgba(34,211,238,0.14)');
    bgCtx.fillStyle = ng; bgCtx.fillRect(0, horY - 40, WORLD_W, FLOOR_Y - horY + 40);
    bgCtx.strokeStyle = 'rgba(217,70,239,0.34)'; bgCtx.lineWidth = 1.2;
    for (let i = 0; i <= 7; i++) {
      const t = (i / 7) * (i / 7), y = horY + t * (FLOOR_Y - horY);
      bgCtx.beginPath(); bgCtx.moveTo(0, y); bgCtx.lineTo(WORLD_W, y); bgCtx.stroke();
    }
    bgCtx.strokeStyle = 'rgba(34,211,238,0.24)';
    for (let i = -6; i <= 6; i++) {
      bgCtx.beginPath(); bgCtx.moveTo(WORLD_W * 0.5 + i * 24, horY); bgCtx.lineTo(WORLD_W * 0.5 + i * 115, FLOOR_Y); bgCtx.stroke();
    }
    const wtX = WORLD_W * 0.14, wtY = FLOOR_Y - 112;
    bgCtx.fillStyle = '#090717'; bgCtx.strokeStyle = 'rgba(34,211,238,0.3)'; bgCtx.lineWidth = 1.5;
    bgCtx.fillRect(wtX - 20, wtY - 40, 40, 40); bgCtx.strokeRect(wtX - 20, wtY - 40, 40, 40);
    bgCtx.beginPath(); bgCtx.moveTo(wtX - 24, wtY - 40); bgCtx.lineTo(wtX, wtY - 62); bgCtx.lineTo(wtX + 24, wtY - 40); bgCtx.closePath(); bgCtx.fill(); bgCtx.stroke();
    bgCtx.beginPath(); bgCtx.moveTo(wtX - 15, wtY); bgCtx.lineTo(wtX - 22, FLOOR_Y); bgCtx.moveTo(wtX + 15, wtY); bgCtx.lineTo(wtX + 22, FLOOR_Y); bgCtx.stroke();

  } else if (biomeIdx === 2) {
    const sunX = WORLD_W * 0.34, sunY = FLOOR_Y - 42, sunR = Math.min(80, WORLD_W * 0.18);
    const sh = bgCtx.createRadialGradient(sunX, sunY, sunR * 0.4, sunX, sunY, sunR * 2.3);
    sh.addColorStop(0, 'rgba(255,215,110,0.55)'); sh.addColorStop(0.5, 'rgba(245,140,60,0.22)'); sh.addColorStop(1, 'rgba(245,140,60,0)');
    bgCtx.fillStyle = sh; bgCtx.beginPath(); bgCtx.arc(sunX, sunY, sunR * 2.3, 0, Math.PI * 2); bgCtx.fill();
    bgCtx.fillStyle = '#FDE047'; bgCtx.beginPath(); bgCtx.arc(sunX, sunY, sunR, Math.PI, 0); bgCtx.fill();
    bgCtx.fillStyle = '#2B1B14'; bgCtx.fillRect(0, FLOOR_Y - 36, WORLD_W, 6); bgCtx.fillRect(0, FLOOR_Y - 20, WORLD_W, 4);
    for (let px = 18; px < WORLD_W; px += 64) bgCtx.fillRect(px, FLOOR_Y - 42, 10, 42);

  } else if (biomeIdx === 3) {
    bgCtx.strokeStyle = 'rgba(255,255,255,0.045)'; bgCtx.lineWidth = 1;
    for (let y = 100; y < FLOOR_Y; y += 22) { bgCtx.beginPath(); bgCtx.moveTo(0, y); bgCtx.lineTo(WORLD_W, y); bgCtx.stroke(); }
    for (let x = 0; x < WORLD_W; x += 44) { bgCtx.beginPath(); bgCtx.moveTo(x, 100); bgCtx.lineTo(x, FLOOR_Y); bgCtx.stroke(); }
    [WORLD_W * 0.24, WORLD_W * 0.68].forEach((lx) => {
      const cone = bgCtx.createLinearGradient(lx, 95, lx, FLOOR_Y);
      cone.addColorStop(0, 'rgba(250,204,21,0.24)'); cone.addColorStop(1, 'rgba(250,204,21,0)');
      bgCtx.fillStyle = cone;
      bgCtx.beginPath(); bgCtx.moveTo(lx - 14, 95); bgCtx.lineTo(lx + 14, 95); bgCtx.lineTo(lx + 85, FLOOR_Y); bgCtx.lineTo(lx - 85, FLOOR_Y); bgCtx.closePath(); bgCtx.fill();
      bgCtx.fillStyle = '#374151'; bgCtx.fillRect(lx - 18, 88, 36, 9);
      bgCtx.fillStyle = '#FDE047'; bgCtx.fillRect(lx - 12, 97, 24, 4);
    });
    [16, WORLD_W * 0.45, WORLD_W - 26].forEach((px) => {
      bgCtx.fillStyle = '#11161F'; bgCtx.fillRect(px, 0, 14, FLOOR_Y);
      bgCtx.fillStyle = 'rgba(255,255,255,0.08)'; bgCtx.fillRect(px + 2, 0, 3, FLOOR_Y);
    });

  } else if (biomeIdx === 4) {
    const n1 = bgCtx.createRadialGradient(WORLD_W * 0.3, WORLD_H * 0.35, 10, WORLD_W * 0.3, WORLD_H * 0.35, WORLD_W * 0.6);
    n1.addColorStop(0, 'rgba(56,189,248,0.24)'); n1.addColorStop(0.55, 'rgba(139,92,246,0.14)'); n1.addColorStop(1, 'rgba(0,0,0,0)');
    bgCtx.fillStyle = n1; bgCtx.fillRect(0, 0, WORLD_W, FLOOR_Y);
    const pr = WORLD_W * 1.35, py = FLOOR_Y + pr - 26;
    const atm = bgCtx.createRadialGradient(WORLD_W * 0.5, py, pr - 8, WORLD_W * 0.5, py, pr + 34);
    atm.addColorStop(0, 'rgba(56,189,248,0.5)'); atm.addColorStop(1, 'rgba(56,189,248,0)');
    bgCtx.fillStyle = atm; bgCtx.beginPath(); bgCtx.arc(WORLD_W * 0.5, py, pr + 34, Math.PI, 0); bgCtx.fill();
    bgCtx.fillStyle = '#070E24'; bgCtx.beginPath(); bgCtx.arc(WORLD_W * 0.5, py, pr, Math.PI, 0); bgCtx.fill();

  } else if (biomeIdx === 5) {
    bgCtx.fillStyle = '#172542';
    bgCtx.beginPath();
    bgCtx.moveTo(0, FLOOR_Y); bgCtx.lineTo(WORLD_W * 0.22, FLOOR_Y - 190); bgCtx.lineTo(WORLD_W * 0.48, FLOOR_Y - 80);
    bgCtx.lineTo(WORLD_W * 0.76, FLOOR_Y - 220); bgCtx.lineTo(WORLD_W, FLOOR_Y - 95); bgCtx.lineTo(WORLD_W, FLOOR_Y);
    bgCtx.closePath(); bgCtx.fill();
    bgCtx.fillStyle = 'rgba(226, 232, 240, 0.28)';
    bgCtx.beginPath(); bgCtx.moveTo(WORLD_W * 0.22, FLOOR_Y - 190); bgCtx.lineTo(WORLD_W * 0.16, FLOOR_Y - 140); bgCtx.lineTo(WORLD_W * 0.28, FLOOR_Y - 145); bgCtx.closePath(); bgCtx.fill();
    bgCtx.beginPath(); bgCtx.moveTo(WORLD_W * 0.76, FLOOR_Y - 220); bgCtx.lineTo(WORLD_W * 0.69, FLOOR_Y - 165); bgCtx.lineTo(WORLD_W * 0.82, FLOOR_Y - 170); bgCtx.closePath(); bgCtx.fill();
    const cx = WORLD_W * 0.12, cy = FLOOR_Y - 58;
    bgCtx.fillStyle = '#2C1B12'; bgCtx.fillRect(cx, cy, 74, 58);
    bgCtx.beginPath(); bgCtx.moveTo(cx - 10, cy); bgCtx.lineTo(cx + 37, cy - 30); bgCtx.lineTo(cx + 84, cy); bgCtx.closePath(); bgCtx.fill();
    const cg = bgCtx.createRadialGradient(cx + 37, cy + 26, 4, cx + 37, cy + 26, 44);
    cg.addColorStop(0, 'rgba(251,191,36,0.45)'); cg.addColorStop(1, 'rgba(251,191,36,0)');
    bgCtx.fillStyle = cg; bgCtx.beginPath(); bgCtx.arc(cx + 37, cy + 26, 44, 0, Math.PI * 2); bgCtx.fill();
    bgCtx.fillStyle = '#FDE047'; bgCtx.fillRect(cx + 14, cy + 16, 16, 18); bgCtx.fillRect(cx + 44, cy + 16, 16, 18);
    bgCtx.fillStyle = '#0F1C2E';
    [WORLD_W * 0.42, WORLD_W * 0.52, WORLD_W * 0.64].forEach((tx, k) => {
      const th = 56 + (k % 2) * 18;
      bgCtx.beginPath(); bgCtx.moveTo(tx, FLOOR_Y - th); bgCtx.lineTo(tx - 18, FLOOR_Y); bgCtx.lineTo(tx + 18, FLOOR_Y); bgCtx.closePath(); bgCtx.fill();
    });

  } else if (biomeIdx === 6) {
    const mg = bgCtx.createLinearGradient(0, FLOOR_Y - 120, 0, FLOOR_Y);
    mg.addColorStop(0, 'rgba(234,88,12,0)'); mg.addColorStop(1, 'rgba(234,88,12,0.42)');
    bgCtx.fillStyle = mg; bgCtx.fillRect(0, FLOOR_Y - 120, WORLD_W, 120);
    bgCtx.fillStyle = '#140808';
    bgCtx.beginPath();
    bgCtx.moveTo(0, 0); bgCtx.lineTo(WORLD_W, 0); bgCtx.lineTo(WORLD_W, 130);
    bgCtx.quadraticCurveTo(WORLD_W * 0.5, 60, 0, 130); bgCtx.closePath(); bgCtx.fill();
    bgCtx.strokeStyle = 'rgba(255, 160, 120, 0.22)'; bgCtx.lineWidth = 4; bgCtx.setLineDash([8, 6]);
    [WORLD_W * 0.2, WORLD_W * 0.62].forEach((cx) => {
      bgCtx.beginPath(); bgCtx.moveTo(cx, 0); bgCtx.lineTo(cx, FLOOR_Y - 120); bgCtx.stroke();
    });
    bgCtx.setLineDash([]);

  } else if (biomeIdx === 7) {
    bgCtx.fillStyle = '#08111E';
    bgCtx.fillRect(0, 120, WORLD_W * 0.24, FLOOR_Y - 120);
    bgCtx.fillRect(WORLD_W * 0.72, 150, WORLD_W * 0.28, FLOOR_Y - 150);
    const signs = [
      { x: WORLD_W * 0.06, y: 170, w: 26, h: 92, c: '#22D3EE' },
      { x: WORLD_W * 0.16, y: 240, w: 22, h: 74, c: '#F472B6' },
      { x: WORLD_W * 0.77, y: 210, w: 24, h: 86, c: '#FACC15' }
    ];
    signs.forEach((s) => {
      bgCtx.fillStyle = 'rgba(10, 18, 32, 0.88)';
      bgCtx.strokeStyle = s.c; bgCtx.lineWidth = 2;
      roundedRectPath(bgCtx, s.x, s.y, s.w, s.h, 5);
      bgCtx.fill(); bgCtx.stroke();
      bgCtx.fillStyle = s.c;
      for (let sy = s.y + 12; sy < s.y + s.h - 10; sy += 16) bgCtx.fillRect(s.x + 6, sy, s.w - 12, 4);
    });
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

  // Court Floor
  if (biomeIdx === 4) {
    bgCtx.fillStyle = '#040814';
    bgCtx.fillRect(0, FLOOR_Y, WORLD_W, WORLD_H - FLOOR_Y);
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
    bgCtx.fillStyle = fl; bgCtx.fillRect(0, FLOOR_Y, WORLD_W, WORLD_H - FLOOR_Y);
    bgCtx.strokeStyle = b.accent; bgCtx.globalAlpha = 0.82; bgCtx.lineWidth = 2.5;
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
  if (hasBoost('mega_rim')) mult *= 1.25;
  if (state.run.bossType === 'shrink_portals') {
    mult *= Math.max(0.74, 1 - state.run.shrinkCount * 0.065);
  }
  return mult * (BALL_R * 2);
}

function createHoop(baseX, baseY, idx = 0) {
  const rimW = computeRimWidth();
  const h = {
    idx,
    baseX, baseY, x: baseX, y: baseY,
    rimW,
    rimRadius: Math.max(3.8, BALL_R * 0.23),
    rimLeftX: baseX - rimW * 0.5,
    rimRightX: baseX + rimW * 0.5,
    boardX: baseX + rimW * 0.5 + 10,
    boardTop: baseY - BALL_R * 4.2,
    boardBottom: baseY + BALL_R * 1.3,
    netHeight: BALL_R * 3.1,
    net: new VerletNet(5, 5),
    flexOffset: 0, flexVel: 0,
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

// Helper to place a Pinball Bumper with >= 95px spacing from all other bumpers
function tryPlaceBumper(x, y, r = 19) {
  const { bumpers } = state.court;
  const cx = Math.max(WORLD_W * 0.30, Math.min(WORLD_W * 0.72, x));
  const cy = Math.max(RAINMAKER_Y + 42, Math.min(FLOOR_Y - 82, y));
  for (let i = 0; i < bumpers.length; i++) {
    if (Math.hypot(cx - bumpers[i].x, cy - bumpers[i].y) < 95) return false;
  }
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
  run.targetScore = Math.round(getTargetForRound(run.roundNum) * (run.courtTargetMult || 1));

  if (!preserveScore) {
    // Cap Carry Over at 50% of next round's goal
    const maxCarry = Math.floor(run.targetScore * 0.5);
    run.roundScore = Math.min(run.carryoverPts, maxCarry);
    run.carryoverPts = 0;

    run.roundQueue = run.persistentRack.map(b => ({ base: b.base, ench: b.ench, superEnch: !!b.superEnch, superBase: !!b.superBase }));
    if (hasBoost('loaded_rack')) {
      for (let k = 0; k < 3; k++) run.roundQueue.push({ base: 'standard', ench: null, superEnch: false, superBase: false });
    }

    run.shotIndexInRound = 0;
    run.shotScoredCount = 0;
    run.shrinkCount = 0;
    run.activeTwinIdx = 0;
    run.lastTwinScoredIdx = -1;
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
  const deadWalls = hasBossCounter('dead_walls');
  const noRings = hasBossCounter('no_rings');

  if (!deadWalls && (toys.includes('roof') || hasBoost('bouncy_roof') || hasPlaystyle('roof_shot'))) {
    run.hasBouncyCeiling = true;
    if (toys.includes('roof')) registerFirstSightPill('roof', WORLD_W * 0.5, CEILING_Y + 26);
  }
  if (!noRings && toys.includes('ring')) {
    const z = claimZone(['high', 'mid']);
    rings.push({ x: z.x, y: z.y, r: BALL_R * 1.75, hit: false, phase: 0, mult: ringMult });
  }
  if (!noRings && rmLvl >= 2) {
    const z = claimZone(['mid', 'high']);
    const rx = Math.max(WORLD_W * 0.36, Math.min(hoops[0].rimLeftX - 48, z.x + 22));
    const ry = Math.max(RAINMAKER_Y + 48, Math.min(WORLD_H * 0.56, z.y));
    rings.push({ x: rx, y: ry, r: BALL_R * 1.75, hit: false, phase: 0.9, mult: ringMult });
  }
  if (!noRings && hasTwist('DOUBLE RINGS')) {
    rings.push({ x: WORLD_W * 0.44, y: Math.max(RAINMAKER_Y + 55, mainHoopY - 12), r: BALL_R * 1.7, hit: false, phase: 1.5, mult: ringMult });
  }
  if (toys.includes('bumpers')) {
    const z = claimZone(['mid', 'low', 'high']);
    tryPlaceBumper(z.x, z.y, 19);
    tryPlaceBumper(z.x + 64, z.y - 84, 18);
  }
  if (toys.includes('pad') || hasTwist('BOUNCY FLOOR') || hasPlaystyle('alley_oop')) {
    const fullFloor = hasTwist('BOUNCY FLOOR') || hasPlaystyle('alley_oop');
    const px = fullFloor ? 10 : WORLD_W * 0.34;
    const pw = fullFloor ? WORLD_W - 20 : WORLD_W * 0.38;
    bouncePads.push({ x: px, w: pw, y: FLOOR_Y, pulse: 0 });
    if (toys.includes('pad')) registerFirstSightPill('pad', px + pw * 0.5, FLOOR_Y - 22);
  }
  if (toys.includes('wind') || hasTwist('STRONG WIND') || hasRiskDownside('wind_run')) {
    const dir = (run.roundNum % 2 === 0) ? -1 : 1;
    run.windX = dir * (hasRiskDownside('wind_run') || hasTwist('STRONG WIND') ? 235 : 195);
  }
  if (toys.includes('glass')) {
    const isMidDivider = Math.random() < 0.45 && !zones.mid.used;
    const z = claimZone(isMidDivider ? ['mid', 'front'] : ['front', 'mid']);
    glassPanes.push({ x: z.x, y: z.y, w: 10, h: 78, broken: false });
    registerFirstSightPill('glass', z.x, z.y - 50);
  }
  if (toys.includes('blocker')) {
    const z = claimZone(['front', 'mid']);
    blockers.push({ x: z.x, baseY: z.y, y: z.y, w: 14, h: 64, amp: 54, speed: 2.0, phase: 0, stunned: false });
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
  if (hasPlaystyle('warp_master') && portals.length === 0) {
    spawnPortalPair();
  }

  // Wrecking Crew guarantees 2 (Lv1-2) or 3 (Lv3) spaced Glass Panes in mid/high shot lanes
  const wcLvl = getPlaystyleLevel('wrecking_crew');
  if (wcLvl > 0) {
    const needed = wcLvl >= 3 ? 3 : 2;
    const minGX = WORLD_W * 0.36;
    const maxGX = Math.max(minGX + 10, Math.min(WORLD_W * 0.72, hoops[0].rimLeftX - 40));
    const minGY = RAINMAKER_Y + 52;
    const maxGY = Math.min(WORLD_H * 0.58, FLOOR_Y - 130);
    const isClear = (gx, gy) => {
      for (let i = 0; i < glassPanes.length; i++) {
        if (Math.hypot(gx - glassPanes[i].x, gy - glassPanes[i].y) < 70) return false;
      }
      if (Math.hypot(gx - hoops[0].x, gy - hoops[0].y) < 52) return false;
      return true;
    };
    let attempts = 0;
    while (glassPanes.length < needed && attempts < 40) {
      attempts++;
      const gx = minGX + Math.random() * (maxGX - minGX);
      const gy = minGY + Math.random() * (maxGY - minGY);
      if (isClear(gx, gy)) {
        glassPanes.push({ x: gx, y: gy, w: 10, h: 78, broken: false });
      }
    }
    const fallbackCols = [minGX, (minGX + maxGX) * 0.5, maxGX];
    const fallbackRows = [minGY + 40, Math.min(maxGY, minGY + 115), minGY + 65];
    for (let k = 0; glassPanes.length < needed && k < fallbackCols.length; k++) {
      glassPanes.push({ x: fallbackCols[k], y: fallbackRows[k], w: 10, h: 78, broken: false });
    }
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
  const { hoops, bumpers } = state.court;

  if (run.roundQueue.length === 0) {
    state.readyBall = null;
    return null;
  }

  const spec = run.roundQueue[0];
  const minX = WORLD_W * 0.22;
  const maxX = Math.min(WORLD_W * 0.46, hoops[0].rimLeftX - BALL_R * 4.2);
  const minY = spec.base === 'heavy' ? WORLD_H * 0.48 : WORLD_H * 0.50;
  const maxY = Math.min(FLOOR_Y - BALL_R * 2.5, WORLD_H * 0.70);

  let sx = minX + Math.random() * Math.max(8, maxX - minX);
  let sy = minY + Math.random() * Math.max(8, maxY - minY);

  for (let attempt = 0; attempt < 14; attempt++) {
    if (isSolvableFn(sx, sy, spec.base)) break;
    sx = minX + Math.random() * Math.max(8, maxX - minX);
    sy = minY + Math.random() * Math.max(8, maxY - minY);
  }

  for (let i = 0; i < bumpers.length; i++) {
    const bp = bumpers[i];
    if (!bp.broken && Math.hypot(sx - bp.x, sy - bp.y) < 110) {
      bp.x = Math.min(WORLD_W * 0.68, bp.x + 48);
    }
  }

  const rMult = spec.ench === 'giant' ? (spec.superEnch ? 1.5 : 1.3) : 1.0;
  state.readyBall = {
    base: spec.base,
    ench: spec.ench,
    superEnch: !!spec.superEnch,
    superBase: !!spec.superBase,
    tempGhost: false,
    tempSmasher: false,
    hitLeftWall: false,
    touchedCeiling: false,
    hitRingRefs: [],
    ringsPassed: 0,
    phasedRefs: [],
    phasedCount: 0,
    backspinGripped: false,
    usedPortal: false,
    warpSmasher: false,
    smashedCount: 0,
    x: sx, y: sy,
    vx: 0, vy: 0,
    r: BALL_R * rMult,
    angle: 0, omega: 0,
    state: 'READY',
    touchedRim: false,
    touchedBoard: false,
    touchedFloor: false,
    bounces: 0,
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
  const { stars, rainDrops, snowFlakes, embers, windRibbons, subwayTrain } = state.scenery;
  const run = state.run;

  ctx.drawImage(bgCanvas, 0, 0, WORLD_W, WORLD_H);

  // Glowing neon Left Wall strip (Wall Rider) or muted crimson dampener (Dead Walls)
  const deadWalls = hasBossCounter('dead_walls');
  if (hasPlaystyle('wall_rider')) {
    if (deadWalls) {
      ctx.fillStyle = 'rgba(185, 28, 28, 0.22)';
      ctx.fillRect(0, CEILING_Y, 6, FLOOR_Y - CEILING_Y);
      ctx.fillStyle = 'rgba(239, 68, 68, 0.62)';
      ctx.fillRect(0, CEILING_Y, 3, FLOOR_Y - CEILING_Y);
    } else {
      ctx.fillStyle = 'rgba(56, 189, 248, 0.24)';
      ctx.fillRect(0, CEILING_Y, 8, FLOOR_Y - CEILING_Y);
      ctx.fillStyle = '#38BDF8';
      ctx.fillRect(0, CEILING_Y, 3.5, FLOOR_Y - CEILING_Y);
    }
  }

  if (run.leftWallFlash.life > 0) {
    const a = run.leftWallFlash.life, gy = run.leftWallFlash.y;
    ctx.fillStyle = `rgba(56, 189, 248, ${a * 0.45})`;
    ctx.fillRect(0, gy - 52 * (1.3 - a * 0.3), 7, 104 * (1.3 - a * 0.3));
  }

  // Bouncy Ceiling Strip (or muted dashed red line when disabled by Dead Walls)
  if (run.hasBouncyCeiling) {
    const glowA = 0.25 + run.ceilingPulse * 0.4;
    ctx.fillStyle = `rgba(45, 212, 191, ${glowA})`;
    ctx.fillRect(8, CEILING_Y - 4, WORLD_W - 16, 10);
    ctx.fillStyle = run.ceilingPulse > 0 ? '#99F6E4' : '#2DD4BF';
    roundedRectPath(ctx, 10, CEILING_Y - 2, WORLD_W - 20, 5, 2.5);
    ctx.fill();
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
  } else if (bi === 2) {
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
    ctx.fillStyle = 'rgba(25, 52, 118, 0.52)';
    ctx.beginPath(); ctx.moveTo(0, FLOOR_Y);
    for (let x = 0; x <= WORLD_W; x += 26) ctx.lineTo(x, FLOOR_Y - 18 + Math.sin(x * 0.035 + run.clock * 2.6) * 5);
    ctx.lineTo(WORLD_W, FLOOR_Y); ctx.closePath(); ctx.fill();
  } else if (bi === 3 && subwayTrain.active) {
    const ty = FLOOR_Y - 76;
    ctx.fillStyle = '#0F172A'; ctx.fillRect(subwayTrain.x, ty, 320, 62);
    ctx.fillStyle = 'rgba(253, 224, 71, 0.65)';
    for (let wx = 16; wx < 300; wx += 44) ctx.fillRect(subwayTrain.x + wx, ty + 14, 28, 22);
  } else if (bi === 5) {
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

function drawRingList(ctx, list, color) {
  for (let i = 0; i < list.length; i++) {
    const r = list[i];
    if (r.hit) continue;
    const ry = r.y + Math.sin(r.phase) * 4;
    const ringColor = (r.mult >= 3) ? '#F59E0B' : color;
    ctx.strokeStyle = (r.mult >= 3) ? 'rgba(245, 158, 11, 0.34)' : 'rgba(250, 204, 21, 0.28)';
    ctx.lineWidth = 9;
    ctx.beginPath(); ctx.ellipse(r.x, ry, r.r * 0.45, r.r, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = ringColor; ctx.lineWidth = 3.2;
    ctx.beginPath(); ctx.ellipse(r.x, ry, r.r * 0.45, r.r, 0, 0, Math.PI * 2); ctx.stroke();
  }
}

function drawCourtToys(ctx) {
  const {
    hoops, bumpers, orbitBumpers, bouncePads, rings, blockers,
    glassPanes, switches, tetherPulses, lowGBubbles, portals, boostRings
  } = state.court;
  const run = state.run;

  for (let i = 0; i < lowGBubbles.length; i++) {
    const g = lowGBubbles[i], r = g.r * (1 + Math.sin(g.phase) * 0.03);
    ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
    ctx.beginPath(); ctx.arc(g.x, g.y, r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)'; ctx.lineWidth = 2; ctx.stroke();

    ctx.save();
    ctx.beginPath(); ctx.arc(g.x, g.y, r - 3, 0, Math.PI * 2); ctx.clip();
    ctx.strokeStyle = 'rgba(186, 230, 253, 0.62)'; ctx.lineWidth = 2.2; ctx.lineCap = 'round';
    for (let c = 0; c < 3; c++) {
      const prog = (run.clock * 0.65 + c / 3) % 1;
      const cy = g.y + r * 0.75 - prog * (r * 1.5);
      ctx.globalAlpha = Math.sin(prog * Math.PI) * 0.75;
      ctx.beginPath(); ctx.moveTo(g.x - 14, cy + 7); ctx.lineTo(g.x, cy - 5); ctx.lineTo(g.x + 14, cy + 7); ctx.stroke();
    }
    ctx.restore();
  }

  for (let i = 0; i < portals.length; i++) {
    const pt = portals[i];
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)'; ctx.lineWidth = 1.5; ctx.setLineDash([4, 6]);
    ctx.beginPath(); ctx.moveTo(pt.x, pt.y); ctx.lineTo(pt.outX, pt.outY); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(56, 189, 248, 0.22)'; ctx.beginPath(); ctx.arc(pt.x, pt.y, pt.r + 6, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#38BDF8'; ctx.lineWidth = 3.5; ctx.beginPath(); ctx.arc(pt.x, pt.y, pt.r, pt.phase, pt.phase + Math.PI * 1.65); ctx.stroke();
    ctx.fillStyle = 'rgba(251, 146, 60, 0.22)'; ctx.beginPath(); ctx.arc(pt.outX, pt.outY, pt.r + 6, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#FB923C'; ctx.lineWidth = 3.5; ctx.beginPath(); ctx.arc(pt.outX, pt.outY, pt.r, -pt.phase, -pt.phase + Math.PI * 1.65); ctx.stroke();
    ctx.restore();
  }

  for (let i = 0; i < boostRings.length; i++) {
    const br = boostRings[i];
    ctx.save();
    ctx.translate(br.x, br.y); ctx.rotate(br.angle);
    ctx.fillStyle = 'rgba(74, 222, 128, 0.18)'; ctx.beginPath(); ctx.arc(0, 0, br.r + 5 + br.pulse * 6, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#4ADE80'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(0, 0, br.r, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-7, -8); ctx.lineTo(3, 0); ctx.lineTo(-7, 8);
    ctx.moveTo(2, -8); ctx.lineTo(12, 0); ctx.lineTo(2, 8);
    ctx.stroke();
    ctx.restore();
  }

  for (let i = 0; i < bouncePads.length; i++) {
    const p = bouncePads[i];
    ctx.fillStyle = 'rgba(34, 211, 238, 0.22)';
    roundedRectPath(ctx, p.x - 4, p.y - 8, p.w + 8, 16, 8); ctx.fill();
    ctx.fillStyle = p.pulse > 0 ? '#67E8F9' : '#22D3EE';
    roundedRectPath(ctx, p.x, p.y - 4, p.w, 8, 4); ctx.fill();
  }

  drawRingList(ctx, rings, '#FACC15');
  drawRingList(ctx, state.roundSpawnedRings, '#FEF08A');

  for (let i = 0; i < glassPanes.length; i++) {
    const gp = glassPanes[i];
    if (gp.broken) continue;
    ctx.save();
    ctx.fillStyle = 'rgba(186, 230, 253, 0.34)';
    ctx.strokeStyle = 'rgba(224, 242, 254, 0.85)';
    ctx.lineWidth = 2;
    roundedRectPath(ctx, gp.x - gp.w * 0.5, gp.y - gp.h * 0.5, gp.w, gp.h, 3);
    ctx.fill(); ctx.stroke();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)'; ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(gp.x - 3, gp.y - gp.h * 0.25); ctx.lineTo(gp.x + 3, gp.y - gp.h * 0.12);
    ctx.moveTo(gp.x - 3, gp.y + gp.h * 0.1); ctx.lineTo(gp.x + 3, gp.y + gp.h * 0.22);
    ctx.stroke();
    ctx.restore();
  }

  for (let i = 0; i < switches.length; i++) {
    const sw = switches[i];
    if (hoops.length > 0 && (hoops[0].shielded || tetherPulses.length > 0)) {
      ctx.save();
      ctx.strokeStyle = sw.triggered ? 'rgba(74,222,128,0.7)' : 'rgba(239,68,68,0.68)';
      ctx.lineWidth = 2.5; ctx.setLineDash([7, 6]); ctx.lineDashOffset = -run.clock * 28;
      ctx.beginPath(); ctx.moveTo(sw.x, sw.y); ctx.lineTo(hoops[0].x, hoops[0].y - 6); ctx.stroke();
      ctx.restore();
    }
    ctx.fillStyle = sw.triggered ? 'rgba(34,197,94,0.25)' : 'rgba(239,68,68,0.25)';
    ctx.beginPath(); ctx.arc(sw.x, sw.y, sw.r + 7, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = sw.triggered ? '#22C55E' : '#EF4444';
    ctx.beginPath(); ctx.arc(sw.x, sw.y, sw.r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 2.5; ctx.stroke();
  }

  for (let i = 0; i < tetherPulses.length; i++) {
    const tp = tetherPulses[i];
    const px = tp.x1 + (tp.x2 - tp.x1) * tp.t, py = tp.y1 + (tp.y2 - tp.y1) * tp.t;
    ctx.fillStyle = 'rgba(74, 222, 128, 0.4)'; ctx.beginPath(); ctx.arc(px, py, 14, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#FFFFFF'; ctx.beginPath(); ctx.arc(px, py, 6, 0, Math.PI * 2); ctx.fill();
  }

  for (let i = 0; i < bumpers.length; i++) {
    const b = bumpers[i];
    if (b.broken) continue;
    const r = b.r + b.pulse * 5;
    ctx.fillStyle = b.pulse > 0 ? 'rgba(244,114,182,0.25)' : 'rgba(34,211,238,0.2)';
    ctx.beginPath(); ctx.arc(b.x, b.y, r + 7, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#1E1B4B'; ctx.strokeStyle = b.pulse > 0 ? '#F472B6' : '#22D3EE'; ctx.lineWidth = 3.5;
    ctx.beginPath(); ctx.arc(b.x, b.y, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.arc(b.x, b.y, r * 0.45, 0, Math.PI * 2); ctx.stroke();
  }

  if (orbitBumpers.length > 0 && hoops.length > 0) {
    const h0 = hoops[0];
    for (let i = 0; i < orbitBumpers.length; i++) {
      const ob = orbitBumpers[i];
      const ox = h0.x + Math.cos(ob.angle) * ob.dist, oy = h0.y + Math.sin(ob.angle) * ob.dist;
      ctx.fillStyle = 'rgba(244, 63, 94, 0.25)'; ctx.beginPath(); ctx.arc(ox, oy, ob.r + 5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#F43F5E'; ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(ox, oy, ob.r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
  }

  for (let i = 0; i < blockers.length; i++) {
    const bl = blockers[i];
    if (bl.stunned) continue;
    ctx.fillStyle = '#FACC15';
    roundedRectPath(ctx, bl.x - bl.w * 0.5, bl.y - bl.h * 0.5, bl.w, bl.h, 5); ctx.fill();
    ctx.strokeStyle = '#111827'; ctx.lineWidth = 3;
    ctx.beginPath();
    for (let y = -bl.h * 0.4; y < bl.h * 0.45; y += 14) {
      ctx.moveTo(bl.x - bl.w * 0.5, bl.y + y); ctx.lineTo(bl.x + bl.w * 0.5, bl.y + y + 8);
    }
    ctx.stroke();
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
  const isHolo = state.run.biomeIdx === 4;
  for (let i = 0; i < hoops.length; i++) {
    const h = hoops[i];
    ctx.save();
    if (h.twinLocked) ctx.globalAlpha = 0.42;
    ctx.strokeStyle = '#334155'; ctx.lineWidth = 6;
    ctx.beginPath(); ctx.moveTo(h.boardX + 4, h.y - BALL_R * 1.2); ctx.lineTo(WORLD_W + 6, h.y - BALL_R * 1.2); ctx.stroke();
    ctx.fillStyle = isHolo ? 'rgba(56,189,248,0.35)' : '#F8FAFC';
    ctx.strokeStyle = isHolo ? '#38BDF8' : '#CBD5E1'; ctx.lineWidth = 2;
    roundedRectPath(ctx, h.boardX, h.boardTop, 8, h.boardBottom - h.boardTop, 3);
    ctx.fill(); ctx.stroke();
    if (hasPlaystyle('bank_shot_pro')) {
      ctx.fillStyle = 'rgba(34, 211, 238, 0.34)';
      ctx.fillRect(h.boardX - 5, h.y - BALL_R * 1.75, 11, BALL_R * 2.2);
      ctx.strokeStyle = '#22D3EE'; ctx.lineWidth = 2;
      ctx.strokeRect(h.boardX - 3, h.y - BALL_R * 1.55, 7, BALL_R * 1.8);
    }
    ctx.fillStyle = isHolo ? '#38BDF8' : '#EF4444';
    ctx.fillRect(h.boardX - 1.5, h.y - BALL_R * 1.4, 3, BALL_R * 1.5);
    ctx.restore();
  }
}

function drawHoopsFront(ctx) {
  const run = state.run;
  const { hoops } = state.court;
  const b = BIOMES[run.biomeIdx];
  const onFire = isOnFire();
  const isTwins = run.bossType === 'twins';

  for (let i = 0; i < hoops.length; i++) {
    const h = hoops[i], ry = h.y + h.flexOffset;
    ctx.save();
    if (h.twinLocked) ctx.globalAlpha = 0.42;
    h.net.draw(ctx, onFire ? 'rgba(255,220,150,0.92)' : 'rgba(245,248,255,0.85)');

    if (onFire || (isTwins && !h.twinLocked)) {
      ctx.strokeStyle = 'rgba(255, 185, 55, 0.36)';
      ctx.lineWidth = h.rimRadius * 3.8; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(h.rimLeftX, ry); ctx.lineTo(h.rimRightX, ry); ctx.stroke();
    }
    ctx.strokeStyle = (onFire || (isTwins && !h.twinLocked)) ? '#FACC15' : b.accent;
    ctx.lineWidth = h.rimRadius * 1.9; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(h.rimLeftX, ry); ctx.lineTo(h.rimRightX, ry); ctx.stroke();
    ctx.restore();

    if (h.shielded || h.twinLocked) {
      ctx.save();
      ctx.strokeStyle = h.shielded ? 'rgba(239,68,68,0.9)' : 'rgba(148,163,184,0.85)';
      ctx.lineWidth = 5; ctx.setLineDash([7, 4]);
      ctx.beginPath(); ctx.moveTo(h.rimLeftX - 4, ry - 6); ctx.lineTo(h.rimRightX + 4, ry - 6); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = h.shielded ? '#EF4444' : '#64748B';
      ctx.beginPath();
      ctx.moveTo(h.x, ry - 15); ctx.lineTo(h.x + 8, ry - 9); ctx.lineTo(h.x + 6, ry);
      ctx.lineTo(h.x, ry + 3); ctx.lineTo(h.x - 6, ry); ctx.lineTo(h.x - 8, ry - 9);
      ctx.closePath(); ctx.fill();
      ctx.restore();
    }
  }
}

function drawSingleBall(ctx, b) {
  const run = state.run;
  const isSupernova = b.ench === 'solar' && b.superEnch;
  const isSolar = b.ench === 'solar' || hasBoost('solar_rack');
  const isOnFireRun = isOnFire();
  const isHot = isSolar || isOnFireRun;

  if ((b.state === 'FLYING' || b.state === 'SCORED') && b.trailCount > 0) {
    const startIdx = (b.trailHead - b.trailCount + TRAIL_LEN) % TRAIL_LEN;
    for (let i = 0; i < b.trailCount; i++) {
      const pt = b.trailBuf[(startIdx + i) % TRAIL_LEN];
      const ratio = (i + 1) / b.trailCount;
      const c = isSupernova ? `rgba(254, 240, 138, ${ratio * 0.56})`
        : (isSolar ? `rgba(251, 191, 36, ${ratio * 0.48})`
        : (isOnFireRun ? `rgba(255, 140, 40, ${ratio * 0.45})`
        : (b.base === 'super' ? `rgba(217, 70, 239, ${ratio * 0.42})` : `rgba(255, 255, 255, ${ratio * 0.16})`)));
      ctx.fillStyle = c;
      ctx.beginPath(); ctx.arc(pt.x, pt.y, b.r * (0.3 + ratio * 0.5), 0, Math.PI * 2); ctx.fill();
    }
  }

  ctx.save();
  ctx.translate(b.x, b.y);

  // Visual tell: Pure Sniper golden crosshair ring on non-split balls
  if (hasPlaystyle('pure_sniper') && !b.hasSplit && b.ench !== 'split' && (b.state === 'READY' || b.state === 'FLYING')) {
    const cr = b.r + 7;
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
    const cy = b.r + 9 + Math.sin(run.clock * 10) * 2;
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(-6, cy - 3);
    ctx.lineTo(0, cy + 3);
    ctx.lineTo(6, cy - 3);
    ctx.stroke();
  }

  const hasGhostRack = hasBoost('ghost_rack');
  const hasSplitFever = hasBoost('split_fever');
  if (b.base === 'ghost' || b.tempGhost || hasGhostRack) ctx.globalAlpha = 0.72;

  if (hasGhostRack && b.base !== 'ghost') {
    ctx.strokeStyle = 'rgba(167, 139, 250, 0.72)';
    ctx.lineWidth = 2.4;
    ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.arc(0, 0, b.r + 7, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
  }

  if (b.ench === 'magnet') {
    ctx.strokeStyle = b.superEnch ? 'rgba(253, 224, 71, 0.82)' : 'rgba(253, 224, 71, 0.55)';
    ctx.lineWidth = b.superEnch ? 3.2 : 2.4;
    ctx.beginPath(); ctx.arc(0, 0, b.r + 5 + Math.sin(run.clock * 8) * 2, 0, Math.PI * 2); ctx.stroke();
  } else if (b.ench === 'backspin') {
    ctx.strokeStyle = b.superEnch ? 'rgba(52, 211, 153, 0.92)' : 'rgba(52, 211, 153, 0.68)';
    ctx.lineWidth = b.superEnch ? 3.2 : 2.4;
    ctx.beginPath(); ctx.arc(0, 0, b.r + 5, -run.clock * 6, -run.clock * 6 + Math.PI * 1.5); ctx.stroke();
  } else if (isHot) {
    ctx.fillStyle = isSupernova ? 'rgba(254, 240, 138, 0.36)' : (isSolar ? 'rgba(251, 191, 36, 0.30)' : 'rgba(255, 130, 30, 0.28)');
    ctx.beginPath(); ctx.arc(0, 0, b.r + 6, 0, Math.PI * 2); ctx.fill();
  }
  if (b.ench === 'split' || hasSplitFever) {
    const a = run.clock * 4;
    ctx.fillStyle = '#38BDF8';
    const cnt = (b.superEnch || (b.ench === 'split' && hasSplitFever)) ? 3 : 2;
    ctx.beginPath();
    for (let k = 0; k < cnt; k++) {
      const ang = a + (k / cnt) * Math.PI * 2;
      ctx.moveTo(Math.cos(ang) * (b.r + 5) + 3, Math.sin(ang) * (b.r + 5));
      ctx.arc(Math.cos(ang) * (b.r + 5), Math.sin(ang) * (b.r + 5), 3, 0, Math.PI * 2);
    }
    ctx.fill();
  }

  const grad = ctx.createRadialGradient(-b.r * 0.3, -b.r * 0.35, b.r * 0.15, 0, 0, b.r);
  if (b.base === 'heavy') { grad.addColorStop(0, '#94A3B8'); grad.addColorStop(0.6, '#475569'); grad.addColorStop(1, '#1E293B'); }
  else if (b.base === 'super') { grad.addColorStop(0, '#F0ABFC'); grad.addColorStop(0.6, '#D946EF'); grad.addColorStop(1, '#86198F'); }
  else if (b.base === 'ghost' || b.tempGhost) { grad.addColorStop(0, '#DDD6FE'); grad.addColorStop(0.6, '#8B5CF6'); grad.addColorStop(1, '#4C1D95'); }
  else if (b.base === 'ring') { grad.addColorStop(0, '#FEF08A'); grad.addColorStop(0.6, '#FACC15'); grad.addColorStop(1, '#A16207'); }
  else if (b.base === 'dart') { grad.addColorStop(0, '#67E8F9'); grad.addColorStop(0.6, '#06B6D4'); grad.addColorStop(1, '#155E75'); }
  else { grad.addColorStop(0, '#FF9442'); grad.addColorStop(0.6, '#EA580C'); grad.addColorStop(1, '#9A3412'); }

  ctx.fillStyle = grad;
  ctx.beginPath(); ctx.arc(0, 0, b.r, 0, Math.PI * 2); ctx.fill();

  ctx.beginPath(); ctx.arc(0, 0, b.r, 0, Math.PI * 2); ctx.clip();
  ctx.rotate(b.angle);

  if (b.base === 'heavy') {
    ctx.fillStyle = '#CBD5E1';
    for (let a = 0; a < 6; a++) {
      const ang = (a / 6) * Math.PI * 2;
      ctx.beginPath(); ctx.arc(Math.cos(ang) * b.r * 0.58, Math.sin(ang) * b.r * 0.58, 2, 0, Math.PI * 2); ctx.fill();
    }
  } else {
    ctx.strokeStyle = b.base === 'super' ? 'rgba(255,255,255,0.75)' : 'rgba(20, 15, 18, 0.85)';
    ctx.lineWidth = Math.max(1.5, b.r * 0.09);
    ctx.beginPath(); ctx.moveTo(-b.r, 0); ctx.lineTo(b.r, 0); ctx.moveTo(0, -b.r); ctx.lineTo(0, b.r); ctx.stroke();
  }
  ctx.restore();
}

function drawLivingApexAim(ctx, aimPreview) {
  const input = state.input;
  const readyBall = state.readyBall;
  if (!input.active || !readyBall) return;

  const run = state.run;
  const isPower = hasBoost('power_shot');

  ctx.save();
  ctx.strokeStyle = input.valid ? (isPower ? '#FB923C' : 'rgba(255,255,255,0.42)') : 'rgba(255,255,255,0.18)';
  ctx.lineWidth = isPower ? 3 : 2;
  ctx.beginPath(); ctx.arc(input.startX, input.startY, 15, 0, Math.PI * 2); ctx.stroke();

  ctx.strokeStyle = input.valid ? (isPower ? '#F97316' : 'rgba(255,165,90,0.55)') : 'rgba(255,255,255,0.15)';
  ctx.lineWidth = isPower ? 3.2 : 2;
  ctx.setLineDash([4, 5]);
  ctx.beginPath(); ctx.moveTo(input.startX, input.startY); ctx.lineTo(input.startX - input.pullX, input.startY - input.pullY); ctx.stroke();
  ctx.setLineDash([]);

  if (input.valid && aimPreview) {
    const pts = aimPreview.points;
    for (let i = 0; i < pts.length; i++) {
      const frac = (i + 1) / Math.max(1, pts.length);
      const alpha = (1 - frac * 0.68) * 0.9;
      const rad = 3.5 * (1 - frac * 0.45);
      ctx.fillStyle = isPower ? `rgba(253, 186, 116, ${alpha})` : `rgba(255, 255, 255, ${alpha})`;
      ctx.beginPath(); ctx.arc(pts[i].x, pts[i].y, rad, 0, Math.PI * 2); ctx.fill();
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
      ctx.fillStyle = inRain ? '#FDE047' : '#FFFFFF';
      ctx.fillRect(-s * 0.5, -s * 0.5, s, s);
      ctx.restore();

      if (readyBall.ench === 'split' || hasBoost('split_fever')) {
        const isTripleSplit = readyBall.superEnch || (readyBall.ench === 'split' && hasBoost('split_fever'));
        const gBase = readyBall.base === 'dart' ? 0.68 : (readyBall.base === 'heavy' ? 1.5 : 1.0);
        const g = GRAVITY * gBase * (hasTwist('LOW-G') ? 0.72 : 1.0) * (hasBossCounter('heavy_air') ? 1.25 : 1.0);
        const wind = (readyBall.base === 'heavy' || readyBall.base === 'dart') ? 0 : run.windX;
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
    const spec = run.roundQueue[i];
    const bDef = BASE_BALLS[spec.base];
    const r = i === 0 ? 10.5 : 8.5;
    const bx = startX + i * 24;
    const jiggle = spec.base === 'super' ? Math.abs(Math.sin(run.clock * 6 + i)) * 3.5 : 0;

    if (spec.ench || hasBoost('solar_rack') || hasBoost('ghost_rack') || hasBoost('split_fever')) {
      ctx.strokeStyle = spec.ench ? BALL_UPGRADES[spec.ench].color
        : (hasBoost('solar_rack') ? '#FBBF24' : (hasBoost('ghost_rack') ? '#A78BFA' : '#38BDF8'));
      ctx.lineWidth = spec.superEnch ? 3.0 : 2.2;
      ctx.beginPath(); ctx.arc(bx, rackY - jiggle, r + 3, 0, Math.PI * 2); ctx.stroke();
    }

    ctx.fillStyle = bDef.color;
    ctx.beginPath(); ctx.arc(bx, rackY - jiggle, r, 0, Math.PI * 2); ctx.fill();
    if (i === 0) { ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 2; ctx.stroke(); }
  }

  // Active Loaded-Ball Pill in top-left of floor apron (zero shadowBlur)
  if (state.readyBall && run.phase === 'PLAYING') {
    const rb = state.readyBall;
    const bDef = BASE_BALLS[rb.base];
    const parts = [];
    if (rb.ench) {
      const uDef = BALL_UPGRADES[rb.ench];
      parts.push(rb.superEnch ? uDef.superName : uDef.name);
    }
    if (rb.superBase) {
      parts.push(rb.base === 'ring' ? 'GOLD RING BALL' : (rb.base === 'super' ? 'TURBO SUPERBALL' : bDef.name));
    } else {
      parts.push(bDef.name);
    }
    const leftCount = run.roundQueue.length;
    let label = `${parts.join(' ').toUpperCase()} · ${leftCount} LEFT`;
    if (hasBoost('solar_rack') && rb.ench !== 'solar') {
      label += ' · SOLAR';
    }
    if (hasBoost('ghost_rack') && rb.base !== 'ghost') {
      label += ' · GHOST';
    }
    if (hasBoost('split_fever')) {
      label += rb.ench === 'split' ? ' · TRIPLE SPLIT' : ' · SPLIT';
    }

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
    if (rb.ench || hasBoost('solar_rack')) {
      ctx.strokeStyle = rb.ench ? BALL_UPGRADES[rb.ench].color : '#FBBF24';
      ctx.lineWidth = rb.superEnch ? 2.4 : 1.8;
      ctx.beginPath();
      ctx.arc(dotX, dotY, 7, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = bDef.color;
    ctx.beginPath();
    ctx.arc(dotX, dotY, 5, 0, Math.PI * 2);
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

  for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
    const p = particlePool[i];
    if (!p.active) continue;
    p.life -= dt;
    if (p.life <= 0) { p.active = false; continue; }
    p.vy += GRAVITY * 0.35 * dt;
    p.x += p.vx * dt; p.y += p.vy * dt;
    const a = p.life / p.maxLife;
    ctx.fillStyle = p.color; ctx.globalAlpha = a;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r * a, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;

  for (let i = callouts.length - 1; i >= 0; i--) {
    const c = callouts[i];
    if (c.delay > 0) { c.delay -= dt; continue; }
    c.life -= dt;
    if (c.life <= 0) { callouts.splice(i, 1); continue; }
    c.y -= 34 * dt;
    const prog = 1 - c.life / c.maxLife;
    const a = prog < 0.7 ? 1 : (1 - prog) / 0.3;
    ctx.save();
    ctx.globalAlpha = Math.max(0, a);
    ctx.font = `900 ${Math.round(18 * c.scale)}px -apple-system, BlinkMacSystemFont, sans-serif`;
    ctx.textAlign = 'center';
    ctx.strokeStyle = 'rgba(11, 16, 33, 0.9)'; ctx.lineWidth = 4;
    ctx.strokeText(c.text, c.x, c.y);
    ctx.fillStyle = c.color; ctx.fillText(c.text, c.x, c.y);
    ctx.restore();
  }

  if (run.missFlash > 0) {
    run.missFlash = Math.max(0, run.missFlash - dt);
    ctx.fillStyle = `rgba(239, 68, 68, ${(run.missFlash / 0.24) * 0.22})`;
    ctx.fillRect(0, 0, WORLD_W, WORLD_H);
  }
}

export function drawCourt(dt) {
  const ctx = state.render.ctx;
  if (!ctx) return;
  drawCourtBackground(ctx, dt);
  drawCourtToys(ctx);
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
