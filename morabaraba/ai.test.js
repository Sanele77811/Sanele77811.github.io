import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createInitialState,
  getLegalMoves,
  applyMove,
  getStateKey,
  countBoardCows,
} from './rules.js';
import { DIFFICULTIES, evaluateState, chooseMove } from './ai.js';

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

function deterministicRng(seed = 42) {
  let x = seed;
  return () => {
    x = (x * 1664525 + 1013904223) >>> 0;
    return x / 0x100000000;
  };
}

test('All difficulties return legal moves across Placing, Moving, Flying, and Capture', () => {
  const states = [
    createInitialState(), // Placing
    makeState({
      currentPlayer: 'dark',
      lightNodes: [0, 2, 4, 6],
      darkNodes: [8, 10, 12, 14],
    }), // Moving
    makeState({
      currentPlayer: 'dark',
      lightNodes: [0, 2, 4, 6],
      darkNodes: [8, 10, 12],
    }), // Flying
  ];

  for (const diff of DIFFICULTIES) {
    for (const s of states) {
      const move = chooseMove(s, diff, { rng: deterministicRng(7) });
      assert.ok(move, `${diff} should return a move`);
      assert.doesNotThrow(() => applyMove(s, move), `${diff} move must be legal`);
    }
  }

  // Finished game returns null
  const wonState = makeState({
    status: 'won',
    winner: 'light',
    endReason: 'insufficient-cows',
    lightNodes: [0, 1, 2],
    darkNodes: [4, 5],
  });
  assert.equal(chooseMove(wonState, 'hard'), null);
});

test('Medium and Hard AI take an immediate winning mill-and-capture sequence', () => {
  // Dark has 4 cows and can slide 3 -> 2 to complete [0, 1, 2], then capture one of Light's 3 cows to win immediately!
  const state = makeState({
    currentPlayer: 'dark',
    darkNodes: [0, 1, 3, 12],
    lightNodes: [5, 11, 21],
  });

  for (const diff of ['medium', 'hard']) {
    const move = chooseMove(state, diff, { rng: deterministicRng(1) });
    assert.deepEqual(move, { type: 'move', from: 3, to: 2 }, `${diff} should form winning mill`);

    const afterMill = applyMove(state, move);
    assert.equal(afterMill.pendingCaptures, 1);

    const cap = chooseMove(afterMill, diff, { rng: deterministicRng(1) });
    const afterCap = applyMove(afterMill, cap);
    assert.equal(afterCap.status, 'won');
    assert.equal(afterCap.winner, 'dark');
  }
});

test('Hard AI prefers a double-mill move over a single-mill move', () => {
  // Placing phase: Dark can place at 0 to form DOUBLE MILL ([0,1,2] and [6,7,0]),
  // OR place at 12 to form only a SINGLE MILL ([12,13,14]).
  const state = makeState({
    currentPlayer: 'dark',
    inHand: { light: 4, dark: 4 },
    darkNodes: [1, 2, 6, 7, 13, 14],
    lightNodes: [3, 9, 16, 18],
  });

  const move = chooseMove(state, 'hard', { rng: deterministicRng(3) });
  assert.deepEqual(move, { type: 'place', to: 0 }, 'Hard AI should choose double mill at 0');

  const afterDouble = applyMove(state, move);
  assert.equal(afterDouble.pendingCaptures, 2);

  // Execute both sequential AI captures
  const cap1 = chooseMove(afterDouble, 'hard', { rng: deterministicRng(3) });
  const afterCap1 = applyMove(afterDouble, cap1);
  assert.equal(afterCap1.pendingCaptures, 1);
  assert.equal(afterCap1.currentPlayer, 'dark');

  const cap2 = chooseMove(afterCap1, 'hard', { rng: deterministicRng(3) });
  const afterCap2 = applyMove(afterCap1, cap2);
  assert.equal(afterCap2.pendingCaptures, 0);
  assert.equal(afterCap2.currentPlayer, 'light');
  assert.equal(countBoardCows(afterCap2.board, 'light'), 2);
});

