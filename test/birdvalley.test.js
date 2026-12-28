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

test('every level: the fake singer lands in the nest with all berries', () => {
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
    assert.ok(!flat.landed);
});

test('stars', () => {
    assert.equal(valleyStars({ landed: true, got: 5, berries: 5, wobble: 0.1 }), 3);
    assert.equal(valleyStars({ landed: true, got: 3, berries: 5, wobble: 0.1 }), 2);
    assert.equal(valleyStars({ landed: false, got: 5, berries: 5, wobble: 0 }), 0);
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

test('bonus levels after 8: the fake singer lands them too, and they differ', () => {
    const { bonusLevel } = require('../src/birdvalley');
    const a = bonusLevel(9), b = bonusLevel(10);
    assert.notDeepEqual(a.segs, b.segs);
    for (const lv of [a, b, bonusLevel(14)]) assert.ok(fly(lv, (v, t) => v.fake(t)).landed, JSON.stringify(lv));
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
    assert.ok(!sing(4.5, 0).landed, 'much too late');
    assert.ok(!sing(1.5, 0).landed, 'much too early');
});
