/* =========================================================================
 * TIER 2 ORCHESTRATOR — Main loop, input, viewport, drafts & lifecycle
 * Imports Tier 0 (constants, state, audio) + Tier 1 (court, physics, ui).
 * ========================================================================= */
import {
  BASE_BALLS,
  BALL_UPGRADES,
  CORE_PERKS,
  PLAYSTYLES,
  RISK_REWARD_PERKS,
  TEMP_BOOSTS,
  OVERTIME_TWISTS,
  OT_BOSS_COUNTERS,
  WORLD_W,
  WORLD_H,
  RAINMAKER_Y,
  FIXED_DT,
  MAX_PULL_PX,
  DEAD_ZONE_PX,
  BEST_KEY,
  BEST_SHOT_KEY,
  MUTED_KEY,
  PARTICLE_POOL_SIZE,
  TRAIL_LEN,
  getTargetForRound,
  isOvertimeBossRound
} from './constants.js';
import { state, getPlaystyleLevel, hasPlaystyle } from './state.js';
import { sound } from './audio.js';
import {
  initBiomeDeck,
  drawBiomeFromBag,
  initScenery,
  bakeBackground,
  setupRound as courtSetupRound,
  pickBallSpawn,
  drawCourt,
  drawBallsAndEffects
} from './court.js';
import {
  stepPhysics,
  getLaunchVelocity,
  computeAimPreview,
  isBallSpotSolvable,
  spawnParticles,
  launchBall,
  triggerTapToDrop
} from './physics.js';
import {
  initUI,
  showStatusPill,
  updateHUD,
  showDraftOverlay,
  showRouteForkOverlay,
  showSummaryOverlay,
  hideOverlays
} from './ui.js';

/* =========================================================================
 * SAFE STORAGE
 * ========================================================================= */
const memStore = {};
function safeGet(key, fallback = '0') {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const v = window.localStorage.getItem(key);
      if (v !== null) return v;
    }
  } catch (_) {}
  return Object.prototype.hasOwnProperty.call(memStore, key) ? memStore[key] : fallback;
}

function safeSet(key, val) {
  memStore[key] = String(val);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(key, String(val));
    }
  } catch (_) {}
}

/* =========================================================================
 * CANVAS BINDING & RUN STATE HELPERS
 * ========================================================================= */
const canvas = document.getElementById('game-canvas');
const ctx = canvas.getContext('2d', { alpha: false });
state.render.canvas = canvas;
state.render.ctx = ctx;

const run = state.run;
run.bestScore = parseInt(safeGet(BEST_KEY, '0'), 10) || 0;
run.bestShotEver = parseInt(safeGet(BEST_SHOT_KEY, '0'), 10) || 0;
sound.muted = safeGet(MUTED_KEY, '0') === '1';

const { callouts, shockwaves } = state.pools;
const input = state.input;

function perkCount(id) { return run.perks[id] || 0; }
function hasPerk(id) { return perkCount(id) > 0; }
function hasRiskDownside(id) { return hasPerk(id) && !run.cleansedRisks[id]; }
function hasBoost(id) { return run.activeBoosts.some(b => b.id === id && b.roundsLeft > 0); }

function addBoost(id, rounds) {
  const existing = run.activeBoosts.find(b => b.id === id);
  if (existing) existing.roundsLeft = Math.min(4, existing.roundsLeft + rounds);
  else run.activeBoosts.push({ id, roundsLeft: Math.min(4, rounds) });
}

/* =========================================================================
 * RESILIENT VIEWPORT SIZING (DPR CAPPED AT 2)
 * ========================================================================= */
function getViewportSize() {
  return {
    w: Math.round(document.documentElement.clientWidth || window.innerWidth || 0),
    h: Math.round(document.documentElement.clientHeight || window.innerHeight || 0)
  };
}

function setupRound(preserveScore = false) {
  courtSetupRound(preserveScore, showStatusPill);
  if (!preserveScore) pickBallSpawn(isBallSpotSolvable);
  updateHUD();
}

function syncViewportSize(force = false) {
  const { w, h } = getViewportSize();
  if (w <= 0 || h <= 0) return false;
  const nextDpr = Math.min(window.devicePixelRatio || 1, 2);
  const v = state.view;
  if (!force && w === v.screenW && h === v.screenH && nextDpr === v.dpr && v.initialized) return true;

  const wasUninit = !v.initialized;
  v.screenW = w;
  v.screenH = h;
  v.dpr = nextDpr;
  v.scale = Math.min(w / WORLD_W, h / WORLD_H);
  v.offsetX = (w - WORLD_W * v.scale) * 0.5;
  v.offsetY = (h - WORLD_H * v.scale) * 0.5;

  const rootStyle = document.documentElement.style;
  rootStyle.setProperty('--court-w', `${WORLD_W * v.scale}px`);
  rootStyle.setProperty('--court-h', `${WORLD_H * v.scale}px`);
  rootStyle.setProperty('--court-left', `${v.offsetX}px`);
  rootStyle.setProperty('--court-top', `${v.offsetY}px`);

  canvas.width = Math.round(v.screenW * v.dpr);
  canvas.height = Math.round(v.screenH * v.dpr);
  ctx.setTransform(v.dpr, 0, 0, v.dpr, 0, 0);

  if (wasUninit) {
    initScenery();
    v.initialized = true;
    startNewRun();
  } else {
    bakeBackground(run.biomeIdx);
  }
  return true;
}

