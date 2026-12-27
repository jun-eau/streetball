/* =========================================================================
 * TIER 1 DOMAIN MODULE — DOM HUD, Draft, Route Fork & Summary Overlays
 * Imports ONLY: constants.js, state.js, audio.js (ZERO horizontal imports)
 * Communicates user actions back to main.js strictly via handlers.
 * ========================================================================= */
import {
  ALL_PERKS,
  BASE_BALLS,
  BALL_R,
  BIOMES,
  GAUNTLET_ROUNDS,
  OT_BOSS_COUNTERS,
  PLAYSTYLES,
  RISK_REWARDS,
  RISK_DOWNSIDES,
  TEMP_BOOSTS,
  TOY_META,
  getCourtPosition
} from './constants.js';
import { state, isOnFire, isSuperBall, getPlaystyleLevel, hasRiskDownside, getMaxPlaystyleSlots, getTargetModifierMult } from './state.js';
import { sound } from './audio.js';
import { downloadLogs, getLatestRoundRecap } from './logger.js';

let initialized = false;
let uiHandlers = {};
let statusTimeout = null;
let courtToastTimeout = null;
let summaryTimeout = null;
let restartConfirmTimer = null;
let shareResetTimer = null;
let lastSummaryVictory = false;
let logToastEl = null;
let logToastTimer = null;
let keyBuffer = '';
let tapTracker = { target: null, count: 0, lastAt: 0 };

// Cached DOM references (populated in initUI)
let roundPillEl = null;
let courtPipsEl = null;
let stakesPillEl = null;
let overtimeTagEl = null;
let progressFillEl = null;
let progressScoreEl = null;
let totalScoreLblEl = null;
let playstylesRowEl = null;
let perksRowEl = null;
let statusPillEl = null;
let courtToastEl = null;

let muteBtn = null;
let iconSoundOn = null;
let iconSoundOff = null;
let restartBtn = null;

let draftOverlay = null;
let draftKickerEl = null;
let draftTitleEl = null;
let draftContentEl = null;

let gameoverOverlay = null;
let summaryKickerEl = null;
let summaryScoreEl = null;
let summarySubEl = null;
let statRoundEl = null;
let statBestShotEl = null;
let statBestShotBadgeEl = null;
let statBestShotSubEl = null;
let statAccuracyEl = null;
let statBestStreakEl = null;
let summaryRackEl = null;
let summaryPerksEl = null;
let overtimeBtn = null;
let shareRunBtn = null;
let runBackBtn = null;

let buildOverlay = null;
let buildSubtitleEl = null;
let buildContentEl = null;
let buildCloseBtn = null;

let recapOverlay = null;
let recapTitleEl = null;
let recapSubtitleEl = null;
let recapContentEl = null;
let recapCloseBtn = null;

function fmtNum(n) {
  return Number(n || 0).toLocaleString('en-US');
}

function getBallDisplayName(ballId) {
  const bDef = BASE_BALLS[ballId];
  if (!bDef) return ballId;
  return (isSuperBall(ballId) && bDef.superName) ? bDef.superName : bDef.name;
}

function getBallTraitNote(ballId) {
  const bDef = BASE_BALLS[ballId];
  if (!bDef) return '';
  return (isSuperBall(ballId) && bDef.superDesc) ? bDef.superDesc : bDef.desc;
}

function getBallDotStyle(ballId) {
  const bDef = BASE_BALLS[ballId];
  if (!bDef) return '';
  const boxShadow = isSuperBall(ballId) ? '0 0 0 2px #FDE047' : 'inset 0 -2px 3px rgba(0,0,0,0.35)';
  return `background:${bDef.color};box-shadow:${boxShadow};`;
}

function isSmallBall(ballId) {
  const bDef = BASE_BALLS[ballId];
  return !!(bDef && (bDef.radius || BALL_R) < BALL_R);
}

function clearRestartConfirm() {
  if (restartConfirmTimer) {
    clearTimeout(restartConfirmTimer);
    restartConfirmTimer = null;
  }
  if (restartBtn) restartBtn.classList.remove('confirm-restart');
}

function formatRoundLabel(run) {
  return run.overtime ? `OT R${run.roundNum}` : `R${run.roundNum}/${GAUNTLET_ROUNDS}`;
}

function buildShareText() {
  const run = state.run;
  const roundLabel = formatRoundLabel(run);
  const lines = [
    '🏀 Sunset Streetball: Gauntlet',
    `${lastSummaryVictory ? '🏆 VICTORY' : '🔥 RUN'} • ${fmtNum(run.totalScore)} pts • ${roundLabel} • Best Shot: ${fmtNum(run.bestShot)}`
  ];
  if (run.playstyles.length > 0) {
    const psList = run.playstyles.map((ps) => {
      const def = PLAYSTYLES.find(p => p.id === ps.id);
      return def ? `${def.icon} ${def.name} L${ps.level}` : `${ps.id} L${ps.level}`;
    }).join(' · ');
    lines.push(psList);
  }
  lines.push('https://jun-eau.github.io/streetball/');
  return lines.join('\n');
}

async function copyTextFallback(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (_) {}
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch (_) {
    return false;
  }
}

function flashShareLabel(label) {
  if (!shareRunBtn) return;
  if (shareResetTimer) {
    clearTimeout(shareResetTimer);
    shareResetTimer = null;
  }
  shareRunBtn.textContent = label;
  shareResetTimer = setTimeout(() => {
    shareResetTimer = null;
    if (shareRunBtn) shareRunBtn.textContent = 'SHARE RUN';
  }, 1800);
}

function syncMuteIcons() {
  if (!iconSoundOn || !iconSoundOff) return;
  iconSoundOn.style.display = sound.muted ? 'none' : 'block';
  iconSoundOff.style.display = sound.muted ? 'block' : 'none';
}

