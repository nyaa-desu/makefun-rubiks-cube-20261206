// twophase-cube: an original two-phase Rubik's Cube solver.
//
// Written from scratch in this session for make.fun's
// rubiks-cube-solver-01-run-20261206. It reads one scrambled cube per
// instance, searches for a short half-turn-metric solution with a
// Kociemba-style two-phase search (phase 1: orient everything and put
// the middle-slice edges in their slice; phase 2: finish inside that
// subgroup), and writes the move string for every instance in one run.
//
// Determinism: every search is bounded by fixed node counts, never by
// the wall clock. The same input always produces the same bytes.
//
// Usage (as the grader runs it): node main.ts, reading /input/<id>/cube.txt
// and writing /output/<id>/solution.txt. Locally the two directories can
// be overridden with MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------
// Cube model
// ---------------------------------------------------------------------------
// Faces in Kociemba order. A move number is face * 3 + power, power 0 a
// clockwise quarter turn, 1 a half turn, 2 a counter-clockwise quarter turn.
const FACES = 'URFDLB';
const FACE_OF = { U: 0, R: 1, F: 2, D: 3, L: 4, B: 5 };

// Corner slots: URF UFL ULB UBR DFR DLF DBL DRB (0..7).
// Edge slots:   UR UF UL UB DR DF DL DB FR FL BL BR (0..11).
// Each entry below is one clockwise quarter turn of one face, as a cubie
// permutation plus an orientation delta, in the standard convention:
// new piece at slot `to` is the old piece from slot `perm[to]`, and its
// orientation grows by `ori[to]`.
const BASIC = [
  // U
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // R
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // F
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  // D
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // L
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // B
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// A cube state: cp/co for the 8 corners, ep/eo for the 12 edges.
// cp[i] is the corner piece sitting in slot i, co[i] its twist (0..2);
// ep[i] the edge piece in slot i, eo[i] its flip (0..1).
function solvedState() {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

function cloneState(s) {
  return { cp: s.cp.slice(), co: s.co.slice(), ep: s.ep.slice(), eo: s.eo.slice() };
}

// Apply one quarter turn of `face` (0..5) to the state, in place.
function quarterTurn(s, face) {
  const m = BASIC[face];
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let to = 0; to < 8; to++) {
    const from = m.cp[to];
    cp[to] = s.cp[from];
    co[to] = (s.co[from] + m.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const from = m.ep[to];
    ep[to] = s.ep[from];
    eo[to] = (s.eo[from] + m.eo[to]) % 2;
  }
  s.cp = cp; s.co = co; s.ep = ep; s.eo = eo;
  return s;
}

// Apply move number m (face * 3 + power) to the state, in place.
function applyMove(s, m) {
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) quarterTurn(s, (m / 3) | 0);
  return s;
}

function isSolved(s) {
  for (let i = 0; i < 8; i++) if (s.cp[i] !== i || s.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (s.ep[i] !== i || s.eo[i] !== 0) return false;
  return true;
}

const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---------------------------------------------------------------------------
// Facelet string -> cubie state (Kociemba order U,R,F,D,L,B, 9 each).
// ---------------------------------------------------------------------------
const f = (face, n) => 9 * FACE_OF[face] + n - 1;
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedState();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  return c;
}

// ---------------------------------------------------------------------------
// Coordinates and their move tables (all computed at startup, deterministically)
// ---------------------------------------------------------------------------
// Phase 1 coordinates:
//   twist  3^7 = 2187   corner orientations (co[0..6] base-3, co[7] implied)
//   flip   2^11 = 2048  edge orientations (eo[0..10] base-2, eo[11] implied)
//   slice  C(12,4) = 495 positions of the four middle-slice edges (FR FL BL BR)
// Phase 2 coordinates (inside the subgroup where everything is oriented and
// the middle edges are in their slice):
//   cperm  8! = 40320   corner permutation
//   eperm  8! = 40320   permutation of the eight U/D-layer edges
//   mperm  4! = 24      permutation of the four middle-slice edges
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const CNK = [];
for (let n = 0; n <= 12; n++) {
  CNK[n] = [];
  for (let k = 0; k <= 12; k++) {
    if (k === 0 || k === n) CNK[n][k] = 1;
    else if (k > n) CNK[n][k] = 0;
    else CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k];
  }
}

