// Nonogram solver for make.fun nonogram-solver-01-run-20261202.
// Written from scratch for this bounty. Node 22, stdlib only, no network,
// no clock reads: every budget is a counted number of operations, so two
// runs on the same set write the same bytes.
//
// Contract: read /input/<id>/puzzle.txt, write /output/<id>/solution.txt
// (one line per row, '#' filled, '.' empty). 10 instances, one 60 s wall
// for the whole set, 1 CPU. A puzzle scores 1000 only when every row and
// every column clue is satisfied, else 0, so each puzzle is all-or-nothing.
//
// Method: exact line solving by dynamic programming (for every line, which
// cells are filled in all valid completions and which are empty in all of
// them), iterated to a fixpoint, then deterministic backtracking that
// branches over the full placements of the most constrained line.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? "/input";
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";

// Work budget: counted line-solve calls across the whole set. Deterministic
// (no clock), tuned so a 1-CPU run stays well inside the 60 s wall.
const TOTAL_WORK_BUDGET = 400000;
const PLACEMENT_ENUM_CAP = 512;

const UNK = 0;
const FILL = 1;
const EMPTY = 2;

type Puzzle = { w: number; h: number; rows: number[][]; cols: number[][] };

function parsePuzzle(text: string): Puzzle {
  const lines = text.trim().split("\n");
  const [w, h] = lines[0].trim().split(/\s+/).map(Number);
  const clue = (l: string): number[] => {
    const t = l.trim();
    return t === "0" || t === "" ? [] : t.split(/\s+/).map(Number);
  };
  const rows = lines.slice(1, 1 + h).map(clue);
  const cols = lines.slice(1 + h, 1 + h + w).map(clue);
  return { w, h, rows, cols };
}

// ---------------------------------------------------------------------------
// Line solving by DP.
//
// pref[i][j]: the first j clues can be placed inside cells [0, i) with cell
// i-1 empty (or i == 0). suff[i][j]: clues j..k-1 can be placed inside
// cells [i, n] with cell i-1 empty (or i == 0); cell n is a virtual cell
// that is always empty, so a block may end exactly at n. A block placed at
// [s, s+L) needs pref[s][j], fillable cells, an empty-able separator at
// s+L, and suff[s+L+1][j+1].
// ---------------------------------------------------------------------------

// Scratch buffers for the line DP, reused across calls to avoid
// allocation churn in the search. Single-threaded use only. Max line 70,
// max clues 70; stride is k+1 per call.
const LINE_MAX = 72;
const linePref = new Uint8Array(LINE_MAX * LINE_MAX);
const lineSuff = new Uint8Array(LINE_MAX * LINE_MAX);
const lineCnt = new Float64Array(LINE_MAX * LINE_MAX);

function lineDP(
  n: number,
  clues: number[],
  known: Int8Array,
): { pref: Uint8Array; suff: Uint8Array; stride: number } {
  const k = clues.length;
  const s = k + 1;
  const pref = linePref;
  const suff = lineSuff;
  pref.fill(0, 0, (n + 2) * s);
  suff.fill(0, 0, (n + 2) * s);
  pref[0] = 1;
  for (let i = 0; i <= n; i++) {
    const base = i * s;
    for (let j = 0; j <= k; j++) {
      if (!pref[base + j]) continue;
      // Cell i empty (cell n is the virtual always-empty cell).
      if (i < n ? known[i] !== FILL : true) pref[base + s + j] = 1;
      // Place clue j at i.
      if (j < k) {
        const len = clues[j];
        if (i + len <= n) {
          let fillable = true;
          for (let t = i; t < i + len; t++) {
            if (known[t] === EMPTY) {
              fillable = false;
              break;
            }
          }
          const sepOk = i + len === n || known[i + len] !== FILL;
          if (fillable && sepOk) pref[(i + len + 1) * s + j + 1] = 1;
        }
      }
    }
  }
  suff[(n + 1) * s + k] = 1;
  for (let i = n; i >= 0; i--) {
    const base = i * s;
    for (let j = k; j >= 0; j--) {
      // Cell i empty.
      if (i < n ? known[i] !== FILL : true) {
        if (suff[base + s + j]) suff[base + j] = 1;
      }
      // Place clue j at i.
      if (j < k) {
        const len = clues[j];
        if (i + len <= n) {
          let fillable = true;
          for (let t = i; t < i + len; t++) {
            if (known[t] === EMPTY) {
              fillable = false;
              break;
            }
          }
          const sepOk = i + len === n || known[i + len] !== FILL;
          if (fillable && sepOk && suff[(i + len + 1) * s + j + 1]) suff[base + j] = 1;
        }
      }
    }
  }
  return { pref, suff, stride: s };
}