function startNewRun() {
  run.roundNum = 1;
  run.roundTargetMult = 1;
  initBiomeDeck();
  run.toyCooldowns = {};
  run.activeToys = ['ring'];
  run.otTwists = [];
  run.bossType = null;
  run.bossCounter = null;
  run.lastBossCounter = null;
  run.roundScore = 0;
  run.carryoverPts = 0;
  run.totalScore = 0;
  run.currentShotScore = 0;
  run.bestShot = 0;
  run.isNewBestShot = false;
  run.persistentRack = [
    { base: 'standard', ench: null, superEnch: false, superBase: false },
    { base: 'standard', ench: null, superEnch: false, superBase: false },
    { base: 'standard', ench: null, superEnch: false, superBase: false },
    { base: 'standard', ench: null, superEnch: false, superBase: false },
    { base: 'standard', ench: null, superEnch: false, superBase: false }
  ];
  run.perks = {};
  run.playstyles = [];
  run.pureStreak = 0;
  run.cleansedRisks = {};
  run.activeBoosts = [];
  run.streak = 0;
  run.phase = 'PLAYING';
  run.overtime = false;
  run.seenToys.clear();
  for (let i = 0; i < PARTICLE_POOL_SIZE; i++) state.pools.particlePool[i].active = false;
  callouts.length = 0;
  shockwaves.length = 0;
  hideOverlays();
  setupRound(false);
}

/* =========================================================================
 * DRAFT OFFERS, ROUTE FORKS & ROUND LIFECYCLE
 * ========================================================================= */
function isPerkEligible(def) {
  if (perkCount(def.id) >= def.maxStacks) return false;
  if (def.incompatibleWith) {
    for (let i = 0; i < def.incompatibleWith.length; i++) {
      const other = def.incompatibleWith[i];
      if (other === 'short_aim' && hasPerk('short_aim') && run.cleansedRisks['short_aim']) continue;
      if (hasPerk(other)) return false;
    }
  }
  return true;
}

function checkCombo(kind, id) {
  const hasBase = (b) => run.persistentRack.some(x => x.base === b);
  const hasEnch = (e) => run.persistentRack.some(x => x.ench === e);
  if (kind === 'playstyle') {
    if (id === 'pinball_wizard' && (hasBase('super') || hasPlaystyle('alley_oop'))) return true;
    if (id === 'alley_oop' && (hasBase('super') || hasPlaystyle('pinball_wizard'))) return true;
    if (id === 'rainmaker' && (hasBase('ring') || hasEnch('split') || hasPlaystyle('ring_master'))) return true;
    if (id === 'bank_shot_pro' && (hasPerk('tiny_rim') || hasPerk('swish_only'))) return true;
    if (id === 'ring_master' && (hasBase('ring') || hasEnch('split'))) return true;
    if (id === 'wall_rider' && hasBase('super')) return true;
    if (id === 'roof_shot' && (hasPlaystyle('pinball_wizard') || hasPerk('heavy_hitter'))) return true;
    if (id === 'pure_sniper' && (hasPerk('tiny_rim') || hasPerk('swish_only') || hasPerk('quick_fire'))) return true;
    if (id === 'gravity_slam' && hasPerk('heavy_hitter')) return true;
  } else if (kind === 'perk') {
    if (id === 'heavy_hitter' && (hasBase('heavy') || hasEnch('giant') || hasPlaystyle('roof_shot') || hasPlaystyle('gravity_slam'))) return true;
    if (id === 'quick_fire' && (hasPlaystyle('pure_sniper') || hasPerk('tiny_rim'))) return true;
    if (id === 'clutch_closer' && hasPerk('extra_ball')) return true;
  } else if (kind === 'ball') {
    if (id === 'super' && (hasPlaystyle('pinball_wizard') || hasPlaystyle('alley_oop'))) return true;
    if (id === 'ring' && (hasPlaystyle('ring_master') || hasPlaystyle('rainmaker'))) return true;
    if (id === 'heavy' && hasPerk('heavy_hitter')) return true;
  } else if (kind === 'upgrade') {
    if (id === 'split' && (hasBase('super') || hasBase('ring') || hasPlaystyle('ring_master'))) return true;
    if (id === 'fire' && (hasPerk('tiny_rim') || hasPlaystyle('alley_oop'))) return true;
    if (id === 'giant' && hasPerk('heavy_hitter')) return true;
  } else if (kind === 'boost') {
    if (id === 'power_shot' && (hasPlaystyle('wall_rider') || hasBase('heavy'))) return true;
    if (id === 'double_fever' && hasPlaystyle('overkill_bank')) return true;
  }
  return false;
}

