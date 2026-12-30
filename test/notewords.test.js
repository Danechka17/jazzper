'use strict';
const test = require('node:test');
const assert = require('node:assert');
const noteWords = require('../src/notewords');

const take = (n, inT, o = {}) => ({ id: `a${n}`, n, targetMidi: 57, task: o.task, result: { ok: true, phraseS: inT + 0.3, targetMidi: 57,
    pitch: { inTuneS: inT, lostCause: o.lost ?? null, lostDir: o.dir ?? null, wobbleCents: o.wob ?? 10, sagCents: 0, breakAtS: null, levelDropAtS: null, startCents: 0, level: o.level ?? null } } });

test('best and record lines compare takes on the same note; a swell is its own kind', () => {
    const data = { attempts: [take(1, 5), take(2, 9), take(3, 7), take(4, 6, { task: 'swell' })] };
    const w = noteWords(() => data);
    assert.strictEqual(w.bestOf(data.attempts[2]).id, 'a2');
    assert.strictEqual(w.bestOf(data.attempts[3]), null);             // no earlier swell
    assert.match(w.compareLine(data.attempts[2]), /record on A3: <b>9\.0 s<\/b>/);
    assert.notStrictEqual(w.groupOf(data.attempts[3]), w.groupOf(data.attempts[0]));
});
test('the tip names the first star still missing', () => {
    const data = { attempts: [take(1, 5), take(2, 9, { wob: 40 }), take(3, 9)] };
    const w = noteWords(() => data);
    assert.match(w.nextStarTip(data.attempts[0]), /Aim for 8 s/);
    assert.match(w.nextStarTip(data.attempts[1]), /even/);
    assert.match(w.nextStarTip(data.attempts[2]), /Five stars/);
    assert.strictEqual(w.starsOf(data.attempts[2]), 5);
    assert.match(w.causeAdvice(take(4, 6, { lost: 'late', dir: 'flat' })).cause, /air was running out/);
});
