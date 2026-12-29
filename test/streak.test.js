'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { GROW_MAX, streakScale, streakColors } = require('../src/streak');

// Ease the state for a while at a fixed streak (the share eases 12 % a frame).
const settle = (st, total, f) => { let v; for (let i = 0; i < 200; i++) v = f(st, total, 1e6); return v; };

test('grow: a whole song in one streak ends at GROW_MAX, half of it halfway, a miss goes back to 1', () => {
    const st = { streakMode: 'grow', streak: 12, gulpAt: 0 };
    assert.ok(Math.abs(settle(st, 12, streakScale) - GROW_MAX) < 1e-3);
    st.streak = 6; assert.ok(Math.abs(settle(st, 12, streakScale) - (1 + (GROW_MAX - 1) / 2)) < 1e-3);
    st.streak = 0; assert.ok(Math.abs(settle(st, 12, streakScale) - 1) < 1e-3);
});
test('grow: each berry puffs the bird up past its new size for a moment', () => {
    const st = { streakMode: 'grow', streak: 3, gulpAt: 1e6 - 80, streakK: 0.25 };
    assert.ok(streakScale(st, 12, 1e6) > 1.25 * 1.3);
});
test('less motion and the other mode keep the size', () => {
    assert.equal(streakScale({ streakMode: 'grow', streak: 9 }, 12, 1e6, true), 1);
    assert.equal(streakScale({ streakMode: 'tint', streak: 9 }, 12, 1e6), 1);
});
test('tint: own colours at no streak, berry red at a whole song, a plum in between', () => {
    assert.equal(settle({ streakMode: 'tint', streak: 0 }, 12, streakColors), undefined);
    const full = settle({ streakMode: 'tint', streak: 12 }, 12, streakColors);
    assert.match(full.body, /^hsl\(338\.0 46\.0% 47\.0%\)$/);
    const mid = settle({ streakMode: 'tint', streak: 5 }, 12, streakColors), h = Number(mid.body.slice(4).split(' ')[0]);
    assert.ok(h > 230 && h < 300, `plum hue, got ${h}`);
    assert.equal(streakColors({ streakMode: 'grow', streak: 5 }, 12, 1e6), undefined);
});
