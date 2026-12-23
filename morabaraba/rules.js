/**
 * Morabaraba (Umlabalaba) — Pure, immutable rules engine.
 * Zero DOM dependencies; safe for browser ES modules, Node.js tests, and AI search.
 */

export const PLAYERS = Object.freeze(['light', 'dark']);
export const COWS_PER_PLAYER = 12;
export const FLYING_DRAW_PLIES = 20; // 10 full moves each when both players are flying
export const NO_CAPTURE_DRAW_PLIES = 100; // 50 full moves without capture post-placing
export const MAX_CAPTURES_PER_MOVE = 2;

/**
 * Standard 24-node Morabaraba board (3 concentric squares of 8 nodes).
 * Coordinates (x, y) lie on a 0..6 logical grid.
 */
export const NODES = Object.freeze([
  // Outer square (ring 0), clockwise from top-left
  Object.freeze({ id: 0, label: 'a7', ring: 0, x: 0, y: 0 }),
  Object.freeze({ id: 1, label: 'd7', ring: 0, x: 3, y: 0 }),
  Object.freeze({ id: 2, label: 'g7', ring: 0, x: 6, y: 0 }),
  Object.freeze({ id: 3, label: 'g4', ring: 0, x: 6, y: 3 }),
  Object.freeze({ id: 4, label: 'g1', ring: 0, x: 6, y: 6 }),
  Object.freeze({ id: 5, label: 'd1', ring: 0, x: 3, y: 6 }),
  Object.freeze({ id: 6, label: 'a1', ring: 0, x: 0, y: 6 }),
  Object.freeze({ id: 7, label: 'a4', ring: 0, x: 0, y: 3 }),

  // Middle square (ring 1), clockwise from top-left
  Object.freeze({ id: 8, label: 'b6', ring: 1, x: 1, y: 1 }),
  Object.freeze({ id: 9, label: 'd6', ring: 1, x: 3, y: 1 }),
  Object.freeze({ id: 10, label: 'f6', ring: 1, x: 5, y: 1 }),
  Object.freeze({ id: 11, label: 'f4', ring: 1, x: 5, y: 3 }),
  Object.freeze({ id: 12, label: 'f2', ring: 1, x: 5, y: 5 }),
  Object.freeze({ id: 13, label: 'd2', ring: 1, x: 3, y: 5 }),
  Object.freeze({ id: 14, label: 'b2', ring: 1, x: 1, y: 5 }),
  Object.freeze({ id: 15, label: 'b4', ring: 1, x: 1, y: 3 }),

  // Inner square (ring 2), clockwise from top-left
  Object.freeze({ id: 16, label: 'c5', ring: 2, x: 2, y: 2 }),
  Object.freeze({ id: 17, label: 'd5', ring: 2, x: 3, y: 2 }),
  Object.freeze({ id: 18, label: 'e5', ring: 2, x: 4, y: 2 }),
  Object.freeze({ id: 19, label: 'e4', ring: 2, x: 4, y: 3 }),
  Object.freeze({ id: 20, label: 'e3', ring: 2, x: 4, y: 4 }),
  Object.freeze({ id: 21, label: 'd3', ring: 2, x: 3, y: 4 }),
  Object.freeze({ id: 22, label: 'c3', ring: 2, x: 2, y: 4 }),
  Object.freeze({ id: 23, label: 'c4', ring: 2, x: 2, y: 3 }),
]);

/**
 * 40 undirected edges: 3 rings (24) + 4 orthogonal spokes (8) + 4 corner diagonals (8).
 */