function triggerLogExport() {
  const json = downloadLogs();
  if (!logToastEl && typeof document !== 'undefined') {
    logToastEl = document.createElement('div');
    logToastEl.className = 'log-export-toast';
    logToastEl.setAttribute('role', 'status');
    logToastEl.innerHTML = `<span class="log-export-msg">📋 RUN LOGS SAVED</span><button type="button" class="log-export-copy-btn">COPY JSON</button>`;
    document.body.appendChild(logToastEl);
  }
  if (!logToastEl) return;
  const copyBtn = logToastEl.querySelector('.log-export-copy-btn');
  if (copyBtn) {
    copyBtn.textContent = 'COPY JSON';
    copyBtn.onclick = async (e) => {
      e.stopPropagation();
      await copyTextFallback(json);
      copyBtn.textContent = 'COPIED!';
    };
  }
  logToastEl.classList.add('visible');
  if (logToastTimer) clearTimeout(logToastTimer);
  logToastTimer = setTimeout(() => {
    logToastTimer = null;
    if (logToastEl) logToastEl.classList.remove('visible');
  }, 4500);
}

function handleSecretTap(key) {
  const now = Date.now();
  if (tapTracker.target === key && now - tapTracker.lastAt < 600) {
    tapTracker.count++;
  } else {
    tapTracker.target = key;
    tapTracker.count = 1;
  }
  tapTracker.lastAt = now;
  if (tapTracker.count >= 5) {
    tapTracker.count = 0;
    triggerLogExport();
  }
}

export function initUI(handlers = {}) {
  uiHandlers = handlers || {};

  roundPillEl = document.getElementById('round-pill');
  courtPipsEl = document.getElementById('court-pips');
  stakesPillEl = document.getElementById('stakes-pill');
  overtimeTagEl = document.getElementById('overtime-tag');
  progressFillEl = document.getElementById('progress-fill');
  progressScoreEl = document.getElementById('progress-score');
  totalScoreLblEl = document.getElementById('total-score-lbl');
  playstylesRowEl = document.getElementById('playstyles-row');
  perksRowEl = document.getElementById('perks-row');
  statusPillEl = document.getElementById('status-pill');
  courtToastEl = document.getElementById('court-toast');

  muteBtn = document.getElementById('mute-btn');
  iconSoundOn = document.getElementById('icon-sound-on');
  iconSoundOff = document.getElementById('icon-sound-off');
  restartBtn = document.getElementById('restart-btn');

  draftOverlay = document.getElementById('draft-overlay');
  draftKickerEl = document.getElementById('draft-kicker');
  draftTitleEl = document.getElementById('draft-title');
  draftContentEl = document.getElementById('draft-content');

  gameoverOverlay = document.getElementById('gameover-overlay');
  summaryKickerEl = document.getElementById('summary-kicker');
  summaryScoreEl = document.getElementById('summary-score');
  summarySubEl = document.getElementById('summary-sub');
  statRoundEl = document.getElementById('stat-round');
  statBestShotEl = document.getElementById('stat-best-shot');
  statBestShotBadgeEl = document.getElementById('stat-best-shot-badge');
  statBestShotSubEl = document.getElementById('stat-best-shot-sub');
  statAccuracyEl = document.getElementById('stat-accuracy');
  statBestStreakEl = document.getElementById('stat-best-streak');
  summaryRackEl = document.getElementById('summary-rack');
  summaryPerksEl = document.getElementById('summary-perks');
  overtimeBtn = document.getElementById('overtime-btn');
  shareRunBtn = document.getElementById('share-run-btn');
  runBackBtn = document.getElementById('run-back-btn');

  buildOverlay = document.getElementById('build-overlay');
  buildSubtitleEl = document.getElementById('build-subtitle');
  buildContentEl = document.getElementById('build-content');
  buildCloseBtn = document.getElementById('build-close-btn');

  recapOverlay = document.getElementById('recap-overlay');
  recapTitleEl = document.getElementById('recap-title');
  recapSubtitleEl = document.getElementById('recap-subtitle');
  recapContentEl = document.getElementById('recap-content');
  recapCloseBtn = document.getElementById('recap-close-btn');

  if (!initialized) {
    initialized = true;

    const handleOpenBuild = (e) => {
      e.stopPropagation();
      sound.unlock();
      openBuildSheet();
    };
    if (playstylesRowEl) playstylesRowEl.addEventListener('click', handleOpenBuild);
    if (perksRowEl) perksRowEl.addEventListener('click', handleOpenBuild);

    if (roundPillEl) {
      roundPillEl.addEventListener('click', (e) => {
        e.stopPropagation();
        handleSecretTap('round-pill');
      });
    }
    const buildTitleEl = buildOverlay ? buildOverlay.querySelector('.build-title') : null;
    if (buildTitleEl) {
      buildTitleEl.addEventListener('click', (e) => {
        e.stopPropagation();
        handleSecretTap('build-title');
      });
    }
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (recapOverlay && recapOverlay.classList.contains('visible')) {
          closeRecapSheet();
          return;
        }
      }
      const ae = document.activeElement;
      if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.isContentEditable)) return;
      if (e.key && e.key.length === 1) {
        keyBuffer = (keyBuffer + e.key.toLowerCase()).slice(-4);
        if (keyBuffer === 'logs') {
          keyBuffer = '';
          triggerLogExport();
        }
      }
    });

    if (recapCloseBtn) {
      recapCloseBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        closeRecapSheet();
      });
    }
    if (recapOverlay) {
      recapOverlay.addEventListener('click', (e) => {
        if (e.target === recapOverlay) {
          e.stopPropagation();
          closeRecapSheet();
        }
      });
    }

    if (buildCloseBtn) {
      buildCloseBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        closeBuildSheet();
      });
    }
    if (buildOverlay) {
      buildOverlay.addEventListener('click', (e) => {
        if (e.target === buildOverlay) {
          e.stopPropagation();
          closeBuildSheet();
        }
      });
    }

    muteBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      sound.unlock();
      if (uiHandlers.onToggleMute) uiHandlers.onToggleMute();
      syncMuteIcons();
    });

    restartBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      sound.unlock();
      const needsConfirm = (state.run.phase === 'PLAYING' || state.run.phase === 'DRAFT') && (state.run.roundNum > 1 || state.run.roundScore > 0);
      if (needsConfirm && !restartConfirmTimer) {
        restartBtn.classList.add('confirm-restart');
        showStatusPill('TAP RESTART AGAIN TO RESET', 2200);
        restartConfirmTimer = setTimeout(() => {
          clearRestartConfirm();
        }, 2200);
        return;
      }
      clearRestartConfirm();
      if (uiHandlers.onRestart) uiHandlers.onRestart();
    });

    if (shareRunBtn) {
      shareRunBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const text = buildShareText();
        const isCoarse = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
        if (navigator.share && isCoarse) {
          try {
            await navigator.share({ title: 'Sunset Streetball: Gauntlet', text });
            flashShareLabel('SHARED!');
            return;
          } catch (err) {
            if (err && err.name === 'AbortError') return;
          }
        }
        await copyTextFallback(text);
        flashShareLabel('COPIED TO CLIPBOARD!');
      });
    }

    runBackBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      sound.unlock();
      clearRestartConfirm();
      if (uiHandlers.onRestart) uiHandlers.onRestart();
    });

    overtimeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      sound.unlock();
      hideOverlays();
      if (uiHandlers.onOvertime) uiHandlers.onOvertime();
    });
  }

  syncMuteIcons();
}