function generatePlaystyleOffer(excludeId = null) {
  const pool = PLAYSTYLES.filter(p => p.id !== excludeId && getPlaystyleLevel(p.id) < 3);
  if (!pool.length) return generateCorePerkOffer(null);

  const equippedUpgradable = pool.filter(p => getPlaystyleLevel(p.id) > 0);
  const pickPool = (equippedUpgradable.length > 0 && Math.random() < 0.45) ? equippedUpgradable : pool;
  const pick = pickPool[Math.floor(Math.random() * pickPool.length)];
  const lvl = getPlaystyleLevel(pick.id);

  if (lvl > 0) {
    return {
      kind: 'playstyle',
      playstyleId: pick.id,
      gold: true,
      needsSwap: false,
      icon: pick.icon,
      tag: `PLAYSTYLE UPGRADE · LV.${lvl} → LV.${lvl + 1}`,
      name: pick.name,
      desc: pick.levels[lvl],
      combo: checkCombo('playstyle', pick.id),
      apply: () => {
        const s = run.playstyles.find(x => x.id === pick.id);
        if (s) s.level = Math.min(3, s.level + 1);
      }
    };
  }

  const full = run.playstyles.length >= 3;
  return {
    kind: 'playstyle',
    playstyleId: pick.id,
    gold: false,
    needsSwap: full,
    icon: pick.icon,
    tag: full ? 'PLAYSTYLE · SWAP' : 'NEW PLAYSTYLE',
    name: pick.name,
    desc: pick.levels[0],
    combo: checkCombo('playstyle', pick.id),
    apply: () => {
      if (run.playstyles.length < 3) run.playstyles.push({ id: pick.id, level: 1 });
    }
  };
}

function generateBallOrSuperOffer() {
  if (run.roundNum >= 7) {
    const superEnchIdx = run.persistentRack.findIndex(b => b.ench && !b.superEnch);
    const superBaseIdx = run.persistentRack.findIndex(b => (b.base === 'ring' || b.base === 'super') && !b.superBase);
    if (superEnchIdx !== -1 && Math.random() < 0.55) {
      const tb = run.persistentRack[superEnchIdx];
      const uDef = BALL_UPGRADES[tb.ench];
      const bDef = BASE_BALLS[tb.base];
      return {
        kind: 'super', gold: true,
        icon: `⚡${uDef.icon}`,
        tag: 'SUPER UPGRADE',
        name: `${uDef.superName} ${bDef.name}`,
        desc: uDef.superDesc,
        combo: true,
        apply: () => { run.persistentRack[superEnchIdx].superEnch = true; }
      };
    }
    if (superBaseIdx !== -1 && Math.random() < 0.5) {
      const tb = run.persistentRack[superBaseIdx];
      const isRing = tb.base === 'ring';
      return {
        kind: 'super', gold: true,
        icon: isRing ? '🌟' : '🟣',
        tag: 'SUPER BALL',
        name: isRing ? 'Gold Ring Ball' : 'Turbo Superball',
        desc: isRing ? 'Drops a x3 Gold Ring at its peak!' : 'Ultra bouncy with +2x per bounce!',
        combo: true,
        apply: () => { run.persistentRack[superBaseIdx].superBase = true; }
      };
    }
    const stdIdx = run.persistentRack.findIndex(b => b.base === 'standard' && !b.ench);
    if (stdIdx !== -1 && Math.random() < 0.5) {
      const specials = ['heavy', 'super', 'ghost', 'ring'];
      const upKeys = Object.keys(BALL_UPGRADES);
      const bKey = specials[Math.floor(Math.random() * specials.length)];
      const uKey = upKeys[Math.floor(Math.random() * upKeys.length)];
      const bDef = BASE_BALLS[bKey], uDef = BALL_UPGRADES[uKey];
      return {
        kind: 'ball',
        icon: `${uDef.icon}${bDef.icon}`,
        tag: 'PRO SWAP',
        name: `${uDef.name} ${bDef.name}`,
        desc: `Replaces a Standard ball with ${uDef.name} + ${bDef.name}.`,
        combo: checkCombo('ball', bKey),
        apply: () => { run.persistentRack[stdIdx] = { base: bKey, ench: uKey, superEnch: false, superBase: false }; }
      };
    }
  }

  const unenchSpecial = run.persistentRack.findIndex(b => !b.ench && b.base !== 'standard');
  const anyUnench = run.persistentRack.findIndex(b => !b.ench);
  const doUpgrade = (unenchSpecial !== -1 && Math.random() < 0.65) || (anyUnench !== -1 && run.roundNum >= 2 && Math.random() < 0.5);

  if (doUpgrade) {
    const targetIdx = unenchSpecial !== -1 ? unenchSpecial : anyUnench;
    const targetBall = run.persistentRack[targetIdx];
    const upKeys = Object.keys(BALL_UPGRADES);
    const upKey = upKeys[Math.floor(Math.random() * upKeys.length)];
    const uDef = BALL_UPGRADES[upKey], bDef = BASE_BALLS[targetBall.base];
    return {
      kind: 'upgrade',
      icon: `${uDef.icon}${bDef.icon}`,
      tag: 'BALL UPGRADE',
      name: `${uDef.name} + ${bDef.name}`,
      desc: `Your ${bDef.name} ${uDef.verb}`,
      combo: checkCombo('upgrade', upKey),
      apply: () => { run.persistentRack[targetIdx].ench = upKey; }
    };
  } else {
    const specialKeys = ['heavy', 'super', 'ghost', 'ring'];
    const bKey = specialKeys[Math.floor(Math.random() * specialKeys.length)];
    const bDef = BASE_BALLS[bKey];
    return {
      kind: 'ball',
      icon: bDef.icon,
      tag: 'NEW BALL',
      name: bDef.name,
      desc: bDef.desc,
      combo: checkCombo('ball', bKey),
      apply: () => {
        const stdIdx = run.persistentRack.findIndex(x => x.base === 'standard' && !x.ench);
        if (stdIdx !== -1) run.persistentRack[stdIdx] = { base: bKey, ench: null, superEnch: false, superBase: false };
        else run.persistentRack[Math.floor(Math.random() * run.persistentRack.length)].base = bKey;
      }
    };
  }
}

