'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { detectPitch, midiToHz } = require('../src/pitch');
const { analyseAttempt, calibrate } = require('../src/analysis');

test('YIN finds a 220 Hz tone within 1 cent', () => {
    const sr = 48000, n = 2048, f = 220;
    const x = new Float32Array(n);
    for (let i = 0; i < n; i++) x[i] = 0.3 * Math.sin(2 * Math.PI * f * i / sr) + 0.1 * Math.sin(2 * Math.PI * 2 * f * i / sr);
    const { f0 } = detectPitch(x, sr);
    assert.ok(Math.abs(1200 * Math.log2(f0 / f)) < 1, `got ${f0}`);
});

test('YIN returns null on silence', () => {
    assert.strictEqual(detectPitch(new Float32Array(2048), 48000).f0, null);
});

// Synthetic attempt: quiet breathing, deep inhale, A3 held 10 s, goes flat after 7 s.
function synth({ prepDepth = 3, flatAfter = 7000 } = {}) {
    const audio = [], chest = [], talking = [];
    const onset = 20000, offset = 30000, A3 = midiToHz(57);
    for (let t = 0; t <= 36000; t += 20) {
        const on = t >= onset && t <= offset;
        let f0 = null;
        if (on) {
            const cents = t - onset > flatAfter ? -40 : 3 * Math.sin(t / 150);
            f0 = A3 * Math.pow(2, cents / 1200);
        }
        audio.push({ t, f0, db: on ? (t - onset > 8000 ? -30 : -18) : -65 });
    }
    for (let t = 0; t <= 36000; t += 33) {
        let v = 0.5 * Math.sin(2 * Math.PI * t / 4000);           // quiet breath, p-p = 1
        if (t > onset - 2500 && t <= onset) v += prepDepth * (t - (onset - 2500)) / 2500 - 0;
        if (t > onset && t <= offset) v += prepDepth * (1 - (t - onset) / (offset - onset));
        if (t > offset && t < offset + 2000) v += 2 * Math.sin(Math.PI * (t - offset) / 2000);
        chest.push({ t, v });
        talking.push({ t, detected: t >= onset && t <= offset });
    }
    return { audio, chest, talking, pulse: [] };
}

test('calibration: tidal amplitude ~1 and inhale sign +1', () => {
    const { chest } = synth();
    const c = calibrate(chest, { quietFrom: 0, quietTo: 12000, inhalePromptAt: 17500 });
    assert.ok(c.tidalAmp > 0.7 && c.tidalAmp < 1.2, `tidal ${c.tidalAmp}`);
    assert.strictEqual(c.sign, 1);
    const flipped = calibrate(chest.map((p) => ({ t: p.t, v: -p.v })), { quietFrom: 0, quietTo: 12000, inhalePromptAt: 17500 });
    assert.strictEqual(flipped.sign, -1);
});

test('attempt metrics: phrase, target, drift, prep breath, level drop', () => {
    const att = synth();
    const r = analyseAttempt({ ...att, targetMidi: null }, { tidalAmp: 1, sign: 1 });
    assert.ok(r.ok);
    assert.ok(Math.abs(r.phraseS - 10) < 0.1, `phrase ${r.phraseS}`);
    assert.strictEqual(r.targetMidi, 57);
    assert.ok(r.pitch.driftAtS > 6.9 && r.pitch.driftAtS < 7.3, `drift ${r.pitch.driftAtS}`);
    assert.strictEqual(r.pitch.driftDir, 'flat');
    assert.ok(Math.abs(r.pitch.levelDropAtS - 8) < 0.4, `level ${r.pitch.levelDropAtS}`);
    assert.ok(r.breath.prepDepthX > 2.5 && r.breath.prepDepthX < 4.5, `prep ${r.breath.prepDepthX}`);
    assert.ok(r.breath.talkingShare > 0.95);
    assert.ok(r.breath.recovery.depthX > 1);
});

