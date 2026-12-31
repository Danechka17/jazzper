#!/usr/bin/env node
'use strict';
// Re-checks the plans the model wrote in earlier runs with a newer verifier, against the same tool
// results: how many accepted plans would the stricter checks reject, and why.
//   node tools/coach-recheck.cjs cases.json runs.jsonl [--level 4]
const fs = require('fs');
const { runTool, TOOLS } = require('../src/agent/tools');
const { verifyPlan } = require('../src/agent/verify');
const [casesFile, runsFile] = process.argv.slice(2);
const li = process.argv.indexOf('--level'), level = li > 0 ? +process.argv[li + 1] : 4;
const cases = JSON.parse(fs.readFileSync(casesFile, 'utf8')).cases;
const rows = fs.readFileSync(runsFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.source === 'agent' && r.plan);
const kinds = {}, out = [];
let rejected = 0;
for (const r of rows) {
    const c = cases.find((x) => x.label === r.label);
    if (!c) continue;
    const results = TOOLS.map((t) => runTool(c.numbers, t.name, {}, { noteNames: true }));
    const context = { hasLastPlan: !!c.numbers.profile.lastPlan, verdict: c.numbers.profile.lastPlan?.review?.verdict };
    const v = verifyPlan(r.plan, results, context, { level });
    if (!v.ok) { rejected++; for (const k of new Set(v.problems.map((p) => p.kind))) kinds[k] = (kinds[k] || 0) + 1; out.push({ label: r.label, problems: v.problems }); }
}
console.log(JSON.stringify({ accepted: rows.length, wouldReject: rejected, kinds }));
if (process.argv.includes('--details')) for (const o of out) for (const p of o.problems) console.log(o.label, p.field, p.kind, p.detail);
