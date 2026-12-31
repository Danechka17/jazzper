#!/usr/bin/env node
'use strict';
// For hand-labelling: every sentence of the plans in a run (one plan per case), with what the current
// verifier says about the field it is in.   node tools/coach-sentences.cjs cases.json runs.jsonl [--level 4]
const fs = require('fs');
const { runTool, TOOLS } = require('../src/agent/tools');
const { verifyPlan } = require('../src/agent/verify');
const [casesFile, runsFile] = process.argv.slice(2);
const li = process.argv.indexOf('--level'), level = li > 0 ? +process.argv[li + 1] : 4;
const cases = JSON.parse(fs.readFileSync(casesFile, 'utf8')).cases;
const rows = fs.readFileSync(runsFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.source === 'agent' && r.plan);
const seen = new Set();
let id = 0;
for (const r of rows) {
    if (seen.has(r.label)) continue; seen.add(r.label);
    const c = cases.find((x) => x.label === r.label);
    const results = TOOLS.map((t) => runTool(c.numbers, t.name, {}, { noteNames: true }));
    const p = r.plan;
    const fields = [['summary', p.summary], ['focus.reason', p.focus?.reason], ...(p.patterns || []).flatMap((x, i) => [[`patterns[${i}].title`, x.title], [`patterns[${i}].evidence`, x.evidence], [`patterns[${i}].why`, x.why]])];
    for (const [f, text] of fields) for (const sen of String(text || '').split(/(?<=[.!?;])\s+/).filter(Boolean)) {
        const t = JSON.parse(JSON.stringify(p));
        const ks = f.split('.'); let o = t; for (const k of ks.slice(0, -1)) { const m = k.match(/^(\w+)\[(\d+)\]$/); o = m ? o[m[1]][+m[2]] : o[k]; }
        const last = ks.at(-1), m = last.match(/^(\w+)\[(\d+)\]$/); if (m) o[m[1]][+m[2]] = sen; else o[last] = sen;
        const kinds = verifyPlan(t, results, { hasLastPlan: !!c.numbers.profile.lastPlan }, { level }).problems.filter((x) => x.field === f).map((x) => x.kind);
        console.log(JSON.stringify({ id: ++id, label: r.label, field: f, flag: [...new Set(kinds)].join(','), sen }));
    }
}
