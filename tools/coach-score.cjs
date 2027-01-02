#!/usr/bin/env node
'use strict';
// Scores the coach experiments from run files + two independent sets of hand labels.
//   node tools/coach-score.cjs --key docs/eval/label-key-all.json --batches docs/eval/labels/batches
//        --labels claude=docs/eval/labels/labels_claude,gpt=docs/eval/labels/labels_gpt
//        --cases docs/eval/cases-test.json --runs v5=docs/eval/runs/v5.jsonl,v4=docs/eval/runs/v4.jsonl,...
//   (the full command is in docs/eval/README.md)
//        --out docs/eval/results.json [--md docs/eval/results.md] [--disagreements docs/eval/disagreements.jsonl]
//        [--reps 2000] [--seed 11] [--main v5] [--first v1] [--notrim no-trim] [--level 4]
// Steps: 1 validate labels, 2 agreement + consensus, 3 label metrics per configuration, 4 run-file metrics,
// 5 the verifier as a classifier against consensus, 6 trimming, 7 headline. All confidence intervals are
// 95% percentile intervals of a cluster bootstrap over CASES (a case's plans and both of its passes move together).
const fs = require('fs');
const path = require('path');
const { runTool, TOOLS } = require('../src/agent/tools');
const { verifyPlan } = require('../src/agent/verify');

const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
const need = (n) => { const v = arg(n); if (v == null) { console.error('missing --' + n); process.exit(2); } return v; };
const pairs = (s) => s.split(',').filter(Boolean).map((x) => { const i = x.indexOf('='); return { name: x.slice(0, i), file: x.slice(i + 1) }; });
const keyFile = need('key'), batchDir = need('batches'), outFile = need('out');
const annotators = pairs(need('labels'));
const casesFile = need('cases');
const runDefs = pairs(need('runs'));
const mdFile = arg('md', outFile.replace(/\.json$/, '.md'));
const disFile = arg('disagreements', path.join(path.dirname(outFile), 'disagreements.jsonl'));
const REPS = +arg('reps', 2000), SEED = +arg('seed', 11), LEVEL = +arg('level', 4);
const MAIN = arg('main', 'v5'), FIRST = arg('first', 'v1'), NOTRIM = arg('notrim', 'no-trim');
const CATS = ['number', 'direction', 'cause', 'link', 'activity', 'time', 'other'];
const readJsonl = (f) => fs.readFileSync(f, 'utf8').split('\n').filter((l) => l.trim());

