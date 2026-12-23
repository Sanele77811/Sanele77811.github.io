/**
 * Chess-style synthesized Web Audio sound effects for Morabaraba.
 * Zero external audio assets; unlocks AudioContext synchronously on the first
 * pointerdown / touchend / click gesture and sets iOS audioSession to 'playback'
 * so audio plays reliably on iPhone Safari and WKWebView.
 */

const STORAGE_KEY = 'morabaraba_sound_muted';

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.outputNode = null;
    this.noiseBuffer = null;
    this.primed = false;
    this.muted = this._readSavedMute();
    this._configureAudioSession();
    this._bindUnlockGestures();
  }

  _readSavedMute() {
    try {
      return window.localStorage.getItem(STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  }

  /**
   * Requests 'playback' audio session on iOS 17+ Safari/WebView so game sounds
   * remain audible even when the hardware Silent switch is enabled.
   */
  _configureAudioSession() {
    try {
      if (typeof navigator !== 'undefined' && navigator.audioSession) {
        navigator.audioSession.type = 'playback';
      }
    } catch {
      // Ignore on unsupported browsers or restricted contexts
    }
  }

  _bindUnlockGestures() {
    if (typeof window === 'undefined') return;
    const events = ['pointerdown', 'touchend', 'click', 'keydown'];
    const onGesture = () => {
      const ctx = this.unlock();
      if (ctx && ctx.state === 'running' && this.primed) {
        for (const evt of events) {
          window.removeEventListener(evt, onGesture, true);
        }
      }
    };
    for (const evt of events) {
      window.addEventListener(evt, onGesture, { capture: true, passive: true });
    }
  }

  _initGraph(ctx) {
    if (this.masterGain) return;

    const master = ctx.createGain();
    master.gain.setValueAtTime(0.92, ctx.currentTime);

    // Optional soft limiter so louder double-clicks/chimes stay punchy without clipping
    if (typeof ctx.createDynamicsCompressor === 'function') {
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.setValueAtTime(-3, ctx.currentTime);
      limiter.knee.setValueAtTime(6, ctx.currentTime);
      limiter.ratio.setValueAtTime(8, ctx.currentTime);
      limiter.attack.setValueAtTime(0.002, ctx.currentTime);
      limiter.release.setValueAtTime(0.08, ctx.currentTime);
      master.connect(limiter);
      limiter.connect(ctx.destination);
    } else {
      master.connect(ctx.destination);
    }

    this.masterGain = master;
    this.outputNode = master;

    // Pre-generate a short white-noise buffer for crisp wooden impact transients
    const length = Math.max(1, Math.floor(ctx.sampleRate * 0.08));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buffer;
  }

  /**
   * Synchronously creates/resumes AudioContext and plays a 1-sample silent buffer
   * inside a user gesture so iOS Safari / WKWebView unlocks Web Audio immediately.
   */
  unlock() {
    if (typeof window === 'undefined') return null;
    this._configureAudioSession();

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;

    try {
      if (!this.ctx) {
        this.ctx = new AudioCtx();
      }
      this._initGraph(this.ctx);

      if (this.ctx.state === 'suspended' || this.ctx.state === 'interrupted') {
        const resumePromise = this.ctx.resume();
        if (resumePromise && typeof resumePromise.catch === 'function') {
          resumePromise.catch(() => {});
        }
      }

      if (!this.primed || this.ctx.state !== 'running') {
        // Play a 1-sample silent buffer synchronously to satisfy iOS unlock heuristic
        const silent = this.ctx.createBuffer(1, 1, 22050);
        const src = this.ctx.createBufferSource();
        src.buffer = silent;
        src.connect(this.ctx.destination);
        src.start(0);
        if (this.ctx.state === 'running') {
          this.primed = true;
        }
      }
    } catch {
      return this.ctx;
    }

    return this.ctx;
  }

  _ensureContext() {
    if (this.muted) return null;
    const ctx = this.unlock();
    if (!ctx || !this.outputNode) return null;
    return ctx;
  }

  isMuted() {
    return this.muted;
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    try {
      window.localStorage.setItem(STORAGE_KEY, String(this.muted));
    } catch {
      // Ignore storage errors in restricted contexts
    }
  }

  toggleMute() {
    const nextMuted = !this.muted;
    this.setMuted(nextMuted);
    if (!nextMuted) {
      this.unlock();
      this.playTestClick();
    }
    return this.muted;
  }

  /**
   * Synthesizes a crisp, mobile-audible wooden chess knock
   * (filtered noise impact click + woody body resonance + subtle wood overtone).
   */
  _woodKnock({
    delay = 0,
    clickFreq = 1350,
    clickQ = 1.25,
    clickGain = 0.52,
    clickDur = 0.024,
    bodyFreq = 290,
    bodyEndFreq = 135,
    bodyGain = 0.48,
    bodyDur = 0.062,
    overtoneFreq = 720,
    overtoneGain = 0.16,
  } = {}) {
    const ctx = this._ensureContext();
    if (!ctx) return;

    const now = Math.max(ctx.currentTime, 0) + delay;
    const dest = this.outputNode;

    // 1. Crisp wood-on-wood impact transient
    if (this.noiseBuffer && clickGain > 0) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(clickFreq, now);
      bp.Q.setValueAtTime(clickQ, now);

      const clickAmp = ctx.createGain();
      clickAmp.gain.setValueAtTime(0.0001, now);
      clickAmp.gain.exponentialRampToValueAtTime(clickGain, now + 0.0018);
      clickAmp.gain.exponentialRampToValueAtTime(0.0001, now + clickDur);

      noise.connect(bp);
      bp.connect(clickAmp);
      clickAmp.connect(dest);
      noise.start(now);
      noise.stop(now + clickDur + 0.01);
    }

    // 2. Woody resonant body knock (tuned cleanly for iPhone speakers)
    if (bodyGain > 0) {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(bodyFreq, now);
      osc.frequency.exponentialRampToValueAtTime(Math.max(45, bodyEndFreq), now + bodyDur);

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(920, now);

      const bodyAmp = ctx.createGain();
      bodyAmp.gain.setValueAtTime(0.0001, now);
      bodyAmp.gain.exponentialRampToValueAtTime(bodyGain, now + 0.0025);
      bodyAmp.gain.exponentialRampToValueAtTime(0.0001, now + bodyDur);

      osc.connect(lp);
      lp.connect(bodyAmp);
      bodyAmp.connect(dest);
      osc.start(now);
      osc.stop(now + bodyDur + 0.012);
    }

    // 3. Short hollow-wood knock harmonic for clear phone-speaker definition
    if (overtoneGain > 0) {
      const ping = ctx.createOscillator();
      ping.type = 'sine';
      ping.frequency.setValueAtTime(overtoneFreq, now);
      ping.frequency.exponentialRampToValueAtTime(overtoneFreq * 0.68, now + 0.028);

      const pingAmp = ctx.createGain();
      pingAmp.gain.setValueAtTime(0.0001, now);
      pingAmp.gain.exponentialRampToValueAtTime(overtoneGain, now + 0.002);
      pingAmp.gain.exponentialRampToValueAtTime(0.0001, now + 0.028);

      ping.connect(pingAmp);
      pingAmp.connect(dest);
      ping.start(now);
      ping.stop(now + 0.035);
    }
  }

  _tone({ freq, endFreq = freq, duration = 0.24, type = 'sine', gain = 0.28, delay = 0 }) {
    const ctx = this._ensureContext();
    if (!ctx) return;

    const now = Math.max(ctx.currentTime, 0) + delay;
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
    }

    amp.gain.setValueAtTime(0.0001, now);
    amp.gain.exponentialRampToValueAtTime(gain, now + 0.008);
    amp.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(amp);
    amp.connect(this.outputNode);
    osc.start(now);
    osc.stop(now + duration + 0.015);
  }

  /** Clear audible test click when toggling Sound from Off to On */
  playTestClick() {
    this._woodKnock({
      clickFreq: 1600,
      clickQ: 1.3,
      clickGain: 0.52,
      clickDur: 0.022,
      bodyFreq: 340,
      bodyEndFreq: 175,
      bodyGain: 0.45,
      bodyDur: 0.052,
      overtoneFreq: 860,
      overtoneGain: 0.2,
    });
  }

  /** Soft wooden pickup / selection tap */
  playSelect() {
    this._woodKnock({
      clickFreq: 1750,
      clickQ: 1.8,
      clickGain: 0.34,
      clickDur: 0.016,
      bodyFreq: 360,
      bodyEndFreq: 210,
      bodyGain: 0.26,
      bodyDur: 0.036,
      overtoneFreq: 920,
      overtoneGain: 0.12,
    });
  }

  /** Subtle muted settle when a dragged piece glides back */
  playReturn() {
    this._woodKnock({
      clickFreq: 1050,
      clickQ: 1.5,
      clickGain: 0.3,
      clickDur: 0.018,
      bodyFreq: 230,
      bodyEndFreq: 135,
      bodyGain: 0.28,
      bodyDur: 0.044,
      overtoneFreq: 560,
      overtoneGain: 0.09,
    });
  }

  /** Crisp chess-style wooden clack/thud when placing a cow */
  playPlace() {
    this._woodKnock({
      clickFreq: 1320,
      clickQ: 1.25,
      clickGain: 0.54,
      clickDur: 0.024,
      bodyFreq: 285,
      bodyEndFreq: 132,
      bodyGain: 0.52,
      bodyDur: 0.064,
      overtoneFreq: 720,
      overtoneGain: 0.18,
    });
  }

  /** Clean wooden move clack (with a soft lift hint for Flying moves) */
  playMove(isFly = false) {
    if (isFly) {
      this._woodKnock({
        delay: 0,
        clickFreq: 2000,
        clickQ: 2.0,
        clickGain: 0.22,
        clickDur: 0.018,
        bodyFreq: 350,
        bodyEndFreq: 225,
        bodyGain: 0.16,
        bodyDur: 0.032,
        overtoneFreq: 980,
        overtoneGain: 0.08,
      });
    }
    this._woodKnock({
      delay: isFly ? 0.036 : 0,
      clickFreq: 1420,
      clickQ: 1.3,
      clickGain: 0.52,
      clickDur: 0.022,
      bodyFreq: 300,
      bodyEndFreq: 142,
      bodyGain: 0.48,
      bodyDur: 0.058,
      overtoneFreq: 760,
      overtoneGain: 0.17,
    });
  }

  /** Sharper chess-style double-click / knock for captures */
  playCapture() {
    // First sharper piece-on-piece click
    this._woodKnock({
      delay: 0,
      clickFreq: 2050,
      clickQ: 1.15,
      clickGain: 0.58,
      clickDur: 0.02,
      bodyFreq: 370,
      bodyEndFreq: 185,
      bodyGain: 0.44,
      bodyDur: 0.042,
      overtoneFreq: 1040,
      overtoneGain: 0.24,
    });
    // Second firm board knock (~44ms later)
    this._woodKnock({
      delay: 0.044,
      clickFreq: 1180,
      clickQ: 1.2,
      clickGain: 0.56,
      clickDur: 0.026,
      bodyFreq: 265,
      bodyEndFreq: 118,
      bodyGain: 0.56,
      bodyDur: 0.07,
      overtoneFreq: 660,
      overtoneGain: 0.18,
    });
  }

  /** Subtle warm chime when a mill (or double mill) is formed */
  playMill(millCount = 1) {
    // Ground the move with its wooden clack first
    this.playPlace();
    // Layer a clean, audible harmonic chime
    this._tone({ freq: 659.25, duration: 0.28, type: 'sine', gain: 0.24, delay: 0.045 });
    this._tone({ freq: 1318.5, duration: 0.2, type: 'sine', gain: 0.08, delay: 0.045 });
    if (millCount >= 2) {
      this._tone({ freq: 880.0, duration: 0.3, type: 'sine', gain: 0.26, delay: 0.135 });
      this._tone({ freq: 1046.5, duration: 0.36, type: 'sine', gain: 0.22, delay: 0.22 });
    }
  }

  /** Subtle wooden tick for Undo */
  playUndo() {
    this._woodKnock({
      clickFreq: 1500,
      clickQ: 1.6,
      clickGain: 0.38,
      clickDur: 0.018,
      bodyFreq: 310,
      bodyEndFreq: 180,
      bodyGain: 0.32,
      bodyDur: 0.046,
      overtoneFreq: 780,
      overtoneGain: 0.12,
    });
  }

  /** Soft win / draw acoustic cue */
  playGameOver(isDraw = false) {
    if (isDraw) {
      this._tone({ freq: 440, duration: 0.32, type: 'sine', gain: 0.24, delay: 0.06 });
      this._tone({ freq: 392, duration: 0.44, type: 'sine', gain: 0.22, delay: 0.22 });
      return;
    }
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, idx) => {
      this._tone({
        freq,
        duration: idx === notes.length - 1 ? 0.5 : 0.26,
        type: 'sine',
        gain: 0.24,
        delay: 0.06 + idx * 0.095,
      });
    });
  }
}

export const sound = new SoundEngine();
