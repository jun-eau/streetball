/* =========================================================================
 * TIER 2 ORCHESTRATOR — Main loop, input, viewport, drafts & lifecycle
 * Imports Tier 0 (constants, state, audio) + Tier 1 (court, physics, ui).
 * ========================================================================= */
import {
  BASE_BALLS,
  SPECIAL_BALL_IDS,
  BIOMES,
  CORE_PERKS,
  PLAYSTYLES,
  RISK_REWARDS,
  RISK_DOWNSIDES,
  TEMP_BOOSTS,
  OVERTIME_TWISTS,
  OT_BOSS_COUNTERS,
  GAUNTLET_ROUNDS,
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
  getCourtPosition,
  getTargetForRound,
  isOvertimeBossRound
} from './constants.js';
import { state, getPlaystyleLevel, hasPlaystyle, isSuperBall, hasRiskReward, hasRiskDownside, getMaxPlaystyleSlots, getTargetModifierMult } from './state.js';
import { sound } from './audio.js';
import {
  logRunStart,
  logRoundStart,
  logDraftOffered,
  logDraftPicked,
  logForkOffered,
  logForkPicked,
  logRoundEnd,
  logRunEnd
} from './logger.js';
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
  showCourtToast,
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

function setupRound(preserveScore = false, isNewCourt = false) {
  courtSetupRound(preserveScore, showStatusPill);
  if (!preserveScore) {
    pickBallSpawn(isBallSpotSolvable);
    if (isNewCourt) showCourtToast(BIOMES[run.biomeIdx], run.courtIsHighStakes);
  }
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
  run.courtTargetMult = 1;
  run.courtIsHighStakes = false;
  run.courtBaseToys = ['ring'];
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
  run.isNewBestRun = false;
  run.buildOpen = false;
  run.draftRerolled = false;
  run.draftsSincePlaystyle = 0;
  run.currentDraftSawPlaystyle = false;
  run.persistentRack = ['standard', 'standard', 'standard', 'standard', 'standard'];
  run.superBalls = {};
  run.perks = {};
  run.playstyles = [];
  run.pureStreak = 0;
  run.makeStreak = 0;
  run.bestStreak = 0;
  run.runThrows = 0;
  run.runScoredThrows = 0;
  run.throwScored = false;
  run.riskRewards = {};
  run.riskDownsides = {};
  run.cleansedRisks = {};
  run.activeBoosts = [];
  run.streak = 0;
  run.shotRefunded = false;
  run.roundRefunds = 0;
  run.twinScoredThisShot = false;
  run.lastTwinHoopScoredIdx = -1;
  run.lastSpawnX = null;
  run.lastSpawnY = null;
  run.phase = 'PLAYING';
  run.overtime = false;
  run.seenToys.clear();
  for (let i = 0; i < PARTICLE_POOL_SIZE; i++) state.pools.particlePool[i].active = false;
  callouts.length = 0;
  shockwaves.length = 0;
  hideOverlays();
  logRunStart(getBuildSnapshot());
  setupRound(false, true);
  recordCurrentRoundStart(0);
}

/* =========================================================================
 * DRAFT OFFERS, ROUTE FORKS & ROUND LIFECYCLE
 * ========================================================================= */
function isPerkEligible(def) {
  if (perkCount(def.id) >= def.maxStacks) return false;
  if (def.id === 'long_sight' && hasRiskDownside('short_aim')) return false;
  if (def.incompatibleWith) {
    for (let i = 0; i < def.incompatibleWith.length; i++) {
      const other = def.incompatibleWith[i];
      if (other === 'short_aim') {
        if (hasRiskDownside('short_aim')) return false;
        continue;
      }
      if (hasPerk(other)) return false;
    }
  }
  return true;
}

