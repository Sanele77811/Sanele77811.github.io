import test from 'node:test';
import assert from 'node:assert/strict';

import {
  NODES,
  EDGES,
  ADJACENCY,
  MILLS,
  COWS_PER_PLAYER,
  FLYING_DRAW_PLIES,
  NO_CAPTURE_DRAW_PLIES,
  createInitialState,
  countBoardCows,
  getPlayerPhase,
  getPlayerMills,
  getFormedMills,
  getCapturableNodes,
  getLegalMoves,
  applyMove,
  isGameOver,
  getStateKey,
} from './rules.js';

/**
 * Helper to construct a valid mid-game state for focused rule tests.
 */
function makeState(overrides = {}) {
  const base = createInitialState();
  const state = {
    ...base,
    board: Array(24).fill(null),
    inHand: { light: 0, dark: 0 },
    captured: { light: 0, dark: 0 },
    positionCounts: {},
    ...overrides,
  };
  if (overrides.lightNodes) {
    for (const n of overrides.lightNodes) state.board[n] = 'light';
  }
  if (overrides.darkNodes) {
    for (const n of overrides.darkNodes) state.board[n] = 'dark';
  }
  delete state.lightNodes;
  delete state.darkNodes;
  state.positionCounts = { [getStateKey(state)]: 1 };
  return state;
}

test('Board topology: 24 nodes, 40 symmetric edges, 20 valid mills, expected degrees', () => {
  assert.equal(NODES.length, 24);
  assert.equal(EDGES.length, 40);
  assert.equal(MILLS.length, 20);

  // Check edge symmetry and degree counts (outer & inner = 3, middle = 4)
  for (let i = 0; i < 24; i += 1) {
    const expectedDegree = NODES[i].ring === 1 ? 4 : 3;
    assert.equal(
      ADJACENCY[i].length,
      expectedDegree,
      `Node ${i} (${NODES[i].label}) should have degree ${expectedDegree}`
    );
    for (const neighbor of ADJACENCY[i]) {
      assert.ok(
        ADJACENCY[neighbor].includes(i),
        `Adjacency must be symmetric between ${i} and ${neighbor}`
      );
    }
  }

  // Every mill's consecutive nodes must be adjacent
  for (const [a, b, c] of MILLS) {
    assert.ok(ADJACENCY[a].includes(b), `Mill [${a},${b},${c}] missing edge ${a}-${b}`);
    assert.ok(ADJACENCY[b].includes(c), `Mill [${a},${b},${c}] missing edge ${b}-${c}`);
  }
});

test('Initial state & Placing phase mechanics', () => {
  const s0 = createInitialState();
  assert.equal(s0.currentPlayer, 'light');
  assert.equal(s0.inHand.light, COWS_PER_PLAYER);
  assert.equal(s0.inHand.dark, COWS_PER_PLAYER);
  assert.equal(getPlayerPhase(s0, 'light'), 'placing');
  assert.equal(getPlayerPhase(s0, 'dark'), 'placing');

  const moves0 = getLegalMoves(s0);
  assert.equal(moves0.length, 24);
  assert.ok(moves0.every((m) => m.type === 'place'));

  const s1 = applyMove(s0, { type: 'place', to: 0 });
  // Immutability check
  assert.equal(s0.board[0], null);
  assert.equal(s0.inHand.light, 12);

  assert.equal(s1.board[0], 'light');
  assert.equal(s1.inHand.light, 11);
  assert.equal(s1.currentPlayer, 'dark');
  assert.equal(getLegalMoves(s1).length, 23);

  // Cannot place on occupied intersection
  assert.throws(() => applyMove(s1, { type: 'place', to: 0 }));
});

