'use strict';
// 40 held-out synthetic singers for the coach agent: built once, frozen, never used to tune the verifier.
// Deterministic: singer() from coach-singers.cjs (fixed-seed LCG) + our own mulberry32 below (seed TEST_SEED).
// singer() only knows a base spec; everything else (voice range, trends, body-map links, last plan,
// check-up, sessions per day) is applied here on top of its output, in the same stored shapes.
const { singer, SPECS, NOW } = require('./coach-singers.cjs');
const DAY = 86400000, TEST_SEED = 20261227;
let s = TEST_SEED;
const prng = () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const jit = (v, w) => v + (prng() - 0.5) * 2 * w;

// Extra keys: shift (midi offset: voice type), perDay (notes per practice day), trend {inTune, wobble}
// (change from oldest to newest note), link {f: depth|hrv|calm|warm, k: +1 helps / -1 hurts / 0 nothing},
// afterCents (added to distance from the note after the plan date), plan {metric, daysAgo, baseline}, checkup {hear, match, move}, drop (share of notes removed from the last 7 days).
const T = (id, desc, spec, extra = {}) => ({ id, desc, spec, ...extra });
const DEFS = [
    T('one-note', 'a single long note, nothing else', { notes: 1, span: 1, cents: -12, inTune: 4 }),
    T('two-notes-bass', 'two notes in a low bass range', { notes: 2, span: 2, cents: 15, inTune: 5 }, { shift: -14 }),
    T('seven-notes-soprano', 'seven notes, high soprano range, 1 short of the 8 the body map needs', { notes: 7, span: 5, cents: 3, inTune: 6, wobble: 14 }, { shift: 12 }),
    T('eight-notes-edge', 'exactly 8 notes: the body map just starts', { notes: 8, span: 6, cents: -6, inTune: 5, wobble: 16 }),
    T('only-songs-few', 'no long notes, 2 songs, little air trouble', { notes: 0, songs: 2, air: 0.1, span: 6 }),
    T('only-songs-airless', 'no long notes, 7 songs, most phrases run out of air', { notes: 0, songs: 7, air: 0.65, span: 12 }),
    T('only-games', 'no notes and no songs, only breathing games and calm-downs', { notes: 0, games: 6, calms: 3, span: 10 }),
    T('only-calm', 'only calm-down sessions, nothing sung', { notes: 0, calms: 5, span: 12 }),
    T('only-held-notes-dense', '60 held notes in 14 days, nothing else, 5 per day', { notes: 60, span: 14, cents: -4, inTune: 6, wobble: 13 }, { perDay: 5 }),
    T('dense-everything', 'dense: 50 notes, 10 songs, 6 games, 5 calm-downs', { notes: 50, span: 14, cents: 2, inTune: 6.5, wobble: 11, songs: 10, games: 6, calms: 5 }, { perDay: 4 }),
    T('sparse-old', '5 notes spread over 55 days, practice stopped long ago', { notes: 5, span: 55, cents: -18, inTune: 3.8, wobble: 20 }),
    T('sparse-month', '9 notes over 30 days with one song', { notes: 9, span: 30, cents: 10, inTune: 4.5, wobble: 17, songs: 1 }),
    T('beginner-week1', 'beginner, 6 notes in 3 days, high wobble, poor tuning', { notes: 6, span: 3, cents: -30, inTune: 2.2, wobble: 34, games: 1 }),
    T('beginner-checkup', 'beginner with a check-up (low hear/match level) and 5 notes', { notes: 5, span: 4, cents: -28, inTune: 2.5, wobble: 30 }, { checkup: { hear: 90, match: [-60, -45, 55, -70], move: [[70, 1], [95, 0], [80, 1]] } }),
    T('improving-hold', 'time in tune clearly improves week over week', { notes: 30, span: 14, cents: -6, inTune: 5, wobble: 14 }, { trend: { inTune: 3.5, wobble: 0 }, perDay: 3 }),
    T('worsening-hold', 'time in tune clearly worsens week over week', { notes: 30, span: 14, cents: -6, inTune: 7, wobble: 12 }, { trend: { inTune: -3.8, wobble: 0 }, perDay: 3 }),
    T('flat-steady', 'flat week over week, steady and in tune', { notes: 28, span: 14, cents: 1, inTune: 6.5, wobble: 9 }, { perDay: 3 }),
    T('flat-weak', 'flat week over week, weak and wobbly', { notes: 28, span: 14, cents: -20, inTune: 2.8, wobble: 33 }, { perDay: 2 }),
    T('wobble-improving', 'wobble falls from high to moderate, time in tune flat', { notes: 26, span: 14, cents: 0, inTune: 4.5, wobble: 30 }, { trend: { inTune: 0, wobble: -16 } }),
    T('wobble-worsening', 'wobble rises while pitch stays near the target', { notes: 26, span: 14, cents: 2, inTune: 5.5, wobble: 10 }, { trend: { inTune: 0, wobble: 22 } }),
    T('all-this-week', 'everything in the last 5 days, nothing the week before (no last-week baseline)', { notes: 18, span: 5, cents: -10, inTune: 4.5, wobble: 18, songs: 2 }),
    T('gap-this-week', 'active 8-14 days ago, silent in the last 7 days', { notes: 16, span: 14, cents: 6, inTune: 5.5, wobble: 13 }, { silentRecent: true }),
    T('bass-steady', 'bass voice, steady and slightly sharp', { notes: 24, span: 14, cents: 9, inTune: 6, wobble: 10 }, { shift: -13, perDay: 3 }),
    T('tenor-sharp-highs', 'tenor range, sharp on the high notes', { notes: 26, span: 14, cents: 2, inTune: 5, wobble: 15, hiDrop: 36 }, { shift: 5 }),
    T('soprano-flat-highs', 'soprano range, flat on the high notes', { notes: 26, span: 14, cents: 0, inTune: 4.5, wobble: 16, hiDrop: -34 }, { shift: 11 }),
    T('alto-sagger', 'alto range, pitch sags at the end of notes', { notes: 24, span: 14, cents: -3, inTune: 4, wobble: 14, sag: -38 }, { shift: -3 }),
    T('strong-but-wobbly', 'excellent tuning but very high wobble', { notes: 24, span: 14, cents: 1, inTune: 8, wobble: 42 }),
    T('weak-but-steady', 'very off the target but very steady (low wobble)', { notes: 24, span: 14, cents: -45, inTune: 2.5, wobble: 6 }),
    T('excellent', 'top level: long in tune, low wobble, on target, songs and calm', { notes: 32, span: 14, cents: 0, inTune: 9.5, wobble: 7, songs: 5, air: 0.05, calms: 3, games: 5 }, { perDay: 3 }),
    T('plan-better', 'previous plan on hold 9 days ago, time in tune rose after it', { notes: 26, span: 14, cents: -4, inTune: 4, wobble: 14 }, { trend: { inTune: 3.5, wobble: 0 }, plan: { metric: 'hold', daysAgo: 9, baseline: 3.2 } }),
    T('plan-worse', 'previous plan on pitch 8 days ago, distance from the note got worse', { notes: 26, span: 14, cents: 10, inTune: 5, wobble: 14 }, { trend: { inTune: -1, wobble: 0 }, plan: { metric: 'pitch', daysAgo: 8, baseline: 6 }, afterCents: 28 }),
    T('plan-same', 'previous plan on wobble 7 days ago, no measurable change', { notes: 24, span: 14, cents: -2, inTune: 5, wobble: 20 }, { plan: { metric: 'wobble', daysAgo: 7, baseline: 20 } }),
    T('plan-too-early', 'previous plan written today, too early to review', { notes: 16, span: 10, cents: -8, inTune: 4.5, wobble: 18 }, { plan: { metric: 'hold', daysAgo: 0, baseline: 4.5 } }),
    T('plan-breath', 'previous plan on running out of air, songs since then', { notes: 8, span: 14, cents: -5, inTune: 4.5, songs: 8, air: 0.3 }, { plan: { metric: 'breath', daysAgo: 10, baseline: 55 } }),
    T('link-depth-helps', 'deeper breath before the note lengthens time in tune (strong link)', { notes: 36, span: 14, cents: -3, inTune: 5, wobble: 13 }, { link: { f: 'depth', k: 1 }, perDay: 3 }),
    T('link-depth-hurts', 'deeper breath before the note shortens time in tune (strong, counter-intuitive)', { notes: 36, span: 14, cents: -3, inTune: 5, wobble: 13 }, { link: { f: 'depth', k: -1 }, perDay: 3 }),
    T('link-none', 'lots of notes with vitals, no body-map link at all (pure noise)', { notes: 40, span: 14, cents: 0, inTune: 5, wobble: 14 }, { link: { f: 'none', k: 0 }, perDay: 3 }),
    T('link-calm-helps', 'notes right after a calm-down stay in tune longer; calm results included', { notes: 34, span: 14, cents: -2, inTune: 4, wobble: 16, calms: 6 }, { link: { f: 'calm', k: 1 }, perDay: 3 }),
    T('link-hrv-hurts', 'higher HRV goes with shorter time in tune, no calm-downs', { notes: 34, span: 14, cents: 0, inTune: 5.5, wobble: 12 }, { link: { f: 'hrv', k: -1 }, perDay: 3 }),
    T('link-warm-helps', 'warmed-up notes (4th and later of the day) stay in tune longer', { notes: 36, span: 14, cents: 3, inTune: 4.5, wobble: 14 }, { link: { f: 'warm', k: 1 }, perDay: 6 }),
];
if (DEFS.length !== 40) throw new Error('need 40 singers, have ' + DEFS.length);