function checkCombo(kind, id) {
  const hasBall = (b) => run.persistentRack.includes(b);
  if (kind === 'playstyle') {
    if (id === 'pinball_wizard' && (hasBall('super') || hasPlaystyle('alley_oop'))) return true;
    if (id === 'alley_oop' && (hasBall('super') || hasPlaystyle('pinball_wizard'))) return true;
    if (id === 'rainmaker' && (hasBall('ring') || hasBall('split') || hasBall('drop') || hasPlaystyle('ring_master'))) return true;
    if (id === 'bank_shot_pro' && (hasPerk('big_backboard') || hasPerk('sweet_spot') || hasPerk('tiny_rim') || hasPerk('swish_only'))) return true;
    if (id === 'ring_master' && (hasBall('ring') || hasBall('split') || hasBall('magnet') || hasBall('boomerang'))) return true;
    if (id === 'wall_rider' && hasBall('super')) return true;
    if (id === 'roof_shot' && (hasPlaystyle('pinball_wizard') || hasPerk('heavy_hitter'))) return true;
    if (id === 'pure_sniper' && (hasBall('magnet') || hasPerk('tiny_rim') || hasPerk('swish_only') || hasPerk('quick_fire'))) return true;
    if (id === 'gravity_slam' && (hasBall('drop') || hasPerk('heavy_hitter'))) return true;
  } else if (kind === 'perk') {
    if (id === 'heavy_hitter' && (hasBall('heavy') || hasPlaystyle('roof_shot') || hasPlaystyle('gravity_slam'))) return true;
    if (id === 'long_sight' && hasBall('boomerang')) return true;
    if (id === 'quick_fire' && (hasPlaystyle('pure_sniper') || hasPerk('tiny_rim') || hasBall('magnet'))) return true;
    if (id === 'clutch_closer' && (hasPerk('extra_ball') || hasPerk('heavy_quota'))) return true;
    if (id === 'hot_hand' && (hasPlaystyle('pure_sniper') || hasPerk('quick_fire'))) return true;
    if (id === 'big_backboard' && (hasPlaystyle('bank_shot_pro') || hasPerk('sweet_spot'))) return true;
    if (id === 'sweet_spot' && (hasPlaystyle('bank_shot_pro') || hasPerk('big_backboard'))) return true;
    if (id === 'tiny_rim' && hasBall('magnet')) return true;
    if (id === 'heavy_quota' && (hasPerk('clutch_closer') || hasPerk('overkill_bank'))) return true;
    if (id === 'no_mulligans' && hasPerk('heavy_quota')) return true;
    if (id === 'tunnel_vision' && run.playstyles.length >= 2) return true;
    if (id === 'full_arsenal' && new Set(run.persistentRack.filter(b => b !== 'standard')).size >= 2) return true;
  } else if (kind === 'ball') {
    if (hasPerk('full_arsenal') && !hasBall(id)) return true;
    if (id === 'super' && (hasPlaystyle('pinball_wizard') || hasPlaystyle('alley_oop') || hasBall('split'))) return true;
    if (id === 'ring' && (hasPlaystyle('ring_master') || hasPlaystyle('rainmaker') || hasBall('split'))) return true;
    if (id === 'heavy' && hasPerk('heavy_hitter')) return true;
    if (id === 'dart' && (hasPlaystyle('bank_shot_pro') || hasPlaystyle('ring_master'))) return true;
    if (id === 'split' && (hasPlaystyle('ring_master') || hasBall('super') || hasBall('ring'))) return true;
    if (id === 'magnet' && (hasPlaystyle('pure_sniper') || hasRiskDownside('tiny_rim') || hasPlaystyle('ring_master'))) return true;
    if (id === 'drop' && (hasPlaystyle('rainmaker') || hasPlaystyle('gravity_slam'))) return true;
    if (id === 'straight' && (hasPlaystyle('bank_shot_pro') || hasPlaystyle('roof_shot') || hasPlaystyle('wall_rider') || hasPlaystyle('pinball_wizard') || hasPerk('sweet_spot') || hasPerk('big_backboard'))) return true;
    if (id === 'boomerang' && (hasPlaystyle('ring_master') || hasPlaystyle('roof_shot') || hasPerk('long_sight'))) return true;
  } else if (kind === 'boost') {
    if (id === 'power_shot' && (hasPlaystyle('wall_rider') || hasBall('heavy'))) return true;
    if (id === 'double_fever' && hasPerk('overkill_bank')) return true;
  }
  return false;
}

function generatePlaystyleOffer(excludeKeys = new Set()) {
  const startLevel = run.overtime ? 2 : 1;
  const maxSlots = getMaxPlaystyleSlots();
  const isCapped = hasRiskDownside('cap_lv2');
  const rawLevel = (id) => {
    const ps = run.playstyles.find(p => p.id === id);
    return ps ? ps.level : 0;
  };
  const eligible = PLAYSTYLES.filter((p) => {
    const rl = rawLevel(p.id);
    if (rl >= 3) return false;
    if (isCapped && rl >= 2) return false;
    if (excludeKeys.has('playstyle:' + p.id)) return false;
    return true;
  });
  if (!eligible.length) return null;

  const newPool = eligible.filter(p => rawLevel(p.id) === 0);
  const upgradePool = eligible.filter(p => rawLevel(p.id) > 0);
  let pickPool;
  if (newPool.length > 0 && upgradePool.length > 0) {
    if (run.playstyles.length < maxSlots) {
      pickPool = Math.random() < 0.65 ? newPool : upgradePool;
    } else {
      pickPool = Math.random() < 0.75 ? upgradePool : newPool;
    }
  } else {
    pickPool = newPool.length > 0 ? newPool : upgradePool;
  }

  const pick = pickPool[Math.floor(Math.random() * pickPool.length)];
  const lvl = rawLevel(pick.id);

  if (lvl > 0) {
    return {
      kind: 'playstyle',
      category: 'playstyle',
      offerKey: 'playstyle:' + pick.id,
      playstyleId: pick.id,
      gold: true,
      needsSwap: false,
      icon: pick.icon,
      tag: `PLAYSTYLE UPGRADE · LV.${lvl} → LV.${lvl + 1}`,
      name: pick.name,
      prevLevel: lvl,
      prevDesc: pick.levels[lvl - 1],
      desc: pick.levels[lvl],
      combo: checkCombo('playstyle', pick.id),
      apply: () => {
        const s = run.playstyles.find(x => x.id === pick.id);
        if (s) s.level = Math.min(3, s.level + 1);
      }
    };
  }

  const full = run.playstyles.length >= maxSlots;
  return {
    kind: 'playstyle',
    category: 'playstyle',
    offerKey: 'playstyle:' + pick.id,
    playstyleId: pick.id,
    startLevel,
    gold: startLevel === 2,
    needsSwap: full,
    icon: pick.icon,
    tag: full
      ? (startLevel === 2 ? 'PLAYSTYLE · SWAP (LV.2)' : 'PLAYSTYLE · SWAP')
      : (startLevel === 2 ? 'NEW PLAYSTYLE · LV.2' : 'NEW PLAYSTYLE'),
    name: pick.name,
    prevLabel: startLevel === 2 ? 'Includes LV.1' : undefined,
    prevDesc: startLevel === 2 ? pick.levels[0] : undefined,
    desc: pick.levels[startLevel - 1],
    combo: checkCombo('playstyle', pick.id),
    apply: () => {
      if (run.playstyles.length < maxSlots) run.playstyles.push({ id: pick.id, level: startLevel });
    }
  };
}