test('no drift when steady', () => {
    const r = analyseAttempt({ ...synth({ flatAfter: 1e9 }), targetMidi: 57 }, { tidalAmp: 1, sign: 1 });
    assert.strictEqual(r.pitch.driftAtS, null);
    assert.ok(r.pitch.wobbleCents < 5);
});

test('a quieter second half with a short glitch stays one phrase', () => {
    const audio = [];
    for (let t = 0; t <= 30000; t += 20) {
        const on = t >= 10000 && t <= 25000;
        const glitch = t > 15000 && t < 15350;
        audio.push({ t, f0: on && !glitch ? 220 : null, db: on ? (t > 15000 ? -48 : -25) : -70 });
    }
    const { findPhrase } = require('../src/analysis');
    const ph = findPhrase(audio);
    assert.ok(Math.abs((ph.offset - ph.onset) / 1000 - 15) < 0.1, JSON.stringify(ph));
});

test('inhales: counts breaths of a 4 s sine and sizes them', () => {
    const { inhales } = require('../src/analysis');
    const tr = [];
    for (let t = 0; t <= 20000; t += 33) tr.push({ t, v: 0.5 * Math.sin(2 * Math.PI * t / 4000) + t / 20000 });
    const c = inhales(tr, 0.2);
    assert.ok(c.length >= 4 && c.length <= 5, `count ${c.length}`);
    for (const x of c) assert.ok(Math.abs(x.amp - 1) < 0.25, `amp ${x.amp}`);
});

test('calibration quality flags a deep breath that is not deeper', () => {
    const tr = [];
    for (let t = 0; t <= 22000; t += 33) tr.push({ t, v: 0.5 * Math.sin(2 * Math.PI * t / 4000) });
    const c = calibrate(tr, { quietFrom: 2000, quietTo: 14000, inhalePromptAt: 14000 });
    assert.strictEqual(c.quality.ok, false);
    const tr2 = tr.map((p) => ({ t: p.t, v: p.v + (p.t > 14500 && p.t < 18000 ? 2.5 * Math.sin(Math.PI * (p.t - 14500) / 3500) : 0) }));
    const c2 = calibrate(tr2, { quietFrom: 2000, quietTo: 14000, inhalePromptAt: 14000 });
    assert.ok(c2.quality.ok, JSON.stringify(c2.quality));
    assert.ok(c2.quality.deepX > 2, `deepX ${c2.quality.deepX}`);
});

test('breath check separates small and deep breaths and sees a flat hold', () => {
    const { breathCheck } = require('../src/analysis');
    const tr = [];
    const ph = { quiet: [0, 10000], hold: [10000, 20000], small: [20000, 35000], deep: [35000, 55000] };
    for (let t = 0; t <= 55000; t += 33) {
        let v = 0;
        if (t < 10000) v = 0.5 * Math.sin(2 * Math.PI * t / 4000);
        else if (t < 20000) v = 0.02 * Math.sin(t / 100);
        else if (t < 35000) v = 0.3 * Math.sin(2 * Math.PI * t / 4000);
        else v = 1.5 * Math.sin(2 * Math.PI * t / 6000);
        tr.push({ t, v });
    }
    const r = breathCheck(tr, ph, { tidalAmp: 1, sign: 1 });
    assert.ok(r.holdX < 0.1, `hold ${r.holdX}`);
    assert.ok(r.ratio > 3, `ratio ${r.ratio}`);
    assert.ok(r.separated);
});

test('vibrato: finds 5.5 Hz, ±40 cents; none on a straight tone', () => {
    const { vibrato } = require('../src/analysis');
    const vib = [], flat = [];
    for (let t = 0; t <= 4000; t += 20) {
        vib.push({ t, v: 40 * Math.sin(2 * Math.PI * 5.5 * t / 1000) + 3 * Math.sin(t / 37) });
        flat.push({ t, v: 3 * Math.sin(t / 37) });
    }
    const v = vibrato(vib);
    assert.ok(v && Math.abs(v.rateHz - 5.5) < 0.6, JSON.stringify(v));
    assert.ok(Math.abs(v.extentCents - 40) < 8, JSON.stringify(v));
    assert.strictEqual(vibrato(flat), null);
});

