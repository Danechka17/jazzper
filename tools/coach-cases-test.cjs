'use strict';
// The frozen held-out test set for the coach agent, as numbers only (what the tools may see).
//   node tools/coach-cases-test.cjs --out docs/eval/cases-test.json
const fs = require('fs');
const { extractNumbers } = require('../src/agent/tools');
const { makeAll, NOW } = require('./coach-singers-test.cjs');
const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
const out = arg('out', 'cases-test.json');
const cases = makeAll().map((g) => ({ label: g.label, numbers: extractNumbers(g.data, NOW) }));
const text = JSON.stringify({ made: new Date().toISOString(), cases });
for (const bad of ['"audio"', '"chest"', '"abdomen"', '"f0"', '"contour"', '"trace"', '"upperTrace"']) if (text.includes(bad)) throw new Error(`raw signal ${bad} in the cases`);
fs.writeFileSync(out, text);
console.log(`${cases.length} cases -> ${out} (${(text.length / 1024).toFixed(0)} KB)`);