function generateBallOrSuperOffer(excludeKeys = new Set(), preferSuper = false) {
  const superCandidates = [];
  if (run.roundNum >= 6) {
    const uniqueOwned = [...new Set(run.persistentRack.filter(id => id !== 'standard'))];
    uniqueOwned.forEach((id) => {
      if (!run.superBalls[id] && !excludeKeys.has('super_ball:' + id)) {
        superCandidates.push(id);
      }
    });
  }

  const newBallCandidates = SPECIAL_BALL_IDS.filter(id => !excludeKeys.has('ball:' + id));
  const stdCount = run.persistentRack.filter(id => id === 'standard').length;

  const mkSuperOffer = (id) => {
    const bDef = BASE_BALLS[id];
    return {
      kind: 'super',
      category: 'ball',
      offerKey: 'super_ball:' + id,
      ballId: id,
      gold: true,
      icon: bDef.icon,
      badgeIcon: '⚡',
      tag: 'SUPER · ALL COPIES',
      name: bDef.superName,
      prevLabel: 'Base',
      prevDesc: bDef.desc,
      desc: 'All ' + bDef.name + 's: ' + bDef.superDesc,
      combo: true,
      apply: () => { run.superBalls[id] = true; }
    };
  };

  const mkNewBall = (id) => {
    const bDef = BASE_BALLS[id];
    const evolved = isSuperBall(id);
    return {
      kind: 'ball',
      category: 'ball',
      offerKey: 'ball:' + id,
      ballId: id,
      gold: evolved,
      needsBallSwap: stdCount === 0,
      icon: bDef.icon,
      badgeIcon: evolved ? '⚡' : undefined,
      tag: stdCount > 0
        ? `NEW BALL · REPLACES 1 STANDARD (${stdCount} LEFT)`
        : 'NEW BALL · SWAP',
      name: evolved ? bDef.superName : bDef.name,
      prevLabel: evolved ? 'Base' : undefined,
      prevDesc: evolved ? bDef.desc : undefined,
      desc: evolved ? bDef.superDesc : bDef.desc,
      combo: checkCombo('ball', id),
      apply: () => {
        const sIdx = run.persistentRack.indexOf('standard');
        if (sIdx !== -1) run.persistentRack[sIdx] = id;
      }
    };
  };

  const superChance = preferSuper ? 0.80 : 0.48;
  if (run.roundNum >= 6 && superCandidates.length > 0 && (newBallCandidates.length === 0 || Math.random() < superChance)) {
    return mkSuperOffer(superCandidates[Math.floor(Math.random() * superCandidates.length)]);
  }
  if (newBallCandidates.length > 0) {
    return mkNewBall(newBallCandidates[Math.floor(Math.random() * newBallCandidates.length)]);
  }
  if (superCandidates.length > 0) {
    return mkSuperOffer(superCandidates[Math.floor(Math.random() * superCandidates.length)]);
  }
  return null;
}

function generateBoostOffer(excludeKeys = new Set()) {
  const pool = TEMP_BOOSTS.filter((b) => {
    if (excludeKeys.has('boost:' + b.id)) return false;
    if (b.id === 'bouncy_roof' && hasPlaystyle('roof_shot')) return false;
    return true;
  });
  if (!pool.length) return null;
  const pick = pool[Math.floor(Math.random() * pool.length)];
  return {
    kind: 'boost',
    category: 'boost',
    offerKey: 'boost:' + pick.id,
    boost: pick,
    icon: pick.icon,
    tag: `BOOST · ${pick.rounds} ROUNDS`,
    name: pick.name,
    desc: pick.desc,
    combo: checkCombo('boost', pick.id),
    apply: () => { addBoost(pick.id, pick.rounds); }
  };
}

function generateCleanseOffer(excludeKeys = new Set()) {
  const activeDownsides = RISK_DOWNSIDES.filter(d => hasRiskDownside(d.id) && !excludeKeys.has('cleanse:' + d.id));
  if (!activeDownsides.length) return null;
  const pick = activeDownsides[Math.floor(Math.random() * activeDownsides.length)];
  return {
    kind: 'cleanse',
    category: 'risk',
    offerKey: 'cleanse:' + pick.id,
    gold: true,
    icon: '🧼',
    tag: 'CLEANSE RISK',
    name: `Cleanse ${pick.name}`,
    desc: `Erase "${pick.minus.replace(/^- /, '')}" permanently!`,
    combo: true,
    apply: () => { run.cleansedRisks[pick.id] = true; }
  };
}