export const EDGES = Object.freeze([
  // Ring 0 perimeter
  [0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 7], [7, 0],
  // Ring 1 perimeter
  [8, 9], [9, 10], [10, 11], [11, 12], [12, 13], [13, 14], [14, 15], [15, 8],
  // Ring 2 perimeter
  [16, 17], [17, 18], [18, 19], [19, 20], [20, 21], [21, 22], [22, 23], [23, 16],
  // Orthogonal spokes
  [1, 9], [9, 17],
  [3, 11], [11, 19],
  [5, 13], [13, 21],
  [7, 15], [15, 23],
  // Corner diagonals
  [0, 8], [8, 16],
  [2, 10], [10, 18],
  [4, 12], [12, 20],
  [6, 14], [14, 22],
].map((pair) => Object.freeze(pair)));

/**
 * Precomputed sorted adjacency list for each of the 24 nodes.
 */
export const ADJACENCY = Object.freeze(
  (() => {
    const adj = Array.from({ length: NODES.length }, () => []);
    for (const [a, b] of EDGES) {
      adj[a].push(b);
      adj[b].push(a);
    }
    return adj.map((neighbors) => Object.freeze(neighbors.sort((x, y) => x - y)));
  })()
);

/**
 * All 20 possible 3-in-a-row mills:
 * 12 ring sides + 4 orthogonal cross-ring spokes + 4 corner diagonals.
 */
export const MILLS = Object.freeze([
  // Outer ring sides
  [0, 1, 2], [2, 3, 4], [4, 5, 6], [6, 7, 0],
  // Middle ring sides
  [8, 9, 10], [10, 11, 12], [12, 13, 14], [14, 15, 8],
  // Inner ring sides
  [16, 17, 18], [18, 19, 20], [20, 21, 22], [22, 23, 16],
  // Orthogonal spokes
  [1, 9, 17], [3, 11, 19], [5, 13, 21], [7, 15, 23],
  // Corner diagonals
  [0, 8, 16], [2, 10, 18], [4, 12, 20], [6, 14, 22],
].map((mill) => Object.freeze(mill)));

const NODE_MILLS = Object.freeze(
  Array.from({ length: NODES.length }, (_, nodeId) =>
    Object.freeze(MILLS.filter((mill) => mill.includes(nodeId)))
  )
);

/**
 * Returns the opposing player identifier.
 * @param {'light' | 'dark'} player
 * @returns {'light' | 'dark'}
 */
export function getOpponent(player) {
  return player === 'light' ? 'dark' : 'light';
}

/**
 * Counts how many cows `player` currently has on the board.
 * @param {Array<'light' | 'dark' | null>} board
 * @param {'light' | 'dark'} player
 * @returns {number}
 */
export function countBoardCows(board, player) {
  let count = 0;
  for (let i = 0; i < board.length; i += 1) {
    if (board[i] === player) count += 1;
  }
  return count;
}

/**
 * Determines a player's current phase: 'placing', 'moving', or 'flying'.
 * @param {object} state
 * @param {'light' | 'dark'} [player=state.currentPlayer]
 * @returns {'placing' | 'moving' | 'flying'}
 */
export function getPlayerPhase(state, player = state.currentPlayer) {
  if (state.inHand[player] > 0) return 'placing';
  const onBoard = countBoardCows(state.board, player);
  return onBoard <= 3 ? 'flying' : 'moving';
}

/**
 * Returns all currently intact mills owned by `player`.
 * @param {Array<'light' | 'dark' | null>} board
 * @param {'light' | 'dark'} player
 * @returns {Array<readonly number[]>}
 */
export function getPlayerMills(board, player) {
  const result = [];
  for (let i = 0; i < MILLS.length; i += 1) {
    const [a, b, c] = MILLS[i];
    if (board[a] === player && board[b] === player && board[c] === player) {
      result.push(MILLS[i]);
    }
  }
  return result;
}

/**
 * Returns all mills containing `nodeIndex` that are currently completed by `player`.
 * @param {Array<'light' | 'dark' | null>} board
 * @param {'light' | 'dark'} player
 * @param {number} nodeIndex
 * @returns {Array<readonly number[]>}
 */
