'use strict';
// The coach agent: a model that looks at the singer's stored numbers through read-only tools, writes a
// plan, and a verifier that checks every number before the singer sees it.
//   gather: the model calls tools until it has what it needs (at most MAX_STEPS model calls)
//   write:  one more call, constrained to the plan schema
//   verify: every number and claim against the tool results; one repair round (v4+: only the failing fields);
//   v5: up to 3 still-failing sentences are trimmed and checked again; else Jazzper's own plan
// Every step is a Sentry span (gen_ai.invoke_agent > gen_ai.chat / gen_ai.execute_tool / verify).

const { TOOLS, runTool } = require('./tools');
const { verifyPlan, trimPlan, describe, explain, dataNumbers, sentences } = require('./verify');
const { PLAN_SCHEMA, cleanPlan, offlineCoach, EXERCISES, EX_NAME } = require('../coach');
const { NOOP } = require('./trace');

const AGENT_NAME = 'jazzper-coach';
const MAX_STEPS = 7;
const VERIFIER = 'jazzper-verifier-1';
// The questions the verifier answers about every plan (shown with the gen_ai.decide span).
const VERIFIER_QUESTIONS = {
    numbers_grounded: { type: 'boolean', instructions: 'Every number in the advice appears in a tool result (or is a difference of two).' },
    dates_grounded: { type: 'boolean', instructions: 'Every date appears in a tool result.' },
    no_invented_time_span: { type: 'boolean', instructions: 'No "weeks", "months" or "years" the data does not show.' },
    second_person: { type: 'boolean', instructions: 'Written to the singer as "you", never "I" or "we".' },
    plan_shape: { type: 'boolean', instructions: '3 to 5 sessions, known exercises and metric, 1 to 20 minutes each.' },
    honest_review: { type: 'boolean', instructions: 'No review of a plan that does not exist and no flipped verdict.' },
    meaning_grounded: { type: 'boolean', instructions: 'Numbers keep their meaning: right unit and activity, right direction of a change, no zero reading, exercises described as they are, and no reason the data does not back.' },
};
const KIND_TO_Q = { number: 'numbers_grounded', 'wrong-unit': 'numbers_grounded', 'spelled-number': 'numbers_grounded', date: 'dates_grounded', 'time-span': 'no_invented_time_span', 'first-person': 'second_person',
    shape: 'plan_shape', exercise: 'plan_shape', minutes: 'plan_shape', metric: 'plan_shape', count: 'plan_shape', 'no-last-plan': 'honest_review', 'verdict-flipped': 'honest_review',
    'unit-meaning': 'meaning_grounded', 'zero-reading': 'meaning_grounded', 'exercise-mismatch': 'meaning_grounded', 'unsupported-cause': 'meaning_grounded', 'unsupported-link': 'meaning_grounded', 'wrong-direction': 'meaning_grounded', 'wrong-activity': 'meaning_grounded', 'wrong-verdict': 'meaning_grounded' };
const verifierAnswers = (kinds) => Object.fromEntries(Object.keys(VERIFIER_QUESTIONS).map((q) => [q, { type: 'boolean', probability: kinds.some((k) => KIND_TO_Q[k] === q) ? 0 : 1 }]));
// Neutral messages -> Sentry's {role, parts}, with tool calls and their answers linked by id.
const toParts = (msgs) => msgs.map((m) => m.role === 'tool'
    ? { role: 'tool', parts: [{ type: 'tool_call_response', id: m.id, name: m.name, content: String(m.content || '').slice(0, 3000) }] }
    : { role: m.role === 'assistant' ? 'assistant' : 'user', parts: [...(m.content ? [{ type: 'text', content: String(m.content).slice(0, 3000) }] : []), ...(m.toolCalls || []).map((c) => ({ type: 'tool_call', id: c.id, name: c.name, arguments: c.args ?? {} }))] });