// ---------- small statistics ----------
const sum = (a) => a.reduce((s, x) => s + x, 0);
const mean = (a) => (a.length ? sum(a) / a.length : NaN);
const median = (a) => { if (!a.length) return NaN; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const pct = (a, q) => { if (!a.length) return NaN; const s = [...a].sort((x, y) => x - y); const p = (s.length - 1) * q, lo = Math.floor(p); return s[lo] + (s[Math.min(lo + 1, s.length - 1)] - s[lo]) * (p - lo); };
const ratio = (a, b) => (b ? a / b : NaN);
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
// Cohen's kappa for two label arrays (nominal). weights: optional function(i,j) -> disagreement weight 0..1 for ordinal data.
function kappa(x, y, weight) {
    const n = x.length; if (!n) return NaN;
    const cats = [...new Set([...x, ...y])], w = weight || ((i, j) => (i === j ? 0 : 1));
    const cx = new Map(), cy = new Map();
    for (let i = 0; i < n; i++) { cx.set(x[i], (cx.get(x[i]) || 0) + 1); cy.set(y[i], (cy.get(y[i]) || 0) + 1); }
    let obs = 0, exp = 0;
    for (let i = 0; i < n; i++) obs += w(x[i], y[i]);
    for (const a of cats) for (const b of cats) exp += w(a, b) * (cx.get(a) || 0) * (cy.get(b) || 0) / n;
    if (exp === 0) return obs === 0 ? 1 : NaN; // both annotators always gave one and the same label
    return 1 - obs / exp;
}
function ranks(a) { const idx = a.map((v, i) => [v, i]).sort((p, q) => p[0] - q[0]), r = new Array(a.length); for (let i = 0; i < idx.length;) { let j = i; while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++; for (let k = i; k <= j; k++) r[idx[k][1]] = (i + j) / 2 + 1; i = j + 1; } return r; }
function spearman(x, y) {
    if (x.length < 2) return NaN; const a = ranks(x), b = ranks(y), ma = mean(a), mb = mean(b);
    let sab = 0, saa = 0, sbb = 0; for (let i = 0; i < a.length; i++) { sab += (a[i] - ma) * (b[i] - mb); saa += (a[i] - ma) ** 2; sbb += (b[i] - mb) ** 2; }
    return saa && sbb ? sab / Math.sqrt(saa * sbb) : NaN;
}
// Cluster bootstrap over case ids. fn(ids) -> {name: number}; ids is the resampled list of case ids (with repeats).
// Returns {name: {est, lo, hi}}; reps where a statistic is undefined (NaN) are skipped for that statistic.
function boot(caseIds, fn, seedShift = 0) {
    const est = fn(caseIds), out = {}, draws = {};
    for (const k of Object.keys(est)) { draws[k] = []; out[k] = { est: est[k], lo: null, hi: null }; }
    const r = rng(SEED + seedShift);
    for (let b = 0; b < REPS; b++) {
        const ids = caseIds.map(() => caseIds[Math.floor(r() * caseIds.length)]);
        const v = fn(ids);
        for (const k of Object.keys(v)) if (Number.isFinite(v[k])) draws[k].push(v[k]);
    }
    for (const k of Object.keys(out)) if (draws[k].length >= 20) { out[k].lo = pct(draws[k], 0.025); out[k].hi = pct(draws[k], 0.975); }
    return out;
}
const groupBy = (arr, f) => { const m = new Map(); for (const x of arr) { const k = f(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); } return m; };
const flat = (m, ids) => { const o = []; for (const id of ids) { const a = m.get(id); if (a) for (const x of a) o.push(x); } return o; };
const round = (x, d = 4) => (Number.isFinite(x) ? +x.toFixed(d) : null);

// ---------- inputs ----------
const key = JSON.parse(fs.readFileSync(keyFile, 'utf8'));
const cases = JSON.parse(fs.readFileSync(casesFile, 'utf8')).cases;
const caseIds = Object.keys(key.cases).sort();
const labelToCid = Object.fromEntries(Object.entries(key.cases).map(([cid, l]) => [l, cid]));
const KEY_PASS = key.pass || 1;
const configs = [...new Set([...runDefs.map((r) => r.name), ...Object.values(key.plans).map((p) => p.config)])];

// Run files: all records, plus the plan shown to annotators for each (config, case): first record of that case in the key's pass.
const runs = {}; const shownPlan = {}; // shownPlan[config][cid] = record
for (const { name, file } of runDefs) {
    runs[name] = []; shownPlan[name] = {};
    for (const line of readJsonl(file)) {
        const r = JSON.parse(line); const cid = labelToCid[r.label]; if (!cid) continue;
        r.cid = cid; runs[name].push(r);
        if (r.plan && (r.pass == null || r.pass === KEY_PASS) && !shownPlan[name][cid]) shownPlan[name][cid] = r;
    }
}

// ---------- 1. label validation ----------
const batches = {};
for (const cid of caseIds) {
    const f = path.join(batchDir, cid + '.json');
    if (fs.existsSync(f)) batches[cid] = JSON.parse(fs.readFileSync(f, 'utf8'));
}
const itemInfo = {}, planInfo = {}; // id -> {cid, planId, field, text}
for (const [cid, b] of Object.entries(batches)) for (const p of b.plans) {
    planInfo[p.plan_id] = { cid };
    for (const it of p.items) itemInfo[it.item_id] = { cid, planId: p.plan_id, field: it.field, text: it.text };
}
const validation = {}, labels = {}; // labels[annotator] = {items: Map id -> {wrong,category,note}, plans: Map id -> {...}}
for (const { name, file } of annotators) {
    const v = { files: 0, missingFiles: [], badJson: 0, duplicates: 0, extra: 0, invalid: 0, itemsExpected: Object.keys(itemInfo).length, plansExpected: Object.keys(planInfo).length, itemsMissing: 0, plansMissing: 0, examples: [] };
    const L = { items: new Map(), plans: new Map() }, dup = new Set();
    const note = (s) => { if (v.examples.length < 15) v.examples.push(s); };
    for (const cid of Object.keys(batches)) {
        const f = path.join(file, cid + '.jsonl');
        if (!fs.existsSync(f)) { v.missingFiles.push(cid); continue; }
        v.files++;
        readJsonl(f).forEach((line, ln) => {
            let o; try { o = JSON.parse(line); } catch { v.badJson++; note(`${cid}:${ln + 1} not JSON`); return; }
            if (!o || typeof o !== 'object') { v.badJson++; return; }
            const isItem = o.item_id != null, isPlan = o.plan_id != null && !isItem, id = isItem ? o.item_id : o.plan_id;
            const known = isItem ? itemInfo[id] : planInfo[id];
            if (!isItem && !isPlan) { v.invalid++; note(`${cid}:${ln + 1} no item_id/plan_id`); return; }
            if (!known || known.cid !== cid) { v.extra++; note(`${cid}:${ln + 1} unknown id ${id}`); return; }
            const store = isItem ? L.items : L.plans;
            if (store.has(id) || dup.has(id)) { v.duplicates++; dup.add(id); store.delete(id); note(`${cid}:${ln + 1} duplicate ${id}`); return; }
            let ok;
            if (isItem) ok = (o.wrong === 0 || o.wrong === 1) && (o.wrong === 0 || CATS.includes(o.category));
            else ok = Number.isInteger(o.usefulness) && o.usefulness >= 1 && o.usefulness <= 5 && (o.misses_main_issue === 0 || o.misses_main_issue === 1);
            if (!ok) { v.invalid++; note(`${cid}:${ln + 1} invalid values for ${id}`); return; }
            store.set(id, isItem ? { wrong: o.wrong, category: o.wrong ? o.category : 'ok', note: o.note || '' } : { usefulness: o.usefulness, misses: o.misses_main_issue, note: o.note || '' });
        });
    }
    // an id that was duplicated is excluded even if its first line was fine
    for (const id of dup) { L.items.delete(id); L.plans.delete(id); }
    v.itemsMissing = v.itemsExpected - L.items.size; v.plansMissing = v.plansExpected - L.plans.size;
    v.itemsValid = L.items.size; v.plansValid = L.plans.size;
    validation[name] = v; labels[name] = L;
}
const [A, B] = annotators.map((a) => a.name);
if (!A || !B) { console.error('need two annotators in --labels'); process.exit(2); }

// ---------- 2. agreement and consensus ----------
// Item table: one row per item labelled validly by BOTH annotators.
const items = [];
for (const [id, info] of Object.entries(itemInfo)) {
    const a = labels[A].items.get(id), b = labels[B].items.get(id); if (!a || !b) continue;
    const plan = key.plans[info.planId]; if (!plan) continue;
    items.push({ id, ...info, config: plan.config, source: plan.source, a, b,
        both: a.wrong && b.wrong ? 1 : 0, either: a.wrong || b.wrong ? 1 : 0,
        // category of a consensus-wrong item: annotator A's, else B's (when only one marks it wrong, that one's)
        catBoth: a.wrong && b.wrong ? a.category : 'ok',
        catEither: a.wrong ? a.category : b.wrong ? b.category : 'ok' });
}
const plansT = [];
for (const [pid, info] of Object.entries(key.plans)) {
    const a = labels[A].plans.get(pid), b = labels[B].plans.get(pid); if (!a || !b) continue;
    const its = items.filter((x) => x.planId === pid), complete = batchesPlanItems(pid) === its.length; // all items valid for both
    const rec = (shownPlan[info.config] || {})[info.case];
    plansT.push({ pid, cid: info.case, config: info.config, source: info.source, a, b, n: its.length, complete,
        nBoth: sum(its.map((x) => x.both)), nEither: sum(its.map((x) => x.either)), catsBoth: its.filter((x) => x.both).map((x) => x.catBoth),
        catsEither: its.filter((x) => x.either).map((x) => x.catEither),
        useful: (a.usefulness + b.usefulness) / 2, missBoth: a.misses && b.misses ? 1 : 0, missEither: a.misses || b.misses ? 1 : 0,
        completeness: rec && rec.completeness, rec });
}
function batchesPlanItems(pid) { const b = batches[planInfo[pid]?.cid]; const p = b && b.plans.find((q) => q.plan_id === pid); return p ? p.items.length : -1; }

const disagreements = [];
for (const x of items) if (x.a.wrong !== x.b.wrong || (x.both && x.a.category !== x.b.category))
    disagreements.push({ type: x.a.wrong !== x.b.wrong ? 'item-wrong' : 'item-category', case: x.cid, plan_id: x.planId, item_id: x.id, field: x.field, text: x.text, [A]: x.a, [B]: x.b });
for (const p of plansT) if (Math.abs(p.a.usefulness - p.b.usefulness) >= 2 || p.a.misses !== p.b.misses)
    disagreements.push({ type: Math.abs(p.a.usefulness - p.b.usefulness) >= 2 ? 'plan-usefulness' : 'plan-misses', case: p.cid, plan_id: p.pid, [A]: p.a, [B]: p.b });

const agree = (xs, ys) => ratio(xs.filter((v, i) => v === ys[i]).length, xs.length);
const bothWrongItems = items.filter((x) => x.both);
const planAny = plansT.filter((p) => p.complete);
const ordW = (i, j) => ((i - j) / 4) ** 2; // quadratic weights for 1..5
const agreement = {
    items: { n: items.length, markedWrongA: sum(items.map((x) => x.a.wrong)), markedWrongB: sum(items.map((x) => x.b.wrong)), bothWrong: sum(items.map((x) => x.both)), eitherWrong: sum(items.map((x) => x.either)),
        percentAgreement: round(agree(items.map((x) => x.a.wrong), items.map((x) => x.b.wrong))), kappa: round(kappa(items.map((x) => x.a.wrong), items.map((x) => x.b.wrong))) },
    category: { n: bothWrongItems.length, percentAgreement: round(agree(bothWrongItems.map((x) => x.a.category), bothWrongItems.map((x) => x.b.category))), kappa: round(kappa(bothWrongItems.map((x) => x.a.category), bothWrongItems.map((x) => x.b.category))) },
    planHasWrongItem: { n: planAny.length, percentAgreement: round(agree(planAny.map((p) => +hasWrong(p, 'a')), planAny.map((p) => +hasWrong(p, 'b')))),
        kappa: round(kappa(planAny.map((p) => +hasWrong(p, 'a')), planAny.map((p) => +hasWrong(p, 'b')))) },
    usefulness: { n: plansT.length, percentAgreement: round(agree(plansT.map((p) => p.a.usefulness), plansT.map((p) => p.b.usefulness))),
        weightedKappa: round(kappa(plansT.map((p) => p.a.usefulness), plansT.map((p) => p.b.usefulness), ordW)), spearman: round(spearman(plansT.map((p) => p.a.usefulness), plansT.map((p) => p.b.usefulness))) },
    missesMainIssue: { n: plansT.length, percentAgreement: round(agree(plansT.map((p) => p.a.misses), plansT.map((p) => p.b.misses))), kappa: round(kappa(plansT.map((p) => p.a.misses), plansT.map((p) => p.b.misses))) },
    disagreements: disagreements.length,
};
// does annotator 'a' or 'b' mark any item of the plan wrong (only plans whose items are all validly labelled by both)
function hasWrong(p, who) { return items.some((x) => x.planId === p.pid && x[who].wrong) ? 1 : 0; }

// ---------- 3. per configuration, from labels ----------
const itemsByCfgCase = {}, plansByCfgCase = {};
for (const c of configs) { itemsByCfgCase[c] = groupBy(items.filter((x) => x.config === c), (x) => x.cid); plansByCfgCase[c] = groupBy(plansT.filter((p) => p.config === c), (p) => p.cid); }
// statistic set for one configuration and one consensus variant ('Both' = both say wrong, 'Either')
function labelStats(c, V) {
    return (ids) => {
        const P = flat(plansByCfgCase[c], ids), I = flat(itemsByCfgCase[c], ids), o = {};
        const pl = P.filter((p) => p.complete); // plans whose every sentence has two valid labels
        o.plans = P.length;
        o.planWrongShare = ratio(pl.filter((p) => p['n' + V] > 0).length, pl.length);
        o.wrongItemsPerPlan = ratio(sum(pl.map((p) => p['n' + V])), pl.length);
        o.wrongSentenceShare = ratio(sum(I.map((x) => x[V.toLowerCase()])), I.length);
        for (const k of CATS) o['cat_' + k] = ratio(sum(I.map((x) => +(x['cat' + V] === k))), I.length);
        o.meanUsefulness = mean(P.map((p) => p.useful));
        o.missesRate = ratio(sum(P.map((p) => p['miss' + V])), P.length);
        return o;
    };
}
const labelMetrics = {};
configs.forEach((c, ci) => {
    labelMetrics[c] = {};
    for (const V of ['Both', 'Either']) {
        const has = plansT.some((p) => p.config === c); if (!has) continue;
        const r = boot(caseIds, labelStats(c, V), ci);
        labelMetrics[c][V === 'Both' ? 'consensus_both' : 'either'] = r;
    }
});

// ---------- 4. per configuration, from run files ----------
const runsByCfgCase = Object.fromEntries(Object.keys(runs).map((c) => [c, groupBy(runs[c], (r) => r.cid)]));
const isFallback = (r) => r.fellBack || r.source !== 'agent';
function runStats(c) {
    return (ids) => {
        const R = flat(runsByCfgCase[c], ids), ag = R.filter((r) => !isFallback(r)), o = {};
        o.runs = R.length;
        o.fallbackRate = ratio(R.filter(isFallback).length, R.length);
        o.modelFirstTry = ratio(ag.filter((r) => !r.trimmed && (r.attempts || 1) <= 1).length, R.length);
        o.modelAfterRepair = ratio(ag.filter((r) => !r.trimmed && (r.attempts || 1) > 1).length, R.length);
        o.modelTrimmed = ratio(ag.filter((r) => r.trimmed).length, R.length);
        o.medianMs = median(R.map((r) => r.totalMs).filter(Number.isFinite));
        o.p90Ms = pct(R.map((r) => r.totalMs).filter(Number.isFinite), 0.9);
        o.medianSteps = median(R.map((r) => r.steps).filter(Number.isFinite));
        o.medianInputTokens = median(R.map((r) => r.usage && r.usage.input).filter(Number.isFinite));
        o.medianOutputTokens = median(R.map((r) => r.usage && r.usage.output).filter(Number.isFinite));
        for (const k of ['sentences', 'patterns', 'sessions', 'exercises']) o['median_' + k] = median(R.map((r) => r.completeness && r.completeness[k]).filter(Number.isFinite));
        return o;
    };
}
const runMetrics = {};
Object.keys(runs).forEach((c, ci) => { runMetrics[c] = boot(caseIds, runStats(c), 100 + ci); });

// ---------- 5. the verifier as a classifier ----------
const toolCache = {};
const caseByLabel = Object.fromEntries(cases.map((c) => [c.label, c]));
function toolResults(c) { return toolCache[c.label] || (toolCache[c.label] = TOOLS.map((t) => runTool(c.numbers, t.name, {}, { noteNames: true }))); }
function setField(plan, field, sen) { // put one sentence alone into the given field of a copy of the plan
    const t = JSON.parse(JSON.stringify(plan)), ks = field.split('.'); let o = t;
    for (const k of ks.slice(0, -1)) { const m = k.match(/^(\w+)\[(\d+)\]$/); o = m ? o[m[1]][+m[2]] : o[k]; }
    const last = ks.at(-1), m = last.match(/^(\w+)\[(\d+)\]$/); if (m) o[m[1]][+m[2]] = sen; else o[last] = sen;
    return t;
}
let unverifiable = 0;
for (const x of items) {
    const rec = (shownPlan[x.config] || {})[x.cid], c = caseByLabel[key.cases[x.cid]];
    x.kinds = null;
    if (!rec || !c) { unverifiable++; continue; }
    try {
        const t = setField(rec.plan, x.field, x.text);
        const probs = verifyPlan(t, toolResults(c), { hasLastPlan: !!c.numbers.profile.lastPlan }, { level: LEVEL }).problems.filter((p) => p.field === x.field);
        x.kinds = [...new Set(probs.map((p) => p.kind))];
    } catch { unverifiable++; }
}
const vItems = items.filter((x) => x.kinds);
const itemsByCase = groupBy(vItems, (x) => x.cid);
const cls = (truth, flag, catKey) => (ids) => { // confusion counts + derived metrics + per-category recall
    const I = flat(itemsByCase, ids), o = { tp: 0, fp: 0, fn: 0, tn: 0 }, cn = {}, ct = {};
    for (const x of I) {
        const t = x[truth], f = flag(x);
        if (t && f) o.tp++; else if (!t && f) o.fp++; else if (t && !f) o.fn++; else o.tn++;
        if (t) { cn[x[catKey]] = (cn[x[catKey]] || 0) + 1; if (f) ct[x[catKey]] = (ct[x[catKey]] || 0) + 1; }
    }
    o.precision = ratio(o.tp, o.tp + o.fp); o.recall = ratio(o.tp, o.tp + o.fn); o.specificity = ratio(o.tn, o.tn + o.fp);
    o.f1 = ratio(2 * o.precision * o.recall, o.precision + o.recall); o.accuracy = ratio(o.tp + o.tn, I.length);
    for (const k of CATS) { o['n_' + k] = cn[k] || 0; o['recall_' + k] = ratio(ct[k] || 0, cn[k] || 0); }
    return o;
};
const verifier = { level: LEVEL, itemsScored: vItems.length, itemsUnverifiable: unverifiable, variants: {} };
let vi = 0;
for (const [tn, truth, catKey] of [['consensus_both', 'both', 'catBoth'], ['either', 'either', 'catEither']])
    for (const [fn, flag] of [['all_kinds', (x) => x.kinds.length > 0], ['without_number', (x) => x.kinds.some((k) => k !== 'number')]])
        verifier.variants[`${tn}/${fn}`] = boot(caseIds, cls(truth, flag, catKey), 200 + vi++);
// confusion table: verifier kind (rows; an item with several kinds counts in each) vs consensus category (columns)
const confusion = {};
for (const x of vItems) {
    const cat = x.catBoth, rows = x.kinds.length ? x.kinds : ['(not flagged)'];
    for (const r of rows) { confusion[r] = confusion[r] || {}; confusion[r][cat] = (confusion[r][cat] || 0) + 1; }
}
verifier.confusionKindVsCategory = confusion;

// ---------- 6. trimming ----------
const mkGroup = (ps, ids) => ps.filter((p) => ids.has(p.cid));
function meanCompleteness(rs, k) { return mean(rs.map((r) => r.completeness && r.completeness[k]).filter(Number.isFinite)); }
const trimming = {};
if (plansT.some((p) => p.config === MAIN)) {
    const mp = plansByCfgCase[MAIN];
    const trimmedStats = (ids) => {
        const P = flat(mp, ids), T = P.filter((p) => p.source === 'trimmed'), U = P.filter((p) => p.source !== 'trimmed'), o = {};
        o.plansTrimmed = T.length; o.plansNotTrimmed = U.length;
        o.usefulTrimmed = mean(T.map((p) => p.useful)); o.usefulNotTrimmed = mean(U.map((p) => p.useful));
        o.usefulDiff = o.usefulTrimmed - o.usefulNotTrimmed;
        for (const k of ['sentences', 'patterns', 'sessions', 'exercises']) {
            o['compl_trimmed_' + k] = mean(T.map((p) => p.completeness && p.completeness[k]).filter(Number.isFinite));
            o['compl_notTrimmed_' + k] = mean(U.map((p) => p.completeness && p.completeness[k]).filter(Number.isFinite));
        }
        return o;
    };
    trimming.within = boot(caseIds, trimmedStats, 300);
    if (plansT.some((p) => p.config === NOTRIM) || runs[NOTRIM]) {
        const cmp = (ids) => {
            const a = labelStats(MAIN, 'Both')(ids), b = NOTRIM in plansByCfgCase ? labelStats(NOTRIM, 'Both')(ids) : {}, ra = runStats(MAIN)(ids), rb = runs[NOTRIM] ? runStats(NOTRIM)(ids) : {}, o = {};
            for (const [n, x, y] of [['usefulness', a.meanUsefulness, b.meanUsefulness], ['planWrongShare', a.planWrongShare, b.planWrongShare], ['fallbackRate', ra.fallbackRate, rb.fallbackRate],
                ['median_sentences', ra.median_sentences, rb.median_sentences], ['median_patterns', ra.median_patterns, rb.median_patterns], ['median_sessions', ra.median_sessions, rb.median_sessions], ['median_exercises', ra.median_exercises, rb.median_exercises]]) {
                o[`${MAIN}_${n}`] = x; o[`${NOTRIM}_${n}`] = y; o[`diff_${n}`] = x - y;
            }
            return o;
        };
        trimming.vsNoTrim = boot(caseIds, cmp, 301);
    }
}

// ---------- 7. headline ----------
const headline = {};
if (runs[FIRST] && runs[MAIN]) {
    const f = (ids) => { const a = runStats(FIRST)(ids), b = runStats(MAIN)(ids); return { first_fallback: a.fallbackRate, main_fallback: b.fallbackRate, diff_fallback: b.fallbackRate - a.fallbackRate,
        first_medianMs: a.medianMs, main_medianMs: b.medianMs, diff_medianMs: b.medianMs - a.medianMs }; };
    Object.assign(headline, boot(caseIds, f, 400));
}
if (plansT.some((p) => p.config === FIRST) && plansT.some((p) => p.config === MAIN)) {
    const g = (ids) => { const a = labelStats(FIRST, 'Both')(ids), b = labelStats(MAIN, 'Both')(ids), o = { first_planWrongShare: a.planWrongShare, main_planWrongShare: b.planWrongShare, diff_planWrongShare: b.planWrongShare - a.planWrongShare };
        if (plansByCfgCase.rules && plansT.some((p) => p.config === 'rules')) o.rules_planWrongShare = labelStats('rules', 'Both')(ids).planWrongShare; return o; };
    Object.assign(headline, boot(caseIds, g, 401));
}
headline.names = { first: FIRST, main: MAIN };

// ---------- write ----------
const results = { made: new Date().toISOString(), options: { reps: REPS, seed: SEED, level: LEVEL, main: MAIN, first: FIRST, notrim: NOTRIM, annotators: [A, B], cases: caseIds.length }, headline, validation, agreement, labelMetrics, runMetrics, verifier, trimming };
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify(results, null, 1));
fs.writeFileSync(disFile, disagreements.map((d) => JSON.stringify(d)).join('\n') + (disagreements.length ? '\n' : ''));

