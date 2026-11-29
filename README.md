# Rubik's Cube Solver — make.fun rubiks-cube-solver-01-run-20261129

[![make.fun competition](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![make.fun rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/Mastomy2/rubiks-cube-solver-01-run-20261129-entry/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![make.fun reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/Mastomy2/rubiks-cube-solver-01-run-20261129-entry/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)

A fast, deterministic 3x3x3 Rubik's Cube solver in a single `main.ts`
(Node 22, no dependencies). Given a set of 10 scrambled cubes
(`cube.txt` facelet strings, Kociemba order), it writes a short solving
move string for each one (`solution.txt`), scored in the half-turn metric.

## Method

Herbert Kociemba's two-phase algorithm:

- **Phase 1** drives the cube into the subgroup `<U, D, R2, F2, L2, B2>`
  (edges and corners oriented, slice edges in the middle layer), guided by
  pruning tables over the (flip, slice) and (twist, slice) coordinates.
- **Phase 2** solves inside the subgroup, guided by pruning tables over
  (slice order, corner permutation, parity) and (slice order, U/D edge
  permutation, parity).
- All tables are built once at startup by breadth-first search from the
  solved state — nothing is read from disk, the network, or the
  environment at solve time.

The search first secures a solution for every cube, then keeps searching
within a fixed **node budget** (50M nodes per cube) for shorter ones, so
the run is fully deterministic: it counts nodes, never the wall clock,
and two runs on the same set answer byte for byte the same. At the
measured throughput the whole set takes about 25 seconds, well inside
the 60-second wall.

## Results (practice set, kit scorer)

- **Score 670,078 / 1,000,000**, all 10 instances answered (`passed: 1`)
- Solution lengths: 16, 20, 19, 20, 19, 20, 20, 19, 20, 20 moves
  (par 14–16) — the house baseline's first-solution two-phase scores
  564,967 on the same set
- On 50 fresh random 16–18-move scrambles (see below), mean length and
  time per set are reported in `TESTING.md`

## Run locally

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=path/to/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Grade with the kit (from the unpacked kit directory):

```sh
node cli/makefun.mjs grade-local --kit . --bot <this repository> --driver docker
```

## Files

- `main.ts` — the whole solver: cubie model, coordinates, tables, search, driver
- `LICENSE` — MIT
- `.makefun/owner.json` — payout wallet claim file