test('Phase transitions: Placing -> Moving (>3 cows) -> Flying (3 cows)', () => {
  const movingState = makeState({
    currentPlayer: 'light',
    lightNodes: [0, 2, 4, 6],
    darkNodes: [8, 10, 12, 14],
  });
  assert.equal(getPlayerPhase(movingState, 'light'), 'moving');
  assert.equal(getPlayerPhase(movingState, 'dark'), 'moving');

  // Moving phase only allows adjacent empty nodes
  const legal = getLegalMoves(movingState);
  assert.ok(legal.every((m) => m.type === 'move'));
  assert.ok(legal.every((m) => ADJACENCY[m.from].includes(m.to)));
  // Node 0 neighbors are 1, 7, 8 (8 is occupied by dark -> only 1 and 7)
  const from0 = legal.filter((m) => m.from === 0).map((m) => m.to);
  assert.deepEqual(from0, [1, 7]);
  assert.throws(() => applyMove(movingState, { type: 'move', from: 0, to: 16 }));

  // Flying phase when a player has 3 cows and 0 in hand
  const flyingState = makeState({
    currentPlayer: 'light',
    lightNodes: [0, 2, 4],
    darkNodes: [8, 10, 12, 14],
  });
  assert.equal(getPlayerPhase(flyingState, 'light'), 'flying');
  assert.equal(getPlayerPhase(flyingState, 'dark'), 'moving');

  const flyMoves = getLegalMoves(flyingState);
  // 3 cows * 17 empty intersections = 51 fly moves
  assert.equal(flyMoves.length, 3 * (24 - 7));
  assert.ok(flyMoves.every((m) => m.type === 'fly'));

  const afterFly = applyMove(flyingState, { type: 'fly', from: 0, to: 20 });
  assert.equal(afterFly.board[0], null);
  assert.equal(afterFly.board[20], 'light');
  assert.equal(afterFly.currentPlayer, 'dark');
});

test('Mill detection covers ring sides, orthogonal spokes, and corner diagonals', () => {
  // Diagonal corner mill [0, 8, 16]
  const diagState = makeState({
    currentPlayer: 'light',
    inHand: { light: 5, dark: 5 },
    lightNodes: [0, 8],
    darkNodes: [1, 3],
  });
  const afterDiag = applyMove(diagState, { type: 'place', to: 16 });
  assert.equal(afterDiag.pendingCaptures, 1);
  assert.equal(afterDiag.currentPlayer, 'light');
  assert.equal(afterDiag.formedMills.length, 1);
  assert.deepEqual(afterDiag.formedMills[0], [0, 8, 16]);

  // Orthogonal spoke mill [1, 9, 17]
  const spokeState = makeState({
    currentPlayer: 'dark',
    lightNodes: [0, 2, 4, 6],
    darkNodes: [1, 9, 18, 20],
  });
  const afterSpoke = applyMove(spokeState, { type: 'move', from: 18, to: 17 });
  assert.equal(afterSpoke.pendingCaptures, 1);
  assert.equal(afterSpoke.currentPlayer, 'dark');
  assert.deepEqual(afterSpoke.formedMills[0], [1, 9, 17]);
});

