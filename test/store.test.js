'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { compact } = require('../src/store');

test('store: compacting drops the copied flags, rounds curves, keeps everything else, runs once', () => {
    const att = {
        id: 'a1', result: { phraseS: 7.123456789 },
        audio: [{ t: 1798218917719.6667123, f0: 174.68, db: -49.3 }],
        chest: [{ t: 1798218916052.0361234, v: 0.04392131045460701, s: true }],
        talking: [{ t: 1798218917719.6667, detected: true }],
    };
    const d = { attempts: [att], songs: [], checks: [{ kind: 'calm', snaps: { before: { pulse: 80.123456 } } }] };
    compact(d);
    assert.strictEqual(att.talking, undefined);
    assert.strictEqual(att.audio[0].t, 1798218917719.667);
    assert.strictEqual(att.chest[0].t, 1798218916052.036);
    assert.strictEqual(att.chest[0].v, 0.0439213);
    assert.strictEqual(att.audio[0].f0, 174.68);
    assert.strictEqual(att.result.phraseS, 7.123456789); // results are not touched
    assert.strictEqual(d.checks[0].snaps.before.pulse, 80.123456);
    att.chest[0].v = 0.123456789; compact(d); // already compacted: left alone
    assert.strictEqual(att.chest[0].v, 0.123456789);
});

test('a save writes exactly what JSON.stringify writes, and a curve that changed is written anew', () => {
    const { toJson } = require('../src/store');
    const curve = (n, k = 1) => Array.from({ length: n }, (_, i) => ({ t: i * 20.5, v: Math.sin(i) * k, db: i % 7 ? -30 : null }));
    const d = { consent: true, calib: { at: 1, x: undefined }, attempts: [{ id: 'a', audio: curve(300), chest: curve(80, 2), short: curve(10), result: { ok: true, pitch: null }, f: () => 1, u: undefined }, undefined, null],
        songs: [{ audio: curve(60), name: 'é "q" \u2028' }], checks: [], valley: { best: { 1: 3 } }, missing: undefined };
    assert.strictEqual(toJson(d), JSON.stringify(d));
    assert.strictEqual(toJson(d), JSON.stringify(d)); // second time from the cached text
    d.attempts[0].audio.push({ t: 99999, v: 1 });
    d.attempts[0].chest = curve(90, 3);
    assert.strictEqual(toJson(d), JSON.stringify(d));
});

test('a save keeps the curves in entries of their own; loading puts them back; a deleted take leaves none behind', () => {
    const { writeTo, inflate, toJson, _reset } = require('../src/store');
    _reset();
    const mem = new Map(), ls = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k), key: (i) => [...mem.keys()][i] ?? null, get length() { return mem.size; } };
    const curve = (n, k) => Array.from({ length: n }, (_, i) => ({ t: i * 20, v: i * k }));
    const d = { consent: true, attempts: [{ id: 'a', audio: curve(200, 1), chest: curve(60, 2), result: { ok: true } }, { id: 'b', audio: curve(100, 3) }], songs: [], checks: [{ kind: 'calm', chest: curve(70, 4) }] };
    const whole = JSON.stringify(d);
    const main = writeTo(ls, d);
    assert.ok(main.length < whole.length / 5);
    assert.strictEqual([...mem.keys()].filter((k) => k.startsWith('vocal-lab.v1.c.')).length, 4);
    assert.strictEqual(JSON.stringify(inflate(JSON.parse(mem.get('vocal-lab.v1')), ls.getItem)), whole);
    let sets = 0; const set0 = ls.setItem; ls.setItem = (k, v) => { sets++; set0(k, v); };
    d.attempts.push({ id: 'c', audio: curve(80, 5) }); writeTo(ls, d);
    assert.strictEqual(sets, 2); // the new curve and the main entry only
    d.attempts.splice(0, 1); writeTo(ls, d);
    assert.strictEqual([...mem.keys()].filter((k) => k.startsWith('vocal-lab.v1.c.')).length, 3);
    assert.strictEqual(JSON.stringify(inflate(JSON.parse(mem.get('vocal-lab.v1')), ls.getItem)), JSON.stringify(d));
    assert.strictEqual(toJson(d), JSON.stringify(d)); // the whole text (the study mirror) is unchanged
    // An old single blob loads as it is.
    assert.strictEqual(JSON.stringify(inflate(JSON.parse(whole), () => null)), whole);
});

test('long arrays inside a result (the pitch contour) are kept apart too, and come back the same', () => {
    const { writeTo, inflate, toJson, _reset } = require('../src/store');
    _reset();
    const mem = new Map(), ls = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k), key: (i) => [...mem.keys()][i] ?? null, get length() { return mem.size; } };
    const d = { attempts: [{ id: 'a', result: { ok: true, pitch: { contour: Array.from({ length: 300 }, (_, i) => ({ t: i / 10, m: 60 + Math.sin(i) })), nums: Array.from({ length: 80 }, (_, i) => i * 0.5), names: Array.from({ length: 60 }, () => 'x') } } }], songs: [], checks: [] };
    const whole = JSON.stringify(d);
    const main = writeTo(ls, d);
    assert.ok(main.length < 1000, main.length);
    assert.strictEqual(JSON.stringify(inflate(JSON.parse(mem.get('vocal-lab.v1')), ls.getItem)), whole);
    assert.strictEqual(toJson(d), whole);
});