export function getFormedMills(board, player, nodeIndex) {
  const candidateMills = NODE_MILLS[nodeIndex];
  if (!candidateMills) return [];
  const formed = [];
  for (let i = 0; i < candidateMills.length; i += 1) {
    const mill = candidateMills[i];
    if (
      board[mill[0]] === player &&
      board[mill[1]] === player &&
      board[mill[2]] === player
    ) {
      formed.push(mill);
    }
  }
  return formed;
}

/**
 * Returns true if the cow at `nodeIndex` belongs to any intact mill of its owner.
 * @param {Array<'light' | 'dark' | null>} board
 * @param {number} nodeIndex
 * @returns {boolean}
 */
export function isNodeInMill(board, nodeIndex) {
  const owner = board[nodeIndex];
  if (!owner) return false;
  return getFormedMills(board, owner, nodeIndex).length > 0;
}

/**
 * Returns opponent node indices that `capturer` is allowed to capture.
 * Opponent cows inside an intact mill are protected UNLESS every opponent cow
 * on the board is currently part of a mill.
 * @param {object} state
 * @param {'light' | 'dark'} [capturer=state.currentPlayer]
 * @returns {number[]}
 */
export function getCapturableNodes(state, capturer = state.currentPlayer) {
  const opponent = getOpponent(capturer);
  const allOpponentNodes = [];
  const unprotectedNodes = [];

  for (let i = 0; i < state.board.length; i += 1) {
    if (state.board[i] === opponent) {
      allOpponentNodes.push(i);
      if (!isNodeInMill(state.board, i)) {
        unprotectedNodes.push(i);
      }
    }
  }

  return unprotectedNodes.length > 0 ? unprotectedNodes : allOpponentNodes;
}

/**
 * Deterministic position key for threefold-repetition detection and AI hashing.
 * @param {object} state
 * @returns {string}
 */
export function getStateKey(state) {
  let boardStr = '';
  for (let i = 0; i < state.board.length; i += 1) {
    const cell = state.board[i];
    boardStr += cell === 'light' ? 'L' : cell === 'dark' ? 'D' : '.';
  }
  return `${boardStr}|${state.currentPlayer}|${state.inHand.light},${state.inHand.dark}|${state.pendingCaptures}`;
}

/**
 * Creates a fresh initial Morabaraba game state.
 * @returns {object}
 */
export function createInitialState() {
  const state = {
    board: Array(NODES.length).fill(null),
    currentPlayer: 'light',
    inHand: { light: COWS_PER_PLAYER, dark: COWS_PER_PLAYER },
    captured: { light: 0, dark: 0 },
    pendingCaptures: 0,
    formedMills: [],
    lastMove: null,
    movesSinceCapture: 0,
    flyingMovesSinceCapture: 0,
    positionCounts: {},
    status: 'playing',
    winner: null,
    endReason: null,
  };
  state.positionCounts[getStateKey(state)] = 1;
  return state;
}

/**
 * Returns whether the game has ended (win or draw).
 * @param {object} state
 * @returns {boolean}
 */
export function isGameOver(state) {
  return state.status !== 'playing';
}

/**
 * Returns all legal moves for the current player in `state`.
 * Move shapes:
 * - { type: 'place', to }
 * - { type: 'move', from, to }
 * - { type: 'fly', from, to }
 * - { type: 'capture', target }
 * @param {object} state
 * @returns {Array<object>}
 */