function generateCorePerkOffer(excludeKeys = new Set(), goldOnly = false) {
  const pool = CORE_PERKS.filter(p => (!goldOnly || p.gold) && isPerkEligible(p) && !excludeKeys.has('perk:' + p.id));
  if (!pool.length) return null;
  const pick = pool[Math.floor(Math.random() * pool.length)];
  return {
    kind: 'perk',
    category: 'perk',
    offerKey: 'perk:' + pick.id,
    perk: pick,
    gold: pick.gold,
    icon: pick.icon,
    tag: 'PERK',
    name: pick.name,
    desc: pick.desc,
    combo: checkCombo('perk', pick.id),
    apply: () => {
      run.perks[pick.id] = (run.perks[pick.id] || 0) + 1;
      if (pick.id === 'extra_ball') run.persistentRack.push('standard');
    }
  };
}

function generateRiskRewardOffer(excludeKeys = new Set()) {
  const rewards = RISK_REWARDS.filter(r => !hasRiskReward(r.id) && !excludeKeys.has('rr_r:' + r.id));
  const downsides = RISK_DOWNSIDES.filter(d => !run.riskDownsides[d.id] && !excludeKeys.has('rr_d:' + d.id));
  const pairs = [];
  rewards.forEach((r) => {
    downsides.forEach((d) => {
      if (r.id === 'goal_discount30' && d.id === 'heavy_quota') return;
      if (r.id === 'goal_discount30' && hasRiskDownside('heavy_quota')) return;
      if (d.id === 'heavy_quota' && hasRiskReward('goal_discount30')) return;
      if (d.id === 'short_aim' && hasPerk('long_sight')) return;
      const key = `risk:${r.id}:${d.id}`;
      if (excludeKeys.has(key)) return;
      pairs.push({ r, d, key });
    });
  });
  if (!pairs.length) return null;
  const pick = pairs[Math.floor(Math.random() * pairs.length)];
  const { r, d, key } = pick;
  const isCombo = (r.id === 'base_plus8' && (hasPlaystyle('pure_sniper') || hasPlaystyle('pinball_wizard')))
    || (r.id === 'extra_balls2' && (hasPerk('clutch_closer') || hasPerk('overkill_bank')))
    || (r.id === 'fourth_slot' && run.playstyles.length >= 2)
    || (r.id === 'swish_x2' && (run.persistentRack.includes('magnet') || hasPlaystyle('pure_sniper')));
  return {
    kind: 'risk',
    category: 'risk',
    offerKey: key,
    rewardId: r.id,
    downsideId: d.id,
    crimson: true,
    icon: r.icon,
    tag: 'RISK & REWARD',
    name: r.name,
    plus: r.plus,
    minus: d.minus,
    combo: isCombo,
    apply: () => {
      run.riskRewards[r.id] = true;
      run.riskDownsides[d.id] = true;
      if (r.id === 'extra_balls2') {
        run.persistentRack.push('standard', 'standard');
      }
    }
  };
}

function markOfferConstraints(offer, usedKeys, catCounts) {
  if (offer.offerKey) usedKeys.add(offer.offerKey);
  if (offer.category) catCounts[offer.category] = (catCounts[offer.category] || 0) + 1;
  if (offer.rewardId) usedKeys.add('rr_r:' + offer.rewardId);
  if (offer.downsideId) {
    usedKeys.add('rr_d:' + offer.downsideId);
    if (offer.downsideId === 'short_aim') usedKeys.add('perk:long_sight');
  }
  if (offer.perk && offer.perk.id === 'long_sight') {
    usedKeys.add('rr_d:short_aim');
  }
  if (offer.perk && offer.perk.incompatibleWith) {
    offer.perk.incompatibleWith.forEach((other) => {
      usedKeys.add('perk:' + other);
      usedKeys.add('risk:' + other);
    });
  }
}

function rollCategoryOffer(cat, usedKeys) {
  if (cat === 'ball') return generateBallOrSuperOffer(usedKeys);
  if (cat === 'playstyle') return generatePlaystyleOffer(usedKeys);
  if (cat === 'perk') return generateCorePerkOffer(usedKeys);
  if (cat === 'boost') return generateBoostOffer(usedKeys);
  if (cat === 'risk') {
    if (run.roundNum >= 8 && Math.random() < 0.45) {
      const cleanse = generateCleanseOffer(usedKeys);
      if (cleanse) return cleanse;
    }
    return generateRiskRewardOffer(usedKeys);
  }
  return null;
}