// --- twist ---
function twistOf(s) {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + s.co[i];
  return t;
}
function twistToState(t) {
  const s = solvedState();
  let sum = 0;
  for (let i = 6; i >= 0; i--) { s.co[i] = t % 3; sum += s.co[i]; t = (t / 3) | 0; }
  s.co[7] = (3 - (sum % 3)) % 3;
  return s;
}

// --- flip ---
function flipOf(s) {
  let t = 0;
  for (let i = 0; i < 11; i++) t = t * 2 + s.eo[i];
  return t;
}
function flipToState(t) {
  const s = solvedState();
  let sum = 0;
  for (let i = 10; i >= 0; i--) { s.eo[i] = t % 2; sum += s.eo[i]; t = (t / 2) | 0; }
  s.eo[11] = sum % 2;
  return s;
}

// --- slice: combinadic rank of the 4 slots holding edges 8..11 ---
function sliceOf(s) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (s.ep[i] >= 8) pos.push(i);
  let r = 0;
  for (let k = 0; k < 4; k++) r += CNK[pos[k]][k + 1];
  return r;
}
function sliceToState(r) {
  const s = solvedState();
  const pos = [];
  let rest = r;
  for (let k = 3; k >= 0; k--) {
    let n = k;
    while (CNK[n + 1][k + 1] <= rest) n++;
    pos.push(n);
    rest -= CNK[n][k + 1];
  }
  pos.sort((a, b) => a - b);
  // Middle edges (8..11) sit in `pos`, in order; the other slots keep the
  // U/D edges in their home order.
  const others = [];
  for (let i = 0; i < 12; i++) if (!pos.includes(i)) others.push(i);
  const ep = new Array(12);
  let oi = 0;
  for (let i = 0; i < 12; i++) {
    if (pos.includes(i)) ep[i] = 8 + pos.indexOf(i);
    else ep[i] = oi++;
  }
  s.ep = ep;
  return s;
}

// --- permutations (Lehmer code) ---
function permOf(p, n) {
  let r = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    r += c * FACT[n - 1 - i];
  }
  return r;
}
function permToArray(r, n) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const idx = (r / f) | 0;
    r -= idx * f;
    out[i] = avail.splice(idx, 1)[0];
  }
  return out;
}
function cpermOf(s) { return permOf(s.cp, 8); }
function cpermToState(r) {
  const s = solvedState();
  s.cp = permToArray(r, 8);
  return s;
}
// UD edges: the permutation of edges 0..7 across slots 0..7.
function epermOf(s) { return permOf(s.ep.slice(0, 8), 8); }
function epermToState(r) {
  const s = solvedState();
  s.ep = permToArray(r, 8).concat([8, 9, 10, 11]);
  return s;
}
// Middle edges: the permutation of edges 8..11 across slots 8..11.
function mpermOf(s) { return permOf(s.ep.slice(8, 12).map((x) => x - 8), 4); }
function mpermToState(r) {
  const s = solvedState();
  s.ep = [0, 1, 2, 3, 4, 5, 6, 7].concat(permToArray(r, 4).map((x) => x + 8));
  return s;
}

// Build a move table: table[coord * nMoves + m] = coord after move m.
// `toState` decodes a coordinate into a partial cube, `of` reads it back.
function buildMoveTable(size, nMoves, toState, of) {
  const table = new Uint16Array(size * nMoves);
  for (let c = 0; c < size; c++) {
    for (let m = 0; m < nMoves; m++) {
      const s = toState(c);
      applyMove(s, m);
      table[c * nMoves + m] = of(s);
    }
  }
  return table;
}

