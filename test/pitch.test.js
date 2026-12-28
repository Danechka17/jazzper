'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { foldOctaves } = require('../src/pitch');

const run = (vals, t0 = 0) => vals.map((v, i) => ({ t: t0 + 20 * i, v }));

test('an octave slip in a held note is folded back', () => {
    const pts = run([57, 57, 57, 57, 69, 69, 57, 57, 45, 57, 57]);
    const out = foldOctaves(pts).map((p) => p.v);
    assert.ok(out.every((v) => Math.abs(v - 57) < 0.01), out.join(' '));
});

test('a real move to another octave, held, is kept', () => {
    const pts = run([...Array(20).fill(50), ...Array(60).fill(62)]);
    const out = foldOctaves(pts).map((p) => p.v);
    assert.strictEqual(out.at(-1), 62);
});

test('steps and glides within a phrase are not touched', () => {
    const vals = [60, 60, 61, 62, 62, 64, 64, 65, 67, 67, 65, 64, 62, 60];
    assert.deepStrictEqual(foldOctaves(run(vals)).map((p) => p.v), vals);
});

test('after a pause the next note starts fresh', () => {
    const pts = [...run([48, 48, 48, 48]), ...run([60, 60, 60, 60], 2000)];
    assert.strictEqual(foldOctaves(pts).at(-1).v, 60);
});
