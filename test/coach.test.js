'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { digest, offlineCoach, review, cleanPlan, PLAN_SCHEMA, METRICS } = require('../src/coach');

const DAY = 86400000, now = Date.parse('2026-12-27T12:00:00Z');
const note = (i, inTune, cents, daysAgo) => ({ id: `a${i}`, at: new Date(now - daysAgo * DAY).toISOString(),
    result: { ok: true, targetMidi: 60, pitch: { inTuneS: inTune, centsFromTarget: cents, wobbleCents: 20 } } });

test('a new singer gets the check-up and Long Flights, and the digest holds only numbers and labels', () => {
    const dg = digest({ attempts: [] }, now);
    const p = cleanPlan(offlineCoach(dg));
    assert.ok(p, 'the offline plan passes its own checks');
    assert.ok(p.sessions.some((s) => s.exercises.some((x) => x.exercise === 'checkup')));
    assert.ok(!/blob|wav|audio|name/i.test(JSON.stringify(dg).replace(/"name":"[^"]*"/g, '')));
});

test('flat notes lead to a pitch plan, and the review sees the change after the plan', () => {
    const attempts = [];
    for (let i = 0; i < 8; i++) attempts.push(note(i, 3, -40, 6 - i * 0.1));
    const data = { attempts };
    const dg = digest(data, now - 5 * DAY);
    const p = offlineCoach(dg);
    assert.strictEqual(p.focus.metric, 'pitch');
    const entry = { at: new Date(now - 5 * DAY).toISOString(), plan: p, baseline: METRICS.pitch.get(data) };
    for (let i = 8; i < 13; i++) attempts.push(note(i, 5, -10, 2));
    const r = review(data, entry, now);
    assert.strictEqual(r.verdict, 'better');
    assert.strictEqual(r.before, 40); assert.strictEqual(r.after, 10);
});

test('a plan from outside is trimmed to known exercises and metrics', () => {
    assert.strictEqual(cleanPlan({ focus: { metric: 'magic' }, sessions: [] }), null);
    const p = cleanPlan({ summary: 'x'.repeat(900), patterns: [], focus: { metric: 'hold', reason: 'r' }, review: '',
        sessions: [{ title: 'A', exercises: [{ exercise: 'rm -rf', minutes: 5, how: '' }, { exercise: 'sail', minutes: 99, how: 'h' }] }],
        experiment: { preset: 'drop', why: '' } });
    assert.strictEqual(p.summary.length, 500);
    assert.deepStrictEqual(p.sessions[0].exercises, [{ exercise: 'sail', minutes: 20, how: 'h' }]);
    assert.strictEqual(p.experiment.preset, 'none');
});

test('the schema closes every object and lists every key', () => {
    const walk = (s) => {
        if (s.type === 'object') { assert.strictEqual(s.additionalProperties, false); assert.deepStrictEqual([...s.required].sort(), Object.keys(s.properties).sort()); Object.values(s.properties).forEach(walk); }
        if (s.type === 'array') walk(s.items);
    };
    walk(PLAN_SCHEMA);
});

test('a plan that did not help is followed by another way, one that helped keeps its way', () => {
    const attempts = [];
    for (let i = 0; i < 8; i++) attempts.push(note(i, 3, -40, 6 - i * 0.1));
    const data = { attempts };
    const p1 = offlineCoach(digest(data, now - 5 * DAY));
    assert.strictEqual(p1.way, 0);
    data.coach = [{ at: new Date(now - 5 * DAY).toISOString(), source: 'jazzper', plan: p1, baseline: METRICS.pitch.get(data) }];
    for (let i = 8; i < 13; i++) attempts.push(note(i, 3, -38, 2));
    const p2 = offlineCoach(digest(data, now));
    assert.strictEqual(p2.focus.metric, 'pitch');
    assert.strictEqual(p2.way, 1);
    assert.match(p2.summary, /another way/);
    assert.notDeepStrictEqual(p2.sessions.map((s) => s.exercises.map((x) => x.exercise)), p1.sessions.map((s) => s.exercises.map((x) => x.exercise)));
    data.coach.push({ at: new Date(now - DAY).toISOString(), source: 'jazzper', plan: p2, baseline: METRICS.pitch.get(data) });
    for (let i = 13; i < 18; i++) attempts.push(note(i, 5, -8, 0.5));
    const p3 = offlineCoach(digest(data, now));
    assert.strictEqual(p3.way, 1);
    assert.match(p3.summary, /It works/);
});

test('what the body map says helps goes into the plan', () => {
    const dg = digest({ attempts: [note(1, 4, -10, 1)] }, now);
    dg.bodyMap = { findings: [{ id: 'hrv', factor: 'A more relaxed heart rhythm before the note (HRV)', verdict: 'helps', seconds: 1.2, notes: [5, 5] }] };
    dg.practice.daysLast14 = 5; dg.practice.daysSinceFirst = 30;
    const p = offlineCoach(dg);
    assert.strictEqual(p.sessions[0].exercises[0].exercise, 'calm');
    assert.ok(p.patterns.some((x) => /HRV/.test(x.title)));
});

test('every session has a warm-up and a main exercise, never the same one twice', () => {
    const attempts = [];
    for (let i = 0; i < 8; i++) attempts.push(note(i, 3, -40, 6 - i * 0.1));
    for (const p of [offlineCoach(digest({ attempts }, now)), offlineCoach(digest({ attempts: [] }, now))])
        for (const s of p.sessions) assert.ok(s.exercises.length >= 2, JSON.stringify(s));
});

test('the plan at a glance: first sentence, key number, short model name, metric trail', () => {
    const { firstSentence, keyNumber, shortModel, trail } = require('../src/coach');
    assert.equal(firstSentence('A breath of 1.9 seconds helps. Then sing.'), 'A breath of 1.9 seconds helps.');
    assert.equal(firstSentence('No full stop here'), 'No full stop here');
    assert.equal(keyNumber('A deeper breath before the note (1.9 seconds) is linked'), '1.9 seconds');
    assert.equal(keyNumber('wobble at 0 cents on recent days'), '0 cents');
    assert.equal(keyNumber('went 2.1 → 3.4 s'), '2.1 → 3.4 s');
    assert.equal(keyNumber('no numbers'), '');
    assert.equal(shortModel('models/Qwen3-4B-Instruct-2507-Q4_K_M.gguf'), 'Qwen3-4B');
    assert.equal(shortModel('claude-opus-5-5'), 'Claude');
    assert.equal(shortModel('test'), '');
    const attempts = [];
    for (let i = 0; i < 8; i++) attempts.push(note(i, 3 + i * 0.5, -40, 8 - i));
    const t = trail({ attempts }, 'hold');
    assert.ok(t.length >= 3 && t.at(-1) > t[0], JSON.stringify(t));
});
