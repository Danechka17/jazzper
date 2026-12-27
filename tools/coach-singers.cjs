'use strict';
// Synthetic singers for the coach agent: all numbers invented, in the shapes the app stores.
// Shared by tools/coach-batch.mjs (through a window) and tools/coach-cases.cjs (command line).
const DAY = 86400000, NOW = Date.parse('2026-12-27T18:00:00Z');
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const jit = (v, s) => v + (rnd() - 0.5) * 2 * s;
function singer(spec, now = NOW) {
    const attempts = [], songs = [], checks = [];
    const { notes = 24, span = 14, cents = 0, wobble = 12, inTune = 5, sag = 0, depth = 1.4, hiDrop = 0 } = spec;
    for (let i = 0; i < notes; i++) {
        const age = span * (1 - i / notes), midi = 52 + Math.round(rnd() * 14), hi = midi > 58 ? hiDrop : 0;
        const c = jit(cents, 8) + hi, t = new Date(now - age * DAY).toISOString();
        attempts.push({ id: `a${i}`, createdAt: t, targetMidi: midi, withCardio: true, vitals: { rmssd: jit(40, 10), edaAct: jit(0.02, 0.01) },
            result: { ok: true, targetMidi: midi, phraseS: jit(inTune + 3, 1.5), pitch: { inTuneS: Math.max(0.3, jit(inTune - Math.abs(c) / 25, 0.8)), centsFromTarget: c, wobbleCents: Math.max(3, jit(wobble, 5)), sagCents: sag ? jit(sag, 10) : jit(-5, 8), startCents: c, onNoteS: 2 }, breath: { prepDepthX: jit(depth, 0.4), prepDurationS: jit(3, 1), chestFallDuringX: jit(1, 0.4) }, pulse: { before: jit(78, 6) } } });
    }
    const ns = spec.songs ?? 0;
    for (let i = 0; i < ns; i++) songs.push({ id: `s${i}`, createdAt: new Date(now - (span - i) * DAY * 0.9).toISOString(), result: { ok: true, durS: 60, tuningCents: jit(25, 10), breathOk: 0.7, phrases: [...Array(8)].map(() => ({ lenS: 4, outOfAir: rnd() < (spec.air ?? 0.1), endSagCents: jit(-10, 15) })) } });
    for (let i = 0; i < (spec.games ?? 0); i++) checks.push({ kind: ['dandelion', 'sail', 'slide'][i % 3], at: new Date(now - (span - i * 2) * DAY).toISOString(), stars: 1 + (i % 3), rounds: [{ sec: jit(4, 1), stars: 2, steady: jit(0.7, 0.1) }, { sec: jit(4.5, 1), stars: 1, steady: jit(0.6, 0.1) }] });
    for (let i = 0; i < (spec.calms ?? 0); i++) checks.push({ kind: 'calm', at: new Date(now - (span - i * 3) * DAY).toISOString(), snaps: { before: { pulse: jit(82, 3), br: jit(16, 1), eda: 0.01 }, during: { pulse: jit(76, 3), br: jit(6, 1), eda: 0.05 }, after: { pulse: jit(77, 3), br: jit(12, 1), eda: 0.02 } } });
    return { attempts, songs, checks, checkups: [] };
}
const SPECS = [
    ['new', { notes: 0 }], ['flat', { cents: -38, inTune: 3.5, games: 4 }], ['sharp', { cents: 32, inTune: 4, games: 3, calms: 2 }],
    ['wobbler', { wobble: 38, inTune: 3, games: 4, calms: 3 }], ['sagger', { sag: -45, inTune: 3.2, cents: -8 }], ['air', { songs: 8, air: 0.5, cents: -5, inTune: 4.5, games: 3 }],
    ['rare', { notes: 4, span: 40, cents: -25, inTune: 3 }], ['highflat', { notes: 30, hiDrop: -42, cents: -4 }], ['steady', { notes: 30, cents: 4, inTune: 7, wobble: 9, songs: 6, calms: 4, games: 6 }],
];


module.exports = { singer, SPECS, NOW };
