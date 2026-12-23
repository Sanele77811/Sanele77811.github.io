/**
 * Morabaraba (Umlabalaba) — AI Opponent Engine.
 * Pure ES module using getLegalMoves and applyMove from rules.js.
 * Supports Easy (basic/random), Medium (alpha-beta depth 2–3),
 * and Hard (alpha-beta depth 4–5 with positional evaluation).
 */

import {
  MILLS,
  ADJACENCY,
  NODES,
  getOpponent,
  countBoardCows,
  getPlayerPhase,
  getLegalMoves,
  applyMove,
  getStateKey,
} from './rules.js';

export const DIFFICULTIES = Object.freeze(['easy', 'medium', 'hard']);

const WIN_SCORE = 100000;

// Precompute strategic node weights: middle ring (degree 4) and corners (3 mills) are most valuable
const NODE_WEIGHTS = Object.freeze(
  NODES.map((node, idx) => {
    const degree = ADJACENCY[idx].length;
    const isCorner = idx % 2 === 0;
    return (degree === 4 ? 8 : 3) + (isCorner ? 4 : 0);
  })
);

/**
 * Evaluates a Morabaraba position from `perspective`'s point of view.
 * Positive scores favor `perspective`; negative scores favor the opponent.
 * @param {object} state
 * @param {'light' | 'dark'} perspective
 * @returns {number}
 */
export function evaluateState(state, perspective) {
  const opp = getOpponent(perspective);

  if (state.status === 'won') {
    return state.winner === perspective ? WIN_SCORE : -WIN_SCORE;
  }
  if (state.status === 'draw') {
    return 0;
  }

  const board = state.board;
  const myOnBoard = countBoardCows(board, perspective);
  const oppOnBoard = countBoardCows(board, opp);
  const myTotal = myOnBoard + state.inHand[perspective];
  const oppTotal = oppOnBoard + state.inHand[opp];

  let score = 0;

  // 1. Material balance (dominant factor)
  score += (myTotal - oppTotal) * 240;

  // Extra urgency when a player is down to 3 cows post-placing (one capture from defeat)
  if (state.inHand[opp] === 0 && oppOnBoard === 3) score += 65;
  if (state.inHand[perspective] === 0 && myOnBoard === 3) score -= 65;

  // 2. Pending captures (critical for valuing single & double mills at search leaves)
  if (state.pendingCaptures > 0) {
    const capBonus = state.pendingCaptures * 215;
    score += state.currentPlayer === perspective ? capBonus : -capBonus;
  }

  const myPhase = getPlayerPhase(state, perspective);
  const oppPhase = getPlayerPhase(state, opp);

  // 3. Mills, 2-in-a-row threats, and double-mill forks
  const myThreatNodes = new Uint8Array(24);
  const oppThreatNodes = new Uint8Array(24);

  for (let i = 0; i < MILLS.length; i += 1) {
    const [a, b, c] = MILLS[i];
    const ca = board[a];
    const cb = board[b];
    const cc = board[c];

    let myCount = 0;
    let oppCount = 0;
    let emptyNode = -1;

    if (ca === perspective) myCount += 1;
    else if (ca === opp) oppCount += 1;
    else emptyNode = a;

    if (cb === perspective) myCount += 1;
    else if (cb === opp) oppCount += 1;
    else emptyNode = b;

    if (cc === perspective) myCount += 1;
    else if (cc === opp) oppCount += 1;
    else emptyNode = c;

    if (myCount === 3) {
      score += 50;
    } else if (oppCount === 3) {
      score -= 50;
    } else if (myCount === 2 && oppCount === 0) {
      myThreatNodes[emptyNode] += 1;
      score += myPhase === 'moving' ? scoreActionableThreat(board, perspective, MILLS[i], emptyNode) : 30;
    } else if (oppCount === 2 && myCount === 0) {
      oppThreatNodes[emptyNode] += 1;
      score -= oppPhase === 'moving' ? scoreActionableThreat(board, opp, MILLS[i], emptyNode) : 30;
    }
  }

  // Double-mill threat bonus: an empty node that completes 2+ mills at once
  for (let i = 0; i < 24; i += 1) {
    if (myThreatNodes[i] >= 2) {
      score += 95 * (myThreatNodes[i] - 1);
    }
    if (oppThreatNodes[i] >= 2) {
      score -= 95 * (oppThreatNodes[i] - 1);
    }
  }

  // 4. Mobility, blocked cows, and strategic intersection control
  let myMobility = 0;
  let oppMobility = 0;
  let myBlocked = 0;
  let oppBlocked = 0;

  for (let i = 0; i < 24; i += 1) {
    const cell = board[i];
    if (!cell) continue;

    const neighbors = ADJACENCY[i];
    let freeAdj = 0;
    for (let j = 0; j < neighbors.length; j += 1) {
      if (board[neighbors[j]] === null) freeAdj += 1;
    }

    if (cell === perspective) {
      score += NODE_WEIGHTS[i];
      myMobility += freeAdj;
      if (freeAdj === 0) myBlocked += 1;
    } else {
      score -= NODE_WEIGHTS[i];
      oppMobility += freeAdj;
      if (freeAdj === 0) oppBlocked += 1;
    }
  }

  // Mobility matters most during Placing (avoid getting boxed in) and Moving
  if (myPhase !== 'flying') {
    score += myMobility * 7;
    score -= myBlocked * (myPhase === 'moving' ? 36 : 14);
  }
  if (oppPhase !== 'flying') {
    score -= oppMobility * 7;
    score += oppBlocked * (oppPhase === 'moving' ? 36 : 14);
  }

  return score;
}

