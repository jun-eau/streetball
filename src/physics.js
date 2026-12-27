/* =========================================================================
 * TIER 1 DOMAIN MODULE — Fixed-timestep physics, collisions & aim preview
 * Imports ONLY: constants.js, state.js, audio.js (ZERO horizontal imports)
 * ========================================================================= */
import {
  BASE_BALLS,
  WORLD_W,
  WORLD_H,
  BALL_R,
  FLOOR_Y,
  CEILING_Y,
  RAINMAKER_Y,
  GRAVITY,
  FIXED_DT,
  MAX_PULL_PX,
  PARTICLE_POOL_SIZE,
  TRAIL_LEN
} from './constants.js';
import { state, getPlaystyleLevel, hasPlaystyle, isOnFire, hasBossCounter, isSuperBall, hasRiskReward, hasRiskDownside } from './state.js';
import { sound } from './audio.js';
import { logShot } from './logger.js';

function perkCount(id) { return state.run.perks[id] || 0; }
function hasPerk(id) { return perkCount(id) > 0; }
function hasBoost(id) { return state.run.activeBoosts.some(b => b.id === id && b.roundsLeft > 0); }
function hasTwist(t) { return state.run.otTwists.includes(t); }

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  if (l2 === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function createTrailBuffer() {
  const buf = new Array(TRAIL_LEN);
  for (let i = 0; i < TRAIL_LEN; i++) buf[i] = { x: 0, y: 0 };
  return buf;
}

function computeRimWidth() {
  let mult = 2.25;
  if (hasRiskDownside('tiny_rim')) mult *= 0.85;
  if (hasBoost('mega_rim')) mult *= 1.40;
  if (state.run.bossType === 'shrink_portals') {
    mult *= Math.max(0.74, 1 - state.run.shrinkCount * 0.065);
  }
  return mult * (BALL_R * 2);
}

function updateHoopGeometry(h, dt) {
  h.prevRy = h.y + h.flexOffset;
  h.rimW = computeRimWidth();
  if (state.run.bossType === 'moving') {
    h.motionTime += dt * 1.45;
    h.x = h.baseX;
    h.y = h.baseY + Math.sin(h.motionTime) * Math.min(54, WORLD_H * 0.065);
  } else {
    h.x = h.baseX;
    h.y = h.baseY;
  }

  h.flexVel += (-h.flexOffset * 260 - h.flexVel * 14) * dt;
  h.flexOffset += h.flexVel * dt;
  const ry = h.y + h.flexOffset;
  const bbStacks = perkCount('big_backboard');
  const topExt = bbStacks * 36;
  const botExt = bbStacks * 6;

  h.rimLeftX = h.x - h.rimW * 0.5;
  h.rimRightX = h.x + h.rimW * 0.5;
  h.boardX = h.rimRightX + 10;
  h.boardTop = Math.max(4, h.y - BALL_R * 4.2 - topExt);
  h.boardBottom = h.y + BALL_R * 1.3 + botExt;
  h.net.syncTop(h.rimLeftX + 2, h.rimRightX - 2, ry);
}

export function spawnParticles(x, y, count, color, sMin, sMax, life = 0.55, shape = 'circle') {
  const particlePool = state.pools.particlePool;
  let spawned = 0;
  for (let i = 0; i < PARTICLE_POOL_SIZE && spawned < count; i++) {
    const p = particlePool[i];
    if (!p.active) {
      const a = Math.random() * Math.PI * 2;
      const s = sMin + Math.random() * (sMax - sMin);
      p.active = true;
      p.x = x; p.y = y;
      p.vx = Math.cos(a) * s; p.vy = Math.sin(a) * s - 40;
      p.r = shape === 'shard' ? (3.2 + Math.random() * 3.4) : (2 + Math.random() * 3.0);
      p.color = color; p.life = life; p.maxLife = life;
      p.shape = shape;
      p.angle = Math.random() * Math.PI * 2;
      p.vAngle = (Math.random() - 0.5) * 14;
      spawned++;
    }
  }
}

function spawnCallout(text, x, y, color = '#FFFFFF', scale = 1, delay = 0, style = 'text') {
  const clampMin = style === 'pill' ? 56 : 82;
  const clampMax = style === 'pill' ? WORLD_W - 56 : WORLD_W - 82;
  const clampedY = Math.max(CEILING_Y + 30, y);
  state.pools.callouts.push({
    text,
    x: Math.max(clampMin, Math.min(clampMax, x)),
    y: clampedY,
    color,
    scale,
    delay,
    style,
    life: style === 'hero' ? 1.15 : (style === 'pill' ? 1.12 : 1.1),
    maxLife: style === 'hero' ? 1.15 : (style === 'pill' ? 1.12 : 1.1)
  });
}

function spawnBounceProcCallout(b, x, y, text, color, opts = {}) {
  if (!b) return false;
  const onceKey = opts.onceKey || null;
  if (onceKey) {
    if (!b._procCallouts) b._procCallouts = {};
    if (b._procCallouts[onceKey]) return false;
  } else if (b.bounceCalloutCd > 0) {
    return false;
  }
  if (onceKey) b._procCallouts[onceKey] = true;
  b.bounceCalloutCd = typeof opts.cd === 'number' ? opts.cd : 0.15;
  state.pools.callouts.push({
    text,
    x: Math.max(64, Math.min(WORLD_W - 64, x)),
    y: Math.max(CEILING_Y + 26, Math.min(FLOOR_Y - 36, y)),
    color,
    scale: 0.88,
    delay: 0,
    style: 'text',
    life: 1.0,
    maxLife: 1.0
  });
  return true;
}

function emitGenericBounceProc(b, x, y) {
  if (!b || !(b.bounces > 0)) return;
  const pwLvl = getPlaystyleLevel('pinball_wizard');
  if (pwLvl > 0) {
    const step = pwLvl === 3 ? 1.0 : (pwLvl === 2 ? 0.75 : 0.5);
    const pwMult = +(1 + b.bounces * step).toFixed(2);
    spawnBounceProcCallout(b, x, y, `PINBALL x${pwMult}`, '#FACC15');
  } else if (b.base === 'super') {
    const isTurbo = isSuperBall('super');
    const sMult = 1 + b.bounces * (isTurbo ? 2 : 1);
    spawnBounceProcCallout(b, x, y, `${isTurbo ? 'TURBO' : 'BOUNCY'} x${sMult}`, '#E879F9');
  }
}

function triggerShake(mag = 2.5, dur = 0.14) {
  state.run.shakeMag = mag;
  state.run.shakeTime = dur;
}

export function registerBounce(b, isBumperOrBarrier = false) {
  if (!b) return;
  if (!(b.bounceCd > 0)) {
    b.bounces = (b.bounces || 0) + 1;
    if (isBumperOrBarrier) b.bumperBounces = (b.bumperBounces || 0) + 1;
    b.bounceCd = 0.06;
  }
}

export function spawnPersistentRing(x, y, mult = 2, opts = {}) {
  const roundSpawnedRings = state.roundSpawnedRings;
  const rmLvl = getPlaystyleLevel('ring_master');
  const rmMin = rmLvl === 3 ? 4 : (rmLvl === 2 ? 3 : (rmLvl === 1 ? 2.5 : 1));
  const finalMult = Math.max(mult, rmMin);
  const persistent = !!opts.persistent;
  const color = opts.color || null;

  const maxSpawned = rmLvl >= 3 ? 4 : (rmLvl > 0 ? 3 : 2);
  let activeCount = 0;
  for (let i = 0; i < roundSpawnedRings.length; i++) {
    if (!roundSpawnedRings[i].hit) activeCount++;
  }
  if (activeCount >= maxSpawned) return null;

  const clampedX = Math.max(64, Math.min(WORLD_W - 76, x));
  const clampedY = Math.max(RAINMAKER_Y + 28, Math.min(FLOOR_Y - 90, y));
  const rg = {
    x: clampedX, y: clampedY,
    r: rmLvl > 0 ? BALL_R * 2.15 : BALL_R * 1.75,
    hit: false, phase: 0, mult: finalMult,
    persistent, color
  };
  roundSpawnedRings.push(rg);
  const fxColor = color || (finalMult >= 3 ? '#F59E0B' : '#FDE047');
  state.pools.shockwaves.push({ x: clampedX, y: clampedY, r: BALL_R * 0.8, maxR: BALL_R * 4.2, life: 0.42, maxLife: 0.42, color: fxColor });
  sound.playChime(4);
  spawnParticles(clampedX, clampedY, 14, fxColor, 40, 140, 0.45);
  return rg;
}

// 3-Arc Solvability Check on Spawn
export function isBallSpotSolvable(sx, sy, baseType = (state.run.roundQueue[0] || 'standard')) {
  const { hoops, bumpers, blockers, glassPanes } = state.court;

  for (let i = 0; i < bumpers.length; i++) {
    const bp = bumpers[i];
    if (bp.broken) continue;
    if (Math.hypot(sx - bp.x, sy - bp.y) < 110) return false;
    // Overhead launch-cone guardrail: never cage spawn directly below bumpers
    if (bp.y < sy && sy - bp.y < 120 && bp.x >= sx - 28 && bp.x <= sx + 105 && Math.hypot(bp.x - sx, bp.y - sy) < 125) {
      return false;
    }
  }
  for (let i = 0; i < blockers.length; i++) {
    if (!blockers[i].stunned && Math.hypot(sx - blockers[i].x, sy - blockers[i].y) < 110) return false;
  }
  for (let i = 0; i < glassPanes.length; i++) {
    if (!glassPanes[i].broken && Math.hypot(sx - glassPanes[i].x, sy - glassPanes[i].y) < 110) return false;
  }
  if (baseType === 'ghost' || baseType === 'straight') return true;

  const targetHoop = hoops[0];
  if (!targetHoop) return true;
  const dartG = isSuperBall('dart') ? 0.58 : 0.68;
  const gMult = (baseType === 'dart' ? dartG : (baseType === 'heavy' ? 1.75 : 1.0)) * (hasTwist('LOW-G') ? 0.72 : 1.0) * (hasBossCounter('heavy_air') ? 1.25 : 1.0);
  const g = GRAVITY * gMult;
  const wind = (baseType === 'heavy' || baseType === 'dart' || baseType === 'boomerang') ? 0 : state.run.windX;
  const testTimes = [0.62, 0.88, 1.15];

  for (let ti = 0; ti < testTimes.length; ti++) {
    const T = testTimes[ti];
    const vx0 = (targetHoop.x - sx - 0.5 * wind * T * T) / T;
    const vy0 = (targetHoop.y - 24 - sy - 0.5 * g * T * T) / T;
    let blocked = false;
    for (let s = 1; s <= 18; s++) {
      const t = (s / 18) * T;
      const px = sx + vx0 * t + 0.5 * wind * t * t;
      const py = sy + vy0 * t + 0.5 * g * t * t;
      if (py < CEILING_Y + 10) { blocked = true; break; }
      for (let pi = 0; pi < bumpers.length; pi++) {
        const bp = bumpers[pi];
        if (!bp.broken && Math.hypot(px - bp.x, py - bp.y) < bp.r + BALL_R) { blocked = true; break; }
      }
      if (blocked) break;
    }
    if (!blocked) return true;
  }
  return false;
}

function getActiveHoopForMagnet() {
  const { hoops } = state.court;
  for (let i = 0; i < hoops.length; i++) {
    if (!hoops[i].twinLocked && !hoops[i].shielded) return hoops[i];
  }
  return hoops[0] || null;
}

function collideCircle(ball, cx, cy, cr, restitution, onHit) {
  const dx = ball.x - cx, dy = ball.y - cy;
  const minD = ball.r + cr;
  const d2 = dx * dx + dy * dy;
  if (d2 < minD * minD && d2 > 0.00001) {
    const d = Math.sqrt(d2);
    const nx = dx / d, ny = dy / d;
    ball.x += nx * (minD - d);
    ball.y += ny * (minD - d);
    const vn = ball.vx * nx + ball.vy * ny;
    if (vn < 0) {
      const spd = -vn;
      ball.vx -= (1 + restitution) * vn * nx;
      ball.vy -= (1 + restitution) * vn * ny;
      const tx = -ny, ty = nx;
      ball.omega = ((ball.vx * tx + ball.vy * ty) / ball.r) * (ball.base === 'heavy' ? 0.3 : 0.55);
      if (onHit) onHit(spd, nx, ny);
      return true;
    }
  }
  return false;
}

// Deterministic obstacle & hoop evaluators shared by live physics & aim preview
export function getHoopPosAt(h, tOffset = 0) {
  const y = state.run.bossType === 'moving'
    ? h.baseY + Math.sin(h.motionTime + tOffset * 1.45) * Math.min(54, WORLD_H * 0.065)
    : h.baseY;
  const bbStacks = perkCount('big_backboard');
  const topExt = bbStacks * 36;
  const botExt = bbStacks * 6;
  return {
    x: h.baseX,
    y,
    rimLeftX: h.baseX - h.rimW * 0.5,
    rimRightX: h.baseX + h.rimW * 0.5,
    boardX: h.baseX + h.rimW * 0.5 + 10,
    boardTop: Math.max(4, y - BALL_R * 4.2 - topExt),
    boardBottom: y + BALL_R * 1.3 + botExt
  };
}

export function collideOBBCircle(bx, by, br, cx, cy, w, h, angle = 0) {
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const dx = bx - cx, dy = by - cy;
  const lx = dx * cos + dy * sin;
  const ly = -dx * sin + dy * cos;
  const hw = w * 0.5, hh = h * 0.5;
  const clx = Math.max(-hw, Math.min(hw, lx));
  const cly = Math.max(-hh, Math.min(hh, ly));
  const dlx = lx - clx, dly = ly - cly;
  const d2 = dlx * dlx + dly * dly;
  if (d2 >= br * br) return null;
  let lnx, lny, pen;
  if (d2 < 1e-6) {
    const penX = hw - Math.abs(lx);
    const penY = hh - Math.abs(ly);
    if (penX < penY) {
      lnx = lx < 0 ? -1 : 1;
      lny = 0;
      pen = penX + br;
    } else {
      lnx = 0;
      lny = ly < 0 ? -1 : 1;
      pen = penY + br;
    }
  } else {
    const d = Math.sqrt(d2);
    lnx = dlx / d;
    lny = dly / d;
    pen = br - d;
  }
  return {
    nx: lnx * cos - lny * sin,
    ny: lnx * sin + lny * cos,
    pen
  };
}

export function getGlassPosAt(gp, tOffset = 0) {
  if (gp.hoopAnchor && state.court.hoops.length > 0) {
    return {
      x: gp.x,
      y: getHoopPosAt(state.court.hoops[0], tOffset).y + gp.relY
    };
  }
  return { x: gp.x, y: gp.y };
}

export function getBlockerPosAt(bl, tOffset = 0) {
  const angle = bl.angle || 0;
  const baseX = bl.baseX !== undefined ? bl.baseX : bl.x;
  const anchorBaseY = (bl.hoopAnchor && state.court.hoops.length > 0)
    ? (getHoopPosAt(state.court.hoops[0], tOffset).y + bl.baseRelY)
    : (bl.baseY !== undefined ? bl.baseY : bl.y);
  const offset = Math.sin(bl.phase + tOffset * bl.speed) * bl.amp;
  return {
    x: baseX + offset * (-Math.sin(angle)),
    y: anchorBaseY + offset * Math.cos(angle)
  };
}

export function getBlockerYAt(bl, tOffset = 0) {
  return getBlockerPosAt(bl, tOffset).y;
}

export function getOrbitPosAt(ob, hPos, tOffset = 0) {
  const ang = ob.angle + tOffset * 1.9;
  return {
    x: hPos.x + Math.cos(ang) * ob.dist,
    y: hPos.y + Math.sin(ang) * ob.dist
  };
}

function activateBoomerangCurve(b, isPreview, simCtx = null) {
  if (b.base !== 'boomerang' || b.boomerangActive) return;
  const targetHoop = getActiveHoopForMagnet();
  if (!targetHoop) return;
  const tx = targetHoop.baseX;
  const ty = targetHoop.baseY - 16;
  const dx = tx - b.x, dy = ty - b.y;
  const dist = Math.hypot(dx, dy) || 1;
  b.boomerangActive = true;
  b.boomerangAx = (dx / dist) * 1500;
  b.boomerangAy = (dy / dist) * (dy < 0 ? 1550 : 450);
  b.omega = (b.boomerangAx >= 0 ? 1 : -1) * 16;
  if (!isPreview) {
    state.pools.shockwaves.push({ x: b.x, y: b.y, r: b.r, maxR: b.r * 3.8, life: 0.28, maxLife: 0.28, color: '#FB7185' });
    sound.playChime(2);
  }
}

// Unified micro-integrator used by BOTH live physics AND Aiming Preview
function integrateBallForces(b, dt, isPreview, simCtx = null) {
  const { hoops, lowGBubbles, portals, boostRings } = state.court;
  const run = state.run;
  const prevVy = b.vy;

  const dartG = isSuperBall('dart') ? 0.58 : 0.68;
  let gMult = b.base === 'straight'
    ? 0
    : ((b.base === 'drop' && b.dropTriggered)
      ? 1.2
      : (b.base === 'dart' ? dartG : (b.base === 'heavy' ? 1.75 : 1.0)));
  if (b.base !== 'straight') {
    gMult *= (hasTwist('LOW-G') ? 0.72 : 1.0) * (hasBossCounter('heavy_air') ? 1.25 : 1.0);
    for (let gi = 0; gi < lowGBubbles.length; gi++) {
      const bub = lowGBubbles[gi];
      if (Math.hypot(b.x - bub.x, b.y - bub.y) < bub.r + b.r) {
        gMult *= 0.25;
        b.vy -= 420 * dt;
      }
    }
  }
  if (b.base === 'boomerang' && b.boomerangActive && (isPreview || b.state === 'FLYING')) {
    gMult *= 0.68;
  }

  b.vy += GRAVITY * gMult * dt;
  if (b.base === 'boomerang' && b.boomerangActive && (isPreview || b.state === 'FLYING')) {
    b.vx += b.boomerangAx * dt;
    b.vy += b.boomerangAy * dt;
  }
  const windImmune = b.base === 'heavy' || b.base === 'dart' || b.base === 'straight' || b.base === 'boomerang' || (b.base === 'drop' && b.dropTriggered);
  if (!windImmune && run.windX !== 0) {
    b.vx += run.windX * dt;
  }

  // Apex Lock/Plunge/Curve Triggers for Magnet, Boomerang & Drop Ball (synced for preview & live)
  if ((isPreview || b.state === 'FLYING') && prevVy <= 0 && b.vy > 0) {
    if (b.base === 'magnet' && !b.magnetLocked) {
      b.magnetLocked = true;
      if (!isPreview) {
        state.pools.shockwaves.push({ x: b.x, y: b.y, r: b.r, maxR: b.r * 3.8, life: 0.30, maxLife: 0.30, color: '#FDE047' });
        sound.playChime(2);
      }
    }
    if (b.base === 'boomerang' && !b.boomerangActive) {
      activateBoomerangCurve(b, isPreview, simCtx);
    }
    if (b.base === 'drop' && !b.dropTriggered) {
      b.dropTriggered = true;
      b.vx = 0;
      b.vy = isSuperBall('drop') ? 980 : 780;
      b.omega = 0;
      if (!isPreview) {
        state.pools.shockwaves.push({ x: b.x, y: b.y, r: b.r, maxR: b.r * 3.8, life: 0.28, maxLife: 0.28, color: '#38BDF8' });
        sound.playSlam();
        sound.haptic(16);
      }
    }
  }

  // Magnet Ball: high-arc cylinder homing with distance falloff on Base Magnet (Super untouched)
  if (b.base === 'magnet' && b.magnetLocked && (isPreview || b.state === 'FLYING')) {
    const targetHoop = getActiveHoopForMagnet();
    if (targetHoop) {
      const hTarget = isPreview ? getHoopPosAt(targetHoop, simCtx ? simCtx.tOffset : 0) : targetHoop;
      const tx = hTarget.x;
      const isSuper = isSuperBall('magnet');
      const dist = Math.hypot(tx - b.x, hTarget.y - b.y);
      const rangeScale = isSuper ? 1 : Math.max(0.35, Math.min(1, 1 - (dist - 140) / 220));
      const strength = isSuper ? 12.5 : (6.2 * rangeScale);
      const horizDist = Math.abs(tx - b.x);
      const farT = Math.min(1, Math.max(0, (horizDist - 22) / 58));
      const ty = (hTarget.y - 6) - farT * (isSuper ? 68 : 54);
      const desiredVx = (tx - b.x) * (isSuper ? 5.6 : 4.0);
      const gravLift = farT * (GRAVITY / Math.max(strength, 1)) * (isSuper ? 0.85 : 0.60 * rangeScale);
      const minVy = 240 * (1 - farT) - 340 * farT;
      const desiredVy = Math.max(minVy, (ty - b.y) * (isSuper ? 5.4 : 3.8) + 120 * (1 - farT) - gravLift);
      b.vx += (desiredVx - b.vx) * Math.min(1, strength * dt);
      b.vy += (desiredVy - b.vy) * Math.min(1, strength * dt);
    }
  }

  b.x += b.vx * dt;
  b.y += b.vy * dt;

  // Bouncy Ceiling (Drop Ball triggers plunge immediately; others reflect)
  if (run.hasBouncyCeiling && b.y - b.r < CEILING_Y && b.vy < 0) {
    const roofLvl = getPlaystyleLevel('roof_shot');
    if (b.base === 'drop' && !b.dropTriggered) {
      b.y = CEILING_Y + b.r;
      b.dropTriggered = true;
      b.vx = 0;
      b.vy = isSuperBall('drop') ? 980 : 780;
      b.omega = 0;
      registerBounce(b);
      if (roofLvl > 0) {
        b.touchedCeiling = true;
        if (roofLvl >= 3) b.tempSmasher = true;
      }
      if (!isPreview) {
        run.ceilingPulse = 1.0;
        run.ceilingHitX = b.x;
        state.pools.shockwaves.push({ x: b.x, y: b.y, r: b.r, maxR: b.r * 3.8, life: 0.28, maxLife: 0.28, color: '#38BDF8' });
        sound.playSlam();
        sound.haptic(16);
        spawnParticles(b.x, CEILING_Y + 4, 10, '#38BDF8', 40, 150, 0.32, 'spark');
        if (roofLvl > 0) {
          const roofMult = roofLvl >= 3 ? 3 : (roofLvl === 2 ? 2.25 : 1.75);
          spawnBounceProcCallout(b, b.x, CEILING_Y + 26, `ROOF x${roofMult}`, '#2DD4BF', { onceKey: 'roof' });
        } else {
          emitGenericBounceProc(b, b.x, CEILING_Y + 26);
        }
      } else if (simCtx) {
        simCtx.contacts.push({ x: b.x, y: CEILING_Y + b.r, kind: 'bounce' });
        simCtx.bouncedThisStep = true;
      }
    } else {
      b.y = CEILING_Y + b.r;
      b.vy = -b.vy * (b.base === 'super' ? 0.96 : 0.86);
      if (b.base === 'magnet' && !b.magnetLocked) {
        b.magnetLocked = true;
        if (!isPreview) {
          state.pools.shockwaves.push({ x: b.x, y: b.y, r: b.r, maxR: b.r * 3.8, life: 0.30, maxLife: 0.30, color: '#FDE047' });
          sound.playChime(2);
        }
      }
      if (b.base === 'boomerang' && !b.boomerangActive) {
        activateBoomerangCurve(b, isPreview, simCtx);
      }
      if (roofLvl > 0) {
        b.touchedCeiling = true;
        if (roofLvl >= 2 && b.vx > 0) {
          b.vx *= 1.15;
        }
        if (roofLvl >= 3) b.tempSmasher = true;
      }
      if (!isPreview) {
        registerBounce(b);
        run.ceilingPulse = 1.0;
        run.ceilingHitX = b.x;
        sound.playBumper(); sound.haptic(18);
        spawnParticles(b.x, CEILING_Y + 4, 10, '#2DD4BF', 40, 150, 0.32, 'spark');
        if (roofLvl > 0) {
          const roofMult = roofLvl >= 3 ? 3 : (roofLvl === 2 ? 2.25 : 1.75);
          spawnBounceProcCallout(b, b.x, CEILING_Y + 26, `ROOF x${roofMult}`, '#2DD4BF', { onceKey: 'roof' });
        } else {
          emitGenericBounceProc(b, b.x, CEILING_Y + 26);
        }
      } else if (simCtx) {
        registerBounce(b);
        simCtx.contacts.push({ x: b.x, y: b.y, kind: 'bounce' });
        simCtx.bouncedThisStep = true;
      }
    }
  }

  // Portal Pairs (Blue -> Orange)
  if (b.portalCd > 0) b.portalCd -= dt;
  if (b.portalCd <= 0) {
    for (let pi = 0; pi < portals.length; pi++) {
      const pt = portals[pi];
      if (Math.hypot(b.x - pt.x, b.y - pt.y) < pt.r + b.r * 0.4) {
        b.x = pt.outX; b.y = pt.outY;
        b.portalCd = 0.35;
        b.usedPortal = true;
        if (!isPreview) {
          sound.playPortal(); sound.haptic(18);
          spawnParticles(pt.x, pt.y, 12, '#38BDF8', 40, 140, 0.35);
          spawnParticles(pt.outX, pt.outY, 14, '#FB923C', 40, 160, 0.35);
        }
        break;
      }
    }
  }

  // Boost Rings
  if (b.boostCd > 0) b.boostCd -= dt;
  if (b.boostCd <= 0) {
    for (let bi = 0; bi < boostRings.length; bi++) {
      const br = boostRings[bi];
      if (Math.hypot(b.x - br.x, b.y - br.y) < br.r + b.r * 0.5) {
        const spd = Math.max(760, Math.hypot(b.vx, b.vy) * 1.45);
        b.vx = Math.cos(br.angle) * spd;
        b.vy = Math.sin(br.angle) * spd;
        b.boostCd = 0.3;
        if (!isPreview) {
          br.pulse = 1;
          sound.playBoost(); sound.haptic(18);
          spawnParticles(br.x, br.y, 14, '#4ADE80', 60, 180, 0.35);
        }
        break;
      }
    }
  }

  // Playable Left Wall — Locked behind Wall Rider Playstyle & disabled by Dead Walls
  if (hasPlaystyle('wall_rider') && !hasBossCounter('dead_walls') && b.x - b.r < 0 && b.vx < 0) {
    const wrLvl = getPlaystyleLevel('wall_rider');
    const wallRest = wrLvl >= 3 ? 1.02 : (wrLvl === 2 ? 0.88 : (b.base === 'super' ? 0.95 : 0.75));
    b.x = b.r;
    b.vx = -b.vx * wallRest;
    b.hitLeftWall = true;
    if (!isPreview) {
      registerBounce(b);
      run.leftWallFlash.y = b.y;
      run.leftWallFlash.life = 1.0;
      sound.playWallBounce(); sound.haptic(18);
      spawnParticles(4, b.y, 10, '#38BDF8', 40, 140, 0.3);
      const lbl = wrLvl >= 3 ? 'WALL x3' : (wrLvl === 2 ? 'WALL x2' : 'WALL x1.5');
      spawnBounceProcCallout(b, 64, b.y - 18, lbl, '#38BDF8', { onceKey: 'wall' });
    } else if (simCtx) {
      registerBounce(b);
      simCtx.contacts.push({ x: b.x, y: b.y, kind: 'bounce' });
      simCtx.bouncedThisStep = true;
    }
  }
}

export function triggerRingCheck(b, prevX, prevY, ringList, isSpawned) {
  if (b.flightTime < 0.18) return;
  const rmLvl = getPlaystyleLevel('ring_master');
  const rmMinMult = rmLvl === 3 ? 4 : (rmLvl === 2 ? 3 : (rmLvl === 1 ? 2.5 : 1));
  const maxRingCap = rmLvl >= 3 ? 64 : (rmLvl === 2 ? 32 : (rmLvl === 1 ? 16 : 8));
  if (!b.hitRingRefs) b.hitRingRefs = [];
  if (typeof b.ringsPassed !== 'number') b.ringsPassed = 0;

  for (let ri = 0; ri < ringList.length; ri++) {
    const rg = ringList[ri];
    if (b.hitRingRefs.includes(rg)) continue;
    if (rmLvl < 3 && !rg.persistent && rg.hit) continue;
    const d = distToSegment(rg.x, rg.y, prevX, prevY, b.x, b.y);
    if (d < b.r + rg.r * 0.9) {
      b.hitRingRefs.push(rg);
      if (rmLvl < 3 && !rg.persistent) rg.hit = true;
      rg.flash = 1.0;
      const mult = Math.max(rg.mult || 2, rmMinMult);
      b.ringMultHit = b.ringsPassed === 0 ? mult : Math.min(maxRingCap, b.ringMultHit * mult);
      b.ringsPassed++;
      const fxColor = rg.color || '#FACC15';
      state.pools.shockwaves.push({ x: rg.x, y: rg.y, r: rg.r * 0.7, maxR: rg.r * 2.6, life: 0.30, maxLife: 0.30, color: fxColor });
      sound.playChime(4);
      sound.haptic(18);
      spawnParticles(rg.x, rg.y, 16, fxColor, 50, 170, 0.42);
      const label = b.ringsPassed > 1 ? `RING STACK x${b.ringMultHit}` : `RING x${b.ringMultHit}`;
      spawnCallout(label, rg.x, rg.y - 22, fxColor, 0.98);
    }
  }
}

function recordGhostPhase(b, ref, px, py) {
  if (!b.phasedRefs) b.phasedRefs = [];
  if (b.phasedRefs.includes(ref)) return;
  b.phasedRefs.push(ref);
  b.phasedCount = (b.phasedCount || 0) + 1;
  spawnParticles(px, py, 8, '#A78BFA', 35, 115, 0.3);
  if (b.base === 'ghost') {
    const isPhantom = isSuperBall('ghost');
    const pMult = 1 + b.phasedCount * (isPhantom ? 2 : 1);
    spawnBounceProcCallout(b, px, py - 18, `${isPhantom ? 'PHANTOM' : 'PHASE'} x${pMult}`, '#C084FC');
  }
}

function handleBallScored(ball, hoop, callbacks) {
  const { hoops } = state.court;
  const run = state.run;

  const rmLvl = getPlaystyleLevel('rainmaker');
  const wrLvl = getPlaystyleLevel('wall_rider');
  const aoLvl = getPlaystyleLevel('alley_oop');
  const psLvl = getPlaystyleLevel('pure_sniper');
  const pwLvl = getPlaystyleLevel('pinball_wizard');
  const bspLvl = getPlaystyleLevel('bank_shot_pro');
  const rsLvl = getPlaystyleLevel('roof_shot');
  const ringLvl = getPlaystyleLevel('ring_master');
  const gsLvl = getPlaystyleLevel('gravity_slam');

  ball.state = 'SCORED';
  run.shotScoredCount++;
  if (run.shotScoredCount === 1) run.makeStreak++;
  const heavyWhip = (ball.base === 'heavy' && isSuperBall('heavy')) ? 185 : (ball.base === 'heavy' ? 140 : 95);
  hoop.flexVel = heavyWhip;
  run.crowdHype = 1.0;

  const isBankShot = ball.touchedBoard;
  const isGlassBank = bspLvl > 0 && isBankShot;
  const isSwish = (!ball.touchedRim && !ball.touchedBoard) || isGlassBank || (gsLvl >= 2 && ball.slamUsed) || !!ball.horseshoeScored;
  const isRainmaker = rmLvl > 0 && ball.peakY <= RAINMAKER_Y;
  const isBank = isBankShot && !isGlassBank;
  const isPureSwish = isSwish && ball.bounces === 0 && !ball.hasSplit && ball.base !== 'split';

  run.streak = isSwish ? run.streak + 1 : 0;
  if (run.bossType === 'shrink_portals') run.shrinkCount++;

  if ((hasRiskDownside('swish_only') || hasBossCounter('swish_only')) && !isSwish) {
    run.pureStreak = 0;
    if (!run.throwScored) run.makeStreak = 0;
    logShot({
      ball: ball.base,
      isSuper: isSuperBall(ball.base),
      result: 'RIM_IN_ZERO',
      basePts: 0,
      totalMult: 0,
      finalPts: 0,
      bounces: ball.bounces,
      floorBounces: ball.floorBounces,
      ringsPassed: 0,
      phasedCount: 0,
      tags: ['RIM-IN: 0 PTS']
    });
    sound.playRim(500);
    spawnCallout('RIM-IN: 0 PTS', hoop.x - 12, hoop.y - 28, '#FCA5A5', 1.0);
    return;
  }

  if (!run.throwScored) {
    run.throwScored = true;
    run.runScoredThrows++;
    if (run.makeStreak === 0) run.makeStreak = 1;
  }
  if (run.makeStreak > run.bestStreak) run.bestStreak = run.makeStreak;

  let base = isSwish ? 4 : 2;
  const tags = [{ text: isSwish ? 'SWISH +4' : 'MAKE +2', color: isSwish ? '#FFB84D' : '#FFFFFF' }];

  if (hasRiskReward('base_plus8')) {
    base += 8;
    tags.push({ text: 'BASE +8', color: '#FDE047' });
  }
  if (ball.base === 'straight') {
    base += 3;
    tags.push({ text: 'STRAIGHT +3', color: '#A3E635' });
  }
  if (isSwish && ball.base === 'dart' && isSuperBall('dart')) {
    base += 6;
    tags.push({ text: 'LASER +6', color: '#22D3EE' });
  }
  if (hasBoost('power_shot')) {
    base += 3;
    tags.push({ text: 'POWER +3', color: '#FB923C' });
  }
  if (ball.base === 'heavy') {
    const titanIron = isSuperBall('heavy');
    const heavyPts = (titanIron ? 8 : 4) + (hasPerk('heavy_hitter') ? 2 : 0);
    base += heavyPts;
    tags.push({ text: titanIron ? `TITAN +${heavyPts}` : `HEAVY +${heavyPts}`, color: titanIron ? '#FDE047' : '#94A3B8' });
  }
  if (isRainmaker) {
    base += 5;
    tags.push({ text: 'RAINMAKER +5', color: '#FDE047' });
  }
  if (isBank) {
    base += 2;
    tags.push({ text: 'BANK +2', color: '#7DD3FC' });
  }
  if (ball.bounces > 0) {
    const bumperHits = Math.min(ball.bounces, ball.bumperBounces || 0);
    const otherHits = Math.max(0, ball.bounces - bumperHits);
    const bumperPer = pwLvl === 3 ? 12 : (pwLvl === 2 ? 8 : (pwLvl === 1 ? 5 : 2));
    const bonus = bumperHits * bumperPer + otherHits * 2;
    base += bonus;
    tags.push({ text: `RICOCHET +${bonus}`, color: '#F0ABFC' });
  }
  if (ball.shatteredSomething) {
    const shatterBonus = hasPerk('heavy_hitter') ? 6 : 3;
    base += shatterBonus;
    tags.push({ text: `SHATTER +${shatterBonus}`, color: '#22D3EE' });
  }
  if (ringLvl > 0 && ball.ringsPassed > 0) {
    const rmBase = ball.ringsPassed * (ringLvl === 3 ? 8 : (ringLvl === 2 ? 5 : 3));
    base += rmBase;
    tags.push({ text: `RING MASTER +${rmBase}`, color: '#FACC15' });
  }
  if (ball.horseshoeScored) {
    base += 4;
    tags.push({ text: 'RINGER +4', color: '#FDE047' });
  }
  if (isSwish && ball.base === 'magnet' && ball.magnetLocked && isSuperBall('magnet')) {
    base += 4;
    tags.push({ text: 'SUPER MAGNET +4', color: '#FDE047' });
  }
  if (bspLvl > 0 && isBankShot) {
    const bspBase = bspLvl === 3 ? 12 : (bspLvl === 2 ? 8 : 4);
    base += bspBase;
    tags.push({ text: `BANK PRO +${bspBase}`, color: '#7DD3FC' });
  }
  if (gsLvl > 0 && ball.slamUsed) {
    const slamBase = gsLvl === 3 ? 18 : (gsLvl === 2 ? 12 : 6);
    base += slamBase;
    tags.push({ text: `SLAM +${slamBase}`, color: '#38BDF8' });
  }
  if (hasPerk('full_arsenal')) {
    const uniqueSpecials = new Set(run.persistentRack.filter(id => id !== 'standard')).size;
    const uniqueSupers = Object.keys(run.superBalls).filter(id => run.superBalls[id]).length;
    const arsenalPts = (uniqueSpecials + uniqueSupers) * 3;
    if (arsenalPts > 0) {
      base += arsenalPts;
      tags.push({ text: `ARSENAL +${arsenalPts}`, color: '#FDE047' });
    }
  }

  let mult = 1;
  if (hasPerk('hot_hand') && run.makeStreak >= 2) {
    const hhMult = Math.min(3.0, +(1 + (run.makeStreak - 1) * 0.2).toFixed(1));
    mult *= hhMult;
    tags.push({ text: `HOT HAND x${hhMult}`, color: '#FB923C' });
  }
  if (isRainmaker) {
    const m = rmLvl === 3 ? 3 : (rmLvl === 2 ? 2.5 : 2);
    mult *= m;
    tags.push({ text: `RAINMAKER x${m}`, color: '#FDE047' });
  }
  if (wrLvl > 0 && ball.hitLeftWall) {
    const m = wrLvl === 3 ? 3.0 : (wrLvl === 2 ? 2.0 : 1.5);
    mult *= m;
    tags.push({ text: `WALL RIDER x${m}`, color: '#38BDF8' });
  }
  if (aoLvl > 0 && ball.floorBounces > 0) {
    const step = aoLvl === 3 ? 2.0 : (aoLvl === 2 ? 1.5 : 1.0);
    const aoMult = +(1 + ball.floorBounces * step).toFixed(1);
    mult *= aoMult;
    tags.push({ text: `ALLEY-OOP x${aoMult}`, color: '#22D3EE' });
  }
  if (psLvl > 0) {
    if (isPureSwish) {
      run.pureStreak++;
      const cap = psLvl === 3 ? 7 : (psLvl === 2 ? 5 : 3.5);
      const m = Math.min(cap, +(1 + run.pureStreak * 0.75).toFixed(2));
      mult *= m;
      tags.push({ text: `SNIPER x${m}`, color: '#FDE047' });
    }
  }
  if (pwLvl > 0 && ball.bounces > 0) {
    const step = pwLvl === 3 ? 1.0 : (pwLvl === 2 ? 0.75 : 0.5);
    const m = 1 + ball.bounces * step;
    mult *= m;
    tags.push({ text: `PINBALL x${m}`, color: '#F0ABFC' });
  }
  if (bspLvl > 0 && isBankShot) {
    const m = bspLvl === 3 ? 2.5 : (bspLvl === 2 ? 2.0 : 1.5);
    mult *= m;
    tags.push({ text: `BANK PRO x${m}`, color: '#7DD3FC' });
  }
  if (rsLvl > 0 && ball.touchedCeiling) {
    const m = rsLvl === 3 ? 3 : (rsLvl === 2 ? 2.25 : 1.75);
    mult *= m;
    tags.push({ text: `ROOF SHOT x${m}`, color: '#2DD4BF' });
  }
  if (gsLvl > 0 && ball.slamUsed) {
    const m = gsLvl === 3 ? 2.25 : (gsLvl === 2 ? 2.0 : 1.5);
    mult *= m;
    tags.push({ text: `SLAM x${m}`, color: '#38BDF8' });
  }
  if (ball.base === 'super' && ball.bounces > 0) {
    const isTurbo = isSuperBall('super');
    const step = isTurbo ? 2 : 1;
    const sMult = 1 + ball.bounces * step;
    mult *= sMult;
    tags.push({ text: `${isTurbo ? 'TURBO BOUNCE' : 'BOUNCY'} x${sMult}`, color: '#E879F9' });
  }
  if (ball.base === 'ghost' && ball.phasedCount > 0) {
    const isPhantom = isSuperBall('ghost');
    const pMult = 1 + ball.phasedCount * (isPhantom ? 2 : 1);
    mult *= pMult;
    tags.push({ text: `${isPhantom ? 'PHANTOM' : 'PHASE'} x${pMult}`, color: '#C084FC' });
  }
  if (ball.base === 'drop' && ball.dropTriggered && isSuperBall('drop')) {
    mult *= 2;
    tags.push({ text: 'METEOR x2', color: '#38BDF8' });
  }
  if (ball.base === 'straight' && (ball.bounces > 0 || ball.touchedBoard || ball.touchedCeiling || ball.hitLeftWall || ball.floorBounces > 0)) {
    const isRailgun = isSuperBall('straight');
    const stMult = isRailgun ? 2.0 : 1.5;
    mult *= stMult;
    tags.push({ text: isRailgun ? 'RAILGUN x2' : 'STRAIGHT x1.5', color: '#A3E635' });
  }
  if (ball.horseshoeScored) {
    mult *= 1.5;
    tags.push({ text: 'HORSESHOE x1.5', color: '#FB7185' });
  }
  if (ball.ringMultHit > 1) {
    mult *= ball.ringMultHit;
    tags.push({ text: `RING x${ball.ringMultHit}`, color: '#FACC15' });
  }
  if (isSwish && hasRiskReward('swish_x2')) {
    mult *= 2;
    tags.push({ text: 'BIG SWISH x2', color: '#38BDF8' });
  }
  if (hasRiskReward('all_x25')) {
    mult *= 2.5;
    tags.push({ text: 'PACT x2.5', color: '#FCA5A5' });
  }
  if (hasBoost('double_fever')) {
    mult *= 2;
    tags.push({ text: 'FEVER x2', color: '#2DD4BF' });
  }
  if (isOnFire()) {
    mult *= 2;
    tags.push({ text: 'ON FIRE x2', color: '#FB923C' });
  }
  if (run.shotScoredCount === 2) {
    mult *= 2;
    tags.push({ text: 'DOUBLE MAKE! x2', color: '#38BDF8' });
  } else if (run.shotScoredCount >= 3) {
    mult *= 3;
    tags.push({ text: 'TRIPLE MAKE! x3', color: '#FDE047' });
  }
  if (ball.isLastBall) {
    const clutchMult = hasPerk('clutch_closer') ? 2.5 : 1.5;
    mult *= clutchMult;
    tags.push({ text: `CLUTCH x${clutchMult}`, color: '#4ADE80' });
  }

  if (run.bossType === 'twins') {
    if (run.lastTwinScoredIdx !== -1 && run.lastTwinScoredIdx !== hoop.idx) {
      mult *= 3;
      tags.push({ text: 'TWIN RIMS x3', color: '#38BDF8' });
    }
    run.twinScoredThisShot = true;
    run.lastTwinHoopScoredIdx = hoop.idx;
  }

  const finalPts = Math.round(base * mult);

  const isSwishRefund = isSwish && ((isRainmaker && rmLvl >= 2) || hasRiskReward('swish_refund'));
  const isSniperRefund = psLvl >= 3 && isPureSwish && run.pureStreak % 3 === 0;
  if ((isSwishRefund || isSniperRefund) && !run.shotRefunded) {
    run.shotRefunded = true;
    if (run.roundRefunds < 5) {
      run.roundQueue.push(ball.base);
      run.roundRefunds++;
      tags.push({ text: isSniperRefund ? 'SNIPER +1!' : '+1 BALL!', color: '#4ADE80' });
    } else {
      tags.push({ text: 'REFUND CAP', color: '#94A3B8' });
    }
  }

  if (ringLvl >= 2 || (ringLvl === 1 && isSwish)) {
    const spawnX = ball.hasApex ? Math.max(42, Math.min(WORLD_W - 70, ball.apexX)) : (hoop.x - 110);
    const spawnY = ball.hasApex ? Math.max(CEILING_Y + 34, Math.min(FLOOR_Y - 120, ball.apexY)) : (hoop.y - 45);
    spawnPersistentRing(spawnX, spawnY, 2);
  } else if ((isSwish && isRainmaker && rmLvl >= 3) || (bspLvl >= 3 && isBankShot)) {
    spawnPersistentRing(hoop.x - 54, hoop.y - 64, 2);
  }

  run.roundScore += finalPts;
  run.totalScore += finalPts;
  run.currentShotScore += finalPts;
  if (run.currentShotScore > run.bestShot) {
    run.bestShot = run.currentShotScore;
  }
  if (run.bestShot > run.bestShotEver) {
    run.bestShotEver = run.bestShot;
    run.isNewBestShot = true;
    if (callbacks.onSaveBestShot) callbacks.onSaveBestShot(run.bestShotEver);
  }
  if (run.totalScore > run.bestScore) {
    run.bestScore = run.totalScore;
    run.isNewBestRun = true;
    if (callbacks.onSaveBest) callbacks.onSaveBest(run.bestScore);
  }

  if (isSwish) hoop.swishFlash = 0.28;

  sound.playSwish();
  sound.haptic([15, 25, 25]);
  // 2-tier arcade combo callout stack: bold hero score + compact 2-column modifier pills
  const modTags = tags.slice(0, 8);
  const gridRows = Math.ceil(modTags.length / 2);
  const baseX = Math.max(106, Math.min(WORLD_W - 106, hoop.x - 10));
  const heroY = Math.max(CEILING_Y + 34, Math.min(FLOOR_Y - 160, hoop.y - 46 - gridRows * 14));
  spawnCallout(`+${finalPts}`, baseX, heroY, isSwish ? '#FEF08A' : '#FFFFFF', finalPts >= 20 ? 1.38 : 1.18, 0, 'hero');
  sound.playChime(isSwish ? 1 : 0);

  for (let i = 0; i < modTags.length; i++) {
    const t = modTags[i];
    const row = Math.floor(i / 2);
    const col = i % 2;
    const isLastOdd = (i === modTags.length - 1) && (modTags.length % 2 === 1);
    const px = isLastOdd ? baseX : baseX + (col === 0 ? -50 : 50);
    const py = heroY + 24 + row * 22;
    setTimeout(() => sound.playChime(Math.min(6, i + (isSwish ? 1 : 0))), (i + 1) * 65);
    spawnCallout(t.text, px, py, t.color, 1, 0.05 + row * 0.05, 'pill');
  }

  if (finalPts >= 20 || run.shotScoredCount >= 2) {
    run.hitStop = 0.04;
    triggerShake(3.4, 0.16);
    spawnParticles(hoop.x, hoop.y + 14, 28, '#FFB84D', 70, 270, 0.7);
  } else {
    spawnParticles(hoop.x, hoop.y + 14, 14, isSwish ? '#FFB84D' : '#FFFFFF', 45, 180, 0.5);
  }

  logShot({
    ball: ball.base,
    isSuper: isSuperBall(ball.base),
    result: isSwish ? 'SWISH' : 'RIM_IN',
    basePts: base,
    totalMult: +mult.toFixed(2),
    finalPts,
    bounces: ball.bounces,
    floorBounces: ball.floorBounces,
    ringsPassed: ball.ringsPassed || 0,
    phasedCount: ball.phasedCount || 0,
    tags: tags.map(t => t.text)
  });

  if (callbacks.onHUDUpdate) callbacks.onHUDUpdate();
}

function resolvePreviewableCollisions(b, prevX, prevY, dt, isPreview, simCtx, callbacks = {}) {
  const {
    hoops, bumpers, orbitBumpers, bouncePads, blockers, glassPanes
  } = state.court;
  const run = state.run;
  const isGhost = (b.base === 'ghost' || b.tempGhost);
  const isMeteorDrop = b.base === 'drop' && b.dropTriggered && isSuperBall('drop');
  const isRailgun = b.base === 'straight' && isSuperBall('straight');
  const isSmasher = (b.base === 'heavy' || isMeteorDrop || b.tempSmasher);
  const isGlassBlockerSmasher = isSmasher || isRailgun;
  const maxBumperBreaks = b.base === 'heavy' ? (isSuperBall('heavy') ? 2 : 1) : (isMeteorDrop ? 1 : 0);
  const tOffset = isPreview ? simCtx.tOffset : 0;

  const isBroken = (obj) => obj.broken || (isPreview && simCtx.broken.has(obj));
  const isStunned = (obj) => obj.stunned || (isPreview && simCtx.broken.has(obj));
  const recordPhase = (ref, px, py) => {
    if (isPreview) {
      if (simCtx.phased.has(ref)) return;
      simCtx.phased.add(ref);
      simCtx.contacts.push({ x: px, y: py, kind: 'phase' });
    } else {
      recordGhostPhase(b, ref, px, py);
    }
  };

  // 1. Ghost Ball Phasing through obstacles
  if (b.base === 'ghost' && (isPreview || b.state === 'FLYING')) {
    for (let gi = 0; gi < glassPanes.length; gi++) {
      const gp = glassPanes[gi];
      if (isBroken(gp)) continue;
      const gpPos = isPreview ? getGlassPosAt(gp, tOffset) : gp;
      if (collideOBBCircle(b.x, b.y, b.r, gpPos.x, gpPos.y, gp.w, gp.h, gp.angle || 0)) {
        recordPhase(gp, b.x, b.y);
      }
    }
    for (let pi = 0; pi < bumpers.length; pi++) {
      const bp = bumpers[pi];
      if (isBroken(bp)) continue;
      if (Math.hypot(b.x - bp.x, b.y - bp.y) < b.r + bp.r) recordPhase(bp, b.x, b.y);
    }
    if (orbitBumpers.length > 0 && hoops.length > 0) {
      const hPos0 = isPreview ? getHoopPosAt(hoops[0], tOffset) : hoops[0];
      for (let oi = 0; oi < orbitBumpers.length; oi++) {
        const ob = orbitBumpers[oi];
        const op = isPreview
          ? getOrbitPosAt(ob, hPos0, tOffset)
          : { x: hPos0.x + Math.cos(ob.angle) * ob.dist, y: hPos0.y + Math.sin(ob.angle) * ob.dist };
        if (Math.hypot(b.x - op.x, b.y - op.y) < b.r + ob.r) recordPhase(ob, b.x, b.y);
      }
    }
    for (let li = 0; li < blockers.length; li++) {
      const bl = blockers[li];
      if (isStunned(bl)) continue;
      const blPos = isPreview ? getBlockerPosAt(bl, tOffset) : bl;
      if (collideOBBCircle(b.x, b.y, b.r, blPos.x, blPos.y, bl.w, bl.h, bl.angle || 0)) {
        recordPhase(bl, b.x, b.y);
      }
    }
  }

  // 2. Glass Panes
  if (!isGhost) {
    for (let gi = 0; gi < glassPanes.length; gi++) {
      const gp = glassPanes[gi];
      if (isBroken(gp)) continue;
      const gpPos = isPreview ? getGlassPosAt(gp, tOffset) : gp;
      const hit = collideOBBCircle(b.x, b.y, b.r, gpPos.x, gpPos.y, gp.w, gp.h, gp.angle || 0);
      if (hit) {
        const passThrough = isGlassBlockerSmasher;
        if (isPreview) {
          simCtx.broken.add(gp);
          if (passThrough) {
            simCtx.contacts.push({ x: b.x, y: b.y, kind: 'smash' });
          } else {
            b.x += hit.nx * hit.pen; b.y += hit.ny * hit.pen;
            const vn = b.vx * hit.nx + b.vy * hit.ny;
            if (vn < 0) {
              const rest = b.base === 'super' ? 0.92 : 0.68;
              b.vx -= (1 + rest) * vn * hit.nx; b.vy -= (1 + rest) * vn * hit.ny;
              registerBounce(b);
              simCtx.contacts.push({ x: b.x, y: b.y, kind: 'bounce' });
              simCtx.bouncedThisStep = true;
            }
          }
        } else {
          gp.broken = true;
          b.shatteredSomething = true;
          sound.playShatter();
          sound.haptic(isGlassBlockerSmasher ? 40 : 18);
          spawnParticles(gp.x, gp.y, 16, '#BAE6FD', 60, 220, 0.5, 'shard');
          spawnParticles(gp.x, gp.y, 6, '#E0F2FE', 80, 260, 0.45, 'shard');
          spawnCallout('SHATTER!', gp.x, gp.y - 26, '#BAE6FD', 0.95, 0, 'pill');
          if (!passThrough) {
            b.x += hit.nx * hit.pen; b.y += hit.ny * hit.pen;
            const vn = b.vx * hit.nx + b.vy * hit.ny;
            if (vn < 0) {
              const rest = b.base === 'super' ? 0.92 : 0.68;
              b.vx -= (1 + rest) * vn * hit.nx; b.vy -= (1 + rest) * vn * hit.ny;
              registerBounce(b);
              emitGenericBounceProc(b, b.x, b.y - 18);
            }
          }
        }
      }
    }
  }

  // 3. Bumpers, Orbiting Guards & Blockers
  if (!isGhost) {
    for (let pi = 0; pi < bumpers.length; pi++) {
      const bp = bumpers[pi];
      if (isBroken(bp)) continue;
      const rest = b.base === 'super' ? 1.05 : (b.base === 'heavy' ? 0.72 : 0.95);
      collideCircle(b, bp.x, bp.y, bp.r, rest, () => {
        registerBounce(b, true);
        const breaksUsed = isPreview ? simCtx.bumperBreaksUsed : run.bumpersBrokenThisRound;
        if (maxBumperBreaks > 0 && breaksUsed < maxBumperBreaks) {
          if (isPreview) {
            simCtx.broken.add(bp);
            simCtx.bumperBreaksUsed++;
            simCtx.contacts.push({ x: b.x, y: b.y, kind: 'smash' });
            simCtx.bouncedThisStep = true;
          } else {
            bp.broken = true;
            run.bumpersBrokenThisRound++;
            b.shatteredSomething = true;
            run.hitStop = 0.03;
            triggerShake(3.6, 0.16);
            sound.playShatter(); sound.haptic(40);
            spawnParticles(bp.x, bp.y, 16, '#FDE047', 70, 240, 0.52, 'spark');
            spawnParticles(bp.x, bp.y, 8, '#FB923C', 90, 270, 0.42, 'spark');
            spawnCallout('SHATTERED!', bp.x, bp.y - 22, '#22D3EE', 1.0, 0, 'pill');
          }
        } else if (isPreview) {
          simCtx.contacts.push({ x: b.x, y: b.y, kind: 'bounce' });
          simCtx.bouncedThisStep = true;
        } else {
          bp.pulse = 1;
          sound.playBumper(); sound.haptic(18);
          spawnParticles(bp.x, bp.y, 8, '#22D3EE', 50, 150, 0.3, 'spark');
          emitGenericBounceProc(b, bp.x, bp.y - 24);
        }
      });
    }

    if (orbitBumpers.length > 0 && hoops.length > 0) {
      const hPos0 = isPreview ? getHoopPosAt(hoops[0], tOffset) : hoops[0];
      for (let oi = 0; oi < orbitBumpers.length; oi++) {
        const ob = orbitBumpers[oi];
        const op = isPreview
          ? getOrbitPosAt(ob, hPos0, tOffset)
          : { x: hPos0.x + Math.cos(ob.angle) * ob.dist, y: hPos0.y + Math.sin(ob.angle) * ob.dist };
        collideCircle(b, op.x, op.y, ob.r, 0.85, () => {
          registerBounce(b, true);
          if (isPreview) {
            simCtx.contacts.push({ x: b.x, y: b.y, kind: 'bounce' });
            simCtx.bouncedThisStep = true;
          } else {
            sound.playBumper(); sound.haptic(18);
            emitGenericBounceProc(b, op.x, op.y - 20);
          }
        });
      }
    }

    // 4. Blockers (rotated OBB)
    for (let li = 0; li < blockers.length; li++) {
      const bl = blockers[li];
      if (isStunned(bl)) continue;
      const blPos = isPreview ? getBlockerPosAt(bl, tOffset) : bl;
      const hit = collideOBBCircle(b.x, b.y, b.r, blPos.x, blPos.y, bl.w, bl.h, bl.angle || 0);
      if (hit) {
        if (isGlassBlockerSmasher) {
          if (isPreview) {
            simCtx.broken.add(bl);
            simCtx.contacts.push({ x: b.x, y: b.y, kind: 'smash' });
          } else {
            bl.stunned = true;
            b.shatteredSomething = true;
            run.hitStop = 0.035;
            triggerShake(4.0, 0.18);
            sound.playThud(1100, true); sound.haptic(40);
            spawnParticles(bl.x, bl.y, 16, '#FDE047', 80, 260, 0.5, 'spark');
            spawnParticles(bl.x, bl.y, 8, '#FB923C', 60, 220, 0.45, 'spark');
            spawnCallout('SMASHED!', bl.x, bl.y - 24, '#FACC15', 1.05, 0, 'pill');
          }
          continue;
        }
        b.x += hit.nx * hit.pen; b.y += hit.ny * hit.pen;
        const vn = b.vx * hit.nx + b.vy * hit.ny;
        if (vn < 0) {
          const rest = b.base === 'super' ? 0.94 : 0.72;
          b.vx -= (1 + rest) * vn * hit.nx; b.vy -= (1 + rest) * vn * hit.ny;
          registerBounce(b, true);
          if (isPreview) {
            simCtx.contacts.push({ x: b.x, y: b.y, kind: 'bounce' });
            simCtx.bouncedThisStep = true;
          } else {
            sound.playThud(-vn, false); sound.haptic(18);
            emitGenericBounceProc(b, b.x, b.y - 20);
          }
        }
      }
    }
  }

  // 5. Hoops: Shield Cap, Rim Posts, Backboard & Swept Scoring Gate
  const softStacks = perkCount('soft_rim');
  const rimRest = b.base === 'super' ? 0.9 : (softStacks >= 2 ? 0.28 : (softStacks === 1 ? 0.40 : 0.58));
  for (let hi = 0; hi < hoops.length; hi++) {
    const h = hoops[hi];
    const hPos = isPreview ? getHoopPosAt(h, tOffset) : null;
    const hx = isPreview ? hPos.x : h.x;
    const ry = isPreview ? hPos.y : (h.y + h.flexOffset);
    const rimLeftX = isPreview ? hPos.rimLeftX : h.rimLeftX;
    const rimRightX = isPreview ? hPos.rimRightX : h.rimRightX;
    const boardX = isPreview ? hPos.boardX : h.boardX;
    const boardTop = isPreview ? hPos.boardTop : h.boardTop;
    const boardBottom = isPreview ? hPos.boardBottom : h.boardBottom;
    const isCapped = (h.shielded && !isGhost) || h.twinLocked;

    if (isCapped && (isPreview || b.state === 'FLYING')) {
      if (b.x > rimLeftX && b.x < rimRightX && Math.abs(b.y - (ry - 6)) < b.r + 5 && b.vy > 0) {
        b.y = ry - 6 - b.r - 5;
        b.vy = -Math.abs(b.vy) * 0.75;
        if (isPreview) {
          simCtx.contacts.push({ x: b.x, y: b.y, kind: 'bounce' });
          simCtx.bouncedThisStep = true;
        } else {
          sound.playRim(600); sound.haptic(18);
        }
      }
    }

    const onRim = (spd) => {
      if (softStacks > 0) {
        b.vx *= softStacks >= 2 ? 0.74 : 0.84;
      }
      if (isPreview) {
        if (spd > 60) {
          simCtx.contacts.push({ x: b.x, y: b.y, kind: 'bounce' });
          simCtx.bouncedThisStep = true;
        }
      } else if (spd > 60) {
        b.touchedRim = true;
        if (b.base === 'heavy') sound.playThud(spd, true);
        else sound.playRim(spd);
        sound.haptic(18);
        if (spd > 240) {
          h.flexVel += isSmasher ? 95 : 55;
          triggerShake(isSmasher ? 3.0 : 2.0, 0.12);
        }
      }
    };
    const hitRimL = collideCircle(b, rimLeftX, ry, h.rimRadius, rimRest, onRim);
    const hitRimR = collideCircle(b, rimRightX, ry, h.rimRadius, rimRest, onRim);
    if ((hitRimL || hitRimR) && !isCapped && b.base === 'boomerang' && isSuperBall('boomerang') && (isPreview || b.state === 'FLYING')) {
      if (isPreview) {
        simCtx.scored = true;
        simCtx.contacts.push({ x: b.x, y: b.y, kind: 'bounce' });
      } else {
        b.touchedRim = true;
        b.horseshoeScored = true;
        handleBallScored(b, h, callbacks);
        b.vx = 0;
        b.vy = 0;
        b.omega = 0;
        b.state = 'DONE';
        spawnParticles(b.x, b.y, 18, '#FDE047', 60, 200, 0.45, 'spark');
        break;
      }
    }

    if (!hasBossCounter('no_backboard')) {
      const closestY = Math.max(boardTop, Math.min(boardBottom, b.y));
      const bdx = b.x - boardX, bdy = b.y - closestY;
      const bd2 = bdx * bdx + bdy * bdy;
      const inBoardSpan = b.y >= boardTop - b.r && b.y <= boardBottom + b.r;
      const fromBack = b.x > boardX;
      if (b.base === 'ghost' && (isPreview || b.state === 'FLYING') && inBoardSpan) {
        if ((prevX < boardX && b.x >= boardX) || (prevX > boardX && b.x <= boardX) || bd2 < b.r * b.r) {
          recordPhase(h, boardX, b.y);
        }
      }
      if (bd2 < b.r * b.r && bd2 > 0.00001) {
        if (b.base !== 'ghost' && !(isGhost && fromBack)) {
          const d = Math.sqrt(bd2);
          const nx = bdx / d, ny = bdy / d;
          b.x += nx * (b.r - d); b.y += ny * (b.r - d);
          const vn = b.vx * nx + b.vy * ny;
          if (vn < 0) {
            if (!fromBack && hasPerk('sweet_spot')) {
              const tFlight = Math.min(0.38, Math.max(0.18, 0.18 + Math.max(0, (ry - 4) - b.y) * 0.0012));
              const hFuture = getHoopPosAt(h, tOffset + tFlight);
              const dartG = isSuperBall('dart') ? 0.58 : 0.68;
              const gEff = b.base === 'straight'
                ? 0
                : GRAVITY * (b.base === 'dart' ? dartG : (b.base === 'heavy' ? 1.75 : 1.0)) * (hasTwist('LOW-G') ? 0.72 : 1.0) * (hasBossCounter('heavy_air') ? 1.25 : 1.0);
              const aWind = (b.base !== 'heavy' && b.base !== 'dart' && b.base !== 'straight' && b.base !== 'boomerang') ? run.windX : 0;
              b.vx = (hFuture.x - b.x) / tFlight - 0.5 * aWind * tFlight;
              b.vy = ((hFuture.y - 4) - b.y - 0.5 * gEff * tFlight * tFlight) / tFlight;
              if (isPreview) {
                simCtx.contacts.push({ x: b.x, y: b.y, kind: 'bounce' });
                simCtx.bouncedThisStep = true;
              } else {
                b.touchedBoard = true;
                sound.playThud(-vn, b.base === 'heavy');
                sound.playChime(2);
                spawnParticles(boardX - 4, b.y, 10, '#FDE047', 40, 140, 0.3, 'spark');
                const bspLvl = getPlaystyleLevel('bank_shot_pro');
                if (bspLvl > 0) {
                  const bspBase = bspLvl === 3 ? 12 : (bspLvl === 2 ? 8 : 4);
                  spawnBounceProcCallout(b, boardX - 36, b.y - 16, `BANK PRO +${bspBase}`, '#7DD3FC', { onceKey: 'bank_pro' });
                }
              }
            } else {
              const bspLvl = getPlaystyleLevel('bank_shot_pro');
              const rest = b.base === 'super' ? 0.94 : (bspLvl >= 2 ? 0.56 : 0.68);
              b.vx -= (1 + rest) * vn * nx; b.vy -= (1 + rest) * vn * ny;
              b.vy *= (bspLvl >= 2 ? 0.85 : 0.92);
              if (isPreview) {
                if (-vn > 55) {
                  simCtx.contacts.push({ x: b.x, y: b.y, kind: 'bounce' });
                  simCtx.bouncedThisStep = true;
                }
              } else if (-vn > 55) {
                b.touchedBoard = true;
                sound.playThud(-vn, b.base === 'heavy');
                if (bspLvl > 0) {
                  const bspBase = bspLvl === 3 ? 12 : (bspLvl === 2 ? 8 : 4);
                  spawnBounceProcCallout(b, boardX - 36, b.y - 16, `BANK PRO +${bspBase}`, '#7DD3FC', { onceKey: 'bank_pro' });
                }
              }
            }
          }
        }
      }
    }

    if ((isPreview || b.state === 'FLYING') && !isCapped) {
      const gsLvl = getPlaystyleLevel('gravity_slam');
      const slamBonus = b.slamUsed ? (gsLvl >= 2 ? 6 : 3) : 0;
      const extraHalfW = softStacks * 2 + slamBonus;

      // Per-hoop arm/disarm corridor
      if (b.y < ry && Math.abs(b.x - hx) <= h.rimW * 0.5 + extraHalfW + 4) {
        b.aboveRimHoopIdx = h.idx;
      } else if (
        b.aboveRimHoopIdx === h.idx &&
        (Math.abs(b.x - hx) > h.rimW * 0.5 + extraHalfW + 6 || b.y > ry + 28 || (b.vy < 0 && b.y > ry))
      ) {
        b.aboveRimHoopIdx = -1;
      }

      const prevRy = isPreview ? getHoopPosAt(h, Math.max(0, tOffset - dt)).y : (h.prevRy ?? ry);
      const prevRel = prevY - (prevRy + 6);
      const currRel = b.y - (ry + 6);

      if (currRel > prevRel && prevRel <= 0 && currRel >= 0) {
        const t = -prevRel / (currRel - prevRel);
        const crossX = prevX + (b.x - prevX) * t;
        if (Math.abs(crossX - hx) <= h.rimW * 0.5 + extraHalfW) {
          if (isPreview) simCtx.scored = true;
          else handleBallScored(b, h, callbacks);
        }
      } else if (
        b.aboveRimHoopIdx === h.idx &&
        b.vy > 0 &&
        b.y >= ry + 2 &&
        b.y <= ry + 24 &&
        Math.abs(b.x - hx) <= h.rimW * 0.5 + extraHalfW &&
        Math.abs(prevX - hx) <= h.rimW * 0.5 + extraHalfW + 4
      ) {
        if (isPreview) simCtx.scored = true;
        else handleBallScored(b, h, callbacks);
      }
    }
  }

  // 6. Left Edge & Straight-Shot Top Exit
  if ((!hasPlaystyle('wall_rider') || hasBossCounter('dead_walls')) && b.x < -b.r * 2) {
    if (isPreview) simCtx.outOfBounds = true;
    else b.state = 'DONE';
  }
  if (b.base === 'straight' && !run.hasBouncyCeiling && b.y < -b.r * 2) {
    if (isPreview) simCtx.outOfBounds = true;
    else b.state = 'DONE';
  }

  // 7. Right Wall
  if (b.x + b.r > WORLD_W && b.vx > 0) {
    if (b.base === 'super') {
      b.x = WORLD_W - b.r; b.vx = -b.vx * 0.95; registerBounce(b);
      if (isPreview) {
        simCtx.contacts.push({ x: b.x, y: b.y, kind: 'bounce' });
        simCtx.bouncedThisStep = true;
      } else {
        sound.playBumper(); sound.haptic(18);
        emitGenericBounceProc(b, WORLD_W - 64, b.y - 18);
      }
    } else if (!(b.base === 'boomerang' && b.boomerangActive && b.boomerangAx < 0 && b.x <= WORLD_W + b.r * 4.5)) {
      if (isPreview) {
        simCtx.outOfBounds = true;
      } else if (b.x > WORLD_W + b.r * 2) {
        b.state = 'DONE';
      }
    }
  }

  // 8. Floor
  if (b.y + b.r >= FLOOR_Y) {
    b.touchedFloor = true;
    const tCheck = isPreview ? tOffset : b.flightTime;
    let hitPad = false;
    for (let pi = 0; pi < bouncePads.length; pi++) {
      const pad = bouncePads[pi];
      if (b.x >= pad.x && b.x <= pad.x + pad.w) {
        hitPad = true;
        b.y = FLOOR_Y - b.r;
        b.floorBounces++;
        const aoLvl = getPlaystyleLevel('alley_oop');
        const maxFloorBounces = aoLvl > 0 ? (aoLvl + 1) : 3;
        const maxFloorTime = aoLvl > 0 ? 4.0 : 2.8;
        if (b.floorBounces <= maxFloorBounces && tCheck < maxFloorTime) {
          b.vy = aoLvl >= 2 ? -Math.max(760, Math.abs(b.vy) * 1.12) : -Math.max(680, Math.abs(b.vy) * 1.04);
          if (aoLvl >= 3 && hoops.length > 0) {
            const hx = isPreview ? getHoopPosAt(hoops[0], tOffset).x : hoops[0].x;
            const targetVx = (hx - b.x) / 0.85;
            b.vx = b.vx * 0.55 + targetVx * 0.45;
          }
          registerBounce(b);
          if (isPreview) {
            simCtx.contacts.push({ x: b.x, y: FLOOR_Y, kind: 'bounce' });
            simCtx.bouncedThisStep = true;
          } else {
            pad.pulse = 1;
            pad.hitX = b.x;
            sound.playBumper(); sound.haptic(18);
            spawnParticles(b.x, FLOOR_Y, 10, '#22D3EE', 50, 160, 0.35);
            if (aoLvl > 0) {
              const aoMult = +(1 + b.floorBounces * (aoLvl === 3 ? 2 : (aoLvl === 2 ? 1.5 : 1))).toFixed(2);
              spawnBounceProcCallout(b, b.x, FLOOR_Y - 36, `ALLEY-OOP x${aoMult}`, '#22D3EE');
            } else {
              emitGenericBounceProc(b, b.x, FLOOR_Y - 36);
            }
          }
        } else if (isPreview) {
          simCtx.stopped = true;
          simCtx.contacts.push({ x: b.x, y: FLOOR_Y, kind: 'stop' });
        } else if (b.state === 'FLYING') {
          b.state = 'MISSED';
        }
        break;
      }
    }

    if (!hitPad) {
      if (b.base === 'super' && (isPreview || b.state === 'FLYING') && b.floorBounces < 3 && tCheck < 2.6 && Math.abs(b.vy) > 180) {
        b.y = FLOOR_Y - b.r;
        b.vy = -Math.abs(b.vy) * 0.92;
        registerBounce(b); b.floorBounces++;
        if (isPreview) {
          simCtx.contacts.push({ x: b.x, y: FLOOR_Y, kind: 'bounce' });
          simCtx.bouncedThisStep = true;
        } else {
          sound.playBumper(); sound.haptic(18);
          const aoLvl = getPlaystyleLevel('alley_oop');
          if (aoLvl > 0) {
            const aoMult = +(1 + b.floorBounces * (aoLvl === 3 ? 2 : (aoLvl === 2 ? 1.5 : 1))).toFixed(2);
            spawnBounceProcCallout(b, b.x, FLOOR_Y - 36, `ALLEY-OOP x${aoMult}`, '#22D3EE');
          } else {
            emitGenericBounceProc(b, b.x, FLOOR_Y - 36);
          }
        }
      } else {
        b.y = FLOOR_Y - b.r;
        if (isPreview) {
          simCtx.stopped = true;
          simCtx.contacts.push({ x: b.x, y: FLOOR_Y, kind: 'stop' });
        } else {
          b.vy = -Math.abs(b.vy) * 0.42;
          b.vx *= 0.84;
          if (b.state === 'FLYING') b.state = 'MISSED';
        }
      }
    }
  }
}

export function stepPhysics(dt, callbacks = {}) {
  const {
    hoops, bumpers, orbitBumpers, bouncePads, rings, blockers,
    glassPanes, switches, tetherPulses, lowGBubbles, portals, boostRings
  } = state.court;
  const { subwayTrain } = state.scenery;
  const activeBalls = state.activeBalls;
  const roundSpawnedRings = state.roundSpawnedRings;
  const run = state.run;

  run.clock += dt;

  for (let i = 0; i < hoops.length; i++) {
    updateHoopGeometry(hoops[i], dt);
    if (hoops[i].swishFlash > 0) hoops[i].swishFlash = Math.max(0, hoops[i].swishFlash - dt);
  }
  for (let i = 0; i < glassPanes.length; i++) {
    const gp = glassPanes[i];
    if (gp.hoopAnchor && !gp.broken && hoops.length > 0) {
      gp.y = hoops[0].y + gp.relY;
    }
  }
  const particlePool = state.pools.particlePool;
  for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
    const p = particlePool[i];
    if (p.active) p.angle += p.vAngle * dt;
  }
  for (let i = 0; i < orbitBumpers.length; i++) orbitBumpers[i].angle += dt * 1.9;
  for (let i = 0; i < blockers.length; i++) {
    const bl = blockers[i];
    if (!bl.stunned) {
      bl.phase += dt * bl.speed;
      const p = getBlockerPosAt(bl, 0);
      bl.x = p.x;
      bl.y = p.y;
    }
  }
  for (let i = 0; i < rings.length; i++) {
    rings[i].phase += dt * 2.5;
    if (rings[i].flash > 0) rings[i].flash = Math.max(0, rings[i].flash - dt * 3.6);
  }
  for (let i = 0; i < roundSpawnedRings.length; i++) {
    roundSpawnedRings[i].phase += dt * 2.8;
    if (roundSpawnedRings[i].flash > 0) roundSpawnedRings[i].flash = Math.max(0, roundSpawnedRings[i].flash - dt * 3.6);
  }
  for (let i = 0; i < bumpers.length; i++) if (bumpers[i].pulse > 0) bumpers[i].pulse = Math.max(0, bumpers[i].pulse - dt * 4);
  for (let i = 0; i < bouncePads.length; i++) if (bouncePads[i].pulse > 0) bouncePads[i].pulse = Math.max(0, bouncePads[i].pulse - dt * 4);
  for (let i = 0; i < boostRings.length; i++) if (boostRings[i].pulse > 0) boostRings[i].pulse = Math.max(0, boostRings[i].pulse - dt * 4);
  for (let i = 0; i < lowGBubbles.length; i++) lowGBubbles[i].phase += dt * 1.8;
  for (let i = 0; i < portals.length; i++) portals[i].phase += dt * 3.2;
  if (run.ceilingPulse > 0) run.ceilingPulse = Math.max(0, run.ceilingPulse - dt * 4);

  for (let i = tetherPulses.length - 1; i >= 0; i--) {
    const tp = tetherPulses[i];
    tp.t += dt * 3.8;
    if (tp.t >= 1) {
      hoops.forEach(h => {
        if (h.shielded) {
          h.shielded = false;
          spawnParticles(h.x, h.y - 6, 18, '#4ADE80', 60, 200, 0.45);
          sound.playShatter();
        }
      });
      tetherPulses.splice(i, 1);
    }
  }

  if (run.leftWallFlash.life > 0) run.leftWallFlash.life = Math.max(0, run.leftWallFlash.life - dt * 3.5);

  if (run.biomeIdx === 3) {
    if (!subwayTrain.active) {
      subwayTrain.timer -= dt;
      if (subwayTrain.timer <= 0) { subwayTrain.active = true; subwayTrain.x = -360; triggerShake(1.4, 0.7); }
    } else {
      subwayTrain.x += 540 * dt;
      if (subwayTrain.x > WORLD_W + 120) { subwayTrain.active = false; subwayTrain.timer = 6 + Math.random() * 5; }
    }
  }

  let anyActiveFlying = false;
  let clutchNearRim = false;

  for (let bi = activeBalls.length - 1; bi >= 0; bi--) {
    const b = activeBalls[bi];
    if (b.state !== 'FLYING' && b.state !== 'SCORED') continue;

    const prevX = b.x, prevY = b.y, prevVy = b.vy;
    b.flightTime += dt;
    if (b.bounceCd > 0) b.bounceCd = Math.max(0, b.bounceCd - dt);
    if (b.bounceCalloutCd > 0) b.bounceCalloutCd = Math.max(0, b.bounceCalloutCd - dt);

    const aoLvl = getPlaystyleLevel('alley_oop');
    const maxFlightTime = b.base === 'straight' ? 3.2 : (aoLvl > 0 ? 5.5 : 4.5);
    if (b.state === 'FLYING' && b.flightTime >= maxFlightTime) {
      b.state = 'MISSED';
      continue;
    }

    integrateBallForces(b, dt, false);
    b.angle += b.omega * dt;
    if (b.y < b.peakY) b.peakY = b.y;

    if (b.isLastBall && b.state === 'FLYING' && hoops.length > 0) {
      if (Math.hypot(b.x - hoops[0].x, b.y - hoops[0].y) < 130) clutchNearRim = true;
    }

    // Apex Triggers: Peak record, Ring Ball & Split / Triple Split Ball
    if (b.state === 'FLYING' && prevVy <= 0 && b.vy > 0) {
      if (!b.hasApex) {
        b.hasApex = true;
        b.apexX = b.x;
        b.apexY = b.y;
      }
      if (b.base === 'ring' && !b.ringDropped) {
        b.ringDropped = true;
        const isSuperRing = isSuperBall('ring');
        const droppedRing = spawnPersistentRing(b.x, b.y, 4, {
          persistent: isSuperRing,
          color: isSuperRing ? '#F59E0B' : '#E879F9'
        });
        if (droppedRing) {
          if (!b.hitRingRefs) b.hitRingRefs = [];
          b.hitRingRefs.push(droppedRing);
        }
      }
      if (b.base === 'split' && !b.hasSplit) {
        b.hasSplit = true;
        const isTriple = isSuperBall('split');
        const mkClone = (vxMult, vyAdd) => ({
          ...b,
          r: b.r * 0.85,
          vx: b.vx * vxMult,
          vy: b.vy + vyAdd,
          hasSplit: true,
          bounceCd: 0,
          bounceCalloutCd: 0,
          _procCallouts: {},
          bumperBounces: b.bumperBounces || 0,
          boomerangActive: !!b.boomerangActive,
          boomerangAx: b.boomerangAx || 0,
          boomerangAy: b.boomerangAy || 0,
          horseshoeScored: false,
          aboveRimHoopIdx: b.aboveRimHoopIdx !== undefined ? b.aboveRimHoopIdx : -1,
          hasApex: !!b.hasApex,
          apexX: b.apexX,
          apexY: b.apexY,
          tempSmasher: !!b.tempSmasher,
          hitLeftWall: !!b.hitLeftWall,
          touchedCeiling: !!b.touchedCeiling,
          usedPortal: !!b.usedPortal,
          hitRingRefs: b.hitRingRefs ? [...b.hitRingRefs] : [],
          ringsPassed: b.ringsPassed || 0,
          phasedRefs: b.phasedRefs ? [...b.phasedRefs] : [],
          phasedCount: b.phasedCount || 0,
          trailBuf: createTrailBuffer(),
          trailHead: 0,
          trailCount: 0
        });
        b.r = b.r * 0.85;
        const baseVx = b.vx;
        b.vx = baseVx * 1.12;
        activeBalls.push(mkClone(0.84, 75));
        if (isTriple) {
          activeBalls.push(mkClone(0.98, -45)); // Triple Split!
        }
        sound.playChime(3);
        spawnParticles(b.x, b.y, 14, '#38BDF8', 40, 150, 0.35);
      }
    }

    triggerRingCheck(b, prevX, prevY, rings, false);
    triggerRingCheck(b, prevX, prevY, roundSpawnedRings, true);

    for (let si = 0; si < switches.length; si++) {
      const sw = switches[si];
      if (!sw.triggered && Math.hypot(b.x - sw.x, b.y - sw.y) < sw.r + b.r) {
        sw.triggered = true;
        tetherPulses.push({ x1: sw.x, y1: sw.y, x2: hoops[0].x, y2: hoops[0].y - 6, t: 0 });
        sound.playBumper(); sound.haptic(18);
        spawnParticles(sw.x, sw.y, 14, '#4ADE80', 50, 160, 0.4);
        spawnCallout('SHIELD OPEN!', sw.x, sw.y - 22, '#4ADE80', 1.0);
      }
    }

    resolvePreviewableCollisions(b, prevX, prevY, dt, false, null, callbacks);

    if (b.state === 'FLYING') anyActiveFlying = true;
  }

  const targetZoom = clutchNearRim ? 1.05 : 1.0;
  run.cameraZoom += (targetZoom - run.cameraZoom) * Math.min(1, dt * 10);

  if (run.phase === 'PLAYING' && !state.readyBall && activeBalls.length > 0 && !anyActiveFlying && state.nextShotTimer <= 0) {
    if (run.bossType === 'twins' && run.twinScoredThisShot) {
      run.lastTwinScoredIdx = run.lastTwinHoopScoredIdx;
      run.activeTwinIdx = run.lastTwinHoopScoredIdx === 0 ? 1 : 0;
      hoops.forEach(hp => { hp.twinLocked = (hp.idx !== run.activeTwinIdx); });
      run.twinScoredThisShot = false;
    }
    if (run.roundScore >= run.targetScore) {
      state.nextShotTimer = 0.55;
    } else if (run.shotScoredCount > 0) {
      state.nextShotTimer = 0.52;
    } else {
      run.streak = 0;
      run.pureStreak = 0;
      run.makeStreak = 0;
      run.missFlash = 0.24;
      logShot({
        ball: activeBalls[0]?.base || 'unknown',
        isSuper: isSuperBall(activeBalls[0]?.base),
        result: 'MISS',
        basePts: 0,
        totalMult: 0,
        finalPts: 0,
        bounces: activeBalls[0]?.bounces || 0,
        floorBounces: activeBalls[0]?.floorBounces || 0,
        ringsPassed: 0,
        phasedCount: 0,
        tags: []
      });
      sound.playMiss();
      if (callbacks.onHUDUpdate) callbacks.onHUDUpdate();
      if (run.roundQueue.length === 0) {
        run.phase = 'GAMEOVER';
        if (callbacks.onGameOver) callbacks.onGameOver();
      } else {
        activeBalls.length = 0;
        if (callbacks.onSpawnNextBall) callbacks.onSpawnNextBall();
      }
    }
  }

  if (state.nextShotTimer > 0 && run.phase === 'PLAYING') {
    state.nextShotTimer -= dt;
    if (state.nextShotTimer <= 0) {
      if (run.roundScore >= run.targetScore) {
        if (callbacks.onRoundClear) callbacks.onRoundClear();
      } else {
        activeBalls.length = 0;
        if (run.roundQueue.length === 0) {
          run.phase = 'GAMEOVER';
          if (callbacks.onGameOver) callbacks.onGameOver();
        } else {
          if (callbacks.onSpawnNextBall) callbacks.onSpawnNextBall();
        }
      }
    }
  }

  for (let i = 0; i < hoops.length; i++) hoops[i].net.update(dt, GRAVITY, run.windX, activeBalls);
}

