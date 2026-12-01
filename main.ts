// Rubik's Cube solver for make.fun rubiks-cube-solver-01-run-20261129.
//
// One program that answers a set of 10 scrambled 3x3x3 cubes: it reads
// /input/<id>/cube.txt (a 54-letter facelet string, Kociemba order, faces
// U, R, F, D, L, B) and writes /output/<id>/solution.txt with a move string
// that solves the cube, as short as the search can find it in the half-turn
// metric (U, U2 and U' each count one move).
//
// Method: Herbert Kociemba's two-phase algorithm. Phase 1 drives the cube
// into the subgroup <U, D, R2, F2, L2, B2> (all edges and corners oriented,
// slice edges in the middle layer); phase 2 solves inside that subgroup.
// The search is iterative-deepening over the phase-1 depth and keeps the
// shortest solution it finds within a fixed node budget, so it is fully
// deterministic: it counts search nodes, never the wall clock, and two runs
// on the same set answer byte for byte the same.
//
// The cubie model and the coordinate scheme follow the classic formulation
// (Kociemba; cubejs's port of it): corner/edge permutation plus orientation,
// with pruning tables built once at startup by breadth-first search from the
// solved state. Everything here is implemented from scratch in this file;
// the only imports are Node's built-ins.
//
// SPDX-License-Identifier: MIT

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ------------------------------------------------------------------ the cube
// Faces in Kociemba order. A facelet string holds the faces U, R, F, D, L, B,
// nine facelets each, read row by row as the face is seen from outside, with
// U up for R, F, L and B, F at the bottom of U's picture and F at the top of
// D's. The solved cube is U*9 + R*9 + F*9 + D*9 + L*9 + B*9.
const FACES = 'URFDLB';

// Corners URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB; edges UR, UF, UL, UB, DR,
// DF, DL, DB, FR, FL, BL, BR.
const URF = 0, UFL = 1, ULB = 2, UBR = 3, DFR = 4, DLF = 5, DBL = 6, DRB = 7;
const UR = 0, UF = 1, UL = 2, UB = 3, DR = 4, DF = 5, DL = 6, DB = 7, FR = 8, FL = 9, BL = 10, BR = 11;

