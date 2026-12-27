/* =========================================================================
 * TIER 0 LEAF MODULE — Discrete-event Run Telemetry Logger & JSON Export
 * ZERO imports from other project modules.
 * ========================================================================= */

const STORAGE_KEY = 'streetball_run_logs_v1';
const LOG_VERSION = 'V7.1';
const MAX_COMPLETED_RUNS = 5;

let currentRun = null;
let completedRuns = [];
let hydrated = false;

function safeLoad() {
  if (hydrated) return;
  hydrated = true;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const active = parsed.find(r => r && r.outcome === 'IN_PROGRESS');
          const done = parsed.filter(r => r && r.outcome !== 'IN_PROGRESS');
          currentRun = active || null;
          completedRuns = done.slice(0, MAX_COMPLETED_RUNS);
        }
      }
    }
  } catch (_) {}
}

function getAllRuns() {
  safeLoad();
  const list = [];
  if (currentRun) list.push(currentRun);
  for (let i = 0; i < completedRuns.length && list.length < MAX_COMPLETED_RUNS + 1; i++) {
    list.push(completedRuns[i]);
  }
  return list;
}

function persist() {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(getAllRuns()));
    }
  } catch (_) {}
}

function getActiveRound() {
  safeLoad();
  if (!currentRun || !Array.isArray(currentRun.rounds) || currentRun.rounds.length === 0) return null;
  return currentRun.rounds[currentRun.rounds.length - 1];
}

function countShots(run) {
  if (!run || !Array.isArray(run.rounds)) return 0;
  let total = 0;
  for (let i = 0; i < run.rounds.length; i++) {
    total += Array.isArray(run.rounds[i].shots) ? run.rounds[i].shots.length : 0;
  }
  return total;
}

function archiveCurrentIfNeeded() {
  if (!currentRun) return;
  if (currentRun.outcome === 'IN_PROGRESS') {
    if (countShots(currentRun) >= 1) {
      const lastRound = currentRun.rounds.length > 0 ? currentRun.rounds[currentRun.rounds.length - 1].roundNum : 1;
      currentRun.outcome = `ABANDONED_R${lastRound}`;
      completedRuns.unshift(currentRun);
    }
  } else if (!completedRuns.includes(currentRun)) {
    completedRuns.unshift(currentRun);
  }
  if (completedRuns.length > MAX_COMPLETED_RUNS) {
    completedRuns.length = MAX_COMPLETED_RUNS;
  }
  currentRun = null;
}

function compactCard(card) {
  if (!card) return null;
  const out = {
    tag: card.tag || '',
    name: card.name || '',
    category: card.category || card.kind || '',
    offerKey: card.offerKey || ''
  };
  if (card.plus) out.plus = card.plus;
  if (card.minus) out.minus = card.minus;
  return out;
}

export function logRunStart(snapshot = null) {
  safeLoad();
  archiveCurrentIfNeeded();
  currentRun = {
    runId: new Date().toISOString(),
    version: LOG_VERSION,
    outcome: 'IN_PROGRESS',
    totalScore: 0,
    bestShot: 0,
    finalBuild: snapshot,
    rounds: []
  };
  persist();
}

export function logRoundStart(roundMeta) {
  safeLoad();
  if (!currentRun) logRunStart(null);
  currentRun.rounds.push({
    roundNum: roundMeta.roundNum,
    biome: roundMeta.biome,
    targetScore: roundMeta.targetScore,
    targetMult: roundMeta.targetMult,
    isHighStakes: !!roundMeta.isHighStakes,
    toys: Array.isArray(roundMeta.toys) ? [...roundMeta.toys] : [],
    bossType: roundMeta.bossType || null,
    bossCounter: roundMeta.bossCounter || null,
    otTwists: Array.isArray(roundMeta.otTwists) ? [...roundMeta.otTwists] : [],
    startCarryover: roundMeta.startCarryover || 0,
    startBalls: roundMeta.startBalls || 0,
    shots: [],
    endScore: 0,
    ballsLeft: roundMeta.startBalls || 0,
    cleared: false,
    carryoverOut: 0,
    draft: null,
    fork: null
  });
  persist();
}

export function logShot(shotData) {
  const rd = getActiveRound();
  if (!rd) return;
  rd.shots.push({
    ball: shotData.ball || 'unknown',
    isSuper: !!shotData.isSuper,
    result: shotData.result || 'MISS',
    basePts: shotData.basePts || 0,
    totalMult: shotData.totalMult || 0,
    finalPts: shotData.finalPts || 0,
    bounces: shotData.bounces || 0,
    floorBounces: shotData.floorBounces || 0,
    ringsPassed: shotData.ringsPassed || 0,
    phasedCount: shotData.phasedCount || 0,
    tags: Array.isArray(shotData.tags) ? [...shotData.tags] : []
  });
  persist();
}

