'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { makeStaircase, heldNotes, scoreMatch, scoreMove, passport, bodyMap } = require('../src/profile');
const { makeCheckup } = require('../src/checkup');

test('staircase settles near a listener who hears 40 cents', () => {
    const s = makeStaircase(100);
    let k = 0; const rnd = () => ((k = (k * 1103515245 + 12345) % 2147483648) / 2147483648);
    for (let i = 0; i < 40; i++) s.answer(s.cents >= 40 ? true : rnd() < 0.5);
    const th = s.threshold();
    assert.ok(th > 20 && th < 80, String(th));
});

const line = (notes, ms = 500, gap = 100) => { const pts = []; let t = 0; for (const m of notes) { for (let x = 0; x < ms; x += 20) pts.push({ t: t + x, m: m + 0.02 * Math.sin(x) }); t += ms + gap; } return pts; };

test('held notes, match and move scoring', () => {
    assert.equal(heldNotes(line([60, 62, 64])).length, 3);
    assert.deepEqual(scoreMatch(60, line([59.7], 1500)), { cents: -30, octave: 0 });
    assert.equal(scoreMatch(60, line([72.1], 1500)).cents, 10); // an octave up counts
    const mv = scoreMove([2, 2], line([55, 56.6, 58.6]));
    assert.deepEqual(mv.errs.map((e) => e.err), [-40, 0]);
    const wrong = scoreMove([4, -2], line([60, 58, 56]));
    assert.ok(wrong.errs[0].dirWrong);
    assert.equal(scoreMove([2, 2], line([60, 62])).errs, null);
});

test('passport: skills from a check-up and long notes, habits need several notes', () => {
    const attempts = Array.from({ length: 8 }, (_, i) => ({ id: 'a' + i, createdAt: new Date(2026, 11, 20, 10, i).toISOString(), result: { ok: true, targetMidi: 57 + (i % 4), phraseS: 9,
        pitch: { inTuneS: 7 + (i % 3), wobbleCents: 12, centsFromTarget: -30, startCents: -32, sagCents: -35, lostCause: null }, breath: { prepDepthX: 1 + i / 4 } } }));
    const data = { attempts, checkups: [{ at: '2026-12-26T10:00:00Z', hear: { threshold: 35 }, match: [{ cents: -25 }, { cents: -30 }, { cents: -10 }], move: [{ errs: [{ want: 200, sung: 160, err: -40 }, { want: 200, sung: 150, err: -50 }] }] }] };
    const pp = passport(data);
    assert.equal(pp.skills.hear.word, 'good');
    assert.equal(pp.skills.match.level, 3);
    assert.equal(pp.skills.hold.word, 'good');
    const ids = pp.habits.map((h) => h.id);
    assert.ok(ids.includes('flat') && ids.includes('sag') && ids.includes('under'), ids.join());
    assert.equal(passport({ attempts: attempts.slice(0, 2) }).habits.length, 0);
});

test('body map: a deeper breath that goes with longer notes is found', () => {
    const attempts = Array.from({ length: 16 }, (_, i) => ({ id: 'b' + i, createdAt: new Date(2026, 11, 20 + (i % 4), 10, i).toISOString(),
        result: { ok: true, targetMidi: 57, pitch: { inTuneS: i % 2 ? 10 + (i % 3) * 0.3 : 5 + (i % 3) * 0.3 }, breath: { prepDepthX: i % 2 ? 2.5 : 1.1 }, pulse: { before: 80 } } }));
    const m = bodyMap({ attempts });
    const depth = m.findings.find((f) => f.id === 'depth');
    assert.equal(depth.verdict, 'helps');
    assert.ok(depth.sec > 3);
    assert.equal(bodyMap({ attempts: attempts.slice(0, 3) }).need, 5);
});

test('check-up machine: a fake singer runs it to a result', () => {
    const c = makeCheckup({ base: 57, scale: 0.3, rnd: () => 0.3 });
    for (let t = 0; t < 600000 && !c.done; t += 20) { const s = c.fake(t); c.feed(t, s.db, s.f0); const a = c.fakeAnswer(); if (a) c.answer(a); }
    assert.ok(c.done);
    const r = c.result();
    assert.equal(r.match.length, 5);
    assert.ok(r.match.every((m) => Math.abs(m.cents + 15) <= 2), JSON.stringify(r.match));
    assert.equal(r.move.length, 4);
    assert.ok(r.move.every((m) => m.errs), JSON.stringify(r.move));
    assert.ok(r.hear.threshold > 0);
});

test('the body map reads HRV kept before each note', () => {
    const attempts = [];
    for (let i = 0; i < 12; i++) attempts.push({ id: `a${i}`, createdAt: new Date(Date.UTC(2026, 11, 20, 10, i)).toISOString(), vitals: { rmssd: i < 6 ? 25 : 45, edaAct: null },
        result: { ok: true, targetMidi: 60, pitch: { inTuneS: i < 6 ? 3 + (i % 2) * 0.2 : 6 + (i % 2) * 0.2 } } });
    const m = bodyMap({ attempts });
    const h = m.findings.find((f) => f.id === 'hrv'), e = m.findings.find((f) => f.id === 'eda');
    assert.strictEqual(h.verdict, 'helps');
    assert.strictEqual(e.verdict, 'unknown');
    assert.match(e.text, /skin \(EDA\) reading/);
});

test('free flights (no aimed note) never make the "sings flat" habit', () => {
    const mk = (i, targetMidi) => ({ id: 'f' + i, at: new Date(2026, 11, 20, 10, i).toISOString(), targetMidi,
        result: { ok: true, targetMidi: 57, phraseS: 6, pitch: { inTuneS: 5, centsFromTarget: -35, startCents: -35, sagCents: 0, wobbleCents: 12 } } });
    const free = passport({ attempts: Array.from({ length: 10 }, (_, i) => mk(i, null)) });
    assert.ok(!free.habits.some((h) => h.id === 'flat'), JSON.stringify(free.habits));
    const aimed = passport({ attempts: Array.from({ length: 10 }, (_, i) => mk(i, 57)) });
    assert.ok(aimed.habits.some((h) => h.id === 'flat'), JSON.stringify(aimed.habits));
});

test('passport wording: a near-zero error is not "a quarter of a semitone", and 1 cent is singular', () => {
    const { passport } = require('../src/profile');
    const mk = (cents) => passport({ checkups: [{ at: 'x', hear: { threshold: 40 }, match: [cents, cents, cents, cents, cents].map((c) => ({ target: 50, cents: c })), move: [] }], attempts: [], songs: [] }).skills.match.text;
    assert.match(mk(1), /within 1 cent, right on the note/);
    assert.match(mk(0), /within 0 cents, right on the note/);
    assert.match(mk(20), /20 cents, about a quarter of a semitone/);
});
