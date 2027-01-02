'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { TOOLS, runTool, extractNumbers } = require('../src/agent/tools');
const { verifyPlan, dataNumbers } = require('../src/agent/verify');
const { runCoachAgent } = require('../src/agent/agent');
const { offlineCoach, digest } = require('../src/coach');

const DAY = 86400000, now = Date.parse('2026-12-27T12:00:00Z');
const note = (i, inTune, cents, daysAgo) => ({ id: `a${i}`, createdAt: new Date(now - daysAgo * DAY).toISOString(), targetMidi: 60,
    audio: [{ t: 1, f0: 200 }], chest: [{ t: 1, v: 1 }],
    result: { ok: true, targetMidi: 60, phraseS: 8, pitch: { inTuneS: inTune, centsFromTarget: cents, wobbleCents: 20 }, breath: { prepDepthX: 1.4, prepDurationS: 3.2 } } });
function data() {
    const attempts = [];
    for (let i = 0; i < 6; i++) attempts.push(note(i, 3 + i * 0.1, -40, 12 - i));      // last week
    for (let i = 6; i < 12; i++) attempts.push(note(i, 5 + i * 0.1, -20, 5 - (i - 6) * 0.5)); // this week
    const checks = [{ kind: 'dandelion', at: new Date(now - 2 * DAY).toISOString(), stars: 2, rounds: [{ sec: 4.8, stars: 2 }, { sec: 3.3, stars: 1 }] },
        { kind: 'calm', at: new Date(now - 3 * DAY).toISOString(), snaps: { before: { pulse: 80, br: 16.8, eda: 0.01 }, during: { pulse: 77, br: 5.9, eda: 0.06 }, after: { pulse: 78, br: 12, eda: 0.02 } } }];
    return { attempts, checks, songs: [] };
}

test('numbers keep only numbers: no audio, no raw signals', () => {
    const n = extractNumbers(data(), now);
    const s = JSON.stringify(n);
    assert.ok(!/"(audio|chest|abdomen|f0|contour|valid|conf)":/.test(s));
    assert.strictEqual(n.notes.length, 12);
});

test('every tool answers over the numbers and never throws', () => {
    const n = extractNumbers(data(), now);
    for (const t of TOOLS) {
        const r = runTool(n, t.name, {});
        assert.ok(r && !r.error, `${t.name}: ${JSON.stringify(r).slice(0, 80)}`);
    }
    assert.strictEqual(runTool(n, 'get_recent_long_notes', { count: 3 }).notes.length, 3);
    assert.strictEqual(runTool(n, 'get_recent_long_notes', { count: 'x' }).notes.length, 8);
    assert.match(runTool(n, 'delete_everything').error, /Unknown tool/);
    assert.deepStrictEqual(runTool(n, 'get_calm_down_results').sessions[0].during, { pulse: 77, breathsPerMin: 5.9, eda: 0.06 });
});

test('the week comparison splits the notes at seven days', () => {
    const c = runTool(extractNumbers(data(), now), 'compare_this_week_with_last_week');
    assert.strictEqual(c.thisWeek.longNotes + c.lastWeek.longNotes, 12);
    assert.ok(c.thisWeek.medianInTuneS > c.lastWeek.medianInTuneS);
    assert.ok(c.thisWeek.medianDistanceCents < c.lastWeek.medianDistanceCents);
});

const goodPlan = (over = {}) => ({ summary: 'Your notes stay in tune about 5.7 s now.', patterns: [], focus: { metric: 'hold', reason: 'Long notes come from steady air.' },
    sessions: [1, 2, 3].map((i) => ({ title: `S${i}`, exercises: [{ exercise: 'note', minutes: 8, how: 'Slow air.' }, { exercise: 'sail', minutes: 5, how: 'Even sss.' }] })),
    review: '', experiment: { preset: 'none', why: '' }, ...over });

test('the verifier accepts numbers from the tools and rejects invented ones', () => {
    const n = extractNumbers(data(), now);
    const results = [runTool(n, 'get_recent_long_notes', { count: 8 })];
    const ok = verifyPlan(goodPlan({ summary: 'Your notes stay in tune about 5.7 s.' }), results, {});
    assert.ok(dataNumbers(results).includes(5.7), 'the data holds 5.7');
    assert.ok(ok.ok, JSON.stringify(ok.problems));
    const bad = verifyPlan(goodPlan({ summary: 'Your notes improved from 4.1 to 9.9 s.' }), results, {});
    assert.ok(!bad.ok && bad.problems.some((p) => p.kind === 'number' && p.detail === '9.9'));
});

test('the verifier catches a change between two shown numbers, minutes, spans, first person and flipped verdicts', () => {
    const results = [{ before: 40, after: 20 }];
    assert.ok(verifyPlan(goodPlan({ summary: 'Distance fell by 20 cents.' }), results, {}).ok, 'a difference of two data numbers is fine');
    assert.ok(verifyPlan(goodPlan({ summary: 'Practice 10 minutes a day.' }), results, {}).ok, 'minutes are the plan\'s own');
    const kinds = (p, ctx) => verifyPlan(p, results, ctx).problems.map((x) => x.kind);
    assert.ok(kinds(goodPlan({ summary: 'In two weeks you will be better.' }), {}).includes('time-span'));
    assert.ok(kinds(goodPlan({ summary: 'I think you are doing well.' }), {}).includes('first-person'));
    assert.ok(kinds(goodPlan({ review: 'The last plan helped a lot.' }), { hasLastPlan: false }).includes('no-last-plan'));
    assert.ok(kinds(goodPlan({ review: 'The last plan did not help.' }), { hasLastPlan: true, verdict: 'better' }).includes('verdict-flipped'));
    assert.ok(kinds(goodPlan({ review: 'The last plan helped.' }), { hasLastPlan: true, verdict: 'worse' }).includes('verdict-flipped'));
    assert.ok(kinds(goodPlan({ sessions: goodPlan().sessions.slice(0, 1) }), {}).includes('count'));
    const g = goodPlan(); g.sessions[0].exercises[0].exercise = 'rm -rf';
    assert.ok(kinds(g, {}).includes('exercise'));
});

