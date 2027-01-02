'use strict';
// The OpenAI-compatible backend: any server that speaks /v1/chat/completions with tools and
// json_schema output. The default is llama.cpp's llama-server on localhost (started with --jinja).
// The same neutral messages as the other backends; llama-server's own `timings` are kept, because
// they split a call into prompt processing (time to first token) and generation.

const DEFAULT_URL = 'http://127.0.0.1:8081/v1';

function toApi(messages, { textTools = false } = {}) {
    return messages.map((m) => {
        if (m.role === 'assistant') {
            if (textTools && m.toolCalls?.length) return { role: 'assistant', content: JSON.stringify({ tool_calls: m.toolCalls.map((c) => ({ name: c.name, arguments: c.args ?? {} })) }) };
            const out = { role: 'assistant', content: m.content || '' };
            if (m.toolCalls?.length) out.tool_calls = m.toolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args ?? {}) } }));
            return out;
        }
        if (m.role === 'tool') return textTools ? { role: 'user', content: `Tool result:\n${m.content}` } : { role: 'tool', tool_call_id: m.id, content: m.content };
        return { role: m.role, content: m.content };
    });
}

// For models whose chat template has no tool format (Gemma 3): the tools go into the system message as
// text, and the reply is read back with textToolCalls. The server then sees a plain conversation.
function textToolsPrompt(tools) {
    return 'You can call tools. Available tools (JSON):\n' + JSON.stringify(tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })))
        + '\n\nTo call tools, answer with only this JSON and nothing else:\n{"tool_calls": [{"name": "<tool name>", "arguments": {}}]}\nWhen you have what you need, answer normally.';
}

function parseArgs(s) {
    if (s && typeof s === 'object') return s;
    try { return JSON.parse(s || '{}'); } catch { return { __unparsed: String(s).slice(0, 200) }; }
}

// Models whose chat template has no tool format (Gemma 3 with models/gemma-tools.jinja on the server)
// are told to answer {"tool_calls":[{"name","arguments"}]} as plain text; llama-server passes that through
// as content, so it is turned into tool calls here. Only used when the reply carries no real tool calls.
function textToolCalls(text) {
    // Accepts {"tool_calls":[...]}, a bare [{"name","arguments"}] list or single {"name","arguments"} objects,
    // with or without code fences or a sentence around them; every JSON value in the reply is tried.
    const src = String(text || ''), calls = [];
    const take = (v) => {
        if (Array.isArray(v)) return v.forEach(take);
        if (!v || typeof v !== 'object') return;
        if (Array.isArray(v.tool_calls)) return v.tool_calls.forEach(take);
        const f = v.function && typeof v.function === 'object' ? v.function : v;
        if (typeof f.name === 'string' && ('arguments' in f || 'parameters' in f || Object.keys(f).length === 1)) calls.push({ name: f.name, args: parseArgs(f.arguments ?? f.parameters ?? {}) });
    };
    for (let i = 0; i < src.length; i++) {
        const open = src[i];
        if (open !== '{' && open !== '[') continue;
        let depth = 0, inStr = false, esc = false, end = -1;
        for (let k = i; k < src.length; k++) {
            const ch = src[k];
            if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
            if (ch === '"') inStr = true;
            else if (ch === '{' || ch === '[') depth++;
            else if (ch === '}' || ch === ']') { depth--; if (depth === 0) { end = k; break; } }
        }
        if (end < 0) break;
        try { take(JSON.parse(src.slice(i, end + 1))); i = end; } catch { /* not JSON here, try the next bracket */ }
    }
    const stamp = Date.now().toString(36);
    return calls.map((c, i) => ({ id: `text_call_${stamp}_${i}`, ...c }));
}

/** { url, model, apiKey, timeoutMs, temperature, fetchImpl } -> backend { name, provider, model, chat(req) } */
function openaiBackend({ url = process.env.VOCAL_LAB_LLM_URL || DEFAULT_URL, model = process.env.VOCAL_LAB_LLM_MODEL || '', apiKey = '', timeoutMs = 240000, temperature = 0.4, textTools = process.env.VOCAL_LAB_LLM_TEXT_TOOLS === '1', fetchImpl = fetch } = {}) {
    const base = url.replace(/\/+$/, '');
    let served = model; // llama-server answers with the file name of the loaded model
    return {
        name: 'openai', provider: 'llama.cpp', get model() { return served || 'local'; },
        async info() {
            try { const r = await fetchImpl(`${base}/models`, { signal: AbortSignal.timeout(3000) }); const j = await r.json(); served = served || j?.data?.[0]?.id || ''; return { ok: true, model: served }; } catch (e) { return { ok: false, error: String(e?.message || e) }; }
        },
        async chat({ messages, tools, schema, maxTokens = 1200 }) {
            const t0 = Date.now();
            let msgs = toApi(messages, { textTools });
            if (textTools && tools?.length) {
                const note = textToolsPrompt(tools), i = msgs.findIndex((m) => m.role === 'system');
                msgs = i >= 0 ? msgs.map((m, k) => (k === i ? { ...m, content: `${m.content}\n\n${note}` } : m)) : [{ role: 'system', content: note }, ...msgs];
            }
            const body = { model: served || 'local', messages: msgs, max_tokens: maxTokens, temperature, cache_prompt: true };
            if (tools?.length && !textTools) { body.tools = tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })); body.tool_choice = 'auto'; }
            if (schema) body.response_format = { type: 'json_schema', json_schema: { name: 'plan', strict: true, schema } };
            const res = await fetchImpl(`${base}/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
            if (!res.ok) { const err = new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`); err.name = 'ModelHttpError'; err.status = res.status; throw err; }
            const j = await res.json();
            const choice = j.choices?.[0] || {}, msg = choice.message || {}, tm = j.timings || {};
            if (j.model) served = j.model;
            const real = (msg.tool_calls || []).map((c, i) => ({ id: c.id || `call_${i}`, name: c.function?.name, args: parseArgs(c.function?.arguments) }));
            const fromText = !real.length && tools?.length ? textToolCalls(msg.content) : [];
            return {
                text: fromText.length ? '' : msg.content || '',
                reasoning: msg.reasoning_content || '',
                toolCalls: real.length ? real : fromText,
                usage: { input: j.usage?.prompt_tokens || 0, output: j.usage?.completion_tokens || 0, cached: tm.cache_n ?? j.usage?.prompt_tokens_details?.cached_tokens ?? 0 },
                finishReason: choice.finish_reason || 'unknown', model: j.model, id: j.id,
                ttftMs: tm.prompt_ms != null ? Math.round(tm.prompt_ms) : null, genMs: tm.predicted_ms != null ? Math.round(tm.predicted_ms) : null,
                promptTokensPerS: tm.prompt_per_second ? +tm.prompt_per_second.toFixed(1) : null, ms: Date.now() - t0,
            };
        },
        close() {},
    };
}

module.exports = { openaiBackend, toApi, textToolCalls, textToolsPrompt, DEFAULT_URL };
