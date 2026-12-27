'use strict';
// Summarises coach-agent batch runs (runs.jsonl from tools/coach-run.cjs) and, if given, the GPU power log.
//   node tools/coach-report.cjs runs.jsonl [--power power.csv] [--json]
const fs = require('fs');
const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
const rows = fs.readFileSync(process.argv[2], 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
const q = (xs, p) => { const a = xs.filter((x) => x != null).sort((x, y) => x - y); if (!a.length) return null; const i = (a.length - 1) * p, lo = Math.floor(i); return a[lo] + (a[Math.min(lo + 1, a.length - 1)] - a[lo]) * (i - lo); };
const r0 = (x) => (x == null ? null : Math.round(x));
const sum = (xs) => xs.reduce((a, b) => a + (b || 0), 0);

const ok = rows.filter((r) => !r.crashed);
const chats = ok.flatMap((r) => (r.chats || []).map((c, i) => ({ ...c, i, label: r.label })));
const byStep = {};
for (const c of chats) { const k = c.step.replace(/-\d+$/, (m) => (c.step.startsWith('gather') ? m : '')); (byStep[k] ||= []).push(c); }
const kinds = {};
for (const r of ok) for (const rej of r.rejections || []) for (const p of rej.problems) kinds[p.kind] = (kinds[p.kind] || 0) + 1;
const tools = {};
for (const r of ok) for (const t of r.toolCalls || []) tools[t.name] = (tools[t.name] || 0) + 1;

let energy = null;
if (arg('power')) {
    const pts = fs.readFileSync(arg('power'), 'utf8').trim().split('\n').map((l) => l.split(',').map((x) => x.trim())).filter((x) => x.length >= 2)
        .map(([ts, w, u, m]) => ({ t: Date.parse(ts.replace(/\//g, '-').replace(' ', 'T')), w: +w, u: +u, m: +m })).filter((p) => Number.isFinite(p.t) && Number.isFinite(p.w));
    const per = ok.map((r) => {
        const inRun = pts.filter((p) => p.t >= r.start && p.t <= r.end);
        if (inRun.length < 2) return null;
        let wh = 0; for (let i = 1; i < inRun.length; i++) wh += inRun[i - 1].w * (inRun[i].t - inRun[i - 1].t) / 3600000;
        return { wh, meanW: sum(inRun.map((p) => p.w)) / inRun.length, peakMemMiB: Math.max(...inRun.map((p) => p.m)) };
    }).filter(Boolean);
    const idle = pts.filter((p) => !ok.some((r) => p.t >= r.start - 2000 && p.t <= r.end + 2000)).map((p) => p.w);
    energy = { runsMeasured: per.length, whPerRunMedian: +(q(per.map((x) => x.wh), 0.5) || 0).toFixed(3), meanWattsDuringRuns: +(q(per.map((x) => x.meanW), 0.5) || 0).toFixed(1), idleWattsMedian: idle.length ? +q(idle, 0.5).toFixed(1) : null, peakVramMiB: Math.max(0, ...per.map((x) => x.peakMemMiB)) };
}

const report = {
    runs: rows.length, crashed: rows.length - ok.length, agentPlans: ok.filter((r) => r.source === 'agent').length, fellBack: ok.filter((r) => r.fellBack).length,
    failures: Object.fromEntries(Object.entries(ok.reduce((m, r) => (r.failure ? ((m[r.failure] = (m[r.failure] || 0) + 1), m) : m), {}))),
    acceptedFirstTry: ok.filter((r) => r.source === 'agent' && !(r.rejections || []).length).length, repaired: ok.filter((r) => r.source === 'agent' && (r.rejections || []).length).length,
    totalMs: { p50: r0(q(ok.map((r) => r.totalMs), 0.5)), p90: r0(q(ok.map((r) => r.totalMs), 0.9)), max: r0(Math.max(...ok.map((r) => r.totalMs))) },
    share: { model: +(sum(ok.map((r) => r.modelMs)) / sum(ok.map((r) => r.totalMs))).toFixed(4), tools: +(sum(ok.map((r) => r.toolMs)) / sum(ok.map((r) => r.totalMs))).toFixed(5), verify: +(sum(ok.map((r) => r.verifyMs)) / sum(ok.map((r) => r.totalMs))).toFixed(5) },
    stepsPerRun: { p50: q(ok.map((r) => r.steps), 0.5), max: Math.max(...ok.map((r) => r.steps)) },
    toolCallsPerRun: { p50: q(ok.map((r) => (r.toolCalls || []).length), 0.5), min: Math.min(...ok.map((r) => (r.toolCalls || []).length)), max: Math.max(...ok.map((r) => (r.toolCalls || []).length)) },
    duplicateCalls: sum(ok.map((r) => r.duplicateCalls)), unknownTools: sum(ok.map((r) => r.unknownTools)), badToolArgs: sum(ok.map((r) => r.badArgs)), noToolNudges: ok.filter((r) => r.noToolNudge).length,
    tokensPerRun: { inputP50: r0(q(ok.map((r) => r.usage.input), 0.5)), outputP50: r0(q(ok.map((r) => r.usage.output), 0.5)), cachedShare: +(sum(ok.map((r) => r.usage.cached)) / Math.max(1, sum(ok.map((r) => r.usage.input)))).toFixed(3) },
    tokensAll: { input: sum(ok.map((r) => r.usage.input)), output: sum(ok.map((r) => r.usage.output)), cached: sum(ok.map((r) => r.usage.cached)) },
    perStep: Object.fromEntries(Object.entries(byStep).sort().map(([k, cs]) => [k, { n: cs.length, msP50: r0(q(cs.map((c) => c.ms), 0.5)), ttftP50: r0(q(cs.map((c) => c.ttftMs), 0.5)), inputP50: r0(q(cs.map((c) => c.input), 0.5)), outputP50: r0(q(cs.map((c) => c.output), 0.5)), cachedP50: r0(q(cs.map((c) => c.cached), 0.5)), finish: [...new Set(cs.map((c) => c.finish))].join('/') }])),
    rejectionsByKind: kinds, toolUse: tools, energy,
    byLabel: Object.fromEntries([...new Set(ok.map((r) => r.label))].map((l) => { const rs = ok.filter((r) => r.label === l); return [l, { n: rs.length, agent: rs.filter((r) => r.source === 'agent').length, rejected: sum(rs.map((r) => (r.rejections || []).length)), msP50: r0(q(rs.map((r) => r.totalMs), 0.5)), tools: q(rs.map((r) => (r.toolCalls || []).length), 0.5) }]; })),
};
console.log(JSON.stringify(report, null, process.argv.includes('--json') ? 0 : 2));
