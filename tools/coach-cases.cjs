'use strict';
// Builds the coach agent's test cases as numbers only (what the tools may see), so they can be run
// on another machine without any audio, video, raw signal or free text leaving this one.
//   node tools/coach-cases.cjs --out cases.json [--owner study-data.json]
// Synthetic singers come from tools/coach-singers.cjs. With --owner, the singer's own stored data is
// cut at five dates (as if the coach were asked that evening) and reduced with extractNumbers().
const fs = require('fs');
const { extractNumbers } = require('../src/agent/tools');
const { singer, SPECS, NOW } = require('./coach-singers.cjs');

const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
const out = arg('out', 'cases.json'), ownerFile = arg('owner');
const cases = SPECS.map(([k, s]) => ({ label: `synthetic:${k}`, numbers: extractNumbers(singer(s), NOW) }));
if (ownerFile) {
    const owner = JSON.parse(fs.readFileSync(ownerFile, 'utf8'));
    const cuts = ['2026-12-23T21:00:00Z', '2026-12-24T21:00:00Z', '2026-12-25T21:00:00Z', '2026-12-26T21:00:00Z', '2026-12-27T17:00:00Z'];
    for (const cut of cuts) {
        const c = Date.parse(cut), w = (x) => Date.parse(x.createdAt || x.at || 0) <= c;
        const data = { ...owner, attempts: (owner.attempts || []).filter(w), songs: (owner.songs || []).filter(w), checks: (owner.checks || []).filter(w), checkups: (owner.checkups || []).filter(w), coach: (owner.coach || []).filter(w) };
        if (!data.attempts.length && !data.checks.length) continue;
        cases.push({ label: `owner@${cut.slice(5, 10)}`, numbers: extractNumbers(data, c) });
    }
}
const text = JSON.stringify({ made: new Date().toISOString(), cases });
for (const bad of ['"audio"', '"chest"', '"abdomen"', '"f0"', '"contour"', '"trace"', '"upperTrace"']) if (text.includes(bad)) throw new Error(`raw signal ${bad} in the cases`);
fs.writeFileSync(out, text);
console.log(`${cases.length} cases -> ${out} (${(text.length / 1024).toFixed(0)} KB): ${cases.map((c) => `${c.label} ${c.numbers.notes.length}n`).join(', ')}`);
