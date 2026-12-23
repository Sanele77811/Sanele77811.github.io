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
    master.gain.setValueAtTime(0.95, ctx.currentTime);

    // Gentle limiter preserves dynamic punch while preventing clipping on loud captures
    if (typeof ctx.createDynamicsCompressor === 'function') {
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.setValueAtTime(-2, ctx.currentTime);
      limiter.knee.setValueAtTime(6, ctx.currentTime);
      limiter.ratio.setValueAtTime(10, ctx.currentTime);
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
   * Synthesizes a clean wooden impact (bandpass noise transient + resonant body + optional wood crack).
   */
  _woodKnock({
    delay = 0,
    clickFreq = 1400,
    clickQ = 1.4,
    clickGain = 0.34,
    clickDur = 0.018,
    bodyFreq = 280,
    bodyEndFreq = 160,
    bodyGain = 0.3,
    bodyDur = 0.04,
    bodyType = 'triangle',
    bodyFilterFreq = 820,
    overtoneFreq = 720,
    overtoneEndFreq = 490,
    overtoneGain = 0.1,
    overtoneDur = 0.022,
  } = {}) {
    const ctx = this._ensureContext();
    if (!ctx) return;

    const now = Math.max(ctx.currentTime, 0) + delay;
    const dest = this.outputNode;

    // 1. Filtered noise impact transient
    if (this.noiseBuffer && clickGain > 0) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(clickFreq, now);
      bp.Q.setValueAtTime(clickQ, now);

      const clickAmp = ctx.createGain();
      clickAmp.gain.setValueAtTime(0.0001, now);
      clickAmp.gain.exponentialRampToValueAtTime(clickGain, now + 0.0015);
      clickAmp.gain.exponentialRampToValueAtTime(0.0001, now + clickDur);

      noise.connect(bp);
      bp.connect(clickAmp);
      clickAmp.connect(dest);
      noise.start(now);
      noise.stop(now + clickDur + 0.01);
    }

    // 2. Woody resonant body tone / thud
    if (bodyGain > 0) {
      const osc = ctx.createOscillator();
      osc.type = bodyType;
      osc.frequency.setValueAtTime(bodyFreq, now);
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, bodyEndFreq), now + bodyDur);

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(bodyFilterFreq, now);

      const bodyAmp = ctx.createGain();
      bodyAmp.gain.setValueAtTime(0.0001, now);
      bodyAmp.gain.exponentialRampToValueAtTime(bodyGain, now + 0.002);
      bodyAmp.gain.exponentialRampToValueAtTime(0.0001, now + bodyDur);

      osc.connect(lp);
      lp.connect(bodyAmp);
      bodyAmp.connect(dest);
      osc.start(now);
      osc.stop(now + bodyDur + 0.012);
    }

    // 3. Crisp wood overtone crack
    if (overtoneGain > 0) {
      const ping = ctx.createOscillator();
      ping.type = 'sine';
      ping.frequency.setValueAtTime(overtoneFreq, now);
      ping.frequency.exponentialRampToValueAtTime(Math.max(80, overtoneEndFreq), now + overtoneDur);

      const pingAmp = ctx.createGain();
      pingAmp.gain.setValueAtTime(0.0001, now);
      pingAmp.gain.exponentialRampToValueAtTime(overtoneGain, now + 0.0015);
      pingAmp.gain.exponentialRampToValueAtTime(0.0001, now + overtoneDur);

      ping.connect(pingAmp);
      pingAmp.connect(dest);
      ping.start(now);
      ping.stop(now + overtoneDur + 0.01);
    }
  }

  _tone({ freq, endFreq = freq, duration = 0.2, type = 'sine', gain = 0.2, delay = 0 }) {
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
    amp.gain.exponentialRampToValueAtTime(gain, now + 0.006);
    amp.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(amp);
    amp.connect(this.outputNode);
    osc.start(now);
    osc.stop(now + duration + 0.015);
  }

  /** Clear audible test click when toggling Sound from Off to On */
  playTestClick() {
    this._woodKnock({
      clickFreq: 1650,
      clickQ: 1.35,
      clickGain: 0.44,
      clickDur: 0.02,
      bodyFreq: 320,
      bodyEndFreq: 180,
      bodyGain: 0.36,
      bodyDur: 0.044,
      overtoneFreq: 840,
      overtoneEndFreq: 560,
      overtoneGain: 0.14,
      overtoneDur: 0.022,
    });
  }

  /** Soft wooden pickup / selection tap */
  playSelect() {
    this._woodKnock({
      clickFreq: 1750,
      clickQ: 1.9,
      clickGain: 0.22,
      clickDur: 0.014,
      bodyFreq: 350,
      bodyEndFreq: 230,
      bodyGain: 0.18,
      bodyDur: 0.03,
      overtoneFreq: 880,
      overtoneEndFreq: 620,
      overtoneGain: 0.07,
      overtoneDur: 0.016,
    });
  }

  /** Subtle muted settle when a dragged piece glides back */
  playReturn() {
    this._woodKnock({
      clickFreq: 1050,
      clickQ: 1.6,
      clickGain: 0.22,
      clickDur: 0.016,
      bodyFreq: 235,
      bodyEndFreq: 145,
      bodyGain: 0.22,
      bodyDur: 0.036,
      overtoneFreq: 540,
      overtoneEndFreq: 380,
      overtoneGain: 0.06,
      overtoneDur: 0.018,
    });
  }

  /**
   * Light, clean wooden tap for placing a cow (~40ms transient + gentle wood tone).
   * Intentionally moderate volume so captures feel noticeably punchier.
   */
  playPlace() {
    this._woodKnock({
      clickFreq: 1420,
      clickQ: 1.45,
      clickGain: 0.34,
      clickDur: 0.018,
      bodyFreq: 290,
      bodyEndFreq: 165,
      bodyGain: 0.3,
      bodyDur: 0.042,
      overtoneFreq: 740,
      overtoneEndFreq: 510,
      overtoneGain: 0.1,
      overtoneDur: 0.02,
    });
  }

  /**
   * Light, clean wooden tap for moving / flying a cow (~40ms).
   */
  playMove(isFly = false) {
    this._woodKnock({
      clickFreq: isFly ? 1620 : 1480,
      clickQ: 1.45,
      clickGain: 0.34,
      clickDur: 0.018,
      bodyFreq: isFly ? 315 : 300,
      bodyEndFreq: isFly ? 180 : 170,
      bodyGain: 0.3,
      bodyDur: 0.04,
      overtoneFreq: isFly ? 820 : 760,
      overtoneEndFreq: isFly ? 560 : 520,
      overtoneGain: 0.1,
      overtoneDur: 0.02,
    });
  }

  /**
   * Punchy, unmistakable chess-style capture takedown (~35–40% louder than a normal move):
   * 1. Sharp woody collision snap (2–3 kHz bandpass burst + crisp crack)
   * 2. ~35ms later: heavier downward pitch-sweep thud (260 Hz -> 90 Hz)
   * On the 2nd hit of a double capture, adds a slightly sharper snap for extra payoff.
   */
  playCapture(isSecondCapture = false) {
    // Stage 1 (0ms): Sharp woody collision snap (2–3 kHz bandpass)
    this._woodKnock({
      delay: 0,
      clickFreq: isSecondCapture ? 2850 : 2400,
      clickQ: isSecondCapture ? 1.05 : 1.15,
      clickGain: isSecondCapture ? 0.66 : 0.6,
      clickDur: 0.024,
      bodyFreq: isSecondCapture ? 460 : 410,
      bodyEndFreq: 210,
      bodyGain: 0.34,
      bodyDur: 0.032,
      bodyFilterFreq: 1400,
      overtoneFreq: isSecondCapture ? 1560 : 1260,
      overtoneEndFreq: isSecondCapture ? 740 : 580,
      overtoneGain: isSecondCapture ? 0.3 : 0.24,
      overtoneDur: 0.024,
    });

    // Stage 2 (+35ms): Heavier downward pitch-sweep thud (260 Hz -> 90 Hz)
    this._woodKnock({
      delay: 0.035,
      clickFreq: 1120,
      clickQ: 1.1,
      clickGain: 0.48,
      clickDur: 0.028,
      bodyFreq: 260,
      bodyEndFreq: 90,
      bodyGain: isSecondCapture ? 0.68 : 0.62,
      bodyDur: 0.095,
      bodyType: 'triangle',
      bodyFilterFreq: 760,
      overtoneFreq: isSecondCapture ? 680 : 600,
      overtoneEndFreq: 280,
      overtoneGain: 0.18,
      overtoneDur: 0.035,
    });

    // Subtle crisp harmonic glint on the 2nd takedown of a double capture
    if (isSecondCapture) {
      this._tone({ freq: 1174.66, duration: 0.09, type: 'sine', gain: 0.12, delay: 0.04 });
    }
  }

  /**
   * Quick, clean two-note chime when a mill triggers pending captures,
   * timed tightly so it never blends into the subsequent capture takedown.
   */
  playMill(millCount = 1) {
    this.playPlace();
    this._tone({ freq: 659.25, duration: 0.14, type: 'sine', gain: 0.2, delay: 0.045 });
    this._tone({ freq: 880.0, duration: 0.18, type: 'sine', gain: 0.22, delay: 0.115 });
    if (millCount >= 2) {
      this._tone({ freq: 1046.5, duration: 0.2, type: 'sine', gain: 0.2, delay: 0.185 });
    }
  }

  /** Subtle wooden tick for Undo */
  playUndo() {
    this._woodKnock({
      clickFreq: 1500,
      clickQ: 1.6,
      clickGain: 0.28,
      clickDur: 0.016,
      bodyFreq: 300,
      bodyEndFreq: 185,
      bodyGain: 0.24,
      bodyDur: 0.038,
      overtoneFreq: 760,
      overtoneEndFreq: 520,
      overtoneGain: 0.08,
      overtoneDur: 0.018,
    });
  }

  /** Soft win / draw acoustic cue */
  playGameOver(isDraw = false) {
    if (isDraw) {
      this._tone({ freq: 440, duration: 0.28, type: 'sine', gain: 0.2, delay: 0.08 });
      this._tone({ freq: 392, duration: 0.38, type: 'sine', gain: 0.18, delay: 0.22 });
      return;
    }
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, idx) => {
      this._tone({
        freq,
        duration: idx === notes.length - 1 ? 0.44 : 0.22,
        type: 'sine',
        gain: 0.2,
        delay: 0.09 + idx * 0.085,
      });
    });
  }
}

export const sound = new SoundEngine();