export function getLegalMoves(state) {
  if (state.status !== 'playing') return [];

  const player = state.currentPlayer;

  if (state.pendingCaptures > 0) {
    return getCapturableNodes(state, player).map((target) => ({
      type: 'capture',
      target,
    }));
  }

  const phase = getPlayerPhase(state, player);
  const moves = [];

  if (phase === 'placing') {
    for (let i = 0; i < state.board.length; i += 1) {
      if (state.board[i] === null) {
        moves.push({ type: 'place', to: i });
      }
    }
    return moves;
  }

  if (phase === 'moving') {
    for (let from = 0; from < state.board.length; from += 1) {
      if (state.board[from] !== player) continue;
      const neighbors = ADJACENCY[from];
      for (let j = 0; j < neighbors.length; j += 1) {
        const to = neighbors[j];
        if (state.board[to] === null) {
          moves.push({ type: 'move', from, to });
        }
      }
    }
    return moves;
  }

  // Flying phase: move any own cow to any empty intersection
  const emptyNodes = [];
  for (let i = 0; i < state.board.length; i += 1) {
    if (state.board[i] === null) emptyNodes.push(i);
  }
  for (let from = 0; from < state.board.length; from += 1) {
    if (state.board[from] !== player) continue;
    for (let j = 0; j < emptyNodes.length; j += 1) {
      moves.push({ type: 'fly', from, to: emptyNodes[j] });
    }
  }
  return moves;
}

function isSameMove(a, b) {
  if (!a || !b || a.type !== b.type) return false;
  if (a.type === 'place') return a.to === b.to;
  if (a.type === 'capture') return a.target === b.target;
  return a.from === b.from && a.to === b.to;
}

/**
 * Finalizes a turn transition onto `nextPlayer` and evaluates win/draw end conditions.
 */
function finalizeTurn(draft, actingPlayer, justPlaced) {
  const nextPlayer = getOpponent(actingPlayer);
  draft.currentPlayer = nextPlayer;
  draft.pendingCaptures = 0;
  draft.formedMills = [];

  const placingFinished = draft.inHand.light === 0 && draft.inHand.dark === 0;

  // 1. If all 24 nodes are filled right as Placing finishes with no captures, it's a draw.
  if (justPlaced && placingFinished && draft.board.every((cell) => cell !== null)) {
    draft.status = 'draw';
    draft.winner = null;
    draft.endReason = 'board-full';
    return draft;
  }

  // 2. Material loss check for the incoming player (only after their placing is done).
  if (draft.inHand[nextPlayer] === 0 && countBoardCows(draft.board, nextPlayer) < 3) {
    draft.status = 'won';
    draft.winner = actingPlayer;
    draft.endReason = 'insufficient-cows';
    return draft;
  }

  // 3. No legal moves check (e.g., all pieces boxed in during Moving phase).
  if (getLegalMoves(draft).length === 0) {
    draft.status = 'won';
    draft.winner = actingPlayer;
    draft.endReason = 'no-legal-moves';
    return draft;
  }

  // 4. Threefold repetition check.
  const key = getStateKey(draft);
  const nextCount = (draft.positionCounts[key] || 0) + 1;
  draft.positionCounts = { ...draft.positionCounts, [key]: nextCount };
  if (nextCount >= 3) {
    draft.status = 'draw';
    draft.winner = null;
    draft.endReason = 'threefold-repetition';
    return draft;
  }

  // 5. Flying-phase no-capture draw (both players at 3 cows).
  if (draft.flyingMovesSinceCapture >= FLYING_DRAW_PLIES) {
    draft.status = 'draw';
    draft.winner = null;
    draft.endReason = 'flying-draw';
    return draft;
  }

  // 6. General stagnation draw (post-placing moves without capture).
  if (draft.movesSinceCapture >= NO_CAPTURE_DRAW_PLIES) {
    draft.status = 'draw';
    draft.winner = null;
    draft.endReason = 'no-capture-limit';
    return draft;
  }

  return draft;
}

/**
 * Applies a legal move to `state` and returns a brand-new immutable game state.
 * Throws an Error if the move is illegal or the game is already over.
 * @param {object} state
 * @param {object} move
 * @returns {object}
 */