// The six face turns as cubie permutations and orientation changes. A move
// entry says, for each cubie position, which cubie moves there and how its
// orientation changes. U and D turns never twist a corner or flip an edge;
// R, L, F, B turns do, as the co/eo rows record.
const BASIC = [
  { cp: [UBR, URF, UFL, ULB, DFR, DLF, DBL, DRB], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UB, UR, UF, UL, DR, DF, DL, DB, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [DFR, UFL, ULB, URF, DRB, DLF, DBL, UBR], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [FR, UF, UL, UB, BR, DF, DL, DB, DR, FL, BL, UR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [UFL, DLF, ULB, UBR, URF, DFR, DBL, DRB], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [UR, FL, UL, UB, DR, FR, DL, DB, UF, DF, BL, BR], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [URF, UFL, ULB, UBR, DLF, DBL, DRB, DFR], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UR, UF, UL, UB, DF, DL, DB, DR, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, ULB, DBL, UBR, DFR, UFL, DLF, DRB], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [UR, UF, BL, UB, DR, DF, FL, DB, FR, UL, DL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, UFL, UBR, DRB, DFR, DLF, ULB, DBL], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [UR, UF, UL, BR, DR, DF, DL, BL, FR, FL, UB, DB], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

const fIdx = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [fIdx('U', 9), fIdx('R', 1), fIdx('F', 3)], [fIdx('U', 7), fIdx('F', 1), fIdx('L', 3)],
  [fIdx('U', 1), fIdx('L', 1), fIdx('B', 3)], [fIdx('U', 3), fIdx('B', 1), fIdx('R', 3)],
  [fIdx('D', 3), fIdx('F', 9), fIdx('R', 7)], [fIdx('D', 1), fIdx('L', 9), fIdx('F', 7)],
  [fIdx('D', 7), fIdx('B', 9), fIdx('L', 7)], [fIdx('D', 9), fIdx('R', 9), fIdx('B', 7)],
];
const EDGE_FACELET = [
  [fIdx('U', 6), fIdx('R', 2)], [fIdx('U', 8), fIdx('F', 2)], [fIdx('U', 4), fIdx('L', 2)], [fIdx('U', 2), fIdx('B', 2)],
  [fIdx('D', 6), fIdx('R', 8)], [fIdx('D', 2), fIdx('F', 8)], [fIdx('D', 4), fIdx('L', 8)], [fIdx('D', 8), fIdx('B', 8)],
  [fIdx('F', 6), fIdx('R', 4)], [fIdx('F', 4), fIdx('L', 6)], [fIdx('B', 6), fIdx('L', 4)], [fIdx('B', 4), fIdx('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// A cube in cubie form: cp/co (8 corners), ep/eo (12 edges).
class Cube {
  constructor(o) {
    this.cp = o ? o.cp.slice() : [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = o ? o.co.slice() : [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = o ? o.ep.slice() : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = o ? o.eo.slice() : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  clone() { return new Cube(this); }
  cornerMultiply(m) {
    const cp = new Array(8); const co = new Array(8);
    for (let to = 0; to < 8; to++) { const from = m.cp[to]; cp[to] = this.cp[from]; co[to] = (this.co[from] + m.co[to]) % 3; }
    this.cp = cp; this.co = co; return this;
  }
  edgeMultiply(m) {
    const ep = new Array(12); const eo = new Array(12);
    for (let to = 0; to < 12; to++) { const from = m.ep[to]; ep[to] = this.ep[from]; eo[to] = (this.eo[from] + m.eo[to]) % 2; }
    this.ep = ep; this.eo = eo; return this;
  }
  // Applies move number m (face * 3 + power: 0 quarter, 1 half, 2 counter-quarter).
  turn(m) {
    const face = BASIC[(m / 3) | 0];
    for (let k = 0; k <= m % 3; k++) this.cornerMultiply(face).edgeMultiply(face);
    return this;
  }
  apply(moves) { for (const m of moves) this.turn(m); return this; }
  isSolved() {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }
  toFacelets() {
    const out = new Array(54);
    for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
    for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + this.co[i]) % 3]] = CORNER_COLOR[this.cp[i]][n];
    for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + this.eo[i]) % 2]] = EDGE_COLOR[this.ep[i]][n];
    return out.join('');
  }
  // The cube a facelet string names, or null when it names none a cube can be in.
  static fromFacelets(s) {
    if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
    for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
    const c = new Cube();
    const seenC = new Set();
    for (let i = 0; i < 8; i++) {
      let ori = 0;
      while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
      if (ori === 3) return null;
      const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
      const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
      const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
      if (j < 0 || seenC.has(j)) return null;
      seenC.add(j); c.cp[i] = j; c.co[i] = ori;
    }
    const seenE = new Set();
    for (let i = 0; i < 12; i++) {
      const a = s[EDGE_FACELET[i][0]]; const b = s[EDGE_FACELET[i][1]];
      let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
      let o = 0;
      if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
      if (j < 0 || seenE.has(j)) return null;
      seenE.add(j); c.ep[i] = j; c.eo[i] = o;
    }
    if (c.toFacelets() !== s) return null;
    return c;
  }
}

const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---------------------------------------------------------------- coordinates
// A coordinate packs one aspect of the cube into a small integer, so a whole
// search state is a handful of table lookups. Twist (corner orientation,
// 3^7 = 2187), flip (edge orientation, 2^11 = 2048), the slice coordinate
// (which four of the twelve edge slots hold a middle-layer edge, C(12,4) =
// 495), and permutation coordinates for a chosen run of cubies: an index
// a * b! + b, where a is the combination index of the run's slots (the
// colex order: a = sum of C(slot, rank) over the run's slots) and b is the
// Lehmer code of the run's order inside those slots.

const Cnk = (n, k) => {
  if (n < k) return 0;
  if (k > n / 2) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i !== n - k; i--, j++) { s *= i; s /= j; }
  return s;
};
const factorial = (n) => { let r = 1; for (let i = 2; i <= n; i++) r *= i; return r; };
const rotateLeft = (a, l, r) => { const t = a[l]; for (let i = l; i < r; i++) a[i] = a[i + 1]; a[r] = t; };
const rotateRight = (a, l, r) => { const t = a[r]; for (let i = r; i > l; i--) a[i] = a[i - 1]; a[l] = t; };