const AGENT_SYSTEM = `You are the vocal coach inside Jazzper, a singing practice app, for someone who is not a musician.
You have read-only tools over the singer's own stored practice numbers. Look at the numbers first, then write the plan.
- Call the tools you need: always the voice profile and the last plan review; then long notes, breathing tests, calm-down results or the week comparison when they matter.
- Use only numbers that tools returned, written the way the tool gives them. Never invent a measurement, a date or a time span. If something is missing, say what to do to get it.
- If the last plan has a review, say honestly whether it helped; keep what worked, change what did not. If there is no last plan, do not mention one.
- Find the one or two patterns that matter most and say in one sentence why. The body links are patterns, not causes; when one is unsure, suggest the A/B experiment.
- Plan 3 to 5 sessions, each with 2 or 3 exercises. Exercise ids: ${EXERCISES.map((e) => `${e} (${EX_NAME[e]})`).join(', ')}. Minutes per exercise between 2 and 8.
- Warm, concrete, plain English, "you", never "I". One or two short sentences per field. No medical claims.`;

// v4: the traces showed "Sing the Sailboat song": the model knew the exercises only by name. What each
// one really asks for, and which time words the data can back.
const EX_WHAT = { note: 'one long held note on "ah", as steady and in tune as you can', song: 'sing a song phrase by phrase, breathing between phrases',
    calm: 'slow breathing with the kite: in through the nose, a longer breath out', dandelion: 'a big breath in, then blow the seeds away with one slow breath out',
    sail: 'one long even "sss" hiss on the breath out', slide: 'glide the voice smoothly up and down like a siren', valley: 'hear a short tune, then sing it back',
    checkup: 'the 4-minute check-up: hear, match and move between notes', belly: 'standing breathing test: does the belly or the chest move' };