export function applyMove(state, move) {
  if (state.status !== 'playing') {
    throw new Error('Cannot apply move: game is already over.');
  }

  const legalMoves = getLegalMoves(state);
  const matched = legalMoves.find((m) => isSameMove(m, move));
  if (!matched) {
    throw new Error(`Illegal move: ${JSON.stringify(move)}`);
  }

  const player = state.currentPlayer;
  const opponent = getOpponent(player);
  const nextBoard = state.board.slice();
  const nextInHand = { ...state.inHand };
  const nextCaptured = { ...state.captured };

  // Handle capture sub-step
  if (matched.type === 'capture') {
    nextBoard[matched.target] = null;
    nextCaptured[player] += 1;

    const remainingCaptures = state.pendingCaptures - 1;
    const oppBoardCount = countBoardCows(nextBoard, opponent);

    const draft = {
      board: nextBoard,
      currentPlayer: player,
      inHand: nextInHand,
      captured: nextCaptured,
      pendingCaptures: remainingCaptures,
      formedMills: state.formedMills.map((m) => m.slice()),
      lastMove: { ...matched, player },
      movesSinceCapture: 0,
      flyingMovesSinceCapture: 0,
      positionCounts: { ...state.positionCounts },
      status: 'playing',
      winner: null,
      endReason: null,
    };

    // Immediate victory if opponent has finished placing and drops below 3 cows
    if (nextInHand[opponent] === 0 && oppBoardCount < 3) {
      draft.pendingCaptures = 0;
      draft.status = 'won';
      draft.winner = player;
      draft.endReason = 'insufficient-cows';
      return draft;
    }

    // Continue sequential capture if a 2nd capture remains and opponent still has cows on board.
    // Next call to getLegalMoves(draft) re-evaluates mill protection on the updated board.
    if (remainingCaptures > 0 && oppBoardCount > 0) {
      return draft;
    }

    // All captures completed -> pass turn to opponent
    return finalizeTurn(draft, player, false);
  }

  // Handle place / move / fly
  if (matched.type === 'place') {
    nextBoard[matched.to] = player;
    nextInHand[player] -= 1;
  } else {
    nextBoard[matched.from] = null;
    nextBoard[matched.to] = player;
  }

  const formedMills = getFormedMills(nextBoard, player, matched.to).map((m) => m.slice());
  const oppBoardCount = countBoardCows(nextBoard, opponent);
  const capturesAwarded = Math.min(MAX_CAPTURES_PER_MOVE, formedMills.length, oppBoardCount);

  if (capturesAwarded > 0) {
    return {
      board: nextBoard,
      currentPlayer: player,
      inHand: nextInHand,
      captured: nextCaptured,
      pendingCaptures: capturesAwarded,
      formedMills,
      lastMove: { ...matched, player },
      movesSinceCapture: state.movesSinceCapture,
      flyingMovesSinceCapture: state.flyingMovesSinceCapture,
      positionCounts: { ...state.positionCounts },
      status: 'playing',
      winner: null,
      endReason: null,
    };
  }

  const bothFinishedPlacing = nextInHand.light === 0 && nextInHand.dark === 0;
  const bothFlying =
    bothFinishedPlacing &&
    countBoardCows(nextBoard, 'light') === 3 &&
    countBoardCows(nextBoard, 'dark') === 3;

  const isBoardMovement = matched.type === 'move' || matched.type === 'fly';
  const nextMovesSinceCapture =
    isBoardMovement && bothFinishedPlacing ? state.movesSinceCapture + 1 : 0;
  const nextFlyingMovesSinceCapture =
    isBoardMovement && bothFlying ? state.flyingMovesSinceCapture + 1 : 0;

  const draft = {
    board: nextBoard,
    currentPlayer: player,
    inHand: nextInHand,
    captured: nextCaptured,
    pendingCaptures: 0,
    formedMills: [],
    lastMove: { ...matched, player },
    movesSinceCapture: nextMovesSinceCapture,
    flyingMovesSinceCapture: nextFlyingMovesSinceCapture,
    positionCounts: { ...state.positionCounts },
    status: 'playing',
    winner: null,
    endReason: null,
  };

  return finalizeTurn(draft, player, matched.type === 'place');
}
