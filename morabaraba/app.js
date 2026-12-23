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
const COW_RADIUS = 22.5;
const DRAG_THRESHOLD_PX = 6;
const SNAP_RADIUS_SVG = 54;
const AI_STEP_DELAY_MS = 400;

const PHASE_LABELS = {
  placing: 'Placing',
  moving: 'Moving',
  flying: 'Flying',
};

const PLAYER_LABELS = {
  light: 'Light',
  dark: 'Dark',
};

const DIFF_SHORT = {
  easy: 'Easy',
  medium: 'Med',
  hard: 'Hard',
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
  'insufficient-cows': 'Opponent reduced below 3 cows',
  'no-legal-moves': 'Opponent has no legal moves',
  'threefold-repetition': 'Threefold repetition',
  'flying-draw': '10 moves without capture while flying',
  'no-capture-limit': '50 moves without capture',
  'board-full': 'Board full with no captures',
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
 * Builds the SVG cow disc group centered at (cx, cy).
 * Used both for seated pieces and lifted/animated pieces.
 */
function buildCowVisual(owner, cx, cy, { filterId = 'piece-shadow', showLastPip = false } = {}) {
  const frag = document.createDocumentFragment();

  if (owner === 'light') {
    frag.appendChild(
      createSvgEl('circle', {
        cx,
        cy,
        r: COW_RADIUS,
        fill: 'url(#cow-light-grad)',
        stroke: '#705236',
        'stroke-width': 2.2,
        filter: `url(#${filterId})`,
      })
    );
    frag.appendChild(
      createSvgEl('circle', {
        cx,
        cy,
        r: 14.5,
        fill: 'none',
        stroke: 'rgba(112, 82, 54, 0.28)',
        'stroke-width': 1.5,
      })
    );
  } else {
    // Obsidian Dark cow with crisp silver-slate rim highlight
    frag.appendChild(
      createSvgEl('circle', {
        cx,
        cy,
        r: COW_RADIUS,
        fill: 'url(#cow-dark-grad)',
        stroke: '#dce3ec',
        'stroke-width': 2.5,
        filter: `url(#${filterId})`,
      })
    );
    frag.appendChild(
      createSvgEl('circle', {
        cx,
        cy,
        r: COW_RADIUS - 2.4,
        fill: 'none',
        stroke: '#0a0d11',
        'stroke-width': 1.2,
      })
    );
    frag.appendChild(
      createSvgEl('circle', {
        cx,
        cy,
        r: 14.2,
        fill: 'none',
        stroke: 'rgba(218, 228, 240, 0.34)',
        'stroke-width': 1.4,
      })
    );
    frag.appendChild(
      createSvgEl('path', {
        d: `M ${cx - 11} ${cy - 7} A 13 13 0 0 1 ${cx + 5} ${cy - 12}`,
        fill: 'none',
        stroke: 'rgba(255, 255, 255, 0.38)',
        'stroke-width': 2,
        'stroke-linecap': 'round',
      })
    );
  }

  if (showLastPip) {
    frag.appendChild(
      createSvgEl('circle', {
        cx,
        cy,
        r: 4,
        class: owner === 'light' ? 'cow-last-pip-light' : 'cow-last-pip-dark',
      })
    );
  }

  return frag;
}

class MorabarabaApp {
  constructor() {
    // Game mode configuration
    this.mode = '2p'; // '2p' | 'ai'
    this.aiDifficulty = 'medium'; // 'easy' | 'medium' | 'hard'
    this.colorPreference = 'light'; // 'light' | 'dark' | 'random'
    this.humanColor = 'light';
    this.aiColor = 'dark';
    this.assignedNotice = null; // Clear banner note on first turn after Random color pick

    // Draft selections inside Setup Modal
    this.draftMode = this.mode;
    this.draftDifficulty = this.aiDifficulty;
    this.draftColorPref = this.colorPreference;

    // Game & interaction state
    this.state = createInitialState();
    this.undoSnapshot = null;
    this.selectedNode = null;
    this.newlyPlacedNode = null;
    this.hiddenNode = null; // Temporarily hidden seated piece while dragging or animating

    // Async timers / animation handles
    this.aiTimerId = null;
    this.animFrameId = null;
    this.isAiThinking = false;
    this.isAnimating = false;

    // Active drag state
    this.drag = null;

    // DOM references
    this.elBtnMode = document.getElementById('btn-mode');
    this.elModeChipText = document.getElementById('mode-chip-text');
    this.elPhaseValue = document.getElementById('phase-value');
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

    this.elStatusBanner = document.getElementById('status-banner');
    this.elCapturePill = document.getElementById('capture-pill');
    this.elStatusText = document.getElementById('status-text');
    this.elBtnPlayAgain = document.getElementById('btn-play-again');

    this.elBtnUndo = document.getElementById('btn-undo');
    this.elBtnSound = document.getElementById('btn-sound');
    this.elIconSoundOn = document.getElementById('icon-sound-on');
    this.elIconSoundOff = document.getElementById('icon-sound-off');
    this.elLabelSound = document.getElementById('label-sound');
    this.elBtnReset = document.getElementById('btn-reset');

    // Setup modal DOM
    this.elSetupModal = document.getElementById('setup-modal');
    this.elSetupAiOptions = document.getElementById('setup-ai-options');
    this.elSetupDiffHint = document.getElementById('setup-diff-hint');
    this.elSetupColorHint = document.getElementById('setup-color-hint');
    this.elBtnSetupClose = document.getElementById('btn-setup-close');
    this.elBtnSetupCancel = document.getElementById('btn-setup-cancel');
    this.elBtnSetupStart = document.getElementById('btn-setup-start');

    // SVG layer references
    this.boardSvg = document.getElementById('board-svg');
    this.layerLines = document.getElementById('layer-lines');
    this.layerMills = document.getElementById('layer-mills');
    this.layerPips = document.getElementById('layer-pips');
    this.layerTargets = document.getElementById('layer-targets');
    this.layerPieces = document.getElementById('layer-pieces');
    this.layerHits = document.getElementById('layer-hits');
    this.layerDrag = document.getElementById('layer-drag');

    this._buildStaticBoard();
    this._bindBoardPointers();
    this._bindControls();
    this._bindSetupModal();
    this._syncSoundButton();
    this.render();
  }

  _isAiTurn(state = this.state) {
    return (
      this.mode === 'ai' &&
      state.status === 'playing' &&
      state.currentPlayer === this.aiColor
    );
  }

  _isInputLocked() {
    return this.isAnimating || this.isAiThinking || this._isAiTurn();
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
    this.isAiThinking = false;
    this.isAnimating = false;
    this.drag = null;
    this.hiddenNode = null;
    this.boardSvg.classList.remove('is-dragging');
    this.layerDrag.replaceChildren();
  }

  _buildStaticBoard() {
    for (const [a, b] of EDGES) {
      const p1 = nodeCoords(a);
      const p2 = nodeCoords(b);

      this.layerLines.appendChild(
        createSvgEl('line', {
          x1: p1.cx,
          y1: p1.cy + 1.2,
          x2: p2.cx,
          y2: p2.cy + 1.2,
          class: 'board-line-shadow',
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
    }

    for (let i = 0; i < NODES.length; i += 1) {
      const { cx, cy } = nodeCoords(i);
      this.layerPips.appendChild(
        createSvgEl('circle', {
          cx,
          cy,
          r: 6.2,
          class: 'node-pip',
        })
      );
    }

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
      // Measure closeness from both the lifted piece and the direct finger position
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
      const canDragPhase = this.state.pendingCaptures === 0 && (phase === 'moving' || phase === 'flying');
      const legalMoves = getLegalMoves(this.state);
      const legalDestsFromNode = canDragPhase
        ? legalMoves.filter((m) => m.from === nodeId).map((m) => m.to)
        : [];

      if (canDragPhase && this.state.board[nodeId] === this.state.currentPlayer && legalDestsFromNode.length > 0) {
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

      // Non-draggable tap (Placing, Capture, selecting destination, or deselecting)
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

      // Dropped outside legal nodes -> smoothly glide back to origin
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

    // Build lifted cow element on top drag layer (centered at 0,0 for clean translate/scale)
    const g = createSvgEl('g', { class: 'drag-cow' });
    g.appendChild(buildCowVisual(drag.owner, 0, 0, { filterId: 'drag-shadow' }));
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
      // Ease-out cubic
      const eased = 1 - Math.pow(1 - t, 3);
      const x = fromX + (toX - fromX) * eased;
      const y = fromY + (toY - fromY) * eased;
      const sc = fromScale + (toScale - fromScale) * eased;

      if (el) {
        el.setAttribute('transform', `translate(${x.toFixed(1)}, ${y.toFixed(1)}) scale(${sc.toFixed(3)})`);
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

  /**
   * Smoothly glides a cow from `move.from` to `move.to` for tap moves and AI moves,
   * then commits the move and triggers the landing sound right as it touches down.
   */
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
      buildCowVisual(owner, 0, 0, { filterId: isFly ? 'drag-shadow' : 'piece-shadow' })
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

      g.setAttribute('transform', `translate(${x.toFixed(1)}, ${y.toFixed(1)}) scale(${scale.toFixed(3)})`);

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
    this.elBtnPlayAgain.addEventListener('click', () => {
      sound.unlock();
      this.startNewGame();
    });
    this.elBtnSound.addEventListener('click', () => {
      sound.toggleMute();
      this._syncSoundButton();
    });
    this.elBtnMode.addEventListener('click', () => {
      sound.unlock();
      this._openSetupModal();
    });
  }

  _bindSetupModal() {
    const close = () => {
      this.elSetupModal.hidden = true;
    };

    this.elBtnSetupClose.addEventListener('click', close);
    this.elBtnSetupCancel.addEventListener('click', close);
    this.elSetupModal.addEventListener('click', (e) => {
      if (e.target === this.elSetupModal) close();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !this.elSetupModal.hidden) close();
    });

    this.elSetupModal.querySelectorAll('[data-setup-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.draftMode = btn.getAttribute('data-setup-mode');
        sound.playSelect();
        this._syncSetupModal();
      });
    });

    this.elSetupModal.querySelectorAll('[data-setup-diff]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.draftDifficulty = btn.getAttribute('data-setup-diff');
        sound.playSelect();
        this._syncSetupModal();
      });
    });

    this.elSetupModal.querySelectorAll('[data-setup-color]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.draftColorPref = btn.getAttribute('data-setup-color');
        sound.playSelect();
        this._syncSetupModal();
      });
    });

    this.elBtnSetupStart.addEventListener('click', () => {
      this.mode = this.draftMode;
      this.aiDifficulty = this.draftDifficulty;
      this.colorPreference = this.draftColorPref;
      close();
      this.startNewGame();
    });
  }

  _openSetupModal() {
    this.draftMode = this.mode;
    this.draftDifficulty = this.aiDifficulty;
    this.draftColorPref = this.colorPreference;
    this._syncSetupModal();
    this.elSetupModal.hidden = false;
  }

  _syncSetupModal() {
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
    this.elIconSoundOn.hidden = muted;
    this.elIconSoundOff.hidden = !muted;
    this.elLabelSound.textContent = muted ? 'Muted' : 'Sound';
  }

  startNewGame() {
    this._cancelPendingWork();

    if (this.mode === 'ai') {
      if (this.colorPreference === 'random') {
        this.humanColor = Math.random() < 0.5 ? 'light' : 'dark';
        this.aiColor = getOpponent(this.humanColor);
        this.assignedNotice =
          this.humanColor === 'light'
            ? 'Random side: You are Light — tap any point to start'
            : 'Random side: You are Dark — AI (Light) moves first…';
      } else {
        this.humanColor = this.colorPreference;
        this.aiColor = getOpponent(this.humanColor);
        this.assignedNotice =
          this.humanColor === 'dark' ? 'You are Dark — AI (Light) moves first…' : null;
      }
    } else {
      this.assignedNotice = null;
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
    this.state = this.undoSnapshot;
    this.undoSnapshot = null;
    this.selectedNode = null;
    this.newlyPlacedNode = null;
    this.assignedNotice = null;
    sound.playUndo();
    this.render();
  }

  _commitMove(move, { fromDrag = false, fromAnimation = false } = {}) {
    const prev = this.state;
    const actor = prev.currentPlayer;
    const isHumanActor = this.mode === '2p' || actor === this.humanColor;

    // Save Undo snapshot before a human action (in vs AI mode, AI replies do NOT overwrite it
    // so Undo always rewinds cleanly back to the human's last turn).
    if (isHumanActor) {
      this.undoSnapshot = prev;
    }

    const next = applyMove(prev, move);
    this.state = next;
    this.selectedNode = null;
    this.newlyPlacedNode = !fromDrag && !fromAnimation && move.type === 'place' ? move.to : null;
    if (isHumanActor) {
      this.assignedNotice = null;
    }

    // Chess-style audio feedback (captures exclusively trigger playCapture)
    const isSecondCapture = move.type === 'capture' && prev.lastMove?.type === 'capture';
    if (move.type === 'capture') {
      sound.playCapture(isSecondCapture);
    } else if (next.pendingCaptures > 0) {
      sound.playMill(next.pendingCaptures);
    } else if (move.type === 'place') {
      sound.playPlace();
    } else {
      sound.playMove(move.type === 'fly');
    }

    if (next.status !== 'playing') {
      sound.playGameOver(next.status === 'draw');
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
      this.assignedNotice = null;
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

    // 1. Capture sub-step (1 or 2 pending captures)
    if (this.state.pendingCaptures > 0) {
      const capMove = legalMoves.find((m) => m.type === 'capture' && m.target === nodeId);
      if (capMove) {
        this._commitMove(capMove);
      }
      return;
    }

    const phase = getPlayerPhase(this.state, this.state.currentPlayer);

    // 2. Placing phase
    if (phase === 'placing') {
      const placeMove = legalMoves.find((m) => m.type === 'place' && m.to === nodeId);
      if (placeMove) {
        this._commitMove(placeMove);
      }
      return;
    }

    // 3. Moving or Flying phase (tap fallback)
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
    const activePhase = getPlayerPhase(state, current);
    const isAiMode = this.mode === 'ai';

    // Mode chip
    this.elBtnMode.classList.toggle('is-ai', isAiMode);
    this.elModeChipText.textContent = isAiMode ? `AI · ${DIFF_SHORT[this.aiDifficulty]}` : '2P';

    // Phase indicator
    this.elPhaseValue.textContent =
      state.status === 'playing'
        ? state.pendingCaptures > 0
          ? 'Capture'
          : PHASE_LABELS[activePhase]
        : state.status === 'draw'
          ? 'Draw'
          : 'Finished';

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

    // Status & Capture Banner
    this.elStatusBanner.classList.remove('is-capture', 'is-gameover');
    this.elCapturePill.hidden = true;
    this.elBtnPlayAgain.hidden = true;

    const actorLabel = isAiMode
      ? current === this.humanColor
        ? `You (${PLAYER_LABELS[current]})`
        : `AI (${PLAYER_LABELS[current]})`
      : PLAYER_LABELS[current];

    if (state.status === 'won') {
      this.elStatusBanner.classList.add('is-gameover');
      const reason = END_REASON_LABELS[state.endReason] || 'Victory';
      const winnerLabel = isAiMode
        ? state.winner === this.humanColor
          ? 'You win!'
          : 'AI wins!'
        : `${PLAYER_LABELS[state.winner]} wins!`;
      this.elStatusText.textContent = `${winnerLabel} ${reason}.`;
      this.elBtnPlayAgain.hidden = false;
    } else if (state.status === 'draw') {
      this.elStatusBanner.classList.add('is-gameover');
      const reason = END_REASON_LABELS[state.endReason] || 'Game drawn';
      this.elStatusText.textContent = `Draw — ${reason}.`;
      this.elBtnPlayAgain.hidden = false;
    } else if (state.pendingCaptures > 0) {
      this.elStatusBanner.classList.add('is-capture');
      this.elCapturePill.hidden = false;
      this.elCapturePill.textContent =
        state.pendingCaptures === 2 ? '2 Captures' : '1 Capture';

      if (this._isAiTurn()) {
        this.elStatusText.textContent =
          state.pendingCaptures === 2
            ? `Double Mill! ${actorLabel} capturing 2 cows…`
            : `${actorLabel} capturing a cow…`;
      } else {
        const oppLabel = PLAYER_LABELS[getOpponent(current)];
        if (state.pendingCaptures === 2) {
          this.elStatusText.textContent = `Double Mill! Capture 2 ${oppLabel} cows`;
        } else if (state.formedMills.length >= 2) {
          this.elStatusText.textContent = `1 capture remaining — tap a highlighted ${oppLabel} cow`;
        } else {
          this.elStatusText.textContent = `Mill formed! Tap a highlighted ${oppLabel} cow`;
        }
      }
    } else if (this.assignedNotice) {
      this.elStatusText.textContent = this.assignedNotice;
    } else if (this._isAiTurn()) {
      this.elStatusText.textContent = `${actorLabel} is thinking…`;
    } else if (activePhase === 'placing') {
      this.elStatusText.textContent = `${actorLabel} to place — tap any open point`;
    } else if (activePhase === 'flying') {
      this.elStatusText.textContent =
        this.selectedNode !== null
          ? `${actorLabel} flying — tap or drop on any open point`
          : `${actorLabel} can fly — drag or tap any cow`;
    } else {
      this.elStatusText.textContent =
        this.selectedNode !== null
          ? `${actorLabel} moving — tap or drop on a highlighted point`
          : `${actorLabel} to move — drag or tap one of your cows`;
    }

    // Undo button state
    this.elBtnUndo.disabled = this.undoSnapshot === null;
  }

  _renderBoard() {
    const { state } = this;
    const legalMoves = getLegalMoves(state);
    const current = state.currentPlayer;
    const phase = getPlayerPhase(state, current);
    const humanCanAct = state.status === 'playing' && !this._isAiTurn() && !this.isAnimating;

    this.layerMills.replaceChildren();
    this.layerTargets.replaceChildren();
    this.layerPieces.replaceChildren();

    // 1. Highlight newly formed mill line(s)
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
            class: 'mill-line',
            filter: 'url(#mill-glow)',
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

    // 3. Highlight legal targets / capturable targets (only when human can act)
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

    // 4. Render seated cows
    const lastTargetNode =
      state.lastMove && state.lastMove.type !== 'capture' ? state.lastMove.to : null;
    const opponent = getOpponent(current);

    for (let i = 0; i < state.board.length; i += 1) {
      const owner = state.board[i];
      if (!owner || i === this.hiddenNode) continue;

      const { cx, cy } = nodeCoords(i);
      const isSelected = this.selectedNode === i;
      const isCapturable = capturableSet.has(i);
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
      } else if (isSelectable) {
        g.appendChild(
          createSvgEl('circle', {
            cx,
            cy,
            r: COW_RADIUS + 4,
            class: 'cow-selectable-halo',
          })
        );
      }

      g.appendChild(
        buildCowVisual(owner, cx, cy, {
          filterId: 'piece-shadow',
          showLastPip: lastTargetNode === i,
        })
      );

      this.layerPieces.appendChild(g);
    }

    // 5. Update hit-target cursors and aria-labels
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
