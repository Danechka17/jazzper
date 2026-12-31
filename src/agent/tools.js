'use strict';
// The coach agent's tools. Every tool is read-only and works on `numbers`, a compact copy of the
// singer's stored numbers made by extractNumbers(): no audio, no video, no raw signals, no names,
// no free text. The page builds `numbers` and the main process runs the tools over it.

const { digest, METRICS } = require('../coach');
const { median } = require('../profile');
const { midiName } = require('../pitch');

const DAY = 86400000;
const r1 = (v, d = 1) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(d));
const at = (x) => Date.parse(x.at || x.createdAt || 0) || 0;
const day = (t) => new Date(t).toISOString().slice(0, 10);

/** The numbers a coach may look at, from the stored data (the same data the page keeps). */
function extractNumbers(data, now = Date.now(), cap = 60) {
    const notes = (data.attempts || []).filter((a) => a.result?.ok && a.result.pitch).slice(-cap).map((a) => {
        const p = a.result.pitch, b = a.result.breath || {};
        return { t: at(a), target: a.targetMidi ?? null, inTuneS: r1(p.inTuneS), phraseS: r1(a.result.phraseS), cents: r1(p.centsFromTarget, 0), wobble: r1(p.wobbleCents, 0),
            prepDepthX: r1(b.prepDepthX), prepS: r1(b.prepDurationS), recoveryX: r1(b.recovery?.depthX), pulse: r1(a.vitals?.pulse ?? a.result.pulse?.bpm, 0) };
    });
    const songs = (data.songs || []).filter((s) => s.result?.ok).slice(-20).map((s) => {
        const ph = s.result.phrases || [];
        return { t: at(s), durS: r1(s.result.durS), phrases: ph.length, outOfAir: ph.filter((p) => p.outOfAir).length, tuningCents: r1(s.result.tuningCents, 0), breathOk: r1(s.result.breathOk, 2) };
    });
    const breathing = (data.checks || []).filter((c) => c.kind && c.kind !== 'calm').slice(-40).map((c) => {
        const rounds = c.rounds || [];
        return { t: at(c), kind: String(c.kind).slice(0, 20), stars: c.stars ?? null, rounds: rounds.length || null,
            medianSec: r1(median(rounds.map((x) => x.sec).filter((x) => x != null))), steady: r1(median(rounds.map((x) => x.steady).filter((x) => x != null)), 2) };
    });
    const calm = (data.checks || []).filter((c) => c.kind === 'calm' && c.snaps).slice(-12).map((c) => {
        const s = c.snaps, f = (k, d = 1) => ({ pulse: r1(s[k]?.pulse, 0), breathsPerMin: r1(s[k]?.br), eda: r1(s[k]?.eda, 3) });
        return { t: at(c), before: f('before'), during: f('during'), after: f('after') };
    });
    return { now, today: day(now), notes, songs, breathing, calm, profile: digest(data, now) };
}