function generateBoostOffer() {
  const pick = TEMP_BOOSTS[Math.floor(Math.random() * TEMP_BOOSTS.length)];
  return {
    kind: 'boost',
    boost: pick,
    icon: pick.icon,
    tag: `BOOST · ${pick.rounds} ROUNDS`,
    name: pick.name,
    desc: pick.desc,
    combo: checkCombo('boost', pick.id),
    apply: () => { addBoost(pick.id, pick.rounds); }
  };
}

function generateCleanseOffer() {
  const activeRisks = RISK_REWARD_PERKS.filter(r => hasRiskDownside(r.id));
  if (!activeRisks.length) return null;
  const pick = activeRisks[Math.floor(Math.random() * activeRisks.length)];
  return {
    kind: 'cleanse', gold: true,
    icon: '✨',
    tag: 'CLEANSE RISK',
    name: `Cleanse ${pick.name}`,
    desc: `Keep "${pick.plus.replace('+ ', '')}" & erase the downside!`,
    combo: true,
    apply: () => { run.cleansedRisks[pick.id] = true; }
  };
}

function generateCorePerkOffer(excludeId = null) {
  const pool = CORE_PERKS.filter(p => p.id !== excludeId && isPerkEligible(p));
  if (!pool.length) return generateBoostOffer();
  const pick = pool[Math.floor(Math.random() * pool.length)];
  return {
    kind: 'perk',
    perk: pick,
    gold: pick.gold,
    icon: pick.icon,
    tag: 'PERK',
    name: pick.name,
    desc: pick.desc,
    combo: checkCombo('perk', pick.id),
    apply: () => {
      run.perks[pick.id] = (run.perks[pick.id] || 0) + 1;
      if (pick.id === 'extra_ball') run.persistentRack.push({ base: 'standard', ench: null, superEnch: false, superBase: false });
    }
  };
}

function generateRiskRewardOffer() {
  const pool = RISK_REWARD_PERKS.filter(p => isPerkEligible(p));
  if (!pool.length) return generateBoostOffer();
  const pick = pool[Math.floor(Math.random() * pool.length)];
  return {
    kind: 'risk',
    perk: pick,
    crimson: true,
    icon: pick.icon,
    tag: 'RISK & REWARD',
    name: pick.name,
    plus: pick.plus,
    minus: pick.minus,
    combo: checkCombo('perk', pick.id),
    apply: () => {
      run.perks[pick.id] = (run.perks[pick.id] || 0) + 1;
      if (pick.id === 'wind_run') {
        run.persistentRack.push(
          { base: 'standard', ench: null, superEnch: false, superBase: false },
          { base: 'standard', ench: null, superEnch: false, superBase: false }
        );
      }
    }
  };
}

