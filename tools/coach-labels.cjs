#!/usr/bin/env node
'use strict';
// Scores the current verifier against hand labels (docs/sentry/labels-*.json): of the sentences marked wrong,
// how many it flags (recall), and of the sentences it flags, how many are wrong (precision).
//   node tools/coach-labels.cjs cases.json labels.json
const fs = require('fs');
const { runTool, TOOLS } = require('../src/agent/tools');
const { verifyPlan } = require('../src/agent/verify');
const cases = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')).cases;
const { sentences } = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
const base = { summary: '', patterns: [{ title: 'x', evidence: 'x', why: 'x' }], focus: { metric: 'hold', reason: '' }, sessions: [1, 2, 3].map(() => ({ title: 'S', exercises: [{ exercise: 'note', minutes: 5, how: 'Hold one note.' }] })), review: '', experiment: { preset: 'none', why: '' } };
let tp = 0, fp = 0, fn = 0;
for (const s of sentences) {
    const c = cases.find((x) => x.label === s.label), results = TOOLS.map((t) => runTool(c.numbers, t.name, {}, { noteNames: true }));
    const p = JSON.parse(JSON.stringify(base)), f = s.field.replace(/\[\d+\]/, '[0]');
    if (f === 'summary') p.summary = s.sen; else if (f === 'focus.reason') p.focus.reason = s.sen; else p.patterns[0][f.split('.')[1]] = s.sen;
    const flagged = verifyPlan(p, results, { hasLastPlan: !!c.numbers.profile.lastPlan }, { level: 4 }).problems.some((x) => x.field === f && x.kind !== 'number');
    if (flagged && s.wrong) tp++; else if (flagged) fp++; else if (s.wrong) fn++;
}
console.log(JSON.stringify({ sentences: sentences.length, wrong: tp + fn, caught: tp, missed: fn, falseFlags: fp, recall: +(tp / (tp + fn)).toFixed(2), precision: +(tp / Math.max(1, tp + fp)).toFixed(2) }));