test('octave errors are folded back and do not create drift', () => {
    const audio = [];
    for (let t = 0; t <= 12000; t += 20) {
        const on = t >= 2000 && t <= 10000;
        const oct = on && t > 5000 && t < 5600; // 0.6 s jumped an octave down
        audio.push({ t, f0: on ? (oct ? 110 : 220) : null, db: on ? -20 : -70 });
    }
    const r = analyseAttempt({ audio, chest: [], pulse: [], targetMidi: 57 }, null);
    assert.strictEqual(r.pitch.driftAtS, null);
    assert.ok(Math.abs(r.pitch.centsFromTarget) < 5);
});

test('prep inhale: breathed in 2 s early and waited -> found, with lead time', () => {
    const audio = [], chest = [];
    for (let t = 0; t <= 16000; t += 20) {
        const on = t >= 6000 && t <= 12000;
        audio.push({ t, f0: on ? 220 : null, db: on ? -20 : -70 });
    }
    for (let t = 0; t <= 16000; t += 33) {
        // quiet breathing, then a 3x inhale ending 2 s before note-on, held, then slow exhale
        let v = 0.5 * Math.sin(2 * Math.PI * t / 4000);
        if (t > 2500 && t <= 4000) v = 3 * (t - 2500) / 1500;
        else if (t > 4000 && t <= 6000) v = 3;
        else if (t > 6000) v = 3 - (t - 6000) / 2000;
        chest.push({ t, v });
    }
    const r = analyseAttempt({ audio, chest, pulse: [], targetMidi: 57 }, { tidalAmp: 1, sign: 1 });
    assert.ok(r.breath.prepClear);
    assert.ok(r.breath.prepDepthX > 2.5 && r.breath.prepDepthX < 3.6, JSON.stringify(r.breath));
    assert.ok(r.breath.prepPeakBeforeS > 0.5, JSON.stringify(r.breath));
});

test('belly/chest test separates belly-led from chest-led phases', () => {
    const { bellyChest } = require('../src/analysis');
    const chest = [], abd = [], phases = {};
    const plan = [['normal', 1, 1], ['belly1', 0.3, 2], ['chest1', 2, 0.4], ['belly2', 0.3, 2], ['chest2', 2, 0.4]];
    let t0 = 0;
    for (const [k, c, a] of plan) {
        phases[k] = [t0, t0 + 25000];
        for (let t = t0; t < t0 + 25000; t += 33) {
            const s = Math.sin(2 * Math.PI * t / 5000);
            chest.push({ t, v: c * s }); abd.push({ t, v: a * s });
        }
        t0 += 25000;
    }
    const r = bellyChest(chest, abd, phases);
    assert.ok(r.separated, JSON.stringify(r));
    assert.ok(r.bellyPhaseRatio > 4 && r.chestPhaseRatio < 0.3, JSON.stringify(r));
});