// A scripted model: first asks for two tools, then writes a plan (bad the first time if asked to be).
function scripted({ firstPlan, secondPlan }) {
    let n = 0;
    return { name: 'test', provider: 'test', model: 'scripted-1', async chat({ tools, schema }) {
        n++;
        const usage = { input: 100, output: 20 };
        if (tools && n === 1) return { text: '', toolCalls: [{ id: 'c1', name: 'get_voice_profile', args: {} }, { id: 'c2', name: 'get_recent_long_notes', args: { count: 5 } }], usage, finishReason: 'functionCalls', ms: 1 };
        if (tools) return { text: 'ready', toolCalls: [], usage, finishReason: 'eogToken', ms: 1 };
        assert.ok(schema);
        const plan = n > 3 || !secondPlan ? (secondPlan || firstPlan) : firstPlan;
        return { text: JSON.stringify(plan), toolCalls: [], usage, finishReason: 'eogToken', ms: 1 };
    } };
}
function spans() {
    const log = [];
    return { log, enabled: true, content: false, span: async (s, fn) => { const attrs = { ...s.attributes }; log.push({ op: s.op, name: s.name, attrs }); return fn({ setAttribute: (k, v) => { attrs[k] = v; }, setAttributes: (a) => Object.assign(attrs, a), setStatus: (st) => { attrs.status = st.message; } }); }, capture() {}, messages: [], message(title, o) { this.messages.push({ title, ...o }); }, flush: async () => true };
}

test('the agent calls tools, verifies, and records the spans with tokens', async () => {
    const tr = spans();
    const r = await runCoachAgent({ numbers: extractNumbers(data(), now), backend: scripted({ firstPlan: goodPlan({ summary: 'Your notes stay in tune about 5.7 s.' }) }), tracer: tr });
    assert.strictEqual(r.source, 'agent'); assert.ok(!r.fellBack);
    assert.strictEqual(r.stats.toolCalls.length, 2);
    const ops = tr.log.map((s) => s.op);
    assert.strictEqual(ops[0], 'gen_ai.invoke_agent');
    assert.strictEqual(ops.filter((o) => o === 'gen_ai.execute_tool').length, 2);
    assert.ok(ops.filter((o) => o === 'gen_ai.chat').length >= 3);
    const chat = tr.log.find((s) => s.op === 'gen_ai.chat');
    assert.strictEqual(chat.attrs['gen_ai.usage.input_tokens'], 100); assert.strictEqual(chat.attrs['gen_ai.request.model'], 'scripted-1');
    assert.ok(!('gen_ai.input.messages' in chat.attrs) || chat.attrs['gen_ai.input.messages'] == null, 'no text without content mode');
    assert.ok(tr.log[0].attrs['gen_ai.usage.total_tokens'] > 0);
});

test('a plan with an invented number is sent back once, then accepted when fixed', async () => {
    const r = await runCoachAgent({ numbers: extractNumbers(data(), now), tracer: spans(),
        backend: scripted({ firstPlan: goodPlan({ summary: 'You gained 77.7 s.' }), secondPlan: goodPlan({ summary: 'Your notes stay in tune about 5.7 s.' }) }) });
    assert.strictEqual(r.source, 'agent');
    assert.strictEqual(r.stats.rejections.length, 1);
    assert.strictEqual(r.stats.rejections[0].problems[0].kind, 'number');
});

test('two bad plans in a row fall back to Jazzper\'s own plan', async () => {
    const bad = goodPlan({ summary: 'You gained 77.7 s.' });
    const nums = extractNumbers(data(), now);
    const r = await runCoachAgent({ numbers: nums, backend: scripted({ firstPlan: bad, secondPlan: bad }), tracer: spans() });
    assert.ok(r.fellBack); assert.strictEqual(r.failure, 'verifier'); assert.strictEqual(r.source, 'jazzper');
    assert.strictEqual(r.plan.focus.metric, offlineCoach(digest(data(), now)).focus.metric);
});

test('a model that throws falls back and the error is captured', async () => {
    const caught = [];
    const tr = { ...spans(), capture: (e) => caught.push(e) };
    const r = await runCoachAgent({ numbers: extractNumbers(data(), now), tracer: tr, backend: { name: 'x', provider: 'x', model: 'x', chat: async () => { throw new Error('boom'); } } });
    assert.ok(r.fellBack); assert.strictEqual(r.failure, 'error'); assert.strictEqual(caught.length, 1);
});

test('tracing is off without a DSN and, in a dry run, writes only numbers and timings', async () => {
    const fs = require('fs'), os = require('os'), path = require('path');
    const { initTracing } = require('../src/agent/trace');
    assert.strictEqual(initTracing({ dsn: '' }), null);
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'jz-trace-')), 'env.jsonl');
    const tr = initTracing({ dryRun: file, content: false, release: 'jazzper@test' });
    const r = await runCoachAgent({ numbers: extractNumbers(data(), now), tracer: tr, backend: scripted({ firstPlan: goodPlan({ summary: 'Your notes stay in tune about 5.7 s.' }) }) });
    await tr.flush();
    assert.strictEqual(r.source, 'agent');
    const spans = fs.readFileSync(file, 'utf8').trim().split('\n').flatMap((l) => JSON.parse(l)).flatMap((i) => i.payload.items || []);
    const ops = spans.map((s) => s.attributes['sentry.op']?.value);
    assert.ok(ops.includes('gen_ai.invoke_agent') && ops.includes('gen_ai.chat') && ops.includes('gen_ai.execute_tool'));
    const notDecide = JSON.stringify(spans.filter((s) => s.attributes['sentry.op']?.value !== 'gen_ai.decide')), all = JSON.stringify(spans);
    assert.ok(!notDecide.includes('gen_ai.input.messages') && !all.includes('gen_ai.tool.call.result') && !notDecide.includes('gen_ai.output.messages'), 'no text unless content mode');
    assert.ok(ops.includes('gen_ai.decide') && all.includes('[plan text not recorded]') && !all.includes('stay in tune'), 'the verifier span holds its questions and answers, not the plan');
    assert.ok(!/"f0"|"audio"|"chest"|"abdomen"|"contour"/.test(all), 'no signals');
    fs.rmSync(path.dirname(file), { recursive: true, force: true });
});

