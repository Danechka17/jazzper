'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { SONGS, asMelody } = require('../src/songbook');
const { analyseSong } = require('../src/analysis');
const { monophonic } = require('../src/melody');

// Sing a songbook tune: slower, in another key, with a short breath after every 8 notes.
function sing(notes, { slow = 1.15, shift = -3 } = {}) {
    const audio = [];
    let t = 3000;
    for (let t0 = 0; t0 < 3000; t0 += 20) audio.push({ t: t0, f0: null, db: -70 });
    notes.forEach(([, d, m], i) => {
        const len = d * 1000 * slow;
        for (let k = 0; k < len; k += 20) audio.push({ t: t + k, f0: 440 * 2 ** ((m + shift - 69) / 12), db: -20 });
        t += len;
        const gap = (i + 1) % 8 === 0 ? 600 : 40;
        for (let k = 0; k < gap; k += 20) audio.push({ t: t + k, f0: null, db: -70 });
        t += gap;
    });
    for (let k = 0; k < 1500; k += 20) audio.push({ t: t + k, f0: null, db: -70 });
    return audio;
}

for (const s of SONGS) {
    test(`songbook: ${s.title} is a clean melody line and is matched when sung in another key`, () => {
        assert.ok(s.notes.length >= 14);
        for (let i = 1; i < s.notes.length; i++) assert.ok(s.notes[i][0] > s.notes[i - 1][0], `note ${i} starts after the one before`);
        for (const [, d, m] of s.notes) { assert.ok(d > 0.1); assert.ok(m >= 52 && m <= 81); }
        const m = asMelody(s);
        const mel = { notes: monophonic(m.tracks[0].notes.map(([t, d, midi]) => ({ t, d, midi }))) };
        const r = analyseSong({ audio: sing(s.notes), chest: [] }, null, mel);
        assert.strictEqual(r.ok, true);
        assert.strictEqual(r.ref.ok, true, JSON.stringify(r.ref));
        assert.strictEqual(r.ref.wrong, 0);
    });
}
