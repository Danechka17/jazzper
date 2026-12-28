'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { paceSchedule, paceState, paceHeight, quietBreathing, paceLift, onPacePath, PACE } = require('../src/games');

test('pace: starts at the own rate and slows gradually to 6 a minute, never faster', () => {
    const s = paceSchedule(12, 90000);
    assert.equal(s.from, 12);
    assert.equal(s.cycles[0].bpm, 12);
    for (let i = 1; i < s.cycles.length; i++) assert.ok(s.cycles[i].bpm <= s.cycles[i - 1].bpm);
    assert.ok(s.cycles.every((c) => c.bpm <= 12 && c.bpm >= 6));
    assert.equal(s.cycles.at(-1).bpm, 6);
    // Gradual: no step bigger than 1.5 breaths a minute.
    for (let i = 1; i < s.cycles.length; i++) assert.ok(s.cycles[i - 1].bpm - s.cycles[i].bpm < 1.5);
    assert.ok(Math.abs(s.endMs - 90000) < 6000, String(s.endMs));
});

test('pace: own rate is clamped; unknown rate starts at 10; a slow breather is not sped up', () => {
    assert.equal(paceSchedule(22, 90000).from, PACE.maxBpm);
    assert.equal(paceSchedule(null, 90000).from, PACE.fallbackBpm);
    const slow = paceSchedule(5, 90000);
    assert.equal(slow.from, 6);
    assert.ok(slow.cycles.every((c) => c.bpm === 6));
});

test('pace: a breath-like shape: shorter in, longer out, a short rest at the bottom', () => {
    const s = paceSchedule(12, 90000);
    for (const c of s.cycles) { assert.ok(c.inMs < c.outMs); assert.ok(c.restMs > 0 && c.restMs < c.inMs); }
    const c = s.cycles.at(-1); // 6 a minute: about 3.8 s in, 5 s out, 1.2 s rest
    assert.ok(Math.abs(c.inMs - 3800) < 50 && Math.abs(c.outMs - 5000) < 50 && Math.abs(c.restMs - 1200) < 50);
    // Smooth and bounded; zero at the start of each breath and during the rest; top at the end of in.
    let prev = paceHeight(s, 0);
    for (let el = 0; el < s.endMs; el += 50) {
        const st = paceState(s, el), v = paceHeight(s, el);
        assert.ok(st.value >= 0 && st.value <= 1);
        assert.ok(Math.abs(v - prev) < 0.12, `jump at ${el}`);
        prev = v;
    }
    const c0 = s.cycles[1];
    assert.equal(paceState(s, c0.t0).value, 0);
    assert.equal(paceState(s, c0.t0 + c0.inMs + c0.outMs + c0.restMs / 2).part, 'rest');
    assert.ok(paceState(s, c0.t0 + c0.inMs - 1).value > 0.99);
    // The out-breath falls faster at first than a plain cosine (like a passive breath out).
    const st = paceState(s, c0.t0 + c0.inMs + c0.outMs / 2);
    assert.equal(st.part, 'out'); assert.ok(st.value < 0.5);
});

test('pace: asks for a little more than a quiet breath, a bit more as it slows', () => {
    const s = paceSchedule(12, 90000);
    assert.equal(s.cycles[0].depth, PACE.depthMin);
    assert.ok(s.cycles.at(-1).depth > s.cycles[0].depth && s.cycles.at(-1).depth <= PACE.depthMax);
});

// A synthetic chest trace: quiet breaths of size 2 (peak to trough) at 15 a minute, 30 points a second.
const trace = (ms, bpm, amp, from = 0) => Array.from({ length: Math.round(ms / 33) }, (_, i) => {
    const t = from + i * 33;
    return { t, v: (amp / 2) * Math.sin((2 * Math.PI * t * bpm) / 60000) + 5, s: true };
});

test('quietBreathing: the size and rate of quiet breaths from the trace', () => {
    const q = quietBreathing(trace(45000, 15, 2), 0, 45000);
    assert.ok(Math.abs(q.amp - 2) < 0.2, String(q.amp));
    assert.ok(Math.abs(q.bpm - 15) < 1, String(q.bpm));
    assert.deepEqual(quietBreathing([], 0, 1000), { amp: null, bpm: null });
});

test('paceLift and onPacePath: a breath that follows the path counts, a far too deep one mostly not', () => {
    const s = paceSchedule(12, 90000), unit = 2;
    // Following the path exactly: height in units x unit, on a constant offset.
    const follow = Array.from({ length: 2400 }, (_, i) => { const t = i * 33; return { t, v: 10 + unit * paceHeight(s, t) }; });
    let on = 0, n = 0;
    for (let el = 12000; el < 70000; el += 100) {
        const lift = paceLift(follow.filter((p) => p.t <= el), el, unit, 1, 60000 / paceState(s, el).bpm);
        n++; if (onPacePath(s, el, lift)) on++;
    }
    assert.ok(on / n > 0.9, String(on / n));
    // Breathing far too deep (4 quiet breaths) is off the path most of the time.
    const deep = Array.from({ length: 2400 }, (_, i) => { const t = i * 33; return { t, v: 10 + 4 * unit * paceState(s, t).value }; });
    let on2 = 0;
    for (let el = 12000; el < 70000; el += 100) if (onPacePath(s, el, paceLift(deep.filter((p) => p.t <= el), el, unit, 1, 10000))) on2++;
    assert.ok(on2 / n < 0.6, String(on2 / n));
    assert.equal(onPacePath(s, 1000, null), null);
});

test('pace scoring: following scores high, ignoring the path or lying still does not', () => {
    const { paceCounts } = require('../src/games');
    const s = paceSchedule(12, 90000);
    const share = (lift) => { let on = 0, n = 0; for (let el = 0; el < s.endMs; el += 100) { if (!paceCounts(s, el)) continue; n++; if (onPacePath(s, el, lift(el))) on++; } return on / n; };
    const follow = (el) => 0.85 * paceHeight(s, el - 300), ignore = (el) => 0.5 + 0.5 * Math.sin(2 * Math.PI * el / 5000), flat = () => 0.3;
    assert.ok(share(follow) > 0.9, String(share(follow)));
    assert.ok(share(ignore) < 0.6, String(share(ignore)));
    assert.ok(share(flat) < 0.5, String(share(flat)));
});