test('the OpenAI-compatible backend sends tools and a schema, and reads tool calls, tokens and llama-server timings', async () => {
    const { openaiBackend, toApi } = require('../src/agent/llm-openai');
    const sent = [];
    const fetchImpl = async (url, init) => {
        sent.push({ url, body: init?.body ? JSON.parse(init.body) : null });
        if (url.endsWith('/models')) return { ok: true, json: async () => ({ data: [{ id: 'qwen3-4b' }] }) };
        return { ok: true, json: async () => ({ id: 'cmpl-1', model: 'qwen3-4b', usage: { prompt_tokens: 900, completion_tokens: 30 }, timings: { prompt_ms: 812.4, predicted_ms: 600, cache_n: 700, prompt_per_second: 246 },
            choices: [{ finish_reason: 'tool_calls', message: { content: null, tool_calls: [{ id: 't1', type: 'function', function: { name: 'get_voice_profile', arguments: '{}' } }, { id: 't2', type: 'function', function: { name: 'get_recent_long_notes', arguments: '{"count":' } }] } }] }) };
    };
    const b = openaiBackend({ url: 'http://x/v1/', fetchImpl });
    assert.ok((await b.info()).ok); assert.strictEqual(b.model, 'qwen3-4b');
    const r = await b.chat({ messages: [{ role: 'system', content: 's' }, { role: 'user', content: 'u' }], tools: [{ name: 'get_voice_profile', description: 'd', parameters: { type: 'object', properties: {} } }], maxTokens: 50 });
    assert.strictEqual(sent[1].url, 'http://x/v1/chat/completions');
    assert.strictEqual(sent[1].body.tools[0].function.name, 'get_voice_profile');
    assert.deepStrictEqual(r.usage, { input: 900, output: 30, cached: 700 });
    assert.strictEqual(r.ttftMs, 812); assert.strictEqual(r.toolCalls.length, 2);
    assert.ok(r.toolCalls[1].args.__unparsed, 'broken JSON arguments are kept as a marker, not thrown');
    await b.chat({ messages: [{ role: 'user', content: 'u' }], schema: { type: 'object' } });
    assert.strictEqual(sent[2].body.response_format.type, 'json_schema');
    const api = toApi([{ role: 'assistant', content: '', toolCalls: [{ id: 'a', name: 'n', args: { count: 2 } }] }, { role: 'tool', id: 'a', name: 'n', content: '{}' }]);
    assert.strictEqual(api[0].tool_calls[0].function.arguments, '{"count":2}'); assert.strictEqual(api[1].tool_call_id, 'a');
});

test('a rejected plan shows in the decide span and as an issue per kind; an unknown tool is an issue too', async () => {
    const tr = spans();
    let n = 0;
    const backend = { name: 't', provider: 'llama.cpp', model: 'm', async chat({ tools }) {
        n++; const usage = { input: 10, output: 5, cached: 4 };
        if (tools && n === 1) return { text: '', toolCalls: [{ id: 'x', name: 'get_everything', args: {} }, { id: 'y', name: 'get_voice_profile', args: {} }], usage, finishReason: 'tool_calls' };
        if (tools) return { text: 'ok', toolCalls: [], usage, finishReason: 'stop' };
        return { text: JSON.stringify(n === 3 ? goodPlan({ summary: 'You gained 77.7 s.' }) : goodPlan({ summary: 'Keep the air slow.' })), toolCalls: [], usage, finishReason: 'stop' };
    } };
    const r = await runCoachAgent({ numbers: extractNumbers(data(), now), backend, tracer: tr });
    assert.strictEqual(r.source, 'agent'); assert.strictEqual(r.stats.unknownTools, 1); assert.strictEqual(r.stats.usage.cached, 16);
    const decide = tr.log.filter((s) => s.op === 'gen_ai.decide');
    assert.strictEqual(decide.length, 2);
    assert.strictEqual(JSON.parse(decide[0].attrs['gen_ai.output.messages'])[0].answers.numbers_grounded.probability, 0);
    assert.strictEqual(JSON.parse(decide[1].attrs['gen_ai.output.messages'])[0].answers.numbers_grounded.probability, 1);
    // one real tool read: the run is also reported as a plan written from too little data
    assert.deepStrictEqual(tr.messages.map((m) => m.fingerprint.join('/')), ['coach-tool/unknown', 'coach-thin-gather/m', 'coach-verifier/number']);
    const tool = tr.log.find((s) => s.op === 'gen_ai.execute_tool');
    assert.strictEqual(tool.attrs['error.type'], 'UnknownTool');
    const chat = tr.log.find((s) => s.op === 'gen_ai.chat');
    assert.strictEqual(chat.attrs['gen_ai.usage.cache_read.input_tokens'], 4); assert.strictEqual(chat.attrs['gen_ai.cost.total_tokens'], 0);
});

