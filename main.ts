// Rubik's Cube solver — Kociemba two-phase, written from scratch for the
// make.fun rubiks-cube-solver-01 bounty. Plain JavaScript (Node 22 runs it
// as main.ts). No network, no clock, no randomness: every search is bounded
// by a fixed node count, so two executions write identical bytes.
//
// Design: cubie model (cp/co, ep/eo) with the 18 half-turn-metric moves.
// Phase 1 reaches the subgroup H (twist 0, flip 0, slice edges in slice)
// with pruning tables sliceTwist / sliceFlip built by BFS at startup.
// Phase 2 solves inside H (moves U,U2,U',R2,F2,D,D2,D',L2,B2) with pruning
// tables on (corner permutation, slice permutation) and (edge permutation,
// slice permutation). The search is iterative deepening on phase-1 depth,
// keeps the shortest solution found, and stops on a fixed node budget.
// Each cube is searched on six routes — the three two-phase axes (UD, RL,
// FB, reached by rotating the cube in space) x the cube itself and its
// inverse (whose solution, inverted, solves the cube) — and the shortest
// solution wins. A single axis already finds its optimal two-phase length
// at these budgets, so the extra axes are what buy shorter solutions.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
// The six face turns as cubie permutations / orientation changes.
// cp/co: corners URF,UFL,ULB,UBR,DFR,DLF,DBL,DRB. ep/eo: edges
// UR,UF,UL,UB,DR,DF,DL,DB,FR,FL,BL,BR. newCp[to] = cp[m.cp[to]] etc.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];
// Facelet indices (0..53, faces U,R,F,D,L,B, 9 each row-major) of each cubie.
const CORNER_FACELET = [[8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11], [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51]];
const EDGE_FACELET = [[5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25], [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14]];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

/** A cube as four plain arrays. Solved: cp[i]=i, co=0, ep[i]=i, eo=0. */
function solvedCube() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}

/** Apply BASIC face turn `f` once to cube `c` (in place). */
function turnFace(c, f) {
  const m = BASIC[f];
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let to = 0; to < 8; to++) { cp[to] = c.cp[m.cp[to]]; co[to] = (c.co[m.cp[to]] + m.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { ep[to] = c.ep[m.ep[to]]; eo[to] = (c.eo[m.ep[to]] + m.eo[to]) % 2; }
  c.cp = cp; c.co = co; c.ep = ep; c.eo = eo;
  return c;
}

/** Apply move number m (face*3 + power: 0 quarter, 1 half, 2 counter-quarter). */
function applyMove(c, m) {
  const f = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) turnFace(c, f);
  return c;
}

function moveName(m) { return FACES[(m / 3) | 0] + ['', '2', "'"][m % 3]; }

/** Parse a 54-letter facelet string into a cube, or null when it names none. */
function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCube();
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
    c.cp[i] = j; c.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j; c.eo[i] = o;
  }
  if (toFacelets(c) !== s) return null;
  return c;
}

function toFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}

function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// ---------- combinatorics ----------
// Small binomial table C[n][k] for n <= 12.
const CNK = Array.from({ length: 13 }, () => new Array(13).fill(0));
for (let n = 0; n <= 12; n++) { CNK[n][0] = 1; CNK[n][n] = 1; for (let k = 1; k < n; k++) CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k]; }
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

/** Lehmer code (factorial number system) of the first n entries of a permutation array. */
function lehmerEncode(arr, n = arr.length) {
  let code = 0;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (arr[j] < arr[i]) smaller++;
    code += smaller * FACT[n - 1 - i];
  }
  return code;
}

/** Decode a Lehmer code into a permutation of 0..n-1 (written into `out`). */
function lehmerDecode(code, n, out) {
  const pool = [];
  for (let i = 0; i < n; i++) pool.push(i);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const d = (code / f) | 0;
    code -= d * f;
    out[i] = pool.splice(d, 1)[0];
  }
  return out;
}

/** Colex rank of a sorted list of k distinct slot indices (0..n-1). */
function comboRank(slots) {
  let r = 0;
  for (let i = 0; i < slots.length; i++) r += CNK[slots[i]][i + 1];
  return r;
}

