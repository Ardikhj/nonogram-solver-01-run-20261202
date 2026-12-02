[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/Ardikhj/nonogram-solver-01-run-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/Ardikhj/nonogram-solver-01-run-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

# Nonogram Solver — make.fun entry

Exact nonogram solver for the make.fun bounty
[nonogram-solver-01-run-20261202](https://make.fun/bounty/nonogram-solver-01-run-20261202)
($150 USDC, top 50). Node 22, stdlib only, no network, deterministic.

## How it works

`main.ts` reads each `puzzle.txt` (row clues then column clues, `0` for an
empty clue) and writes a `solution.txt` of `#` / `.` rows.

1. **Exact line solving.** For every row and column, a dynamic program over
   block placements computes which cells are filled in *all* valid line
   completions and which are empty in *all* of them. Forced cells are
   applied and propagation runs to a fixpoint.
2. **Search.** When propagation stalls, the solver branches on the full
   placements of the most constrained line (fewest placements), re-running
   propagation after each placement, depth-first. A counted work budget
   shared across the whole 10-instance set keeps the run deterministic and
   inside the 60 s wall (the budget counts operations, never the clock, so
   two runs are byte-identical).

## Local practice result

Kit scorer on the practice set (1 CPU, `taskset -c 0`):

- **Score: 400,000** — 4 of 10 instances solved (i001–i004, every clue
  satisfied); i005–i010 return a valid-format grid but do not satisfy all
  clues. All 10 instances answered, `passed: 1`.
- Total wall time ≈ 10.6 s for the whole set, well inside the 60 s limit.

## Run it

```sh
node main.ts
```

It reads the instance directories from `MAKEFUN_INPUT_DIR` (default
`/input`) and writes `solution.txt` per instance to `MAKEFUN_OUTPUT_DIR`
(default `/output`).