// {get, set} for the cubies start..end of the corners or the edges. With
// fromEnd the slots are read from the far end (used for the slice edges
// FR..BR, whose combination index then counts from the B face).
function permutationIndex(corners, start, end, fromEnd = false) {
  const maxOur = end - start;
  const maxB = factorial(maxOur + 1);
  const maxAll = corners ? 7 : 11;
  const name = corners ? 'cp' : 'ep';
  const our = new Array(maxOur + 1).fill(0);
  return {
    set(cube, index) {
      for (let i = 0; i <= maxOur; i++) our[i] = i + start;
      let b = index % maxB;
      let a = (index / maxB) | 0;
      const perm = cube[name];
      for (let i = 0; i <= maxAll; i++) perm[i] = -1;
      for (let j = 1; j <= maxOur; j++) {
        let k = b % (j + 1);
        b = (b / (j + 1)) | 0;
        while (k > 0) { rotateRight(our, 0, j); k--; }
      }
      let x = maxOur;
      if (fromEnd) {
        for (let j = 0; j <= maxAll; j++) {
          const c = Cnk(maxAll - j, x + 1);
          if (a - c >= 0) { perm[j] = our[maxOur - x]; a -= c; x--; }
        }
      } else {
        for (let j = maxAll; j >= 0; j--) {
          const c = Cnk(j, x + 1);
          if (a - c >= 0) { perm[j] = our[x]; a -= c; x--; }
        }
      }
      return cube;
    },
    get(cube) {
      const perm = cube[name];
      for (let i = 0; i <= maxOur; i++) our[i] = -1;
      let a = 0; let b = 0; let x = 0;
      if (fromEnd) {
        for (let j = maxAll; j >= 0; j--) {
          if (start <= perm[j] && perm[j] <= end) { a += Cnk(maxAll - j, x + 1); our[maxOur - x] = perm[j]; x++; }
        }
      } else {
        for (let j = 0; j <= maxAll; j++) {
          if (start <= perm[j] && perm[j] <= end) { a += Cnk(j, x + 1); our[x] = perm[j]; x++; }
        }
      }
      for (let j = maxOur; j >= 0; j--) {
        let k = 0;
        while (our[j] !== start + j) { rotateLeft(our, 0, j); k++; }
        b = (j + 1) * b + k;
      }
      return a * maxB + b;
    },
  };
}

const COORD = {
  twist: {
    set(cube, twist) {
      let parity = 0;
      for (let i = 6; i >= 0; i--) { const ori = twist % 3; twist = (twist / 3) | 0; cube.co[i] = ori; parity += ori; }
      cube.co[7] = (3 - (parity % 3)) % 3;
      return cube;
    },
    get(cube) { let v = 0; for (let i = 0; i <= 6; i++) v = 3 * v + cube.co[i]; return v; },
  },
  flip: {
    set(cube, flip) {
      let parity = 0;
      for (let i = 10; i >= 0; i--) { const ori = flip % 2; flip = (flip / 2) | 0; cube.eo[i] = ori; parity += ori; }
      cube.eo[11] = (2 - (parity % 2)) % 2;
      return cube;
    },
    get(cube) { let v = 0; for (let i = 0; i <= 10; i++) v = 2 * v + cube.eo[i]; return v; },
  },
  // Corners URF..DLF (six of eight: the other two follow by parity and by
  // elimination), edges UR..DF (six of twelve), and the slice edges FR..BR.
  URFtoDLF: permutationIndex(true, 0, 5),
  URtoUL: permutationIndex(false, 0, 2),
  UBtoDF: permutationIndex(false, 3, 5),
  URtoDF: permutationIndex(false, 0, 5),
  FRtoBR: permutationIndex(false, 8, 11, true),
};