function areToysCompatible(t1, t2) {
  if ((t1 === 'portals' && t2 === 'bumpers') || (t1 === 'bumpers' && t2 === 'portals')) return false;
  if ((t1 === 'shield' && t2 === 'blocker') || (t1 === 'blocker' && t2 === 'shield')) return false;
  return true;
}

function rollStandardToys() {
  const lightPool = ['ring', 'bumpers', 'pad', 'roof', 'wind', 'glass'];
  let avail = lightPool.filter(t => (run.toyCooldowns[t] || 0) <= 0);
  if (avail.length < 1) avail = [...lightPool];
  return [avail[Math.floor(Math.random() * avail.length)]];
}

function rollHighStakesToys(nextRound) {
  const lightPool = ['ring', 'bumpers', 'pad', 'roof', 'wind', 'glass'];
  const latePool = ['blocker', 'glass', 'lowg', 'portals', 'boost'];

  let lateAvail = latePool.filter(t => (run.toyCooldowns[t] || 0) <= 0);
  if (lateAvail.length < 1) lateAvail = [...latePool];
  lateAvail.sort(() => Math.random() - 0.5);

  const first = lateAvail[0];
  const toys = [first];
  const secondPool = [...lightPool, ...latePool].filter(t => t !== first && areToysCompatible(first, t));
  let secondAvail = secondPool.filter(t => (run.toyCooldowns[t] || 0) <= 0);
  if (secondAvail.length < 1) secondAvail = secondPool;

  if (nextRound >= 5 || Math.random() < 0.65) {
    if (secondAvail.length > 0) toys.push(secondAvail[Math.floor(Math.random() * secondAvail.length)]);
  }
  return toys;
}

function generateStandardReward() {
  const r = Math.random();
  if (r < 0.34) return generateCorePerkOffer(null);
  if (r < 0.68) return generateBallOrSuperOffer();
  return generateBoostOffer();
}

function generateHighStakesReward() {
  if (run.roundNum >= 7 && Math.random() < 0.32) {
    const cleanse = generateCleanseOffer();
    if (cleanse) return cleanse;
    return generateBallOrSuperOffer();
  }
  if (Math.random() < 0.58) return generatePlaystyleOffer(null);
  const rrPool = RISK_REWARD_PERKS.filter(p => isPerkEligible(p));
  if (rrPool.length > 0) return generateRiskRewardOffer();
  return generatePlaystyleOffer(null);
}

function tickBoostsAndCooldowns() {
  let expiredAny = false;
  for (let i = run.activeBoosts.length - 1; i >= 0; i--) {
    run.activeBoosts[i].roundsLeft--;
    if (run.activeBoosts[i].roundsLeft <= 0) {
      run.activeBoosts.splice(i, 1);
      expiredAny = true;
    }
  }
  if (expiredAny) sound.playBoostExpire();

  Object.keys(run.toyCooldowns).forEach((k) => {
    if (run.toyCooldowns[k] > 0) run.toyCooldowns[k]--;
  });
  run.activeToys.forEach((t) => { run.toyCooldowns[t] = 2; });
}

