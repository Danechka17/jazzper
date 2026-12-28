'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { midiToHz } = require('../src/pitch');
const { parseMidi, pickMelodyTrack, monophonic, detectKey, sungNotes, alignMelody } = require('../src/melody');
const { analyseSong, analyseAttempt } = require('../src/analysis');

// A minimal Standard MIDI File: format 1, track 0 = tempo, then one track per note list.
function makeMidi(tracksNotes, { tpq = 480, bpm = 120, names = [] } = {}) {
    const vlq = (v) => { const o = [v & 0x7f]; while ((v >>= 7)) o.unshift((v & 0x7f) | 0x80); return o; };
    const chunk = (id, body) => [...id].map((c) => c.charCodeAt(0)).concat([(body.length >>> 24) & 255, (body.length >>> 16) & 255, (body.length >>> 8) & 255, body.length & 255], body);
    const us = Math.round(60e6 / bpm);
    const t0 = [0, 0xff, 0x51, 3, (us >> 16) & 255, (us >> 8) & 255, us & 255, 0, 0xff, 0x2f, 0];
    const tracks = tracksNotes.map((notes, k) => {
        const ev = [];
        for (const n of notes) { ev.push({ tick: n.beat * tpq, on: true, midi: n.midi }); ev.push({ tick: (n.beat + n.len) * tpq, on: false, midi: n.midi }); }
        ev.sort((a, b) => a.tick - b.tick || (a.on - b.on));
        const body = [];
        if (names[k]) { const nm = [...names[k]].map((c) => c.charCodeAt(0)); body.push(0, 0xff, 0x03, nm.length, ...nm); }
        let last = 0;
        for (const e of ev) { body.push(...vlq(Math.round(e.tick - last)), e.on ? 0x90 : 0x80, e.midi, e.on ? 90 : 0); last = Math.round(e.tick); }
        body.push(0, 0xff, 0x2f, 0);
        return chunk('MTrk', body);
    });
    const head = chunk('MThd', [0, 1, 0, tracks.length + 1, (tpq >> 8) & 255, tpq & 255]);
    return new Uint8Array([...head, ...chunk('MTrk', t0), ...tracks.flat()]);
}

// "Tune": 16 notes in G major, half a beat each with a rest after every 4 (phrases).
const TUNE = [67, 69, 71, 72, 74, 72, 71, 69, 67, 71, 74, 79, 78, 76, 74, 67];
const melodyNotes = () => TUNE.map((midi, i) => ({ beat: i + Math.floor(i / 4), len: 0.9, midi }));

test('MIDI: notes, seconds at the file tempo, melody track picked by name', () => {
    const chords = [{ beat: 0, len: 4, midi: 48 }, { beat: 0, len: 4, midi: 52 }, { beat: 0, len: 4, midi: 55 }, ...Array.from({ length: 8 }, (_, i) => ({ beat: i, len: 1, midi: 40 + i }))];
    const f = parseMidi(makeMidi([chords, melodyNotes()], { bpm: 120, names: ['Piano', 'Lead vocal'] }));
    assert.strictEqual(f.tracks.length, 2);
    const k = pickMelodyTrack(f.tracks);
    assert.strictEqual(f.tracks[k].name, 'Lead vocal');
    const n = f.tracks[k].notes;
    assert.strictEqual(n.length, 16);
    assert.ok(Math.abs(n[4].t - 2.5) < 1e-6, `5th note at beat 5 = 2.5 s, got ${n[4].t}`);
    assert.ok(Math.abs(n[0].d - 0.45) < 1e-6);
    assert.deepStrictEqual(monophonic(f.tracks[0].notes).slice(0, 1).map((x) => x.midi), [55]);
    assert.throws(() => parseMidi(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14])));
});

// Sing the tune: tempo `slow` x the file, `shift` semitones, with optional wrong notes and a sag
// at the end of each phrase. Audio frames every 20 ms; voice only (no camera needed here).
function singTune({ slow = 1.3, shift = -2, wrong = {}, start = 3000, sag = 0, octave = 0 } = {}) {
    const audio = [];
    const notes = TUNE.map((midi, i) => ({ t: (i + Math.floor(i / 4)) * 500 * slow, d: 450 * slow, midi: midi + shift + 12 * octave + (wrong[i] || 0) }));
    const end = start + notes.at(-1).t + notes.at(-1).d + 2000;
    for (let t = 0; t <= end; t += 20) {
        const n = notes.find((x) => t - start >= x.t && t - start < x.t + x.d);
        let f0 = null;
        if (n) {
            const into = (t - start - n.t) / n.d;
            const c = 4 * Math.sin(t / 30) + (sag && (notes.indexOf(n) % 4 === 3) && into > 0.5 ? sag : 0);
            f0 = midiToHz(n.midi) * Math.pow(2, c / 1200);
        }
        audio.push({ t, f0, db: n ? -20 : -70 });
    }
    return { audio, chest: [], notes };
}