test('Protected mills rule: cannot capture inside mill unless ALL opponent cows are in mills', () => {
  // Dark has mill [4, 5, 6] plus one unprotected cow at 11
  const stateProtected = makeState({
    currentPlayer: 'light',
    lightNodes: [0, 1, 9, 17],
    darkNodes: [4, 5, 6, 11],
  });
  // Light moves 9 -> 2? No, 9 isn't adjacent to 2; let's slide 3 -> 2 to form [0, 1, 2]
  const s1 = makeState({
    currentPlayer: 'light',
    lightNodes: [0, 1, 3, 17],
    darkNodes: [4, 5, 6, 11],
  });
  const afterMill = applyMove(s1, { type: 'move', from: 3, to: 2 });
  assert.equal(afterMill.pendingCaptures, 1);

  const capturable = getCapturableNodes(afterMill, 'light');
  assert.deepEqual(capturable, [11]);
  assert.throws(() => applyMove(afterMill, { type: 'capture', target: 4 }));

  const afterCap = applyMove(afterMill, { type: 'capture', target: 11 });
  assert.equal(afterCap.board[11], null);
  assert.equal(afterCap.pendingCaptures, 0);
  assert.equal(afterCap.currentPlayer, 'dark');

  // Now test when ALL opponent cows are in mills: Dark has [4, 5, 6] and [16, 17, 18]
  const sAllInMills = makeState({
    currentPlayer: 'light',
    lightNodes: [0, 1, 3, 20],
    darkNodes: [4, 5, 6, 16, 17, 18],
  });
  const afterMill2 = applyMove(sAllInMills, { type: 'move', from: 3, to: 2 });
  const allCapturable = getCapturableNodes(afterMill2, 'light');
  assert.deepEqual(allCapturable, [4, 5, 6, 16, 17, 18]);

  const afterBreakingMill = applyMove(afterMill2, { type: 'capture', target: 5 });
  assert.equal(afterBreakingMill.board[5], null);
  assert.equal(getPlayerMills(afterBreakingMill.board, 'dark').length, 1);
});

test('Double-mill double capture: awards 2 sequential captures & re-evaluates to unlock mill after 1st capture', () => {
  // Light places at corner 0, simultaneously completing [0, 1, 2] AND [6, 7, 0]
  // Dark has 1 unprotected cow (11) and 1 intact mill ([12, 13, 14])
  const state = makeState({
    currentPlayer: 'light',
    inHand: { light: 4, dark: 4 },
    lightNodes: [1, 2, 6, 7],
    darkNodes: [11, 12, 13, 14],
  });

  const afterDoubleMill = applyMove(state, { type: 'place', to: 0 });
  assert.equal(afterDoubleMill.pendingCaptures, 2);
  assert.equal(afterDoubleMill.currentPlayer, 'light');
  assert.equal(afterDoubleMill.formedMills.length, 2);

  // Capture 1: ONLY the unprotected cow at 11 is legal; mill [12, 13, 14] is protected
  const legal1 = getLegalMoves(afterDoubleMill);
  assert.deepEqual(legal1, [{ type: 'capture', target: 11 }]);
  assert.throws(() => applyMove(afterDoubleMill, { type: 'capture', target: 12 }));

  const afterCap1 = applyMove(afterDoubleMill, { type: 'capture', target: 11 });
  assert.equal(afterCap1.pendingCaptures, 1);
  assert.equal(afterCap1.currentPlayer, 'light'); // Still Light's turn for 2nd capture!
  assert.equal(afterCap1.captured.light, 1);

  // Capture 2: Re-evaluation sees ALL remaining Dark cows [12, 13, 14] are in a mill -> unlocked!
  const legal2 = getLegalMoves(afterCap1);
  assert.deepEqual(
    legal2.map((m) => m.target),
    [12, 13, 14]
  );

  const afterCap2 = applyMove(afterCap1, { type: 'capture', target: 13 });
  assert.equal(afterCap2.pendingCaptures, 0);
  assert.equal(afterCap2.currentPlayer, 'dark');
  assert.equal(afterCap2.captured.light, 2);
  assert.equal(countBoardCows(afterCap2.board, 'dark'), 2);
  assert.equal(afterCap2.status, 'playing'); // Dark still has cows in hand during Placing
});