function triggerRoundClear() {
  if (run.phase !== 'PLAYING') return;
  sound.playFanfare();
  sound.haptic([20, 30, 20, 30, 45]);

  const leftovers = run.roundQueue.length;
  const rackBonus = leftovers * 2;
  if (rackBonus > 0) {
    run.totalScore += rackBonus;
    if (run.totalScore > run.bestScore) {
      run.bestScore = run.totalScore;
      safeSet(BEST_KEY, run.bestScore);
    }
  }

  const obLvl = getPlaystyleLevel('overkill_bank');
  if (obLvl > 0 && run.roundScore > run.targetScore) {
    const nextTarget = getTargetForRound(run.roundNum + 1);
    const excess = run.roundScore - run.targetScore;
    const interestMult = obLvl === 3 ? 1.25 : (obLvl === 2 ? 1.10 : 1.0);
    const capRatio = obLvl === 3 ? 0.75 : (obLvl === 2 ? 0.60 : 0.40);
    run.carryoverPts = Math.min(Math.round(excess * interestMult), Math.floor(nextTarget * capRatio));
  } else {
    run.carryoverPts = 0;
  }

  tickBoostsAndCooldowns();
  updateHUD();

  if (run.roundNum === 10 && !run.overtime) {
    run.phase = 'VICTORY';
    showSummaryOverlay(true);
    return;
  }

  const nextRound = run.roundNum + 1;
  run.phase = 'DRAFT';

  const bonusTxt = rackBonus > 0 ? ` • +${rackBonus} RACK BONUS` : '';
  const carryTxt = run.carryoverPts > 0 ? ` • +${run.carryoverPts} CARRIED` : '';
  const kicker = `ROUND ${run.roundNum} CLEARED${bonusTxt}${carryTxt}`;

  const isRouteFork = (run.roundNum % 2 === 0);

  if (!isRouteFork) {
    const forcePlaystyle = (run.roundNum === 1 || run.roundNum === 3);
    const offerPlaystyle = forcePlaystyle || Math.random() < 0.55;
    const c1 = generateBallOrSuperOffer();
    const c2 = offerPlaystyle
      ? generatePlaystyleOffer(null)
      : (Math.random() < 0.42 ? generateBoostOffer() : generateCorePerkOffer(null));
    let c3 = null;
    if (run.roundNum >= 7 && Math.random() < 0.35) c3 = generateCleanseOffer();
    if (!c3) c3 = Math.random() < 0.5 ? generateRiskRewardOffer() : generateCorePerkOffer(c2.perk ? c2.perk.id : null);
    showDraftOverlay(kicker, 'PICK 1 UPGRADE', [c1, c2, c3], nextRound);
  } else {
    const bIdx1 = drawBiomeFromBag(-1);
    const bIdx2 = drawBiomeFromBag(bIdx1);
    const standardFork = {
      tier: 'standard',
      biomeIdx: bIdx1,
      otherBiomeIdx: bIdx2,
      toys: rollStandardToys(),
      targetMult: 1,
      reward: generateStandardReward()
    };
    const highStakesFork = {
      tier: 'high',
      biomeIdx: bIdx2,
      otherBiomeIdx: bIdx1,
      toys: rollHighStakesToys(nextRound),
      targetMult: 1.25,
      reward: generateHighStakesReward()
    };
    showRouteForkOverlay(kicker, 'NEXT COURT', [standardFork, highStakesFork], nextRound);
  }
}

function advanceToNextRound(nextRound, nextBiomeIdx, nextToys, targetMult = 1) {
  hideOverlays();
  run.roundNum = nextRound;
  run.roundTargetMult = targetMult;
  run.biomeIdx = nextBiomeIdx;

  const isOtBoss = isOvertimeBossRound(nextRound);
  if (run.overtime && !isOtBoss) {
    const shuf = [...OVERTIME_TWISTS].sort(() => Math.random() - 0.5);
    run.otTwists = [shuf[0], shuf[1]];
  } else {
    run.otTwists = [];
  }

  if (nextRound === 2) {
    run.activeToys = ['ring'];
    run.bossType = 'moving';
    run.bossCounter = null;
  } else if (nextRound === 10) {
    const bosses = ['twins', 'orbit', 'shrink_portals'];
    run.bossType = bosses[Math.floor(Math.random() * bosses.length)];
    run.bossCounter = null;
    run.activeToys = run.bossType === 'shrink_portals' ? ['portals'] : [];
  } else if (isOtBoss) {
    const bosses = ['twins', 'orbit', 'shrink_portals'];
    run.bossType = bosses[Math.floor(Math.random() * bosses.length)];
    const pool = OT_BOSS_COUNTERS.filter(c => c.id !== run.lastBossCounter);
    const pick = pool[Math.floor(Math.random() * pool.length)];
    run.bossCounter = pick.id;
    run.lastBossCounter = pick.id;
    if (run.bossType === 'shrink_portals') {
      run.activeToys = pick.id === 'dead_walls' ? ['portals'] : ['portals', 'roof'];
    } else {
      run.activeToys = ['wind'];
    }
  } else {
    run.bossType = null;
    run.bossCounter = null;
    if (nextToys) run.activeToys = nextToys;
  }
  setupRound(false);
}

/* =========================================================================
 * UI INITIALIZATION & CALLBACK WIRING
 * ========================================================================= */
initUI({
  onPickDraft: (offer, nextRound) => {
    offer.apply();
    advanceToNextRound(nextRound, run.biomeIdx, null);
  },
  onSwapPlaystyle: (slotIdx, offer, nextRound) => {
    run.playstyles[slotIdx] = { id: offer.playstyleId, level: 1 };
    advanceToNextRound(nextRound, run.biomeIdx, null);
  },
  onPickRoute: (fork, nextRound) => {
    fork.reward.apply();
    if (!run.biomeBag.includes(fork.otherBiomeIdx)) run.biomeBag.push(fork.otherBiomeIdx);
    advanceToNextRound(nextRound, fork.biomeIdx, fork.toys, fork.targetMult || 1);
  },
  onSwapRoute: (slotIdx, fork, nextRound) => {
    run.playstyles[slotIdx] = { id: fork.reward.playstyleId, level: 1 };
    if (!run.biomeBag.includes(fork.otherBiomeIdx)) run.biomeBag.push(fork.otherBiomeIdx);
    advanceToNextRound(nextRound, fork.biomeIdx, fork.toys, fork.targetMult || 1);
  },
  onRestart: () => {
    startNewRun();
  },
  onOvertime: () => {
    run.overtime = true;
    const toys = rollHighStakesToys(11);
    const nextBiome = drawBiomeFromBag(-1);
    advanceToNextRound(11, nextBiome, toys, 1);
  },
  onToggleMute: () => {
    sound.muted = !sound.muted;
    safeSet(MUTED_KEY, sound.muted ? '1' : '0');
  }
});