export function showStatusPill(text, duration = 0) {
  if (!statusPillEl) return;
  statusPillEl.textContent = text;
  statusPillEl.classList.add('visible');
  if (statusTimeout) {
    clearTimeout(statusTimeout);
    statusTimeout = null;
  }
  if (duration > 0) {
    statusTimeout = setTimeout(() => {
      statusTimeout = null;
      if (isOnFire()) statusPillEl.textContent = 'ON FIRE • x2';
      else statusPillEl.classList.remove('visible');
    }, duration);
  }
}

export function showCourtToast(biome) {
  if (!courtToastEl || !biome) return;
  if (courtToastTimeout) {
    clearTimeout(courtToastTimeout);
    courtToastTimeout = null;
  }
  courtToastEl.innerHTML = `<span class="toast-biome">${biome.name.toUpperCase()}</span>`;
  courtToastEl.style.setProperty('--toast-accent', biome.accent || '#F97316');
  courtToastEl.classList.remove('visible');
  void courtToastEl.offsetWidth;
  courtToastEl.classList.add('visible');
  courtToastTimeout = setTimeout(() => {
    courtToastTimeout = null;
    if (courtToastEl) courtToastEl.classList.remove('visible');
  }, 1800);
}

function renderBuildSheet() {
  if (!buildSubtitleEl || !buildContentEl) return;
  const run = state.run;
  const b = BIOMES[run.biomeIdx];
  const roundLabel = formatRoundLabel(run);
  buildSubtitleEl.textContent = `${b.name} · ${roundLabel}`;

  const sections = [];

  // PLAYSTYLES (X / maxSlots)
  const maxSlots = getMaxPlaystyleSlots();
  let psHtml = `<div class="build-section"><div class="build-section-hdr">PLAYSTYLES (${run.playstyles.length} / ${maxSlots})</div>`;
  for (let i = 0; i < maxSlots; i++) {
    const slot = run.playstyles[i];
    if (slot) {
      const def = PLAYSTYLES.find(p => p.id === slot.id);
      if (def) {
        const effLvl = getPlaystyleLevel(slot.id);
        const capped = effLvl < slot.level;
        const nextHtml = capped
          ? `<div class="build-item-next">Capped by Level Cap (true LV.${slot.level})</div>`
          : (slot.level < 3
            ? `<div class="build-item-next">Next (LV.${slot.level + 1}): ${def.levels[slot.level]}</div>`
            : '');
        psHtml += `
          <div class="build-item ps-equipped">
            <span class="build-item-icon">${def.icon}</span>
            <div class="build-item-body">
              <div class="build-item-head">
                <span class="build-item-name">${def.name}</span>
                <span class="build-badge">LV.${effLvl}</span>
              </div>
              <div class="build-item-desc">${def.levels[effLvl - 1]}</div>
              ${nextHtml}
            </div>
          </div>`;
      }
    } else {
      psHtml += `<div class="build-empty" style="margin-bottom:6px;">Empty Slot — Draft a Playstyle</div>`;
    }
  }
  psHtml += '</div>';
  sections.push(psHtml);

  // PERKS & BOOSTS
  let pbItems = '';
  run.activeBoosts.forEach((ab) => {
    if (ab.roundsLeft <= 0) return;
    const def = TEMP_BOOSTS.find(t => t.id === ab.id);
    if (!def) return;
    const rTxt = ab.roundsLeft === 1 ? '1 round left' : `${ab.roundsLeft} rounds left`;
    pbItems += `
      <div class="build-item boost-item">
        <span class="build-item-icon">${def.icon}</span>
        <div class="build-item-body">
          <div class="build-item-head">
            <span class="build-item-name">${def.name}</span>
            <span class="build-badge boost">${rTxt}</span>
          </div>
          <div class="build-item-desc">${def.desc}</div>
        </div>
      </div>`;
  });
  Object.keys(run.perks).forEach((id) => {
    const def = ALL_PERKS.find(x => x.id === id);
    if (!def) return;
    const cnt = run.perks[id];
    const stackBadge = cnt > 1 ? `<span class="build-badge">x${cnt}</span>` : '';
    pbItems += `
      <div class="build-item${def.gold ? ' gold-item' : ''}">
        <span class="build-item-icon">${def.icon}</span>
        <div class="build-item-body">
          <div class="build-item-head">
            <span class="build-item-name">${def.name}</span>
            ${stackBadge}
          </div>
          <div class="build-item-desc">${def.desc}</div>
        </div>
      </div>`;
  });
  Object.keys(run.riskRewards).forEach((id) => {
    const def = RISK_REWARDS.find(x => x.id === id);
    if (!def) return;
    pbItems += `
      <div class="build-item gold-item">
        <span class="build-item-icon">${def.icon}</span>
        <div class="build-item-body">
          <div class="build-item-head">
            <span class="build-item-name">${def.name}</span>
            <span class="build-badge">PACT</span>
          </div>
          <div class="build-rr-line plus">${def.plus}</div>
        </div>
      </div>`;
  });
  Object.keys(run.riskDownsides).forEach((id) => {
    const def = RISK_DOWNSIDES.find(x => x.id === id);
    if (!def) return;
    const isCleansed = !!run.cleansedRisks[id];
    pbItems += `
      <div class="build-item ${isCleansed ? 'gold-item' : 'crimson-item'}">
        <span class="build-item-icon">${isCleansed ? '✨' : '⚠️'}</span>
        <div class="build-item-body">
          <div class="build-item-head">
            <span class="build-item-name">${def.name}</span>
            ${isCleansed ? '<span class="build-badge">CLEANSED</span>' : '<span class="build-badge">RISK</span>'}
          </div>
          <div class="build-rr-line ${isCleansed ? 'plus' : 'minus'}">${isCleansed ? 'Downside permanently erased' : def.minus}</div>
        </div>
      </div>`;
  });
  sections.push(
    `<div class="build-section"><div class="build-section-hdr">PERKS &amp; BOOSTS</div>${pbItems || '<div class="build-empty">None yet</div>'}</div>`
  );

  // BALL RACK (N BALLS)
  const useLiveQueue = run.phase === 'PLAYING' && run.roundQueue.length > 0;
  const rackList = useLiveQueue ? run.roundQueue : run.persistentRack;
  let rackHtml = `<div class="build-section"><div class="build-section-hdr">BALL RACK (${rackList.length} ${rackList.length === 1 ? 'BALL' : 'BALLS'})</div>`;
  rackList.forEach((ballId, idx) => {
    const isNext = useLiveQueue && idx === 0;
    const isSuper = isSuperBall(ballId);
    const badge = useLiveQueue
      ? `<span class="build-badge ${isNext ? 'next' : 'queue'}">${isNext ? 'NEXT' : `#${idx + 1}`}</span>`
      : (isSuper ? '<span class="build-badge">SUPER</span>' : '');
    const dotCls = isSmallBall(ballId) ? 'build-ball-dot small' : 'build-ball-dot';
    rackHtml += `
      <div class="build-item${isNext ? ' next-ball' : ''}">
        <span class="${dotCls}" style="${getBallDotStyle(ballId)}"></span>
        <div class="build-item-body">
          <div class="build-item-head">
            <span class="build-item-name">${getBallDisplayName(ballId)}</span>
            ${badge}
          </div>
          <div class="build-item-desc">${getBallTraitNote(ballId)}</div>
        </div>
      </div>`;
  });
  rackHtml += '</div>';
  sections.push(rackHtml);

  buildContentEl.innerHTML = sections.join('');
}