test('v2 verifier: unit-aware numbers, quoted lyrics and the week comparison', () => {
    const { verifyPlan: vp, explain } = require('../src/agent/verify');
    const results = [{ notes: [{ target: 58, cents: -39, wobble: 11, inTuneS: 3.4 }] }, { thisWeek: { longNotes: 6 }, lastWeek: { longNotes: 4 } }];
    const kinds = (summary, strict = true) => vp(goodPlan({ summary }), results, {}, { strict }).problems.map((p) => p.kind);
    assert.deepStrictEqual(kinds('Hold the note at 58 cents flat.'), ['wrong-unit'], 'a note number is not cents');
    assert.deepStrictEqual(kinds('Hold the note at 58 cents flat.', false), [], 'v1 let it through');
    assert.deepStrictEqual(kinds('Your notes sit 39 cents low and stay in tune 3.4 s.'), []);
    assert.deepStrictEqual(kinds('Sing "I\'m happy, I\'m free" softly.'), [], 'lyrics in quotes are not the coach speaking');
    assert.deepStrictEqual(kinds('Sing "I\'m happy" softly.', false), ['first-person']);
    assert.deepStrictEqual(kinds('You sang more this week than last week.'), []);
    assert.deepStrictEqual(vp(goodPlan({ summary: 'You are 32 cents from the note and match notes within 25 cents.' }), [...results, { metricsNow: { pitch: { unit: 'cents', now: 32 } } }, { skills: { match: { level: 2, value: 25 } } }], {}).problems, [], 'units named next to the number count');
    assert.ok(kinds('In two weeks you will be better.').includes('time-span'), 'other spans still fail');
    const plan = goodPlan({ summary: 'Hold the note at 58 cents flat.' });
    const note = explain(vp(plan, results, {}).problems, plan);
    assert.match(note, /In summary \("Hold the note at 58 cents flat\."\)/); assert.match(note, /note number is not cents/);
});

test('v2 agent goes straight to writing once every tool has answered (no thrown-away prose call)', async () => {
    const { TOOLS: all } = require('../src/agent/tools');
    let gathers = 0;
    const plan = goodPlan({ summary: 'Your notes stay in tune about 5.7 s.' });
    const mk = () => ({ name: 't', provider: 't', model: 'm', async chat({ tools }) {
        const usage = { input: 10, output: 5 };
        if (tools) { gathers++; return gathers === 1 ? { text: '', toolCalls: all.map((t, i) => ({ id: `c${i}`, name: t.name, args: {} })), usage, finishReason: 'tool_calls' } : { text: 'A long prose plan nobody reads.', toolCalls: [], usage, finishReason: 'stop' }; }
        return { text: JSON.stringify(plan), toolCalls: [], usage, finishReason: 'stop' };
    } });
    const v2 = await runCoachAgent({ numbers: extractNumbers(data(), now), backend: mk(), tracer: spans() });
    assert.strictEqual(gathers, 1); assert.ok(v2.stats.earlyWrite); assert.strictEqual(v2.stats.steps, 2);
    gathers = 0;
    const v1 = await runCoachAgent({ numbers: extractNumbers(data(), now), backend: mk(), tracer: spans(), profile: 'v1' });
    assert.strictEqual(gathers, 2); assert.strictEqual(v1.stats.steps, 3);
});

test('v3 verifier: numbers in key names, unit numbers in the app\'s text, instructions in a how-to, spelled session counts', () => {
    const { verifyPlan: vp } = require('../src/agent/verify');
    const results = [{ practice: { longNotesLast14: 0 } }, { habits: [{ id: 'highflat', evidence: 'high notes 35 cents flat' }] }, { notes: [{ cents: -41 }] }];
    const kinds = (over, level) => vp(goodPlan(over), results, {}, { level }).problems.map((p) => p.kind);
    assert.deepStrictEqual(kinds({ summary: 'No long notes in the last 14 days.' }, 3), []);
    assert.deepStrictEqual(kinds({ summary: 'No long notes in the last 14 days.' }, 2), ['number']);
    assert.deepStrictEqual(kinds({ summary: 'High notes sit 35 cents flat, all notes 41 cents.' }, 3), []);
    assert.deepStrictEqual(kinds({ summary: 'High notes sit 35 cents flat.' }, 2), ['wrong-unit']);
    const g = goodPlan({ summary: 'Keep the air slow.' }); g.sessions[0].exercises[0].how = 'Hold for 10 seconds, rest 10 seconds, 3 times.';
    assert.deepStrictEqual(vp(g, results, {}, { level: 3 }).problems, []);
    assert.ok(vp(g, results, {}, { level: 2 }).problems.some((p) => p.kind === 'number'));
    assert.deepStrictEqual(kinds({ summary: 'The plan has two sessions on air.' }, 3), []);
    assert.deepStrictEqual(kinds({ summary: 'Your notes improved by 99 cents.' }, 3), ['number'], 'claims still need data');
});

test('v3 meaning checks: depth in seconds, a measured zero, an instruction the exercise does not have', () => {
    const { verifyPlan } = require('../src/agent/verify');
    const base = (over) => ({ summary: 'Good work.', focus: { metric: 'hold', reason: 'Long notes.' }, review: '',
        sessions: [0, 1, 2].map(() => ({ title: 'Practice', exercises: [{ exercise: 'note', minutes: 4, how: 'Sing long notes.' }, { exercise: 'calm', minutes: 2, how: 'Follow the kite path.' }] })),
        patterns: [], experiment: { preset: 'none', why: '' }, ...over });
    const kinds = (p) => verifyPlan(p, [{ depth: 1.9, wobble: 0 }], {}).problems.map((x) => x.kind);
    assert.ok(kinds(base({ patterns: [{ title: 'Breath', evidence: 'A deeper breath before the note (1.9 seconds) helps.', why: '' }] })).includes('unit-meaning'));
    assert.ok(kinds(base({ patterns: [{ title: 'Steady', evidence: 'Wobble at 0 cents on recent days.', why: '' }] })).includes('zero-reading'));
    const hold = base(); hold.sessions[0].exercises[1].how = 'Inhale slowly, hold for 2 seconds, exhale slowly.';
    assert.ok(kinds(hold).includes('exercise-mismatch'));
    assert.deepEqual(kinds(base()).filter((k) => ['unit-meaning', 'zero-reading', 'exercise-mismatch'].includes(k)), []);
});

