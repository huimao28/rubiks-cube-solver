// Rubik's Cube solver entry for make.fun's "Build the best Rubik's Cube
// solver, 29 November 2026" bounty. Reads /input/<id>/cube.txt (Kociemba
// facelet strings), writes /output/<id>/solution.txt (move strings in the
// half-turn metric). One run answers the whole set of 10 cubes inside a
// single 60-second wall budget, using deterministic node budgets only, so
// two executions write identical bytes. See solver.ts for the algorithm.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildTables, solveCube, fromFacelets, moveName } from './solver.ts';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const T = buildTables();
for (const id of readdirSync(I).sort()) {
  const cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const moves = solveCube(T, cube);
  mkdirSync(join(O, id), { recursive: true });
  // No solution within 22 moves: an empty move string is still a valid
  // answer in format (worth 0 points), so the entry stays complete.
  writeFileSync(join(O, id, 'solution.txt'), (moves ?? []).map(moveName).join(' ') + '\n');
}