export function openBuildSheet() {
  if (!buildOverlay) return;
  renderBuildSheet();
  state.run.buildOpen = true;
  buildOverlay.classList.add('visible');
  if (uiHandlers.onBuildToggle) uiHandlers.onBuildToggle(true);
}

export function closeBuildSheet() {
  if (!buildOverlay) return;
  const wasOpen = state.run.buildOpen || buildOverlay.classList.contains('visible');
  state.run.buildOpen = false;
  buildOverlay.classList.remove('visible');
  if (wasOpen && uiHandlers.onBuildToggle) uiHandlers.onBuildToggle(false);
}

function classifyRecapTag(text) {
  if (!text) return '';
  if (text.includes('BALL!') || text.includes('SNIPER +1')) return 'refund';
  if (text.includes('0 PTS') || text === 'MISS' || text === 'REFUND CAP') return 'miss';
  if (/x\d/i.test(text)) return 'mult';
  if (text.includes('+')) return 'base';
  return '';
}

function renderRecapSheet() {
  if (!recapTitleEl || !recapSubtitleEl || !recapContentEl) return;
  const recap = getLatestRoundRecap();
  if (!recap) {
    recapTitleEl.textContent = 'ROUND RECAP';
    recapSubtitleEl.textContent = '';
    recapContentEl.innerHTML = '<div class="build-empty">No shots logged yet.</div>';
    return;
  }

  recapTitleEl.textContent = `ROUND ${recap.roundNum} RECAP`;
  recapSubtitleEl.textContent = `${recap.biome || 'Court'}`;

  const metaLabel = recap.cleared ? 'CLEARED' : 'MISSED';
  let html = `
    <div class="recap-summary-bar">
      <div class="recap-summary-score">${fmtNum(recap.endScore)} / ${fmtNum(recap.targetScore)}</div>
      <div class="recap-summary-meta${recap.cleared ? '' : ' missed'}">${metaLabel}</div>
    </div>
    <div class="recap-shots-list">`;

  if (recap.startCarryover > 0) {
    html += `
      <div class="recap-carry-row">
        <span class="recap-carry-label">🏦 Starting Score <span class="recap-carry-sub">(from R${Math.max(1, recap.roundNum - 1)})</span></span>
        <span class="recap-carry-pts">+${fmtNum(recap.startCarryover)}</span>
      </div>`;
  }

  recap.shots.forEach((s, idx) => {
    const bDef = BASE_BALLS[s.ball];
    const name = bDef ? (s.isSuper && bDef.superName ? bDef.superName : bDef.name) : s.ball;
    const dotStyle = bDef
      ? `background:${bDef.color};box-shadow:${s.isSuper ? '0 0 0 2px #FDE047' : 'inset 0 -2px 3px rgba(0,0,0,0.35)'};`
      : 'background:#64748B;';
    const isZero = s.result === 'MISS' || s.result === 'RIM_IN_ZERO' || s.finalPts <= 0;
    const outcomeTxt = s.result === 'SWISH' ? 'SWISH'
      : (s.result === 'RIM_IN' ? 'RIM-IN'
      : (s.result === 'RIM_IN_ZERO' ? '0 PTS' : 'MISS'));
    const outcomeCls = s.result === 'SWISH' ? ''
      : (s.result === 'RIM_IN' ? ' rim-in' : ' zero');
    const formulaHtml = isZero
      ? '<span class="recap-formula zero">0 pts</span>'
      : `<span class="recap-formula">${fmtNum(s.basePts)} × ${s.totalMult}x = ${fmtNum(s.finalPts)}</span>`;

    const tags = Array.isArray(s.tags) && s.tags.length > 0
      ? s.tags.map(t => `<span class="recap-tag ${classifyRecapTag(t)}">${t}</span>`).join('')
      : `<span class="recap-tag miss">${outcomeTxt}</span>`;

    html += `
      <div class="recap-shot-row${isZero ? ' miss' : ''}">
        <div class="recap-shot-top">
          <div class="recap-shot-left">
            <span class="recap-shot-num">#${idx + 1}</span>
            <span class="recap-shot-dot" style="${dotStyle}"></span>
            <span class="recap-shot-name">${name}</span>
            <span class="recap-outcome${outcomeCls}">${outcomeTxt}</span>
          </div>
          ${formulaHtml}
        </div>
        <div class="recap-tags-wrap">${tags}</div>
      </div>`;
  });

  html += '</div>';
  recapContentEl.innerHTML = html;
}

