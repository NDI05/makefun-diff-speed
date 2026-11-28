// Entry driver for the make.fun "Diff two texts faster" bounty.
//
// The grader runs `node /bot/main.ts` on Node 22. It reads every case from
// /input/cases.json (a JSON array of {id, input}), answers each case in order
// with run() from solve.js, and writes /output/answers.json (a JSON array of
// the answers). Outside the grader's container, MAKEFUN_INPUT_DIR and
// MAKEFUN_OUTPUT_DIR stand in for /input and /output.
//
// This is the official driver shape: the competition's rules say an entry
// keeps the driver and replaces solve.js with a faster module whose run(input)
// returns the same answer for every input.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setFlagsFromString } from 'node:v8';

// Turn V8's incremental marking off before solve.js is imported, so the
// solver's work runs under the same flag the house baseline uses. The rules
// allow an entry to tune V8's flags the same way.
setFlagsFromString('--no-incremental-marking');

/** solve.js is an ES module; a .js module carries no types, so type it here. */
const { run } = (await import(new URL('./solve.js', import.meta.url).href)) as {
  run: (input: unknown) => unknown;
};

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const cases = JSON.parse(readFileSync(join(INPUT_DIR, 'cases.json'), 'utf8')) as {
  id: string;
  input: unknown;
}[];

const answers: unknown[] = [];
for (const c of cases) answers.push(run(c.input));

writeFileSync(join(OUTPUT_DIR, 'answers.json'), JSON.stringify(answers));
