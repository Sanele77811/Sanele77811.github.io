import {
  NODES,
  EDGES,
  createInitialState,
  countBoardCows,
  getPlayerPhase,
  getLegalMoves,
  getCapturableNodes,
  getOpponent,
  isNodeInMill,
  applyMove,
} from './rules.js';
import { chooseMove } from './ai.js';
import { sound } from './sound.js?v=3';

const SVG_NS = 'http://www.w3.org/2000/svg';
const BOARD_PADDING = 66;
const GRID_STEP = (600 - BOARD_PADDING * 2) / 6; // 78 SVG units per logical grid step
const HIT_RADIUS = 34; // Generous non-overlapping tap target (< 39 half-step)
const COW_RADIUS = 23;
const DRAG_THRESHOLD_PX = 6;
const SNAP_RADIUS_SVG = 54;
const AI_STEP_DELAY_MS = 400;
const STORAGE_THEME_KEY = 'morabaraba_theme';

const THEMES = Object.freeze({
  ebony: Object.freeze({
    metaColor: '#0f1116',
    boardStops: ['#2e2923', '#1f1b17', '#13110f'],
    socketStops: ['#383026', '#15120f', '#080706'],
    lightStops: ['#fffef9', '#f5e9d3', '#d9c195', '#ae8f60'],
    darkStops: ['#5c606e', '#262933', '#13151c', '#08090d'],
    lightRim: '#e2ba64',
    lightRimOuter: '#5d4420',
    lightGroove: 'rgba(138, 102, 50, 0.34)',
    lightEmblem: '#8a6633',
    darkRim: '#e45b4f',
    darkRimOuter: '#3d100d',
    darkGroove: 'rgba(245, 146, 136, 0.36)',
    darkEmblem: '#f1887d',
    sparkColors: ['#ffd66b', '#ff8c5a', '#fff4d2', '#e45b4f'],
  }),
  savanna: Object.freeze({
    metaColor: '#18110c',
    boardStops: ['#d3a46d', '#b9834b', '#966232'],
    socketStops: ['#6d4827', '#352010', '#1d1007'],
    lightStops: ['#fffef8', '#f3e4cc', '#d6bc93', '#ad8f65'],
    darkStops: ['#565f6d', '#222730', '#11141a', '#080a0d'],
    lightRim: '#7a5635',
    lightRimOuter: '#3c2614',
    lightGroove: 'rgba(116, 82, 50, 0.32)',
    lightEmblem: '#7c5837',
    darkRim: '#dce5ef',
    darkRimOuter: '#141920',
    darkGroove: 'rgba(220, 230, 242, 0.34)',
    darkEmblem: '#cdd8e6',
    sparkColors: ['#ffd46b', '#f29f4b', '#fff2cc', '#e35d49'],
  }),
  emerald: Object.freeze({
    metaColor: '#0c1d18',
    boardStops: ['#1f5a47', '#154133', '#0c2920'],
    socketStops: ['#2b6652', '#0d2b21', '#061711'],
    lightStops: ['#fffef9', '#f2e8d4', '#d4c19a', '#ab9264'],
    darkStops: ['#505c66', '#1c242b', '#0f1419', '#070a0c'],
    lightRim: '#cfa74e',
    lightRimOuter: '#4c3812',
    lightGroove: 'rgba(138, 108, 46, 0.34)',
    lightEmblem: '#8c6d2c',
    darkRim: '#dce5ed',
    darkRimOuter: '#0e151a',
    darkGroove: 'rgba(220, 232, 240, 0.34)',
    darkEmblem: '#d4e0ea',
    sparkColors: ['#f7d574', '#69ebb4', '#fff5d6', '#e86852'],
  }),
});

const PHASE_LABELS = {
  placing: 'Placing',
  moving: 'Moving',
  flying: 'Flying',
};

const PLAYER_LABELS = {
  light: 'Light',
  dark: 'Dark',
};

const DIFF_HINTS = {
  easy: 'Casual opponent — playful mix of random and basic mill moves.',
  medium: 'Tactical alpha-beta search (depth 2–3) — balanced challenge.',
  hard: 'Deep positional search (depth 4–5) for mills, forks, and traps.',
};

const COLOR_HINTS = {
  light: 'You play Light and place the first cow.',
  dark: 'You play Dark — AI (Light) moves first.',
  random: 'Randomly assigns Light or Dark on every new game.',
};

const END_REASON_LABELS = {
  'insufficient-cows': 'Opponent reduced below 3 cows.',
  'no-legal-moves': 'Opponent has no legal moves.',
  'threefold-repetition': 'Threefold position repetition.',
  'flying-draw': '10 moves without capture while flying.',
  'no-capture-limit': '50 moves without capture.',
  'board-full': 'Board filled with no captures.',
};

function nodeCoords(nodeId) {
  const n = NODES[nodeId];
  return {
    cx: BOARD_PADDING + n.x * GRID_STEP,
    cy: BOARD_PADDING + n.y * GRID_STEP,
  };
}

function createSvgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [key, val] of Object.entries(attrs)) {
    el.setAttribute(key, String(val));
  }
  return el;
}

/**
 * Builds a weighted 3D-style Morabaraba cow token with layered dome highlights,
 * crisp metallic rim, directional shadow, and an etched minimal cow-horn emblem.
 */
function buildCowVisual(owner, cx, cy, themeConfig, { filterId = 'piece-shadow' } = {}) {
  const frag = document.createDocumentFragment();
  const isLight = owner === 'light';
  const rimColor = isLight ? themeConfig.lightRim : themeConfig.darkRim;
  const rimOuter = isLight ? themeConfig.lightRimOuter : themeConfig.darkRimOuter;
  const grooveColor = isLight ? themeConfig.lightGroove : themeConfig.darkGroove;
  const emblemColor = isLight ? themeConfig.lightEmblem : themeConfig.darkEmblem;

  // 1. Metallic bezel base with directional shadow
  frag.appendChild(
    createSvgEl('circle', {
      cx,
      cy,
      r: COW_RADIUS,
      fill: rimColor,
      stroke: rimOuter,
      'stroke-width': 1.15,
      filter: `url(#${filterId})`,
    })
  );

  // 2. Weighted 3D domed center disc
  frag.appendChild(
    createSvgEl('circle', {
      cx,
      cy,
      r: COW_RADIUS - 2.6,
      fill: isLight ? 'url(#cow-light-grad)' : 'url(#cow-dark-grad)',
      stroke: isLight ? 'rgba(255, 255, 255, 0.45)' : 'rgba(255, 255, 255, 0.16)',
      'stroke-width': 0.9,
    })
  );

  // 3. Turned inner lathe ring
  frag.appendChild(
    createSvgEl('circle', {
      cx,
      cy,
      r: 15.2,
      fill: 'none',
      stroke: grooveColor,
      'stroke-width': 1.35,
    })
  );

  // 4. Top-left curved specular rim sheen
  frag.appendChild(
    createSvgEl('path', {
      d: `M ${cx - 12.2} ${cy - 7.5} A 14.5 14.5 0 0 1 ${cx + 6.2} ${cy - 13.0}`,
      fill: 'none',
      stroke: isLight ? 'rgba(255, 255, 255, 0.65)' : 'rgba(255, 255, 255, 0.34)',
      'stroke-width': 1.9,
      'stroke-linecap': 'round',
    })
  );

  // 5. Minimal geometric Nguni cow-horn & diamond emblem etched in center
  frag.appendChild(
    createSvgEl('path', {
      d: `M ${cx - 6.8} ${cy - 4.2} C ${cx - 5.2} ${cy + 1.8}, ${cx + 5.2} ${cy + 1.8}, ${cx + 6.8} ${cy - 4.2}`,
      fill: 'none',
      stroke: emblemColor,
      'stroke-width': 1.75,
      'stroke-linecap': 'round',
      opacity: isLight ? 0.85 : 0.92,
    })
  );
  frag.appendChild(
    createSvgEl('path', {
      d: `M ${cx} ${cy + 1.9} L ${cx + 2.3} ${cy + 4.4} L ${cx} ${cy + 6.9} L ${cx - 2.3} ${cy + 4.4} Z`,
      fill: emblemColor,
      opacity: isLight ? 0.78 : 0.88,
    })
  );

  return frag;
}