/**
 * In Moving phase, a 2-in-a-row threat is much stronger if a friendly cow
 * adjacent to `emptyNode` (not already part of `mill`) can immediately slide in.
 */
function scoreActionableThreat(board, player, mill, emptyNode) {
  const neighbors = ADJACENCY[emptyNode];
  for (let j = 0; j < neighbors.length; j += 1) {
    const n = neighbors[j];
    if (board[n] === player && n !== mill[0] && n !== mill[1] && n !== mill[2]) {
      return 44;
    }
  }
  return 18;
}

/**
 * Fast heuristic score for move ordering (improves alpha-beta pruning dramatically).
 */
function orderMoveScore(state, move) {
  const player = state.currentPlayer;
  const opp = getOpponent(player);
  const board = state.board;

  if (move.type === 'capture') {
    // Prefer capturing opponent cows that participate in 2-in-a-row threats or high-degree hubs
    let s = NODE_WEIGHTS[move.target] * 2;
    for (let i = 0; i < MILLS.length; i += 1) {
      const m = MILLS[i];
      if (!m.includes(move.target)) continue;
      let oppC = 0;
      let emptyC = 0;
      for (let k = 0; k < 3; k += 1) {
        if (board[m[k]] === opp) oppC += 1;
        else if (board[m[k]] === null) emptyC += 1;
      }
      if (oppC === 2 && emptyC === 1) s += 80;
      if (oppC === 3) s += 60;
    }
    return 500 + s;
  }

  // Simulate board locally without full applyMove for cheap ordering
  const to = move.to;
  const from = move.type === 'place' ? -1 : move.from;
  let score = NODE_WEIGHTS[to];

  let myMills = 0;
  let blockedOppMills = 0;
  let createdThreats = 0;

  for (let i = 0; i < MILLS.length; i += 1) {
    const m = MILLS[i];
    if (!m.includes(to)) continue;
    let myC = 0;
    let oppC = 0;
    for (let k = 0; k < 3; k += 1) {
      const idx = m[k];
      if (idx === to) {
        myC += 1;
      } else if (idx === from) {
        // emptied
      } else if (board[idx] === player) {
        myC += 1;
      } else if (board[idx] === opp) {
        oppC += 1;
      }
    }
    if (myC === 3) myMills += 1;
    else if (myC === 2 && oppC === 0) createdThreats += 1;
    else if (oppC === 2) blockedOppMills += 1;
  }

  if (myMills >= 2) score += 900;
  else if (myMills === 1) score += 550;
  if (blockedOppMills > 0) score += 260 * blockedOppMills;
  if (createdThreats >= 2) score += 160;
  else if (createdThreats === 1) score += 45;

  return score;
}

function sortMoves(state, moves) {
  const scored = moves.map((move) => ({ move, score: orderMoveScore(state, move) }));
  scored.sort((a, b) => b.score - a.score);
  return scored.map((entry) => entry.move);
}

/**
 * Alpha-beta minimax search that natively handles consecutive same-player turns
 * (single & double captures) without breaking the maximizing/minimizing invariant.
 */
function alphabeta(state, depth, alpha, beta, perspective, tt, deadline, stats) {
  stats.nodes += 1;

  if (state.status !== 'playing') {
    if (state.status === 'won') {
      const base = state.winner === perspective ? WIN_SCORE : -WIN_SCORE;
      // Prefer quicker wins and slower losses
      return state.winner === perspective ? base + depth * 10 : base - depth * 10;
    }
    return 0;
  }

  if (depth <= 0) {
    return evaluateState(state, perspective);
  }

  if (deadline && (stats.nodes & 255) === 0 && Date.now() >= deadline) {
    stats.aborted = true;
    return evaluateState(state, perspective);
  }

  const key = `${getStateKey(state)}|${depth}|${perspective}`;
  const cached = tt.get(key);
  if (cached !== undefined) {
    if (cached.flag === 'EXACT') return cached.value;
    if (cached.flag === 'LOWER' && cached.value > alpha) alpha = cached.value;
    else if (cached.flag === 'UPPER' && cached.value < beta) beta = cached.value;
    if (alpha >= beta) return cached.value;
  }

  const legalMoves = getLegalMoves(state);
  if (legalMoves.length === 0) {
    return evaluateState(state, perspective);
  }

  const ordered = sortMoves(state, legalMoves);
  const maximizing = state.currentPlayer === perspective;
  const origAlpha = alpha;
  const origBeta = beta;
  let bestVal = maximizing ? -Infinity : Infinity;

  for (let i = 0; i < ordered.length; i += 1) {
    const nextState = applyMove(state, ordered[i]);
    // Do not burn full depth on capture sub-steps so mill-forming moves always see their reward
    const nextDepth = ordered[i].type === 'capture' ? depth : depth - 1;
    const val = alphabeta(nextState, nextDepth, alpha, beta, perspective, tt, deadline, stats);

    if (stats.aborted) return bestVal === Infinity || bestVal === -Infinity ? val : bestVal;

    if (maximizing) {
      if (val > bestVal) bestVal = val;
      if (bestVal > alpha) alpha = bestVal;
      if (alpha >= beta) break;
    } else {
      if (val < bestVal) bestVal = val;
      if (bestVal < beta) beta = bestVal;
      if (alpha >= beta) break;
    }
  }

  if (tt.size < 40000) {
    let flag = 'EXACT';
    if (bestVal <= origAlpha) flag = 'UPPER';
    else if (bestVal >= origBeta) flag = 'LOWER';
    tt.set(key, { value: bestVal, flag });
  }

  return bestVal;
}

