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
    // Game mode configuration (defaults shown in initial Setup modal)
    this.mode = 'ai'; // '2p' | 'ai'
    this.aiDifficulty = 'medium'; // 'easy' | 'medium' | 'hard'
    this.colorPreference = 'light'; // 'light' | 'dark' | 'random'
    this.humanColor = 'light';
    this.aiColor = 'dark';
    this.hasStartedGame = false;
    this.assignedSideLabel = null; // Brief pill when Random assigns a side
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
    this.isAiThinking = false;
    this.isAnimating = false;

    // Active drag state
    this.drag = null;

    // DOM references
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
    this._bindGameOverModal();
    this._syncSoundButton();
    this.render();

    // Immediately show Game Setup on launch; do NOT start AI until Start Game is tapped
    this._openSetupModal({ isLaunch: true });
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
      ? 'Choose your mode and start playing'
      : 'Change mode, AI difficulty, or color';
    this.elBtnSetupClose.hidden = isLaunch;
    this.elBtnSetupCancel.hidden = isLaunch;
    this.elSetupActions.classList.toggle('is-single', isLaunch);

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
    this.elBtnSound.setAttribute('aria-label', muted ? 'Sound muted, tap to unmute' : 'Sound on, tap to mute');
    this.elIconSoundOn.hidden = muted;
    this.elIconSoundOff.hidden = !muted;
  }

  startNewGame() {
    this._cancelPendingWork();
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

    if (isHumanActor) {
      this.undoSnapshot = prev;
      this.assignedSideLabel = null;
    }

    const next = applyMove(prev, move);
    this.state = next;
    this.selectedNode = null;
    this.newlyPlacedNode = !fromDrag && !fromAnimation && move.type === 'place' ? move.to : null;

    // Captures exclusively trigger playCapture (with extra snap on 2nd double-capture hit)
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
      this.gameOverDismissed = false;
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

    // Undo button state
    this.elBtnUndo.disabled = this.undoSnapshot === null;
  }

  _renderBoard() {
    const { state } = this;
    const legalMoves = getLegalMoves(state);
    const current = state.currentPlayer;
    const phase = getPlayerPhase(state, current);
    const humanCanAct =
      this.hasStartedGame &&
      state.status === 'playing' &&
      !this._isAiTurn() &&
      !this.isAnimating;

    this.layerMills.replaceChildren();
    this.layerTargets.replaceChildren();
    this.layerPieces.replaceChildren();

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
