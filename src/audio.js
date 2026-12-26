/* =========================================================================
 * TIER 0 LEAF MODULE — Procedural Web Audio synthesizer & safe web haptics
 * Reads/writes only state.muted from state.js.
 * ========================================================================= */
import { state } from './state.js';

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.noiseBuf = null;
  }

  get muted() {
    return state.muted;
  }

  set muted(value) {
    state.muted = !!value;
  }

  unlock() {
    try {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) {
          this.ctx = new AC();
          const len = Math.floor(this.ctx.sampleRate * 0.5);
          const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
          const d = buf.getChannelData(0);
          for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
          this.noiseBuf = buf;
        }
      }
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
    } catch (_) {}
  }

  haptic(pattern) {
    if (!this.muted && typeof navigator !== 'undefined' && navigator.vibrate) {
      try { navigator.vibrate(pattern); } catch (_) {}
    }
  }

  playWhoosh(power = 0.7, supercharged = false) {
    if (this.muted || !this.ctx || !this.noiseBuf) return;
    try {
      const now = this.ctx.currentTime;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const flt = this.ctx.createBiquadFilter();
      flt.type = 'bandpass';
      flt.frequency.setValueAtTime(supercharged ? 440 : 300, now);
      flt.frequency.exponentialRampToValueAtTime((supercharged ? 1350 : 920) + power * 420, now + 0.14);
      flt.Q.value = 1.5;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime((supercharged ? 0.18 : 0.11) * (0.5 + power * 0.5), now + 0.03);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      src.connect(flt); flt.connect(g); g.connect(this.ctx.destination);
      src.start(now); src.stop(now + 0.17);
    } catch (_) {}
  }

  playRim(speed) {
    if (this.muted || !this.ctx) return;
    try {
      const now = this.ctx.currentTime;
      const vol = Math.min(0.3, Math.max(0.04, speed / 1350));
      [425, 715].forEach((f, i) => {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = i === 0 ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(f + (Math.random() * 18 - 9), now);
        osc.frequency.exponentialRampToValueAtTime(f * 0.86, now + 0.1);
        g.gain.setValueAtTime(vol * (i === 0 ? 0.7 : 0.4), now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
        osc.connect(g); g.connect(this.ctx.destination);
        osc.start(now); osc.stop(now + 0.12);
      });
    } catch (_) {}
  }

  playThud(speed, deep = false) {
    if (this.muted || !this.ctx) return;
    try {
      const now = this.ctx.currentTime;
      const vol = Math.min(0.36, Math.max(0.06, speed / 1100));
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = deep ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(deep ? 112 : 165, now);
      osc.frequency.exponentialRampToValueAtTime(deep ? 36 : 55, now + (deep ? 0.14 : 0.09));
      g.gain.setValueAtTime(vol, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + (deep ? 0.15 : 0.1));
      osc.connect(g); g.connect(this.ctx.destination);
      osc.start(now); osc.stop(now + (deep ? 0.16 : 0.11));
    } catch (_) {}
  }

  playBumper() {
    if (this.muted || !this.ctx) return;
    try {
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(1040, now + 0.08);
      g.gain.setValueAtTime(0.18, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
      osc.connect(g); g.connect(this.ctx.destination);
      osc.start(now); osc.stop(now + 0.12);
    } catch (_) {}
  }

  playShatter() {
    if (this.muted || !this.ctx || !this.noiseBuf) return;
    try {
      const now = this.ctx.currentTime;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const flt = this.ctx.createBiquadFilter();
      flt.type = 'highpass';
      flt.frequency.setValueAtTime(1500, now);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.25, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
      src.connect(flt); flt.connect(g); g.connect(this.ctx.destination);
      src.start(now); src.stop(now + 0.22);
      this.playThud(1000, true);
    } catch (_) {}
  }

  playPortal() {
    if (this.muted || !this.ctx) return;
    try {
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(340, now);
      osc.frequency.exponentialRampToValueAtTime(1280, now + 0.14);
      g.gain.setValueAtTime(0.16, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      osc.connect(g); g.connect(this.ctx.destination);
      osc.start(now); osc.stop(now + 0.17);
    } catch (_) {}
  }

  playBoost() {
    if (this.muted || !this.ctx) return;
    try {
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(240, now);
      osc.frequency.exponentialRampToValueAtTime(880, now + 0.12);
      g.gain.setValueAtTime(0.18, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
      osc.connect(g); g.connect(this.ctx.destination);
      osc.start(now); osc.stop(now + 0.16);
    } catch (_) {}
  }

  playBoostExpire() {
    if (this.muted || !this.ctx) return;
    try {
      const now = this.ctx.currentTime;
      [620, 440].forEach((f, i) => {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(f, now + i * 0.08);
        g.gain.setValueAtTime(0.1, now + i * 0.08);
        g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.08 + 0.18);
        osc.connect(g); g.connect(this.ctx.destination);
        osc.start(now + i * 0.08); osc.stop(now + i * 0.08 + 0.2);
      });
    } catch (_) {}
  }

  playWallBounce() {
    if (this.muted || !this.ctx) return;
    try {
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(240, now);
      osc.frequency.exponentialRampToValueAtTime(120, now + 0.07);
      g.gain.setValueAtTime(0.15, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
      osc.connect(g); g.connect(this.ctx.destination);
      osc.start(now); osc.stop(now + 0.09);
    } catch (_) {}
  }

  playSwish() {
    if (this.muted || !this.ctx || !this.noiseBuf) return;
    try {
      const now = this.ctx.currentTime;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const flt = this.ctx.createBiquadFilter();
      flt.type = 'bandpass';
      flt.frequency.setValueAtTime(2400, now);
      flt.frequency.exponentialRampToValueAtTime(1050, now + 0.22);
      flt.Q.value = 1.2;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.22, now + 0.03);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
      src.connect(flt); flt.connect(g); g.connect(this.ctx.destination);
      src.start(now); src.stop(now + 0.25);
    } catch (_) {}
  }

  playChime(step = 0) {
    if (this.muted || !this.ctx) return;
    try {
      const now = this.ctx.currentTime;
      const scale = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66];
      const f = scale[Math.min(scale.length - 1, Math.max(0, step))];
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, now);
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.16, now + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
      osc.connect(g); g.connect(this.ctx.destination);
      osc.start(now); osc.stop(now + 0.3);
    } catch (_) {}
  }

  playFanfare() {
    if (this.muted || !this.ctx) return;
    [0, 2, 4, 5].forEach((s, i) => setTimeout(() => this.playChime(s), i * 75));
  }

  playSlam() {
    if (this.muted || !this.ctx) return;
    try {
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(280, now);
      osc.frequency.exponentialRampToValueAtTime(60, now + 0.16);
      g.gain.setValueAtTime(0.16, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      osc.connect(g); g.connect(this.ctx.destination);
      osc.start(now); osc.stop(now + 0.19);
    } catch (_) {}
  }

  playRainmakerTick() {
    if (this.muted || !this.ctx) return;
    try {
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1180, now);
      g.gain.setValueAtTime(0.06, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      osc.connect(g); g.connect(this.ctx.destination);
      osc.start(now); osc.stop(now + 0.1);
    } catch (_) {}
  }

  playReroll() {
    if (this.muted || !this.ctx) return;
    try {
      const now = this.ctx.currentTime;
      [380, 520, 740].forEach((f, i) => {
        const t = now + i * 0.035;
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = i % 2 === 0 ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(f, t);
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(0.14, t + 0.01);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
        osc.connect(g); g.connect(this.ctx.destination);
        osc.start(t); osc.stop(t + 0.1);
      });
    } catch (_) {}
  }

  playMiss() {
    if (this.muted || !this.ctx) return;
    try {
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(135, now);
      osc.frequency.exponentialRampToValueAtTime(72, now + 0.2);
      const flt = this.ctx.createBiquadFilter();
      flt.type = 'lowpass'; flt.frequency.value = 320;
      g.gain.setValueAtTime(0.12, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      osc.connect(flt); flt.connect(g); g.connect(this.ctx.destination);
      osc.start(now); osc.stop(now + 0.23);
    } catch (_) {}
  }
}

export const sound = new SoundEngine();

export const unlock = () => sound.unlock();
export const haptic = (pattern) => sound.haptic(pattern);
export const playWhoosh = (power, supercharged) => sound.playWhoosh(power, supercharged);
export const playRim = (speed) => sound.playRim(speed);
export const playThud = (speed, deep) => sound.playThud(speed, deep);
export const playBumper = () => sound.playBumper();
export const playShatter = () => sound.playShatter();
export const playPortal = () => sound.playPortal();
export const playBoost = () => sound.playBoost();
export const playBoostExpire = () => sound.playBoostExpire();
export const playWallBounce = () => sound.playWallBounce();
export const playSwish = () => sound.playSwish();
export const playChime = (step) => sound.playChime(step);
export const playFanfare = () => sound.playFanfare();
export const playSlam = () => sound.playSlam();
export const playRainmakerTick = () => sound.playRainmakerTick();
export const playReroll = () => sound.playReroll();
export const playMiss = () => sound.playMiss();
