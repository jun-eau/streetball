/* =========================================================================
 * TIER 1 DOMAIN MODULE — DOM HUD, Draft, Route Fork & Summary Overlays
 * Imports ONLY: constants.js, state.js, audio.js (ZERO horizontal imports)
 * Communicates user actions back to main.js strictly via handlers.
 * ========================================================================= */
import {
  ALL_PERKS,
  BIOMES,
  OT_BOSS_COUNTERS,
  PLAYSTYLES,
  TEMP_BOOSTS,
  TOY_META
} from './constants.js';
import { state, isOnFire } from './state.js';
import { sound } from './audio.js';

let initialized = false;
let uiHandlers = {};
let statusTimeout = null;
let summaryTimeout = null;
let restartConfirmTimer = null;
let shareResetTimer = null;
let lastSummaryVictory = false;

// Cached DOM references (populated in initUI)
let roundPillEl = null;
let courtNameEl = null;
let overtimeTagEl = null;
let progressFillEl = null;
let progressScoreEl = null;
let totalScoreLblEl = null;
let playstylesRowEl = null;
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
let statBestShotEl = null;
let statBestShotBadgeEl = null;
let statBestShotSubEl = null;
let statPerksEl = null;
let summaryPerksEl = null;
let overtimeBtn = null;
let shareRunBtn = null;
let runBackBtn = null;

function clearRestartConfirm() {
  if (restartConfirmTimer) {
    clearTimeout(restartConfirmTimer);
    restartConfirmTimer = null;
  }
  if (restartBtn) restartBtn.classList.remove('confirm-restart');
}