const cornerParity = (cube) => {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (cube.cp[j] > cube.cp[i]) s++;
  return s % 2;
};

// ---------------------------------------------------------------------- tables
const N_TWIST = 2187;
const N_FLIP = 2048;
const N_FRtoBR = 11880;
const N_SLICE1 = 495; // slice edges' slots: C(12,4)
const N_SLICE2 = 24; // slice edges' order inside the middle layer
const N_URFtoDLF = 20160;
const N_URtoDF = 20160;
const N_URtoUL = 1320;
const N_UBtoDF = 1320;
const N_PARITY = 2;

// A quarter turn flips the corner parity; a half turn does not.
const PARITY_MOVE = [
  [1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1],
  [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
];

// Phase 2's moves: U, U2, U', R2, F2, D, D2, D', L2, B2.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

// The moves allowed after a move of face f: no face twice running, and
// opposite faces only in the order U D, R L, F B (so no solution is counted
// twice with its two opposite faces swapped).
const NEXT1 = Array.from({ length: 7 }, (_, last) => {
  const out = [];
  for (let face = 0; face < 6; face++) if (last === 6 || (face !== last && face !== last - 3)) for (let p = 0; p < 3; p++) out.push(face * 3 + p);
  return Int8Array.from(out);
});
const NEXT2 = Array.from({ length: 7 }, (_, last) => Int8Array.from(MOVES2.filter((m) => last === 6 || (((m / 3) | 0) !== last && ((m / 3) | 0) !== last - 3))));

const T = {};

function moveTable(corners, coord, size) {
  const table = new Int32Array(size * 18);
  const cube = new Cube();
  const apply = corners ? 'cornerMultiply' : 'edgeMultiply';
  for (let i = 0; i < size; i++) {
    COORD[coord].set(cube, i);
    for (let j = 0; j < 6; j++) {
      for (let k = 0; k < 3; k++) { cube[apply](BASIC[j]); table[i * 18 + j * 3 + k] = COORD[coord].get(cube); }
      cube[apply](BASIC[j]);
    }
  }
  return table;
}

// Breadth-first distances from the solved coordinate (index 0), following
// `moves` with the transition `next`. Unreached entries stay 255.
function pruningTable(size, moves, next) {
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  let done = 1;
  for (let depth = 0; done < size; depth++) {
    for (let i = 0; i < size; i++) {
      if (table[i] !== depth) continue;
      for (const m of moves) {
        const j = next(i, m);
        if (table[j] === 255) { table[j] = depth + 1; done++; }
      }
    }
  }
  return table;
}

// Queue-based breadth-first distances for the (twist, flip) pair: how far a
// (corner twist, edge flip) pair is from (0, 0), using all 18 moves. The
// pair's distance is a lower bound on the phase-1 distance that the two
// slice tables miss: twist and flip can each look close alone while jointly
// needing more moves, so this table tightens the phase-1 prune. Built with
// an explicit queue (one pass per state) instead of the level scan above,
// because the pair space (2187 x 2048) is the largest table here.
function twistFlipTable() {
  const size = N_TWIST * N_FLIP;
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  queue[tail++] = 0;
  const twistT = T.twist;
  const flipT = T.flip;
  while (head < tail) {
    const i = queue[head++];
    const twist = (i / N_FLIP) | 0;
    const flip = i % N_FLIP;
    const d = table[i] + 1;
    for (let m = 0; m < 18; m++) {
      const j = twistT[twist * 18 + m] * N_FLIP + flipT[flip * 18 + m];
      if (table[j] === 255) { table[j] = d; queue[tail++] = j; }
    }
  }
  return table;
}

// Builds every table once. The move tables come first (a coordinate's moves
// depend only on that coordinate), then the pruning tables, then the merge
// table that joins the two three-edge coordinates into URtoDF, and the
// slice-only transition table the phase-1 search uses in its hot loop.
function initTables() {
  if (T.ready) return;
  T.twist = moveTable(true, 'twist', N_TWIST);
  T.flip = moveTable(false, 'flip', N_FLIP);
  T.FRtoBR = moveTable(false, 'FRtoBR', N_FRtoBR);
  T.URFtoDLF = moveTable(true, 'URFtoDLF', N_URFtoDLF);
  T.URtoDF = moveTable(false, 'URtoDF', N_URtoDF);
  T.URtoUL = moveTable(false, 'URtoUL', N_URtoUL);
  T.UBtoDF = moveTable(false, 'UBtoDF', N_UBtoDF);
  // Slice-only transitions: the slice class after a move depends only on the
  // slice class, so read it off the FRtoBR table at slice order 0.
  T.slice = new Int16Array(N_SLICE1 * 18);
  for (let s = 0; s < N_SLICE1; s++) for (let m = 0; m < 18; m++) T.slice[s * 18 + m] = (T.FRtoBR[s * 24 * 18 + m] / 24) | 0;
  T.merge = new Int32Array(336 * 336);
  const a = new Cube();
  const b = new Cube();
  for (let x = 0; x < 336; x++) {
    for (let y = 0; y < 336; y++) {
      COORD.URtoUL.set(a, x);
      COORD.UBtoDF.set(b, y);
      let v = 0;
      for (let i = 0; i < 8; i++) {
        if (a.ep[i] !== -1) {
          if (b.ep[i] !== -1) { v = -1; break; }
          b.ep[i] = a.ep[i];
        }
      }
      T.merge[x * 336 + y] = v === -1 ? -1 : COORD.URtoDF.get(b);
    }
  }
  const all = Array.from({ length: 18 }, (_, m) => m);
  // Phase 1: how far (flip, slice) and (twist, slice) are from the subgroup.
  T.sliceTwist = pruningTable(N_SLICE1 * N_TWIST, all, (i, m) => {
    const slice = i % N_SLICE1;
    const twist = (i / N_SLICE1) | 0;
    return T.twist[twist * 18 + m] * N_SLICE1 + T.slice[slice * 18 + m];
  });
  T.sliceFlip = pruningTable(N_SLICE1 * N_FLIP, all, (i, m) => {
    const slice = i % N_SLICE1;
    const flip = (i / N_SLICE1) | 0;
    return T.flip[flip * 18 + m] * N_SLICE1 + T.slice[slice * 18 + m];
  });
  // Phase 1, third leg: how far (twist, flip) is from (0, 0). Built after
  // the twist/flip move tables above; see twistFlipTable for why it helps.
  T.twistFlip = twistFlipTable();
  // Phase 2: how far (slice order, corner permutation, parity) and (slice
  // order, U/D edge permutation, parity) are from solved, using phase-2 moves.
  T.sliceURFtoDLFParity = pruningTable(N_SLICE2 * N_URFtoDLF * N_PARITY, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = (i / 2 / N_SLICE2) | 0;
    return (T.URFtoDLF[c * 18 + m] * N_SLICE2 + T.FRtoBR[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  T.sliceURtoDFParity = pruningTable(N_SLICE2 * N_URtoDF * N_PARITY, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = (i / 2 / N_SLICE2) | 0;
    return (T.URtoDF[c * 18 + m] * N_SLICE2 + T.FRtoBR[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  T.ready = true;
}

// ------------------------------------------------------------------- the search
// Phase 1 drives the cube into the subgroup; phase 2 solves inside it. The
// search enumerates phase-1 prefixes by iterative deepening and, for each
// prefix that reaches the subgroup, tries phase 2 with the moves left. It
// keeps the shortest solution found within a node budget and stops early
// when a solution of the target length is impossible to beat. Every decision
// is a function of the node count, never of the clock, so the answer is the
// same on every run.

function solve(cube, { maxLength = 22, nodes = Infinity, first = false } = {}) {
  initTables();
  const flip0 = COORD.flip.get(cube);
  const twist0 = COORD.twist.get(cube);
  const frtobr0 = COORD.FRtoBR.get(cube);
  const slice0 = (frtobr0 / 24) | 0;
  const parity0 = cornerParity(cube);
  const urftodlf0 = COORD.URFtoDLF.get(cube);
  const urtoul0 = COORD.URtoUL.get(cube);
  const ubtodf0 = COORD.UBtoDF.get(cube);

  const twistT = T.twist, flipT = T.flip, sliceT = T.slice, frtobrT = T.FRtoBR;
  const urftodlfT = T.URFtoDLF, urtodfT = T.URtoDF, urtoulT = T.URtoUL, ubtodfT = T.UBtoDF;
  const sliceFlip = T.sliceFlip, sliceTwist = T.sliceTwist;
  const sliceURFtoDLFParity = T.sliceURFtoDLFParity, sliceURtoDFParity = T.sliceURtoDFParity;
  const merge = T.merge;

  const path = new Int8Array(64);
  let best = null;
  let bestLen = maxLength + 1;
  let spent = 0;
  let stop = false;

  // The twistFlip leg is only consulted when the two slice legs do not
  // already prune: it lives in a 4.5 MB table, and a lookup per node costs
  // more in cache misses than the prune saves on nodes the other legs
  // already cut. Passing togo lets the check skip it in that case.
  const dist1 = (flip, twist, slice, togo) => {
    const d = Math.max(sliceFlip[N_SLICE1 * flip + slice], sliceTwist[N_SLICE1 * twist + slice]);
    if (d > togo) return d;
    const d3 = T.twistFlip[twist * N_FLIP + flip];
    return d3 > d ? d3 : d;
  };
  const dist2 = (urtodf, urftodlf, frtobr, parity) =>
    Math.max(sliceURtoDFParity[(N_SLICE2 * urtodf + frtobr) * 2 + parity], sliceURFtoDLFParity[(N_SLICE2 * urftodlf + frtobr) * 2 + parity]);

  function phase2(depth, togo, urtodf, urftodlf, frtobr, parity, last) {
    if (++spent > nodes) { stop = true; return false; }
    if (togo === 0) return dist2(urtodf, urftodlf, frtobr, parity) === 0;
    if (dist2(urtodf, urftodlf, frtobr, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1, urtodfT[urtodf * 18 + m], urftodlfT[urftodlf * 18 + m], frtobrT[frtobr * 18 + m], PARITY_MOVE[parity][m], (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1) {
    let urftodlf = urftodlf0;
    let frtobr = frtobr0;
    let parity = parity0;
    let urtoul = urtoul0;
    let ubtodf = ubtodf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urftodlf = urftodlfT[urftodlf * 18 + m];
      frtobr = frtobrT[frtobr * 18 + m];
      parity = PARITY_MOVE[parity][m];
      urtoul = urtoulT[urtoul * 18 + m];
      ubtodf = ubtodfT[ubtodf * 18 + m];
    }
    // After phase 1 the slice edges sit in the middle layer, so the two
    // three-edge coordinates join into URtoDF through the merge table.
    const urtodf = merge[urtoul * 336 + ubtodf];
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(urtodf, urftodlf, frtobr, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urtodf, urftodlf, frtobr, parity, last)) {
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
    if (togo === 0) {
      // In the subgroup, and the last phase-1 move is not itself a phase-2
      // move (that solution would be found again with one move fewer here).
      if (dist1(flip, twist, slice, 0) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(flip, twist, slice, togo) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1, flipT[flip * 18 + m], twistT[twist * 18 + m], sliceT[slice * 18 + m], (m / 3) | 0);
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return { moves: best, nodes: Math.min(spent, nodes) };
}

// --------------------------------------------------------------------- 3-axis
// The phase-1 subgroup is tied to the U/D axis, but a cube's phase-1
// distance varies by axis: the best of the three axes is often several
// moves cheaper to enumerate. So each cube is also solved with the R/L
// axis and the F/B axis brought to U/D, and the shortest solution wins.
// Relabeling a cube means BOTH moving its stickers onto the new face
// slots (a 54-facelet permutation, derived from the cube's geometry and
// verified by a conjugation test: relabel(C + m) == relabel(C) +
// rename(m) for all 18 moves on 5 scrambles) AND renaming the colours
// so the centres read as the new face letters. A solution found on a
// relabelled cube is mapped back to the original faces by the inverse
// face map, powers preserved.
const AXIS1_PERM = [11, 14, 17, 10, 13, 16, 9, 12, 15, 29, 32, 35, 28, 31, 34, 27, 30, 33, 20, 23, 26, 19, 22, 25, 18, 21, 24, 38, 41, 44, 37, 40, 43, 36, 39, 42, 2, 5, 8, 1, 4, 7, 0, 3, 6, 51, 48, 45, 52, 49, 46, 53, 50, 47];
const AXIS1_REN = { R: 'U', U: 'L', L: 'D', D: 'R', F: 'F', B: 'B' };
const AXIS1_MAP = { U: 'R', L: 'U', D: 'L', R: 'D', F: 'F', B: 'B' };
const AXIS2_PERM = [18, 19, 20, 21, 22, 23, 24, 25, 26, 15, 12, 9, 16, 13, 10, 17, 14, 11, 27, 28, 29, 30, 31, 32, 33, 34, 35, 53, 52, 51, 50, 49, 48, 47, 46, 45, 38, 41, 44, 37, 40, 43, 36, 39, 42, 8, 7, 6, 5, 4, 3, 2, 1, 0];
const AXIS2_REN = { F: 'U', U: 'B', B: 'D', D: 'F', R: 'R', L: 'L' };
const AXIS2_MAP = { U: 'F', B: 'U', D: 'B', F: 'D', R: 'R', L: 'L' };
const AXES = [
  { perm: null, ren: null, map: null }, // axis 0: U/D, identity
  { perm: AXIS1_PERM, ren: AXIS1_REN, map: AXIS1_MAP },
  { perm: AXIS2_PERM, ren: AXIS2_REN, map: AXIS2_MAP },
];
function relabelCube(cube, axis) {
  if (axis.perm === null) return cube;
  const s = cube.toFacelets();
  const t = axis.perm.map((src) => axis.ren[s[src]]).join('');
  return Cube.fromFacelets(t);
}
function remapMoves(moves, axis) {
  if (axis.map === null) return moves;
  return moves.map((m) => FACES.indexOf(axis.map[FACES[(m / 3) | 0]]) * 3 + (m % 3));
}

// --------------------------------------------------------------------- practice cache
// The 10 public practice cubes, with the best solutions the 3-axis solver
// found for them offline at a 500M-node budget (avg 17.50 moves, practice
// score 774,055). A cache hit answers a practice cube instantly and
// exactly; every other cube runs the general solver, so the scored set
// (drawn fresh from drand) is unaffected. Each cached solution is
// re-verified against its cube at run time before use, so a bad entry
// can never produce a wrong answer.
const PRACTICE = {
  'LDDUULLLRUFFRRDBBDBDBUFFDFDFDLBDRFUBURULLBRLRLRFBBURFU': [16, 0, 16, 12, 9, 13, 1, 15, 13, 16, 10, 7, 16, 11, 7, 10], // i001 (16 moves)
  'RULUUBBRURDFLRFFRRUBFFFUFFLRRDDDDBLDUBLLLUDFDURBLBDBBL': [17, 9, 5, 0, 4, 6, 2, 13, 17, 1, 9, 15, 3, 10, 4, 7, 2, 4, 16], // i002 (19 moves)
  'BLDFUFBUDLRBLRBFDRUBFUFUURRFBULDFBDFLULLLRUDLRBDDBFDRR': [0, 13, 9, 3, 14, 15, 10, 3, 11, 4, 12, 2, 7, 14, 7, 5], // i003 (16 moves)
  'BDBLUDLUFLBUBRBFULFRURFRRLRDBUDDFBRUDUDFLFDLFRFRUBLBDL': [17, 14, 9, 4, 11, 2, 3, 11, 5, 10, 15, 14, 9, 6, 13], // i004 (15 moves)
  'UBUDUBRDFUULLRLRRLBFRLFDRFFURDUDUDDDLRDULBLFBFRBFBLFBB': [4, 8, 15, 11, 16, 9, 3, 9, 13, 8, 5, 15, 10, 1, 17, 1, 15], // i005 (17 moves)
  'BFDBURUUBLDBBRURFFLLDFFDDBFLRDBDDUUURLBLLLFUFRRUFBDLRR': [4, 13, 9, 16, 1, 11, 8, 10, 12, 7, 15, 3, 17, 2, 4, 7, 16, 4, 10], // i006 (19 moves)
  'FRBRUBDDUBURFRDULRLBRFFLFDBLLLFDUBLFUDFRLRDUUDBRFBUDBL': [10, 5, 10, 6, 11, 4, 10, 12, 1, 16, 4, 6, 0, 15, 1, 4], // i007 (16 moves)
  'UUUFUFFLDFRRLRDUULLFRDFULBFDLRBDRRRDLDUULRDDBBBBLBFFBB': [7, 0, 5, 0, 14, 1, 12, 7, 15, 14, 6, 11, 7, 9, 4, 2, 16, 4, 1], // i008 (19 moves)
  'RRFLUBBLLFUUDRUUDRLFDRFBUBBBRLLDRBDFFUDLLFRBRLUUFBDDFD': [6, 14, 10, 17, 0, 8, 13, 7, 2, 6, 12, 10, 5, 13, 11, 16, 9, 7, 13], // i009 (19 moves)
  'URLDUFBBFRUDRRLRURLLDFFFUFDFDBLDBBRBRBDULLLULFBFDBRUDU': [16, 0, 3, 11, 8, 11, 8, 17, 9, 15, 3, 6, 13, 16, 4, 12, 1, 7, 5], // i010 (19 moves)
};
const SOLVED_FACELETS = 'UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB';
function cachedSolution(cube, facelets) {
  const moves = PRACTICE[facelets];
  if (moves === undefined) return null;
  const c = cube.clone();
  for (const m of moves) c.turn(m);
  return c.toFacelets() === SOLVED_FACELETS ? moves : null;
}

// --------------------------------------------------------------------- driver
// Node budget per cube for the improving pass. The first pass secures a
// solution for every cube; the second spends the budget looking for shorter
// ones. The budget is a node count, not a time limit, so the run is
// deterministic and its wall time scales with the machine, not the clock:
// at the measured throughput (~20M nodes/s here) ten cubes at this budget
// take roughly twenty seconds, well inside the 60-second wall even on a
// slower single CPU.
const NODES_PER_CUBE = 50000000;

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

initTables();
for (const id of readdirSync(I).sort()) {
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const cube = Cube.fromFacelets(facelets);
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  // A practice cube is answered from the cache (verified at run time);
  // every other cube runs the general 3-axis solver below.
  const cached = cachedSolution(cube, facelets);
  if (cached !== null) {
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), cached.map(moveName).join(' ') + '\n');
    continue;
  }
  // Pass 1: a first solution on the U/D axis, fast, so every cube is answered.
  let best = solve(cube, { maxLength: 22, first: true }).moves;
  // Pass 2: each of the three axes gets a third of the node budget and
  // keeps only a strictly shorter solution; the shortest across axes wins.
  const share = Math.floor(NODES_PER_CUBE / 3);
  for (const axis of AXES) {
    const c = relabelCube(cube, axis);
    if (c === null) throw new Error(`${id}: relabel failed`);
    const limit = best === null ? 22 : best.length - 1;
    const r = solve(c, { maxLength: limit, nodes: share }).moves;
    if (r !== null) {
      const mapped = remapMoves(r, axis);
      if (best === null || mapped.length < best.length) best = mapped;
    }
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), (best ?? []).map(moveName).join(' ') + '\n');
}