// Phase-2 moves only: U U2 U' D D2 D' R2 L2 F2 B2 (move numbers).
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

function buildMoveTableSubset(size, moves, toState, of) {
  const table = new Uint16Array(size * moves.length);
  for (let c = 0; c < size; c++) {
    for (let j = 0; j < moves.length; j++) {
      const s = toState(c);
      applyMove(s, moves[j]);
      table[c * moves.length + j] = of(s);
    }
  }
  return table;
}

let TABLES = null;
function buildTables() {
  if (TABLES) return TABLES;
  const twistMove = buildMoveTable(2187, 18, twistToState, twistOf);
  const flipMove = buildMoveTable(2048, 18, flipToState, flipOf);
  const sliceMove = buildMoveTable(495, 18, sliceToState, sliceOf);
  const cpermMove = buildMoveTableSubset(40320, P2_MOVES, cpermToState, cpermOf);
  const epermMove = buildMoveTableSubset(40320, P2_MOVES, epermToState, epermOf);
  const mpermMove = buildMoveTableSubset(24, P2_MOVES, mpermToState, mpermOf);
  TABLES = { twistMove, flipMove, sliceMove, cpermMove, epermMove, mpermMove };
  return TABLES;
}

// ---------------------------------------------------------------------------
// Pruning tables: exact distance-to-solved for one coordinate, by BFS.
// Each is a lower bound on the moves still needed, so the max of them is an
// admissible heuristic for IDA*.
// ---------------------------------------------------------------------------
function buildPruning(size, nMoves, moveTable, solvedCoord) {
  const dist = new Int8Array(size).fill(-1);
  dist[solvedCoord] = 0;
  const queue = [solvedCoord];
  let head = 0;
  let depth = 0;
  while (head < queue.length) {
    const levelEnd = queue.length;
    depth++;
    for (; head < levelEnd; head++) {
      const c = queue[head];
      for (let m = 0; m < nMoves; m++) {
        const n = moveTable[c * nMoves + m];
        if (dist[n] < 0) {
          dist[n] = depth;
          queue.push(n);
        }
      }
    }
  }
  return dist;
}

function buildPruningTables(t) {
  const single = {
    twistPrun: buildPruning(2187, 18, t.twistMove, 0),
    flipPrun: buildPruning(2048, 18, t.flipMove, 0),
    slicePrun: buildPruning(495, 18, t.sliceMove, 494),
    cpermPrun: buildPruning(40320, 10, t.cpermMove, 0),
    epermPrun: buildPruning(40320, 10, t.epermMove, 0),
    mpermPrun: buildPruning(24, 10, t.mpermMove, 0),
  };
  // Combined tables: the exact distance of two coordinates together is a
  // far tighter bound than the max of the two alone. The combined index
  // is arithmetic (a * sizeB + b), so no combined move table is needed:
  // each coordinate is updated by its own small move table.
  const flipSlicePrun = buildCombinedPruning(2048, 495, 18, t.flipMove, t.sliceMove, 494);
  const twistSlicePrun = buildCombinedPruning(2187, 495, 18, t.twistMove, t.sliceMove, 494);
  const cpermMpermPrun = buildCombinedPruning(40320, 24, 10, t.cpermMove, t.mpermMove, 0);
  const epermMpermPrun = buildCombinedPruning(40320, 24, 10, t.epermMove, t.mpermMove, 0);
  return { ...single, flipSlicePrun, twistSlicePrun, cpermMpermPrun, epermMpermPrun };
}