function buildShareText() {
  const run = state.run;
  const roundLabel = run.overtime ? `OT R${run.roundNum}` : `R${run.roundNum}/10`;
  const lines = [
    '🏀 Sunset Streetball: Gauntlet',
    `${lastSummaryVictory ? '🏆 VICTORY' : '🔥 RUN'} • ${run.totalScore} pts • ${roundLabel} • Best Shot: ${run.bestShot}`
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

export function initUI(handlers = {}) {
  uiHandlers = handlers || {};

  roundPillEl = document.getElementById('round-pill');
  courtNameEl = document.getElementById('court-name');
  overtimeTagEl = document.getElementById('overtime-tag');
  progressFillEl = document.getElementById('progress-fill');
  progressScoreEl = document.getElementById('progress-score');
  totalScoreLblEl = document.getElementById('total-score-lbl');
  playstylesRowEl = document.getElementById('playstyles-row');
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
  statBestShotEl = document.getElementById('stat-best-shot');
  statBestShotBadgeEl = document.getElementById('stat-best-shot-badge');
  statBestShotSubEl = document.getElementById('stat-best-shot-sub');
  statPerksEl = document.getElementById('stat-perks');
  summaryPerksEl = document.getElementById('summary-perks');
  overtimeBtn = document.getElementById('overtime-btn');
  shareRunBtn = document.getElementById('share-run-btn');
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
      const needsConfirm = state.run.phase === 'PLAYING' && (state.run.roundNum > 1 || state.run.roundScore > 0);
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

export function updateHUD() {
  if (!roundPillEl) return;
  const run = state.run;
  const b = BIOMES[run.biomeIdx];

  roundPillEl.textContent = run.overtime ? `OT R${run.roundNum}` : `R${run.roundNum}/10`;
  courtNameEl.textContent = b.name;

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
  progressScoreEl.textContent = `${run.roundScore} / ${run.targetScore}`;
  totalScoreLblEl.textContent = `TOT ${run.totalScore}`;

  // 3 Always-Visible Playstyle Sockets
  if (playstylesRowEl) {
    playstylesRowEl.innerHTML = '';
    for (let i = 0; i < 3; i++) {
      const slot = run.playstyles[i];
      const el = document.createElement('span');
      if (slot) {
        const def = PLAYSTYLES.find(p => p.id === slot.id);
        el.className = 'ps-slot equipped';
        el.innerHTML = `<span class="ps-slot-label"><span class="ps-slot-icon">${def ? def.icon : '⭐'}</span><span class="ps-slot-name">${def ? def.name : slot.id}</span></span><span class="ps-level">L${slot.level}</span>`;
      } else {
        el.className = 'ps-slot';
        el.textContent = '—';
      }
      playstylesRowEl.appendChild(el);
    }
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
  draftKickerEl.textContent = `NEW: ${newOffer.icon} ${newOffer.name} · LV.1`;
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

export function showDraftOverlay(kicker, title, offers, nextRound) {
  if (!draftOverlay) return;
  draftKickerEl.textContent = kicker;
  draftTitleEl.textContent = title;

  const wrap = document.createElement('div');
  wrap.className = 'draft-cards';
  offers.forEach((offer) => {
    const btn = document.createElement('button');
    const cls = offer.kind === 'playstyle' ? ' playstyle-card'
      : (offer.kind === 'boost' ? ' boost-card'
      : (offer.crimson ? ' crimson-card'
      : (offer.gold ? ' gold-card'
      : (offer.kind === 'ball' || offer.kind === 'upgrade' ? ' ball-card' : ''))));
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
      if (offer.kind === 'playstyle' && offer.needsSwap) {
        showSwapPlaystylePanel(
          kicker,
          offer,
          (slotIdx) => { if (uiHandlers.onSwapPlaystyle) uiHandlers.onSwapPlaystyle(slotIdx, offer, nextRound); },
          () => showDraftOverlay(kicker, title, offers, nextRound)
        );
        return;
      }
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
    const isHigh = fork.tier === 'high';
    const reward = fork.reward;
    const lblCls = reward.kind === 'boost' ? ' boost' : (reward.crimson ? ' crimson' : (reward.gold || reward.kind === 'playstyle' ? ' gold' : ''));
    const rewardBody = reward.crimson
      ? `<div class="rr-lines"><div class="rr-plus">${reward.plus}</div><div class="rr-minus">${reward.minus}</div></div>`
      : `<div class="fork-reward-desc">${reward.desc}</div>`;
    const obstaclesHtml = fork.toys.map((tk) => {
      const m = TOY_META[tk];
      return `<span class="fork-obstacle">${m.icon} ${m.label}</span>`;
    }).join('');

    const card = document.createElement('button');
    card.className = `fork-card${isHigh ? ' high-stakes' : ''}`;
    card.innerHTML = `
      <div class="fork-top">
        <div class="fork-biome-pill" style="background:${b.banner}">${b.name}</div>
        <div class="fork-court-name">${isHigh ? 'HIGH-STAKES' : 'STANDARD'}</div>
        <div class="fork-goal-sub${isHigh ? ' stakes' : ''}">${isHigh ? '+25% GOAL' : 'Normal Goal'}</div>
        <div class="fork-obstacles">${obstaclesHtml}</div>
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
      if (reward.kind === 'playstyle' && reward.needsSwap) {
        showSwapPlaystylePanel(
          kicker,
          reward,
          (slotIdx) => { if (uiHandlers.onSwapRoute) uiHandlers.onSwapRoute(slotIdx, fork, nextRound); },
          () => showRouteForkOverlay(kicker, title, forks, nextRound)
        );
        return;
      }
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
  clearRestartConfirm();
  lastSummaryVictory = !!victory;
  if (shareResetTimer) {
    clearTimeout(shareResetTimer);
    shareResetTimer = null;
  }
  if (shareRunBtn) shareRunBtn.textContent = 'SHARE RUN';
  const run = state.run;

  summaryKickerEl.textContent = victory ? 'GAUNTLET CONQUERED!' : 'OUT OF BALLS';
  summaryKickerEl.classList.toggle('victory', victory);
  summaryScoreEl.textContent = run.totalScore;
  summarySubEl.textContent = `BEST RUN: ${run.bestScore}`;
  statRoundEl.textContent = run.overtime ? `OT R${run.roundNum}` : `R${run.roundNum}/10`;
  statBestEl.textContent = run.bestScore;
  if (statBestShotEl) statBestShotEl.textContent = run.bestShot;
  if (statBestShotBadgeEl) statBestShotBadgeEl.style.display = run.isNewBestShot ? 'inline-flex' : 'none';
  if (statBestShotSubEl) {
    statBestShotSubEl.textContent = (!run.isNewBestShot && run.bestShotEver > 0) ? `ALL-TIME: ${run.bestShotEver}` : '';
  }
  const perkTotal = Object.values(run.perks).reduce((a, b) => a + b, 0);
  statPerksEl.textContent = run.playstyles.length + perkTotal;

  overtimeBtn.classList.toggle('visible', victory);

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
  clearRestartConfirm();
  if (summaryTimeout) {
    clearTimeout(summaryTimeout);
    summaryTimeout = null;
  }
  if (draftOverlay) draftOverlay.classList.remove('visible');
  if (gameoverOverlay) gameoverOverlay.classList.remove('visible');
}