// ---- camera measurement verdict
{
    const { measureQuality } = require('../src/analysis');
    const chest = (vFn = () => 0, sFn = () => true) => Array.from({ length: 600 }, (_, i) => ({ t: i * 33, v: vFn(i * 33), s: sFn(i * 33) }));
    const on = 10000, off = 18000, calib = { tidalAmp: 1 };
    test('verdict: good framing, no jumps = measured', () => {
        const q = measureQuality({ chest: chest(), valid: [{ t: 0, name: 'Ok' }] }, on, off, calib);
        assert.equal(q.status, 'ok');
    });
    test('verdict: SDK confidence dropping while singing alone does not flag the note', () => {
        const q = measureQuality({ chest: chest(() => 0, (t) => t < 8000), valid: [{ t: 0, name: 'Ok' }] }, on, off, calib);
        assert.equal(q.status, 'ok');
    });
    test('verdict: moving before the note = not measured, reason motion', () => {
        const q = measureQuality({ chest: chest(), valid: [{ t: 0, name: 'Ok' }, { t: 6000, name: 'ExcessiveMotion' }, { t: 10000, name: 'Ok' }] }, on, off, calib);
        assert.equal(q.status, 'none'); assert.equal(q.reason, 'ExcessiveMotion'); assert.equal(q.where, 'before');
    });
    test('verdict: a brief framing problem before the note = partly measured', () => {
        const q = measureQuality({ chest: chest(), valid: [{ t: 0, name: 'Ok' }, { t: 8000, name: 'FaceTooHigh' }, { t: 8500, name: 'Ok' }] }, on, off, calib);
        assert.equal(q.status, 'partial'); assert.equal(q.reason, 'FaceTooHigh');
    });
    test('verdict: a huge swing of the chest trace before the note = movement, even without framing data', () => {
        const q = measureQuality({ chest: chest((t) => (t > 4000 && t < 5000 ? 20 : 0)) }, on, off, calib);
        assert.equal(q.status, 'none'); assert.equal(q.reason, 'TraceJump');
    });
    test('verdict: old recording without framing data = unknown', () => {
        const q = measureQuality({ chest: chest() }, on, off, calib);
        assert.equal(q.status, 'unknown');
    });
}

test('coordination: finds a 0.8 s belly lag on synthetic breathing', () => {
    const { coordination } = require('../src/analysis');
    const chest = [], belly = [];
    for (let t = 0; t <= 30000; t += 33) {
        chest.push({ t, v: Math.sin(2 * Math.PI * t / 5000) });
        belly.push({ t, v: 2 * Math.sin(2 * Math.PI * (t - 800) / 5000) });
    }
    const c = coordination(chest, belly, 4000, 26000);
    assert.ok(Math.abs(c.lagS - 0.8) < 0.05, `lag ${c.lagS}`);
    assert.ok(c.together > 0.95 && Math.abs(c.ratio - 2) < 0.1, JSON.stringify(c));
});

test('calm-down summary: settled when most markers point to calm', () => {
    const { calmSummary } = require('../src/analysis');
    const s = calmSummary({ pulse: 84, rmssd: 30, baevsky: 200, eda: 1 }, { pulse: 78, rmssd: 40, baevsky: 150, eda: 1.02 });
    assert.equal(s.calm, 3); assert.equal(s.measured, 4); assert.ok(s.settled);
    const n = calmSummary({ pulse: 80, rmssd: 30 }, { pulse: 81, rmssd: 31 });
    assert.equal(n.calm, 0); assert.ok(!n.settled);
    const m = calmSummary({ pulse: null }, { pulse: 70 });
    assert.equal(m.measured, 0);
});

test('inhale zone: from the breaths before the longest notes, robust to one odd breath', () => {
    const { inhaleZone, zoneVerdict } = require('../src/analysis');
    const mk = (i, len, x) => ({ id: 'a' + i, calib: { at: 1 }, result: { ok: true, phraseS: len, breath: { prepDepthX: x }, camera: { status: 'ok' } } });
    const atts = [mk(1, 7.0, 1.67), mk(2, 7.3, 1.18), mk(3, 6.4, 6.64), mk(4, 6.0, 1.61), mk(5, 5.9, 1.35), mk(6, 4.4, 1.71)];
    const z = inhaleZone(atts, 1);
    assert.ok(z.ready);
    assert.ok(z.lo > 1.1 && z.lo < 1.25 && z.hi > 2.1 && z.hi < 2.2, JSON.stringify(z));
    assert.equal(zoneVerdict(1.6, z), 'in');
    assert.equal(zoneVerdict(6.6, z), 'above');
    assert.equal(zoneVerdict(0.5, z), 'below');
    // other calibration or unmeasured inhales don't count
    const few = inhaleZone([...atts.slice(0, 3), { ...mk(9, 9, 2), calib: { at: 2 } }, { ...mk(8, 9, 2), result: { ...mk(8, 9, 2).result, camera: { status: 'none' } } }], 1);
    assert.ok(!few.ready); assert.equal(few.need, 2);
});

