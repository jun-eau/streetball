/* =========================================================================
 * TIER 0 LEAF MODULE — Single shared mutable runtime state object
 * ZERO imports from other project modules.
 * ========================================================================= */

const bgCanvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
const bgCtx = bgCanvas ? bgCanvas.getContext('2d', { alpha: false }) : null;

const PARTICLE_POOL_SIZE = 240;
const particlePool = new Array(PARTICLE_POOL_SIZE);
for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
  particlePool[i] = { active: false, x: 0, y: 0, vx: 0, vy: 0, r: 2, color: '#FFF', life: 0, maxLife: 1, shape: 'circle', angle: 0, vAngle: 0 };
}

export const state = {
  muted: false,

  view: {
    screenW: 0,
    screenH: 0,
    dpr: 1,
    scale: 1,
    offsetX: 0,
    offsetY: 0,
    initialized: false
  },

  render: {
    canvas: null,
    ctx: null,
    bgCanvas,
    bgCtx
  },

  activeBalls: [],
  readyBall: null,
  nextShotTimer: 0,
  roundSpawnedRings: [],

  court: {
    hoops: [],
    bumpers: [],
    orbitBumpers: [],
    bouncePads: [],
    rings: [],
    blockers: [],
    glassPanes: [],
    switches: [],
    tetherPulses: [],
    lowGBubbles: [],
    portals: [],
    boostRings: []
  },

  pools: {
    particlePool,
    callouts: [],
    shockwaves: []
  },

  scenery: {
    stars: [],
    buildings: [],
    rainDrops: [],
    snowFlakes: [],
    embers: [],
    windRibbons: [],
    crowd: [],
    petals: [],
    bubbles: [],
    sandMotes: [],
    smokePuffs: [],
    seagull: { x: -60, y: 190, vx: 38, wingPhase: 0, timer: 2 },
    mantaRay: { x: -120, y: 310, vx: 22, flapPhase: 0, timer: 1.5 },
    bobombs: [],
    subwayTrain: { x: -400, active: false, timer: 4 }
  },

  run: {
    roundNum: 1,
    targetScore: 8,
    courtTargetMult: 1,
    courtIsHighStakes: false,
    courtBaseToys: ['ring'],
    biomeIdx: 0,
    biomeBag: [],
    toyCooldowns: {},
    activeToys: ['ring'],
    otTwists: [],
    bossType: null,
    bossCounter: null,
    lastBossCounter: null,
    roundScore: 0,
    carryoverPts: 0,
    totalScore: 0,
    bestScore: 0,
    currentShotScore: 0,
    bestShot: 0,
    bestShotEver: (() => {
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          return parseInt(window.localStorage.getItem('ss_gauntlet_best_shot') || '0', 10) || 0;
        }
      } catch (_) {}
      return 0;
    })(),
    isNewBestShot: false,
    isNewBestRun: false,
    buildOpen: false,
    draftRerolled: false,
    draftsSincePlaystyle: 0,
    currentDraftSawPlaystyle: false,
    persistentRack: [],
    roundQueue: [],
    superBalls: {},
    perks: {},
    playstyles: [],
    pureStreak: 0,
    makeStreak: 0,
    bestStreak: 0,
    runThrows: 0,
    runScoredThrows: 0,
    throwScored: false,
    riskRewards: {},
    riskDownsides: {},
    cleansedRisks: {},
    activeBoosts: [],
    streak: 0,
    shotIndexInRound: 0,
    shotScoredCount: 0,
    shotRefunded: false,
    roundRefunds: 0,
    shrinkCount: 0,
    activeTwinIdx: 0,
    lastTwinScoredIdx: -1,
    twinScoredThisShot: false,
    lastTwinHoopScoredIdx: -1,
    lastSpawnX: null,
    lastSpawnY: null,
    bumpersBrokenThisRound: 0,
    hasBouncyCeiling: false,
    ceilingPulse: 0,
    ceilingHitX: 225,
    phase: 'PLAYING',
    overtime: false,
    hasShotOnce: false,
    seenToys: new Set(),
    activePills: [],
    clock: 0,
    hitStop: 0,
    shakeTime: 0,
    shakeMag: 0,
    missFlash: 0,
    crowdHype: 0,
    windX: 0,
    cameraZoom: 1,
    leftWallFlash: { y: 0, life: 0 }
  },

  input: {
    active: false,
    pointerId: null,
    startX: 0,
    startY: 0,
    pullX: 0,
    pullY: 0,
    pullDist: 0,
    valid: false,
    inRainmakerPrev: false
  }
};

export function hasRiskReward(id) {
  return !!state.run.riskRewards[id];
}

export function hasRiskDownside(id) {
  return !!state.run.riskDownsides[id] && !state.run.cleansedRisks[id];
}

export function getPlaystyleLevel(id) {
  const ps = state.run.playstyles.find(p => p.id === id);
  if (!ps) return 0;
  return hasRiskDownside('cap_lv2') ? Math.min(2, ps.level) : ps.level;
}

export function hasPlaystyle(id) {
  return getPlaystyleLevel(id) > 0;
}

export function isOnFire() {
  const threshold = (state.run.perks['quick_fire'] || 0) > 0 ? 2 : 3;
  return state.run.streak >= threshold;
}

export function hasBossCounter(id) {
  return state.run.bossCounter === id;
}

export function isSuperBall(id) {
  return !!state.run.superBalls[id];
}

export function getMaxPlaystyleSlots() {
  return hasRiskReward('fourth_slot') ? 4 : 3;
}

export function getTargetModifierMult(includeCourtMult = true) {
  let mult = includeCourtMult ? (state.run.courtTargetMult || 1) : 1;
  if (hasRiskDownside('heavy_quota')) {
    mult *= 1.20;
  }
  if (hasRiskReward('goal_discount30')) {
    mult *= 0.70;
  }
  return mult;
}
