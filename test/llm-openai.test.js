'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { textToolCalls, toApi } = require('../src/agent/llm-openai.js');

const names = (t) => textToolCalls(t).map((c) => [c.name, c.args]);

test('text tool calls: the asked-for envelope, fenced or with a sentence around it', () => {
    assert.deepStrictEqual(names('{"tool_calls": [{"name": "get_voice_profile", "arguments": {}}]}'), [['get_voice_profile', {}]]);
    assert.deepStrictEqual(names('I will read it.\n```json\n{"tool_calls":[{"name":"a","arguments":{"count":3}},{"name":"b","arguments":{}}]}\n```'), [['a', { count: 3 }], ['b', {}]]);
});

test('text tool calls: bare lists, single objects, OpenAI-style function objects', () => {
    assert.deepStrictEqual(names('[{"name":"a","arguments":{}},{"name":"b","arguments":{}}]'), [['a', {}], ['b', {}]]);
    assert.deepStrictEqual(names('{"name":"a","arguments":{}}\n{"name":"b","parameters":{"count":2}}'), [['a', {}], ['b', { count: 2 }]]);
    assert.deepStrictEqual(names('{"tool_calls":[{"type":"function","function":{"name":"a","arguments":"{\\"count\\":1}"}}]}'), [['a', { count: 1 }]]);
});

test('text tool calls: a plan or plain text is not a tool call', () => {
    assert.deepStrictEqual(names('{"summary":"x","patterns":[{"title":"t"}]}'), []);
    assert.deepStrictEqual(names('No tools needed, here is the answer.'), []);
});

test('text tools mode: tool turns become plain user and assistant text', () => {
    const msgs = toApi([{ role: 'assistant', content: '', toolCalls: [{ id: 'x', name: 'a', args: {} }] }, { role: 'tool', id: 'x', content: '{"v":1}' }], { textTools: true });
    assert.deepStrictEqual(msgs, [{ role: 'assistant', content: '{"tool_calls":[{"name":"a","arguments":{}}]}' }, { role: 'user', content: 'Tool result:\n{"v":1}' }]);
});