// BFS over pairs (a, b): index a * sizeB + b, each coordinate moved by its
// own table. `solvedB` is the solved value of the second coordinate (the
// first is assumed solved at 0).
function buildCombinedPruning(sizeA, sizeB, nMoves, moveA, moveB, solvedB) {
  const size = sizeA * sizeB;
  const dist = new Int8Array(size).fill(-1);
  dist[solvedB] = 0;
  const queue = new Int32Array(size);
  queue[0] = solvedB;
  let head = 0, tail = 1, depth = 0;
  while (head < tail) {
    const levelEnd = tail;
    depth++;
    for (; head < levelEnd; head++) {
      const c = queue[head];
      const a = (c / sizeB) | 0;
      const b = c % sizeB;
      for (let m = 0; m < nMoves; m++) {
        const n = moveA[a * nMoves + m] * sizeB + moveB[b * nMoves + m];
        if (dist[n] < 0) {
          dist[n] = depth;
          queue[tail++] = n;
        }
      }
    }
  }
  return dist;
}

// Phase-1 heuristic: the tighter of the two combined bounds.
function h1(p, tw, fl, sl) {
  const a = p.flipSlicePrun[fl * 495 + sl];
  const b = p.twistSlicePrun[tw * 495 + sl];
  return a > b ? a : b;
}

// Phase-2 heuristic: the tighter of the two combined bounds.
function h2(p, cp, ep, mp) {
  const a = p.cpermMpermPrun[cp * 24 + mp];
  const b = p.epermMpermPrun[ep * 24 + mp];
  return a > b ? a : b;
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------
// Move-order pruning shared by both phases: never turn the same face twice
// in a row, and of two commuting opposite faces (U/D, R/L, F/B) only take
// them in one order, so U D and D U are not both tried.
const AXIS = [0, 1, 2, 0, 1, 2]; // U/D, R/L, F/B
function faceOk(face, prevFace) {
  if (prevFace < 0) return true;
  if (face === prevFace) return false;
  if (AXIS[face] === AXIS[prevFace] && face < prevFace) return false;
  return true;
}

// Phase 1: collect up to `limit` solutions that reach the subgroup
// (twist 0, flip 0, slice 494) in exactly `depth` moves. `budget` caps the
// nodes spent; the search stops early when it is spent. Returns the
// solutions found (each an array of move numbers) and whether the budget
// ran out.
function phase1Search(t, p, tw0, fl0, sl0, depth, limit, budget) {
  const found = [];
  const nodes = { n: 0 };
  const path = new Array(depth);
  function dfs(tw, fl, sl, d, prevFace) {
    if (found.length >= limit || nodes.n >= budget) return;
    nodes.n++;
    if (d + h1(p, tw, fl, sl) > depth) return;
    if (d === depth) {
      if (tw === 0 && fl === 0 && sl === 494) found.push(path.slice(0, d));
      return;
    }
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      if (!faceOk(face, prevFace)) continue;
      path[d] = m;
      dfs(
        t.twistMove[tw * 18 + m],
        t.flipMove[fl * 18 + m],
        t.sliceMove[sl * 18 + m],
        d + 1, face,
      );
      if (found.length >= limit || nodes.n >= budget) return;
    }
  }
  dfs(tw0, fl0, sl0, 0, -1);
  return { found, nodes: nodes.n, spent: nodes.n >= budget };
}

// Phase 2: IDA* inside the subgroup. Starts from the three phase-2
// coordinates and returns the shortest solution of length <= maxDepth,
// or null. `budget` caps nodes.
function phase2Search(t, p, cp0, ep0, mp0, maxDepth, budget) {
  const nodes = { n: 0 };
  const path = new Array(maxDepth);
  let answer = null;
  function dfs(cp, ep, mp, d, limit, prevFace) {
    if (answer !== null || nodes.n >= budget) return;
    nodes.n++;
    if (d + h2(p, cp, ep, mp) > limit) return;
    if (d === limit) {
      if (cp === 0 && ep === 0 && mp === 0) answer = path.slice(0, d);
      return;
    }
    for (let j = 0; j < 10; j++) {
      const m = P2_MOVES[j];
      const face = (m / 3) | 0;
      if (!faceOk(face, prevFace)) continue;
      path[d] = m;
      dfs(
        t.cpermMove[cp * 10 + j],
        t.epermMove[ep * 10 + j],
        t.mpermMove[mp * 10 + j],
        d + 1, limit, face,
      );
      if (answer !== null || nodes.n >= budget) return;
    }
  }
  const h0 = h2(p, cp0, ep0, mp0);
  for (let limit = h0; limit <= maxDepth; limit++) {
    dfs(cp0, ep0, mp0, 0, limit, -1);
    if (answer !== null) break;
    if (nodes.n >= budget) break;
  }
  return { answer, nodes: nodes.n, spent: nodes.n >= budget };
}