test('verifier: an honest "no earlier plan" is fine; a claim about a last plan that never was is not', () => {
    const { verifyPlan } = require('../src/agent/verify');
    const { METRICS } = require('../src/coach');
    const base = { summary: '', patterns: [], focus: { metric: Object.keys(METRICS)[0], reason: '' }, sessions: [1, 2, 3].map(() => ({ title: 'S', exercises: [{ exercise: 'note', minutes: 5, how: 'Hold one note.' }] })), review: '', experiment: { preset: 'none', why: '' } };
    const kinds = (summary) => verifyPlan({ ...base, summary }, [], { hasLastPlan: false }, { level: 3 }).problems.filter((p) => p.kind === 'no-last-plan');
    assert.strictEqual(kinds('No prior plan to reference.').length, 0);
    assert.strictEqual(kinds('There is no earlier plan yet.').length, 0);
    assert.strictEqual(kinds('Your last plan helped a lot.').length, 1);
    assert.strictEqual(kinds('Since the previous plan you improved.')[0].field, 'summary');
});

test('verifier: "no singing" in a hiss exercise is fine; "sing" is not', () => {
    const { verifyPlan } = require('../src/agent/verify');
    const { METRICS } = require('../src/coach');
    const mk = (how) => ({ summary: '', patterns: [], focus: { metric: Object.keys(METRICS)[0], reason: '' }, sessions: [1, 2, 3].map(() => ({ title: 'S', exercises: [{ exercise: 'sail', minutes: 5, how }] })), review: '', experiment: { preset: 'none', why: '' } });
    const n = (how) => verifyPlan(mk(how), [], { hasLastPlan: true }, { level: 3 }).problems.filter((p) => p.kind === 'exercise-mismatch').length;
    assert.strictEqual(n('One long even "sss" hiss, no singing.'), 0);
    assert.strictEqual(n('Hiss instead of singing.'), 0);
    assert.strictEqual(n('Sing the Sailboat song.'), 3);
});

test('verifier v5: causes the app does not measure, links the map does not back, changes told backwards, activities mixed up', () => {
    const { METRICS } = require('../src/coach');
    const results = [{ links: { findings: [{ id: 'depth', verdict: 'none' }, { id: 'hold', verdict: 'helps' }, { id: 'calm', verdict: 'unknown' }] } }, { values: [41, 37, 10, 14, 5, 100, 6] }];
    const base = { patterns: [], focus: { metric: Object.keys(METRICS)[0], reason: '' }, sessions: [1, 2, 3].map(() => ({ title: 'S', exercises: [{ exercise: 'note', minutes: 5, how: 'Keep your jaw loose and hold one note.' }] })), review: '', experiment: { preset: 'none', why: '' } };
    const kinds = (summary, level = 4) => verifyPlan({ ...base, summary }, results, { hasLastPlan: true }, { level }).problems.map((p) => p.kind);
    assert.deepEqual(kinds('You sing flat, likely from chest tension.'), ['unsupported-cause']);
    assert.deepEqual(kinds('A deeper breath before the note helps you stay in tune.'), ['unsupported-link']);
    assert.deepEqual(kinds('A deeper breath before the note may help: test it with the experiment.'), []);
    assert.deepEqual(kinds('Keeping the chest up helps your notes stay in tune.'), []); // the map says "helps"
    assert.deepEqual(kinds('Your wobble went higher (41 → 37 cents).'), ['wrong-direction']);
    assert.deepEqual(kinds('Your wobble rose from 10 to 14 cents.'), []);
    assert.deepEqual(kinds('Breathing tests show a low pulse during singing.'), ['wrong-activity']);
    assert.deepEqual(kinds('You did the belly test five times.'), []); // v5 reads "five" as 5, and 5 is in the data
    assert.deepEqual(kinds('You did the belly test five times.', 3), ['spelled-number']);
    assert.deepEqual(kinds('You sing flat, likely from chest tension.', 3), []); // v4 never looked
});

test('verifier v5: "improvement" for a worse number; a failing sentence can be trimmed, a failing summary cannot', () => {
    const { trimPlan } = require('../src/agent/verify');
    const { METRICS } = require('../src/coach');
    const results = [{ links: { findings: [{ id: 'depth', verdict: 'none' }] } }, { values: [12, 13, 41, 37] }];
    const mk = (summary, why) => ({ summary, patterns: [{ title: 'Wobble', evidence: 'Wobble is 13 cents.', why }], focus: { metric: Object.keys(METRICS)[0], reason: '' }, sessions: [1, 2, 3].map(() => ({ title: 'S', exercises: [{ exercise: 'note', minutes: 5, how: 'Hold one note.' }] })), review: '', experiment: { preset: 'none', why: '' } });
    const kinds = (p) => verifyPlan(p, results, { hasLastPlan: true }, { level: 4 }).problems.map((x) => x.kind);
    assert.deepEqual(kinds(mk('A small improvement in wobble (12 → 13 cents).', '')), ['wrong-verdict']);
    assert.deepEqual(kinds(mk('Wobble improved from 41 to 37 cents.', '')), []);
    const bad = mk('Your wobble is 13 cents.', 'Keep it steady. A deeper breath helps your tuning.');
    const v = verifyPlan(bad, results, { hasLastPlan: true }, { level: 4 });
    const t = trimPlan(bad, v.problems, results, { hasLastPlan: true }, { level: 4 });
    assert.strictEqual(t.removed, 1);
    assert.strictEqual(t.plan.patterns[0].why, 'Keep it steady.');
    const badSummary = mk('A deeper breath helps your tuning.', '');
    assert.strictEqual(trimPlan(badSummary, verifyPlan(badSummary, results, { hasLastPlan: true }, { level: 4 }).problems, results, { hasLastPlan: true }, { level: 4 }), null);
});

