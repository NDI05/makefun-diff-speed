// Native runner: the whole entry (read cases.json, diff every case, write
// answers.json) is one N-API call; the addon exits the process as soon as the
// answers are written, so Node's teardown never runs.
const { runFiles } = require('./solver.node') as {
  runFiles: (inputPath: string, outputPath: string) => void;
};

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

runFiles(`${INPUT_DIR}/cases.json`, `${OUTPUT_DIR}/answers.json`);