test('key: a verse in G major is heard as G major', () => {
    const s = singTune({ shift: 0 });
    const k = detectKey(sungNotes(s.audio, 0, 1e9));
    assert.strictEqual(k.name, 'G major');
});

test('melody: lined up despite another key, octave and tempo; the wrong note is found', () => {
    const mel = parseMidi(makeMidi([melodyNotes()])).tracks[0].notes;
    const s = singTune({ slow: 1.35, shift: -2, octave: -1, wrong: { 9: 2 } }); // note 10: B -> C#, i.e. 2 semitones too high
    const spans = [{ onset: 3000, offset: s.audio.at(-1).t }];
    const al = alignMelody(s.audio, spans, mel);
    assert.strictEqual(al.shift, -2);
    assert.strictEqual(al.octave, -1);
    assert.ok(al.cost < 0.6, `cost ${al.cost}`);
    const bad = al.notes.filter((x) => Math.abs(x.errCents) > 70);
    assert.deepStrictEqual(bad.map((x) => x.i), [9]);
    assert.ok(Math.abs(bad[0].errCents - 200) < 30);
    assert.ok(al.notes.length >= 14, `matched ${al.notes.length}`);
});

test('song: clean phrases without a melody; with a melody the wrong note marks its phrase', () => {
    const mel = { notes: parseMidi(makeMidi([melodyNotes()])).tracks[0].notes };
    const s = singTune({ slow: 1.2, shift: 0, wrong: { 5: -2 } });
    const att = { audio: s.audio, chest: [] };
    const free = analyseSong(att, null);
    assert.strictEqual(free.ok, true);
    assert.strictEqual(free.phrases.length, 4);
    assert.strictEqual(free.key.name, 'G major');
    assert.ok(free.phrases[0].clean, JSON.stringify(free.phrases[0].issues));
    const withRef = analyseSong(att, null, mel);
    assert.strictEqual(withRef.ref.ok, true);
    assert.strictEqual(withRef.ref.wrong, 1);
    assert.deepStrictEqual(withRef.phrases.map((p) => p.issues.includes('note')), [false, true, false, false]);
    assert.deepStrictEqual(withRef.phrases[1].wrong, [{ want: 'C5', sung: 'Bb4' }]);
    assert.strictEqual(withRef.cleanN, 3);
    // Berries are counted out of the part sung (first to last matched note) and the whole song is known.
    const ks = withRef.phrases.flatMap((p) => p.refNotes || []).map((x) => x.k);
    assert.strictEqual(withRef.ref.span, Math.max(...ks) - Math.min(...ks) + 1);
    assert.strictEqual(withRef.ref.total, mel.notes.length);
    assert.ok(withRef.ref.span <= withRef.ref.total);
    // Another song entirely: the match is refused instead of reporting nonsense.
    const other = { notes: [60, 61, 66, 65, 70, 59, 64, 63, 68, 62, 60, 67].map((midi, i) => ({ t: i * 0.7, d: 0.6, midi })) };
    const r2 = analyseSong(att, null, other);
    assert.strictEqual(r2.ref.ok, false);
});

test('note: in tune to the end, or where it was lost and why', () => {
    const note = ({ flatAt = null, startOff = 0 }) => {
        const audio = [];
        for (let t = 0; t <= 14000; t += 20) {
            const on = t >= 2000 && t <= 12000;
            const c = startOff + (flatAt != null && t - 2000 > flatAt ? -45 : 3 * Math.sin(t / 150));
            audio.push({ t, f0: on ? midiToHz(57) * Math.pow(2, c / 1200) : null, db: on ? -20 : -70 });
        }
        return analyseAttempt({ audio, chest: [], targetMidi: 57 }, null).pitch;
    };
    const held = note({});
    assert.strictEqual(held.lostCause, null);
    assert.ok(Math.abs(held.inTuneS - 10) < 0.2);
    const late = note({ flatAt: 8000 });
    assert.strictEqual(late.lostCause, 'late');
    assert.strictEqual(late.lostDir, 'flat');
    assert.ok(Math.abs(late.inTuneS - 8) < 0.3, `got ${late.inTuneS}`);
    assert.strictEqual(note({ flatAt: 3000 }).lostCause, 'early');
    const off = note({ startOff: -45 });
    assert.strictEqual(off.lostCause, 'start');
    assert.strictEqual(off.inTuneS, 0);
});

