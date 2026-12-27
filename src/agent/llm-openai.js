'use strict';
// The OpenAI-compatible backend: any server that speaks /v1/chat/completions with tools and
// json_schema output. The default is llama.cpp's llama-server on localhost (started with --jinja).
// The same neutral messages as the other backends; llama-server's own `timings` are kept, because
// they split a call into prompt processing (time to first token) and generation.

const DEFAULT_URL = 'http://127.0.0.1:8081/v1';

function toApi(messages) {
    return messages.map((m) => {
        if (m.role === 'assistant') {
            const out = { role: 'assistant', content: m.content || '' };
            if (m.toolCalls?.length) out.tool_calls = m.toolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args ?? {}) } }));
            return out;
        }
        if (m.role === 'tool') return { role: 'tool', tool_call_id: m.id, content: m.content };
        return { role: m.role, content: m.content };
    });
}

function parseArgs(s) {
    if (s && typeof s === 'object') return s;
    try { return JSON.parse(s || '{}'); } catch { return { __unparsed: String(s).slice(0, 200) }; }
}

/** { url, model, apiKey, timeoutMs, temperature, fetchImpl } -> backend { name, provider, model, chat(req) } */
function openaiBackend({ url = process.env.VOCAL_LAB_LLM_URL || DEFAULT_URL, model = process.env.VOCAL_LAB_LLM_MODEL || '', apiKey = '', timeoutMs = 240000, temperature = 0.4, fetchImpl = fetch } = {}) {
    const base = url.replace(/\/+$/, '');
    let served = model; // llama-server answers with the file name of the loaded model
    return {
        name: 'openai', provider: 'llama.cpp', get model() { return served || 'local'; },
        async info() {
            try { const r = await fetchImpl(`${base}/models`, { signal: AbortSignal.timeout(3000) }); const j = await r.json(); served = served || j?.data?.[0]?.id || ''; return { ok: true, model: served }; } catch (e) { return { ok: false, error: String(e?.message || e) }; }
        },
        async chat({ messages, tools, schema, maxTokens = 1200 }) {
            const t0 = Date.now();
            const body = { model: served || 'local', messages: toApi(messages), max_tokens: maxTokens, temperature, cache_prompt: true };
            if (tools?.length) { body.tools = tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })); body.tool_choice = 'auto'; }
            if (schema) body.response_format = { type: 'json_schema', json_schema: { name: 'plan', strict: true, schema } };
            const res = await fetchImpl(`${base}/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
            if (!res.ok) { const err = new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`); err.name = 'ModelHttpError'; err.status = res.status; throw err; }
            const j = await res.json();
            const choice = j.choices?.[0] || {}, msg = choice.message || {}, tm = j.timings || {};
            if (j.model) served = j.model;
            return {
                text: msg.content || '',
                reasoning: msg.reasoning_content || '',
                toolCalls: (msg.tool_calls || []).map((c, i) => ({ id: c.id || `call_${i}`, name: c.function?.name, args: parseArgs(c.function?.arguments) })),
                usage: { input: j.usage?.prompt_tokens || 0, output: j.usage?.completion_tokens || 0, cached: tm.cache_n ?? j.usage?.prompt_tokens_details?.cached_tokens ?? 0 },
                finishReason: choice.finish_reason || 'unknown', model: j.model, id: j.id,
                ttftMs: tm.prompt_ms != null ? Math.round(tm.prompt_ms) : null, genMs: tm.predicted_ms != null ? Math.round(tm.predicted_ms) : null,
                promptTokensPerS: tm.prompt_per_second ? +tm.prompt_per_second.toFixed(1) : null, ms: Date.now() - t0,
            };
        },
        close() {},
    };
}

module.exports = { openaiBackend, toApi, DEFAULT_URL };