/* =========================================================================
 * ONE-HANDED PULL-BACK SLINGSHOT & MID-AIR GRAVITY SLAM INPUT
 * ========================================================================= */
const physicsCallbacks = {
  onHUDUpdate: () => updateHUD(),
  onSaveBest: (best) => safeSet(BEST_KEY, best),
  onSaveBestShot: (bestShot) => safeSet(BEST_SHOT_KEY, bestShot),
  onRoundClear: () => triggerRoundClear(),
  onGameOver: () => showSummaryOverlay(false),
  onSpawnNextBall: () => pickBallSpawn(isBallSpotSolvable)
};

function toWorld(clientX, clientY) {
  const v = state.view;
  return {
    x: (clientX - v.offsetX) / (v.scale || 1),
    y: (clientY - v.offsetY) / (v.scale || 1)
  };
}

function updateAim(x, y) {
  let dx = input.startX - x, dy = input.startY - y;
  let dist = Math.hypot(dx, dy);
  if (dist > MAX_PULL_PX) { dx = (dx / dist) * MAX_PULL_PX; dy = (dy / dist) * MAX_PULL_PX; dist = MAX_PULL_PX; }
  input.pullX = dx; input.pullY = dy; input.pullDist = dist;
  input.valid = dist >= DEAD_ZONE_PX;

  if (input.valid && state.readyBall) {
    const vel = getLaunchVelocity(dx, dy, state.readyBall.base, state.readyBall.ench);
    const sim = computeAimPreview(state.readyBall, vel.vx, vel.vy, state.readyBall);
    const inRain = hasPlaystyle('rainmaker') && sim.apex && sim.apex.y <= RAINMAKER_Y;
    if (inRain && !input.inRainmakerPrev) {
      sound.playRainmakerTick();
      sound.haptic(10);
    }
    input.inRainmakerPrev = !!inRain;
  }
}

function beginAim(id, x, y) {
  sound.unlock();
  if (run.phase !== 'PLAYING') return;
  if (y < 88) return;

  if (!state.readyBall && hasPlaystyle('gravity_slam')) {
    triggerTapToDrop();
    return;
  }

  if (!state.readyBall) return;
  input.active = true; input.pointerId = id;
  input.startX = x; input.startY = y;
  input.inRainmakerPrev = false;
  updateAim(x, y);
}

function endAim(id) {
  if (!input.active || input.pointerId !== id) return;
  input.active = false; input.pointerId = null;

  if (input.valid && state.readyBall && run.phase === 'PLAYING') {
    launchBall(input.pullX, input.pullY, input.pullDist);
  }
}

if (window.PointerEvent) {
  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const p = toWorld(e.clientX, e.clientY);
    beginAim(e.pointerId, p.x, p.y);
    try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
  }, { passive: false });
  canvas.addEventListener('pointermove', (e) => {
    e.preventDefault();
    if (input.active && e.pointerId === input.pointerId) {
      const p = toWorld(e.clientX, e.clientY);
      updateAim(p.x, p.y);
    }
  }, { passive: false });
  canvas.addEventListener('pointerup', (e) => { e.preventDefault(); endAim(e.pointerId); }, { passive: false });
  canvas.addEventListener('pointercancel', (e) => { e.preventDefault(); endAim(e.pointerId); }, { passive: false });
} else {
  canvas.addEventListener('touchstart', (e) => {
    e.preventDefault();
    if (e.changedTouches[0]) {
      const p = toWorld(e.changedTouches[0].clientX, e.changedTouches[0].clientY);
      beginAim(e.changedTouches[0].identifier, p.x, p.y);
    }
  }, { passive: false });
  canvas.addEventListener('touchmove', (e) => {
    e.preventDefault();
    for (let i = 0; i < e.changedTouches.length; i++) {
      if (e.changedTouches[i].identifier === input.pointerId) {
        const p = toWorld(e.changedTouches[i].clientX, e.changedTouches[i].clientY);
        updateAim(p.x, p.y);
      }
    }
  }, { passive: false });
  canvas.addEventListener('touchend', (e) => { e.preventDefault(); endAim(input.pointerId); }, { passive: false });
  canvas.addEventListener('touchcancel', (e) => { e.preventDefault(); endAim(input.pointerId); }, { passive: false });
}
function cancelAim() {
  input.active = false;
  input.pointerId = null;
  input.valid = false;
  lastTime = 0;
}

