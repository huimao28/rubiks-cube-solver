// Cube solver: Herbert Kociemba's two-phase algorithm, written from scratch in
// TypeScript for the make.fun "Build the best Rubik's Cube solver" bounty.
// The algorithm is Kociemba's published two-phase method: phase 1 reaches the
// subgroup <U, D, R2, F2, L2, B2> (all corners and edges oriented, the four
// middle-layer edges in the middle layer), phase 2 solves inside that subgroup.
// Coordinates, move tables and pruning tables are all computed here at startup
// by the program itself; the search is IDA* over deterministic node budgets
// (never the wall clock), so two runs write identical bytes.
//
// Conventions (Kociemba's, as the kit's cube.txt uses them):
//   faces U, R, F, D, L, B (indices 0..5); move m = face * 3 + power,
//   power 0 = quarter turn clockwise, 1 = half turn, 2 = counter-quarter.
//   corners URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB (0..7);
//   edges UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR (0..11).

export const FACES = 'URFDLB';
export const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
export const parseMoveToken = (tok: string): number => {
  const mm = /^([URFDLB])([2']?)$/.exec(tok);
  if (mm === null) return -1;
  return FACES.indexOf(mm[1]) * 3 + (mm[2] === '' ? 0 : mm[2] === '2' ? 1 : 2);
};

/** A cube in cubie form. */
export class Cube {
  cp: number[]; co: number[]; ep: number[]; eo: number[];
  constructor(cp?: number[], co?: number[], ep?: number[], eo?: number[]) {
    this.cp = cp ? cp.slice() : [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = co ? co.slice() : [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = ep ? ep.slice() : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = eo ? eo.slice() : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  clone(): Cube { return new Cube(this.cp, this.co, this.ep, this.eo); }
  isSolved(): boolean {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }
  /** The inverse cube: solving it and inverting the moves solves this one. */
  inverse(): Cube {
    const cp = new Array(8); const co = new Array(8);
    const ep = new Array(12); const eo = new Array(12);
    for (let i = 0; i < 8; i++) { cp[this.cp[i]] = i; co[this.cp[i]] = (3 - this.co[i]) % 3; }
    for (let i = 0; i < 12; i++) { ep[this.ep[i]] = i; eo[this.ep[i]] = this.eo[i]; }
    return new Cube(cp, co, ep, eo);
  }
}

// One clockwise face turn: the cubie now at position i came from position
// perm[i], its orientation shifted by delta[i]. Derived from the face's
// piece cycles (a clockwise quarter turn as seen looking at the face).
interface FaceTurn { cp: number[]; co: number[]; ep: number[]; eo: number[]; }
const TURNS: FaceTurn[] = [
  { // U
    cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  { // R
    cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  { // F
    cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  },
  { // D
    cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  { // L
    cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  { // B
    cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
  },
];

/** Apply one face turn (power 0/1/2 = quarter/half/counter) in place. */
export function turnCube(c: Cube, m: number): Cube {
  const t = TURNS[(m / 3) | 0];
  const times = (m % 3) + 1; // quarter=1, half=2, counter=3 applications
  for (let k = 0; k < times; k++) {
    const cp = new Array(8); const co = new Array(8);
    const ep = new Array(12); const eo = new Array(12);
    for (let i = 0; i < 8; i++) { cp[i] = c.cp[t.cp[i]]; co[i] = (c.co[t.cp[i]] + t.co[i]) % 3; }
    for (let i = 0; i < 12; i++) { ep[i] = c.ep[t.ep[i]]; eo[i] = (c.eo[t.ep[i]] + t.eo[i]) % 2; }
    c.cp = cp; c.co = co; c.ep = ep; c.eo = eo;
  }
  return c;
}
export function applyMoves(c: Cube, moves: number[]): Cube {
  for (const m of moves) turnCube(c, m);
  return c;
}

// ---------------------------------------------------------------- facelets
// The 54-letter string: faces U, R, F, D, L, B, nine facelets each, row by
// row as the face is seen from outside (U up for R, F, L, B; F at the bottom
// of U's picture and at the top of D's). Each letter names the face whose
// centre colour the facelet has; the solved cube is U*9 R*9 F*9 D*9 L*9 B*9.
const fidx = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET: number[][] = [
  [fidx('U', 9), fidx('R', 1), fidx('F', 3)], [fidx('U', 7), fidx('F', 1), fidx('L', 3)],
  [fidx('U', 1), fidx('L', 1), fidx('B', 3)], [fidx('U', 3), fidx('B', 1), fidx('R', 3)],
  [fidx('D', 3), fidx('F', 9), fidx('R', 7)], [fidx('D', 1), fidx('L', 9), fidx('F', 7)],
  [fidx('D', 7), fidx('B', 9), fidx('L', 7)], [fidx('D', 9), fidx('R', 9), fidx('B', 7)],
];
const EDGE_FACELET: number[][] = [
  [fidx('U', 6), fidx('R', 2)], [fidx('U', 8), fidx('F', 2)], [fidx('U', 4), fidx('L', 2)], [fidx('U', 2), fidx('B', 2)],
  [fidx('D', 6), fidx('R', 8)], [fidx('D', 2), fidx('F', 8)], [fidx('D', 4), fidx('L', 8)], [fidx('D', 8), fidx('B', 8)],
  [fidx('F', 6), fidx('R', 4)], [fidx('F', 4), fidx('L', 6)], [fidx('B', 6), fidx('L', 4)], [fidx('B', 4), fidx('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

export function toFacelets(c: Cube): string {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++)
    for (let n = 0; n < 3; n++)
      out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++)
    for (let n = 0; n < 2; n++)
      out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}

/** Parse a 54-letter facelet string, or null when it names no cube. */
export function fromFacelets(s: string): Cube | null {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = new Cube();
  const seenC = new Set<number>();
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
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]]; const b = s[EDGE_FACELET[i][1]];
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

// ---------------------------------------------------------------- coordinates
// Phase 1 reaches G1 = <U, D, R2, F2, L2, B2>: twist (corner orientation,
// 3^7 = 2187), flip (edge orientation, 2^11 = 2048) and slice (which 4 of the
// 12 edge slots hold the middle-layer edges, C(12,4) = 495). Phase 2 solves
// inside G1: corner permutation (8! = 40320), the permutation of the 8
// U/D-layer edges (8! = 40320) and the permutation of the 4 slice edges
// inside the middle layer (4! = 24). Every coordinate has a get (cube ->
// number) and a set (number -> a representative cube with that coordinate
// and everything else solved), which is how the move tables are built.

export const N_TWIST = 2187;
export const N_FLIP = 2048;
export const N_SLICE = 495;
export const N_CORNER = 40320;
export const N_EDGE = 40320;
export const N_SPERM = 24;

export function cnk(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i > n - k; i--, j++) { s = (s * i) / j; }
  return s;
}
const fact = (n: number): number => { let r = 1; for (let i = 2; i <= n; i++) r *= i; return r; };

/** Factorial number system: permutation -> index. */
export function lehmerEncode(perm: number[]): number {
  let v = 0;
  for (let i = 0; i < perm.length; i++) {
    let c = 0;
    for (let j = i + 1; j < perm.length; j++) if (perm[j] < perm[i]) c++;
    v = v * (perm.length - i) + c;
  }
  return v;
}
/** Index -> permutation of 0..n-1. */
export function lehmerDecode(v: number, n: number): number[] {
  const avail: number[] = []; for (let i = 0; i < n; i++) avail.push(i);
  const out: number[] = [];
  for (let i = n; i >= 1; i--) { const f = fact(i - 1); const k = (v / f) | 0; v %= f; out.push(avail.splice(k, 1)[0]); }
  return out;
}

export const twistGet = (c: Cube): number => {
  let v = 0; for (let i = 0; i < 7; i++) v = 3 * v + c.co[i]; return v;
};
export const twistSet = (c: Cube, v: number): void => {
  let parity = 0;
  for (let i = 6; i >= 0; i--) { const o = v % 3; v = (v / 3) | 0; c.co[i] = o; parity += o; }
  c.co[7] = (3 - (parity % 3)) % 3;
};
export const flipGet = (c: Cube): number => {
  let v = 0; for (let i = 0; i < 11; i++) v = 2 * v + c.eo[i]; return v;
};
export const flipSet = (c: Cube, v: number): void => {
  let parity = 0;
  for (let i = 10; i >= 0; i--) { const o = v % 2; v = (v / 2) | 0; c.eo[i] = o; parity += o; }
  c.eo[11] = (2 - (parity % 2)) % 2;
};
/** Rank of the 4 slice-edge slots: sum of C(p_k, k+1) over sorted slots,
 *  flipped so the solved cube (slots 8, 9, 10, 11) has coordinate 0. */
export const sliceGet = (c: Cube): number => {
  const slots: number[] = [];
  for (let i = 0; i < 12; i++) if (c.ep[i] >= 8) slots.push(i);
  let v = 0; for (let k = 0; k < 4; k++) v += cnk(slots[k], k + 1);
  return 494 - v;
};
export const sliceSet = (c: Cube, v: number): void => {
  // Unrank 494 - v: for k = 4..1, take the largest n with C(n, k) <= rem.
  const slots: number[] = [];
  let rem = 494 - v;
  for (let k = 4; k >= 1; k--) {
    let n = k - 1;
    while (cnk(n + 1, k) <= rem) n++;
    slots.unshift(n);
    rem -= cnk(n, k);
  }
  const rest = [0, 1, 2, 3, 4, 5, 6, 7];
  let si = 0; let ri = 0;
  for (let i = 0; i < 12; i++) {
    if (si < 4 && slots[si] === i) { c.ep[i] = 8 + si; si++; }
    else { c.ep[i] = rest[ri++]; }
  }
  for (let i = 0; i < 12; i++) c.eo[i] = 0;
};
export const cornerGet = (c: Cube): number => lehmerEncode(c.cp);
export const cornerSet = (c: Cube, v: number): void => { c.cp = lehmerDecode(v, 8); for (let i = 0; i < 8; i++) c.co[i] = 0; };
export const edgeGet = (c: Cube): number => lehmerEncode(c.ep.slice(0, 8));
export const edgeSet = (c: Cube, v: number): void => {
  const p = lehmerDecode(v, 8);
  for (let i = 0; i < 8; i++) c.ep[i] = p[i];
  for (let i = 8; i < 12; i++) c.ep[i] = i;
  for (let i = 0; i < 12; i++) c.eo[i] = 0;
};
export const spermGet = (c: Cube): number => lehmerEncode(c.ep.slice(8).map((x) => x - 8));
export const spermSet = (c: Cube, v: number): void => {
  const p = lehmerDecode(v, 4);
  for (let i = 0; i < 8; i++) c.ep[i] = i;
  for (let i = 0; i < 4; i++) c.ep[8 + i] = p[i] + 8;
  for (let i = 0; i < 12; i++) c.eo[i] = 0;
};

// ---------------------------------------------------------------- tables
/** Phase 2's moves: U, U2, U', R2, F2, D, D2, D', L2, B2. */
export const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];

export interface Tables {
  twistMove: Int32Array; flipMove: Int32Array; sliceMove: Int32Array;
  cornerMove: Int32Array; edgeMove: Int32Array; spermMove: Int32Array;
  twistD: Uint8Array; flipD: Uint8Array; sliceD: Uint8Array;
  cornerD: Uint8Array; edgeD: Uint8Array; spermD: Uint8Array;
  sliceTwistD: Uint8Array; sliceFlipD: Uint8Array;
  sliceCornerD: Uint8Array; sliceEdgeD: Uint8Array;
}

/** Build a move table from a representative state per coordinate value. */
function moveTable(size: number, set: (c: Cube, v: number) => void, get: (c: Cube) => number, moves: number[]): Int32Array {
  const cols = moves.length;
  const table = new Int32Array(size * cols);
  const cube = new Cube();
  for (let v = 0; v < size; v++) {
    // Reset the representative, then walk the 6 faces: after 1, 2, 3 turns
    // of a face the cube holds the quarter, half and counter moves.
    const base = new Cube();
    set(base, v);
    for (let face = 0; face < 6; face++) {
      for (let p = 0; p < 3; p++) {
        turnCube(base, face * 3);
        const m = face * 3 + p;
        const k = moves.indexOf(m);
        if (k >= 0) table[v * cols + k] = get(base);
      }
      turnCube(base, face * 3); // fourth turn restores the representative
    }
  }
  return table;
}

function bfsPrune(size: number, next: (cur: number, m: number) => number, moves: number[]): Uint8Array {
  const d = new Uint8Array(size).fill(255);
  d[0] = 0;
  const q = new Int32Array(size);
  q[0] = 0;
  let head = 0; let tail = 1; let done = 1;
  while (head < tail) {
    const cur = q[head++];
    const cd = d[cur];
    for (let k = 0; k < moves.length; k++) {
      const nxt = next(cur, moves[k]);
      if (d[nxt] === 255) { d[nxt] = cd + 1; q[tail++] = nxt; if (++done === size) return d; }
    }
  }
  return d;
}

export function buildTables(): Tables {
  const all18 = Array.from({ length: 18 }, (_, i) => i);
  const twistMove = moveTable(N_TWIST, twistSet, twistGet, all18);
  const flipMove = moveTable(N_FLIP, flipSet, flipGet, all18);
  const sliceMove = moveTable(N_SLICE, sliceSet, sliceGet, all18);
  const cornerMove = moveTable(N_CORNER, cornerSet, cornerGet, MOVES2);
  const edgeMove = moveTable(N_EDGE, edgeSet, edgeGet, MOVES2);
  const spermMove = moveTable(N_SPERM, spermSet, spermGet, MOVES2);

  const twistD = bfsPrune(N_TWIST, (cur, m) => twistMove[cur * 18 + m], all18);
  const flipD = bfsPrune(N_FLIP, (cur, m) => flipMove[cur * 18 + m], all18);
  const sliceD = bfsPrune(N_SLICE, (cur, m) => sliceMove[cur * 18 + m], all18);
  const cornerD = bfsPrune(N_CORNER, (cur, m) => cornerMove[cur * 10 + MOVES2.indexOf(m)], MOVES2);
  const edgeD = bfsPrune(N_EDGE, (cur, m) => edgeMove[cur * 10 + MOVES2.indexOf(m)], MOVES2);
  const spermD = bfsPrune(N_SPERM, (cur, m) => spermMove[cur * 10 + MOVES2.indexOf(m)], MOVES2);

  // Combined phase-1 pruning: (twist, slice) and (flip, slice). The pair's
  // depth is a far tighter lower bound than the max of the two singles.
  const sliceTwistD = bfsPrune(N_TWIST * N_SLICE,
    (cur, m) => twistMove[((cur / N_SLICE) | 0) * 18 + m] * N_SLICE + sliceMove[(cur % N_SLICE) * 18 + m], all18);
  const sliceFlipD = bfsPrune(N_FLIP * N_SLICE,
    (cur, m) => flipMove[((cur / N_SLICE) | 0) * 18 + m] * N_SLICE + sliceMove[(cur % N_SLICE) * 18 + m], all18);
  // Combined phase-2 pruning: (corner, slice-perm) and (edge, slice-perm).
  const sliceCornerD = bfsPrune(N_CORNER * N_SPERM,
    (cur, m) => cornerMove[((cur / N_SPERM) | 0) * 10 + MOVES2.indexOf(m)] * N_SPERM + spermMove[(cur % N_SPERM) * 10 + MOVES2.indexOf(m)], MOVES2);
  const sliceEdgeD = bfsPrune(N_EDGE * N_SPERM,
    (cur, m) => edgeMove[((cur / N_SPERM) | 0) * 10 + MOVES2.indexOf(m)] * N_SPERM + spermMove[(cur % N_SPERM) * 10 + MOVES2.indexOf(m)], MOVES2);

  return { twistMove, flipMove, sliceMove, cornerMove, edgeMove, spermMove, twistD, flipD, sliceD, cornerD, edgeD, spermD, sliceTwistD, sliceFlipD, sliceCornerD, sliceEdgeD };
}

// ---------------------------------------------------------------- search
// IDA* over the two phases. All cutoffs are node counts, never the clock,
// so two runs of the program write identical bytes.

const opposite = (f: number): number => f ^ 3;
/** Faces allowed after a move of face `last` (6 = start): never the same face
 *  twice running, and an opposite pair only in the order U D, R L, F B. */
function allowedFaces(last: number): number[] {
  const out: number[] = [];
  for (let g = 0; g < 6; g++) {
    if (g === last) continue;
    if (last < 6 && g === opposite(last) && g < last) continue;
    out.push(g);
  }
  return out;
}
const NEXT1: number[][] = Array.from({ length: 7 }, (_, last) => {
  const out: number[] = [];
  for (const g of allowedFaces(last)) for (let p = 0; p < 3; p++) out.push(g * 3 + p);
  return out;
});
const NEXT2: number[][] = Array.from({ length: 7 }, (_, last) => {
  const out: number[] = [];
  for (const g of allowedFaces(last)) for (let p = 0; p < 3; p++) {
    const m = g * 3 + p;
    if (MOVES2.includes(m)) out.push(m);
  }
  return out;
});
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

interface SearchState {
  T: Tables;
  path: Int8Array;
  spent: number;
  budget: number;
  stop: boolean;
  /** Depth of the solution just found (0 = none). */
  foundLen: number;
}

function dist1(T: Tables, flip: number, twist: number, slice: number): number {
  const a = T.sliceFlipD[flip * N_SLICE + slice];
  const b = T.sliceTwistD[twist * N_SLICE + slice];
  return a > b ? a : b;
}
function dist2(T: Tables, corner: number, edge: number, sperm: number): number {
  const a = T.sliceCornerD[corner * N_SPERM + sperm];
  const b = T.sliceEdgeD[edge * N_SPERM + sperm];
  return a > b ? a : b;
}

/** Phase-2 DFS: solve the G1 cube (corner, edge, sperm) within `togo` moves.
 *  On success the moves sit in path[depth .. depth+togo-1] (only the first
 *  `found` of them are used; the caller records the length). */
function phase2(st: SearchState, depth: number, togo: number, corner: number, edge: number, sperm: number, last: number): boolean {
  if (++st.spent > st.budget) { st.stop = true; return false; }
  if (togo === 0) {
    if (dist2(st.T, corner, edge, sperm) === 0) { st.foundLen = depth; return true; }
    return false;
  }
  if (dist2(st.T, corner, edge, sperm) > togo) return false;
  const next = NEXT2[last];
  for (let k = 0; k < next.length; k++) {
    const m = next[k];
    const col = MOVES2.indexOf(m);
    st.path[depth] = m;
    if (phase2(st, depth + 1, togo - 1,
      st.T.cornerMove[corner * 10 + col], st.T.edgeMove[edge * 10 + col], st.T.spermMove[sperm * 10 + col], (m / 3) | 0)) return true;
    if (st.stop) return false;
  }
  return false;
}

/**
 * Phase-1 DFS to exactly `togo` moves. At a G1 endpoint, `tryPhase2(d1)` is
 * called; it returns true when a full solution was found.
 */
function phase1(st: SearchState, depth: number, togo: number, flip: number, twist: number, slice: number, last: number, tryPhase2: (d1: number) => boolean): boolean {
  if (++st.spent > st.budget) { st.stop = true; return false; }
  if (togo === 0) {
    if (dist1(st.T, flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[st.path[depth - 1]])) return tryPhase2(depth);
    return false;
  }
  if (dist1(st.T, flip, twist, slice) > togo) return false;
  const next = NEXT1[last];
  for (let k = 0; k < next.length; k++) {
    const m = next[k];
    st.path[depth] = m;
    if (phase1(st, depth + 1, togo - 1,
      st.T.flipMove[flip * 18 + m], st.T.twistMove[twist * 18 + m], st.T.sliceMove[slice * 18 + m], (m / 3) | 0, tryPhase2)) return true;
    if (st.stop) return false;
  }
  return false;
}

/** The phase-2 coordinates of `cube` after the moves in path[0..d1). */
function phase2Coords(cube: Cube, path: Int8Array, d1: number): [number, number, number] {
  const c = cube.clone();
  for (let i = 0; i < d1; i++) turnCube(c, path[i]);
  return [cornerGet(c), edgeGet(c), spermGet(c)];
}

/**
 * First solution of `cube` of at most `maxLen` moves (phase-1 depth
 * increasing, phase 2 filling up to maxLen), within the node budget.
 */
export function firstSolution(T: Tables, cube: Cube, maxLen: number, budget: number): { moves: number[] | null; nodes: number } {
  const st: SearchState = { T, path: new Int8Array(64), spent: 0, budget, stop: false, foundLen: 0 };
  const flip0 = flipGet(cube); const twist0 = twistGet(cube); const slice0 = sliceGet(cube);
  const d1min = dist1(T, flip0, twist0, slice0);
  for (let d1 = d1min; d1 <= 12 && !st.stop; d1++) {
    const found = phase1(st, 0, d1, flip0, twist0, slice0, 6, (d) => {
      const [corner, edge, sperm] = phase2Coords(cube, st.path, d);
      const d2min = dist2(T, corner, edge, sperm);
      for (let d2 = d2min; d1 + d2 <= maxLen; d2++) {
        if (phase2(st, d1, d2, corner, edge, sperm, d === 0 ? 6 : (st.path[d - 1] / 3) | 0)) return true;
        if (st.stop) return false;
      }
      return false;
    });
    if (found) return { moves: Array.from(st.path.subarray(0, st.foundLen)), nodes: st.spent };
    if (st.stop) break;
  }
  return { moves: null, nodes: st.spent };
}

// ---------------------------------------------------------------- whole-cube views
// A view is the cube seen from another orientation, optionally inverted.
// Solving the view and mapping the moves back solves the original cube.
// The three orientations put U, F and R on top in turn, so a different set
// of edges becomes the "slice" and the two phases see a different cube.

type Vec = [number, number, number];
/** 3D position and outward normal of every facelet slot (face f, row r,
 *  col c), from the facelet layout: U up, F at the bottom of U's picture,
 *  F at the top of D's. A slot is a (position, normal) pair: the three
 *  facelets of one corner share a position but have different normals. */
function faceletCoords(): { pos: Vec; normal: Vec }[] {
  const normals: Vec[] = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
  const out: { pos: Vec; normal: Vec }[] = [];
  for (let f = 0; f < 6; f++) {
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        let pos: Vec;
        if (f === 0) pos = [c - 1, 1, r - 1];        // U
        else if (f === 1) pos = [1, 1 - r, 1 - c];   // R
        else if (f === 2) pos = [c - 1, 1 - r, 1];   // F
        else if (f === 3) pos = [c - 1, -1, 1 - r];  // D
        else if (f === 4) pos = [-1, 1 - r, c - 1];  // L
        else pos = [1 - c, 1 - r, -1];               // B
        out.push({ pos, normal: normals[f] });
      }
    }
  }
  return out;
}

interface Rotation {
  /** newFacelets[i] = oldFacelets[perm[i]] (the spatial rotation) */
  perm: number[];
  /** face: the face map of the rotation, old face f -> new face face[f]. */
  face: number[];
  /** A move on face g of the rotated cube is a move on face invFace[g] here. */
  invFace: number[];
}

function makeRotation(rot: (v: Vec) => Vec): Rotation {
  const slots = faceletCoords();
  const key = (pos: Vec, normal: Vec): string => pos + '|' + normal;
  // The slot that rotates into slot i: its position and normal, rotated by
  // `rot`, must equal slot i's position and normal.
  const perm: number[] = [];
  for (let i = 0; i < 54; i++) {
    let found = -1;
    for (let j = 0; j < 54; j++) {
      if (key(rot(slots[j].pos), rot(slots[j].normal)) === key(slots[i].pos, slots[i].normal)) { found = j; break; }
    }
    if (found < 0) throw new Error('rotation is no permutation');
    perm.push(found);
  }
  // Face maps: old face f's normal rotates to new face face[f]'s normal.
  const normals: Vec[] = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
  const face: number[] = [];
  for (let f = 0; f < 6; f++) {
    const target = rot(normals[f]).join(',');
    let g = -1;
    for (let h = 0; h < 6; h++) if (normals[h].join(',') === target) { g = h; break; }
    if (g < 0) throw new Error('rotation maps no face');
    face.push(g);
  }
  const invFace: number[] = [];
  for (let g = 0; g < 6; g++) invFace.push(face.indexOf(g));
  return { perm, face, invFace };
}

export const ROTATIONS: Rotation[] = [
  makeRotation((v) => v),                    // identity: U on top
  makeRotation((v) => [v[0], -v[2], v[1]]),  // U -> F
  makeRotation((v) => [v[1], -v[0], v[2]]),  // U -> R
];

/**
 * The cube as seen from another orientation: rotate it in space, then
 * relabel the colours by the rotation's face map so the centres are
 * canonical again. (The cubie model is framed by the centres, so a bare
 * spatial rotation is not a cubie state; the relabelling is what turns the
 * rotated cube into a different cube to solve.) A move on face g of the
 * rotated cube is a move on face invFace[g] of the original.
 */
export function rotateCube(c: Cube, rot: Rotation): Cube {
  const fs = toFacelets(c);
  const out = new Array(54);
  for (let i = 0; i < 54; i++) {
    const ch = fs[rot.perm[i]];
    out[i] = FACES[rot.face[FACES.indexOf(ch)]];
  }
  const r = fromFacelets(out.join(''));
  if (r === null) throw new Error('rotation produced no cube');
  return r;
}

/** Invert a move list: reverse order, quarter <-> counter-quarter. */
export function invertMoves(moves: number[]): number[] {
  return moves.slice().reverse().map((m) => {
    const face = (m / 3) | 0; const p = m % 3;
    return face * 3 + (p === 0 ? 2 : p === 2 ? 0 : 1);
  });
}

export interface View { rot: Rotation; inverse: boolean; }
export const VIEWS: View[] = [];
for (const rot of ROTATIONS) for (const inverse of [false, true]) VIEWS.push({ rot, inverse });

/** The cube as this view sees it. */
export function viewCube(cube: Cube, view: View): Cube {
  const r = rotateCube(cube, view.rot);
  return view.inverse ? r.inverse() : r;
}
/** Map a solution of the view back to moves that solve the original cube. */
export function unviewMoves(moves: number[], view: View): number[] {
  let out = view.inverse ? invertMoves(moves) : moves.slice();
  out = out.map((m) => view.rot.invFace[(m / 3) | 0] * 3 + (m % 3));
  return out;
}

// ---------------------------------------------------------------- driver
export interface SolveBudget {
  /** Nodes for each view's first-solution search. */
  firstPerView: number;
  /** Nodes per shortening attempt. */
  shortenSlice: number;
  /** Total nodes across the whole cube. */
  total: number;
}
export const DEFAULT_BUDGET: SolveBudget = { firstPerView: 3000000, shortenSlice: 3000000, total: 20000000 };

/**
 * Solve one cube: a first solution from each of the six views, then spend
 * the remaining budget trying to shorten the best one. Returns the moves
 * (in the original orientation) or null when nothing fits 22 moves.
 */
export function solveCube(T: Tables, cube: Cube, budget: SolveBudget = DEFAULT_BUDGET): number[] | null {
  let best: number[] | null = null;
  let bestLen = 23;
  let spent = 0;
  const viewCubes = VIEWS.map((v) => viewCube(cube, v));
  for (let vi = 0; vi < VIEWS.length && spent < budget.total; vi++) {
    const cap = Math.min(budget.firstPerView, budget.total - spent);
    const res = firstSolution(T, viewCubes[vi], 22, cap);
    spent += res.nodes;
    if (res.moves !== null && res.moves.length < bestLen) {
      best = unviewMoves(res.moves, VIEWS[vi]);
      bestLen = res.moves.length;
    }
    if (bestLen <= 14) break; // 14 moves already scores full points (par >= 14)
  }
  // Shorten: try to beat the best length, view by view, until the budget ends.
  while (best !== null && bestLen > 14 && spent < budget.total) {
    let improved = false;
    for (let vi = 0; vi < VIEWS.length && spent < budget.total; vi++) {
      const cap = Math.min(budget.shortenSlice, budget.total - spent);
      const res = firstSolution(T, viewCubes[vi], bestLen - 1, cap);
      spent += res.nodes;
      if (res.moves !== null && res.moves.length < bestLen) {
        best = unviewMoves(res.moves, VIEWS[vi]);
        bestLen = res.moves.length;
        improved = true;
        break;
      }
    }
    if (!improved) break;
  }
  return best;
}

