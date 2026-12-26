/* =========================================================================
 * TIER 1 DOMAIN MODULE — DOM HUD, Draft, Route Fork & Summary Overlays
 * Imports ONLY: constants.js, state.js, audio.js (ZERO horizontal imports)
 * Communicates user actions back to main.js strictly via handlers.
 * ========================================================================= */
import {
  ALL_PERKS,
  BASE_BALLS,
  BALL_UPGRADES,
  BIOMES,
  TEMP_BOOSTS,
  TOY_META
} from './constants.js';
import { state } from './state.js';
import { sound } from './audio.js';

let initialized = false;
let uiHandlers = {};
let statusTimeout = null;
let summaryTimeout = null;

// Cached DOM references (populated in initUI)
let roundPillEl = null;
let courtNameEl = null;
let overtimeTagEl = null;
let progressFillEl = null;
let progressScoreEl = null;
let totalScoreLblEl = null;
let perksRowEl = null;
let statusPillEl = null;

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
let statBestEl = null;
let statPerksEl = null;
let summaryPerksEl = null;
let overtimeBtn = null;
let runBackBtn = null;

function syncMuteIcons() {
  if (!iconSoundOn || !iconSoundOff) return;
  iconSoundOn.style.display = sound.muted ? 'none' : 'block';
  iconSoundOff.style.display = sound.muted ? 'block' : 'none';
}

export function initUI(handlers = {}) {
  uiHandlers = handlers || {};

  roundPillEl = document.getElementById('round-pill');
  courtNameEl = document.getElementById('court-name');
  overtimeTagEl = document.getElementById('overtime-tag');
  progressFillEl = document.getElementById('progress-fill');
  progressScoreEl = document.getElementById('progress-score');
  totalScoreLblEl = document.getElementById('total-score-lbl');
  perksRowEl = document.getElementById('perks-row');
  statusPillEl = document.getElementById('status-pill');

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
  statBestEl = document.getElementById('stat-best');
  statPerksEl = document.getElementById('stat-perks');
  summaryPerksEl = document.getElementById('summary-perks');
  overtimeBtn = document.getElementById('overtime-btn');
  runBackBtn = document.getElementById('run-back-btn');

  if (!initialized) {
    initialized = true;

    muteBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      sound.unlock();
      if (uiHandlers.onToggleMute) uiHandlers.onToggleMute();
      syncMuteIcons();
    });

    restartBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      sound.unlock();
      if (uiHandlers.onRestart) uiHandlers.onRestart();
    });

    runBackBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      sound.unlock();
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
      if (state.run.streak >= 3) statusPillEl.textContent = 'ON FIRE • x2';
      else statusPillEl.classList.remove('visible');
    }, duration);
  }
}

export function updateHUD() {
  if (!roundPillEl) return;
  const run = state.run;
  const b = BIOMES[run.biomeIdx];

  roundPillEl.textContent = run.overtime ? `OT R${run.roundNum}` : `R${run.roundNum}/10`;
  courtNameEl.textContent = b.name;

  if (run.overtime && run.otTwists.length > 0) {
    overtimeTagEl.textContent = run.otTwists.join(' + ');
    overtimeTagEl.classList.add('visible');
  } else {
    overtimeTagEl.classList.remove('visible');
  }

  const pct = Math.min(100, Math.round((run.roundScore / run.targetScore) * 100));
  progressFillEl.style.width = `${pct}%`;
  progressFillEl.classList.toggle('cleared', run.roundScore >= run.targetScore);
  progressScoreEl.textContent = `${run.roundScore} / ${run.targetScore}`;
  totalScoreLblEl.textContent = `TOT ${run.totalScore}`;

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
    c.textContent = `🏦 +${run.carryoverPts}`;
    perksRowEl.appendChild(c);
  }

  Object.keys(run.perks).forEach((id) => {
    const def = ALL_PERKS.find(x => x.id === id);
    if (!def) return;
    const cnt = run.perks[id];
    const isRR = !!def.plus;
    const isCleansed = !!run.cleansedRisks[id];
    const chip = document.createElement('span');
    chip.className = `perk-chip${isRR && !isCleansed ? ' crimson' : (def.gold || isCleansed ? ' gold' : '')}`;
    chip.textContent = cnt > 1 ? `${def.icon} x${cnt}` : def.icon;
    perksRowEl.appendChild(chip);
  });

  if (run.streak >= 3 && !statusTimeout) {
    statusPillEl.textContent = 'ON FIRE • x2';
    statusPillEl.classList.add('visible');
  } else if (run.streak < 3 && !statusTimeout) {
    statusPillEl.classList.remove('visible');
  }

  syncMuteIcons();
}

// Standalone canvas rack renderer (court.drawBallsAndEffects renders the rack during the main loop)
export function renderBallRack(targetCtx = state.render.ctx) {
  if (!targetCtx) return;
  const { H, FLOOR_Y } = state.view;
  const run = state.run;
  const hasHotRack = run.activeBoosts.some(b => b.id === 'hot_rack' && b.roundsLeft > 0);

  const startX = 24;
  const rackY = FLOOR_Y + (H - FLOOR_Y) * 0.48;
  const maxShow = Math.min(run.roundQueue.length, 11);
  for (let i = 0; i < maxShow; i++) {
    const spec = run.roundQueue[i];
    const bDef = BASE_BALLS[spec.base];
    const r = i === 0 ? 12 : 9.5;
    const bx = startX + i * 25;
    const jiggle = spec.base === 'super' ? Math.abs(Math.sin(run.clock * 6 + i)) * 4 : 0;

    if (spec.ench || hasHotRack) {
      targetCtx.strokeStyle = spec.ench ? BALL_UPGRADES[spec.ench].color : '#FB923C';
      targetCtx.lineWidth = spec.superEnch ? 3.2 : 2.4;
      targetCtx.beginPath();
      targetCtx.arc(bx, rackY - jiggle, r + 3, 0, Math.PI * 2);
      targetCtx.stroke();
    }

    targetCtx.fillStyle = bDef.color;
    targetCtx.beginPath();
    targetCtx.arc(bx, rackY - jiggle, r, 0, Math.PI * 2);
    targetCtx.fill();
    if (i === 0) {
      targetCtx.strokeStyle = '#FFFFFF';
      targetCtx.lineWidth = 2;
      targetCtx.stroke();
    }
  }
}