test('Hard AI blocks an opponent immediate mill threat during Placing', () => {
  // Light has [0, 1] threatening node 2; Dark has no immediate mill of its own.
  const state = makeState({
    currentPlayer: 'dark',
    inHand: { light: 8, dark: 8 },
    lightNodes: [0, 1, 14, 19],
    darkNodes: [4, 11, 16],
  });

  const move = chooseMove(state, 'hard', { rng: deterministicRng(5) });
  assert.deepEqual(move, { type: 'place', to: 2 }, 'Hard AI should block Light mill at node 2');
});

test('AI handles double-capture mill protection re-evaluation cleanly', () => {
  // Dark just formed a double mill; Light has 1 loose cow (11) and 1 protected mill ([12, 13, 14]).
  const state = makeState({
    currentPlayer: 'dark',
    inHand: { light: 4, dark: 4 },
    darkNodes: [1, 2, 6, 7],
    lightNodes: [11, 12, 13, 14],
  });
  const afterDouble = applyMove(state, { type: 'place', to: 0 });
  assert.equal(afterDouble.pendingCaptures, 2);

  const cap1 = chooseMove(afterDouble, 'medium', { rng: deterministicRng(9) });
  assert.deepEqual(cap1, { type: 'capture', target: 11 });

  const afterCap1 = applyMove(afterDouble, cap1);
  assert.equal(afterCap1.pendingCaptures, 1);

  const cap2 = chooseMove(afterCap1, 'medium', { rng: deterministicRng(9) });
  assert.ok([12, 13, 14].includes(cap2.target));
  const afterCap2 = applyMove(afterCap1, cap2);
  assert.equal(afterCap2.pendingCaptures, 0);
  assert.equal(afterCap2.currentPlayer, 'light');
});

test('evaluateState rewards double-mill forks and penalizes blocked cows', () => {
  // State A: Light has a double-mill fork threatening node 0 ([0,1,2] and [6,7,0])
  const forkState = makeState({
    currentPlayer: 'light',
    inHand: { light: 5, dark: 5 },
    lightNodes: [1, 2, 6, 7],
    darkNodes: [10, 12, 14, 18],
  });
  // State B: Light has 4 scattered cows with no threats
  const flatState = makeState({
    currentPlayer: 'light',
    inHand: { light: 5, dark: 5 },
    lightNodes: [1, 3, 5, 7],
    darkNodes: [10, 12, 14, 18],
  });
  assert.ok(
    evaluateState(forkState, 'light') > evaluateState(flatState, 'light') + 100,
    'Double-mill fork should score significantly higher than scattered cows'
  );

  // Blocked cows check in Moving phase: Dark cow at 0 boxed in by Light at 1, 7, 8
  const boxedState = makeState({
    currentPlayer: 'light',
    lightNodes: [1, 7, 8, 12],
    darkNodes: [0, 4, 18, 20],
  });
  const freeState = makeState({
    currentPlayer: 'light',
    lightNodes: [1, 7, 8, 12],
    darkNodes: [3, 4, 18, 20],
  });
  assert.ok(
    evaluateState(boxedState, 'light') > evaluateState(freeState, 'light'),
    'Boxing in an opponent cow should improve Light evaluation'
  );
});

test('AI completes a short multi-turn simulation without illegal moves or stalls', () => {
  let state = createInitialState();
  const rng = deterministicRng(123);
  const start = Date.now();

  for (let ply = 0; ply < 16 && state.status === 'playing'; ply += 1) {
    const diff = ply % 2 === 0 ? 'medium' : 'hard';
    const move = chooseMove(state, diff, { rng, timeBudgetMs: 120 });
    assert.ok(move);
    assert.ok(getLegalMoves(state).length > 0);
    state = applyMove(state, move);
  }

  const elapsed = Date.now() - start;
  assert.ok(elapsed < 4000, `16 AI plies should complete quickly (took ${elapsed}ms)`);
});
