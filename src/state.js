/* =========================================================================
 * TIER 0 LEAF MODULE — Single shared mutable runtime state object
 * ZERO imports from other project modules.
 * ========================================================================= */

const bgCanvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
const bgCtx = bgCanvas ? bgCanvas.getContext('2d', { alpha: false }) : null;

const PARTICLE_POOL_SIZE = 240;
const particlePool = new Array(PARTICLE_POOL_SIZE);
for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
  particlePool[i] = { active: false, x: 0, y: 0, vx: 0, vy: 0, r: 2, color: '#FFF', life: 0, maxLife: 1 };
}

export const state = {
  muted: false,

  view: {
    W: 0,
    H: 0,
    DPR: 1,
    initialized: false,
    GRAVITY: 1550,
    FLOOR_Y: 600,
    CEILING_Y: 92,
    BALL_R: 17,
    RAINMAKER_Y: 140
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
    subwayTrain: { x: -400, active: false, timer: 4 }
  },

  run: {
    roundNum: 1,
    targetScore: 10,
    biomeIdx: 0,
    biomeBag: [],
    toyCooldowns: {},
    activeToys: ['ring'],
    otTwists: [],
    bossType: null,
    roundScore: 0,
    carryoverPts: 0,
    totalScore: 0,
    bestScore: 0,
    persistentRack: [],
    roundQueue: [],
    perks: {},
    cleansedRisks: {},
    activeBoosts: [],
    streak: 0,
    shotIndexInRound: 0,
    shotScoredCount: 0,
    shrinkCount: 0,
    activeTwinIdx: 0,
    lastTwinScoredIdx: -1,
    bumpersBrokenThisRound: 0,
    hasBouncyCeiling: false,
    ceilingPulse: 0,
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