test('verifier v5: a change told in words is checked against the week comparison', () => {
    const { METRICS } = require('../src/coach');
    const wk = { thisWeek: { longNotes: 12, medianWobbleCents: 10, medianInTuneS: 4.3, medianDistanceCents: 7 }, lastWeek: { longNotes: 12, medianWobbleCents: 13, medianInTuneS: 4.3, medianDistanceCents: 4 } };
    const none = { thisWeek: { longNotes: 60, medianInTuneS: 4.6 }, lastWeek: { longNotes: 0, medianInTuneS: null } };
    const base = { patterns: [], focus: { metric: Object.keys(METRICS)[0], reason: '' }, sessions: [1, 2, 3].map(() => ({ title: 'S', exercises: [{ exercise: 'note', minutes: 5, how: 'Hold one note.' }] })), review: '', experiment: { preset: 'none', why: '' } };
    const kinds = (summary, w = wk) => verifyPlan({ ...base, summary }, [w], { hasLastPlan: true }, { level: 4 }).problems.filter((p) => p.kind !== 'number').map((p) => p.kind);
    assert.deepEqual(kinds('Wobble is high and has not improved from last week.'), ['wrong-verdict']);
    assert.deepEqual(kinds('Wobble has gone down since last week.'), []);
    assert.deepEqual(kinds('The distance from the note has increased this week.'), []);
    assert.deepEqual(kinds('This is a clear improvement from last week.', none), ['wrong-verdict']);
    assert.deepEqual(kinds('This week, focus on reducing wobble.'), []);
});

// ---- Evaluation options: ablations, fixed gathering, rules baseline, completeness ----
const { runRules, planCompleteness } = require('../src/agent/agent');
// A model that records what it is sent; it asks for all 7 tools in one round (ids and arguments as the fixed gatherer uses).
function recorder({ plans }) {
    const calls = []; let writes = 0;
    return { calls, name: 'rec', provider: 'rec', model: 'rec-1', async chat({ messages, tools, schema, maxTokens }) {
        calls.push({ tools: !!tools, schema, maxTokens, messages: JSON.parse(JSON.stringify(messages)) });
        const usage = { input: 10, output: 5 };
        if (tools) return calls.filter((c) => c.tools).length === 1
            ? { text: '', toolCalls: TOOLS.map((t, i) => ({ id: `fixed-${i + 1}`, name: t.name, args: {} })), usage, finishReason: 'functionCalls' }
            : { text: '', toolCalls: [], usage, finishReason: 'eogToken' };
        const p = plans[Math.min(writes++, plans.length - 1)];
        return { text: JSON.stringify(p), toolCalls: [], usage, finishReason: 'eogToken' };
    } };
}
const okPlan = () => goodPlan({ summary: 'Your notes stay in tune about 5.7 s.' });
const run = (backend, extra = {}) => runCoachAgent({ numbers: extractNumbers(data(), now), backend, tracer: spans(), ...extra });

test('options off: a plain v5 run builds the same prompt and messages as explicit defaults', async () => {
    const a = recorder({ plans: [okPlan()] }), b = recorder({ plans: [okPlan()] });
    const ra = await run(a), rb = await run(b, { ablate: [], gather: 'model' });
    assert.deepStrictEqual(a.calls, b.calls);
    assert.strictEqual(ra.source, 'agent');
    const first = a.calls[0].messages;
    assert.match(first[0].content, /Call a body link a reason only when/, 'the v5 system prompt');
    assert.strictEqual(first[1].content, `Today is ${extractNumbers(data(), now).today}. Look at my practice numbers with your tools, then make my plan.`);
    const write = a.calls.find((c) => !c.tools);
    assert.match(write.messages.at(-1).content, /^Now write the plan as JSON, using only numbers from the tool results\./);
    assert.match(write.messages.at(-1).content, /body links/i, 'the body-link note is there');
    assert.strictEqual(ra.stats.steps, 2); assert.strictEqual(ra.stats.toolCalls.length, 7);
    assert.deepStrictEqual(ra.stats.ablate, []); assert.strictEqual(ra.stats.gather, 'model');
});

test('ablation semantic: the verifier stops looking at meaning, nothing else changes', async () => {
    const bad = goodPlan({ summary: 'You sing flat, likely from chest tension.' });
    const def = await run(recorder({ plans: [bad, okPlan()] }));
    assert.strictEqual(def.stats.rejections.length, 1); assert.strictEqual(def.stats.rejections[0].problems[0].kind, 'unsupported-cause');
    const abl = await run(recorder({ plans: [bad, okPlan()] }), { ablate: ['semantic'] });
    assert.strictEqual(abl.stats.rejections.length, 0); assert.strictEqual(abl.source, 'agent');
    assert.strictEqual(abl.plan.summary, bad.summary);
    // the number checks still run
    const num = await run(recorder({ plans: [goodPlan({ summary: 'You gained 77.7 s.' }), okPlan()] }), { ablate: ['semantic'] });
    assert.strictEqual(num.stats.rejections.length, 1);
});

test('ablation linknote: only the body-link note leaves the write message', async () => {
    const a = recorder({ plans: [okPlan()] }), b = recorder({ plans: [okPlan()] });
    await run(a); await run(b, { ablate: ['linknote'] });
    const wa = a.calls.find((c) => !c.tools).messages, wb = b.calls.find((c) => !c.tools).messages;
    assert.match(wa.at(-1).content, /body links/i); assert.doesNotMatch(wb.at(-1).content, /body links/i);
    assert.strictEqual(wb.at(-1).content, wa.at(-1).content.slice(0, wb.at(-1).content.length), 'the rest of the message is the same');
    assert.strictEqual(wa[0].content, wb[0].content, 'the system prompt stays V5');
    assert.deepStrictEqual(a.calls.filter((c) => c.tools), b.calls.filter((c) => c.tools));
});