export function logDraftOffered(cards, isReroll = false) {
  const rd = getActiveRound();
  if (!rd) return;
  const summaries = Array.isArray(cards) ? cards.map(compactCard) : [];
  if (!rd.draft) {
    rd.draft = { offered: [], rerolled: false, rerollOffered: null, picked: null };
  }
  if (isReroll) {
    rd.draft.rerolled = true;
    rd.draft.rerollOffered = summaries;
  } else {
    rd.draft.offered = summaries;
  }
  persist();
}

export function logDraftPicked(card) {
  const rd = getActiveRound();
  if (!rd) return;
  if (!rd.draft) {
    rd.draft = { offered: [], rerolled: false, rerollOffered: null, picked: null };
  }
  rd.draft.picked = card
    ? {
      tag: card.tag || '',
      name: card.name || '',
      category: card.category || card.kind || '',
      offerKey: card.offerKey || ''
    }
    : null;
  persist();
}

export function logForkOffered(options, isReroll = false) {
  const rd = getActiveRound();
  if (!rd) return;
  const mapped = Array.isArray(options)
    ? options.map(o => ({
      biome: o.biome || '',
      toys: Array.isArray(o.toys) ? [...o.toys] : [],
      rewardName: o.rewardName || ''
    }))
    : [];
  if (!rd.fork) {
    rd.fork = { options: [], rerolled: false, rerollOptions: null, pickedIndex: null };
  }
  if (isReroll) {
    rd.fork.rerolled = true;
    rd.fork.rerollOptions = mapped;
  } else {
    rd.fork.options = mapped;
  }
  persist();
}

export function logForkPicked(index) {
  const rd = getActiveRound();
  if (!rd || !rd.fork) return;
  rd.fork.pickedIndex = typeof index === 'number' ? index : null;
  persist();
}

export function logRoundEnd(endMeta, buildSnapshot) {
  const rd = getActiveRound();
  if (rd) {
    rd.endScore = endMeta.endScore || 0;
    rd.ballsLeft = endMeta.ballsLeft || 0;
    rd.cleared = !!endMeta.cleared;
    rd.carryoverOut = endMeta.carryoverOut || 0;
  }
  if (currentRun) {
    if (typeof endMeta.totalScore === 'number') currentRun.totalScore = endMeta.totalScore;
    if (typeof endMeta.bestShot === 'number') currentRun.bestShot = endMeta.bestShot;
    if (buildSnapshot) currentRun.finalBuild = buildSnapshot;
  }
  persist();
}

export function logRunEnd(outcome, totalScore, bestShot, buildSnapshot) {
  safeLoad();
  if (!currentRun) return;
  currentRun.outcome = outcome;
  currentRun.totalScore = totalScore;
  currentRun.bestShot = bestShot;
  if (buildSnapshot) currentRun.finalBuild = buildSnapshot;
  if (outcome !== 'R15_CLEAR') {
    if (!completedRuns.includes(currentRun)) {
      completedRuns.unshift(currentRun);
    }
    if (completedRuns.length > MAX_COMPLETED_RUNS) {
      completedRuns.length = MAX_COMPLETED_RUNS;
    }
    currentRun = null;
  }
  persist();
}

export function getLatestRoundRecap() {
  safeLoad();
  let rd = null;
  if (currentRun && Array.isArray(currentRun.rounds) && currentRun.rounds.length > 0) {
    rd = currentRun.rounds[currentRun.rounds.length - 1];
  } else if (completedRuns.length > 0 && Array.isArray(completedRuns[0].rounds) && completedRuns[0].rounds.length > 0) {
    rd = completedRuns[0].rounds[completedRuns[0].rounds.length - 1];
  }
  if (!rd) return null;
  return {
    roundNum: rd.roundNum,
    biome: rd.biome,
    targetScore: rd.targetScore,
    endScore: rd.endScore,
    cleared: !!rd.cleared,
    isHighStakes: !!rd.isHighStakes,
    startCarryover: rd.startCarryover || 0,
    shots: Array.isArray(rd.shots) ? rd.shots.map(s => ({ ...s, tags: Array.isArray(s.tags) ? [...s.tags] : [] })) : []
  };
}

export function getExportJSON() {
  return JSON.stringify({
    exportedAt: new Date().toISOString(),
    version: LOG_VERSION,
    runs: getAllRuns()
  }, null, 2);
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

export function downloadLogs() {
  const json = getExportJSON();
  try {
    if (typeof document !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined' && URL.createObjectURL) {
      const d = new Date();
      const stamp = `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}`;
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `streetball-logs-${stamp}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => { try { URL.revokeObjectURL(url); } catch (_) {} }, 1000);
    }
  } catch (_) {}
  return json;
}

export function _resetLoggerForTests() {
  currentRun = null;
  completedRuns = [];
  hydrated = true;
}
