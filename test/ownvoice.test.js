'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { encodeWav, clip, goodModel, modelScore } = require('../src/ownvoice');

test('WAV: header and length', () => {
    const w = encodeWav(new Float32Array(100).fill(0.5), 8000);
    assert.equal(w.length, 44 + 200);
    assert.equal(String.fromCharCode(...w.slice(0, 4)), 'RIFF');
    assert.equal(new DataView(w.buffer).getUint32(24, true), 8000);
});

test('clip: cut, faded ends, peak near -3 dBFS; too short is refused', () => {
    const rate = 1000, s = new Float32Array(5000).map((_, i) => 0.2 * Math.sin(i / 3));
    const c = clip(s, rate, 1, 3);
    assert.equal(c.length, 2000);
    assert.equal(c[0], 0);
    assert.ok(Math.abs(Math.max(...c.map(Math.abs)) - 0.7) < 0.02);
    assert.equal(clip(s, rate, 1, 1.4), null);
});

test('a good model note: long, in tune, steady', () => {
    const r = (o) => ({ ok: true, targetMidi: 57, pitch: { inTuneS: 6, centsFromTarget: 8, wobbleCents: 12, ...o } });
    assert.ok(goodModel(r()));
    assert.ok(!goodModel(r({ centsFromTarget: 40 })));
    assert.ok(!goodModel(r({ inTuneS: 2 })));
    assert.ok(modelScore(r({ inTuneS: 8 }).result ? r() : r({ inTuneS: 8 })) > modelScore(r()));
});

test('ownRate: a note kept 21 cents sharp is played back on the note; another note shifts by semitones', () => {
    const { ownRate } = require('../src/ownvoice');
    assert.ok(Math.abs(1200 * Math.log2(ownRate(44, 44, 21)) + 21) < 1e-9);
    assert.ok(Math.abs(ownRate(46, 44, 0) - 2 ** (2 / 12)) < 1e-12);
    assert.equal(ownRate(44, 44, undefined), 1);
});
