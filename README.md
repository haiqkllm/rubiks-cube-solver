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
- Each cube is solved **twice**: once directly, and once via its inverse
  cube (whose solution, inverted, solves the cube). The two trajectories
  find different solutions; the shorter one is kept. The inverse route
  regularly saves a move or more (on the practice set it turned a 20-move
  answer into a 16-move one).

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
| This solver | **702,992** | 19.1 | ~19.5 s |
| House baseline (two-phase 1.0.0) | 585,405 | 21.7 | ~1.8 s |

Two independently drawn extra sets scored 710,963 and 717,234 (all 10
solved each), against baselines of 603,486 and 597,017 — so the margin
holds on unseen scrambles, not just the practice set. Two runs of the
practice set reproduce byte for byte (the kit's `grade-local` L1 regrade
agrees).

## Files

- `main.ts` — the whole solver (entrypoint, runs as `node /bot/main.ts`)
- `LICENSE` — MIT
- `README.md` — this file