test('Double-mill double capture: re-evaluates to protect remaining mill after breaking first mill', () => {
  // Light flies from 21 to 0, completing both [0, 1, 2] AND [0, 8, 16]?
  // Wait: to have 3 cows while flying, Light can't form 2 mills (needs 5 cows).
  // So test in Moving phase: Light moves from 7 -> 0, completing [0, 1, 2] and [0, 8, 16]!
  // Dark has 6 cows split across TWO intact mills: [4, 5, 6] and [18, 19, 20].
  const state = makeState({
    currentPlayer: 'light',
    lightNodes: [1, 2, 7, 8, 16],
    darkNodes: [4, 5, 6, 18, 19, 20],
  });

  const afterDoubleMill = applyMove(state, { type: 'move', from: 7, to: 0 });
  assert.equal(afterDoubleMill.pendingCaptures, 2);
  assert.equal(afterDoubleMill.formedMills.length, 2);

  // Capture 1: All 6 Dark cows are in mills -> all 6 are capturable
  const cap1Targets = getLegalMoves(afterDoubleMill).map((m) => m.target);
  assert.deepEqual(cap1Targets, [4, 5, 6, 18, 19, 20]);

  // Light captures node 5, breaking mill [4, 5, 6]. Nodes 4 and 6 are now unprotected!
  // Meanwhile [18, 19, 20] is STILL an intact mill and MUST now be protected!
  const afterCap1 = applyMove(afterDoubleMill, { type: 'capture', target: 5 });
  assert.equal(afterCap1.pendingCaptures, 1);
  assert.equal(afterCap1.currentPlayer, 'light');

  const cap2Targets = getLegalMoves(afterCap1).map((m) => m.target);
  assert.deepEqual(cap2Targets, [4, 6]);
  assert.throws(() => applyMove(afterCap1, { type: 'capture', target: 18 }));

  const afterCap2 = applyMove(afterCap1, { type: 'capture', target: 4 });
  assert.equal(afterCap2.pendingCaptures, 0);
  assert.equal(afterCap2.currentPlayer, 'dark');
  assert.equal(countBoardCows(afterCap2.board, 'dark'), 4);
});

test('Double-mill double capture: re-evaluates intersecting opponent mills sharing a corner', () => {
  // Light moves 9 -> 8? Let's form [0, 1, 2] and [2, 10, 18] by moving 3 -> 2.
  // Dark has 5 cows forming TWO mills sharing corner 6: [4, 5, 6] and [6, 14, 22].
  const state = makeState({
    currentPlayer: 'light',
    lightNodes: [0, 1, 3, 10, 18],
    darkNodes: [4, 5, 6, 14, 22],
  });

  const afterDouble = applyMove(state, { type: 'move', from: 3, to: 2 });
  assert.equal(afterDouble.pendingCaptures, 2);

  // Capture 1: All 5 Dark cows are in mills -> all 5 are capturable
  assert.deepEqual(
    getLegalMoves(afterDouble).map((m) => m.target),
    [4, 5, 6, 14, 22]
  );

  // Branch A: Capturing 4 breaks [4, 5, 6] leaving 5 loose while [6, 14, 22] stays intact & protected!
  const branchA = applyMove(afterDouble, { type: 'capture', target: 4 });
  assert.equal(branchA.pendingCaptures, 1);
  assert.deepEqual(
    getLegalMoves(branchA).map((m) => m.target),
    [5]
  );

  // Branch B: Capturing shared corner 6 breaks BOTH mills -> all 4 remaining cows become unprotected!
  const branchB = applyMove(afterDouble, { type: 'capture', target: 6 });
  assert.equal(branchB.pendingCaptures, 1);
  assert.deepEqual(
    getLegalMoves(branchB).map((m) => m.target),
    [4, 5, 14, 22]
  );
});