export function showDraftOverlay(kicker, title, offers, nextRound) {
  if (!draftOverlay) return;
  draftKickerEl.textContent = kicker;
  draftTitleEl.textContent = title;

  const wrap = document.createElement('div');
  wrap.className = 'draft-cards';
  offers.forEach((offer) => {
    const btn = document.createElement('button');
    const cls = offer.kind === 'boost' ? ' boost-card'
      : (offer.crimson ? ' crimson-card'
      : (offer.gold ? ' gold-card'
      : (offer.kind === 'ball' || offer.kind === 'upgrade' ? ' ball-card' : '')));
    btn.className = `draft-card${cls}`;
    const bodyHtml = offer.crimson
      ? `<div class="rr-lines"><div class="rr-plus">${offer.plus}</div><div class="rr-minus">${offer.minus}</div></div>`
      : `<div class="draft-desc">${offer.desc}</div>`;
    btn.innerHTML = `
      ${offer.combo ? '<span class="combo-pill">★ COMBO</span>' : ''}
      <div class="draft-icon">${offer.icon}</div>
      <div class="draft-info">
        <div class="draft-tag">${offer.tag}</div>
        <div class="draft-name">${offer.name}</div>
        ${bodyHtml}
      </div>
    `;
    btn.addEventListener('click', () => {
      sound.unlock();
      sound.playChime(4);
      if (uiHandlers.onPickDraft) uiHandlers.onPickDraft(offer, nextRound);
    });
    wrap.appendChild(btn);
  });

  draftContentEl.innerHTML = '';
  draftContentEl.appendChild(wrap);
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
    const primaryToy = TOY_META[fork.toys[0]];
    const reward = fork.reward;
    const lblCls = reward.kind === 'boost' ? ' boost' : (reward.crimson ? ' crimson' : (reward.gold ? ' gold' : ''));
    const rewardBody = reward.crimson
      ? `<div class="rr-lines"><div class="rr-plus">${reward.plus}</div><div class="rr-minus">${reward.minus}</div></div>`
      : `<div class="fork-reward-desc">${reward.desc}</div>`;

    const card = document.createElement('button');
    card.className = 'fork-card';
    card.innerHTML = `
      <div class="fork-top" style="background:${b.banner}">
        <div class="fork-court-name">${b.name}</div>
        <div class="fork-obstacle">${primaryToy.icon} ${primaryToy.label}</div>
      </div>
      <div class="fork-bottom">
        <div class="fork-reward-lbl${lblCls}">${reward.tag}${reward.combo ? ' ★' : ''}</div>
        <div class="fork-reward-name">${reward.icon} ${reward.name}</div>
        ${rewardBody}
      </div>
    `;
    card.addEventListener('click', () => {
      sound.unlock();
      sound.playChime(5);
      if (uiHandlers.onPickRoute) uiHandlers.onPickRoute(fork, nextRound);
    });
    forkGrid.appendChild(card);
  });

  draftContentEl.innerHTML = '';
  draftContentEl.appendChild(forkGrid);
  draftOverlay.classList.add('visible');
}

export function showSummaryOverlay(victory) {
  if (!gameoverOverlay) return;
  const run = state.run;

  summaryKickerEl.textContent = victory ? 'GAUNTLET CONQUERED!' : 'OUT OF BALLS';
  summaryKickerEl.classList.toggle('victory', victory);
  summaryScoreEl.textContent = run.totalScore;
  summarySubEl.textContent = `BEST RUN: ${run.bestScore}`;
  statRoundEl.textContent = run.overtime ? `OT R${run.roundNum}` : `R${run.roundNum}/10`;
  statBestEl.textContent = run.bestScore;
  statPerksEl.textContent = Object.values(run.perks).reduce((a, b) => a + b, 0);

  overtimeBtn.classList.toggle('visible', victory);

  summaryPerksEl.innerHTML = '';
  Object.keys(run.perks).forEach((id) => {
    const def = ALL_PERKS.find(b => b.id === id);
    if (!def) return;
    const isRR = !!def.plus;
    const isCleansed = !!run.cleansedRisks[id];
    const chip = document.createElement('span');
    chip.className = `perk-chip${isRR && !isCleansed ? ' crimson' : (def.gold || isCleansed ? ' gold' : '')}`;
    chip.textContent = `${def.icon} ${def.name}`;
    summaryPerksEl.appendChild(chip);
  });

  if (summaryTimeout) clearTimeout(summaryTimeout);
  summaryTimeout = setTimeout(() => {
    summaryTimeout = null;
    gameoverOverlay.classList.add('visible');
  }, 240);
}

export function hideOverlays() {
  if (summaryTimeout) {
    clearTimeout(summaryTimeout);
    summaryTimeout = null;
  }
  if (draftOverlay) draftOverlay.classList.remove('visible');
  if (gameoverOverlay) gameoverOverlay.classList.remove('visible');
}