test('ablation partial: a repair rewrites the whole plan, not only the failing fields', async () => {
    const bad = goodPlan({ summary: 'You gained 77.7 s.' });
    const a = recorder({ plans: [bad, okPlan()] }), b = recorder({ plans: [bad, okPlan()] });
    await run(a); await run(b, { ablate: ['partial'] });
    const ra = a.calls.filter((c) => !c.tools)[1], rb = b.calls.filter((c) => !c.tools)[1];
    assert.deepStrictEqual(ra.schema.required, ['summary']); assert.strictEqual(ra.maxTokens, 900);
    assert.match(ra.messages.at(-1).content, /Write only "summary" again/);
    assert.ok(rb.schema.required.length > 1); assert.strictEqual(rb.maxTokens, 1800);
    assert.match(rb.messages.at(-1).content, /Write the whole plan again as JSON/);
});

test('ablation trim: without it a plan with one failing sentence falls back; with it the sentence goes', async () => {
    const flawed = goodPlan({ patterns: [{ title: 'Wobble', evidence: 'Wobble is 20 cents.', why: 'Keep it steady. Likely from chest tension.' }] });
    const def = await run(recorder({ plans: [flawed] }));
    assert.strictEqual(def.source, 'agent'); assert.strictEqual(def.stats.trimmed, 1);
    assert.strictEqual(def.plan.patterns[0].why, 'Keep it steady.');
    const abl = await run(recorder({ plans: [flawed] }), { ablate: ['trim'] });
    assert.ok(abl.fellBack); assert.strictEqual(abl.failure, 'verifier'); assert.strictEqual(abl.stats.trimmed, undefined);
});

test('unknown ablation or gather mode is refused', async () => {
    await assert.rejects(run(recorder({ plans: [okPlan()] }), { ablate: ['nope'] }), /Unknown ablation/);
    await assert.rejects(run(recorder({ plans: [okPlan()] }), { gather: 'magic' }), /Unknown gather mode/);
});

test('gather fixed: no first model call, all 7 tools, and the write call sees what the model would have seen', async () => {
    const m = recorder({ plans: [okPlan()] }), f = recorder({ plans: [okPlan()] });
    const rm = await run(m), tr = spans();
    const rf = await runCoachAgent({ numbers: extractNumbers(data(), now), backend: f, tracer: tr, gather: 'fixed' });
    assert.strictEqual(rf.source, 'agent');
    assert.strictEqual(rf.stats.steps, rm.stats.steps - 1, 'the gather call is gone');
    assert.strictEqual(f.calls.filter((c) => c.tools).length, 0);
    assert.strictEqual(rf.stats.toolCalls.length, 7);
    const wm = m.calls.find((c) => !c.tools), wf = f.calls.find((c) => !c.tools);
    assert.deepStrictEqual(wf.messages, wm.messages);
    assert.strictEqual(wf.messages.filter((x) => x.role === 'tool').length, 7);
    assert.strictEqual(tr.log.filter((s) => s.op === 'gen_ai.execute_tool').length, 7, 'tool spans are still recorded');
    assert.strictEqual(tr.log[0].attrs['jazzper.agent.gather'], 'fixed');
    assert.strictEqual(tr.log[0].attrs['jazzper.steps'], 1);
});

