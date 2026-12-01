# rubiks-cube-solver

[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/huimao28/rubiks-cube-solver/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/huimao28/rubiks-cube-solver/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

A Rubik's Cube solver written from scratch in TypeScript. It implements the
Kociemba two-phase algorithm: a cubie model with coordinate-based pruning
tables (twist / flip / slice / corner / edge / middle-slice permutation),
built by BFS at startup, and an IDA* search that first finds a solution
within 22 moves and then keeps shortening it under a deterministic node
budget. It searches six orientations of the cube (three axes, normal and
inverted) and returns the shortest solution it finds.

## Run it

```sh
# input: $MAKEFUN_INPUT_DIR/i001/cube.txt ... i010/cube.txt (54-char facelets)
# output: $MAKEFUN_OUTPUT_DIR/i001/solution.txt ... (space-separated moves)
MAKEFUN_INPUT_DIR=<input-dir> MAKEFUN_OUTPUT_DIR=<output-dir> node main.ts
```

No dependencies, no network, no build step. Node 22 or later (uses
TypeScript type stripping, no compilation needed).

## How it works

- **Model** — a cubie-level cube (corner/edge permutation + orientation)
  with a 54-character facelet string as input and output in half-turn metric
  (HTM), e.g. `U R2 F' ...`.
- **Phase 1** — reach the subgroup G1 (all edges oriented, corners oriented,
  middle-slice edges in the middle slice) using combined pruning tables
  (slice×twist, slice×flip).
- **Phase 2** — solve inside G1 using quarter/half-turn moves on U/D and
  half turns elsewhere, with combined tables (slice×corner, slice×edge).
- **Shortening** — after a first solution is found per orientation, the
  search is re-run with a tighter length bound, so the returned solution is
  the best the node budget allows.
- **Determinism** — the search is driven only by a fixed node budget
  (never by wall-clock time), so two runs produce byte-identical output.

Practice set (10 cubes, 16–18 move scrambles): solves all 10, typical
solutions 16–20 moves, practice score ~689k (official baseline ~565k).
