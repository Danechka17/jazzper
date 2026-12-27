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