/* =========================================================================
 * LAUNCH & UNIFIED PHYSICS-STEPPED AIM PREVIEW
 * ========================================================================= */
export function getLaunchVelocity(px, py, baseType) {
  const baseScale = Math.sqrt(GRAVITY / 1550) * (7.65 * (150 / 105));
  const typeMult = baseType === 'heavy' ? 1.15 : (baseType === 'dart' ? 1.22 : (baseType === 'straight' ? 1.18 : 1.0));
  const heavyHitterMult = (hasPerk('heavy_hitter') && baseType === 'heavy') ? 1.10 : 1.0;
  const powerMult = hasBoost('power_shot') ? 1.35 : 1.0;
  const scale = baseScale * typeMult * heavyHitterMult * powerMult;
  return { vx: px * scale, vy: py * scale };
}

export function computeAimPreview(origin, vx, vy, ballSpec) {
  const { rings, portals, boostRings, switches } = state.court;
  const roundSpawnedRings = state.roundSpawnedRings;
  const rmLvl = getPlaystyleLevel('ring_master');
  const baseId = typeof ballSpec === 'string' ? ballSpec : ballSpec.base;
  const r = (BASE_BALLS[baseId] && BASE_BALLS[baseId].radius) || BALL_R;
  const sim = {
    base: baseId,
    r,
    x: origin.x, y: origin.y,
    vx, vy,
    floorBounces: 0,
    bounces: 0,
    bumperBounces: 0,
    bounceCd: 0,
    aboveRimHoopIdx: -1,
    magnetLocked: false,
    boomerangActive: false,
    boomerangAx: 0,
    boomerangAy: 0,
    horseshoeScored: false,
    dropTriggered: false,
    portalCd: 0, boostCd: 0,
    tempGhost: false, tempSmasher: false,
    hitLeftWall: false, touchedCeiling: false,
    usedPortal: false,
    touchedFloor: false, slamUsed: false
  };
  const simCtx = {
    tOffset: 0,
    broken: new Set(),
    phased: new Set(),
    bumperBreaksUsed: state.run.bumpersBrokenThisRound,
    contacts: [],
    bouncedThisStep: false,
    scored: false,
    outOfBounds: false,
    stopped: false
  };
  const simDt = FIXED_DT;
  const isStraight = baseId === 'straight';
  const isBoomerang = baseId === 'boomerang';
  const isLong = hasPerk('long_sight');
  const isShort = isBoomerang ? false : hasRiskDownside('short_aim');
  const maxSteps = isBoomerang ? 960 : (isStraight ? (isLong ? 360 : 110) : (isLong ? 480 : 360));
  const pastApexLimit = isLong ? 140 : 0;
  let apex = null, apexStep = -1, pastApexSteps = 0;
  let downwardBounceTail = -1;
  let straightBounceTail = -1;
  let upwardBounceResets = 0;
  const points = [];
  const hits = { rings: new Set(), portals: new Set(), boostRings: new Set(), switches: new Set() };

  for (let step = 0; step < maxSteps; step++) {
    const prevX = sim.x, prevY = sim.y, prevVy = sim.vy;
    const prevPortalCd = sim.portalCd;
    const prevBoostCd = sim.boostCd;
    simCtx.tOffset = (step + 1) * simDt;
    simCtx.bouncedThisStep = false;
    if (sim.bounceCd > 0) sim.bounceCd = Math.max(0, sim.bounceCd - simDt);

    // Detect pre-teleport portal & boost ring lock-ons right before step modifies sim.x/sim.y
    if (prevPortalCd <= 0) {
      for (let pi = 0; pi < portals.length; pi++) {
        const pt = portals[pi];
        if (Math.hypot(sim.x - pt.x, sim.y - pt.y) < pt.r + sim.r * 0.45) {
          hits.portals.add(pt);
        }
      }
    }
    if (prevBoostCd <= 0) {
      for (let bi = 0; bi < boostRings.length; bi++) {
        const br = boostRings[bi];
        if (Math.hypot(sim.x - br.x, sim.y - br.y) < br.r + sim.r * 0.5) {
          hits.boostRings.add(br);
        }
      }
    }

    integrateBallForces(sim, simDt, true, simCtx);
    resolvePreviewableCollisions(sim, prevX, prevY, simDt, true, simCtx);

    // Check Ring lock-ons after step >= 44 (matches 0.18s ring delay at 240Hz)
    if (step >= 44) {
      for (let ri = 0; ri < rings.length; ri++) {
        const rg = rings[ri];
        if (rmLvl < 3 && !rg.persistent && rg.hit) continue;
        if (distToSegment(rg.x, rg.y, prevX, prevY, sim.x, sim.y) < sim.r + rg.r * 0.9) {
          hits.rings.add(rg);
        }
      }
      for (let ri = 0; ri < roundSpawnedRings.length; ri++) {
        const rg = roundSpawnedRings[ri];
        if (rmLvl < 3 && !rg.persistent && rg.hit) continue;
        if (distToSegment(rg.x, rg.y, prevX, prevY, sim.x, sim.y) < sim.r + rg.r * 0.9) {
          hits.rings.add(rg);
        }
      }
    }

    // Check untriggered Shield Switch lock-ons
    for (let si = 0; si < switches.length; si++) {
      const sw = switches[si];
      if (!sw.triggered && distToSegment(sw.x, sw.y, prevX, prevY, sim.x, sim.y) < sw.r + sim.r) {
        hits.switches.add(sw);
      }
    }

    const bouncedUp = simCtx.bouncedThisStep && sim.vy < 0;
    const bouncedDown = simCtx.bouncedThisStep && sim.vy > 0;
    const ended = simCtx.stopped || simCtx.outOfBounds || simCtx.scored;

    if (!isStraight && !apex && !simCtx.bouncedThisStep && prevVy <= 0 && sim.vy > 0) {
      apex = { x: sim.x, y: sim.y, vx: sim.vx, vy: sim.vy };
      apexStep = step;
    }

    if (step % 8 === 0 || ended) {
      points.push({ x: sim.x, y: sim.y, step });
    }

    if (ended) break;

    if (isBoomerang) {
      // Unlimited sight line: trace entire post-apex curve until scored/stopped/OOB or maxSteps
    } else if (isStraight) {
      if (!isLong && !isShort) {
        if (simCtx.bouncedThisStep && straightBounceTail < 0) {
          straightBounceTail = 48;
        } else if (straightBounceTail > 0) {
          straightBounceTail--;
          if (straightBounceTail === 0) break;
        }
      }
    } else if (isLong) {
      if (bouncedUp && upwardBounceResets < 4) {
        pastApexSteps = 0;
        upwardBounceResets++;
      } else if (apex) {
        pastApexSteps++;
        if (pastApexSteps >= pastApexLimit) break;
      }
    } else if (!isShort) {
      if (bouncedUp) {
        downwardBounceTail = -1;
      } else if (!apex && bouncedDown && downwardBounceTail < 0) {
        downwardBounceTail = 52;
      }
      if (apex) {
        break;
      }
      if (downwardBounceTail > 0) {
        downwardBounceTail--;
        if (downwardBounceTail === 0) break;
      }
    } else if (apex) {
      break;
    }
  }

  if (isShort) {
    const cutoff = apexStep > 0
      ? Math.floor(apexStep * 0.65)
      : (points.length > 0 ? points[Math.floor((points.length - 1) * 0.65)].step : 0);
    const trimmed = [];
    for (let i = 0; i < points.length; i++) {
      if (points[i].step <= cutoff) trimmed.push(points[i]);
    }
    return { points: trimmed, apex: null, hits, contacts: [] };
  }
  return { points, apex, hits, contacts: simCtx.contacts };
}