function rollDraftHand(excludeKeys = new Set(), isReroll = false) {
  const weights = [
    { cat: 'ball', w: 0.30 },
    { cat: 'playstyle', w: 0.26 },
    { cat: 'perk', w: 0.18 },
    { cat: 'boost', w: 0.14 },
    { cat: 'risk', w: 0.12 }
  ];
  const hand = [];
  const usedKeys = new Set(excludeKeys);
  const catCounts = { ball: 0, playstyle: 0, perk: 0, boost: 0, risk: 0 };

  // Guardrail 3: R1 Playstyle guarantee + 2-draft Playstyle pity timer
  const forcePlaystyle = (run.roundNum === 1 && !isReroll) || (!isReroll && run.draftsSincePlaystyle >= 2);
  if (forcePlaystyle) {
    const ps = generatePlaystyleOffer(usedKeys);
    if (ps) {
      hand.push(ps);
      markOfferConstraints(ps, usedKeys, catCounts);
    }
  }

  const targetCount = hasRiskDownside('tunnel_vision') ? 2 : 3;
  while (hand.length < targetCount) {
    const exhaustedCats = new Set();
    let picked = null;

    while (!picked) {
      const avail = weights.filter(entry => catCounts[entry.cat] < 2 && !exhaustedCats.has(entry.cat));
      if (avail.length === 0) break;

      const totalW = avail.reduce((sum, e) => sum + e.w, 0);
      let r = Math.random() * totalW;
      let chosen = avail[0].cat;
      for (let i = 0; i < avail.length; i++) {
        r -= avail[i].w;
        if (r <= 0) { chosen = avail[i].cat; break; }
      }

      const candidate = rollCategoryOffer(chosen, usedKeys);
      if (candidate) picked = candidate;
      else exhaustedCats.add(chosen);
    }

    // Guardrail 4: Graceful Deep-OT fallback (non-duplicate in current hand)
    if (!picked) {
      const handKeys = new Set(hand.map(o => o.offerKey).filter(Boolean));
      picked = generateBoostOffer(handKeys) || generateBallOrSuperOffer(handKeys) || generateCorePerkOffer(handKeys) || generatePlaystyleOffer(handKeys);
      if (!picked) break;
    }

    hand.push(picked);
    markOfferConstraints(picked, usedKeys, catCounts);
  }

  // Fisher-Yates shuffle for organic slot placement
  for (let i = hand.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = hand[i];
    hand[i] = hand[j];
    hand[j] = tmp;
  }
  return hand;
}

function areToysCompatible(t1, t2) {
  if ((t1 === 'portals' && t2 === 'bumpers') || (t1 === 'bumpers' && t2 === 'portals')) return false;
  if ((t1 === 'shield' && t2 === 'blocker') || (t1 === 'blocker' && t2 === 'shield')) return false;
  return true;
}

function isToyAllowed(t) {
  if (t === 'roof' && hasPlaystyle('roof_shot')) return false;
  if (t === 'pad' && hasPlaystyle('alley_oop')) return false;
  return true;
}

function rollCourtToys(nextRound, avoidSig = '') {
  const lightPool = ['ring', 'bumpers', 'pad', 'roof', 'wind', 'glass'].filter(isToyAllowed);
  const latePool = nextRound > 3 ? ['blocker', 'glass', 'lowg', 'portals', 'boost'].filter(isToyAllowed) : [];
  const allPool = [...new Set([...lightPool, ...latePool])];
  if (allPool.length === 0) return ['ring'];

  const rollOnce = () => {
    let firstPool = allPool.filter(t => (run.toyCooldowns[t] || 0) <= 0);
    if (firstPool.length === 0) firstPool = [...allPool];
    const first = firstPool[Math.floor(Math.random() * firstPool.length)];
    const toys = [first];

    const addSecondChance = nextRound >= 4 ? 0.65 : 0.55;
    if (Math.random() < addSecondChance) {
      const compat = allPool.filter(t => t !== first && areToysCompatible(first, t));
      let secondPool = compat.filter(t => (run.toyCooldowns[t] || 0) <= 0);
      if (secondPool.length === 0) secondPool = compat;
      if (secondPool.length > 0) toys.push(secondPool[Math.floor(Math.random() * secondPool.length)]);
    }
    return toys;
  };

  let picked = rollOnce();
  if (avoidSig) {
    for (let attempt = 0; attempt < 8; attempt++) {
      if (picked.slice().sort().join(',') !== avoidSig) break;
      picked = rollOnce();
    }
  }
  return picked;
}

function pickSecondaryToy(baseToys, roundNum) {
  const lightPool = ['ring', 'bumpers', 'pad', 'roof', 'wind', 'glass'].filter(isToyAllowed);
  const latePool = ['blocker', 'glass', 'lowg', 'portals', 'boost'].filter(isToyAllowed);
  const rawPool = roundNum <= 3 ? lightPool : [...lightPool, ...latePool];
  const uniquePool = [...new Set(rawPool)];
  const compat = uniquePool.filter(t => !baseToys.includes(t) && baseToys.every(b => areToysCompatible(t, b)));
  if (compat.length === 0) return null;
  const offCd = compat.filter(t => (run.toyCooldowns[t] || 0) <= 0);
  const pickFrom = offCd.length > 0 ? offCd : compat;
  return pickFrom[Math.floor(Math.random() * pickFrom.length)];
}