export function openRecapSheet() {
  if (!recapOverlay) return;
  renderRecapSheet();
  recapOverlay.classList.add('visible');
}

export function closeRecapSheet() {
  if (!recapOverlay) return;
  recapOverlay.classList.remove('visible');
}

function createRecapTriggerBtn() {
  const recap = getLatestRoundRecap();
  if (!recap || !Array.isArray(recap.shots) || recap.shots.length === 0) return null;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'recap-trigger-btn';
  btn.textContent = '📊 ROUND RECAP';
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    sound.unlock();
    openRecapSheet();
  });
  return btn;
}

export function updateHUD() {
  if (!roundPillEl) return;
  const run = state.run;

  roundPillEl.textContent = formatRoundLabel(run);

  if (courtPipsEl) {
    const pos = getCourtPosition(run.roundNum);
    let pipsHtml = '';
    for (let p = 1; p <= 3; p++) {
      if (p < pos) pipsHtml += '<span class="court-pip done">●</span>';
      else if (p === pos) pipsHtml += p === 3 ? '<span class="court-pip active finale">★</span>' : '<span class="court-pip active">●</span>';
      else pipsHtml += '<span class="court-pip upcoming">○</span>';
    }
    courtPipsEl.innerHTML = pipsHtml;
  }

  if (stakesPillEl) {
    const effMult = getTargetModifierMult(true);
    if (effMult > 1.005) {
      stakesPillEl.textContent = `+${Math.round((effMult - 1) * 100)}%`;
      stakesPillEl.classList.remove('discount');
      stakesPillEl.style.display = 'inline-flex';
    } else if (effMult < 0.995) {
      stakesPillEl.textContent = `-${Math.round((1 - effMult) * 100)}%`;
      stakesPillEl.classList.add('discount');
      stakesPillEl.style.display = 'inline-flex';
    } else {
      stakesPillEl.style.display = 'none';
    }
  }

  if (run.bossCounter) {
    const def = OT_BOSS_COUNTERS.find(c => c.id === run.bossCounter);
    if (def) {
      overtimeTagEl.textContent = `${def.icon} BOSS RULE: ${def.name} · ${def.desc}`;
      overtimeTagEl.classList.add('visible', 'boss-rule');
    } else {
      overtimeTagEl.classList.remove('visible', 'boss-rule');
    }
  } else if (run.overtime && run.otTwists.length > 0) {
    overtimeTagEl.textContent = run.otTwists.join(' + ');
    overtimeTagEl.classList.add('visible');
    overtimeTagEl.classList.remove('boss-rule');
  } else {
    overtimeTagEl.classList.remove('visible', 'boss-rule');
  }

  const pct = Math.min(100, Math.round((run.roundScore / run.targetScore) * 100));
  progressFillEl.style.width = `${pct}%`;
  progressFillEl.classList.toggle('cleared', run.roundScore >= run.targetScore);
  progressScoreEl.textContent = `${fmtNum(run.roundScore)} / ${fmtNum(run.targetScore)}`;
  totalScoreLblEl.textContent = `TOTAL ${fmtNum(run.totalScore)}`;

  // Compact Playstyle Sockets (3 default, 4 with Tunnel Vision) + subtle build-inspector info cue
  if (playstylesRowEl) {
    const maxSlots = getMaxPlaystyleSlots();
    playstylesRowEl.classList.toggle('four-slots', maxSlots >= 4);
    playstylesRowEl.innerHTML = '';
    for (let i = 0; i < maxSlots; i++) {
      const slot = run.playstyles[i];
      const el = document.createElement('span');
      if (slot) {
        const def = PLAYSTYLES.find(p => p.id === slot.id);
        el.className = 'ps-slot equipped';
        el.innerHTML = `<span class="ps-slot-label"><span class="ps-slot-icon">${def ? def.icon : '⭐'}</span><span class="ps-slot-name">${def ? def.name : slot.id}</span></span><span class="ps-level">L${getPlaystyleLevel(slot.id)}</span>`;
      } else {
        el.className = 'ps-slot empty';
        el.textContent = '+';
      }
      playstylesRowEl.appendChild(el);
    }
    const cue = document.createElement('span');
    cue.className = 'build-info-cue';
    cue.setAttribute('aria-hidden', 'true');
    cue.textContent = 'ⓘ';
    playstylesRowEl.appendChild(cue);
  }

  perksRowEl.innerHTML = '';
  // Active Temporary Boosts with crisp 3 -> 2 -> 1 countdown badge
  run.activeBoosts.forEach((ab) => {
    if (ab.roundsLeft <= 0) return;
    const def = TEMP_BOOSTS.find(t => t.id === ab.id);
    if (!def) return;
    const chip = document.createElement('span');
    chip.className = 'perk-chip boost';
    chip.innerHTML = `${def.icon}<span class="boost-count">${ab.roundsLeft}</span>`;
    perksRowEl.appendChild(chip);
  });

  if (run.carryoverPts > 0) {
    const c = document.createElement('span');
    c.className = 'perk-chip carryover';
    c.textContent = `🏦 +${fmtNum(run.carryoverPts)}`;
    perksRowEl.appendChild(c);
  }

  Object.keys(run.perks).forEach((id) => {
    const def = ALL_PERKS.find(x => x.id === id);
    if (!def) return;
    const cnt = run.perks[id];
    const chip = document.createElement('span');
    chip.className = `perk-chip${def.gold ? ' gold' : ''}`;
    chip.textContent = cnt > 1 ? `${def.icon} x${cnt}` : def.icon;
    perksRowEl.appendChild(chip);
  });
  Object.keys(run.riskRewards).forEach((id) => {
    const def = RISK_REWARDS.find(x => x.id === id);
    if (!def) return;
    const chip = document.createElement('span');
    chip.className = 'perk-chip gold';
    chip.textContent = def.icon;
    perksRowEl.appendChild(chip);
  });
  Object.keys(run.riskDownsides).forEach((id) => {
    if (!hasRiskDownside(id)) return;
    const def = RISK_DOWNSIDES.find(x => x.id === id);
    if (!def) return;
    const chip = document.createElement('span');
    chip.className = 'perk-chip crimson';
    chip.textContent = `⚠️ ${def.name}`;
    perksRowEl.appendChild(chip);
  });

  if (isOnFire() && !statusTimeout) {
    statusPillEl.textContent = 'ON FIRE • x2';
    statusPillEl.classList.add('visible');
  } else if (!isOnFire() && !statusTimeout) {
    statusPillEl.classList.remove('visible');
  }

  syncMuteIcons();
}

