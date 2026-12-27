'use strict';
// Runs the local model (llama.cpp through node-llama-cpp, Metal on a Mac) in its own process, so a
// native crash or a slow answer never takes the app down. Spoken to over process.send / 'message'.
//   {id, op:'load', modelPath, contextSize}      -> {id, ok, loadMs, gpu, modelName}
//   {id, op:'chat', messages, tools, schema, maxTokens, temperature} -> {id, ok, text, toolCalls, usage, finishReason, ttftMs, ms}
// Messages: {role:'system'|'user', content} | {role:'assistant', content, toolCalls:[{id,name,args}]} | {role:'tool', id, name, content}

let llama, model, ctx, chat, LlamaChat, path;
const grammars = new Map();

function toHistory(messages) {
    const h = [];
    for (let i = 0; i < messages.length; i++) {
        const m = messages[i];
        if (m.role === 'system') h.push({ type: 'system', text: m.content });
        else if (m.role === 'user') h.push({ type: 'user', text: m.content });
        else if (m.role === 'assistant') {
            const response = [];
            if (m.content) response.push(m.content);
            for (const c of m.toolCalls || []) {
                const res = messages.slice(i + 1).find((x) => x.role === 'tool' && x.id === c.id);
                response.push({ type: 'functionCall', name: c.name, params: c.args ?? {}, result: res ? safeParse(res.content) : null });
            }
            h.push({ type: 'model', response });
        }
    }
    return h;
}
const safeParse = (s) => { try { return JSON.parse(s); } catch { return s; } };

async function load({ modelPath, contextSize = 8192 }) {
    const t = Date.now();
    ({ LlamaChat } = await import('node-llama-cpp'));
    const { getLlama } = await import('node-llama-cpp');
    path = require('path');
    llama = await getLlama();
    model = await llama.loadModel({ modelPath });
    ctx = await model.createContext({ contextSize });
    chat = new LlamaChat({ contextSequence: ctx.getSequence() });
    return { loadMs: Date.now() - t, gpu: llama.gpu || 'cpu', modelName: path.basename(modelPath).replace(/\.gguf$/i, '') };
}

async function run({ messages, tools, schema, maxTokens = 1200, temperature = 0.4 }) {
    const t0 = Date.now(), meter0 = chat.sequence.tokenMeter.getState();
    let ttft = null;
    const opts = { maxTokens, temperature, budgets: { thoughtTokens: 0 }, repeatPenalty: { penalty: 1.05, lastTokens: 64 }, onTextChunk: () => { if (ttft == null) ttft = Date.now() - t0; } };
    if (tools?.length) opts.functions = Object.fromEntries(tools.map((t) => [t.name, { description: t.description, params: t.parameters }]));
    if (schema) {
        const key = JSON.stringify(schema);
        if (!grammars.has(key)) grammars.set(key, await llama.createGrammarForJsonSchema(schema));
        opts.grammar = grammars.get(key);
    }
    const res = await chat.generateResponse(toHistory(messages), opts);
    const meter = chat.sequence.tokenMeter.getState();
    return {
        text: res.response || '',
        toolCalls: (res.functionCalls || []).map((c, i) => ({ id: `call_${Date.now().toString(36)}_${i}`, name: c.functionName, args: c.params ?? {} })),
        usage: { input: meter.usedInputTokens - meter0.usedInputTokens, output: meter.usedOutputTokens - meter0.usedOutputTokens },
        finishReason: res.metadata?.stopReason || 'unknown', ttftMs: ttft, ms: Date.now() - t0,
    };
}

if (require.main === module || process.send) {
    process.on('message', async (msg) => {
        try {
            if (msg.op === 'load') process.send({ id: msg.id, ok: true, ...(await load(msg)) });
            else if (msg.op === 'chat') process.send({ id: msg.id, ok: true, ...(await run(msg)) });
            else if (msg.op === 'dispose') { await model?.dispose?.(); process.exit(0); }
        } catch (e) { process.send({ id: msg.id, ok: false, error: String(e?.message || e).slice(0, 300) }); }
    });
    process.send?.({ ready: true });
}