/**
 * Lightweight 60fps Canvas particle controller for board capture/mill sparks
 * and full-viewport victory golden confetti. Auto-sleeps when idle.
 */
class ParticleSystem {
  constructor(boardCanvas, victoryCanvas) {
    this.boardCanvas = boardCanvas;
    this.victoryCanvas = victoryCanvas;
    this.boardCtx = boardCanvas ? boardCanvas.getContext('2d') : null;
    this.victoryCtx = victoryCanvas ? victoryCanvas.getContext('2d') : null;
    this.boardParticles = [];
    this.victoryParticles = [];
    this.rafId = null;
    this.lastTime = 0;
    this.reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  _syncCanvasSize(canvas, ctx) {
    if (!canvas || !ctx) return null;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(rect.width * dpr);
    const targetH = Math.round(rect.height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { w: rect.width, h: rect.height };
  }

  spawnBoardBurst(svgX, svgY, colors, count = 20, power = 1) {
    if (this.reducedMotion || !this.boardCanvas) return;
    const dims = this._syncCanvasSize(this.boardCanvas, this.boardCtx);
    if (!dims) return;

    const px = (svgX / 600) * dims.w;
    const py = (svgY / 600) * dims.h;

    for (let i = 0; i < count; i += 1) {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.45;
      const speed = (65 + Math.random() * 145) * power;
      this.boardParticles.push({
        x: px,
        y: py,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: 1.8 + Math.random() * 2.8,
        life: 0,
        maxLife: 0.28 + Math.random() * 0.22,
        color: colors[i % colors.length],
        glow: i % 3 === 0,
      });
    }
    this._ensureRunning();
  }

  spawnMillSparkles(mill, colors) {
    if (this.reducedMotion || !this.boardCanvas) return;
    const dims = this._syncCanvasSize(this.boardCanvas, this.boardCtx);
    if (!dims) return;

    const p0 = nodeCoords(mill[0]);
    const p2 = nodeCoords(mill[2]);
    const count = 12;
    for (let i = 0; i < count; i += 1) {
      const t = i / (count - 1);
      const sx = p0.cx + (p2.cx - p0.cx) * t;
      const sy = p0.cy + (p2.cy - p0.cy) * t;
      const angle = Math.random() * Math.PI * 2;
      const speed = 18 + Math.random() * 44;
      this.boardParticles.push({
        x: (sx / 600) * dims.w,
        y: (sy / 600) * dims.h,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 12,
        size: 1.6 + Math.random() * 2.1,
        life: 0,
        maxLife: 0.34 + Math.random() * 0.22,
        color: colors[i % colors.length],
        glow: true,
      });
    }
    this._ensureRunning();
  }

  spawnVictoryConfetti() {
    if (this.reducedMotion || !this.victoryCanvas) return;
    const dims = this._syncCanvasSize(this.victoryCanvas, this.victoryCtx);
    if (!dims) return;

    const palette = ['#ffd86b', '#f2b84b', '#fff5d6', '#e89b3c', '#ffefba', '#d9912b'];
    const cx = dims.w * 0.5;
    const cy = dims.h * 0.36;

    for (let i = 0; i < 88; i += 1) {
      const angle = -Math.PI * 0.5 + (Math.random() - 0.5) * Math.PI * 1.45;
      const speed = 130 + Math.random() * 290;
      this.victoryParticles.push({
        x: cx + (Math.random() - 0.5) * dims.w * 0.32,
        y: cy + (Math.random() - 0.5) * 40,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 60,
        w: 4.5 + Math.random() * 5,
        h: 2.8 + Math.random() * 3.5,
        rot: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 9,
        wobble: Math.random() * Math.PI * 2,
        life: 0,
        maxLife: 1.7 + Math.random() * 1.1,
        color: palette[i % palette.length],
        isEmber: i % 4 === 0,
      });
    }
    this._ensureRunning();
  }

  clearAll() {
    this.boardParticles.length = 0;
    this.victoryParticles.length = 0;
    if (this.boardCtx && this.boardCanvas) {
      this.boardCtx.clearRect(0, 0, this.boardCanvas.width, this.boardCanvas.height);
    }
    if (this.victoryCtx && this.victoryCanvas) {
      this.victoryCtx.clearRect(0, 0, this.victoryCanvas.width, this.victoryCanvas.height);
    }
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  _ensureRunning() {
    if (this.rafId !== null) return;
    this.lastTime = performance.now();
    this.rafId = window.requestAnimationFrame((now) => this._tick(now));
  }

  _tick(now) {
    const dt = Math.min(0.05, (now - this.lastTime) / 1000);
    this.lastTime = now;

    // 1. Update & render board sparks
    if (this.boardCtx && this.boardCanvas) {
      const dims = this._syncCanvasSize(this.boardCanvas, this.boardCtx);
      if (dims) {
        this.boardCtx.clearRect(0, 0, dims.w, dims.h);
        const drag = Math.pow(0.06, dt);
        for (let i = this.boardParticles.length - 1; i >= 0; i -= 1) {
          const p = this.boardParticles[i];
          p.life += dt;
          if (p.life >= p.maxLife) {
            this.boardParticles.splice(i, 1);
            continue;
          }
          p.vx *= drag;
          p.vy = p.vy * drag + 65 * dt;
          p.x += p.vx * dt;
          p.y += p.vy * dt;

          const alpha = 1 - p.life / p.maxLife;
          const r = p.size * (0.45 + alpha * 0.55);
          this.boardCtx.globalAlpha = alpha;
          this.boardCtx.fillStyle = p.color;
          this.boardCtx.beginPath();
          this.boardCtx.arc(p.x, p.y, r, 0, Math.PI * 2);
          this.boardCtx.fill();
        }
        this.boardCtx.globalAlpha = 1;
      }
    }

    // 2. Update & render victory confetti / embers
    if (this.victoryCtx && this.victoryCanvas) {
      const dims = this._syncCanvasSize(this.victoryCanvas, this.victoryCtx);
      if (dims) {
        this.victoryCtx.clearRect(0, 0, dims.w, dims.h);
        const airDrag = Math.pow(0.32, dt);
        for (let i = this.victoryParticles.length - 1; i >= 0; i -= 1) {
          const p = this.victoryParticles[i];
          p.life += dt;
          if (p.life >= p.maxLife) {
            this.victoryParticles.splice(i, 1);
            continue;
          }
          p.vx *= airDrag;
          p.vy = p.vy * airDrag + 290 * dt;
          p.wobble += 6 * dt;
          p.x += (p.vx + Math.sin(p.wobble) * 24) * dt;
          p.y += p.vy * dt;
          p.rot += p.vRot * dt;

          const remain = 1 - p.life / p.maxLife;
          const alpha = remain < 0.3 ? remain / 0.3 : 1;
          this.victoryCtx.save();
          this.victoryCtx.globalAlpha = alpha * 0.94;
          this.victoryCtx.translate(p.x, p.y);
          this.victoryCtx.rotate(p.rot);
          this.victoryCtx.fillStyle = p.color;
          if (p.isEmber) {
            this.victoryCtx.beginPath();
            this.victoryCtx.arc(0, 0, p.h * 0.7, 0, Math.PI * 2);
            this.victoryCtx.fill();
          } else {
            this.victoryCtx.fillRect(-p.w * 0.5, -p.h * 0.5, p.w, p.h);
          }
          this.victoryCtx.restore();
        }
        this.victoryCtx.globalAlpha = 1;
      }
    }

    if (this.boardParticles.length > 0 || this.victoryParticles.length > 0) {
      this.rafId = window.requestAnimationFrame((t) => this._tick(t));
    } else {
      this.rafId = null;
    }
  }
}

class MorabarabaApp {
  constructor() {
    // Theme configuration (persisted in localStorage, Royal Ebony default)
    this.theme = this._readSavedTheme();

    // Game mode configuration (defaults shown in initial Setup modal)
    this.mode = 'ai'; // '2p' | 'ai'
    this.aiDifficulty = 'medium'; // 'easy' | 'medium' | 'hard'
    this.colorPreference = 'light'; // 'light' | 'dark' | 'random'
    this.humanColor = 'light';
    this.aiColor = 'dark';
    this.hasStartedGame = false;
    this.assignedSideLabel = null;
    this.gameOverDismissed = false;

    // Draft selections inside Setup Modal
    this.draftMode = this.mode;
    this.draftDifficulty = this.aiDifficulty;
    this.draftColorPref = this.colorPreference;

    // Game & interaction state
    this.state = createInitialState();
    this.undoSnapshot = null;
    this.selectedNode = null;
    this.newlyPlacedNode = null;
    this.hiddenNode = null;

    // Async timers / animation handles
    this.aiTimerId = null;
    this.animFrameId = null;
    this.shakeTimerId = null;
    this.isAiThinking = false;
    this.isAnimating = false;

    // Active drag state
    this.drag = null;

    // DOM references
    this.elMetaThemeColor = document.getElementById('meta-theme-color');
    this.elBtnSettings = document.getElementById('btn-settings');
    this.elCardLight = document.getElementById('player-card-light');
    this.elCardDark = document.getElementById('player-card-dark');
    this.elRoleLight = document.getElementById('role-light');
    this.elRoleDark = document.getElementById('role-dark');
    this.elPhaseTagLight = document.getElementById('phase-tag-light');
    this.elPhaseTagDark = document.getElementById('phase-tag-dark');
    this.elHandLight = document.getElementById('hand-light');
    this.elHandDark = document.getElementById('hand-dark');
    this.elBoardLight = document.getElementById('board-light');
    this.elBoardDark = document.getElementById('board-dark');

    // Slim toolbar above the board
    this.elCapturePill = document.getElementById('capture-pill');
    this.elSidePill = document.getElementById('side-pill');
    this.elBtnSound = document.getElementById('btn-sound');
    this.elIconSoundOn = document.getElementById('icon-sound-on');
    this.elIconSoundOff = document.getElementById('icon-sound-off');

    // Bottom bar controls (Undo & Reset)
    this.elBtnUndo = document.getElementById('btn-undo');
    this.elBtnReset = document.getElementById('btn-reset');

    // Setup modal DOM
    this.elSetupModal = document.getElementById('setup-modal');
    this.elSetupTitle = document.getElementById('setup-modal-title');
    this.elSetupSubtitle = document.getElementById('setup-modal-subtitle');
    this.elSetupAiOptions = document.getElementById('setup-ai-options');
    this.elSetupDiffHint = document.getElementById('setup-diff-hint');
    this.elSetupColorHint = document.getElementById('setup-color-hint');
    this.elSetupActions = document.getElementById('setup-modal-actions');
    this.elBtnSetupClose = document.getElementById('btn-setup-close');
    this.elBtnSetupCancel = document.getElementById('btn-setup-cancel');
    this.elBtnSetupStart = document.getElementById('btn-setup-start');

    // Game Over overlay DOM
    this.elGameOverModal = document.getElementById('gameover-modal');
    this.elGameOverEyebrow = document.getElementById('gameover-eyebrow');
    this.elGameOverTitle = document.getElementById('gameover-title');
    this.elGameOverReason = document.getElementById('gameover-reason');
    this.elBtnGameOverClose = document.getElementById('btn-gameover-close');
    this.elBtnGameOverSetup = document.getElementById('btn-gameover-setup');
    this.elBtnPlayAgain = document.getElementById('btn-play-again');

    // Board & SVG layers
    this.elBoardFrame = document.getElementById('board-frame');
    this.boardSvg = document.getElementById('board-svg');
    this.layerLines = document.getElementById('layer-lines');
    this.layerMills = document.getElementById('layer-mills');
    this.layerPips = document.getElementById('layer-pips');
    this.layerTargets = document.getElementById('layer-targets');
    this.layerPieces = document.getElementById('layer-pieces');
    this.layerFx = document.getElementById('layer-fx');
    this.layerHits = document.getElementById('layer-hits');
    this.layerDrag = document.getElementById('layer-drag');

    // 60fps Particle FX controller
    this.fx = new ParticleSystem(
      document.getElementById('fx-canvas'),
      document.getElementById('victory-canvas')
    );

    this._applyTheme(this.theme, { persist: false, skipRender: true });
    this._buildStaticBoard();
    this._bindBoardPointers();
    this._bindControls();
    this._bindSetupModal();
    this._bindGameOverModal();
    this._syncSoundButton();
    this.render();

    // Immediately show Game Setup on launch; do NOT start AI until Start Game is tapped
    this._openSetupModal({ isLaunch: true });
  }

  _readSavedTheme() {
    try {
      const saved = window.localStorage.getItem(STORAGE_THEME_KEY);
      if (saved && THEMES[saved]) return saved;
    } catch {
      // Ignore storage errors
    }
    return 'ebony';
  }

  _applyTheme(themeKey, { persist = true, skipRender = false } = {}) {
    const key = THEMES[themeKey] ? themeKey : 'ebony';
    const cfg = THEMES[key];
    this.theme = key;

    document.documentElement.setAttribute('data-theme', key);
    if (this.elMetaThemeColor) {
      this.elMetaThemeColor.setAttribute('content', cfg.metaColor);
    }

    // Sync SVG gradient stops directly for 100% consistent iOS WebKit rendering
    const setStops = (prefix, stops) => {
      for (let i = 0; i < stops.length; i += 1) {
        const el = document.getElementById(`${prefix}-${i}`);
        if (el) el.setAttribute('stop-color', stops[i]);
      }
    };
    setStops('grad-board', cfg.boardStops);
    setStops('grad-socket', cfg.socketStops);
    setStops('grad-light', cfg.lightStops);
    setStops('grad-dark', cfg.darkStops);

    if (persist) {
      try {
        window.localStorage.setItem(STORAGE_THEME_KEY, key);
      } catch {
        // Ignore storage errors
      }
    }

    if (!skipRender) {
      this.render();
    }
  }

  _getThemeConfig() {
    return THEMES[this.theme] || THEMES.ebony;
  }

  _isAiTurn(state = this.state) {
    return (
      this.hasStartedGame &&
      this.mode === 'ai' &&
      state.status === 'playing' &&
      state.currentPlayer === this.aiColor
    );
  }

  _isInputLocked() {
    return !this.hasStartedGame || this.isAnimating || this.isAiThinking || this._isAiTurn();
  }

  _cancelPendingWork() {
    if (this.aiTimerId !== null) {
      window.clearTimeout(this.aiTimerId);
      this.aiTimerId = null;
    }
    if (this.animFrameId !== null) {
      window.cancelAnimationFrame(this.animFrameId);
      this.animFrameId = null;
    }
    if (this.shakeTimerId !== null) {
      window.clearTimeout(this.shakeTimerId);
      this.shakeTimerId = null;
    }
    this.isAiThinking = false;
    this.isAnimating = false;
    this.drag = null;
    this.hiddenNode = null;
    this.boardSvg.classList.remove('is-dragging');
    this.elBoardFrame.classList.remove('is-shaking', 'is-shaking-hard');
    this.layerDrag.replaceChildren();
    this.layerFx.replaceChildren();
  }

  _buildStaticBoard() {
    // 1. Layered inlaid / carved board lines
    for (const [a, b] of EDGES) {
      const p1 = nodeCoords(a);
      const p2 = nodeCoords(b);

      this.layerLines.appendChild(
        createSvgEl('line', {
          x1: p1.cx,
          y1: p1.cy + 1.3,
          x2: p2.cx,
          y2: p2.cy + 1.3,
          class: 'board-line-groove',
        })
      );
      this.layerLines.appendChild(
        createSvgEl('line', {
          x1: p1.cx,
          y1: p1.cy,
          x2: p2.cx,
          y2: p2.cy,
          class: 'board-line',
        })
      );
      this.layerLines.appendChild(
        createSvgEl('line', {
          x1: p1.cx,
          y1: p1.cy - 0.7,
          x2: p2.cx,
          y2: p2.cy - 0.7,
          class: 'board-line-sheen',
        })
      );
    }

    // 2. 24 Recessed intersection sockets
    for (let i = 0; i < NODES.length; i += 1) {
      const { cx, cy } = nodeCoords(i);
      const socket = createSvgEl('g', { class: 'node-socket' });
      socket.appendChild(createSvgEl('circle', { cx, cy: cy + 0.6, r: 9.2, class: 'socket-rim' }));
      socket.appendChild(createSvgEl('circle', { cx, cy, r: 8.1, class: 'socket-well' }));
      socket.appendChild(createSvgEl('circle', { cx, cy, r: 2.2, class: 'socket-pin' }));
      this.layerPips.appendChild(socket);
    }

    // 3. Generous invisible tap targets
    for (let i = 0; i < NODES.length; i += 1) {
      const { cx, cy } = nodeCoords(i);
      const hit = createSvgEl('circle', {
        cx,
        cy,
        r: HIT_RADIUS,
        class: 'hit-target',
        'data-node': i,
        role: 'button',
        tabindex: '0',
        'aria-label': `Intersection ${NODES[i].label}`,
      });
      hit.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          sound.unlock();
          this.handleNodeTap(i);
        }
      });
      this.layerHits.appendChild(hit);
    }
  }

