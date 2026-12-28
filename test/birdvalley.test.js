'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { LEVELS, makeValley, levelPlan, valleyStars } = require('../src/birdvalley');

function fly(level, sing) {
    const v = makeValley({ level, base: 57 });
    for (let t = 0; t < 60000 && !v.done; t += 20) { const s = sing(v, t); v.feed(t, s.db, s.f0); }
    return v.result();
}
const hz = (m) => 440 * 2 ** ((m - 69) / 12);

test('every level: the fake singer lands in the nest with every note clean', () => {
    for (const lv of LEVELS) {
        const r = fly(lv, (v, t) => v.fake(t));
        assert.ok(r.landed, `level ${lv.id}: ${JSON.stringify(r)}`);
        assert.equal(r.got, r.berries, `level ${lv.id}`);
        assert.ok(r.stars >= 2, `level ${lv.id}: ${r.stars}`);
    }
});

test('an octave up counts; stopping early misses the nest; never singing does not fly', () => {
    const lv = LEVELS[1], plan = levelPlan(lv);
    const up = fly(lv, (v, t) => { const s = v.fake(t); return s.f0 ? { ...s, f0: s.f0 * 2 } : s; });
    assert.ok(up.landed);
    const early = fly(lv, (v, t) => (v.phase === 'fly' && (t - v.flyAt) / 1000 > plan.end - 3 ? { db: -65, f0: null } : v.fake(t)));
    assert.ok(!early.landed && early.stars === 0);
    const none = fly(lv, () => ({ db: -65, f0: null }));
    assert.ok(!none.flew);
    const flat = fly(LEVELS[2], (v, t) => (v.phase === 'fly' ? { db: -25, f0: hz(57) } : v.fake(t))); // never goes up the step
    assert.ok(flat.zaps >= 1 && flat.stars <= 3, JSON.stringify(flat));
});

test('five stars by how close you sang: zaps and wobble take one each, none without the nest', () => {
    assert.equal(valleyStars({ landed: true, zaps: 0, acc: 10, wobble: 0.1 }), 5);
    assert.equal(valleyStars({ landed: true, zaps: 0, acc: 40, wobble: 0.1 }), 4);
    assert.equal(valleyStars({ landed: true, zaps: 0, acc: 60, wobble: 0.1 }), 3);
    assert.equal(valleyStars({ landed: true, zaps: 0, acc: 100, wobble: 0.1 }), 2);
    assert.equal(valleyStars({ landed: true, zaps: 0, acc: 10, wobble: 0.5 }), 4);
    assert.equal(valleyStars({ landed: true, zaps: 1, acc: 10, wobble: 0.1 }), 4);
    assert.equal(valleyStars({ landed: true, zaps: 2, acc: 100, wobble: 0.5 }), 1);
    assert.equal(valleyStars({ landed: false, zaps: 0, acc: 0, wobble: 0 }), 0);
});

test('zaps: off the note for 0.6 s zaps once (then a grace), three zaps knock the bird out; a quick slide does not', () => {
    const lv = LEVELS.find((l) => l.segs.length >= 5);
    const off = (from, to, by) => (v, t) => { const s = v.fake(t); if (v.phase === 'fly') { const x = (t - v.flyAt) / 1000; if (x >= from && x < to && s.f0) return { ...s, f0: s.f0 * 2 ** (by / 12) }; } return s; };
    const one = fly(lv, off(0.4, 1.5, 2));
    assert.equal(one.zaps, 1, JSON.stringify(one)); assert.ok(one.landed); assert.ok(one.stars <= 4); assert.equal(one.clean, one.notes - 1);
    const quick = fly(lv, off(1.0, 1.45, 2));
    assert.equal(quick.zaps, 0, JSON.stringify(quick));
    const all = fly(lv, off(0.5, 99, 2.5));
    assert.ok(all.knocked && !all.landed && all.zaps === 3 && all.stars === 0, JSON.stringify(all));
});

test('time to find the note: starting off and sliding onto it still flies the whole level', () => {
    const lv = LEVELS[0];
    const r = fly(lv, (v, t) => {
        if (v.phase === 'find' && t - v.phaseStart < 1500) return { db: -25, f0: hz(57 - 1.5) }; // off at first
        return v.fake(t);
    });
    assert.ok(r.landed, JSON.stringify(r));
    assert.equal(r.got, r.berries);
});

test('bonus levels after the last: the fake singer lands them too, and they differ', () => {
    const { bonusLevel } = require('../src/birdvalley');
    const N = LEVELS.length, a = bonusLevel(N + 1), b = bonusLevel(N + 2);
    assert.notDeepEqual(a.segs, b.segs);
    for (const lv of [a, b, bonusLevel(N + 6)]) assert.ok(fly(lv, (v, t) => v.fake(t)).landed, JSON.stringify(lv));
});

