# Testing notes — rubiks-cube-solver-01-run-20261129

## Practice set (kit scorer, `program/scorer/score.ts`)

- Score **670,078** / 1,000,000, `passed: 1`, 10/10 answered
- Per-instance points: i001 812,500 · i002 650,000 · i003 634,349 ·
  i004 592,000 · i005 767,313 · i006 592,000 · i007 592,000 ·
  i008 698,615 · i009 712,000 · i010 650,000
- Solution lengths: 16, 20, 19, 20, 19, 20, 20, 19, 20, 20
  (par 14–16; house baseline first-solution two-phase: 564,967)
- Runtime: ~24.6 s wall for the set (init ~1.4 s + search), ~27 s
  pinned to one CPU with `taskset -c 0`
- Determinism: two runs produce byte-identical outputs (`diff -r`
  clean), also under the 1-CPU pin

## 50 fresh random scrambles (16–18 moves, kit generator rules)

5 sets x 10 cubes, generated with the kit's scramble rules (no
cancelling neighbours), solved end-to-end with `main.ts` and verified
with the kit's cube model:

- Mean score **691,476** (min 659,756, max 744,654)
- Solution lengths: mean **19.16**, max 21
  (12x1, 16x1, 17x1, 18x8, 19x17, 20x16, 21x6)
- All 50 solved; mean time per set 23.4 s

## Calibration behind the 50M-node budget

Baseline two-phase engine, practice set, maxLength 22:

| nodes/cube | score | search time |
|---:|---:|---:|
| 5M | 637,656 | 2.3 s |
| 20M | 658,015 | 8.4 s |
| 50M | 670,078 | 21 s |

Gains are logarithmic (each 10x nodes buys ~1 move on a few cubes),
so 50M/cube is the chosen point: ~25 s locally, ~2.4x headroom
under the 60 s wall even on a 2x slower CPU. Move-ordering the
phase-1/phase-2 DFS was tried and discarded (same score, ~3x slower
per node). An IDA* optimal search with coordinate-distance heuristics
was prototyped and abandoned: the heuristics only reach 7–8 while
optimal is 16–18, so the search tree is astronomically large.