function generateForkReward(excludeKeys = new Set(), avoidCat = null) {
  const cats = [
    { id: 'playstyle', matchCat: 'playstyle', w: 0.34, fn: () => generatePlaystyleOffer(excludeKeys) },
    { id: 'ball',      matchCat: 'ball',      w: 0.30, fn: () => generateBallOrSuperOffer(excludeKeys, true) },
    { id: 'risk',      matchCat: 'risk',      w: 0.20, fn: () => {
      if (run.roundNum >= 8 && Math.random() < 0.45) {
        const cleanse = generateCleanseOffer(excludeKeys);
        if (cleanse) return cleanse;
      }
      return generateRiskRewardOffer(excludeKeys);
    }},
    { id: 'gold_perk', matchCat: 'perk',      w: 0.16, fn: () => generateCorePerkOffer(excludeKeys, true) }
  ];

  const tryRoll = (skipMatchCat) => {
    const exhausted = new Set();
    while (true) {
      const avail = cats.filter(c => !exhausted.has(c.id) && (!skipMatchCat || c.matchCat !== skipMatchCat));
      if (avail.length === 0) return null;
      const totalW = avail.reduce((s, c) => s + c.w, 0);
      let r = Math.random() * totalW;
      let chosen = avail[0];
      for (let i = 0; i < avail.length; i++) {
        r -= avail[i].w;
        if (r <= 0) { chosen = avail[i]; break; }
      }
      const offer = chosen.fn();
      if (offer) return offer;
      exhausted.add(chosen.id);
    }
  };

  return (avoidCat ? tryRoll(avoidCat) : null)
    || tryRoll(null)
    || generateBallOrSuperOffer(excludeKeys, true)
    || generatePlaystyleOffer(excludeKeys)
    || generateCorePerkOffer(excludeKeys, false)
    || generateBoostOffer(excludeKeys);
}

function rollRouteForks(nextRound, excludeKeys = new Set()) {
  const bIdx1 = drawBiomeFromBag(-1);
  const bIdx2 = drawBiomeFromBag(bIdx1);
  const toys1 = rollCourtToys(nextRound);
  const toys2 = rollCourtToys(nextRound, toys1.slice().sort().join(','));
  const reward1 = generateForkReward(excludeKeys, null);
  const forkExclude = new Set(excludeKeys);
  if (reward1 && reward1.offerKey) forkExclude.add(reward1.offerKey);
  const reward2 = generateForkReward(forkExclude, reward1 ? reward1.category : null);
  return [
    { biomeIdx: bIdx1, otherBiomeIdx: bIdx2, toys: toys1, reward: reward1 },
    { biomeIdx: bIdx2, otherBiomeIdx: bIdx1, toys: toys2, reward: reward2 }
  ];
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
  if (run.roundNum % 3 === 0) {
    run.courtBaseToys.forEach((t) => { run.toyCooldowns[t] = 2; });
    run.activeToys.forEach((t) => { run.toyCooldowns[t] = 2; });
  } else {
    run.activeToys.forEach((t) => {
      if (!run.courtBaseToys.includes(t)) run.toyCooldowns[t] = 2;
    });
  }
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
      run.isNewBestRun = true;
      safeSet(BEST_KEY, run.bestScore);
    }
  }

  const obStacks = perkCount('overkill_bank');
  if (obStacks > 0 && run.roundScore > run.targetScore) {
    const nextTarget = Math.max(1, Math.round(getTargetForRound(run.roundNum + 1) * getTargetModifierMult(run.roundNum % 3 !== 0)));
    const excess = run.roundScore - run.targetScore;
    const perBallBonus = obStacks >= 2 ? 0.15 : 0;
    const boostedExcess = Math.round(excess * (1 + leftovers * perBallBonus));
    const capRatio = obStacks >= 2 ? 0.50 : 0.30;
    run.carryoverPts = Math.min(boostedExcess, Math.floor(nextTarget * capRatio));
  } else {
    run.carryoverPts = 0;
  }

  tickBoostsAndCooldowns();
  updateHUD();

  logRoundEnd({
    endScore: run.roundScore,
    ballsLeft: leftovers,
    cleared: true,
    carryoverOut: run.carryoverPts,
    totalScore: run.totalScore,
    bestShot: run.bestShot
  }, getBuildSnapshot());

  if (run.roundNum === GAUNTLET_ROUNDS && !run.overtime) {
    run.phase = 'VICTORY';
    logRunEnd('R15_CLEAR', run.totalScore, run.bestShot, getBuildSnapshot());
    showSummaryOverlay(true);
    return;
  }

  const nextRound = run.roundNum + 1;
  run.phase = 'DRAFT';

  const bonusTxt = rackBonus > 0 ? ` • +${rackBonus} RACK BONUS` : '';
  const carryTxt = run.carryoverPts > 0 ? ` • +${run.carryoverPts} BANKED` : '';
  const kicker = `ROUND ${run.roundNum} CLEARED${bonusTxt}${carryTxt}`;

  const isRouteFork = (run.roundNum % 3 === 0);

  if (!isRouteFork) {
    run.draftRerolled = false;
    const hand = rollDraftHand(new Set(), false);
    run.currentDraftSawPlaystyle = hand.some(o => o.kind === 'playstyle');
    logDraftOffered(hand, false);
    showDraftOverlay(kicker, 'PICK 1 UPGRADE', hand, nextRound);
  } else {
    run.draftRerolled = false;
    lastOfferedForks = rollRouteForks(nextRound, new Set());
    logForkOffered(lastOfferedForks.map(f => ({
      biome: BIOMES[f.biomeIdx]?.name || `Biome ${f.biomeIdx}`,
      toys: f.toys,
      rewardName: f.reward?.name || ''
    })), false);
    showRouteForkOverlay(kicker, 'NEXT COURT', lastOfferedForks, nextRound);
  }
}