function showSwapPlaystylePanel(kicker, newOffer, onSwap, onCancel) {
  if (!draftOverlay) return;
  draftKickerEl.textContent = `NEW: ${newOffer.icon} ${newOffer.name} · LV.${newOffer.startLevel || 1}`;
  draftTitleEl.textContent = 'REPLACE WHICH PLAYSTYLE?';

  const wrap = document.createElement('div');
  wrap.className = 'draft-cards';

  state.run.playstyles.forEach((slot, idx) => {
    const def = PLAYSTYLES.find(p => p.id === slot.id);
    if (!def) return;
    const btn = document.createElement('button');
    btn.className = 'draft-card playstyle-card';
    btn.innerHTML = `
      <div class="draft-icon">${def.icon}</div>
      <div class="draft-info">
        <div class="draft-tag">SLOT ${idx + 1} · LV.${slot.level}</div>
        <div class="draft-name">${def.name}</div>
        <div class="draft-desc">${def.levels[slot.level - 1]}</div>
      </div>
    `;
    btn.addEventListener('click', () => {
      sound.unlock();
      sound.playChime(4);
      onSwap(idx);
    });
    wrap.appendChild(btn);
  });

  const cancelBtn = document.createElement('button');
  cancelBtn.className = 'swap-cancel-btn';
  cancelBtn.textContent = 'Cancel';
  cancelBtn.addEventListener('click', () => {
    sound.unlock();
    onCancel();
  });
  wrap.appendChild(cancelBtn);

  draftContentEl.innerHTML = '';
  draftContentEl.appendChild(wrap);
  draftOverlay.classList.add('visible');
}

function showSwapBallPanel(kicker, newOffer, onSwap, onCancel) {
  if (!draftOverlay) return;
  draftKickerEl.textContent = `NEW: ${newOffer.icon} ${newOffer.name}`;
  draftTitleEl.textContent = 'REPLACE WHICH BALL?';

  const counts = {};
  state.run.persistentRack.forEach((id) => {
    counts[id] = (counts[id] || 0) + 1;
  });
  const uniqueIds = Object.keys(counts);
  const filteredIds = uniqueIds.filter(id => id !== newOffer.ballId);
  const displayIds = filteredIds.length > 0 ? filteredIds : uniqueIds;

  const wrap = document.createElement('div');
  wrap.className = 'draft-cards';

  displayIds.forEach((ballId) => {
    const bDef = BASE_BALLS[ballId];
    if (!bDef) return;
    const isSuper = isSuperBall(ballId);
    const btn = document.createElement('button');
    btn.className = `draft-card${isSuper ? ' gold-card' : ' ball-card'}`;
    const badgeHtml = isSuper ? '<span class="draft-icon-badge">⚡</span>' : '';
    const countLabel = `×${counts[ballId]}`;
    btn.innerHTML = `
      <div class="draft-icon">${bDef.icon}${badgeHtml}</div>
      <div class="draft-info">
        <div class="draft-tag">${isSuper ? 'SUPER · ' : ''}${counts[ballId]} IN RACK</div>
        <div class="draft-name">${bDef.icon} ${getBallDisplayName(ballId)} (${countLabel})</div>
        <div class="draft-desc">${getBallTraitNote(ballId)}</div>
      </div>
    `;
    btn.addEventListener('click', () => {
      sound.unlock();
      sound.playChime(4);
      onSwap(ballId);
    });
    wrap.appendChild(btn);
  });

  const cancelBtn = document.createElement('button');
  cancelBtn.className = 'swap-cancel-btn';
  cancelBtn.textContent = 'Cancel';
  cancelBtn.addEventListener('click', () => {
    sound.unlock();
    onCancel();
  });
  wrap.appendChild(cancelBtn);

  draftContentEl.innerHTML = '';
  draftContentEl.appendChild(wrap);
  draftOverlay.classList.add('visible');
}