const V4_SYSTEM = AGENT_SYSTEM + `
- What each exercise is (describe only this in "how"): ${EXERCISES.map((e) => `${e}: ${EX_WHAT[e]}`).join('; ')}.
- Time words: only "this week" and "last week" (from the week comparison) or "recently". Never "month", "year" or a number of days the tools did not give.
- A note is named as the tools name it ("A3"); cents are only the numbers given in cents.`;
// v5: the accepted v4 plans named causes the app does not measure and called body links reasons when
// the map found none; the verifier now checks what the numbers mean, and the prompt says what is measured.
const V5_SYSTEM = V4_SYSTEM.replace(/^- Find the one or two patterns.*$/m, `- Find the one or two patterns that matter most and say only what the numbers show.
- The app measures pitch, wobble, time in tune, the breath before a note (depth), running out of air, pulse, HRV, skin (EDA), calm-down results and whether the chest stays up. It does not measure tension, posture, support, nerves or tiredness: never give those as a reason.
- Call a body link a reason only when the voice profile's links say "helps" or "maybe" for it. Otherwise say "may" and suggest the A/B experiment.
- When a number changed, say the direction right (41 → 37 is lower), and call it better only when it is: less wobble, a smaller distance from the note and fewer phrases out of air are better; more time in tune is better. Say which activity each number comes from: a calm-down or a breathing test is not singing.`);
// v5: the first v5 runs still gave "a deeper breath" as the reason when this singer's map found no link:
// the write step now spells out, for this singer, which links may be called a reason.
const LINK_SAYS = { helps: 'helps', maybe: 'maybe helps', 'maybe-not': 'maybe hurts', hurts: 'hurts', none: 'no clear link', unknown: 'not enough data' };
function linkNote(map) {
    const fs = map?.findings || [];
    if (!fs.length) return ' The body links have no data yet: give no body reason at all.';
    const ok = fs.filter((f) => f.verdict === 'helps' || f.verdict === 'maybe');
    return ` Body links for this singer: ${fs.map((f) => `${f.factor}: ${LINK_SAYS[f.verdict] || f.verdict}`).join('; ')}.`
        + (ok.length ? ` Only ${ok.map((f) => `"${f.factor.toLowerCase()}"`).join(' and ')} may be given as a reason.` : ' None of them may be given as a reason.')
        + ' Never write "support", "tension" or "posture". Leave out the reason rather than guess one.';
}
// Evaluation options (all off by default: a plain run is unchanged). Each ablation removes exactly one part of v5.
const MIN_GATHER_TOOLS = 3; // of the 7 read-only tools
const ABLATIONS = ['semantic', 'linknote', 'partial', 'trim'];
const GATHER_MODES = ['model', 'fixed'];
function checkOptions(ablate, gather) {
    const list = [...new Set(ablate || [])];
    const bad = list.filter((a) => !ABLATIONS.includes(a));
    if (bad.length) throw new Error(`Unknown ablation: ${bad.join(', ')} (known: ${ABLATIONS.join(', ')})`);
    if (!GATHER_MODES.includes(gather)) throw new Error(`Unknown gather mode: ${gather} (known: ${GATHER_MODES.join(', ')})`);
    return new Set(list);
}
// Completeness of a finished plan: sentences in its text fields, patterns, sessions, exercises.
function planCompleteness(plan) {
    const texts = [plan?.summary, plan?.focus?.reason, plan?.review, plan?.experiment?.why, ...(plan?.patterns || []).flatMap((x) => [x.title, x.evidence, x.why])];
    const sessionsList = plan?.sessions || [];
    return { sentences: texts.reduce((n, t) => n + (typeof t === 'string' && t.trim() ? sentences(t.trim()).filter((x) => x.trim()).length : 0), 0),
        patterns: (plan?.patterns || []).length, sessions: sessionsList.length, exercises: sessionsList.reduce((n, s) => n + (s.exercises || []).length, 0) };
}
/** The rule-based plan as a run record, scored like an agent run: no model, no tools, source 'rules'. */
function runRules({ numbers }) {
    const t0 = Date.now();
    const plan = cleanPlan(offlineCoach(numbers.profile));
    const stats = { ablate: [], gather: 'none', steps: 0, toolCalls: [], usage: { input: 0, output: 0, cached: 0 }, ttft: [], chats: [], badArgs: 0, unknownTools: 0, modelMs: 0, toolMs: 0, verifyMs: 0, rejections: [], attempts: 0, duplicateCalls: 0, noToolNudge: false, errors: [] };
    stats.totalMs = Date.now() - t0; stats.completeness = planCompleteness(plan);
    return { plan, source: 'rules', fellBack: false, failure: null, backend: 'rules', model: 'rules', stats };
}
const toolDefs = TOOLS.map(({ name, description, parameters }) => ({ name, description, parameters }));
const asText = (v) => JSON.stringify(v);
const withoutReview = (s) => ({ ...s, required: s.required.filter((k) => k !== 'review'), properties: Object.fromEntries(Object.entries(s.properties).filter(([k]) => k !== 'review')) });
const pick = (s, keys) => ({ ...s, required: keys, properties: Object.fromEntries(keys.map((k) => [k, s.properties[k]])) });

/**
 * numbers: from extractNumbers(). backend: { name, provider, model, chat(req) }. tracer: from initTracing() or NOOP.
 * Returns { plan, source, fellBack, steps, toolCalls, verifier, usage, timings, errors }.
 */