test('Double-mill edge cases: immediate win on 1st capture & clamping when opponent has 1 cow in Placing', () => {
  // Case 1: Post-placing, Dark has 3 cows. Light forms a double mill and takes 1st capture -> Dark drops to 2 -> immediate win!
  const winState = makeState({
    currentPlayer: 'light',
    lightNodes: [1, 2, 7, 8, 16],
    darkNodes: [4, 5, 11],
  });
  const afterDouble = applyMove(winState, { type: 'move', from: 7, to: 0 });
  assert.equal(afterDouble.pendingCaptures, 2);

  const afterCap1 = applyMove(afterDouble, { type: 'capture', target: 4 });
  assert.equal(afterCap1.status, 'won');
  assert.equal(afterCap1.winner, 'light');
  assert.equal(afterCap1.endReason, 'insufficient-cows');
  assert.equal(afterCap1.pendingCaptures, 0);
  assert.equal(isGameOver(afterCap1), true);
  assert.deepEqual(getLegalMoves(afterCap1), []);

  // Case 2: During Placing, Dark only has 1 cow on board, Light forms double mill -> clamped to 1 capture
  const clampState = makeState({
    currentPlayer: 'light',
    inHand: { light: 6, dark: 6 },
    lightNodes: [1, 2, 6, 7],
    darkNodes: [12],
  });
  const afterClampDouble = applyMove(clampState, { type: 'place', to: 0 });
  assert.equal(afterClampDouble.formedMills.length, 2);
  assert.equal(afterClampDouble.pendingCaptures, 1);

  const afterOnlyCap = applyMove(afterClampDouble, { type: 'capture', target: 12 });
  assert.equal(afterOnlyCap.pendingCaptures, 0);
  assert.equal(afterOnlyCap.currentPlayer, 'dark');
  assert.equal(afterOnlyCap.status, 'playing');
});

test('Triple-mill corner placement caps captures at 2 (standard double-capture limit)', () => {
  // Corner 0 participates in 3 mills: [0, 1, 2], [6, 7, 0], [0, 8, 16]
  const state = makeState({
    currentPlayer: 'light',
    inHand: { light: 4, dark: 4 },
    lightNodes: [1, 2, 6, 7, 8, 16],
    darkNodes: [10, 11, 12, 13],
  });
  const next = applyMove(state, { type: 'place', to: 0 });
  assert.equal(next.formedMills.length, 3);
  assert.equal(next.pendingCaptures, 2);
});

test('Win detection: opponent boxed in with no legal moves', () => {
  // Dark has 4 cows (Moving phase, cannot fly) at 0, 1, 7, 8.
  // Neighbors of {0,1,7,8}:
  //   0 -> 1,7,8 (all dark)
  //   1 -> 0,2,9
  //   7 -> 0,6,15
  //   8 -> 0,9,15,16
  // Block 2, 9, 6, 15, 16 with Light! Leave Light sliding 17 -> 9 to seal the last exit.
  const state = makeState({
    currentPlayer: 'light',
    lightNodes: [2, 6, 15, 16, 17],
    darkNodes: [0, 1, 7, 8],
  });
  // Before sealing, Dark isn't active; Light slides 17 -> 9 (no mill formed)
  const sealed = applyMove(state, { type: 'move', from: 17, to: 9 });
  assert.equal(sealed.status, 'won');
  assert.equal(sealed.winner, 'light');
  assert.equal(sealed.endReason, 'no-legal-moves');
});

test('Draw detection: threefold repetition', () => {
  let state = makeState({
    currentPlayer: 'light',
    lightNodes: [0, 3, 5, 14],
    darkNodes: [2, 4, 6, 10],
  });
  // Initial position already has count = 1.
  // Cycle 1: Light 0->1, Dark 2->9? Wait: 2 neighbors are 1,3,10 (all occupied or 1).
  // Let's use clean non-mill back-and-forth nodes:
  // Light: 0 <-> 1, Dark: 12 <-> 13
  state = makeState({
    currentPlayer: 'light',
    lightNodes: [0, 4, 15, 18],
    darkNodes: [12, 6, 9, 20],
  });

  // Repeat 2 cycles -> returns to initial state 2 more times (total 3 occurrences)
  for (let cycle = 0; cycle < 2; cycle += 1) {
    state = applyMove(state, { type: 'move', from: 0, to: 1 });
    state = applyMove(state, { type: 'move', from: 12, to: 13 });
    state = applyMove(state, { type: 'move', from: 1, to: 0 });
    state = applyMove(state, { type: 'move', from: 13, to: 12 });
  }

  assert.equal(state.status, 'draw');
  assert.equal(state.winner, null);
  assert.equal(state.endReason, 'threefold-repetition');
});