test('song mode: phrases, breath before each, tuning and out-of-air endings', () => {
    const { analyseSong } = require('../src/analysis');
    const audio = [], chest = [];
    // phrases (ms): [1000-4000], [4800-9000 ends flat + quiet], [9700-12000]; word breaks of 200 ms inside
    const ph = [[1000, 4000, false], [4800, 9000, true], [9700, 12000, false]];
    for (let t = 0; t <= 14000; t += 20) {
        const p = ph.find(([a, b]) => t >= a && t <= b);
        const wordBreak = p && (t - p[0]) % 1500 > 1300;
        let f0 = null, db = -70;
        if (p && !wordBreak) {
            const note = 57 + Math.floor((t - p[0]) / 750) % 3; // A3, A#3, B3 steps
            let cents = 8;
            if (p[2] && t > p[1] - 1200) { cents = 8 - 40 * (t - (p[1] - 1200)) / 1200; }
            f0 = 440 * Math.pow(2, (note + cents / 100 - 69) / 12);
            db = p[2] && t > p[1] - 500 ? -32 : -20;
        }
        audio.push({ t, f0, db });
    }
    // chest: rise of 2 units in each gap before a phrase, fall while singing
    const rises = [[200, 1000, 2], [4000, 4800, 1], [9000, 9700, 2.5]];
    let v = 0;
    for (let t = 0; t <= 14000; t += 33) {
        const r = rises.find(([a, b]) => t >= a && t <= b);
        if (r) v += r[2] * 33 / (r[1] - r[0]); else v -= 0.0002 * 33;
        chest.push({ t, v });
    }
    const s = analyseSong({ audio, chest, valid: [{ t: -10000, name: 'Ok' }] }, { tidalAmp: 1, sign: 1 });
    assert.ok(s.ok);
    assert.equal(s.phrases.length, 3);
    assert.ok(Math.abs(s.phrases[0].breathX - 2) < 0.3, String(s.phrases[0].breathX));
    assert.ok(Math.abs(s.phrases[1].breathX - 1) < 0.3, String(s.phrases[1].breathX));
    // a fading end alone is only a shown sign now (live: it was not where the singer ran short)
    assert.deepEqual(s.outOfAir, []);
    assert.ok(s.phrases[1].signs.includes('voice faded'));
    assert.ok(s.tuningCents > 3 && s.tuningCents < 15, String(s.tuningCents));
    // marks: pressed during phrase 2 and 1 s after phrase 3 -> phrases 2 and 3
    const sm = analyseSong({ audio, chest, valid: [{ t: -10000, name: 'Ok' }], marks: [8500, 13000] }, { tidalAmp: 1, sign: 1 });
    assert.deepEqual(sm.marked, [2, 3]);
    assert.ok(sm.hasMarks && !s.hasMarks);
    assert.ok(Array.isArray(sm.phrases[0].signs));
});

test('personal experiment: difference with a bootstrap range; balanced random block order', () => {
    const { compareConditions, blockPlan } = require('../src/analysis');
    const clear = compareConditions([10, 11, 10.5, 11.2], [8, 8.5, 7.9, 8.4]);
    assert.ok(clear.ok && clear.clear && clear.lo > 1 && clear.diff > 2.3 && clear.diff < 2.6, JSON.stringify(clear));
    const unclear = compareConditions([10, 7, 12, 8], [9, 11, 8, 10]);
    assert.ok(unclear.ok && !unclear.clear && unclear.lo < 0 && unclear.hi > 0);
    assert.deepEqual(compareConditions([10], [9, 8]), { ok: false, nA: 1, nB: 2 });
    // deterministic
    assert.equal(JSON.stringify(compareConditions([1, 2, 3], [2, 3, 4])), JSON.stringify(compareConditions([1, 2, 3], [2, 3, 4])));
    for (let i = 0; i < 50; i++) {
        const p = blockPlan(4);
        assert.equal(p.filter((c) => c === 'A').length, 2);
        assert.ok(!/AAA|BBB/.test(p.join('')));
    }
});