export function launchBall(pullX, pullY, pullDist = Math.hypot(pullX, pullY)) {
  const run = state.run;
  const launched = state.readyBall;
  if (!launched || run.phase !== 'PLAYING') return false;

  const vel = getLaunchVelocity(pullX, pullY, launched.base);
  state.readyBall = null;
  run.roundQueue.shift();
  run.runThrows++;
  run.throwScored = false;
  run.shotIndexInRound++;
  run.shotScoredCount = 0;
  run.shotRefunded = false;
  run.twinScoredThisShot = false;
  run.lastTwinHoopScoredIdx = -1;
  run.currentShotScore = 0;
  run.hasShotOnce = true;
  run.activePills = [];

  launched.vx = vel.vx;
  launched.vy = vel.vy;
  const spinScale = launched.base === 'heavy' ? 0.55 : (launched.base === 'dart' ? 0.75 : 1.0);
  launched.omega = -(vel.vx >= 0 ? 1 : -1) * (4.5 + (pullDist / MAX_PULL_PX) * 5.5) * spinScale;
  launched.state = 'FLYING';
  state.activeBalls.length = 0;
  state.activeBalls.push(launched);

  const isPower = hasBoost('power_shot');
  sound.playWhoosh(pullDist / MAX_PULL_PX, isPower);
  if (isPower) {
    state.pools.shockwaves.push({ x: launched.x, y: launched.y, r: launched.r, maxR: launched.r * 3.5, life: 0.28, maxLife: 0.28, color: '#FB923C' });
    spawnParticles(launched.x, launched.y, 12, '#FB923C', 50, 170, 0.35);
  }
  return true;
}