test('Draw detection: flying-phase 10-move no-capture rule (20 plies)', () => {
  let state = makeState({
    currentPlayer: 'light',
    lightNodes: [0, 4, 15],
    darkNodes: [2, 6, 11],
  });
  // Rotate a single cow for each player across distinct non-mill nodes so repetition does not trigger first
  const lightPath = [0, 1, 9, 17, 18, 19, 20, 21, 22, 23, 16];
  const darkPath = [2, 3, 10, 12, 13, 14, 7, 5, 8, 10, 12];

  // Ensure each step avoids occupied nodes and mills
  let lPos = 0;
  let dPos = 2;
  const lightTargets = [1, 9, 17, 18, 19, 20, 21, 22, 23, 16];
  const darkTargets = [3, 10, 12, 13, 14, 7, 5, 8, 0, 1];

  for (let i = 0; i < FLYING_DRAW_PLIES / 2; i += 1) {
    const lNext = lightTargets[i];
    state = applyMove(state, { type: 'fly', from: lPos, to: lNext });
    lPos = lNext;
    assert.equal(state.status, 'playing', `Should still be playing after light ply ${i * 2 + 1}`);

    const dNext = darkTargets[i];
    state = applyMove(state, { type: 'fly', from: dPos, to: dNext });
    dPos = dNext;
  }

  assert.equal(state.status, 'draw');
  assert.equal(state.endReason, 'flying-draw');
});

test('Draw detection: stagnation no-capture limit (post-placing)', () => {
  let state = makeState({
    currentPlayer: 'light',
    lightNodes: [0, 4, 15, 18],
    darkNodes: [12, 6, 9, 20],
    movesSinceCapture: NO_CAPTURE_DRAW_PLIES - 1,
  });

  state = applyMove(state, { type: 'move', from: 0, to: 1 });
  assert.equal(state.status, 'draw');
  assert.equal(state.endReason, 'no-capture-limit');
});

test('Draw detection: board completely full at end of Placing with zero captures', () => {
  // 23 nodes filled without forming a mill on the 24th placement; Dark places last cow at node 23
  // Construct a board with 12 light, 11 dark, node 23 empty, and placing dark at 23 forms no mill
  const board = [
    'light', 'dark', 'light', 'light', 'dark', 'light', 'dark', 'dark', // 0..7
    'dark', 'light', 'dark', 'dark', 'light', 'dark', 'light', 'light', // 8..15
    'light', 'dark', 'light', 'dark', 'light', 'dark', 'light', null,   // 16..23
  ];
  assert.equal(countBoardCows(board, 'light'), 12);
  assert.equal(countBoardCows(board, 'dark'), 11);

  const state = makeState({
    board,
    currentPlayer: 'dark',
    inHand: { light: 0, dark: 1 },
  });

  // Verify placing dark at 23 forms no mill ([22,23,16] has lights, [7,15,23] has light at 15)
  assert.deepEqual(getFormedMills(board, 'dark', 23), []);

  const afterLastPlace = applyMove(state, { type: 'place', to: 23 });
  assert.equal(afterLastPlace.status, 'draw');
  assert.equal(afterLastPlace.endReason, 'board-full');
});

test('Illegal moves throw and finished games reject further moves', () => {
  const s0 = createInitialState();
  assert.throws(() => applyMove(s0, { type: 'move', from: 0, to: 1 }));
  assert.throws(() => applyMove(s0, { type: 'capture', target: 0 }));
  assert.throws(() => applyMove(s0, { type: 'place', to: 99 }));

  const wonState = makeState({
    status: 'won',
    winner: 'light',
    endReason: 'insufficient-cows',
    lightNodes: [0, 1, 2],
    darkNodes: [4, 5],
  });
  assert.throws(() => applyMove(wonState, { type: 'fly', from: 0, to: 3 }));
});