test('rules baseline: a valid plan record with no model, no tools and no time', async () => {
    const r = runRules({ numbers: extractNumbers(data(), now) });
    assert.strictEqual(r.source, 'rules'); assert.ok(!r.fellBack);
    assert.strictEqual(r.stats.steps, 0); assert.strictEqual(r.stats.toolCalls.length, 0); assert.strictEqual(r.stats.usage.input, 0);
    assert.ok(r.plan.sessions.length >= 3 && r.plan.sessions.length <= 5);
    assert.ok(r.stats.completeness.sentences > 0 && r.stats.completeness.exercises >= 3);
    const fs = require('fs'), os = require('os'), path = require('path'), { spawnSync } = require('child_process');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rules-')), out = path.join(dir, 'runs.jsonl');
    fs.writeFileSync(path.join(dir, 'cases.json'), JSON.stringify({ cases: [{ label: 'a', numbers: extractNumbers(data(), now) }, { label: 'b', numbers: extractNumbers(data(), now) }] }));
    const p = spawnSync(process.execPath, [path.join(__dirname, '..', 'tools', 'coach-run.cjs'), path.join(dir, 'cases.json'), '--rules', '--out', out], { encoding: 'utf8', cwd: dir, timeout: 20000 });
    assert.strictEqual(p.status, 0, p.stderr);
    const rows = fs.readFileSync(out, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.strictEqual(rows.length, 2); assert.strictEqual(rows[0].source, 'rules'); assert.strictEqual(rows[0].steps, 0);
    assert.strictEqual(rows[0].plan.sessions.length, r.plan.sessions.length); assert.ok(rows[0].completeness.sentences > 0);
    assert.ok(rows[0].totalMs < 50);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('completeness: counted on the run record and on the agent span; options are recorded', async () => {
    const plan = goodPlan({ summary: 'Your notes stay in tune about 5.7 s. Keep going.', patterns: [{ title: 'Wobble', evidence: 'Wobble is 20 cents.', why: 'Keep it steady.' }] });
    assert.deepStrictEqual(planCompleteness(plan), { sentences: 6, patterns: 1, sessions: 3, exercises: 6 });
    const tr = spans();
    const r = await runCoachAgent({ numbers: extractNumbers(data(), now), backend: recorder({ plans: [plan] }), tracer: tr, ablate: ['trim', 'partial'] });
    assert.deepStrictEqual(r.stats.completeness, planCompleteness(r.plan));
    const a = tr.log[0].attrs;
    assert.strictEqual(a['jazzper.plan.sentences'], 6); assert.strictEqual(a['jazzper.plan.patterns'], 1);
    assert.strictEqual(a['jazzper.plan.sessions'], 3); assert.strictEqual(a['jazzper.plan.exercises'], 6);
    assert.strictEqual(a['jazzper.agent.ablate'], 'trim,partial'); assert.strictEqual(a['jazzper.agent.gather'], 'model');
    const plain = spans(); await run(recorder({ plans: [okPlan()] }), { tracer: plain });
    assert.strictEqual(plain.log[0].attrs['jazzper.agent.ablate'], undefined);
});

// One flagged sentence and one near-miss per meaning-error class of the v5 verifier (level 4).
test('v5 regression: each meaning-error class flags its sentence and lets the near-miss pass', () => {
    const { METRICS } = require('../src/coach');
    const wk = { thisWeek: { longNotes: 12, medianWobbleCents: 10, medianInTuneS: 4.3, medianDistanceCents: 7 }, lastWeek: { longNotes: 12, medianWobbleCents: 13, medianInTuneS: 4.3, medianDistanceCents: 4 } };
    const results = [{ links: { findings: [{ id: 'depth', verdict: 'none' }, { id: 'hold', verdict: 'helps' }] } }, { values: [41, 37, 10, 14, 5, 100, 6] }, { depth: 1.9, wobble: 0 }, wk];
    const base = { patterns: [], focus: { metric: Object.keys(METRICS)[0], reason: '' }, sessions: [1, 2, 3].map(() => ({ title: 'S', exercises: [{ exercise: 'note', minutes: 5, how: 'Hold one note.' }] })), review: '', experiment: { preset: 'none', why: '' } };
    const kindsOf = (over) => verifyPlan({ ...base, summary: '', ...over }, results, { hasLastPlan: true }, { level: 4 }).problems.map((p) => p.kind);
    const inSummary = (s) => kindsOf({ summary: s });
    const cases = [
        ['unsupported-cause', 'You sing flat, likely from tight posture.', 'You sing flat, so try the long-note exercise.'],
        ['unsupported-link', 'A deeper breath before the note helps you stay in tune.', 'A deeper breath before the note may help: test it with the experiment.'],
        ['wrong-direction', 'Your wobble went higher (41 → 37 cents).', 'Your wobble went lower (41 → 37 cents).'],
        ['wrong-verdict', 'A small improvement in wobble (10 → 14 cents).', 'A small improvement in wobble (14 → 10 cents).'],
        ['wrong-verdict', 'Wobble is high and has not improved from last week.', 'Wobble has gone down since last week.'],
        ['wrong-activity', 'A breathing test shows a low pulse during singing.', 'A breathing test shows a low pulse.'],
        ['unit-meaning', 'A deeper breath before the note (1.9 seconds) is what you need.', 'A deeper breath before the note (1.9 times a quiet breath) is what you need.'],
        ['zero-reading', 'Wobble at 0 cents on recent days.', 'Wobble at 10 cents on recent days.'],
    ];
    for (const [kind, flagged, near] of cases) {
        assert.ok(inSummary(flagged).includes(kind), `${kind} must flag: ${flagged} -> ${inSummary(flagged)}`);
        assert.ok(!inSummary(near).includes(kind), `${kind} must pass: ${near} -> ${inSummary(near)}`);
    }
    // "wrong-verdict" also when last week has no notes at all
    const none = { thisWeek: { longNotes: 60, medianInTuneS: 4.6 }, lastWeek: { longNotes: 0, medianInTuneS: null } };
    const v = (s) => verifyPlan({ ...base, summary: s }, [none], { hasLastPlan: true }, { level: 4 }).problems.map((p) => p.kind);
    assert.ok(v('This is a clear improvement from last week.').includes('wrong-verdict')); assert.ok(!v('This week you held 4.6 s in tune.').includes('wrong-verdict'));
    // exercise-mismatch: an instruction the exercise does not have
    const ex = (how) => { const p = { ...base, summary: '', sessions: base.sessions.map(() => ({ title: 'S', exercises: [{ exercise: 'calm', minutes: 2, how }] })) }; return verifyPlan(p, results, { hasLastPlan: true }, { level: 4 }).problems.map((x) => x.kind); };
    assert.ok(ex('Inhale slowly, hold for 2 seconds, exhale slowly.').includes('exercise-mismatch'));
    assert.ok(!ex('Follow the kite path: in through the nose, out slowly.').includes('exercise-mismatch'));
});

test('a run that reads fewer than 3 different tools is reported once, per model; a full read is not', async () => {
    const thin = spans();
    const r = await runCoachAgent({ numbers: extractNumbers(data(), now), backend: scripted({ firstPlan: goodPlan({ summary: 'Your notes stay in tune about 5.7 s.' }) }), tracer: thin });
    assert.strictEqual(r.stats.distinctTools, 2); assert.strictEqual(r.stats.thinGather, true);
    const m = thin.messages.filter((x) => x.fingerprint[0] === 'coach-thin-gather');
    assert.strictEqual(m.length, 1);
    assert.deepStrictEqual(m[0].fingerprint, ['coach-thin-gather', 'scripted-1']);
    assert.strictEqual(m[0].tags.tools_read, '2'); assert.strictEqual(m[0].tags.tools_available, '7');
    const root = thin.log.find((s) => s.op === 'gen_ai.invoke_agent');
    assert.strictEqual(root.attrs['jazzper.gather.thin'], true); assert.strictEqual(root.attrs['jazzper.gather.distinct_tools'], 2);

    const full = spans();
    const f = await runCoachAgent({ numbers: extractNumbers(data(), now), backend: scripted({ firstPlan: goodPlan({ summary: 'Your notes stay in tune about 5.7 s.' }) }), tracer: full, gather: 'fixed' });
    assert.strictEqual(f.stats.distinctTools, 7); assert.strictEqual(f.stats.thinGather, false);
    assert.ok(!full.messages.some((x) => x.fingerprint[0] === 'coach-thin-gather'));
});