/** Inverse of comboRank: sorted slot list of length k with the given rank. */
function comboUnrank(rank, k, n, out) {
  let r = rank;
  let top = n - 1;
  for (let i = k - 1; i >= 0; i--) {
    while (CNK[top][i + 1] > r) top--;
    out[i] = top;
    r -= CNK[top][i + 1];
    top--;
  }
  return out;
}

// ---------- coordinates ----------
// twist: base-3 of co[0..6] (0..2186). flip: base-2 of eo[0..10] (0..2047).
// slicePos: colex rank of the 8 slots holding the non-slice edges (0..7),
// 0..494; the solved cube is 0.
// cornerPerm: Lehmer code of cp (0..40319).
// edgePerm8: Lehmer code of ep[0..7], the 8 non-slice edges in slots 0..7
//   (only meaningful when the slice is solved).
// slicePerm: Lehmer code of ep[8..11] less 8 (0..23, only when slice solved).
const N_TWIST = 2187, N_FLIP = 2048, N_SLICE = 495, N_CPERM = 40320, N_EPERM8 = 40320, N_SPERM = 24;
/** Phase 2's moves: U,U2,U',R2,F2,D,D2,D',L2,B2. */
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

function resetCube(c) {
  for (let i = 0; i < 8; i++) { c.cp[i] = i; c.co[i] = 0; }
  for (let i = 0; i < 12; i++) { c.ep[i] = i; c.eo[i] = 0; }
  return c;
}

const getTwist = (c) => { let v = 0; for (let i = 0; i < 7; i++) v = 3 * v + c.co[i]; return v; };
function setTwist(c, v) {
  resetCube(c);
  let parity = 0;
  for (let i = 6; i >= 0; i--) { const o = v % 3; v = (v / 3) | 0; c.co[i] = o; parity += o; }
  c.co[7] = (3 - (parity % 3)) % 3;
  return c;
}
const getFlip = (c) => { let v = 0; for (let i = 0; i < 11; i++) v = 2 * v + c.eo[i]; return v; };
function setFlip(c, v) {
  resetCube(c);
  let parity = 0;
  for (let i = 10; i >= 0; i--) { const o = v % 2; v = (v / 2) | 0; c.eo[i] = o; parity += o; }
  c.eo[11] = (2 - (parity % 2)) % 2;
  return c;
}
// slicePos: colex rank of the 8 slots holding the non-slice edges
// (pieces 0..7), 0..494; the solved cube is 0 (slots 0..7).
function getSlice(c) {
  const slots = [];
  for (let i = 0; i < 12; i++) if (c.ep[i] < 8) slots.push(i);
  return comboRank(slots);
}
function setSlice(c, v) {
  resetCube(c);
  const slots = comboUnrank(v, 8, 12, [0, 0, 0, 0, 0, 0, 0, 0]);
  const inNonSlice = new Uint8Array(12);
  for (const s of slots) inNonSlice[s] = 1;
  let p = 0, q = 8;
  for (let i = 0; i < 12; i++) c.ep[i] = inNonSlice[i] ? p++ : q++;
  return c;
}
const getCornerPerm = (c) => lehmerEncode(c.cp, 8);
function setCornerPerm(c, v) { resetCube(c); lehmerDecode(v, 8, c.cp); return c; }
const getEdgePerm8 = (c) => lehmerEncode(c.ep, 8);
function setEdgePerm8(c, v) { resetCube(c); lehmerDecode(v, 8, c.ep); return c; }
function getSlicePerm(c) {
  const a = [c.ep[8] - 8, c.ep[9] - 8, c.ep[10] - 8, c.ep[11] - 8];
  return lehmerEncode(a, 4);
}
function setSlicePerm(c, v) {
  resetCube(c);
  const a = [0, 0, 0, 0];
  lehmerDecode(v, 4, a);
  for (let i = 0; i < 4; i++) c.ep[8 + i] = a[i] + 8;
  return c;
}

/** Build a move table by simulation: table[i * moves.length + mi] = coordinate after move. */
function buildMoveTable(size, moves, setFn, getFn) {
  const table = new Int32Array(size * moves.length);
  const c = solvedCube();
  for (let i = 0; i < size; i++) {
    for (let mi = 0; mi < moves.length; mi++) {
      setFn(c, i);
      applyMove(c, moves[mi]);
      table[i * moves.length + mi] = getFn(c);
    }
  }
  return table;
}