test('note end: room noise after the voice is trimmed; a voice break is ignored for the sag', () => {
    const { findPhrase, pitchMetrics } = require('../src/analysis');
    const hz = (midi, cents = 0) => 440 * Math.pow(2, (midi + cents / 100 - 69) / 12);
    // 1-9 s: F4 at -30 dB; 9-10.2 s: "pitch" 2.3 octaves down at -46 dB (noise above the gate)
    const noisy = [];
    for (let t = 0; t <= 11000; t += 20) {
        if (t >= 1000 && t < 9000) noisy.push({ t, f0: hz(65, -20), db: -30 });
        else if (t >= 9000 && t < 10200) noisy.push({ t, f0: hz(65 - 28), db: -46 });
        else noisy.push({ t, f0: null, db: -70 });
    }
    const ph = findPhrase(noisy);
    assert.ok(Math.abs(ph.offset - 9000) < 100, String(ph.offset));
    // 1-9 s steady; the last 0.6 s cracks 5 semitones down at full level
    const crack = [];
    for (let t = 0; t <= 10000; t += 20) {
        if (t >= 1000 && t < 8400) crack.push({ t, f0: hz(65), db: -30 });
        else if (t >= 8400 && t < 9000) crack.push({ t, f0: hz(60), db: -31 });
        else crack.push({ t, f0: null, db: -70 });
    }
    const p2 = findPhrase(crack);
    const m = pitchMetrics(crack, p2.onset, p2.offset, 65);
    assert.ok(m.breakAtS != null, JSON.stringify({ b: m.breakAtS, sag: m.sagCents }));
    assert.ok(Math.abs(m.sagCents) < 15, String(m.sagCents));
});

test('airSigns: a fading or sinking voice late in the note, not a steady one', () => {
    const { airSigns } = require('../src/analysis');
    const note = (fn) => Array.from({ length: 400 }, (_, i) => ({ t: i * 20, ...fn(i * 20) })); // 8 s at 50 frames/s
    const steady = note(() => ({ f0: 220, db: -20 }));
    assert.strictEqual(airSigns(steady, 0, 2500), null, 'too early to tell');
    assert.strictEqual(airSigns(steady, 0, 7900).low, false);
    const fading = note((t) => ({ f0: 220, db: t > 6000 ? -27 : -20 }));
    assert.strictEqual(airSigns(fading, 0, 7900).low, true);
    const sinking = note((t) => ({ f0: t > 6000 ? 220 * Math.pow(2, -40 / 1200) : 220, db: -20 }));
    const s = airSigns(sinking, 0, 7900);
    assert.ok(s.low && Math.abs(s.sagCents + 40) < 1, JSON.stringify(s));
});

test('typicalNoteS: median of the last five notes of at least 4 s, 8 s until there are three', () => {
    const { typicalNoteS } = require('../src/analysis');
    const at = (...s) => s.map((x) => ({ result: { ok: true, phraseS: x } }));
    assert.strictEqual(typicalNoteS([]), 8);
    assert.strictEqual(typicalNoteS(at(10, 2, 12)), 8, 'only two long notes');
    assert.strictEqual(typicalNoteS(at(20, 20, 6, 2.5, 7, 3, 8, 9, 10)), 8, 'last five long: 20 6 7 8 9 10 -> 6 7 8 9 10');
    assert.strictEqual(typicalNoteS([...at(5, 6, 7), { result: { ok: false } }]), 6);
});

// 50 frames/s microphone, 30 points/s chest; the chest rises into the note, then comes down by `fallX`.
function airNote({ lenMs = 10000, fade = 0, shaky = false, fallX = 0, amp = 1 } = {}) {
    const audio = [], chest = [];
    for (let t = -3000; t <= lenMs; t += 20) {
        const on = t >= 0;
        const late = Math.max(0, (t - 0.6 * lenMs) / (0.4 * lenMs));
        audio.push({ t, f0: on ? 220 : null, db: on ? -20 - fade * late + (shaky && late > 0 ? ((t / 20) % 2 ? 2 : -2) : 0) : -70 });
    }
    for (let t = -3000; t <= lenMs; t += 33) {
        const v = t < -1500 ? 0 : t < 0 ? 3 * (t + 1500) / 1500 : 3 - fallX * Math.min(1, t / lenMs);
        chest.push({ t, v: v * amp });
    }
    return { audio, chest };
}