// Solve one line. Returns null when no completion exists, else the forced
// cells (0 = not forced, 1 = must fill, 2 = must empty).
function solveLine(
  n: number,
  clues: number[],
  known: Int8Array,
): Int8Array | null {
  const k = clues.length;
  const { pref, suff, stride: s } = lineDP(n, clues, known);
  if (!pref[(n + 1) * s + k]) return null;
  const forced = new Int8Array(n);
  for (let p = 0; p < n; p++) {
    if (known[p] !== UNK) continue;
    // Possibly filled: some block covers p.
    let canFill = false;
    for (let j = 0; j < k && !canFill; j++) {
      const len = clues[j];
      for (let st = p - len + 1; st <= p && !canFill; st++) {
        if (st < 0 || st + len > n) continue;
        if (!pref[st * s + j] || !suff[(st + len + 1) * s + j + 1]) continue;
        let fillable = true;
        for (let t = st; t < st + len; t++) {
          if (known[t] === EMPTY) {
            fillable = false;
            break;
          }
        }
        if (!fillable) continue;
        if (st + len < n && known[st + len] === FILL) continue;
        canFill = true;
      }
    }
    // Possibly empty: j clues before p (in [0, p+1) with cell p itself the
    // separator, i.e. pref[p+1][j]), the rest after p.
    let canEmpty = false;
    if (known[p] !== FILL) {
      for (let j = 0; j <= k && !canEmpty; j++) {
        if (pref[(p + 1) * s + j] && suff[(p + 1) * s + j]) canEmpty = true;
      }
    }
    if (canFill && !canEmpty) forced[p] = FILL;
    else if (canEmpty && !canFill) forced[p] = EMPTY;
    else if (!canFill && !canEmpty) return null; // No completion uses p either way.
  }
  return forced;
}

// Count the valid completions of a line, capped at cap+1. Reuses the pref
// table computed by lineDP.
function countPlacements(
  n: number,
  clues: number[],
  known: Int8Array,
  cap: number,
): number {
  const k = clues.length;
  const { pref, stride: s } = lineDP(n, clues, known);
  const cnt = lineCnt;
  cnt.fill(0, 0, (n + 2) * s);
  cnt[0] = 1;
  for (let i = 0; i <= n; i++) {
    const base = i * s;
    for (let j = 0; j <= k; j++) {
      const c = cnt[base + j];
      if (c === 0 || !pref[base + j]) continue;
      if (i < n ? known[i] !== FILL : true) {
        const t = base + s + j;
        cnt[t] = Math.min(cap + 1, cnt[t] + c);
      }
      if (j < k) {
        const len = clues[j];
        if (i + len <= n) {
          let fillable = true;
          for (let t = i; t < i + len; t++) {
            if (known[t] === EMPTY) {
              fillable = false;
              break;
            }
          }
          const sepOk = i + len === n || known[i + len] !== FILL;
          if (fillable && sepOk) {
            const t = (i + len + 1) * s + j + 1;
            cnt[t] = Math.min(cap + 1, cnt[t] + c);
          }
        }
      }
    }
  }
  return cnt[(n + 1) * s + k];
}

// Enumerate the valid placements of a line (each an array of FILL/EMPTY per
// cell), at most cap of them, in deterministic order.
function enumPlacements(
  n: number,
  clues: number[],
  known: Int8Array,
  cap: number,
): number[][] {
  const { pref, suff, stride: s } = lineDP(n, clues, known);
  const out: number[][] = [];
  const cur = new Int8Array(n).fill(EMPTY);
  const rec = (j: number, from: number): void => {
    if (out.length >= cap) return;
    if (j === clues.length) {
      out.push(Array.from(cur));
      return;
    }
    const len = clues[j];
    // Remaining clues after this one need at least this many cells.
    let rest = 0;
    for (let t = j + 1; t < clues.length; t++) rest += clues[t] + 1;
    for (let st = from; st + len + rest <= n; st++) {
      if (!pref[st * s + j] || !suff[(st + len + 1) * s + j + 1]) continue;
      let fillable = true;
      for (let t = st; t < st + len; t++) {
        if (known[t] === EMPTY) {
          fillable = false;
          break;
        }
      }
      if (!fillable) continue;
      if (st + len < n && known[st + len] === FILL) continue;
      for (let t = st; t < st + len; t++) cur[t] = FILL;
      rec(j + 1, st + len + 1);
      for (let t = st; t < st + len; t++) cur[t] = EMPTY;
      if (out.length >= cap) return;
    }
  };
  rec(0, 0);
  return out;
}

