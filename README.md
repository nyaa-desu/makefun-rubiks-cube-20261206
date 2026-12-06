# twophase-cube — a Rubik's Cube solver

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/nyaa-desu/makefun-rubiks-cube-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/nyaa-desu/makefun-rubiks-cube-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

An original two-phase solver for the 3×3×3 cube, written for
[make.fun's Rubik's Cube solver bounty](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206).
One run answers all 10 instances of a set, aiming for short solutions in
the half-turn metric, not just solved ones.

## How it works

- **Phase 1** (IDA\*) drives the cube into the subgroup where every corner
  and edge is oriented and the middle-slice edges sit in their slice,
  guided by exact pruning tables for corner twist, edge flip and slice
  position — including combined flip×slice and twist×slice tables, which
  bound the remaining distance far more tightly than any single table.
- **Phase 2** (IDA\*) finishes inside that subgroup, guided by combined
  corner-permutation×middle-permutation and edge-permutation×middle-
  permutation tables.
- For every cube it tries many phase-1 solutions at several depths and
  keeps the shortest total it finds. All pruning tables are computed at
  startup from the move definitions, so the repository ships code only
  and stays small.
- Every search is bounded by **fixed node counts, never the wall clock**,
  so two runs on the same set write byte-identical answers.

## Local result (practice set)

| | |
|---|---|
| Score | **653,188 / 1,000,000** |
| Instances answered | 10 / 10 |
| Solution lengths | 20, 20, 20, 21, 19, 20, 21, 19, 20, 20 |
| Wall time | ~7.6 s of the 60 s budget |

## Run it

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Reads `<input>/<id>/cube.txt` (54-letter Kociemba facelet strings) and
writes `<output>/<id>/solution.txt` for each instance. Node 22
(erasable TypeScript; plain JavaScript runs as-is). No dependencies,
no network, no clock reads.

## License

MIT — see [LICENSE](LICENSE).