export function triggerTapToDrop() {
  const gsLvl = getPlaystyleLevel('gravity_slam');
  if (gsLvl <= 0) return false;
  const { hoops } = state.court;
  const activeHoop = hoops.find(h => !h.twinLocked) || hoops[0];
  let slammed = false;
  for (let i = 0; i < state.activeBalls.length; i++) {
    const b = state.activeBalls[i];
    if (b.state === 'FLYING' && !b.slamUsed && (!activeHoop || b.y < activeHoop.y - 24)) {
      b.slamUsed = true;
      b.vy = Math.max(b.vy + 520, 680);
      b.vx *= 0.85;
      state.pools.shockwaves.push({ x: b.x, y: b.y, r: b.r, maxR: b.r * 3.8, life: 0.28, maxLife: 0.28, color: '#38BDF8' });
      slammed = true;
    }
  }
  if (slammed) {
    if (gsLvl >= 3 && activeHoop) {
      for (let i = 0; i < state.activeBalls.length; i++) {
        const b = state.activeBalls[i];
        if (b.state === 'FLYING' && b.slamUsed) {
          const targetVx = (activeHoop.x - b.x) / 0.42;
          b.vx = b.vx * 0.35 + targetVx * 0.65;
        }
      }
    }
    sound.playSlam();
    sound.haptic(22);
    triggerShake(2.4, 0.12);
  }
  return slammed;
}
