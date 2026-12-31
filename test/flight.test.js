'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { STAIRS, flightStars, noteStars, noteChecks, ringsFor, starsText } = require('../src/flight');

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
    assert.strictEqual(starsText(2), '★★☆☆☆');
    assert.strictEqual(starsText(2, 3), '★★☆');
});
// A long note, as analysis.js reports it: seconds in tune, wobble, end and loudness.
const note = (o = {}) => ({ ok: true, phraseS: o.len ?? 9, pitch: { inTuneS: o.inT ?? 9, lostCause: o.lost ?? null, wobbleCents: o.wob ?? 10, vibrato: null,
    sagCents: o.sag ?? 0, breakAtS: null, levelDropAtS: o.drop ?? null, level: o.level ?? null } });
test('five stars for an even note of the goal length with a clean end, not for a record', () => {
    assert.strictEqual(noteStars(note()), 5);
    assert.strictEqual(noteStars(note({ inT: 2, len: 2 })), 0);           // not a real note yet
    assert.strictEqual(noteStars(note({ inT: 5, len: 5 })), 4);           // short of the 8 s goal
    assert.strictEqual(noteStars(note({ inT: 20, len: 20 })), 5);         // longer earns nothing more
    assert.strictEqual(noteStars(note({ wob: 30 })), 4);                  // wobbly
    assert.strictEqual(noteStars(note({ sag: -40, lost: 'late', inT: 8.5 })), 3); // went flat at the end: air ran out
    assert.strictEqual(noteStars(note({ drop: 4 })), 4);                  // faded long before the end
    assert.strictEqual(noteChecks(note({ wob: 30 })).find((c) => !c.ok).text, 'an even sound, no wobble');
});
test('swell: louder, then softer, loudest in the middle, the note in place', () => {
    const sw = (level, o) => note({ ...o, level });
    assert.strictEqual(noteStars(sw({ startDb: -40, peakDb: -30, endDb: -40, peakAtS: 4.5 }), 'swell'), 5);
    assert.strictEqual(noteStars(sw({ startDb: -40, peakDb: -38, endDb: -40, peakAtS: 4.5 }), 'swell'), 2); // hardly louder
    assert.strictEqual(noteStars(sw({ startDb: -40, peakDb: -30, endDb: -32, peakAtS: 4.5 }), 'swell'), 3); // did not come back soft
    assert.strictEqual(noteStars(sw({ startDb: -40, peakDb: -30, endDb: -40, peakAtS: 8 }), 'swell'), 4);   // loudest at the end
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

const { voiceCentre, startShift, writtenKey, keyName } = require('../src/flight');
const { SONGS } = require('../src/songbook');
test('song key: the singer\'s centre from the check-up, else recent singing, else A3', () => {
    assert.deepStrictEqual(voiceCentre({}), { midi: 57, from: 'default' });
    const hz = (m) => 440 * 2 ** ((m - 69) / 12);
    const song = { result: { ok: true }, audio: Array.from({ length: 40 }, (_, i) => ({ t: i, f0: i % 5 ? hz(64 + (i % 3)) : null })) };
    const att = (m) => ({ result: { ok: true, targetMidi: m } });
    assert.deepStrictEqual(voiceCentre({ songs: [song], attempts: [att(64), att(66)] }), { midi: 65, from: 'recent' });
    assert.strictEqual(voiceCentre({ attempts: [att(48), att(50), att(52)] }).midi, 50);
    // Sung back in the check-up: target + cents, and an octave off counts where it was really sung.
    const cu = { match: [{ target: 60, cents: -20, octave: 0 }, { target: 62, cents: 10, octave: -1 }, { target: 64, cents: null }, { target: 57, cents: 0, octave: 0 }] };
    const c = voiceCentre({ checkups: [cu], attempts: [att(70)] });
    assert.strictEqual(c.from, 'checkup'); assert.ok(Math.abs(c.midi - 57) < 1e-9, String(c.midi));
});
test('song key: the melody moves in whole semitones so its middle sits at the singer\'s centre, octave included', () => {
    const hb = SONGS.find((s) => /birthday|good morning/i.test(s.title)) || SONGS[0];
    const notes = hb.notes.map(([t, d, midi]) => ({ t, d, midi }));
    const med = (sh) => { const s = notes.map((n) => n.midi + sh).sort((a, b) => a - b); return s[s.length >> 1]; };
    for (const centre of [45, 50.4, 57, 64, 69.6]) {
        const sh = startShift(notes, centre);
        assert.ok(Number.isInteger(sh));
        assert.ok(Math.abs(med(sh) - centre) <= 1, `${centre}: ${sh}`);
    }
    assert.ok(startShift(notes, 69) - startShift(notes, 45) >= 23); // a low and a high voice: two octaves apart
    assert.strictEqual(startShift([], 60), 0);
});
test('song key: written key and its name once moved', () => {
    const ode = SONGS.find((s) => s.id === 'ode').notes.map(([t, d, midi]) => ({ t, d, midi }));
    const k = writtenKey(ode);
    assert.deepStrictEqual(k, { tonic: 0, mode: 'major' });
    assert.strictEqual(keyName(k, 2), 'D major');
    assert.strictEqual(keyName(k, -3), 'A major');
    assert.strictEqual(keyName(k, 14.2), 'D major');
    assert.deepStrictEqual(writtenKey([{ t: 0, midi: 62 }, { t: 1, midi: 67 }]), { tonic: 7, mode: 'major' });
});
test('song follower: berries start in the preset key; the first held note sets the key', () => {
    const notes = [64, 64, 65, 67, 67, 65, 64, 62].map((midi, i) => ({ t: i * 0.6, midi }));
    const f = makeFollower(notes, { shift: -7 });
    assert.strictEqual(f.at(0), 57); assert.strictEqual(f.at(3), 60); assert.strictEqual(f.key(), -7);
    let t = 0;
    for (let k = 0; k < 300; k += 20) f.feed(t += 20, 58.6);
    assert.ok(Math.abs(f.shift + 5.4) < 1e-9, String(f.shift));
    assert.strictEqual(f.key(), -5); assert.strictEqual(f.at(1), 58.6);
    assert.deepStrictEqual(f.got.map((g) => g.i), [0]);
});

test('berries: the melody moves by whole octaves, so an octave leap stays a leap', () => {
    // A long note, as analysis.js reports it: seconds in tune, wobble, end and loudness.
const note = (o = {}) => ({ ok: true, phraseS: o.len ?? 9, pitch: { inTuneS: o.inT ?? 9, lostCause: o.lost ?? null, wobbleCents: o.wob ?? 10, vibrato: null,
    sagCents: o.sag ?? 0, breakAtS: null, levelDropAtS: o.drop ?? null, level: o.level ?? null } });
test('five stars for an even note of the goal length with a clean end, not for a record', () => {
    assert.strictEqual(noteStars(note()), 5);
    assert.strictEqual(noteStars(note({ inT: 2, len: 2 })), 0);           // not a real note yet
    assert.strictEqual(noteStars(note({ inT: 5, len: 5 })), 4);           // short of the 8 s goal
    assert.strictEqual(noteStars(note({ inT: 20, len: 20 })), 5);         // longer earns nothing more
    assert.strictEqual(noteStars(note({ wob: 30 })), 4);                  // wobbly
    assert.strictEqual(noteStars(note({ sag: -40, lost: 'late', inT: 8.5 })), 3); // went flat at the end: air ran out
    assert.strictEqual(noteStars(note({ drop: 4 })), 4);                  // faded long before the end
    assert.strictEqual(noteChecks(note({ wob: 30 })).find((c) => !c.ok).text, 'an even sound, no wobble');
});
test('swell: louder, then softer, loudest in the middle, the note in place', () => {
    const sw = (level, o) => note({ ...o, level });
    assert.strictEqual(noteStars(sw({ startDb: -40, peakDb: -30, endDb: -40, peakAtS: 4.5 }), 'swell'), 5);
    assert.strictEqual(noteStars(sw({ startDb: -40, peakDb: -38, endDb: -40, peakAtS: 4.5 }), 'swell'), 2); // hardly louder
    assert.strictEqual(noteStars(sw({ startDb: -40, peakDb: -30, endDb: -32, peakAtS: 4.5 }), 'swell'), 3); // did not come back soft
    assert.strictEqual(noteStars(sw({ startDb: -40, peakDb: -30, endDb: -40, peakAtS: 8 }), 'swell'), 4);   // loudest at the end
});
const { makeFollower } = require('../src/flight');
    // Happy Birthday's shape: G G A G C B, G G A G D C, G G G' (the octave leap) E C B A.
    const mel = [55, 55, 57, 55, 60, 59, 55, 55, 57, 55, 62, 60, 55, 55, 67, 64, 60, 59, 57].map((midi, i) => ({ t: i * 500, midi }));
    const f = makeFollower(mel, { shift: 0 });
    for (const near of [55, 58, 61, 64, 67]) {
        const a = f.at(13, near), b = f.at(14, near);
        assert.strictEqual(b - a, 12, `near ${near}: ${a} → ${b}`);
    }
    assert.strictEqual(f.span, 12);
    assert.strictEqual(f.centre(null), 61);
});

// Long Flight: a chosen note counts in any octave (a low voice sings the on-screen A3 as A2).
test('pitchMetrics: a note sung an octave low still counts as in tune on the chosen note', () => {
    const { analyseAttempt } = require('../src/analysis.js');
    const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
    const audio = [];
    for (let t = 0; t <= 6000; t += 20) audio.push({ t, f0: t < 400 ? null : hz(45 + 0.1 * Math.sin(t / 150)), db: -20 });
    const att = { audio, targetMidi: 57, band: 50, chest: [], abdomen: [], pulse: [], liveOnset: 400, liveOffset: 6000 };
    const r = analyseAttempt(att, null);
    assert.ok(r.ok);
    assert.equal(r.pitch.octave, -1);
    assert.ok(r.pitch.inTuneS > 5, `inTuneS ${r.pitch.inTuneS}`);
    assert.ok(Math.abs(r.pitch.startCents) < 30);
    // Auto: no octave shift
    assert.equal(analyseAttempt({ ...att, targetMidi: null }, null).pitch.octave, 0);
});

test('song: the same note twice on one breath (a dip in level between syllables) is two berries', () => {
    const { makeFollower } = require('../src/flight');
    const notes = [64, 64, 65, 67, 67, 65].map((midi, i) => ({ t: i * 0.6, midi }));
    const f = makeFollower(notes);
    let t = 0;
    for (const n of notes) for (let k = 0; k < 600; k += 20) { t += 20; f.feed(t, n.midi, k >= 480 ? -40 : -24); } // a 6 dB+ dip at each syllable's end, the pitch kept
    assert.deepStrictEqual(f.got.map((g) => g.i), [0, 1, 2, 3, 4, 5]);
    assert.strictEqual(f.missed.length, 0);
    // A slow fade on one long note is not a new syllable.
    const g = makeFollower([{ t: 0, midi: 64 }, { t: 4, midi: 64 }]); // (held 2 s: shorter than the written 4 s)
    t = 0;
    for (let k = 0; k < 2000; k += 20) { t += 20; g.feed(t, 64, -24 - 10 * k / 2000); }
    assert.deepStrictEqual(g.got.map((x) => x.i), [0]);
});

test('song: the same note again with no break at all is picked once the held one has lasted its length', () => {
    const { makeFollower } = require('../src/flight');
    const notes = [64, 64, 65, 67, 67, 65, 64].map((midi, i) => ({ t: i * 0.6, midi }));
    const f = makeFollower(notes);
    let t = 0;
    // Fully legato, steady level: each note held 0.6 s, the repeats with no dip and no gap.
    for (const n of notes) for (let k = 0; k < 600; k += 20) { t += 20; f.feed(t, n.midi + 0.1 * Math.sin(t / 30), -24 + Math.sin(t / 90)); }
    assert.deepStrictEqual(f.got.map((g) => g.i), [0, 1, 2, 3, 4, 5, 6]);
    // A note held only half its length does not take the repeat.
    const g = makeFollower(notes);
    t = 0;
    for (let k = 0; k < 300; k += 20) { t += 20; g.feed(t, 64, -24); }
    assert.deepStrictEqual(g.got.map((x) => x.i), [0]);
});
