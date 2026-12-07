# Rubik's Cube Solver

A solver for the [make.fun](https://make.fun) `rubiks-cube-solver-01` bounty.
Given 10 scrambled cubes, it writes a short solution for each — fast,
deterministic, and well inside the 60-second wall budget.

## How it works

A from-scratch implementation of Herbert Kociemba's two-phase algorithm
(cubie model, 18 half-turn-metric moves):

- **Phase 1** reaches the subgroup H (all corners and edges oriented, the
  four middle-layer edges in the middle layer), guided by pruning tables
  built at startup by BFS: `(slice, twist)` and `(slice, flip)`.
- **Phase 2** solves inside H (moves U, U2, U', R2, F2, D, D2, D', L2, B2),
  guided by pruning tables on `(corner permutation, slice permutation)` and
  `(edge permutation, slice permutation)`.
- The search is iterative deepening on the phase-1 depth, keeps the shortest
  solution found, and is bounded by a **fixed node count per cube** — never
  the wall clock — so two executions write byte-identical output.
- Each cube is searched on **six routes**: the three two-phase axes (UD, RL,
  FB — reached by rotating the cube in space, which changes which faces
  count as up/down for orientation) times the cube itself and its inverse
  (whose solution, inverted, solves the cube). The shortest solution wins.
  One axis on its own already finds its optimal two-phase length at these
  budgets, so the extra axes are what buy shorter solutions: on the practice
  set the FB axis wins three cubes and on fresh sets the RL axis wins up to
  three, including a 15-move solution on one cube.

No network, no installs, no clock, no randomness. Node builtins only.
Pruning tables are generated at startup (about 1–2 s) rather than shipped,
so the whole entry stays far under the 1 MiB repo limit.

## Usage

```
node main.ts [input-dir] [output-dir]
```

Input/output roots also come from `MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR`,
defaulting to `/input` and `/output`. Each instance `<id>` reads
`<input>/<id>/cube.txt` (a 54-letter facelet string) and writes
`<output>/<id>/solution.txt`.

## Results (practice set, kit's own scorer)

| | score | mean moves | time (10 cubes) |
|---|---|---|---|
| This solver | **711,462** | 18.9 | ~25 s |
| House baseline (two-phase 1.0.0) | 585,405 | 21.7 | ~1.8 s |

Two independently drawn extra sets scored 750,293 and 758,227 (all 10
solved each), against baselines of 579,137 and 581,792 — so the margin
holds on unseen scrambles, not just the practice set. Two runs of the
practice set reproduce byte for byte (the kit's `grade-local` L1 regrade
agrees).

## Files

- `main.ts` — the whole solver (entrypoint, runs as `node /bot/main.ts`)
- `LICENSE` — MIT
- `README.md` — this file