  _spawnLandingPulse(nodeId) {
    const { cx, cy } = nodeCoords(nodeId);
    const ring = createSvgEl('circle', {
      cx,
      cy,
      r: COW_RADIUS,
      class: 'landing-pulse',
    });
    this.layerFx.appendChild(ring);
    window.setTimeout(() => ring.remove(), 400);
  }

  _triggerCaptureFx(targetNodeId, capturedOwner, isSecondCapture) {
    const { cx, cy } = nodeCoords(targetNodeId);
    const themeCfg = this._getThemeConfig();

    // 1. Subtle 2–3px board shake (re-triggered cleanly for sequential double captures)
    this.elBoardFrame.classList.remove('is-shaking', 'is-shaking-hard');
    void this.elBoardFrame.offsetWidth;
    const shakeClass = isSecondCapture ? 'is-shaking-hard' : 'is-shaking';
    this.elBoardFrame.classList.add(shakeClass);
    if (this.shakeTimerId !== null) window.clearTimeout(this.shakeTimerId);
    this.shakeTimerId = window.setTimeout(() => {
      this.elBoardFrame.classList.remove('is-shaking', 'is-shaking-hard');
      this.shakeTimerId = null;
    }, 270);

    // 2. Fast shrink-out animation on the captured cow + impact flash ring
    const flash = createSvgEl('circle', {
      cx,
      cy,
      r: COW_RADIUS + 2,
      class: 'capture-flash-ring',
    });
    const ghost = createSvgEl('g', { class: 'captured-ghost' });
    ghost.appendChild(buildCowVisual(capturedOwner, cx, cy, themeCfg, { filterId: 'piece-shadow' }));
    this.layerFx.appendChild(flash);
    this.layerFx.appendChild(ghost);
    window.setTimeout(() => {
      flash.remove();
      ghost.remove();
    }, 280);

    // 3. 60fps Canvas spark burst
    this.fx.spawnBoardBurst(
      cx,
      cy,
      themeCfg.sparkColors,
      isSecondCapture ? 28 : 20,
      isSecondCapture ? 1.2 : 1.0
    );
  }

