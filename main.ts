// The whole entry (read /input/cases.json, diff every case, write
// /output/answers.json) runs inside require(), during the addon's N-API module
// initialization; the addon then calls _exit(0), so Node never parses more JS
// or runs its teardown.
require('./solver.node');
