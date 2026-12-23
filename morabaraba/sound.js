/**
 * Sample-based wooden audio player for Morabaraba (Chess.com style).
 * Preloads ./sounds/move.wav and ./sounds/capture.wav via fetch() +
 * AudioContext.decodeAudioData() for instant, cleanly overlapping playback on iOS Safari.
 */

const STORAGE_KEY = 'morabaraba_sound_muted';

const SOUND_URLS = Object.freeze({
  move: './sounds/move.wav?v=3',
  capture: './sounds/capture.wav?v=3',
});

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.outputNode = null;
    this.primed = false;
    this.muted = this._readSavedMute();

    // Preloaded raw ArrayBuffers and decoded AudioBuffers
    this.rawPromises = {};
    this.rawBuffers = {};
    this.decodedBuffers = {};
    this.decodePromises = {};

    this._configureAudioSession();
    this._bindUnlockGestures();
    this._preloadRawSamples();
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

  /**
   * Fetches raw WAV bytes immediately on load so decoding is instant on first tap.
   */
  _preloadRawSamples() {
    if (typeof fetch !== 'function') return;
    for (const [name, url] of Object.entries(SOUND_URLS)) {
      this.rawPromises[name] = fetch(url)
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.arrayBuffer();
        })
        .then((arrBuf) => {
          this.rawBuffers[name] = arrBuf;
          if (this.ctx) {
            this._decodeSample(name, this.ctx);
          }
          return arrBuf;
        })
        .catch(() => null);
    }
  }

  _decodeAudioDataCompat(ctx, arrayBuffer) {
    return new Promise((resolve, reject) => {
      try {
        const copy = arrayBuffer.slice(0);
        const maybePromise = ctx.decodeAudioData(copy, resolve, reject);
        if (maybePromise && typeof maybePromise.then === 'function') {
          maybePromise.then(resolve, reject);
        }
      } catch (err) {
        reject(err);
      }
    });
  }

  _decodeSample(name, ctx) {
    if (this.decodedBuffers[name]) {
      return Promise.resolve(this.decodedBuffers[name]);
    }
    if (this.decodePromises[name]) {
      return this.decodePromises[name];
    }

    const rawPromise = this.rawBuffers[name]
      ? Promise.resolve(this.rawBuffers[name])
      : this.rawPromises[name];

    if (!rawPromise) return Promise.resolve(null);

    this.decodePromises[name] = rawPromise
      .then((arrBuf) => {
        if (!arrBuf || !ctx) return null;
        return this._decodeAudioDataCompat(ctx, arrBuf);
      })
      .then((audioBuf) => {
        if (audioBuf) {
          this.decodedBuffers[name] = audioBuf;
        }
        return audioBuf;
      })
      .catch(() => null);

    return this.decodePromises[name];
  }

  _decodeAll(ctx) {
    for (const name of Object.keys(SOUND_URLS)) {
      this._decodeSample(name, ctx);
    }
  }

  _initGraph(ctx) {
    if (this.masterGain) return;

    const master = ctx.createGain();
    master.gain.setValueAtTime(1.0, ctx.currentTime);

    // Gentle safety limiter so overlapping double-captures stay punchy and clean
    if (typeof ctx.createDynamicsCompressor === 'function') {
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.setValueAtTime(-1.5, ctx.currentTime);
      limiter.knee.setValueAtTime(6, ctx.currentTime);
      limiter.ratio.setValueAtTime(10, ctx.currentTime);
      limiter.attack.setValueAtTime(0.002, ctx.currentTime);
      limiter.release.setValueAtTime(0.06, ctx.currentTime);
      master.connect(limiter);
      limiter.connect(ctx.destination);
    } else {
      master.connect(ctx.destination);
    }

    this.masterGain = master;
    this.outputNode = master;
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

      this._decodeAll(this.ctx);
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

  _startDecodedBuffer(ctx, audioBuffer, { gain = 1.0, rate = 1.0, delay = 0 } = {}) {
    if (!audioBuffer || !this.outputNode) return;
    const now = Math.max(ctx.currentTime, 0) + delay;
    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.playbackRate.setValueAtTime(rate, now);

    const amp = ctx.createGain();
    amp.gain.setValueAtTime(gain, now);

    source.connect(amp);
    amp.connect(this.outputNode);
    source.start(now);
  }

  /**
   * Plays a preloaded wooden WAV sample with instant synchronous start when decoded,
   * or right after decoding completes on the very first interaction.
   */
  _playSample(name, opts = {}) {
    const ctx = this._ensureContext();
    if (!ctx) return;

    const decoded = this.decodedBuffers[name];
    if (decoded) {
      this._startDecodedBuffer(ctx, decoded, opts);
      return;
    }

    this._decodeSample(name, ctx).then((audioBuffer) => {
      if (!this.muted && audioBuffer && this.ctx) {
        this._startDecodedBuffer(this.ctx, audioBuffer, opts);
      }
    });
  }

  /** Subtle pure harmonic note used only for mill / game-over cues */
  _chimeNote({ freq, duration = 0.16, gain = 0.18, delay = 0 }) {
    const ctx = this._ensureContext();
    if (!ctx) return;

    const now = Math.max(ctx.currentTime, 0) + delay;
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);

    amp.gain.setValueAtTime(0.0001, now);
    amp.gain.exponentialRampToValueAtTime(gain, now + 0.006);
    amp.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(amp);
    amp.connect(this.outputNode);
    osc.start(now);
    osc.stop(now + duration + 0.015);
  }

  /** Clear audible wooden click when toggling Sound from Off to On */
  playTestClick() {
    this._playSample('move', { gain: 0.92, rate: 1.05 });
  }

  /** Soft wooden pickup / selection tap */
  playSelect() {
    this._playSample('move', { gain: 0.44, rate: 1.26 });
  }

  /** Soft wooden settle when a dragged piece glides back */
  playReturn() {
    this._playSample('move', { gain: 0.52, rate: 0.9 });
  }

  /** Dry wooden placement click */
  playPlace() {
    this._playSample('move', { gain: 0.82, rate: 1.0 });
  }

  /** Dry wooden move / fly click */
  playMove(isFly = false) {
    this._playSample('move', { gain: 0.84, rate: isFly ? 1.07 : 1.02 });
  }

  /**
   * Punchy, two-stage wooden collision sample for captures.
   * On the 2nd hit of a double capture, plays slightly louder and snappier.
   */
  playCapture(isSecondCapture = false) {
    this._playSample('capture', {
      gain: isSecondCapture ? 1.12 : 1.0,
      rate: isSecondCapture ? 1.07 : 1.0,
    });
  }

  /**
   * Grounded wooden placement click + quick two-note chime when a mill triggers captures.
   */
  playMill(millCount = 1) {
    this.playPlace();
    this._chimeNote({ freq: 659.25, duration: 0.14, gain: 0.18, delay: 0.045 });
    this._chimeNote({ freq: 880.0, duration: 0.17, gain: 0.2, delay: 0.115 });
    if (millCount >= 2) {
      this._chimeNote({ freq: 1046.5, duration: 0.2, gain: 0.18, delay: 0.185 });
    }
  }

  /** Soft wooden tick for Undo */
  playUndo() {
    this._playSample('move', { gain: 0.56, rate: 1.15 });
  }

  /** Soft win / draw acoustic cue */
  playGameOver(isDraw = false) {
    if (isDraw) {
      this._chimeNote({ freq: 440, duration: 0.26, gain: 0.18, delay: 0.08 });
      this._chimeNote({ freq: 392, duration: 0.36, gain: 0.16, delay: 0.22 });
      return;
    }
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, idx) => {
      this._chimeNote({
        freq,
        duration: idx === notes.length - 1 ? 0.42 : 0.2,
        gain: 0.18,
        delay: 0.09 + idx * 0.085,
      });
    });
  }
}

export const sound = new SoundEngine();