function advanceToNextRound(nextRound, nextBiomeIdx, nextCourtToys, nextTargetMult = 1, nextHighStakes = false) {
  hideOverlays();
  run.roundNum = nextRound;

  const isNewCourt = nextCourtToys !== null;
  if (isNewCourt) {
    run.biomeIdx = nextBiomeIdx;
    run.courtBaseToys = [...nextCourtToys];
    run.courtTargetMult = nextTargetMult || 1;
    run.courtIsHighStakes = !!nextHighStakes;
  }

  const isOtBoss = isOvertimeBossRound(nextRound);
  if (run.overtime && !isOtBoss) {
    const shuf = [...OVERTIME_TWISTS].sort(() => Math.random() - 0.5);
    run.otTwists = [shuf[0], shuf[1]];
  } else {
    run.otTwists = [];
  }

  if (nextRound === 15) {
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
    const pos = getCourtPosition(nextRound);
    if (pos === 1) {
      run.bossType = null;
      run.bossCounter = null;
      run.activeToys = [...run.courtBaseToys];
    } else if (pos === 2) {
      run.bossType = null;
      run.bossCounter = null;
      const toys = [...run.courtBaseToys];
      if (toys.length < 2) {
        const extra = pickSecondaryToy(toys, nextRound);
        if (extra) toys.push(extra);
      }
      run.activeToys = toys;
    } else {
      run.bossType = 'moving';
      run.bossCounter = null;
      const toys = [...run.courtBaseToys];
      if (nextRound === 12 && toys.length < 2) {
        const extra = pickSecondaryToy(toys, nextRound);
        if (extra) toys.push(extra);
      }
      run.activeToys = toys;
    }
  }
  const startCarryover = run.carryoverPts;
  setupRound(false, isNewCourt);
  recordCurrentRoundStart(startCarryover);
}

/* =========================================================================
 * UI INITIALIZATION & CALLBACK WIRING
 * ========================================================================= */
initUI({
  onPickDraft: (offer, nextRound) => {
    run.draftsSincePlaystyle = run.currentDraftSawPlaystyle ? 0 : run.draftsSincePlaystyle + 1;
    logDraftPicked(offer);
    offer.apply();
    advanceToNextRound(nextRound, run.biomeIdx, null);
  },
  onRerollDraft: (kicker, title, oldOffers, nextRound) => {
    if (run.draftRerolled || hasRiskDownside('no_mulligans')) return;
    run.draftRerolled = true;
    sound.playReroll();
    sound.haptic([12, 20, 12]);
    const discardKeys = new Set(oldOffers.map(o => o.offerKey).filter(Boolean));
    const freshHand = rollDraftHand(discardKeys, true);
    run.currentDraftSawPlaystyle = run.currentDraftSawPlaystyle || freshHand.some(o => o.kind === 'playstyle');
    logDraftOffered(freshHand, true);
    showDraftOverlay(kicker, title, freshHand, nextRound);
  },
  onSwapPlaystyle: (slotIdx, offer, nextRound) => {
    run.draftsSincePlaystyle = run.currentDraftSawPlaystyle ? 0 : run.draftsSincePlaystyle + 1;
    logDraftPicked(offer);
    run.playstyles[slotIdx] = { id: offer.playstyleId, level: offer.startLevel || (run.overtime ? 2 : 1) };
    advanceToNextRound(nextRound, run.biomeIdx, null);
  },
  onSwapBall: (oldBallId, offer, nextRound) => {
    run.draftsSincePlaystyle = run.currentDraftSawPlaystyle ? 0 : run.draftsSincePlaystyle + 1;
    logDraftPicked(offer);
    const idx = run.persistentRack.indexOf(oldBallId);
    if (idx !== -1) run.persistentRack[idx] = offer.ballId;
    advanceToNextRound(nextRound, run.biomeIdx, null);
  },
  onPickRoute: (fork, nextRound) => {
    logForkPicked(lastOfferedForks.indexOf(fork));
    fork.reward.apply();
    if (!run.biomeBag.includes(fork.otherBiomeIdx)) run.biomeBag.push(fork.otherBiomeIdx);
    advanceToNextRound(nextRound, fork.biomeIdx, fork.toys, 1, false);
  },
  onRerollFork: (kicker, title, oldForks, nextRound) => {
    if (run.draftRerolled || hasRiskDownside('no_mulligans')) return;
    run.draftRerolled = true;
    sound.playReroll();
    sound.haptic([12, 20, 12]);
    if (Array.isArray(oldForks)) {
      oldForks.forEach((f) => {
        if (f && typeof f.biomeIdx === 'number' && !run.biomeBag.includes(f.biomeIdx)) {
          run.biomeBag.push(f.biomeIdx);
        }
      });
    }
    const discardKeys = new Set((oldForks || []).map(f => f && f.reward && f.reward.offerKey).filter(Boolean));
    lastOfferedForks = rollRouteForks(nextRound, discardKeys);
    logForkOffered(lastOfferedForks.map(f => ({
      biome: BIOMES[f.biomeIdx]?.name || `Biome ${f.biomeIdx}`,
      toys: f.toys,
      rewardName: f.reward?.name || ''
    })), true);
    showRouteForkOverlay(kicker, title, lastOfferedForks, nextRound);
  },
  onSwapRoute: (slotIdx, fork, nextRound) => {
    logForkPicked(lastOfferedForks.indexOf(fork));
    run.playstyles[slotIdx] = { id: fork.reward.playstyleId, level: fork.reward.startLevel || (run.overtime ? 2 : 1) };
    if (!run.biomeBag.includes(fork.otherBiomeIdx)) run.biomeBag.push(fork.otherBiomeIdx);
    advanceToNextRound(nextRound, fork.biomeIdx, fork.toys, 1, false);
  },
  onSwapBallRoute: (oldBallId, fork, nextRound) => {
    logForkPicked(lastOfferedForks.indexOf(fork));
    const idx = run.persistentRack.indexOf(oldBallId);
    if (idx !== -1) run.persistentRack[idx] = fork.reward.ballId;
    if (!run.biomeBag.includes(fork.otherBiomeIdx)) run.biomeBag.push(fork.otherBiomeIdx);
    advanceToNextRound(nextRound, fork.biomeIdx, fork.toys, 1, false);
  },
  onRestart: () => {
    startNewRun();
  },
  onOvertime: () => {
    run.overtime = true;
    run.courtTargetMult = 1;
    run.courtIsHighStakes = false;
    run.draftRerolled = false;
    if (!hasPerk('overkill_bank')) run.carryoverPts = 0;
    const toys = rollCourtToys(16);
    const nextBiome = drawBiomeFromBag(-1);
    advanceToNextRound(16, nextBiome, toys, 1, false);
  },
  onToggleMute: () => {
    sound.muted = !sound.muted;
    safeSet(MUTED_KEY, sound.muted ? '1' : '0');
  },
  onBuildToggle: (isOpen) => {
    if (isOpen) cancelAim();
  }
});