test('airRisk: rises as you near your usual length, with a fading voice, and with the chest coming down', () => {
    const { airRisk, AIR_MODEL } = require('../src/analysis');
    const calib = { tidalAmp: 1, sign: 1 };
    const n = airNote();
    assert.strictEqual(airRisk(n.audio, n.chest, 0, 2500, { typLenS: 8 }), null, 'too early to tell');
    const early = airRisk(n.audio, n.chest, 0, 3500, { typLenS: 8 }), late = airRisk(n.audio, n.chest, 0, 9900, { typLenS: 8 });
    assert.ok(late.p > early.p && !early.low && late.low, JSON.stringify({ e: early.p, l: late.p, thr: AIR_MODEL.threshold }));
    assert.ok(airRisk(n.audio, n.chest, 0, 9900, { typLenS: 20 }).p < late.p, 'a singer who usually holds 20 s is not near the end');
    const f = airNote({ fade: 8, shaky: true });
    assert.ok(airRisk(f.audio, f.chest, 0, 7000, { typLenS: 20 }).p > airRisk(n.audio, n.chest, 0, 7000, { typLenS: 20 }).p, 'fading, shaky voice');
    // Camera: used only when the caller says the trace is valid; more chest descent, higher risk.
    const c0 = airNote({ fallX: 0 }), c4 = airNote({ fallX: 6 });
    const noCam = airRisk(c4.audio, c4.chest, 0, 7000, { typLenS: 10, calib, cameraOk: false });
    assert.strictEqual(noCam.camera, false);
    assert.strictEqual(noCam.features.spentX, null, 'the camera trace is not read without cameraOk');
    const a = airRisk(c0.audio, c0.chest, 0, 7000, { typLenS: 10, calib, cameraOk: true });
    const b = airRisk(c4.audio, c4.chest, 0, 7000, { typLenS: 10, calib, cameraOk: true });
    assert.ok(a.camera && b.camera && b.features.spentX > a.features.spentX + 3 && b.p > a.p, JSON.stringify({ a: a.features, b: b.features }));
    // In quiet-breath units: the same descent with a trace twice as large is the same air.
    const big = airNote({ fallX: 6, amp: 2 });
    const bb = airRisk(big.audio, big.chest, 0, 7000, { typLenS: 10, calib: { tidalAmp: 2, sign: 1 }, cameraOk: true });
    assert.ok(Math.abs(bb.p - b.p) < 1e-9);
    // No calibration or a stale trace (camera stopped): the microphone model.
    assert.strictEqual(airRisk(c4.audio, c4.chest, 0, 7000, { typLenS: 10, calib: null, cameraOk: true }).camera, false);
    const stale = c4.chest.filter((p) => p.t < 4000);
    assert.strictEqual(airRisk(c4.audio, stale, 0, 7000, { typLenS: 10, calib, cameraOk: true }).camera, false);
});

test('a take that also holds the end of the previous, longer note analyses the new note', () => {
    const audio = [];
    for (let t = 0; t <= 16000; t += 20) {
        const prev = t < 6000, gap = t >= 6000 && t < 9000, next = t >= 9000 && t < 13000;
        audio.push({ t, f0: prev ? 220 : next ? 330 : null, db: prev || next ? -20 : -70 });
    }
    const att = { audio, chest: [], liveOnset: 9000 };
    const r = analyseAttempt(att, null);
    assert.ok(Math.abs(r.onset - 9000) < 100 && Math.abs(r.phraseS - 4) < 0.3, JSON.stringify({ onset: r.onset, s: r.phraseS }));
    const old = analyseAttempt({ audio, chest: [] }, null); // without the live note-on: the longest, as before
    assert.ok(Math.abs(old.onset) < 100);
});