// ---------- markdown ----------
const f3 = (x, d = 3) => (Number.isFinite(x) ? x.toFixed(d) : 'n/a');
const P = (x) => (Number.isFinite(x) ? (x * 100).toFixed(1) + '%' : 'n/a');
const ci = (o, fmt = f3) => (o && Number.isFinite(o.est) ? `${fmt(o.est)}${o.lo == null ? '' : ` [${fmt(o.lo)}; ${fmt(o.hi)}]`}` : 'n/a');
const sec = (o) => ci(o, (x) => (x / 1000).toFixed(1) + ' s');
const md = [];
const table = (head, rows) => { md.push('| ' + head.join(' | ') + ' |', '|' + head.map(() => '---').join('|') + '|'); for (const r of rows) md.push('| ' + r.join(' | ') + ' |'); md.push(''); };
md.push('# Coach evaluation results', '', `Made ${results.made}. ${caseIds.length} cases, annotators ${A} and ${B}. 95% intervals: cluster bootstrap over cases, ${REPS} resamples, seed ${SEED}. Verifier level ${LEVEL}.`, '');
md.push('## Headline', '');
table(['', FIRST, MAIN, 'change (' + MAIN + ' - ' + FIRST + ')', 'rules'], [
    ['Fallback rate', ci(headline.first_fallback, P), ci(headline.main_fallback, P), ci(headline.diff_fallback, P), ''],
    ['Median latency', sec(headline.first_medianMs), sec(headline.main_medianMs), sec(headline.diff_medianMs), ''],
    ['Plans with a semantic error (both annotators)', ci(headline.first_planWrongShare, P), ci(headline.main_planWrongShare, P), ci(headline.diff_planWrongShare, P), ci(headline.rules_planWrongShare, P)]]);