function build(d) {
    const data = singer(d.spec, NOW);
    // Our own jitter of the reported numbers, so the 40 are not clones of a base spec.
    const A = data.attempts;
    A.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    if (d.perDay) { // sessions: perDay notes a few minutes apart on each practice day, newest session = last 1-2 days ago
        const nDays = Math.ceil(A.length / d.perDay), span = d.spec.span ?? 14;
        A.forEach((a, i) => { const k = Math.floor(i / d.perDay), dayAgo = nDays === 1 ? 1 : (span - 0.5) * (1 - k / (nDays - 1)) + 0.5 * k / (nDays - 1) * 2; a.createdAt = new Date(NOW - dayAgo * DAY - 3 * 3600000 + (i % d.perDay) * 240000).toISOString(); });
    }
    const f = d.link, calmChecks = [];
    A.forEach((a, i) => {
        const p = a.result.pitch, age = (NOW - Date.parse(a.createdAt)) / DAY, span = d.spec.span ?? 14, fresh = Math.max(0, 1 - age / span);
        a.targetMidi += d.shift || 0; a.result.targetMidi = a.targetMidi;
        if (d.trend) { p.inTuneS = Math.max(0.3, p.inTuneS + d.trend.inTune * fresh); p.wobbleCents = Math.max(3, p.wobbleCents + d.trend.wobble * fresh); }
        p.inTuneS = Math.max(0.3, p.inTuneS * jit(1, 0.04)); p.wobbleCents = Math.max(3, p.wobbleCents * jit(1, 0.05));
        if (f) {
            const z = (prng() - 0.5) * 2;                      // -1..1
            if (f.f === 'depth') { a.result.breath.prepDepthX = 1.4 + z * 0.6; p.inTuneS = Math.max(0.3, p.inTuneS + f.k * z * 2.6); }
            else if (f.f === 'hrv') { a.vitals.rmssd = 40 + z * 18; p.inTuneS = Math.max(0.3, p.inTuneS + f.k * z * 2.6); }
            else if (f.f === 'calm') { const pd = d.perDay || 3, after = Math.floor(i / pd) % 2 === 0; if (after) { if (i % pd === 0) calmChecks.push({ kind: 'calm', at: new Date(Date.parse(a.createdAt) - 6 * 60000).toISOString(), snaps: { before: { pulse: jit(80, 4), br: jit(15, 1), eda: 0.012 }, during: { pulse: jit(73, 3), br: jit(6, 1), eda: 0.04 }, after: { pulse: jit(74, 3), br: jit(11, 1), eda: 0.02 } } }); p.inTuneS = Math.max(0.3, p.inTuneS + f.k * 2.8); } }
            else if (f.f === 'warm') { /* effect added below, once the order within the day is known */ }
            else if (f.f === 'none') { a.result.breath.prepDepthX = jit(1.4, 0.5); a.vitals.rmssd = jit(40, 14); }
        }
    });
    if (f?.f === 'warm') { const seen = new Map(); A.forEach((a) => { const dk = new Date(a.createdAt).toDateString(), k = seen.get(dk) || 0; seen.set(dk, k + 1); if (k >= 3) a.result.pitch.inTuneS += f.k * 2.6; }); }
    data.checks.push(...calmChecks);
    if (d.silentRecent) A.forEach((a, i) => { if (NOW - Date.parse(a.createdAt) < 7 * DAY) a.createdAt = new Date(NOW - (9 + (i % 5)) * DAY).toISOString(); });
    if (d.plan) {
        const at = new Date(NOW - d.plan.daysAgo * DAY - (d.plan.daysAgo ? 0 : 60000)).toISOString();
        data.coach = [{ at, baseline: d.plan.baseline, plan: { focus: { metric: d.plan.metric }, way: 0 } }];
        if (d.plan.daysAgo > 0) { // practice right after the plan date, measured by the review
            A.forEach((a, i) => { if (Date.parse(a.createdAt) < Date.parse(at) && i >= A.length - 6) a.createdAt = new Date(Date.parse(at) + (i + 1) * 3600000).toISOString(); });
        }
    }
    if (d.afterCents && data.coach) for (const a of A) if (Date.parse(a.createdAt) >= Date.parse(data.coach[0].at)) a.result.pitch.centsFromTarget += d.afterCents;
    if (d.checkup) data.checkups = [{ at: new Date(NOW - 2 * DAY).toISOString(), hear: { threshold: d.checkup.hear }, match: d.checkup.match.map((cents) => ({ cents })), move: [{ errs: d.checkup.move.map(([err, w]) => ({ err, dirWrong: !!w })) }] }];
    A.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    return data;
}

const TUNING = new Set(SPECS.map(([, sp]) => JSON.stringify(sp)));
const SINGERS = DEFS.map((d, i) => ({ label: `test:${String(i + 1).padStart(2, '0')}-${d.id}`, desc: d.desc, def: d }));
for (const g of SINGERS) if (TUNING.has(JSON.stringify(g.def.spec)) && !Object.keys(g.def).some((k) => !['id', 'desc', 'spec'].includes(k))) throw new Error(g.label + ' equals a tuning spec');
if (new Set(DEFS.map((d) => JSON.stringify([d.spec, d.shift, d.perDay, d.trend, d.link, d.plan, d.checkup, d.silentRecent]))).size !== 40) throw new Error('duplicate test specs');

/** [{label, desc, data}] built fresh in a fixed order, so the result is the same on every run. */
function makeAll() { s = TEST_SEED; return SINGERS.map((g) => ({ label: g.label, desc: g.desc, data: build(g.def) })); }
module.exports = { makeAll, SINGERS, NOW, TEST_SEED };