test('landing: a breathy sagging fade-out and a stop up to 1 s after the nest still land (real tester stopped at 3.0-3.8 s on a 3 s level)', () => {
    const lv = LEVELS[0], note = 0;
    const sing = (stopAfter, tailCents) => fly(lv, (v, t) => {
        if (v.phase === 'fly') {
            const s = (t - v.flyAt) / 1000;
            if (s >= stopAfter) return { db: -65, f0: null };
            const tail = stopAfter - s < 0.15 ? tailCents * (1 - (stopAfter - s) / 0.15) : 0;
            return { db: -25, f0: hz(57 + note + tail / 100) };
        }
        return v.fake(t);
    });
    assert.ok(sing(3.0, -150).landed, 'fade-out sag must not decide the height');
    assert.ok(sing(3.8, 0).landed, 'stopping 0.8 s late');
    assert.ok(sing(4.5, 0).landed, 'holding the right note past the end still lands (owner, 2026-12-29)');
    assert.ok(!sing(1.5, 0).landed, 'much too early');
});

// Beginner solfège rules (docs/SOLFEGE_NOTES.md): one key, start on do/mi/sol, end on do, leaps only
// inside the tonic chord, an octave at most, arches.
test('levels follow the solfège rules', () => {
    const { bonusLevel, STAGES } = require('../src/birdvalley');
    const MAJOR = [-1, 0, 2, 4, 5, 7, 9, 11, 12], MINOR = [0, 2, 3, 5, 7], chordOf = (minor) => (minor ? [0, 3, 7, 12] : [0, 4, 7, 12]);
    const all = [...LEVELS, ...Array.from({ length: 9 }, (_, i) => bonusLevel(LEVELS.length + 1 + i))];
    let stage = 0;
    for (const lv of all) {
        const ns = lv.segs.map((x) => x[2]), minor = ns.includes(3), scale = minor ? MINOR : MAJOR, chord = chordOf(minor);
        assert.ok(ns.every((n) => scale.includes(n)), `level ${lv.id} leaves the key: ${ns}`);
        assert.ok([0, 4, 7, 3].includes(ns[0]) && (minor ? [0, 3, 7] : [0, 4, 7]).includes(ns[0]), `level ${lv.id} starts on ${ns[0]}`);
        assert.ok(ns.at(-1) % 12 === 0, `level ${lv.id} ends on ${ns.at(-1)}`);
        assert.ok(Math.max(...ns) - Math.min(...ns) <= 12, `level ${lv.id} range`);
        for (let i = 1; i < ns.length; i++) {
            const a = ns[i - 1], b = ns[i], d = Math.abs(b - a);
            if (d > 2) assert.ok(chord.includes(a) && chord.includes(b), `level ${lv.id}: leap ${a}->${b} outside the tonic chord`);
            assert.ok(d !== 6, `level ${lv.id}: tritone`);
        }
        if (!lv.bonus) { assert.ok(lv.stage >= stage, `level ${lv.id} out of stage order`); stage = lv.stage; assert.ok(STAGES[lv.stage]); }
        assert.ok(lv.segs.at(-1)[1] <= 10.5, `level ${lv.id} too long for one breath`);
    }
});

test('falling off the note on the way is a zap: that note is not clean', () => {
    const lv = LEVELS.find((l) => l.id === 3); // do re do, 2 s each
    // Through the "re" note the voice sags a semitone and a half for most of the note, touching re only at the berry.
    const r = fly(lv, (v, t) => {
        if (v.phase !== 'fly') return v.fake(t);
        const s = (t - v.flyAt) / 1000;
        if (s > 6) return { db: -65, f0: null };
        const want = s < 2 ? 0 : s < 4 ? 2 : 0;
        const off = s >= 2.4 && s < 3.3 ? -1.5 : 0;
        return { db: -25, f0: hz(57 + want + off) };
    });
    const good = fly(lv, (v, t) => v.fake(t));
    assert.ok(r.got < good.got, `sagging: ${r.got} of ${r.berries}, steady: ${good.got}`);
});

test('landing: stopping late in the last note lands, the bird flies on into the nest', () => {
    const lv = LEVELS.find((l) => l.id === 4), plan = levelPlan(lv);
    const r = fly(lv, (v, t) => (v.phase === 'fly' && (t - v.flyAt) / 1000 > plan.landFrom + 0.2 ? { db: -65, f0: null } : v.fake(t)));
    assert.ok(r.landed, JSON.stringify(r));
});
