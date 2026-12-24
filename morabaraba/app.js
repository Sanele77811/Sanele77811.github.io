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
const STORAGE_THEME_KEY = 'morabaraba_sa_theme';

const THEMES = Object.freeze({
  heritage: Object.freeze({
    hint: 'Mzansi Heritage — dark carved kiaat wood, warm earth, ivory & bronze.',
    metaColor: '#140c08',
    boardStops: ['#432818', '#2c190e', '#1a0e07'],
    socketStops: ['#4e301d', '#1b0f08', '#0b0603'],
    lightStops: ['#fffef8', '#f3e5cc', '#d4b98d', '#a88656'],
    darkStops: ['#61493c', '#281c16', '#140d0a', '#090604'],
    lightRim: '#d8a354',
    lightRimOuter: '#5b3917',
    lightGroove: 'rgba(130, 88, 38, 0.34)',
    lightEmblem: '#7c5627',
    darkRim: '#df9756',
    darkRimOuter: '#3c1e0c',
    darkGroove: 'rgba(235, 166, 102, 0.36)',
    darkEmblem: '#efaf74',
    darkBottleCap: false,
    sparkColors: ['#ffd86b', '#e88b4b', '#fff3d2', '#d96043'],
    victoryColors: ['#ffd86b', '#f2a84b', '#fff3d2', '#e0633c', '#d89b3c'],
  }),
  street: Object.freeze({
    hint: 'Township Street — weathered slate, chalk lines, river stones & bottle caps.',
    metaColor: '#121317',
    boardStops: ['#383c44', '#292c33', '#1c1e24'],
    socketStops: ['#464a54', '#1f2127', '#101115'],
    lightStops: ['#fcfbf6', '#e2dfd4', '#b5b0a2', '#8e8a7e'],
    darkStops: ['#485163', '#1f242f', '#101319', '#08090d'],
    lightRim: '#f2efe6',
    lightRimOuter: '#5a5c62',
    lightGroove: 'rgba(84, 88, 96, 0.28)',
    lightEmblem: '#4f545e',
    darkRim: '#eb9f40',
    darkRimOuter: '#522c0c',
    darkGroove: 'rgba(244, 186, 106, 0.38)',
    darkEmblem: '#f6cf7c',
    darkBottleCap: true,
    sparkColors: ['#ffb959', '#f6f3ea', '#f06c4e', '#ffd978'],
    victoryColors: ['#ffb959', '#f6f3ea', '#f06c4e', '#ffd978', '#e88a3c'],
  }),
  gold: Object.freeze({
    hint: 'Mzansi Gold — SA green & charcoal arena, metallic gold, cream & obsidian.',
    metaColor: '#0b1b15',
    boardStops: ['#163b2d', '#0f281e', '#091812'],
    socketStops: ['#20523e', '#0b2118', '#05110c'],
    lightStops: ['#fffef9', '#f5ebd6', '#d6c192', '#aa905c'],
    darkStops: ['#4e525c', '#1c1f26', '#0e1015', '#07080a'],
    lightRim: '#e6be52',
    lightRimOuter: '#544010',
    lightGroove: 'rgba(130, 104, 34, 0.34)',
    lightEmblem: '#68551f',
    darkRim: '#f2ca58',
    darkRimOuter: '#3c2e0a',
    darkGroove: 'rgba(244, 206, 100, 0.36)',
    darkEmblem: '#f4ce64',
    darkBottleCap: false,
    sparkColors: ['#f4c430', '#00a862', '#e03c31', '#fff4cc'],
    victoryColors: ['#f4c430', '#00a862', '#e03c31', '#fff4cc', '#ffd65c'],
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
 * Builds a weighted 3D Morabaraba medallion with layered dome highlights,
 * metallic/carved rim (or crimped vintage bottle-cap rim in Township Street),
 * directional shadow, and a minimal engraved Nguni cow-horn emblem.
 */
function buildCowVisual(owner, cx, cy, themeConfig, { filterId = 'piece-shadow' } = {}) {
  const frag = document.createDocumentFragment();
  const isLight = owner === 'light';
  const rimColor = isLight ? themeConfig.lightRim : themeConfig.darkRim;
  const rimOuter = isLight ? themeConfig.lightRimOuter : themeConfig.darkRimOuter;
  const grooveColor = isLight ? themeConfig.lightGroove : themeConfig.darkGroove;
  const emblemColor = isLight ? themeConfig.lightEmblem : themeConfig.darkEmblem;
  const isBottleCap = !isLight && themeConfig.darkBottleCap;

  // 1. Base metallic/carved rim with directional drop shadow
  frag.appendChild(
    createSvgEl('circle', {
      cx,
      cy,
      r: COW_RADIUS,
      fill: rimColor,
      stroke: rimOuter,
      'stroke-width': 1.2,
      filter: `url(#${filterId})`,
    })
  );

  // Subtle crimped crown teeth for Township Street vintage bottle-cap pieces
  if (isBottleCap) {
    frag.appendChild(
      createSvgEl('circle', {
        cx,
        cy,
        r: COW_RADIUS + 0.5,
        fill: 'none',
        stroke: rimColor,
        'stroke-width': 2.6,
        'stroke-dasharray': '2.4 4.8',
        'stroke-linecap': 'round',
      })
    );
  }

  // 2. Weighted 3D domed center disc
  frag.appendChild(
    createSvgEl('circle', {
      cx,
      cy,
      r: COW_RADIUS - 2.7,
      fill: isLight ? 'url(#cow-light-grad)' : 'url(#cow-dark-grad)',
      stroke: isLight ? 'rgba(255, 255, 255, 0.48)' : 'rgba(255, 255, 255, 0.16)',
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

  // 4. Top-left curved specular sheen catching the spotlight
  frag.appendChild(
    createSvgEl('path', {
      d: `M ${cx - 12.2} ${cy - 7.5} A 14.5 14.5 0 0 1 ${cx + 6.2} ${cy - 13.0}`,
      fill: 'none',
      stroke: isLight ? 'rgba(255, 255, 255, 0.65)' : 'rgba(255, 255, 255, 0.34)',
      'stroke-width': 1.9,
      'stroke-linecap': 'round',
    })
  );

  // 5. Minimal engraved Nguni cow-horn & diamond emblem in center
  frag.appendChild(
    createSvgEl('path', {
      d: `M ${cx - 7.4} ${cy - 4.8} C ${cx - 5.6} ${cy + 2.0}, ${cx + 5.6} ${cy + 2.0}, ${cx + 7.4} ${cy - 4.8}`,
      fill: 'none',
      stroke: emblemColor,
      'stroke-width': 1.85,
      'stroke-linecap': 'round',
      opacity: isLight ? 0.86 : 0.94,
    })
  );
  frag.appendChild(
    createSvgEl('path', {
      d: `M ${cx} ${cy + 2.0} L ${cx + 2.3} ${cy + 4.5} L ${cx} ${cy + 7.0} L ${cx - 2.3} ${cy + 4.5} Z`,
      fill: emblemColor,
      opacity: isLight ? 0.8 : 0.9,
    })
  );

  return frag;
}

/**
 * Lightweight 60fps Canvas particle controller for board capture/mill sparks
 * and victory confetti embers behind the Game Over card. Auto-sleeps when idle.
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
    const count = 13;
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
        size: 1.7 + Math.random() * 2.2,
        life: 0,
        maxLife: 0.34 + Math.random() * 0.22,
        color: colors[i % colors.length],
      });
    }
    this._ensureRunning();
  }

  spawnVictoryConfetti(colors) {
    if (this.reducedMotion || !this.victoryCanvas) return;
    const dims = this._syncCanvasSize(this.victoryCanvas, this.victoryCtx);
    if (!dims) return;

    const palette =
      colors && colors.length > 0
        ? colors
        : ['#ffd86b', '#f2b84b', '#fff5d6', '#e89b3c', '#00a862', '#e03c31'];
    const cx = dims.w * 0.5;
    const cy = dims.h * 0.45;

    for (let i = 0; i < 92; i += 1) {
      const angle = -Math.PI * 0.5 + (Math.random() - 0.5) * Math.PI * 1.65;
      const speed = 140 + Math.random() * 290;
      this.victoryParticles.push({
        x: cx + (Math.random() - 0.5) * dims.w * 0.36,
        y: cy + (Math.random() - 0.5) * 60,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 75,
        w: 4.8 + Math.random() * 5,
        h: 3.0 + Math.random() * 3.5,
        rot: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 9,
        wobble: Math.random() * Math.PI * 2,
        life: 0,
        maxLife: 1.6 + Math.random() * 1.0,
        color: palette[i % palette.length],
        isEmber: i % 3 === 0,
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
          p.vy = p.vy * airDrag + 275 * dt;
          p.wobble += 6 * dt;
          p.x += (p.vx + Math.sin(p.wobble) * 24) * dt;
          p.y += p.vy * dt;
          p.rot += p.vRot * dt;

          const remain = 1 - p.life / p.maxLife;
          const alpha = remain < 0.32 ? remain / 0.32 : 1;
          this.victoryCtx.save();
          this.victoryCtx.globalAlpha = alpha * 0.92;
          this.victoryCtx.translate(p.x, p.y);
          this.victoryCtx.rotate(p.rot);
          this.victoryCtx.fillStyle = p.color;
          if (p.isEmber) {
            this.victoryCtx.beginPath();
            this.victoryCtx.arc(0, 0, p.h * 0.72, 0, Math.PI * 2);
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
    // Theme configuration (persisted in localStorage, Mzansi Heritage default)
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
    this.elSetupThemeHint = document.getElementById('setup-theme-hint');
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
    return 'heritage';
  }

  _applyTheme(themeKey, { persist = true, skipRender = false } = {}) {
    const key = THEMES[themeKey] ? themeKey : 'heritage';
    const cfg = THEMES[key];
    this.theme = key;

    document.documentElement.setAttribute('data-theme', key);
    if (this.elMetaThemeColor) {
      this.elMetaThemeColor.setAttribute('content', cfg.metaColor);
    }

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
    return THEMES[this.theme] || THEMES.heritage;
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
    // 1. Layered inlaid / chalk board lines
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

    // 2. 24 Subtle recessed intersection sockets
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

    // 1. Subtle 2–3px board shake (re-triggered cleanly on sequential double captures)
    this.elBoardFrame.classList.remove('is-shaking', 'is-shaking-hard');
    void this.elBoardFrame.offsetWidth;
    const shakeClass = isSecondCapture ? 'is-shaking-hard' : 'is-shaking';
    this.elBoardFrame.classList.add(shakeClass);
    if (this.shakeTimerId !== null) window.clearTimeout(this.shakeTimerId);
    this.shakeTimerId = window.setTimeout(() => {
      this.elBoardFrame.classList.remove('is-shaking', 'is-shaking-hard');
      this.shakeTimerId = null;
    }, 270);

    // 2. Fast shrink-pop animation on the captured cow + impact flash ring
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

    // 3. Quick 60fps spark burst synced with capture sound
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

    // Live-preview and persist South African theme selection immediately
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

    this.elSetupThemeHint.textContent = this._getThemeConfig().hint;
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
    const themeCfg = this._getThemeConfig();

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
    }

    // Render first so Game Over overlay & victory canvas are visible before spawning confetti behind the card
    this.render();

    if (next.status === 'won') {
      this.fx.spawnVictoryConfetti(themeCfg.victoryColors);
    }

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

    // 5. Render weighted 3D Nguni-emblem cows + Flying aura & state halos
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

      // Soft pulsing gold Flying aura around a player's 3 cows in Flying phase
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
