'use strict';
// The Claude backend: the same neutral messages and tools, sent to the Messages API.
function claudeBackend({ client, model = 'claude-opus-5-6', effort = 'medium' }) {
    const toApi = (messages) => {
        const out = [];
        for (const m of messages) {
            if (m.role === 'user') out.push({ role: 'user', content: m.content });
            else if (m.role === 'assistant') {
                const content = [];
                if (m.content) content.push({ type: 'text', text: m.content });
                for (const c of m.toolCalls || []) content.push({ type: 'tool_use', id: c.id, name: c.name, input: c.args ?? {} });
                out.push({ role: 'assistant', content });
            } else if (m.role === 'tool') {
                const block = { type: 'tool_result', tool_use_id: m.id, content: m.content };
                const last = out.at(-1);
                if (last && last.role === 'user' && Array.isArray(last.content)) last.content.push(block); else out.push({ role: 'user', content: [block] });
            }
        }
        return out;
    };
    return {
        name: 'claude', provider: 'anthropic', model,
        async chat({ messages, tools, schema, maxTokens = 4000 }) {
            const t0 = Date.now();
            const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n');
            const params = { model, max_tokens: Math.max(maxTokens, 4000), system, messages: toApi(messages.filter((m) => m.role !== 'system')) };
            if (tools?.length) params.tools = tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters }));
            if (schema) params.output_config = { effort, format: { type: 'json_schema', schema } };
            const res = await client.beta.messages.create({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' });
            return {
                text: res.content.filter((b) => b.type === 'text').map((b) => b.text).join(''),
                toolCalls: res.content.filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id, name: b.name, args: b.input })),
                usage: { input: (res.usage?.input_tokens || 0) + (res.usage?.cache_read_input_tokens || 0) + (res.usage?.cache_creation_input_tokens || 0), output: res.usage?.output_tokens || 0 },
                finishReason: res.stop_reason, ms: Date.now() - t0, model: res.model,
            };
        },
        close() {},
    };
}
module.exports = { claudeBackend };