test('with the live note-on and note-off, the note is what was heard live, even when it is quiet', () => {
    const audio = [];
    for (let t = 0; t <= 12000; t += 20) {
        const note = t >= 3000 && t < 8000, music = t % 700 < 300; // music around the note, as loud as it
        audio.push({ t, f0: note ? 220 : music ? 330 + (t % 1400 < 700 ? 0 : 60) : null, db: note ? -52 : music ? -50 : -65 });
    }
    const r = analyseAttempt({ audio, chest: [], liveOnset: 3000, liveOffset: 7980 }, null);
    assert.ok(Math.abs(r.onset - 3000) < 60 && Math.abs(r.phraseS - 5) < 0.1, JSON.stringify({ onset: r.onset, s: r.phraseS }));
    assert.equal(r.targetMidi, 57);
});

test('chest-only belly test: small chest swing in belly phases, big in chest phases', () => {
    const { chestOnlyBelly } = require('../src/analysis');
    const mk = (amps) => { const chest = [], phases = {}; let t0 = 0;
        for (const [k, a] of amps) { phases[k] = [t0, t0 + 25000]; for (let t = t0; t < t0 + 25000; t += 33) chest.push({ t, v: a * Math.sin(2 * Math.PI * t / 5000) }); t0 += 25000; }
        return { chest, phases }; };
    let d = mk([['normal', 1], ['belly1', 0.6], ['chest1', 2], ['belly2', 0.8], ['chest2', 2.5]]);
    let r = chestOnlyBelly(d.chest, d.phases, { tidalAmp: 1 });
    assert.ok(r.separated && r.ratio < 0.5 && !r.shallow, JSON.stringify(r));
    d = mk([['normal', 1], ['belly1', 1], ['chest1', 1.1], ['belly2', 0.9], ['chest2', 1.2]]);
    r = chestOnlyBelly(d.chest, d.phases, { tidalAmp: 1 });
    assert.ok(!r.separated, JSON.stringify(r));
    d = mk([['normal', 1], ['belly1', 0.1], ['chest1', 0.3], ['belly2', 0.1], ['chest2', 0.3]]);
    assert.ok(chestOnlyBelly(d.chest, d.phases, { tidalAmp: 1 }).shallow);
    assert.equal(chestOnlyBelly([], { belly1: [0, 1] }, null), null);
});

test('a chosen note found late: the time in tune counts from when the voice settled on it', () => {
    const { findPhrase, pitchMetrics } = require('../src/analysis');
    const hz2 = (m, c = 0) => 440 * Math.pow(2, (m - 69 + c / 100) / 12);
    const a = [];
    for (let t = 0; t <= 15000; t += 20) {
        if (t >= 1000 && t < 3200) a.push({ t, f0: hz2(67, -80 + 70 * (t - 1000) / 2200), db: -30 }); // a 2.2 s search up to G4
        else if (t >= 3200 && t < 14900) a.push({ t, f0: hz2(67), db: -30 });
        else a.push({ t, f0: null, db: -70 });
    }
    const ph = findPhrase(a), m = pitchMetrics(a, ph.onset, ph.offset, 67);
    assert.strictEqual(m.lostCause, 'start');
    assert.strictEqual(m.fromStartS, 0);
    assert.ok(m.inTuneS > 11 && m.inTuneS < 12.5, String(m.inTuneS));
    assert.ok(m.settledAtS > 1.5 && m.settledAtS < 2.6, String(m.settledAtS));
    const { noteChecks } = require('../src/flight');
    const c = noteChecks({ ok: true, phraseS: 13.9, pitch: { ...m, wobbleCents: 8 } });
    assert.ok(c.find((x) => /goal/.test(x.text)).ok, 'the goal counts after finding the note');
    assert.ok(!c.find((x) => /very start/.test(x.text)).ok, 'the late find costs one star');
});