function searchBestMove(state, maxDepth, timeBudgetMs, rng) {
  const perspective = state.currentPlayer;
  const legalMoves = getLegalMoves(state);
  if (legalMoves.length === 0) return null;
  if (legalMoves.length === 1) return legalMoves[0];

  const ordered = sortMoves(state, legalMoves);
  const deadline = timeBudgetMs > 0 ? Date.now() + timeBudgetMs : 0;
  const tt = new Map();

  let bestMove = ordered[0];
  let bestScore = -Infinity;

  // Iterative deepening from depth 1..maxDepth so we always have a strong result within budget
  const startDepth = Math.min(2, maxDepth);
  for (let depth = startDepth; depth <= maxDepth; depth += 1) {
    const stats = { nodes: 0, aborted: false };
    let alpha = -Infinity;
    const beta = Infinity;
    let iterBestScore = -Infinity;
    let iterBestMoves = [];

    // Reorder root so previous bestMove is searched first
    const rootMoves =
      depth > startDepth
        ? [bestMove, ...ordered.filter((m) => m !== bestMove)]
        : ordered;

    for (let i = 0; i < rootMoves.length; i += 1) {
      const move = rootMoves[i];
      const nextState = applyMove(state, move);
      const nextDepth = move.type === 'capture' ? depth : depth - 1;
      const score = alphabeta(nextState, nextDepth, alpha, beta, perspective, tt, deadline, stats);

      if (stats.aborted) break;

      if (score > iterBestScore) {
        iterBestScore = score;
        iterBestMoves = [move];
      } else if (score === iterBestScore) {
        iterBestMoves.push(move);
      }

      if (score > alpha) alpha = score;
    }

    if (!stats.aborted && iterBestMoves.length > 0) {
      bestScore = iterBestScore;
      bestMove = iterBestMoves[Math.floor(rng() * iterBestMoves.length)];
      // Stop early if forced win found
      if (bestScore >= WIN_SCORE - 500) break;
    }

    if (stats.aborted) break;
  }

  return bestMove;
}

/**
 * Selects a legal move for `state.currentPlayer` at the chosen difficulty.
 * - 'easy': casual mix of random moves and basic mill/capture recognition
 * - 'medium': alpha-beta depth 2–3
 * - 'hard': alpha-beta depth 4–5 with full positional evaluation & iterative deepening
 *
 * @param {object} state
 * @param {'easy' | 'medium' | 'hard'} [difficulty='medium']
 * @param {{ rng?: () => number, timeBudgetMs?: number }} [options]
 * @returns {object | null}
 */
export function chooseMove(state, difficulty = 'medium', options = {}) {
  if (state.status !== 'playing') return null;

  const legalMoves = getLegalMoves(state);
  if (legalMoves.length === 0) return null;
  if (legalMoves.length === 1) return legalMoves[0];

  const rng = typeof options.rng === 'function' ? options.rng : Math.random;

  if (difficulty === 'easy') {
    // 50% chance to pick an immediate mill/capture or block; otherwise pick randomly
    if (rng() < 0.5) {
      const ordered = sortMoves(state, legalMoves);
      const topBucket = ordered.slice(0, Math.min(3, ordered.length));
      return topBucket[Math.floor(rng() * topBucket.length)];
    }
    return legalMoves[Math.floor(rng() * legalMoves.length)];
  }

  if (difficulty === 'medium') {
    // Depth 3 normally; depth 2 when branching factor is very large (e.g., flying with 50+ moves)
    const targetDepth = legalMoves.length > 36 ? 2 : 3;
    const budget = options.timeBudgetMs ?? 220;
    return searchBestMove(state, targetDepth, budget, rng);
  }

  // Hard: depth 4–5 with iterative deepening & positional evaluation
  const targetDepth = legalMoves.length <= 20 ? 5 : 4;
  const budget = options.timeBudgetMs ?? 550;
  return searchBestMove(state, targetDepth, budget, rng);
}