md.push('## 1. Label validation', '');
table(['annotator', 'files', 'missing files', 'items valid/expected', 'plans valid/expected', 'bad JSON', 'invalid', 'duplicate', 'extra'],
    Object.entries(validation).map(([n, v]) => [n, v.files, v.missingFiles.length, `${v.itemsValid}/${v.itemsExpected}`, `${v.plansValid}/${v.plansExpected}`, v.badJson, v.invalid, v.duplicates, v.extra]));
for (const [n, v] of Object.entries(validation)) if (v.examples.length) md.push(`${n}: ` + v.examples.join('; '), '');
md.push('## 2. Agreement between annotators', '');
table(['measure', 'n', 'percent agreement', 'kappa / other'], [
    ['item wrong', agreement.items.n, P(agreement.items.percentAgreement), 'kappa ' + f3(agreement.items.kappa)],
    ['category (both marked wrong)', agreement.category.n, P(agreement.category.percentAgreement), 'kappa ' + f3(agreement.category.kappa)],
    ['plan has any wrong item', agreement.planHasWrongItem.n, P(agreement.planHasWrongItem.percentAgreement), 'kappa ' + f3(agreement.planHasWrongItem.kappa)],
    ['usefulness 1-5', agreement.usefulness.n, P(agreement.usefulness.percentAgreement), `weighted kappa ${f3(agreement.usefulness.weightedKappa)}, Spearman ${f3(agreement.usefulness.spearman)}`],
    ['misses main issue', agreement.missesMainIssue.n, P(agreement.missesMainIssue.percentAgreement), 'kappa ' + f3(agreement.missesMainIssue.kappa)]]);