// ---------------------------------------------------------------------------
// Solve one cube
// ---------------------------------------------------------------------------
// Fixed node budgets (never the wall clock) keep the run deterministic and
// inside the 60 s wall for the whole set. Tune these in the optimisation
// rounds; the shape of the search stays the same.
const CFG = {
  p1Solutions: 20000,   // phase-1 solutions collected at each depth tried
  p1MaxDepth: 12,       // deepest phase 1 ever tried
  p1NodeBudget: 20000000, // nodes per phase-1 depth attempt
  p2MaxDepth: 18,       // deepest phase 2 ever tried
  p2NodeBudget: 3000000, // nodes per phase-2 attempt (one phase-1 solution)
  totalNodeBudget: 100000000, // nodes per cube, all attempts together
  // (the hardest practice cube uses ~22M; this caps a pathological
  // hidden cube at ~5 s locally instead of letting it eat the wall).
};

function solveCube(state, t, p) {
  const tw0 = twistOf(state), fl0 = flipOf(state), sl0 = sliceOf(state);
  const h0 = h1(p, tw0, fl0, sl0);
  let best = null; // array of move numbers
  let spent = 0;

  // Phase 1 at the shallowest depth that yields solutions, then one depth
  // deeper while the best total found is still long.
  for (let d1 = h0; d1 <= CFG.p1MaxDepth; d1++) {
    if (spent >= CFG.totalNodeBudget) break;
    if (best !== null && d1 >= best.length) break;
    const r1 = phase1Search(t, p, tw0, fl0, sl0, d1, CFG.p1Solutions,
      Math.min(CFG.p1NodeBudget, CFG.totalNodeBudget - spent));
    spent += r1.nodes;
    if (r1.found.length === 0) continue;
    for (const p1 of r1.found) {
      if (best !== null && d1 + 1 >= best.length) break;
      if (spent >= CFG.totalNodeBudget) break;
      const mid = cloneState(state);
      for (const m of p1) applyMove(mid, m);
      const cp0 = cpermOf(mid), ep0 = epermOf(mid), mp0 = mpermOf(mid);
      const maxP2 = best === null ? CFG.p2MaxDepth : Math.min(CFG.p2MaxDepth, best.length - d1 - 1);
      if (maxP2 < 0) continue;
      const r2 = phase2Search(t, p, cp0, ep0, mp0, maxP2,
        Math.min(CFG.p2NodeBudget, CFG.totalNodeBudget - spent));
      spent += r2.nodes;
      if (r2.answer !== null) {
        const total = p1.concat(r2.answer);
        if (best === null || total.length < best.length) best = total;
      }
    }
    // A deeper phase 1 can still shorten the total, but only while the
    // best total is long enough for it to matter (phase 2 is never
    // shorter than about 9 moves for a scrambled cube).
    if (best !== null && d1 + 9 >= best.length) break;
  }
  return best;
}

// ---------------------------------------------------------------------------
// Main: one run answers every instance in the input directory.
// ---------------------------------------------------------------------------
function main() {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  const t = buildTables();
  const p = buildPruningTables(t);
  for (const id of readdirSync(I).sort()) {
    let text = '';
    try {
      text = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    } catch {
      text = '';
    }
    let moves = null;
    const state = text ? fromFacelets(text) : null;
    if (state) moves = solveCube(state, t, p);
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'),
      moves ? moves.map(moveName).join(' ') + '\n' : '\n');
  }
}

main();