test('melody: realistic singing (rubato, scoops, vibrato, gaps, dropouts) finds exactly the wrong notes', () => {
    let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const mel = []; let t = 0;
    const pitches = [64, 65, 67, 72, 72, 71, 69, 67, 62, 64, 65, 71, 71, 69, 67, 65, 60, 62, 64, 69, 69, 67, 65, 64, 63, 64, 66, 67, 69, 67, 64, 62];
    pitches.forEach((m, i) => { const d = [0.25, 0.5, 0.5, 1.0][(i * 3) % 4]; mel.push({ t, d, midi: m }); t += d; if (i % 8 === 7) t += 0.6; });
    const sing = (wrong, tempo) => {
        const audio = [], sched = []; let cur = 1000;
        mel.forEach((n, i) => { const st = tempo * (0.8 + 0.45 * rnd()); sched.push({ t0: cur, t1: cur + n.d * 1000 * st - 40, m: n.midi - 5 + (wrong[i] || 0) }); cur += n.d * 1000 * st; if (i % 8 === 7) cur += 700; });
        for (let tt = 0; tt < cur + 1500; tt += 20) {
            const n = sched.find((x) => tt >= x.t0 && tt < x.t1);
            let f0 = null;
            if (n && rnd() > 0.04) {
                const into = tt - n.t0;
                const c = (into < 120 ? -80 * (1 - into / 120) : 0) + (n.t1 - n.t0 > 400 && into > 250 ? 40 * Math.sin(2 * Math.PI * 5.5 * tt / 1000) : 0) - 15;
                f0 = midiToHz(n.m) * Math.pow(2, c / 1200);
            }
            audio.push({ t: tt, f0, db: f0 ? -20 : -70 });
        }
        return audio;
    };
    const { songPhrases } = require('../src/analysis');
    // Lines out of order (phrase 3, 1, 4, 2): matched phrase by phrase, the same wrong notes found.
    {
        const wrong = { 5: 2, 13: -1, 26: 3 }, audio = [], sched = []; let cur = 1000;
        for (const ph of [2, 0, 3, 1]) for (let q = 0; q < 8; q++) { const i = ph * 8 + q, n = mel[i]; const st = 1.2 * (0.8 + 0.45 * rnd()); sched.push({ t0: cur, t1: cur + n.d * 1000 * st - 40, m: n.midi - 5 + (wrong[i] || 0) }); cur += n.d * 1000 * st; if (q === 7) cur += 900; }
        for (let tt = 0; tt < cur + 1500; tt += 20) {
            const n = sched.find((x) => tt >= x.t0 && tt < x.t1);
            const f0 = n ? midiToHz(n.m) * Math.pow(2, ((tt - n.t0 < 120 ? -80 * (1 - (tt - n.t0) / 120) : 0) - 15) / 1200) : null;
            audio.push({ t: tt, f0, db: f0 ? -20 : -70 });
        }
        const al = alignMelody(audio, songPhrases(audio), mel);
        assert.strictEqual(al.mode, 'phrase by phrase');
        assert.deepStrictEqual([...new Set(al.notes.filter((n) => Math.abs(n.errCents) > 70 && n.mostlyOff).map((n) => n.i))].sort((a, b) => a - b), [5, 13, 26]);
    }
    for (const tempo of [0.8, 1.25]) {
        for (const wrong of [{}, { 5: 2, 13: -1, 26: 3 }]) {
            const audio = sing(wrong, tempo);
            const al = alignMelody(audio, songPhrases(audio), mel);
            assert.strictEqual(al.shift, -5);
            assert.ok(al.matched >= 20, `judged ${al.matched}`);
            const bad = al.notes.filter((n) => Math.abs(n.errCents) > 70 && n.mostlyOff).map((n) => n.i);
            assert.deepStrictEqual(bad, Object.keys(wrong).map(Number), `tempo ${tempo}`);
        }
    }
});