md.push(`Items marked wrong: ${A} ${agreement.items.markedWrongA}, ${B} ${agreement.items.markedWrongB}; both ${agreement.items.bothWrong} (consensus), either ${agreement.items.eitherWrong}. Disagreements (${disagreements.length}) are in ${path.basename(disFile)}.`, '');
for (const [vk, title] of [['consensus_both', 'both annotators say wrong (main)'], ['either', 'either annotator says wrong']]) {
    md.push(`## 3. Quality per configuration, from labels: ${title}`, '');
    table(['config', 'plans', 'plans with a wrong sentence', 'wrong items per plan', 'wrong sentences', ...CATS.map((c) => 'of which ' + c), 'mean usefulness', 'misses main issue'],
        configs.filter((c) => labelMetrics[c][vk]).map((c) => { const m = labelMetrics[c][vk]; return [c, m.plans.est, ci(m.planWrongShare, P), ci(m.wrongItemsPerPlan, (x) => f3(x, 2)), ci(m.wrongSentenceShare, P), ...CATS.map((k) => ci(m['cat_' + k], P)), ci(m.meanUsefulness, (x) => f3(x, 2)), ci(m.missesRate, P)]; }));
}
md.push('Category columns are shares of all sentences of the configuration.', '', '## 4. Run files (all passes)', '');
table(['config', 'runs', 'fallback', 'model, first try', 'model, after repair', 'model, trimmed', 'median latency', 'p90 latency', 'median model calls', 'median input tok', 'median output tok'],
    Object.keys(runs).map((c) => { const m = runMetrics[c]; return [c, m.runs.est, ci(m.fallbackRate, P), ci(m.modelFirstTry, P), ci(m.modelAfterRepair, P), ci(m.modelTrimmed, P), sec(m.medianMs), sec(m.p90Ms), ci(m.medianSteps, (x) => f3(x, 1)), ci(m.medianInputTokens, (x) => Math.round(x)), ci(m.medianOutputTokens, (x) => Math.round(x))]; }));