// ---------------------------------------------------------------------------
// Whole-grid solver with propagation + placement branching.
// ---------------------------------------------------------------------------

class Solver {
  w: number;
  h: number;
  rows: number[][];
  cols: number[][];
  grid: Int8Array;
  work: number;
  budget: number;
  aborted = false;

  constructor(p: Puzzle, budget: number) {
    this.w = p.w;
    this.h = p.h;
    this.rows = p.rows;
    this.cols = p.cols;
    this.grid = new Int8Array(p.w * p.h);
    this.work = 0;
    this.budget = budget;
  }

  cell(x: number, y: number): number {
    return this.grid[y * this.w + x];
  }

  // Propagate forced cells to a fixpoint. False on contradiction. With
  // seeds, only the named lines start dirty (the lines a branch changed);
  // without seeds, every line starts dirty.
  propagate(seedRows?: Uint8Array | null, seedCols?: Uint8Array | null): boolean {
    const rowDirty = seedRows ?? new Uint8Array(this.h).fill(1);
    const colDirty = seedCols ?? new Uint8Array(this.w).fill(1);
    const line = new Int8Array(Math.max(this.w, this.h));
    for (;;) {
      let changed = false;
      for (let y = 0; y < this.h; y++) {
        if (!rowDirty[y]) continue;
        rowDirty[y] = 0;
        for (let x = 0; x < this.w; x++) line[x] = this.grid[y * this.w + x];
        if (this.work++ > this.budget) {
          this.aborted = true;
          return false;
        }
        const forced = solveLine(this.w, this.rows[y], line.subarray(0, this.w));
        if (forced === null) return false;
        for (let x = 0; x < this.w; x++) {
          if (forced[x] !== UNK && this.grid[y * this.w + x] === UNK) {
            this.grid[y * this.w + x] = forced[x];
            colDirty[x] = 1;
            changed = true;
          }
        }
      }
      for (let x = 0; x < this.w; x++) {
        if (!colDirty[x]) continue;
        colDirty[x] = 0;
        for (let y = 0; y < this.h; y++) line[y] = this.grid[y * this.w + x];
        if (this.work++ > this.budget) {
          this.aborted = true;
          return false;
        }
        const forced = solveLine(this.h, this.cols[x], line.subarray(0, this.h));
        if (forced === null) return false;
        for (let y = 0; y < this.h; y++) {
          if (forced[y] !== UNK && this.grid[y * this.w + x] === UNK) {
            this.grid[y * this.w + x] = forced[y];
            rowDirty[y] = 1;
            changed = true;
          }
        }
      }
      if (!changed) return true;
    }
  }

  isComplete(): boolean {
    for (let i = 0; i < this.grid.length; i++) {
      if (this.grid[i] === UNK) return false;
    }
    return true;
  }