const num = { type: 'integer', minimum: 1, maximum: 20 };
const TOOLS = [
    { name: 'get_voice_profile', description: 'The singer\'s voice profile: skill levels (hear, match, move, hold, breath), repeated habits, breathing and body links found so far.', parameters: { type: 'object', properties: {}, additionalProperties: false },
        run: (n) => ({ skills: n.profile.skills, habits: n.profile.habits, links: n.profile.bodyMap, experiments: n.profile.experiments, practice: n.profile.practice }) },
    { name: 'get_recent_long_notes', description: 'The most recent long held notes: how long they stayed in tune (inTuneS), how long the note lasted (phraseS), distance from the target note in cents, pitch wobble in cents, and the breath taken before it (prepDepthX = depth, prepS = seconds).', parameters: { type: 'object', properties: { count: num }, additionalProperties: false },
        run: (n, a) => ({ count: Math.min(n.notes.length, clampN(a.count, 8)), notes: n.notes.slice(-clampN(a.count, 8)).map((x) => ({ day: day(x.t), ...strip(x) })) }) },
    { name: 'get_recent_songs', description: 'The most recent songs: how many phrases ran out of air, tuning in cents, share of phrases with enough breath.', parameters: { type: 'object', properties: { count: num }, additionalProperties: false },
        run: (n, a) => ({ songs: n.songs.slice(-clampN(a.count, 5)).map((x) => ({ day: day(x.t), ...strip(x) })) }) },
    { name: 'get_breathing_test_results', description: 'Results of the breathing games and tests (dandelion, sail, belly or chest, slide, bird valley): stars, rounds, median seconds.', parameters: { type: 'object', properties: { count: num }, additionalProperties: false },
        run: (n, a) => ({ tests: n.breathing.slice(-clampN(a.count, 8)).map((x) => ({ day: day(x.t), ...strip(x) })), totalDone: n.breathing.length }) },
    { name: 'get_calm_down_results', description: 'Results of the calm-down sessions: pulse, breaths per minute and skin signal (eda) before, during and after.', parameters: { type: 'object', properties: { count: num }, additionalProperties: false },
        run: (n, a) => ({ sessions: n.calm.slice(-clampN(a.count, 4)).map((x) => ({ day: day(x.t), before: x.before, during: x.during, after: x.after })), totalDone: n.calm.length }) },
    { name: 'compare_this_week_with_last_week', description: 'The last 7 days against the 7 days before: number of long notes, songs and tests, and the median of time in tune, distance from the note and wobble.', parameters: { type: 'object', properties: {}, additionalProperties: false },
        run: (n) => {
            const end = n.now, mid = end - 7 * DAY, start = end - 14 * DAY;
            const part = (from, to) => {
                const ns = n.notes.filter((x) => x.t >= from && x.t < to), ss = n.songs.filter((x) => x.t >= from && x.t < to);
                return { longNotes: ns.length, songs: ss.length, tests: n.breathing.filter((x) => x.t >= from && x.t < to).length, calmDowns: n.calm.filter((x) => x.t >= from && x.t < to).length,
                    medianInTuneS: r1(median(ns.map((x) => x.inTuneS))), medianDistanceCents: r1(median(ns.filter((x) => x.cents != null && x.target != null).map((x) => Math.abs(x.cents))), 0), medianWobbleCents: r1(median(ns.map((x) => x.wobble)), 0) };
            };
            return { thisWeek: part(mid, end + 1), lastWeek: part(start, mid) };
        } },
    { name: 'get_last_plan_review', description: 'The previous coach plan, its focus, and the measured review: did the numbers it aimed at move (before, after, verdict).', parameters: { type: 'object', properties: {}, additionalProperties: false },
        run: (n) => ({ lastPlan: n.profile.lastPlan, metricsNow: Object.fromEntries(Object.entries(n.profile.metrics).map(([k, m]) => [k, { name: m.name, unit: m.unit, now: m.now }])) }) },
];
function clampN(v, d) { const x = Math.round(+v); return Number.isFinite(x) ? Math.max(1, Math.min(20, x)) : d; }
function strip(o) { const { t, ...rest } = o; return Object.fromEntries(Object.entries(rest).filter(([, v]) => v != null)); }

// v4: the traces showed "60 cents" where 60 was a note number (the target, as MIDI): a note is given
// by its name ("C4"), so no bare number in the answers can be mistaken for cents.
function named(o) {
    if (Array.isArray(o)) return o.map(named);
    if (!o || typeof o !== 'object') return o;
    const out = {};
    for (const [k, v] of Object.entries(o)) {
        if ((k === 'target' || k === 'targetMidi') && Number.isFinite(v)) out.note = midiName(v);
        else out[k] = named(v);
    }
    return out;
}
/** Runs one tool by name over `numbers`. Unknown names and bad arguments return {error}, never throw. */
function runTool(numbers, name, args = {}, opts = {}) {
    const t = TOOLS.find((x) => x.name === name);
    if (!t) return { error: `Unknown tool "${name}". Tools: ${TOOLS.map((x) => x.name).join(', ')}.` };
    try {
        const out = t.run(numbers, args && typeof args === 'object' ? args : {});
        return opts.noteNames ? named(out) : out;
    } catch (e) { return { error: String(e.message || e).slice(0, 120) }; }
}

module.exports = { TOOLS, runTool, extractNumbers, METRICS };
