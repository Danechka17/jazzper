#!/usr/bin/env node
'use strict';
// Builds blind labelling batches: one file per case with the case's tool outputs and every plan written
// for it by the given configurations, shuffled and with the configuration hidden. The key that maps
// plan ids back to configurations is written separately and must not be shown to annotators.
//   node tools/coach-export-labels.cjs --cases cases-test.json --runs v5=out/v5.jsonl,rules=out/rules.jsonl
//        --out ../labeling --key docs/eval/label-key.json [--seed 7] [--pass 1]
// One plan per (configuration, case): the final plan of the first run of that case in the given pass,
// whatever its source (model, trimmed or rule fallback), because that is what the singer would read.
const fs = require('fs');
const path = require('path');
const { runTool, TOOLS } = require('../src/agent/tools');

const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
const cases = JSON.parse(fs.readFileSync(arg('cases'), 'utf8')).cases;
const runs = arg('runs').split(',').map((s) => { const [name, file] = s.split('='); return { name, file }; });
const outDir = arg('out'), keyFile = arg('key'), pass = +arg('pass', 1);
let seed = +arg('seed', 7);
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const hex = () => Math.floor(rnd() * 0xffffff).toString(16).padStart(6, '0');

const FIELDS = (p) => [['summary', p.summary], ['focus.reason', p.focus?.reason],
    ...(p.patterns || []).flatMap((x, i) => [[`patterns[${i}].title`, x.title], [`patterns[${i}].evidence`, x.evidence], [`patterns[${i}].why`, x.why]]),
    ['review', p.review], ['experiment.why', p.experiment?.why]];
const split = (t) => String(t || '').split(/(?<=[.!?;])\s+/).map((s) => s.trim()).filter(Boolean);

const plans = new Map(); // label -> [{config, plan, source}]
for (const { name, file } of runs) {
    const seen = new Set();
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
        if (!line.trim()) continue;
        const r = JSON.parse(line);
        if (!r.plan || (r.pass != null && r.pass !== pass) || seen.has(r.label)) continue;
        seen.add(r.label);
        if (!plans.has(r.label)) plans.set(r.label, []);
        plans.get(r.label).push({ config: name, plan: r.plan, source: r.trimmed ? 'trimmed' : r.source });
    }
}
fs.mkdirSync(path.join(outDir, 'batches'), { recursive: true });
const key = { made: new Date().toISOString(), runs, pass, cases: {}, plans: {} };
let nItems = 0, nPlans = 0;
cases.forEach((c, ci) => {
    const cid = `case-${String(ci + 1).padStart(2, '0')}`;
    key.cases[cid] = c.label;
    const data = Object.fromEntries(TOOLS.map((t) => [t.name, runTool(c.numbers, t.name, { count: 20 }, { noteNames: true })]));
    data.today = c.numbers.today;
    const list = shuffle([...(plans.get(c.label) || [])]).map((x) => {
        const pid = `p${hex()}`;
        key.plans[pid] = { case: cid, label: c.label, config: x.config, source: x.source };
        const items = FIELDS(x.plan).flatMap(([field, text]) => split(text).map((sen) => ({ field, text: sen })))
            .map((it, k) => ({ item_id: `${pid}-${String(k + 1).padStart(2, '0')}`, ...it }));
        nItems += items.length; nPlans++;
        return { plan_id: pid, items };
    });
    fs.writeFileSync(path.join(outDir, 'batches', `${cid}.json`), JSON.stringify({ case_id: cid, data, plans: list }, null, 1));
});
fs.mkdirSync(path.dirname(keyFile), { recursive: true });
fs.writeFileSync(keyFile, JSON.stringify(key, null, 1));
const leak = fs.readdirSync(path.join(outDir, 'batches')).some((f) => /synthetic:|owner@|test:[0-9]|"config"|"v[1-5]"/.test(fs.readFileSync(path.join(outDir, 'batches', f), 'utf8')));
if (leak) throw new Error('a batch names a case label or configuration');
console.log(`${cases.length} batches, ${nPlans} plans, ${nItems} items -> ${outDir}/batches; key -> ${keyFile}`);
