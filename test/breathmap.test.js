'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { songGrid, takeaway, trend, mapPhrases } = require('../src/breathmap');

// A song attempt from phrase specs: [lenS, issues, gapS, breathX, melody span [k0, k1] or null].
let nextN = 1;
function song(specs, { melody = false, tempo = 1 } = {}) {
    let t = 1000;
    const phrases = specs.map(([len, issues = [], gap = 1.2, bx = 2.5, span = null], k) => {
        if (k) t += gap * 1000 * tempo;
        const p = { i: k + 1, onset: t, offset: t + len * 1000 * tempo, lenS: len, gapS: k ? gap : null, breathX: bx, issues, clean: !issues.length };
        if (span) p.refNotes = Array.from({ length: span[1] - span[0] + 1 }, (_, q) => ({ k: span[0] + q, verdict: 'ok' }));
        t = p.offset;
        return p;
    });
    const n = nextN++;
    return { id: `s${n}`, n, createdAt: `2026-12-2${n % 10}T10:00:00Z`, result: { ok: true, phrases, ref: melody ? { ok: true } : null } };
}

test('songGrid: rows follow the most common phrasing; extra breaths and joined phrases are marked', () => {
    const a = song([[3], [3, ['air']], [4, ['air'], 0.4], [3]]);
    const b = song([[3], [1.4], [1.4], [4, ['air'], 0.5], [3]]); // phrase 2 split in two: an extra breath
    const c = song([[3], [3], [4, [], 0.9], [3]]);
    const g = songGrid([a, b, c]);
    assert.strictEqual(g.rows.length, 4);
    assert.strictEqual(g.refId, c.id, 'latest attempt with the common phrase count');
    assert.deepStrictEqual(g.cells[1].map((x) => x.state), ['air', 'clean', 'clean']);
    assert.ok(g.cells[1][1].split && g.cells[1][1].phrases.length === 2, 'two phrases in one row');
    assert.deepStrictEqual(g.cells[2].map((x) => x.state), ['air', 'air', 'clean']);
    assert.deepStrictEqual(g.cells[2].map((x) => x.late), [true, true, false], 'breath snatched in a pause under 0.6 s');
    const d = song([[3], [7.6], [3]]); // phrases 2 and 3 sung in one breath
    const g2 = songGrid([a, c, d]);
    const st = g2.cells.map((r) => r[2].state);
    assert.ok(st[0] === 'clean' && st[3] === 'clean' && [st[1], st[2]].sort().join() === 'clean,joined', st.join());
    assert.strictEqual(songGrid([a]), null, 'needs two attempts');
});

test('mapPhrases: by melody notes when both attempts were matched to the melody, even at another tempo', () => {
    const ref = song([[2, [], 1, 2, [0, 5]], [2, [], 1, 2, [6, 11]], [2, [], 1, 2, [12, 17]]], { melody: true });
    // Much slower, with a long first pause: by position phrase 2 would land on row 1; by melody it is row 2.
    const r = song([[2, [], 1, 2, [0, 5]], [1, [], 6, 2, [6, 8]], [1, [], 0.5, 2, [9, 11]], [2, [], 1, 2, [12, 17]]], { melody: true, tempo: 1.6 });
    assert.deepStrictEqual(mapPhrases(ref.result, r.result), [0, 1, 1, 2]);
});

test('takeaway: the phrase that runs out of air most often, with what to try', () => {
    const late = [song([[3], [5, ['air'], 0.4]]), song([[3], [5, ['air'], 0.5]]), song([[3], [5, [], 1.0]]), song([[3], [5, ['air'], 0.3]])];
    const t = takeaway(songGrid(late));
    assert.strictEqual(t.kind, 'air');
    assert.match(t.text, /^Phrase 2 runs out of air in 3 of 4 attempts: the breath before it comes late/);
    const small = [song([[3, [], 1, 3], [5, ['air'], 1.2, 1.2]]), song([[3, [], 1, 3], [5, ['air'], 1.2, 1.3]]), song([[3, [], 1, 3.2], [5, [], 1.2, 3]])];
    assert.match(takeaway(songGrid(small)).text, /smaller breath than your others/);
    const better = [song([[3], [5, ['air']]]), song([[3], [5, ['air']]]), song([[3], [5]])];
    assert.match(takeaway(songGrid(better)).text, /It held in your latest attempt ✓$/);
    const tune = [song([[3, ['tune']], [3]]), song([[3, ['tune']], [3]])];
    assert.match(takeaway(songGrid(tune)).text, /^Phrase 1 goes off pitch in 2 of 2 attempts/);
    const clean = [song([[3], [3]]), song([[3], [3]])];
    assert.strictEqual(takeaway(songGrid(clean)).text, 'Every phrase ended clean in both attempts ✓');
    const once = [song([[3], [3]]), song([[3], [3, ['air']]]), song([[3], [3]])];
    assert.match(takeaway(songGrid(once)).text, /^Phrase 2 runs out of air in 1 of 3 attempts/, 'one failure is still named, never "all clean"');
});

test('trend: clean phrases in the first and the latest attempt', () => {
    const g = songGrid([song([[3, ['air']], [3, ['air']], [3]]), song([[3], [3, ['air']], [3]]), song([[3], [3], [3]])]);
    assert.deepStrictEqual(trend(g), { first: { n: g.cols[0].n, clean: 1, of: 3, air: 2 }, latest: { n: g.cols[2].n, clean: 3, of: 3, air: 0 }, dir: 'up' });
});