window.addEventListener('blur', cancelAim);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) cancelAim();
});
document.addEventListener('touchmove', (e) => {
  if (e.target && e.target.closest && e.target.closest('.summary-card, #draft-overlay')) return;
  e.preventDefault();
}, { passive: false });

/* =========================================================================
 * MAIN 120Hz-CONSISTENT LOOP & BOOTSTRAP
 * ========================================================================= */
let lastTime = 0, accumulator = 0, trailTimer = 0;

function loop(ts) {
  if (!syncViewportSize(false)) {
    requestAnimationFrame(loop);
    return;
  }
  if (!lastTime) lastTime = ts;
  const frameDt = Math.min(0.05, Math.max(0, (ts - lastTime) / 1000));
  lastTime = ts;

  if (run.hitStop > 0) {
    run.hitStop -= frameDt;
  } else {
    accumulator += frameDt;
    while (accumulator >= FIXED_DT) {
      stepPhysics(FIXED_DT, physicsCallbacks);
      accumulator -= FIXED_DT;
    }
  }

  trailTimer += frameDt;
  if (trailTimer >= 0.015) {
    trailTimer = 0;
    for (let i = 0; i < state.activeBalls.length; i++) {
      const b = state.activeBalls[i];
      if (b.state === 'FLYING' || b.state === 'SCORED') {
        const slot = b.trailBuf[b.trailHead];
        slot.x = b.x; slot.y = b.y;
        b.trailHead = (b.trailHead + 1) % TRAIL_LEN;
        if (b.trailCount < TRAIL_LEN) b.trailCount++;
        if ((b.ench === 'fire' || hasBoost('hot_rack')) && Math.random() < 0.6) {
          spawnParticles(b.x, b.y, 1, (b.ench === 'fire' && b.superEnch) ? '#38BDF8' : '#FB923C', 10, 45, 0.25);
        }
      }
    }
    if (input.active && input.valid && hasBoost('power_shot') && Math.random() < 0.5) {
      spawnParticles(input.startX - input.pullX, input.startY - input.pullY, 1, '#FB923C', 20, 70, 0.2);
    }
  }

  const v = state.view;
  ctx.fillStyle = '#070B16';
  ctx.fillRect(0, 0, v.screenW, v.screenH);

  ctx.save();
  ctx.translate(v.offsetX, v.offsetY);
  ctx.scale(v.scale, v.scale);
  ctx.beginPath();
  ctx.rect(0, 0, WORLD_W, WORLD_H);
  ctx.clip();

  const hoops = state.court.hoops;
  if (run.cameraZoom > 1.001 && hoops.length > 0) {
    const z = run.cameraZoom;
    ctx.translate(hoops[0].x, hoops[0].y);
    ctx.scale(z, z);
    ctx.translate(-hoops[0].x, -hoops[0].y);
  }
  if (run.shakeTime > 0) {
    run.shakeTime = Math.max(0, run.shakeTime - frameDt);
    const m = run.shakeMag * (run.shakeTime / 0.16);
    ctx.translate((Math.random() - 0.5) * m * 2, (Math.random() - 0.5) * m * 2);
  }

  let aimPreview = null;
  if (input.active && input.valid && state.readyBall) {
    const vel = getLaunchVelocity(input.pullX, input.pullY, state.readyBall.base, state.readyBall.ench);
    aimPreview = computeAimPreview(state.readyBall, vel.vx, vel.vy, state.readyBall);
  }
  drawCourt(frameDt);
  drawBallsAndEffects(frameDt, aimPreview);

  ctx.restore();

  if (v.screenW > WORLD_W * v.scale + 4) {
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 1;
    ctx.strokeRect(
      Math.round(v.offsetX) + 0.5,
      Math.round(v.offsetY) + 0.5,
      Math.round(WORLD_W * v.scale) - 1,
      Math.round(WORLD_H * v.scale) - 1
    );
    ctx.restore();
  }
  requestAnimationFrame(loop);
}

window.addEventListener('resize', () => syncViewportSize(true));
if (typeof ResizeObserver !== 'undefined') {
  try {
    const ro = new ResizeObserver(() => syncViewportSize(false));
    ro.observe(document.documentElement);
  } catch (_) {}
}

function boot() {
  syncViewportSize(true);
  requestAnimationFrame(loop);
}
if (document.readyState === 'complete') boot();
else window.addEventListener('load', boot);