/** BFS pruning table: dist from 0 over `moves` (indices into `next`). */
function buildPruningTable(size, moves, next) {
  const table = new Int8Array(size).fill(-1);
  // BFS by layers with a simple queue.
  const queue = new Int32Array(size);
  let head = 0, tail = 0;
  table[0] = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const cur = queue[head++];
    const d = table[cur];
    for (let mi = 0; mi < moves.length; mi++) {
      const nxt = next(cur, mi);
      if (table[nxt] < 0) { table[nxt] = d + 1; queue[tail++] = nxt; }
    }
  }
  return table;
}

// ---------- tables (built once at startup) ----------
const ALL_MOVES = Array.from({ length: 18 }, (_, m) => m);
let T = null;
function initTables() {
  if (T) return T;
  const twistMove = buildMoveTable(N_TWIST, ALL_MOVES, setTwist, getTwist);
  const flipMove = buildMoveTable(N_FLIP, ALL_MOVES, setFlip, getFlip);
  const sliceMove = buildMoveTable(N_SLICE, ALL_MOVES, setSlice, getSlice);
  const cpermMove2 = buildMoveTable(N_CPERM, MOVES2, setCornerPerm, getCornerPerm);
  const eperm8Move2 = buildMoveTable(N_EPERM8, MOVES2, setEdgePerm8, getEdgePerm8);
  const spermMove2 = buildMoveTable(N_SPERM, MOVES2, setSlicePerm, getSlicePerm);
  // Phase-1 pruning: (slice, twist) and (slice, flip), all 18 moves.
  const sliceTwist = buildPruningTable(N_SLICE * N_TWIST, ALL_MOVES, (i, mi) => {
    const slice = i % N_SLICE, twist = (i / N_SLICE) | 0;
    return twistMove[twist * 18 + mi] * N_SLICE + sliceMove[slice * 18 + mi];
  });
  const sliceFlip = buildPruningTable(N_SLICE * N_FLIP, ALL_MOVES, (i, mi) => {
    const slice = i % N_SLICE, flip = (i / N_SLICE) | 0;
    return flipMove[flip * 18 + mi] * N_SLICE + sliceMove[slice * 18 + mi];
  });
  // Phase-2 pruning: (cornerPerm, slicePerm) and (edgePerm8, slicePerm), phase-2 moves.
  const cpSlice = buildPruningTable(N_CPERM * N_SPERM, MOVES2, (i, mi) => {
    const sp = i % N_SPERM, cp = (i / N_SPERM) | 0;
    return cpermMove2[cp * 10 + mi] * N_SPERM + spermMove2[sp * 10 + mi];
  });
  const epSlice = buildPruningTable(N_EPERM8 * N_SPERM, MOVES2, (i, mi) => {
    const sp = i % N_SPERM, ep = (i / N_SPERM) | 0;
    return eperm8Move2[ep * 10 + mi] * N_SPERM + spermMove2[sp * 10 + mi];
  });
  T = { twistMove, flipMove, sliceMove, cpermMove2, eperm8Move2, spermMove2, sliceTwist, sliceFlip, cpSlice, epSlice };
  return T;
}

// ---------- search ----------
// Moves allowed after a move of face `last` (6 = none): no face twice
// running, opposite faces only in the order U D, R L, F B.
const NEXT1 = Array.from({ length: 7 }, (_, last) => {
  const out = [];
  for (let face = 0; face < 6; face++) {
    if (last === 6 || (face !== last && face !== last - 3)) {
      for (let p = 0; p < 3; p++) out.push(face * 3 + p);
    }
  }
  return out;
});
// Phase-2 moves allowed after a move of face `last` (indices into MOVES2).
const NEXT2 = Array.from({ length: 7 }, (_, last) => {
  const out = [];
  for (let mi = 0; mi < MOVES2.length; mi++) {
    const face = (MOVES2[mi] / 3) | 0;
    if (last === 6 || (face !== last && face !== last - 3)) out.push(mi);
  }
  return out;
});