async function runCoachAgent({ numbers, backend, tracer = NOOP, maxSteps = MAX_STEPS, runId = `run-${Date.now().toString(36)}`, conversationId = runId, profile = 'v5', onProgress = () => {}, ablate = [], gather = 'model' }) {
    const abl = checkOptions(ablate, gather);
    const ablateList = [...abl];
    const verifyLevel = profile === 'v1' ? 1 : profile === 'v2' ? 2 : profile === 'v5' && !abl.has('semantic') ? 4 : 3;
    const late = profile === 'v4' || profile === 'v5'; // v5 keeps every v4 change
    const convId = conversationId;
    const t0 = Date.now();
    const stats = { ablate: ablateList, gather, steps: 0, toolCalls: [], usage: { input: 0, output: 0, cached: 0 }, ttft: [], chats: [], badArgs: 0, unknownTools: 0, modelMs: 0, toolMs: 0, verifyMs: 0, rejections: [], attempts: 0, duplicateCalls: 0, noToolNudge: false, errors: [] };
    const content = tracer.content;
    const sdk = tracer.sdk;
    if (sdk?.setConversationId) sdk.setConversationId(convId);

    const run = (span) => agentBody(span);
    return tracer.span({ op: 'gen_ai.invoke_agent', name: `invoke_agent ${AGENT_NAME}`, attributes: {
        'gen_ai.tool.definitions': JSON.stringify(toolDefs.map((t) => ({ name: t.name, description: t.description }))), 'jazzper.run_id': runId, 'jazzper.agent_profile': profile, 'jazzper.agent.ablate': ablateList.join(',') || undefined, 'jazzper.agent.gather': gather,
        'gen_ai.operation.name': 'invoke_agent', 'gen_ai.agent.name': AGENT_NAME, 'gen_ai.conversation.id': convId, 'gen_ai.provider.name': backend.provider, 'gen_ai.request.model': backend.model,
        'gen_ai.system_instructions': content ? AGENT_SYSTEM : undefined, 'jazzper.backend': backend.name } }, run);

    async function chatSpan(messages, { tools, schema, label, maxTokens }) {
        stats.steps++;
        const model = backend.model;
        return tracer.span({ op: 'gen_ai.chat', name: `chat ${model}`, attributes: {
            'gen_ai.conversation.id': convId, 'gen_ai.operation.name': 'chat', 'gen_ai.provider.name': backend.provider, 'gen_ai.request.model': model, 'gen_ai.agent.name': AGENT_NAME,
            'gen_ai.tool.definitions': tools ? JSON.stringify(tools.map((t) => ({ name: t.name, description: t.description }))) : undefined,
            'gen_ai.input.messages': content ? JSON.stringify(toParts(messages.filter((m) => m.role !== 'system').slice(-8))) : undefined,
            'gen_ai.request.max_tokens': maxTokens, 'jazzper.step': label, 'jazzper.messages': messages.length, 'jazzper.structured_output': !!schema } }, async (span) => {
            const t = Date.now();
            try {
                const res = await backend.chat({ messages, tools, schema, maxTokens });
                const ms = Date.now() - t;
                stats.modelMs += ms; stats.usage.input += res.usage.input; stats.usage.output += res.usage.output;
                stats.usage.cached += res.usage.cached || 0;
                if (res.ttftMs != null) stats.ttft.push(res.ttftMs);
                stats.chats.push({ step: label, ms, ttftMs: res.ttftMs ?? null, genMs: res.genMs ?? null, input: res.usage.input, output: res.usage.output, cached: res.usage.cached || 0, tools: res.toolCalls.map((c) => c.name), finish: res.finishReason });
                const genS = (res.genMs ?? ms) / 1000;
                span.setAttributes({
                    'gen_ai.response.model': res.model || model, 'gen_ai.response.id': res.id, 'gen_ai.response.finish_reasons': JSON.stringify([res.finishReason]),
                    'gen_ai.usage.input_tokens': res.usage.input, 'gen_ai.usage.output_tokens': res.usage.output, 'gen_ai.usage.total_tokens': res.usage.input + res.usage.output,
                    'gen_ai.usage.cache_read.input_tokens': res.usage.cached || undefined,
                    // A model on the singer's own machine has no bill: say so, so the dashboard does not guess a price.
                    'gen_ai.cost.total_tokens': backend.costUsd ? backend.costUsd(res.usage) : 0,
                    'gen_ai.response.tokens_per_second': res.usage.output && genS ? +(res.usage.output / genS).toFixed(1) : undefined,
                    'jazzper.latency_ms': ms, 'jazzper.ttft_ms': res.ttftMs ?? undefined, 'jazzper.generate_ms': res.genMs ?? undefined, 'jazzper.prompt_tokens_per_s': res.promptTokensPerS ?? undefined,
                    'jazzper.tool_calls_requested': res.toolCalls.length,
                    'gen_ai.output.messages': content ? JSON.stringify([{ role: 'assistant', parts: [...(res.reasoning ? [{ type: 'reasoning', content: String(res.reasoning).slice(0, 4000) }] : []), ...(res.text ? [{ type: 'text', content: String(res.text).slice(0, 4000) }] : []), ...res.toolCalls.map((c) => ({ type: 'tool_call', id: c.id, name: c.name, arguments: c.args }))] }]) : undefined });
                return res;
            } catch (err) {
                span.setStatus({ code: 2, message: 'internal_error' }); span.setAttribute('error.type', err?.constructor?.name || 'Error');
                stats.errors.push({ where: 'model', message: String(err?.message || err).slice(0, 200) });
                tracer.capture(err, { step: label, backend: backend.name });
                throw err;
            }
        });
    }

    async function toolSpan(call, prof) {
        return tracer.span({ op: 'gen_ai.execute_tool', name: `execute_tool ${call.name}`, attributes: {
            'gen_ai.conversation.id': convId, 'gen_ai.operation.name': 'execute_tool', 'gen_ai.agent.name': AGENT_NAME, 'gen_ai.tool.name': call.name,
            'gen_ai.tool.description': TOOLS.find((t) => t.name === call.name)?.description?.slice(0, 200),
            'gen_ai.tool.call.arguments': JSON.stringify(call.args ?? {}) }, }, async (span) => {
            const t = Date.now();
            if (call.args && call.args.__unparsed) stats.badArgs++;
            const result = runTool(numbers, call.name, call.args && call.args.__unparsed ? {} : call.args, { noteNames: prof === 'v4' || prof === 'v5' });
            const ms = Date.now() - t, text = asText(result);
            stats.toolMs += ms;
            span.setAttributes({ 'gen_ai.tool.call.result': content ? text : undefined, 'jazzper.result_bytes': text.length, 'jazzper.latency_ms': ms, 'jazzper.tool_ok': !result.error });
            if (result.error) {
                const unknown = /^Unknown tool/.test(result.error);
                if (unknown) stats.unknownTools++;
                span.setStatus({ code: 2, message: 'tool_error' }); span.setAttribute('error.type', unknown ? 'UnknownTool' : 'ToolError');
                stats.errors.push({ where: `tool:${call.name}`, message: result.error });
                tracer.message(unknown ? 'Coach model called a tool that does not exist' : 'Coach tool failed', { level: 'warning', fingerprint: ['coach-tool', unknown ? 'unknown' : String(call.name)], tags: { tool: String(call.name).slice(0, 40), step: 'gather' } });
            }
            return { result, text };
        });
    }

    async function agentBody(span) {
        const messages = [{ role: 'system', content: profile === 'v5' ? V5_SYSTEM : profile === 'v4' ? V4_SYSTEM : AGENT_SYSTEM }, { role: 'user', content: `Today is ${numbers.today}. Look at my practice numbers with your tools, then make my plan.` }];
        span.setAttribute('gen_ai.input.messages', content ? JSON.stringify([{ role: 'user', parts: [{ type: 'text', content: messages[1].content }] }]) : undefined);
        const seen = new Map(), results = [];
        let plan = null, fellBack = false, failure = null;
        try {
            // 1. gather
            onProgress('looking at your numbers');
            if (gather === 'fixed') {
                // Deterministic gathering: the code calls every tool and the write call sees the same messages the model would have seen.
                const calls = TOOLS.map((t, i) => ({ id: `fixed-${i + 1}`, name: t.name, args: {} }));
                messages.push({ role: 'assistant', content: '', toolCalls: calls });
                for (const c of calls) {
                    const r = await toolSpan(c, profile); seen.set(c.name + asText({}), 'old'); results.push(r.result);
                    stats.toolCalls.push({ name: c.name, ms: 0, bytes: r.text.length, error: !!r.result.error });
                    messages.push({ role: 'tool', id: c.id, name: c.name, content: r.text });
                }
                stats.earlyWrite = true;
            } else for (let i = 0; i < maxSteps - 2; i++) {
                const res = await chatSpan(messages, { tools: toolDefs, label: `gather-${i + 1}`, maxTokens: 400 });
                if (!res.toolCalls.length) {
                    if (!results.length && !stats.noToolNudge) { stats.noToolNudge = true; messages.push({ role: 'assistant', content: res.text || '' }, { role: 'user', content: 'You have not looked at any numbers yet. Call get_voice_profile and get_last_plan_review first.' }); continue; }
                    break;
                }
                messages.push({ role: 'assistant', content: res.text || '', toolCalls: res.toolCalls });
                for (const c of res.toolCalls) {
                    const key = c.name + asText(c.args ?? {});
                    let text;
                    if (seen.has(key)) { stats.duplicateCalls++; text = asText({ note: 'You already asked this; the answer is above.' }); }
                    else {
                        const r = await toolSpan(c, profile); seen.set(key, 'new'); results.push(r.result); text = r.text;
                        stats.toolCalls.push({ name: c.name, ms: 0, bytes: text.length, error: !!r.result.error });
                    }
                    messages.push({ role: 'tool', id: c.id, name: c.name, content: text });
                }
                // v2: the traces showed a last gather call that wrote a whole plan in prose (about 300 tokens, 4 s) that
                // was thrown away. Once every tool has answered, or a round asks for nothing new, go straight to writing.
                if (profile !== 'v1') {
                    const names = new Set(stats.toolCalls.map((t) => t.name));
                    if (TOOLS.every((t) => names.has(t.name)) || res.toolCalls.every((c) => seen.get(c.name + asText(c.args ?? {})) === 'old')) { stats.earlyWrite = true; break; }
                    for (const k of seen.keys()) seen.set(k, 'old');
                }
            }
            // Behaviour check, not an error: the model comparison showed two models that never saw the tools (their chat
            // templates dropped them) and wrote plans from almost no data without a single error. A run that read
            // fewer than MIN_GATHER_TOOLS different tools is reported as its own issue, grouped per model.
            stats.distinctTools = new Set(stats.toolCalls.map((t) => t.name)).size;
            stats.thinGather = stats.distinctTools < MIN_GATHER_TOOLS;
            if (stats.thinGather) tracer.message('Coach wrote a plan from too little data', { level: 'warning', fingerprint: ['coach-thin-gather', String(backend.model).slice(0, 60)], tags: { tools_read: String(stats.distinctTools), tools_available: String(TOOLS.length), model: String(backend.model).slice(0, 60), gather } });
            // 2. write, 3. verify (one repair round)
            const context = { hasLastPlan: !!numbers.profile.lastPlan, verdict: numbers.profile.lastPlan?.review?.verdict };
            onProgress('writing your plan');
            messages.push({ role: 'user', content: 'Now write the plan as JSON, using only numbers from the tool results.'
                // v4: the traces showed the summary still speaking of "the last plan" when there was none.
                + (late && !context.hasLastPlan ? ' This is the first plan for this singer: there is no earlier plan, so do not mention one anywhere.' : '')
                + (profile === 'v5' && !abl.has('linknote') ? linkNote(numbers.profile.bodyMap) : '') });
            // v4: with no last plan the schema has no "review" at all (the traces: the model, made to fill it,
            // wrote about a plan that never was). A repair rewrites only the parts that failed, not the whole plan.
            const v4 = late, schema = v4 && !context.hasLastPlan ? withoutReview(PLAN_SCHEMA) : PLAN_SCHEMA;
            let draft = null, repairKeys = null, lastCheck = null;
            for (let attempt = 1; attempt <= 2 && !plan; attempt++) {
                stats.attempts = attempt;
                const partial = v4 && !abl.has('partial') && attempt === 2 && draft && repairKeys?.length && !repairKeys.includes('plan');
                const res = await chatSpan(messages, { schema: partial ? pick(schema, repairKeys) : schema, label: attempt === 1 ? 'write' : 'repair', maxTokens: partial ? 900 : 1800 });
                let parsed = null;
                try { const j = JSON.parse(res.text); parsed = cleanPlan(partial ? { ...draft, ...j } : j); if (parsed && v4 && !context.hasLastPlan) parsed.review = ''; } catch { parsed = null; }
                // The verifier is a decision on generated content (Sentry's gen_ai.decide span), made by rules, not by a model.
                const check = await tracer.span({ op: 'gen_ai.decide', name: `decide ${VERIFIER}`, attributes: { 'gen_ai.operation.name': 'decide', 'gen_ai.provider.name': 'jazzper', 'gen_ai.request.model': VERIFIER, 'gen_ai.agent.name': AGENT_NAME, 'gen_ai.conversation.id': convId, 'jazzper.attempt': attempt,
                    'gen_ai.input.messages': JSON.stringify([{ type: 'evaluation', state: content ? String(res.text || '').slice(0, 6000) : '[plan text not recorded]', questions: VERIFIER_QUESTIONS }]) } }, async (vs) => {
                    const t = Date.now();
                    const v = parsed ? verifyPlan(parsed, results, context, { level: verifyLevel }) : { ok: false, problems: [{ field: 'plan', kind: 'shape', detail: 'the answer was not a valid plan' }] };
                    stats.verifyMs += Date.now() - t;
                    const kinds = [...new Set(v.problems.map((p) => p.kind))];
                    vs.setAttributes({ 'gen_ai.response.model': VERIFIER, 'gen_ai.usage.input_tokens': 0, 'gen_ai.usage.output_tokens': 0, 'gen_ai.cost.total_tokens': 0,
                        'gen_ai.output.messages': JSON.stringify([{ type: 'evaluation', answers: verifierAnswers(kinds) }]),
                        'jazzper.verifier.ok': v.ok, 'jazzper.verifier.problems': v.problems.length, 'jazzper.verifier.kinds': kinds.join(',') || undefined, 'jazzper.verifier.fields': [...new Set(v.problems.map((p) => p.field.replace(/\[\d+\]/g, '[]')))].join(',') || undefined, 'jazzper.numbers_known': dataNumbers(results).length });
                    if (!v.ok) {
                        vs.setStatus({ code: 2, message: 'verifier_rejected' }); vs.setAttribute('error.type', 'VerifierRejected');
                        // An issue per kind of problem (no text, only the kind and the field), so repeats group together.
                        for (const k of kinds) tracer.message(`Coach plan rejected: ${k}`, { level: 'warning', fingerprint: ['coach-verifier', k], tags: { kind: k, attempt: String(attempt), model: String(backend.model).slice(0, 60) } });
                    }
                    return v;
                });
                lastCheck = check;
                if (check.ok) plan = parsed;
                else {
                    if (v4 && parsed) { draft = parsed; repairKeys = [...new Set(check.problems.map((p) => p.field.split(/[.[]/)[0]))].filter((k) => schema.properties[k]); }
                    // Kept in the local run record (never sent) for a developer batch run: VOCAL_LAB_COACH_DETAIL=1.
                    const keep = content || process.env.VOCAL_LAB_COACH_DETAIL === '1';
                    stats.rejections.push({ attempt, problems: check.problems.map((p) => ({ field: p.field, kind: p.kind, ...(keep ? { detail: p.detail } : {}) })), ...(keep ? { draft: String(res.text || '').slice(0, 8000) } : {}) });
                    messages.push({ role: 'assistant', content: res.text }, { role: 'user', content: profile === 'v1'
                        ? `The check found problems:\n${describe(check.problems)}\nWrite the plan again as JSON. Use only numbers from the tool results, exactly as they are written there, and no "I".`
                        // v2: the traces showed the repair repeating the same plan; a small model needs the words to change, not field paths.
                        : v4 && !abl.has('partial') && draft && repairKeys?.length
                            ? `The check found problems. Fix exactly these:\n${explain(check.problems, parsed)}\nWrite only ${repairKeys.map((k) => `"${k}"`).join(' and ')} again as JSON, with the problems fixed; everything else stays as it is.`
                            : `The check found problems. Fix exactly these and keep everything else:\n${explain(check.problems, parsed)}\nWrite the whole plan again as JSON.` });
                }
            }
            // v5: the repair failed on a few sentences only: they go, the rest of the model's plan stays.
            if (!plan && profile === 'v5' && !abl.has('trim') && draft && lastCheck) {
                const t = trimPlan(draft, lastCheck.problems, results, context, { level: verifyLevel });
                if (t) { plan = t.plan; stats.trimmed = t.removed; }
            }
            if (!plan) { fellBack = true; failure = 'verifier'; tracer.message('Coach fell back to the rule-based plan', { level: 'warning', fingerprint: ['coach-fallback', 'verifier'], tags: { reason: 'verifier', model: String(backend.model).slice(0, 60) } }); }
        } catch (err) {
            fellBack = true; failure = 'error';
            span.setStatus({ code: 2, message: 'internal_error' }); span.setAttribute('error.type', err?.constructor?.name || 'Error');
            if (!stats.errors.length) stats.errors.push({ where: 'agent', message: String(err?.message || err).slice(0, 200) });
        }
        if (fellBack) plan = cleanPlan(offlineCoach(numbers.profile));
        stats.totalMs = Date.now() - t0;
        stats.completeness = planCompleteness(plan);
        span.setAttributes({
            'gen_ai.usage.input_tokens': stats.usage.input, 'gen_ai.usage.output_tokens': stats.usage.output, 'gen_ai.usage.total_tokens': stats.usage.input + stats.usage.output,
            'gen_ai.usage.cache_read.input_tokens': stats.usage.cached || undefined, 'gen_ai.cost.total_tokens': backend.costUsd ? backend.costUsd(stats.usage) : 0,
            'jazzper.steps': stats.steps, 'jazzper.early_write': !!stats.earlyWrite, 'jazzper.tool_calls': stats.toolCalls.length, 'jazzper.gather.distinct_tools': stats.distinctTools, 'jazzper.gather.thin': !!stats.thinGather, 'jazzper.unknown_tools': stats.unknownTools, 'jazzper.bad_tool_args': stats.badArgs, 'jazzper.duplicate_calls': stats.duplicateCalls, 'jazzper.verifier.attempts': stats.attempts,
            'jazzper.verifier.rejections': stats.rejections.length, 'jazzper.verifier.trimmed_sentences': stats.trimmed || undefined, 'jazzper.plan.sentences': stats.completeness.sentences, 'jazzper.plan.patterns': stats.completeness.patterns, 'jazzper.plan.sessions': stats.completeness.sessions, 'jazzper.plan.exercises': stats.completeness.exercises, 'jazzper.fell_back': fellBack, 'jazzper.failure': failure || undefined,
            'jazzper.model_ms': stats.modelMs, 'jazzper.tool_ms': stats.toolMs, 'jazzper.verify_ms': stats.verifyMs, 'jazzper.total_ms': stats.totalMs,
            'gen_ai.output.messages': content ? JSON.stringify([{ role: 'assistant', parts: [{ type: 'text', content: JSON.stringify(plan).slice(0, 6000) }] }]) : undefined });
        return { plan, source: fellBack ? 'jazzper' : 'agent', fellBack, failure, backend: backend.name, model: backend.model, stats };
    }
}

module.exports = { runCoachAgent, runRules, planCompleteness, ABLATIONS, MIN_GATHER_TOOLS, AGENT_SYSTEM, AGENT_NAME, VERIFIER_QUESTIONS, verifierAnswers, toParts };