export function showDraftOverlay(kicker, title, offers, nextRound) {
  if (!draftOverlay) return;
  draftKickerEl.textContent = kicker;
  const displayTitle = (offers.length === 2 && title === 'PICK 1 UPGRADE') ? 'PICK 1 OF 2' : title;
  draftTitleEl.textContent = displayTitle;

  const wrap = document.createElement('div');
  wrap.className = 'draft-cards';
  offers.forEach((offer) => {
    const btn = document.createElement('button');
    const cls = offer.kind === 'playstyle' ? ' playstyle-card'
      : (offer.kind === 'boost' ? ' boost-card'
      : (offer.crimson ? ' crimson-card'
      : (offer.gold ? ' gold-card'
      : (offer.kind === 'ball' || offer.kind === 'super' ? ' ball-card' : ''))));
    btn.className = `draft-card${cls}`;
    const prevPrefix = offer.prevLabel || `Now (LV.${offer.prevLevel || 1})`;
    const prevHtml = offer.prevDesc
      ? `<div class="draft-prev">${prevPrefix}: ${offer.prevDesc}</div>`
      : '';
    const bodyHtml = offer.crimson
      ? `<div class="rr-lines"><div class="rr-plus">${offer.plus}</div><div class="rr-minus">${offer.minus}</div></div>`
      : `<div class="draft-desc">${offer.desc}</div>${prevHtml}`;
    const badgeHtml = offer.badgeIcon
      ? `<span class="draft-icon-badge">${offer.badgeIcon}</span>`
      : '';
    btn.innerHTML = `
      ${offer.combo ? '<span class="combo-pill">★ COMBO</span>' : ''}
      <div class="draft-icon">${offer.icon}${badgeHtml}</div>
      <div class="draft-info">
        <div class="draft-tag">${offer.tag}</div>
        <div class="draft-name">${offer.name}</div>
        ${bodyHtml}
      </div>
    `;
    btn.addEventListener('click', () => {
      sound.unlock();
      sound.playChime(4);
      if (offer.kind === 'playstyle' && offer.needsSwap) {
        showSwapPlaystylePanel(
          kicker,
          offer,
          (slotIdx) => { if (uiHandlers.onSwapPlaystyle) uiHandlers.onSwapPlaystyle(slotIdx, offer, nextRound); },
          () => showDraftOverlay(kicker, title, offers, nextRound)
        );
        return;
      }
      if (offer.needsBallSwap) {
        showSwapBallPanel(
          kicker,
          offer,
          (oldBallId) => { if (uiHandlers.onSwapBall) uiHandlers.onSwapBall(oldBallId, offer, nextRound); },
          () => showDraftOverlay(kicker, title, offers, nextRound)
        );
        return;
      }
      if (uiHandlers.onPickDraft) uiHandlers.onPickDraft(offer, nextRound);
    });
    wrap.appendChild(btn);
  });

  const rerollBtn = document.createElement('button');
  rerollBtn.type = 'button';
  rerollBtn.className = 'draft-reroll-btn';
  if (hasRiskDownside('no_mulligans')) {
    rerollBtn.textContent = '🎲 NO MULLIGANS';
    rerollBtn.classList.add('locked-risk');
    rerollBtn.disabled = true;
  } else if (!state.run.draftRerolled) {
    rerollBtn.textContent = '🎲 REROLL';
    rerollBtn.addEventListener('click', () => {
      sound.unlock();
      if (uiHandlers.onRerollDraft) uiHandlers.onRerollDraft(kicker, title, offers, nextRound);
    });
  } else {
    rerollBtn.textContent = 'REROLLED';
    rerollBtn.disabled = true;
  }

  const actionsRow = document.createElement('div');
  actionsRow.className = 'draft-actions-row';
  actionsRow.appendChild(rerollBtn);
  const recapBtn = createRecapTriggerBtn();
  if (recapBtn) actionsRow.appendChild(recapBtn);

  draftContentEl.innerHTML = '';
  draftContentEl.appendChild(wrap);
  draftContentEl.appendChild(actionsRow);
  draftOverlay.classList.add('visible');
}

export function showRouteForkOverlay(kicker, title, forks, nextRound) {
  if (!draftOverlay) return;
  draftKickerEl.textContent = kicker;
  draftTitleEl.textContent = title;

  const forkGrid = document.createElement('div');
  forkGrid.className = 'fork-grid';

  forks.forEach((fork) => {
    const b = BIOMES[fork.biomeIdx];
    const reward = fork.reward;
    const lblCls = reward.kind === 'boost' ? ' boost' : (reward.crimson ? ' crimson' : (reward.gold || reward.kind === 'playstyle' ? ' gold' : ''));
    const rewardPrevPrefix = reward.prevLabel || `Now (LV.${reward.prevLevel || 1})`;
    const rewardPrevHtml = reward.prevDesc
      ? `<div class="draft-prev">${rewardPrevPrefix}: ${reward.prevDesc}</div>`
      : '';
    const rewardBody = reward.crimson
      ? `<div class="rr-lines"><div class="rr-plus">${reward.plus}</div><div class="rr-minus">${reward.minus}</div></div>`
      : `<div class="fork-reward-desc">${reward.desc}</div>${rewardPrevHtml}`;
    const rewardBadgeHtml = reward.badgeIcon
      ? `<span class="fork-icon-badge">${reward.badgeIcon}</span>`
      : '';
    const obstaclesHtml = fork.toys.map((tk) => {
      const m = TOY_META[tk];
      return `<span class="fork-obstacle">${m.icon} ${m.label}</span>`;
    }).join('');

    const card = document.createElement('button');
    card.className = 'fork-card';
    card.style.setProperty('--fork-banner', b.banner);
    card.style.setProperty('--fork-accent', b.accent);
    card.style.setProperty('--fork-bg-top', b.sky[1] || b.sky[0]);
    card.style.setProperty('--fork-bg-bot', b.sky[0]);
    card.innerHTML = `
      <div class="fork-top">
        <div class="fork-court-name">${b.name}</div>
        <div class="fork-goal-sub">3 ROUNDS</div>
        <div class="fork-obstacles">${obstaclesHtml}</div>
      </div>
      <div class="fork-bottom">
        <div class="fork-reward-lbl${lblCls}">${reward.tag}${reward.combo ? ' ★' : ''}</div>
        <div class="fork-reward-name"><span class="fork-reward-icon">${reward.icon}${rewardBadgeHtml}</span><span>${reward.name}</span></div>
        ${rewardBody}
      </div>
    `;
    card.addEventListener('click', () => {
      sound.unlock();
      sound.playChime(5);
      if (reward.kind === 'playstyle' && reward.needsSwap) {
        showSwapPlaystylePanel(
          kicker,
          reward,
          (slotIdx) => { if (uiHandlers.onSwapRoute) uiHandlers.onSwapRoute(slotIdx, fork, nextRound); },
          () => showRouteForkOverlay(kicker, title, forks, nextRound)
        );
        return;
      }
      if (reward.needsBallSwap) {
        showSwapBallPanel(
          kicker,
          reward,
          (oldBallId) => { if (uiHandlers.onSwapBallRoute) uiHandlers.onSwapBallRoute(oldBallId, fork, nextRound); },
          () => showRouteForkOverlay(kicker, title, forks, nextRound)
        );
        return;
      }
      if (uiHandlers.onPickRoute) uiHandlers.onPickRoute(fork, nextRound);
    });
    forkGrid.appendChild(card);
  });

  const rerollBtn = document.createElement('button');
  rerollBtn.type = 'button';
  rerollBtn.className = 'draft-reroll-btn';
  if (hasRiskDownside('no_mulligans')) {
    rerollBtn.textContent = '🎲 NO MULLIGANS';
    rerollBtn.classList.add('locked-risk');
    rerollBtn.disabled = true;
  } else if (!state.run.draftRerolled) {
    rerollBtn.textContent = '🎲 REROLL';
    rerollBtn.addEventListener('click', () => {
      sound.unlock();
      if (uiHandlers.onRerollFork) uiHandlers.onRerollFork(kicker, title, forks, nextRound);
    });
  } else {
    rerollBtn.textContent = 'REROLLED';
    rerollBtn.disabled = true;
  }

  const actionsRow = document.createElement('div');
  actionsRow.className = 'draft-actions-row';
  actionsRow.appendChild(rerollBtn);
  const recapBtn = createRecapTriggerBtn();
  if (recapBtn) actionsRow.appendChild(recapBtn);

  draftContentEl.innerHTML = '';
  draftContentEl.appendChild(forkGrid);
  draftContentEl.appendChild(actionsRow);
  draftOverlay.classList.add('visible');
}