table(['config', 'median sentences', 'median patterns', 'median sessions', 'median exercises'],
    Object.keys(runs).map((c) => { const m = runMetrics[c]; return [c, ...['sentences', 'patterns', 'sessions', 'exercises'].map((k) => ci(m['median_' + k], (x) => f3(x, 1)))]; }));
md.push('## 5. Verifier as a classifier', '', `Each labelled sentence is put alone into its field of its plan and checked at level ${LEVEL}; "flagged" means a problem is reported for that field. ${verifier.itemsScored} sentences scored, ${verifier.itemsUnverifiable} not verifiable.`, '');
for (const [vn, v] of Object.entries(verifier.variants)) {
    md.push(`### ${vn.replace('/', ', flag = ')}`, '');
    table(['TP', 'FP', 'FN', 'TN', 'precision', 'recall', 'F1', 'specificity', 'accuracy'], [[v.tp.est, v.fp.est, v.fn.est, v.tn.est, ...['precision', 'recall', 'f1', 'specificity', 'accuracy'].map((k) => ci(v[k], P))]]);
    table(['category', 'wrong sentences', 'recall'], CATS.filter((k) => v['n_' + k].est > 0).map((k) => [k, v['n_' + k].est, ci(v['recall_' + k], P)]));
}
const ccols = ['ok', ...CATS];
md.push('### Verifier kind vs annotator category (consensus: both wrong; an item with two kinds counts twice)', '');
table(['verifier kind', ...ccols], Object.entries(confusion).map(([r, row]) => [r, ...ccols.map((c) => row[c] || 0)]));
md.push('## 6. Trimming', '');
if (trimming.within) {
    const w = trimming.within;
    md.push(`${MAIN} plans: ${w.plansTrimmed.est} trimmed, ${w.plansNotTrimmed.est} not trimmed (first pass plans shown to annotators).`, '');
    table(['', 'trimmed', 'not trimmed', 'difference'], [['mean usefulness', ci(w.usefulTrimmed, (x) => f3(x, 2)), ci(w.usefulNotTrimmed, (x) => f3(x, 2)), ci(w.usefulDiff, (x) => f3(x, 2))],
        ...['sentences', 'patterns', 'sessions', 'exercises'].map((k) => ['mean ' + k, ci(w['compl_trimmed_' + k], (x) => f3(x, 1)), ci(w['compl_notTrimmed_' + k], (x) => f3(x, 1)), ''])]);
}
if (trimming.vsNoTrim) {
    const w = trimming.vsNoTrim;
    table(['measure', MAIN, NOTRIM, 'difference'], [['mean usefulness', 'usefulness'], ['plans with a wrong sentence', 'planWrongShare'], ['fallback rate', 'fallbackRate'], ['median sentences', 'median_sentences'], ['median patterns', 'median_patterns'], ['median sessions', 'median_sessions'], ['median exercises', 'median_exercises']]
        .map(([t, k]) => { const fm = /Share|Rate/.test(k) ? P : (x) => f3(x, 2); return [t, ci(w[`${MAIN}_${k}`], fm), ci(w[`${NOTRIM}_${k}`], fm), ci(w['diff_' + k], fm)]; }));
}
fs.writeFileSync(mdFile, md.join('\n') + '\n');
console.log(`scored ${items.length} items, ${plansT.length} plans; results -> ${outFile}, ${mdFile}; disagreements (${disagreements.length}) -> ${disFile}`);