  _clientToSvg(clientX, clientY) {
    const ctm = this.boardSvg.getScreenCTM();
    if (!ctm) return { x: 300, y: 300 };
    const pt = this.boardSvg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const svgPt = pt.matrixTransform(ctm.inverse());
    return { x: svgPt.x, y: svgPt.y };
  }

  _findNodeAtSvgPoint(x, y, maxRadius = HIT_RADIUS) {
    let best = null;
    let bestDist = maxRadius;
    for (let i = 0; i < NODES.length; i += 1) {
      const { cx, cy } = nodeCoords(i);
      const d = Math.hypot(x - cx, y - cy);
      if (d <= bestDist) {
        bestDist = d;
        best = i;
      }
    }
    return best;
  }

  _findSnapTarget(rawX, rawY, liftedX, liftedY, legalDestinations) {
    let best = null;
    let bestDist = SNAP_RADIUS_SVG;
    for (const nodeId of legalDestinations) {
      const { cx, cy } = nodeCoords(nodeId);
      const dist = Math.min(
        Math.hypot(liftedX - cx, liftedY - cy),
        Math.hypot(rawX - cx, rawY - cy)
      );
      if (dist <= bestDist) {
        bestDist = dist;
        best = nodeId;
      }
    }
    return best;
  }

  _bindBoardPointers() {
    this.boardSvg.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      sound.unlock();
      if (this._isInputLocked() || this.state.status !== 'playing') return;

      const svgPt = this._clientToSvg(e.clientX, e.clientY);
      const nodeId = this._findNodeAtSvgPoint(svgPt.x, svgPt.y, HIT_RADIUS + 4);
      if (nodeId === null) return;

      const phase = getPlayerPhase(this.state, this.state.currentPlayer);
      const canDragPhase =
        this.state.pendingCaptures === 0 && (phase === 'moving' || phase === 'flying');
      const legalMoves = getLegalMoves(this.state);
      const legalDestsFromNode = canDragPhase
        ? legalMoves.filter((m) => m.from === nodeId).map((m) => m.to)
        : [];

      if (
        canDragPhase &&
        this.state.board[nodeId] === this.state.currentPlayer &&
        legalDestsFromNode.length > 0
      ) {
        this.drag = {
          pointerId: e.pointerId,
          pointerType: e.pointerType,
          originNode: nodeId,
          owner: this.state.currentPlayer,
          legalDestinations: legalDestsFromNode,
          startClientX: e.clientX,
          startClientY: e.clientY,
          currentX: nodeCoords(nodeId).cx,
          currentY: nodeCoords(nodeId).cy,
          active: false,
          hoverTarget: null,
          dragEl: null,
        };
        try {
          this.boardSvg.setPointerCapture(e.pointerId);
        } catch {
          // Ignore if capture is unsupported
        }
        e.preventDefault();
        return;
      }

      e.preventDefault();
      this.handleNodeTap(nodeId);
    });

    this.boardSvg.addEventListener('pointermove', (e) => {
      if (!this.drag || e.pointerId !== this.drag.pointerId) return;

      const dx = e.clientX - this.drag.startClientX;
      const dy = e.clientY - this.drag.startClientY;

      if (!this.drag.active) {
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
        this._activateDrag(e);
      }

      e.preventDefault();
      this._updateDragPosition(e);
    });

    const finishDrag = (e, cancelled) => {
      if (!this.drag || e.pointerId !== this.drag.pointerId) return;
      const drag = this.drag;
      this.drag = null;

      try {
        if (this.boardSvg.hasPointerCapture(e.pointerId)) {
          this.boardSvg.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }

      if (!drag.active) {
        if (!cancelled) {
          this.handleNodeTap(drag.originNode);
        }
        return;
      }

      this.boardSvg.classList.remove('is-dragging');

      const dropTarget = !cancelled ? drag.hoverTarget : null;
      if (dropTarget !== null) {
        const legalMoves = getLegalMoves(this.state);
        const move = legalMoves.find((m) => m.from === drag.originNode && m.to === dropTarget);
        if (move) {
          const dest = nodeCoords(dropTarget);
          this._animateDragElement(
            drag.dragEl,
            drag.currentX,
            drag.currentY,
            dest.cx,
            dest.cy,
            1.16,
            1.0,
            85,
            () => {
              this.hiddenNode = null;
              this.layerDrag.replaceChildren();
              this._commitMove(move, { fromDrag: true });
            }
          );
          return;
        }
      }

      sound.playReturn();
      const origin = nodeCoords(drag.originNode);
      this._animateDragElement(
        drag.dragEl,
        drag.currentX,
        drag.currentY,
        origin.cx,
        origin.cy,
        1.16,
        1.0,
        180,
        () => {
          this.hiddenNode = null;
          this.layerDrag.replaceChildren();
          this.render();
        }
      );
    };

    this.boardSvg.addEventListener('pointerup', (e) => finishDrag(e, false));
    this.boardSvg.addEventListener('pointercancel', (e) => finishDrag(e, true));
  }

  _activateDrag(e) {
    const drag = this.drag;
    drag.active = true;
    this.selectedNode = drag.originNode;
    this.hiddenNode = drag.originNode;
    this.newlyPlacedNode = null;
    this.boardSvg.classList.add('is-dragging');
    sound.playSelect();

    const g = createSvgEl('g', { class: 'drag-cow' });
    g.appendChild(
      buildCowVisual(drag.owner, 0, 0, this._getThemeConfig(), { filterId: 'drag-shadow' })
    );
    this.layerDrag.replaceChildren(g);
    drag.dragEl = g;

    this.render();
    this._updateDragPosition(e);
  }

  _updateDragPosition(e) {
    const drag = this.drag;
    const raw = this._clientToSvg(e.clientX, e.clientY);
    const thumbOffset = drag.pointerType === 'touch' ? -28 : -10;
    const liftedX = Math.max(24, Math.min(576, raw.x));
    const liftedY = Math.max(24, Math.min(576, raw.y + thumbOffset));

    drag.currentX = liftedX;
    drag.currentY = liftedY;

    if (drag.dragEl) {
      drag.dragEl.setAttribute(
        'transform',
        `translate(${liftedX.toFixed(1)}, ${liftedY.toFixed(1)}) scale(1.18)`
      );
    }

    const nextHover = this._findSnapTarget(
      raw.x,
      raw.y,
      liftedX,
      liftedY,
      drag.legalDestinations
    );
    if (nextHover !== drag.hoverTarget) {
      drag.hoverTarget = nextHover;
      this._renderBoard();
    }
  }

  _animateDragElement(el, fromX, fromY, toX, toY, fromScale, toScale, durationMs, onDone) {
    this.isAnimating = true;
    const startTime = performance.now();

    const step = (now) => {
      const t = Math.min(1, (now - startTime) / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      const x = fromX + (toX - fromX) * eased;
      const y = fromY + (toY - fromY) * eased;
      const sc = fromScale + (toScale - fromScale) * eased;

      if (el) {
        el.setAttribute(
          'transform',
          `translate(${x.toFixed(1)}, ${y.toFixed(1)}) scale(${sc.toFixed(3)})`
        );
      }

      if (t < 1) {
        this.animFrameId = window.requestAnimationFrame(step);
      } else {
        this.animFrameId = null;
        this.isAnimating = false;
        onDone();
      }
    };

    this.animFrameId = window.requestAnimationFrame(step);
  }

  _animateAndCommitMove(move) {
    if (move.type !== 'move' && move.type !== 'fly') {
      this._commitMove(move);
      return;
    }

    const owner = this.state.currentPlayer;
    const from = nodeCoords(move.from);
    const to = nodeCoords(move.to);
    const isFly = move.type === 'fly';
    const duration = isFly ? 250 : 195;

    this.hiddenNode = move.from;
    this.selectedNode = null;
    this.render();

    const g = createSvgEl('g', { class: 'drag-cow' });
    g.appendChild(
      buildCowVisual(owner, 0, 0, this._getThemeConfig(), {
        filterId: isFly ? 'drag-shadow' : 'piece-shadow',
      })
    );
    this.layerDrag.replaceChildren(g);

    this.isAnimating = true;
    const startTime = performance.now();

    const step = (now) => {
      const t = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      const arcLift = Math.sin(t * Math.PI) * (isFly ? 22 : 7);
      const scale = 1 + Math.sin(t * Math.PI) * (isFly ? 0.16 : 0.06);
      const x = from.cx + (to.cx - from.cx) * eased;
      const y = from.cy + (to.cy - from.cy) * eased - arcLift;

      g.setAttribute(
        'transform',
        `translate(${x.toFixed(1)}, ${y.toFixed(1)}) scale(${scale.toFixed(3)})`
      );

      if (t < 1) {
        this.animFrameId = window.requestAnimationFrame(step);
      } else {
        this.animFrameId = null;
        this.isAnimating = false;
        this.hiddenNode = null;
        this.layerDrag.replaceChildren();
        this._commitMove(move, { fromAnimation: true });
      }
    };

    this.animFrameId = window.requestAnimationFrame(step);
  }

  _bindControls() {
    this.elBtnUndo.addEventListener('click', () => {
      sound.unlock();
      this.handleUndo();
    });
    this.elBtnReset.addEventListener('click', () => {
      sound.unlock();
      this.startNewGame();
    });
    this.elBtnSound.addEventListener('click', () => {
      sound.toggleMute();
      this._syncSoundButton();
    });
    this.elBtnSettings.addEventListener('click', () => {
      sound.unlock();
      this._openSetupModal({ isLaunch: !this.hasStartedGame });
    });
  }

  _bindSetupModal() {
    const closeIfAllowed = () => {
      if (!this.hasStartedGame) return;
      this.elSetupModal.hidden = true;
    };

    this.elBtnSetupClose.addEventListener('click', closeIfAllowed);
    this.elBtnSetupCancel.addEventListener('click', closeIfAllowed);
    this.elSetupModal.addEventListener('click', (e) => {
      if (e.target === this.elSetupModal) closeIfAllowed();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !this.elSetupModal.hidden) closeIfAllowed();
    });

    // Live-preview and persist Board Theme selection immediately
    this.elSetupModal.querySelectorAll('[data-setup-theme]').forEach((btn) => {
      btn.addEventListener('click', () => {
        sound.unlock();
        const chosenTheme = btn.getAttribute('data-setup-theme');
        sound.playSelect();
        this._applyTheme(chosenTheme, { persist: true });
        this._syncSetupModal();
      });
    });

    this.elSetupModal.querySelectorAll('[data-setup-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        sound.unlock();
        this.draftMode = btn.getAttribute('data-setup-mode');
        sound.playSelect();
        this._syncSetupModal();
      });
    });

    this.elSetupModal.querySelectorAll('[data-setup-diff]').forEach((btn) => {
      btn.addEventListener('click', () => {
        sound.unlock();
        this.draftDifficulty = btn.getAttribute('data-setup-diff');
        sound.playSelect();
        this._syncSetupModal();
      });
    });

    this.elSetupModal.querySelectorAll('[data-setup-color]').forEach((btn) => {
      btn.addEventListener('click', () => {
        sound.unlock();
        this.draftColorPref = btn.getAttribute('data-setup-color');
        sound.playSelect();
        this._syncSetupModal();
      });
    });

    this.elBtnSetupStart.addEventListener('click', () => {
      sound.unlock();
      this.mode = this.draftMode;
      this.aiDifficulty = this.draftDifficulty;
      this.colorPreference = this.draftColorPref;
      this.hasStartedGame = true;
      this.elSetupModal.hidden = true;
      this.startNewGame();
    });
  }

  _bindGameOverModal() {
    this.elBtnGameOverClose.addEventListener('click', () => {
      this.gameOverDismissed = true;
      this.elGameOverModal.hidden = true;
    });
    this.elGameOverModal.addEventListener('click', (e) => {
      if (e.target === this.elGameOverModal) {
        this.gameOverDismissed = true;
        this.elGameOverModal.hidden = true;
      }
    });
    this.elBtnPlayAgain.addEventListener('click', () => {
      sound.unlock();
      this.startNewGame();
    });
    this.elBtnGameOverSetup.addEventListener('click', () => {
      sound.unlock();
      this.elGameOverModal.hidden = true;
      this._openSetupModal({ isLaunch: false });
    });
  }

  _openSetupModal({ isLaunch = false } = {}) {
    this.draftMode = this.mode;
    this.draftDifficulty = this.aiDifficulty;
    this.draftColorPref = this.colorPreference;

    this.elSetupTitle.textContent = isLaunch ? 'Morabaraba' : 'Game Setup';
    this.elSetupSubtitle.textContent = isLaunch
      ? 'Choose your theme, mode, and start playing'
      : 'Theme updates live · Start Game applies new match settings';
    this.elBtnSetupClose.hidden = isLaunch;
    this.elBtnSetupCancel.hidden = isLaunch;
    this.elSetupActions.classList.toggle('is-single', isLaunch);

    this._syncSetupModal();
    this.elSetupModal.hidden = false;
  }

  _syncSetupModal() {
    this.elSetupModal.querySelectorAll('[data-setup-theme]').forEach((btn) => {
      btn.setAttribute('aria-checked', String(btn.getAttribute('data-setup-theme') === this.theme));
    });
    this.elSetupModal.querySelectorAll('[data-setup-mode]').forEach((btn) => {
      btn.setAttribute('aria-checked', String(btn.getAttribute('data-setup-mode') === this.draftMode));
    });
    this.elSetupModal.querySelectorAll('[data-setup-diff]').forEach((btn) => {
      btn.setAttribute('aria-checked', String(btn.getAttribute('data-setup-diff') === this.draftDifficulty));
    });
    this.elSetupModal.querySelectorAll('[data-setup-color]').forEach((btn) => {
      btn.setAttribute('aria-checked', String(btn.getAttribute('data-setup-color') === this.draftColorPref));
    });

    this.elSetupAiOptions.hidden = this.draftMode !== 'ai';
    this.elSetupDiffHint.textContent = DIFF_HINTS[this.draftDifficulty];
    this.elSetupColorHint.textContent = COLOR_HINTS[this.draftColorPref];
  }

  _syncSoundButton() {
    const muted = sound.isMuted();
    this.elBtnSound.setAttribute('aria-pressed', String(!muted));
    this.elBtnSound.setAttribute(
      'aria-label',
      muted ? 'Sound muted, tap to unmute' : 'Sound on, tap to mute'
    );
    this.elIconSoundOn.hidden = muted;
    this.elIconSoundOff.hidden = !muted;
  }

  startNewGame() {
    this._cancelPendingWork();
    this.fx.clearAll();
    this.hasStartedGame = true;
    this.gameOverDismissed = false;
    this.elGameOverModal.hidden = true;

    if (this.mode === 'ai') {
      if (this.colorPreference === 'random') {
        this.humanColor = Math.random() < 0.5 ? 'light' : 'dark';
        this.aiColor = getOpponent(this.humanColor);
        this.assignedSideLabel = `You: ${PLAYER_LABELS[this.humanColor]}`;
      } else {
        this.humanColor = this.colorPreference;
        this.aiColor = getOpponent(this.humanColor);
        this.assignedSideLabel = null;
      }
    } else {
      this.assignedSideLabel = null;
    }

    this.state = createInitialState();
    this.undoSnapshot = null;
    this.selectedNode = null;
    this.newlyPlacedNode = null;
    sound.playSelect();
    this.render();
    this._maybeScheduleAiTurn();
  }

  handleUndo() {
    if (!this.undoSnapshot) return;
    this._cancelPendingWork();
    this.fx.clearAll();
    this.state = this.undoSnapshot;
    this.undoSnapshot = null;
    this.selectedNode = null;
    this.newlyPlacedNode = null;
    this.assignedSideLabel = null;
    this.gameOverDismissed = false;
    this.elGameOverModal.hidden = true;
    sound.playUndo();
    this.render();
  }

  _commitMove(move, { fromDrag = false, fromAnimation = false } = {}) {
    const prev = this.state;
    const actor = prev.currentPlayer;
    const isHumanActor = this.mode === '2p' || actor === this.humanColor;
    const capturedOwner = move.type === 'capture' ? prev.board[move.target] : null;

    if (isHumanActor) {
      this.undoSnapshot = prev;
      this.assignedSideLabel = null;
    }

    const next = applyMove(prev, move);
    this.state = next;
    this.selectedNode = null;
    this.newlyPlacedNode = !fromDrag && !fromAnimation && move.type === 'place' ? move.to : null;

    // Audio + synchronized 60fps visual FX
    const isSecondCapture = move.type === 'capture' && prev.lastMove?.type === 'capture';
    if (move.type === 'capture') {
      sound.playCapture(isSecondCapture);
      if (capturedOwner) {
        this._triggerCaptureFx(move.target, capturedOwner, isSecondCapture);
      }
    } else {
      this._spawnLandingPulse(move.to);
      if (next.pendingCaptures > 0) {
        sound.playMill(next.pendingCaptures);
        const themeCfg = this._getThemeConfig();
        for (const mill of next.formedMills) {
          this.fx.spawnMillSparkles(mill, themeCfg.sparkColors);
        }
      } else if (move.type === 'place') {
        sound.playPlace();
      } else {
        sound.playMove(move.type === 'fly');
      }
    }

    if (next.status !== 'playing') {
      this.gameOverDismissed = false;
      sound.playGameOver(next.status === 'draw');
      if (next.status === 'won') {
        this.fx.spawnVictoryConfetti();
      }
    }

    this.render();
    this._maybeScheduleAiTurn();
  }

  _maybeScheduleAiTurn() {
    if (!this._isAiTurn()) {
      this.isAiThinking = false;
      return;
    }

    this.isAiThinking = true;
    this.render();

    const delay = this.state.pendingCaptures > 0 ? 420 : AI_STEP_DELAY_MS;
    this.aiTimerId = window.setTimeout(() => {
      this.aiTimerId = null;
      if (!this._isAiTurn()) {
        this.isAiThinking = false;
        this.render();
        return;
      }

      const aiMove = chooseMove(this.state, this.aiDifficulty);
      if (!aiMove) {
        this.isAiThinking = false;
        this.render();
        return;
      }

      this.isAiThinking = false;
      if (aiMove.type === 'move' || aiMove.type === 'fly') {
        this._animateAndCommitMove(aiMove);
      } else {
        this._commitMove(aiMove);
      }
    }, delay);
  }

  handleNodeTap(nodeId) {
    if (this._isInputLocked() || this.state.status !== 'playing') return;

    const legalMoves = getLegalMoves(this.state);

    if (this.state.pendingCaptures > 0) {
      const capMove = legalMoves.find((m) => m.type === 'capture' && m.target === nodeId);
      if (capMove) {
        this._commitMove(capMove);
      }
      return;
    }

    const phase = getPlayerPhase(this.state, this.state.currentPlayer);

    if (phase === 'placing') {
      const placeMove = legalMoves.find((m) => m.type === 'place' && m.to === nodeId);
      if (placeMove) {
        this._commitMove(placeMove);
      }
      return;
    }

    if (this.selectedNode === nodeId) {
      this.selectedNode = null;
      sound.playSelect();
      this.render();
      return;
    }

    if (this.selectedNode !== null) {
      const move = legalMoves.find((m) => m.from === this.selectedNode && m.to === nodeId);
      if (move) {
        this._animateAndCommitMove(move);
        return;
      }
    }

    if (this.state.board[nodeId] === this.state.currentPlayer) {
      const hasMoveFromHere = legalMoves.some((m) => m.from === nodeId);
      if (hasMoveFromHere) {
        this.selectedNode = nodeId;
        this.newlyPlacedNode = null;
        sound.playSelect();
        this.render();
      }
    }
  }

  render() {
    this._renderHud();
    this._renderBoard();
  }

  _renderHud() {
    const { state } = this;
    const current = state.currentPlayer;
    const lightPhase = getPlayerPhase(state, 'light');
    const darkPhase = getPlayerPhase(state, 'dark');
    const isAiMode = this.mode === 'ai';

    // Role badges (You / AI) in vs AI mode
    this.elRoleLight.hidden = !isAiMode;
    this.elRoleDark.hidden = !isAiMode;
    if (isAiMode) {
      const lightIsHuman = this.humanColor === 'light';
      this.elRoleLight.textContent = lightIsHuman ? 'You' : 'AI';
      this.elRoleLight.className = `role-badge ${lightIsHuman ? 'is-human' : 'is-ai'}`;
      this.elRoleDark.textContent = lightIsHuman ? 'AI' : 'You';
      this.elRoleDark.className = `role-badge ${lightIsHuman ? 'is-ai' : 'is-human'}`;
    }

    // Player cards
    this.elHandLight.textContent = String(state.inHand.light);
    this.elHandDark.textContent = String(state.inHand.dark);
    this.elBoardLight.textContent = String(countBoardCows(state.board, 'light'));
    this.elBoardDark.textContent = String(countBoardCows(state.board, 'dark'));

    this.elPhaseTagLight.textContent = PHASE_LABELS[lightPhase];
    this.elPhaseTagDark.textContent = PHASE_LABELS[darkPhase];

    this.elCardLight.classList.toggle('is-active', state.status === 'playing' && current === 'light');
    this.elCardDark.classList.toggle('is-active', state.status === 'playing' && current === 'dark');
    this.elCardLight.classList.toggle('is-winner', state.status === 'won' && state.winner === 'light');
    this.elCardDark.classList.toggle('is-winner', state.status === 'won' && state.winner === 'dark');

    // Temporary Capture pill above the board (left side, opposite the Sound icon)
    if (state.status === 'playing' && state.pendingCaptures > 0) {
      this.elCapturePill.hidden = false;
      this.elCapturePill.textContent = `Capture ${state.pendingCaptures}`;
      this.elSidePill.hidden = true;
    } else {
      this.elCapturePill.hidden = true;
      if (state.status === 'playing' && this.hasStartedGame && this.assignedSideLabel) {
        this.elSidePill.hidden = false;
        this.elSidePill.textContent = this.assignedSideLabel;
      } else {
        this.elSidePill.hidden = true;
      }
    }

    // Game Over Overlay
    if (state.status !== 'playing' && !this.gameOverDismissed) {
      const reason = END_REASON_LABELS[state.endReason] || 'Match complete.';
      if (state.status === 'won') {
        this.elGameOverEyebrow.textContent = 'Victory';
        this.elGameOverTitle.textContent = isAiMode
          ? state.winner === this.humanColor
            ? 'You Win!'
            : 'AI Wins!'
          : `${PLAYER_LABELS[state.winner]} Wins!`;
      } else {
        this.elGameOverEyebrow.textContent = 'Match Drawn';
        this.elGameOverTitle.textContent = 'Draw';
      }
      this.elGameOverReason.textContent = reason;
      this.elGameOverModal.hidden = false;
    } else if (state.status === 'playing') {
      this.elGameOverModal.hidden = true;
    }

    this.elBtnUndo.disabled = this.undoSnapshot === null;
  }

  _renderBoard() {
    const { state } = this;
    const legalMoves = getLegalMoves(state);
    const current = state.currentPlayer;
    const phase = getPlayerPhase(state, current);
    const lightFlying = state.status === 'playing' && getPlayerPhase(state, 'light') === 'flying';
    const darkFlying = state.status === 'playing' && getPlayerPhase(state, 'dark') === 'flying';
    const themeCfg = this._getThemeConfig();
    const humanCanAct =
      this.hasStartedGame &&
      state.status === 'playing' &&
      !this._isAiTurn() &&
      !this.isAnimating;

    this.layerMills.replaceChildren();
    this.layerTargets.replaceChildren();
    this.layerPieces.replaceChildren();

    // 1. Animated golden mill beams whenever a mill (or double mill) is active
    if (state.formedMills.length > 0 && state.pendingCaptures > 0) {
      for (const mill of state.formedMills) {
        const start = nodeCoords(mill[0]);
        const end = nodeCoords(mill[2]);
        this.layerMills.appendChild(
          createSvgEl('line', {
            x1: start.cx,
            y1: start.cy,
            x2: end.cx,
            y2: end.cy,
            class: 'mill-beam-glow',
            filter: 'url(#mill-glow)',
          })
        );
        this.layerMills.appendChild(
          createSvgEl('line', {
            x1: start.cx,
            y1: start.cy,
            x2: end.cx,
            y2: end.cy,
            class: 'mill-beam-core',
          })
        );
      }
    }

    // 2. Origin ghost ring while dragging a piece
    if (this.drag && this.drag.active) {
      const origin = nodeCoords(this.drag.originNode);
      this.layerTargets.appendChild(
        createSvgEl('circle', {
          cx: origin.cx,
          cy: origin.cy,
          r: COW_RADIUS - 3,
          class: 'origin-ghost-ring',
        })
      );
    }

    // 3. Soft glowing ring on the last moved / placed node so AI moves are easy to follow
    const lastTargetNode =
      state.lastMove && state.lastMove.type !== 'capture' ? state.lastMove.to : null;
    if (lastTargetNode !== null && lastTargetNode !== this.hiddenNode && state.board[lastTargetNode]) {
      const { cx, cy } = nodeCoords(lastTargetNode);
      this.layerTargets.appendChild(
        createSvgEl('circle', {
          cx,
          cy,
          r: COW_RADIUS + 6.5,
          class: 'last-move-ring-soft',
        })
      );
      this.layerTargets.appendChild(
        createSvgEl('circle', {
          cx,
          cy,
          r: COW_RADIUS + 5.5,
          class: 'last-move-ring',
        })
      );
    }

    // 4. Legal move / capture target highlights
    const destinationSet = new Set();
    const selectableSet = new Set();
    const capturableSet = new Set();

    if (humanCanAct || (this.drag && this.drag.active)) {
      if (state.pendingCaptures > 0) {
        for (const id of getCapturableNodes(state, current)) {
          capturableSet.add(id);
        }
      } else if (phase === 'placing') {
        for (const m of legalMoves) destinationSet.add(m.to);
      } else {
        for (const m of legalMoves) {
          selectableSet.add(m.from);
          if (this.selectedNode === m.from) {
            destinationSet.add(m.to);
          }
        }
      }
    }

    const snapHover = this.drag && this.drag.active ? this.drag.hoverTarget : null;

    for (const nodeId of destinationSet) {
      const { cx, cy } = nodeCoords(nodeId);
      if (phase === 'placing') {
        this.layerTargets.appendChild(
          createSvgEl('circle', {
            cx,
            cy,
            r: 14,
            class: 'target-ring-placing',
          })
        );
      } else if (snapHover === nodeId) {
        this.layerTargets.appendChild(
          createSvgEl('circle', {
            cx,
            cy,
            r: 23,
            class: 'target-ring-snap',
          })
        );
        this.layerTargets.appendChild(
          createSvgEl('circle', {
            cx,
            cy,
            r: 6.5,
            class: 'target-dot-move',
          })
        );
      } else {
        this.layerTargets.appendChild(
          createSvgEl('circle', {
            cx,
            cy,
            r: 17,
            class: 'target-ring-move',
          })
        );
        this.layerTargets.appendChild(
          createSvgEl('circle', {
            cx,
            cy,
            r: 13.5,
            class: 'target-ring-move-inner',
          })
        );
        this.layerTargets.appendChild(
          createSvgEl('circle', {
            cx,
            cy,
            r: 5.5,
            class: 'target-dot-move',
          })
        );
      }
    }

    // 5. Render weighted 3D engraved cows + Flying aura & state halos
    const opponent = getOpponent(current);

    for (let i = 0; i < state.board.length; i += 1) {
      const owner = state.board[i];
      if (!owner || i === this.hiddenNode) continue;

      const { cx, cy } = nodeCoords(i);
      const isSelected = this.selectedNode === i;
      const isCapturable = capturableSet.has(i);
      const isOwnerFlying = owner === 'light' ? lightFlying : darkFlying;
      const isProtectedOppMill =
        humanCanAct &&
        state.pendingCaptures > 0 &&
        owner === opponent &&
        !isCapturable &&
        isNodeInMill(state.board, i);
      const isSelectable =
        humanCanAct &&
        state.pendingCaptures === 0 &&
        phase !== 'placing' &&
        this.selectedNode === null &&
        selectableSet.has(i);

      const g = createSvgEl('g', {
        class: `cow-group${isSelected ? ' is-selected' : ''}${
          this.newlyPlacedNode === i ? ' is-new' : ''
        }`,
      });

      // Gentle pulsing Flying aura around a player's 3 cows in Flying phase
      if (isOwnerFlying && !isCapturable && !isSelected) {
        g.appendChild(
          createSvgEl('circle', {
            cx,
            cy,
            r: COW_RADIUS + 7,
            class: 'cow-flying-aura-soft',
          })
        );
        g.appendChild(
          createSvgEl('circle', {
            cx,
            cy,
            r: COW_RADIUS + 5.5,
            class: 'cow-flying-aura',
          })
        );
      }

      if (isSelected) {
        g.appendChild(
          createSvgEl('circle', {
            cx,
            cy,
            r: COW_RADIUS + 6.5,
            class: 'cow-selected-ring',
          })
        );
      } else if (isCapturable) {
        g.appendChild(
          createSvgEl('circle', {
            cx,
            cy,
            r: COW_RADIUS + 7.5,
            class: 'cow-capturable-outer',
          })
        );
        g.appendChild(
          createSvgEl('circle', {
            cx,
            cy,
            r: COW_RADIUS + 4,
            class: 'cow-capturable-inner',
          })
        );
      } else if (isProtectedOppMill) {
        g.appendChild(
          createSvgEl('circle', {
            cx,
            cy,
            r: COW_RADIUS + 4.5,
            class: 'cow-protected-ring',
          })
        );
      } else if (isSelectable && !isOwnerFlying) {
        g.appendChild(
          createSvgEl('circle', {
            cx,
            cy,
            r: COW_RADIUS + 4,
            class: 'cow-selectable-halo',
          })
        );
      }

      g.appendChild(buildCowVisual(owner, cx, cy, themeCfg, { filterId: 'piece-shadow' }));
      this.layerPieces.appendChild(g);
    }

    // 6. Update hit-target accessibility & drag cursors
    const hitCircles = this.layerHits.children;
    for (let i = 0; i < hitCircles.length; i += 1) {
      const hit = hitCircles[i];
      const owner = state.board[i];
      const isDraggable =
        humanCanAct &&
        state.pendingCaptures === 0 &&
        phase !== 'placing' &&
        selectableSet.has(i);
      const interactive =
        humanCanAct &&
        (destinationSet.has(i) ||
          capturableSet.has(i) ||
          selectableSet.has(i) ||
          this.selectedNode === i);

      hit.classList.toggle('is-draggable', isDraggable);
      hit.classList.toggle('is-disabled', !interactive);

      const pieceDesc = owner ? `${PLAYER_LABELS[owner]} cow` : 'empty';
      const actionHint = capturableSet.has(i)
        ? ', capturable'
        : destinationSet.has(i)
          ? ', legal move'
          : this.selectedNode === i
            ? ', selected'
            : '';
      hit.setAttribute('aria-label', `${NODES[i].label}: ${pieceDesc}${actionHint}`);
    }
  }
}

new MorabarabaApp();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
  });
}