export function showSummaryOverlay(victory) {
  if (!gameoverOverlay) return;
  clearRestartConfirm();
  lastSummaryVictory = !!victory;
  if (shareResetTimer) {
    clearTimeout(shareResetTimer);
    shareResetTimer = null;
  }
  if (shareRunBtn) shareRunBtn.textContent = 'SHARE RUN';
  const run = state.run;

  summaryKickerEl.textContent = victory ? 'GAUNTLET CONQUERED!' : (run.overtime ? 'OT ELIMINATED' : 'FINAL BUZZER');
  summaryKickerEl.classList.toggle('victory', victory);
  summaryScoreEl.textContent = fmtNum(run.totalScore);
  if (run.isNewBestRun) {
    summarySubEl.textContent = '★ NEW BEST RUN!';
    summarySubEl.classList.add('new-best');
  } else {
    summarySubEl.textContent = `BEST RUN: ${fmtNum(run.bestScore)}`;
    summarySubEl.classList.remove('new-best');
  }
  statRoundEl.textContent = formatRoundLabel(run);
  if (statBestShotEl) statBestShotEl.textContent = fmtNum(run.bestShot);
  if (statBestShotBadgeEl) statBestShotBadgeEl.style.display = run.isNewBestShot ? 'inline-flex' : 'none';
  if (statBestShotSubEl) {
    statBestShotSubEl.textContent = (!run.isNewBestShot && run.bestShotEver > 0) ? `ALL-TIME: ${fmtNum(run.bestShotEver)}` : '';
  }
  if (statAccuracyEl) {
    statAccuracyEl.textContent = run.runThrows > 0
      ? `🎯 ${Math.round((run.runScoredThrows / run.runThrows) * 100)}% ACC (${run.runScoredThrows}/${run.runThrows})`
      : '🎯 — ACC';
  }
  if (statBestStreakEl) {
    statBestStreakEl.textContent = `🔥 BEST STREAK: ${run.bestStreak || 0}`;
  }

  overtimeBtn.classList.toggle('visible', victory);

  if (summaryRackEl) {
    summaryRackEl.innerHTML = '';
    run.persistentRack.forEach((ballId) => {
      const dot = document.createElement('span');
      dot.className = isSmallBall(ballId) ? 'summary-ball-dot small' : 'summary-ball-dot';
      dot.style.cssText = getBallDotStyle(ballId);
      dot.title = getBallDisplayName(ballId);
      summaryRackEl.appendChild(dot);
    });
  }

  summaryPerksEl.innerHTML = '';
  run.playstyles.forEach((ps) => {
    const def = PLAYSTYLES.find(p => p.id === ps.id);
    if (!def) return;
    const chip = document.createElement('span');
    chip.className = 'perk-chip gold';
    chip.textContent = `${def.icon} ${def.name} LV.${ps.level}`;
    summaryPerksEl.appendChild(chip);
  });
  Object.keys(run.perks).forEach((id) => {
    const def = ALL_PERKS.find(b => b.id === id);
    if (!def) return;
    const chip = document.createElement('span');
    chip.className = `perk-chip${def.gold ? ' gold' : ''}`;
    chip.textContent = `${def.icon} ${def.name}`;
    summaryPerksEl.appendChild(chip);
  });
  Object.keys(run.riskRewards).forEach((id) => {
    const def = RISK_REWARDS.find(b => b.id === id);
    if (!def) return;
    const chip = document.createElement('span');
    chip.className = 'perk-chip gold';
    chip.textContent = `${def.icon} ${def.name}`;
    summaryPerksEl.appendChild(chip);
  });
  Object.keys(run.riskDownsides).forEach((id) => {
    if (!hasRiskDownside(id)) return;
    const def = RISK_DOWNSIDES.find(b => b.id === id);
    if (!def) return;
    const chip = document.createElement('span');
    chip.className = 'perk-chip crimson';
    chip.textContent = `⚠️ ${def.name}`;
    summaryPerksEl.appendChild(chip);
  });

  if (shareRunBtn) {
    const actionsEl = shareRunBtn.parentElement;
    if (actionsEl) {
      const existing = actionsEl.querySelector('.recap-trigger-btn');
      if (existing) existing.remove();
      const recapBtn = createRecapTriggerBtn();
      if (recapBtn) actionsEl.insertBefore(recapBtn, shareRunBtn);
    }
  }

  if (summaryTimeout) clearTimeout(summaryTimeout);
  summaryTimeout = setTimeout(() => {
    summaryTimeout = null;
    gameoverOverlay.classList.add('visible');
  }, 240);
}

export function hideOverlays() {
  clearRestartConfirm();
  closeBuildSheet();
  closeRecapSheet();
  if (summaryTimeout) {
    clearTimeout(summaryTimeout);
    summaryTimeout = null;
  }
  if (draftOverlay) draftOverlay.classList.remove('visible');
  if (gameoverOverlay) gameoverOverlay.classList.remove('visible');
}