  // Pick the unknown cell of the most constrained line, for fallback.
  pickCell(): [number, number] {
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        if (this.grid[y * this.w + x] === UNK) return [x, y];
      }
    }
    return [0, 0];
  }

  search(seedRows?: Uint8Array | null, seedCols?: Uint8Array | null): boolean {
    if (!this.propagate(seedRows, seedCols)) return false;
    if (this.aborted) return false;
    if (this.isComplete()) return true;
    // Choose the line with the fewest completions (> 1).
    const line = new Int8Array(Math.max(this.w, this.h));
    let best: {
      isRow: boolean;
      idx: number;
      count: number;
    } | null = null;
    for (let y = 0; y < this.h; y++) {
      let unk = 0;
      for (let x = 0; x < this.w; x++) {
        if (this.grid[y * this.w + x] === UNK) unk++;
        line[x] = this.grid[y * this.w + x];
      }
      if (unk === 0) continue;
      const c = countPlacements(this.w, this.rows[y], line.subarray(0, this.w), PLACEMENT_ENUM_CAP);
      if (c <= 1) continue; // Should not happen after propagation, but be safe.
      if (best === null || c < best.count) best = { isRow: true, idx: y, count: c };
      if (c === 2) break;
    }
    if (best === null || best.count > 2) {
      for (let x = 0; x < this.w; x++) {
        let unk = 0;
        for (let y = 0; y < this.h; y++) {
          if (this.grid[y * this.w + x] === UNK) unk++;
          line[y] = this.grid[y * this.w + x];
        }
        if (unk === 0) continue;
        const c = countPlacements(this.h, this.cols[x], line.subarray(0, this.h), PLACEMENT_ENUM_CAP);
        if (c <= 1) continue;
        if (best === null || c < best.count) best = { isRow: false, idx: x, count: c };
        if (c === 2) break;
      }
    }
    if (best !== null && best.count <= PLACEMENT_ENUM_CAP) {
      // Branch over the line's placements.
      const n = best.isRow ? this.w : this.h;
      const clues = best.isRow ? this.rows[best.idx] : this.cols[best.idx];
      for (let i = 0; i < n; i++) {
        line[i] = best.isRow
          ? this.grid[best.idx * this.w + i]
          : this.grid[i * this.w + best.idx];
      }
      const placements = enumPlacements(n, clues, line.subarray(0, n), PLACEMENT_ENUM_CAP);
      const saved = this.grid.slice();
      for (const pl of placements) {
        this.grid.set(saved);
        // Seed only the perpendicular lines of the cells this placement
        // changes; the branched line itself is fully assigned.
        const seedR = new Uint8Array(this.h);
        const seedC = new Uint8Array(this.w);
        for (let i = 0; i < n; i++) {
          if (best.isRow) {
            if (this.grid[best.idx * this.w + i] !== pl[i]) seedC[i] = 1;
            this.grid[best.idx * this.w + i] = pl[i];
          } else {
            if (this.grid[i * this.w + best.idx] !== pl[i]) seedR[i] = 1;
            this.grid[i * this.w + best.idx] = pl[i];
          }
        }
        if (this.search(seedR, seedC)) return true;
        if (this.aborted) {
          this.grid.set(saved);
          return false;
        }
      }
      this.grid.set(saved);
      return false;
    }
    // Fallback: branch on one cell.
    const [bx, by] = this.pickCell();
    const saved = this.grid.slice();
    for (const v of [FILL, EMPTY]) {
      this.grid.set(saved);
      this.grid[by * this.w + bx] = v;
      const seedR = new Uint8Array(this.h);
      const seedC = new Uint8Array(this.w);
      seedR[by] = 1;
      seedC[bx] = 1;
      if (this.search(seedR, seedC)) return true;
      if (this.aborted) {
        this.grid.set(saved);
        return false;
      }
    }
    this.grid.set(saved);
    return false;
  }

  // Well-formed grid text: unknowns become '.'.
  solutionText(): string {
    const out: string[] = [];
    for (let y = 0; y < this.h; y++) {
      let row = "";
      for (let x = 0; x < this.w; x++) {
        row += this.grid[y * this.w + x] === FILL ? "#" : ".";
      }
      out.push(row);
    }
    return out.join("\n") + "\n";
  }
}

// ---------------------------------------------------------------------------
// Entry point.
// ---------------------------------------------------------------------------

function main(): void {
  let remaining = TOTAL_WORK_BUDGET;
  for (let k = 1; k <= 10; k++) {
    const id = "i" + String(k).padStart(3, "0");
    const puzzle = parsePuzzle(
      readFileSync(join(INPUT_DIR, id, "puzzle.txt"), "utf8"),
    );
    // Share the work budget across the set by size, keeping a reserve.
    const share = Math.max(2000, Math.floor((remaining * puzzle.w * puzzle.h) / 20000));
    const solver = new Solver(puzzle, Math.min(remaining, share));
    const solved = solver.search();
    remaining -= solver.work;
    if (remaining < 0) remaining = 0;
    const outDir = join(OUTPUT_DIR, id);
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, "solution.txt"), solver.solutionText());
    // Keep a trace on stderr only; stdout stays clean.
    console.error(
      `${id} ${puzzle.w}x${puzzle.h} solved=${solved} aborted=${solver.aborted} work=${solver.work} remaining=${remaining}`,
    );
  }
}

main();
