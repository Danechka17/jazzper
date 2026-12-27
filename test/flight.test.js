'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { STAIRS, flightStars, ringsFor, starsText } = require('../src/flight');

test('stairs go up five notes and back down', () => {
    assert.deepStrictEqual(STAIRS, [0, 2, 4, 5, 7, 5, 4, 2, 0]);
});
test('stars: too short, first flights, usual and record', () => {
    assert.strictEqual(flightStars(1.5, []), 0);
    assert.strictEqual(flightStars(3, []), 1);
    assert.strictEqual(flightStars(5, []), 2);
    assert.strictEqual(flightStars(9, []), 3);
    assert.strictEqual(flightStars(3, [5]), 1);        // below 4 s while there are few flights
    assert.strictEqual(flightStars(4.5, [6, 7]), 2);   // 4 s or more: your usual for now
    assert.strictEqual(flightStars(7, [6, 7]), 3);     // equals the record
    assert.strictEqual(flightStars(5, [3, 5, 6, 9]), 1); // usual = the middle of the earlier ones (6)
    assert.strictEqual(flightStars(6, [3, 5, 6, 9]), 2);
});
test('one ring per whole second; star text', () => {
    assert.strictEqual(ringsFor(4.9), 4);
    assert.strictEqual(ringsFor(null), 0);
    assert.strictEqual(starsText(2), '★★☆');
});
const { makeFollower } = require('../src/flight');
test('song follower: picks notes in your key and tempo, skips a missed one, moves to your key', () => {
    const notes = [64, 64, 65, 67, 67, 65, 64, 62].map((midi, i) => ({ t: i * 0.6, midi }));
    const f = makeFollower(notes);
    let t = 0;
    const sing = (m, ms = 400) => { for (let k = 0; k < ms; k += 20) f.feed(t += 20, m); for (let k = 0; k < 60; k += 20) f.feed(t += 20, null); };
    sing(61); sing(61); sing(62); sing(64);            // three semitones lower than written: still right
    assert.ok(Math.abs(f.shift + 3) < 0.05, String(f.shift));
    assert.deepStrictEqual(f.got.map((g) => g.i), [0, 1, 2, 3]);
    sing(62);                                         // skipped note 4 (64), sang note 5 (62)
    assert.deepStrictEqual(f.missed.map((g) => g.i), [4]);
    assert.strictEqual(f.ptr, 6);
    sing(62); sing(62); sing(62);                     // note 6 (64, so 61 here) sung a semitone up three times: the key moves
    assert.ok(Math.abs(f.shift + 2) < 0.1, String(f.shift));
    assert.strictEqual(f.ptr, 7);
});

test('song follower: a singer drifting flat and changing tempo stays followed; a lost place is found again', () => {
    const notes = [60, 62, 64, 65, 67, 65, 64, 62, 60, 69, 67, 72].map((midi, i) => ({ t: i * 0.5, midi }));
    const f = makeFollower(notes);
    let t = 0;
    const sing = (m, ms = 500) => { for (let k = 0; k < ms; k += 20) f.feed(t += 20, m); for (let k = 0; k < 80; k += 20) f.feed(t += 20, null); };
    // Five semitones low, slowly sinking a quarter tone, at a slower tempo (0.75 s per written 0.5 s).
    for (let i = 0; i < 6; i++) sing(notes[i].midi - 5 - 0.1 * i, 670);
    assert.deepStrictEqual(f.got.map((g) => g.i), [0, 1, 2, 3, 4, 5]);
    assert.ok(Math.abs(f.tempo() - 1.5) < 0.1, String(f.tempo()));
    // Lost: three notes off the song, then back on notes 9, 10, 11.
    sing(50); sing(53); sing(51);
    sing(69 - 5.6); sing(67 - 5.6); sing(72 - 5.6);
    assert.ok(f.got.some((g) => g.i === 11), JSON.stringify(f.got.map((g) => g.i)));
});