/* =========================================================================
 * ONE-HANDED PULL-BACK SLINGSHOT & MID-AIR GRAVITY SLAM INPUT
 * ========================================================================= */
const physicsCallbacks = {
  onHUDUpdate: () => updateHUD(),
  onStatusPill: (text, dur) => showStatusPill(text, dur),
  onSaveBest: (best) => safeSet(BEST_KEY, best),
  onSaveBestShot: (bestShot) => safeSet(BEST_SHOT_KEY, bestShot),
  onRoundClear: () => triggerRoundClear(),
  onGameOver: () => {
    const outcome = run.overtime ? `OT_R${run.roundNum}_GAMEOVER` : `GAMEOVER_R${run.roundNum}`;
    const snap = getBuildSnapshot();
    logRoundEnd({
      endScore: run.roundScore,
      ballsLeft: run.roundQueue.length,
      cleared: false,
      carryoverOut: 0,
      totalScore: run.totalScore,
      bestShot: run.bestShot
    }, snap);
    logRunEnd(outcome, run.totalScore, run.bestShot, snap);
    showSummaryOverlay(false);
  },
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
    const vel = getLaunchVelocity(dx, dy, state.readyBall.base);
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
  if (run.phase !== 'PLAYING' || run.buildOpen) return;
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
  if (e.target && e.target.closest && e.target.closest('.summary-card, #draft-overlay, .build-card')) return;
  e.preventDefault();
}, { passive: false });

/* =========================================================================
 * MAIN 120Hz-CONSISTENT LOOP & BOOTSTRAP
 * ========================================================================= */
let lastTime = 0, accumulator = 0, trailTimer = 0;
let lastOfferedForks = [];

function getBuildSnapshot() {
  return {
    playstyles: run.playstyles.map(p => ({ id: p.id, level: p.level })),
    perks: { ...run.perks },
    riskRewards: Object.keys(run.riskRewards),
    riskDownsides: Object.keys(run.riskDownsides),
    cleansedRisks: Object.keys(run.cleansedRisks),
    rack: [...run.persistentRack],
    superBalls: Object.keys(run.superBalls)
  };
}

function recordCurrentRoundStart(startCarryover) {
  logRoundStart({
    roundNum: run.roundNum,
    biome: BIOMES[run.biomeIdx]?.name || `Biome ${run.biomeIdx}`,
    targetScore: run.targetScore,
    targetMult: +getTargetModifierMult(true).toFixed(2),
    isHighStakes: !!run.courtIsHighStakes,
    toys: [...run.activeToys],
    bossType: run.bossType || null,
    bossCounter: run.bossCounter || null,
    otTwists: [...run.otTwists],
    startCarryover,
    startBalls: run.roundQueue.length
  });
}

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
    const vel = getLaunchVelocity(input.pullX, input.pullY, state.readyBall.base);
    aimPreview = computeAimPreview(state.readyBall, vel.vx, vel.vy, state.readyBall);
  }
  drawCourt(frameDt, aimPreview);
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