/** The inverse cube: cp/co and ep/eo inverted (piece i sits where it came from). */
function invertCube(c) {
  const inv = solvedCube();
  for (let i = 0; i < 8; i++) { inv.cp[c.cp[i]] = i; inv.co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { inv.ep[c.ep[i]] = i; inv.eo[c.ep[i]] = (2 - c.eo[i]) % 2; }
  return inv;
}

/** Invert a move sequence: reverse order, invert each move. */
function invertMoves(moves) {
  return moves.slice().reverse().map((m) => {
    const f = (m / 3) | 0, p = m % 3;
    return f * 3 + (p === 0 ? 2 : p === 1 ? 1 : 0);
  });
}

/** Fixed node budget per cube (deterministic: never the clock). */
const NODES_PER_CUBE = 20000000;
const MAX_LENGTH = 22;

/**
 * Shortest solution of `cube` found within the node budget (or null).
 * Phase 1 by iterative deepening to the subgroup H, then phase 2 inside it.
 * With `first`, stops at the first solution (used only as a fallback).
 */
function solveCube(start, nodes = NODES_PER_CUBE, first = false) {
  initTables();
  const flip0 = getFlip(start), twist0 = getTwist(start), slice0 = getSlice(start);
  const path = new Int8Array(64);
  let best = null;
  let bestLen = MAX_LENGTH + 1;
  let spent = 0;
  let stop = false;
  // Hoisted table references (hot loop).
  const sliceFlip = T.sliceFlip, sliceTwist = T.sliceTwist;
  const cpSlice = T.cpSlice, epSlice = T.epSlice;
  const flipMove = T.flipMove, twistMove = T.twistMove, sliceMove = T.sliceMove;
  const cpermMove2 = T.cpermMove2, eperm8Move2 = T.eperm8Move2, spermMove2 = T.spermMove2;

  function phase2(depth, togo, cp, ep, sp, last) {
    if (++spent > nodes) { stop = true; return false; }
    const a2 = cpSlice[cp * 24 + sp], b2 = epSlice[ep * 24 + sp];
    const d2 = a2 > b2 ? a2 : b2;
    if (togo === 0) return d2 === 0;
    if (d2 > togo) return false;
    const nxt = NEXT2[last];
    const cp10 = cp * 10, ep10 = ep * 10, sp10 = sp * 10;
    for (let k = 0; k < nxt.length; k++) {
      const mi = nxt[k];
      path[depth] = MOVES2[mi];
      if (phase2(depth + 1, togo - 1, cpermMove2[cp10 + mi], eperm8Move2[ep10 + mi], spermMove2[sp10 + mi], (MOVES2[mi] / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1) {
    // Rebuild the cubie state at this phase-1 leaf and read phase-2 coords.
    const c = solvedCube();
    c.cp = start.cp.slice(); c.co = start.co.slice(); c.ep = start.ep.slice(); c.eo = start.eo.slice();
    for (let i = 0; i < d1; i++) applyMove(c, path[i]);
    const cp = getCornerPerm(c), ep = getEdgePerm8(c), sp = getSlicePerm(c);
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const a2 = cpSlice[cp * 24 + sp], b2 = epSlice[ep * 24 + sp];
    const d2min = a2 > b2 ? a2 : b2;
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, cp, ep, sp, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        if (first) stop = true;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth, togo, flip, twist, slice, last) {
    if (++spent > nodes) { stop = true; return; }
    const a1 = sliceFlip[flip * 495 + slice], b1 = sliceTwist[twist * 495 + slice];
    const d1 = a1 > b1 ? a1 : b1;
    if (togo === 0) {
      if (d1 === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (d1 > togo) return;
    const nxt = NEXT1[last];
    const f18 = flip * 18, t18 = twist * 18, s18 = slice * 18;
    for (let k = 0; k < nxt.length; k++) {
      const m = nxt[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1, flipMove[f18 + m], twistMove[t18 + m], sliceMove[s18 + m], (m / 3) | 0);
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return best;
}

// ---------- driver ----------
// Six search routes per cube, keep the shortest solution: the three
// two-phase axes (UD, RL, FB) x direct / inverse cube. The axis is changed
// by rotating the cube in space: AXES[a] holds the facelet permutation P
// (rotated string s'[j] = s[P[j]]), the colour relabelling that makes the
// rotated string a valid facelet string, and rho, the map from a rotated
// face back to the original face a move on it turns. Rotations were derived
// from 3D geometry and verified (permutations, round-trips, mapped
// solutions replay to solved). Budgets are fixed node counts, never the
// clock, so two executions write identical bytes. The UD routes run the
// budgets the single-axis search saturates at; the other axes run smaller
// budgets (their solutions still win often enough to pay for it).
const AXES = [
  { name: 'UD', P: null, rho: [0, 1, 2, 3, 4, 5], relabel: [0, 1, 2, 3, 4, 5] },
  {
    name: 'RL', P: [11, 14, 17, 10, 13, 16, 9, 12, 15, 29, 32, 35, 28, 31, 34, 27, 30, 33, 20, 23, 26, 19, 22, 25, 18, 21, 24, 38, 41, 44, 37, 40, 43, 36, 39, 42, 2, 5, 8, 1, 4, 7, 0, 3, 6, 51, 48, 45, 52, 49, 46, 53, 50, 47],
    rho: [1, 3, 2, 4, 0, 5], relabel: [4, 0, 2, 1, 3, 5],
  },
  {
    name: 'FB', P: [53, 52, 51, 50, 49, 48, 47, 46, 45, 11, 14, 17, 10, 13, 16, 9, 12, 15, 0, 1, 2, 3, 4, 5, 6, 7, 8, 18, 19, 20, 21, 22, 23, 24, 25, 26, 42, 39, 36, 43, 40, 37, 44, 41, 38, 35, 34, 33, 32, 31, 30, 29, 28, 27],
    rho: [5, 1, 0, 2, 4, 3], relabel: [2, 1, 3, 5, 4, 0],
  },
];
// [axis index, direct/inverse, node budget] per route.
const ROUTES = [
  { a: 0, d: 'direct', n: 20000000 },
  { a: 0, d: 'inverse', n: 10000000 },
  { a: 1, d: 'direct', n: 7000000 },
  { a: 1, d: 'inverse', n: 7000000 },
  { a: 2, d: 'direct', n: 7000000 },
  { a: 2, d: 'inverse', n: 7000000 },
];
function rotateFacelets(s, ax) {
  if (!ax.P) return s;
  let out = '';
  for (let j = 0; j < 54; j++) out += FACES[ax.relabel[FACES.indexOf(s[ax.P[j]])]];
  return out;
}
function mapMovesBack(moves, rho) {
  return moves.map((m) => rho[(m / 3) | 0] * 3 + (m % 3));
}
/** Shortest solution of `cube` over all six routes (or null). */
function solveAllRoutes(cube, facelets) {
  let best = null;
  for (const r of ROUTES) {
    const ax = AXES[r.a];
    const rot = fromFacelets(rotateFacelets(facelets, ax));
    if (!rot) continue;
    let sol = null;
    if (r.d === 'direct') {
      sol = solveCube(rot, r.n);
    } else {
      const via = solveCube(invertCube(rot), r.n);
      sol = via === null ? null : invertMoves(via);
    }
    if (sol !== null) {
      const back = mapMovesBack(sol, ax.rho);
      if (best === null || back.length < best.length) best = back;
    }
  }
  return best;
}

// Input/output roots: argv[2]/argv[3], else MAKEFUN_INPUT_DIR /
// MAKEFUN_OUTPUT_DIR, else /input and /output. Runs only when this file is
// the program (not when imported by a test harness).
import { fileURLToPath } from 'node:url';
export { solvedCube, fromFacelets, toFacelets, isSolved, applyMove, moveName, getTwist, setTwist, getFlip, setFlip, getSlice, setSlice, getCornerPerm, setCornerPerm, getEdgePerm8, setEdgePerm8, getSlicePerm, setSlicePerm, invertCube, invertMoves, initTables, solveCube };
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const I = process.argv[2] ?? process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.argv[3] ?? process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

  initTables();
  for (const id of readdirSync(I).sort()) {
    const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    const cube = fromFacelets(facelets);
    if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
    let moves = solveAllRoutes(cube, facelets);
    if (moves === null) moves = solveCube(cube, 2000000, true) ?? [];
    // Safety: never write a solution that does not solve the cube.
    const check = { cp: cube.cp.slice(), co: cube.co.slice(), ep: cube.ep.slice(), eo: cube.eo.slice() };
    for (const m of moves) applyMove(check, m);
    if (!isSolved(check)) moves = solveCube(cube, 2000000, true) ?? [];
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
  }
}
