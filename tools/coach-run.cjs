'use strict';
// Runs the coach agent from the command line over prepared cases (no window, no camera).
//   node tools/coach-run.cjs <cases.json | data.json> [--backend openai|local|claude] [--url http://127.0.0.1:8081/v1]
//        [--profile v1|v2|v3|v4|v5] [--repeat N]
//        [--ablate semantic,linknote,partial,trim] [--gather model|fixed] [--rules] [--only label-substring] [--out runs.jsonl] [--content] [--tag name] [--power power.csv]
// Evaluation options, all off by default (a plain run is the frozen v5):
//   --ablate a,b   v5 without one part: semantic (verifier without the meaning checks), linknote (no body-link note in the
//                  write message), partial (a repair rewrites the whole plan), trim (no sentence trimming before fallback)
//   --gather fixed the code calls all 7 tools itself (no first model call); default "model" lets the model pick
//   --rules        no model: each case gets Jazzper's rule-based plan (source "rules"), scored like the others
// Every record also holds completeness.{sentences,patterns,sessions,exercises} counts, the ablations and the gather mode.
// cases.json comes from tools/coach-cases.cjs; a plain stored-data file is also accepted (one case).
// Sentry: SENTRY_DSN in the environment (or in ./.env) sends real traces; VOCAL_LAB_SENTRY_DRYRUN=<file> writes envelopes.
// --power samples the GPU's power draw with nvidia-smi every 200 ms, to put an energy figure on each run.
const fs = require('fs');
const { spawn } = require('child_process');
const { extractNumbers } = require('../src/agent/tools');
const { runCoachAgent, runRules } = require('../src/agent/agent');
const { initTracing, NOOP } = require('../src/agent/trace');

const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
const envFile = (name) => { try { const m = fs.readFileSync('.env', 'utf8').match(new RegExp(`^${name}=(.+)$`, 'm')); return m ? m[1].trim().replace(/^["']|["']$/g, '') : ''; } catch { return ''; } };

function makeBackend(kind) {
    if (kind === 'openai') return require('../src/agent/llm-openai').openaiBackend({ url: arg('url') });
    if (kind === 'claude') {
        const apiKey = process.env.ANTHROPIC_API_KEY || envFile('ANTHROPIC_API_KEY');
        if (!apiKey) throw new Error('No ANTHROPIC_API_KEY.');
        const Anthropic = require('@anthropic-ai/sdk');
        return require('../src/agent/llm-claude').claudeBackend({ client: new (Anthropic.default || Anthropic)({ apiKey }) });
    }
    const { localBackend, findModel } = require('../src/agent/llm-local');
    const model = arg('model') || findModel();
    if (!model) throw new Error('No model file: pass --model or set VOCAL_LAB_LOCAL_MODEL.');
    return localBackend({ modelPath: model });
}

(async () => {
    const input = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
    let cases = input.cases || [{ label: 'data', numbers: extractNumbers(input, arg('now') ? Date.parse(arg('now')) : Date.now()) }];
    if (arg('only')) cases = cases.filter((c) => c.label.includes(arg('only')));
    const repeat = +arg('repeat', 1), out = arg('out'), tag = arg('tag', 'cli');
    const rules = process.argv.includes('--rules');
    const ablate = (arg('ablate', '') || '').split(',').map((x) => x.trim()).filter(Boolean), gather = arg('gather', 'model');
    const backend = rules ? { name: 'rules', model: 'rules', close() {} } : makeBackend(arg('backend', 'openai'));
    if (backend.info) { const i = await backend.info(); if (!i.ok) throw new Error(`Model server not reachable: ${i.error}`); }
    const dsn = (process.env.SENTRY_DSN || envFile('SENTRY_DSN')).trim();
    const tracer = initTracing({ dsn, content: process.argv.includes('--content'), release: 'jazzper@0.1.0', environment: process.env.VOCAL_LAB_SENTRY_ENV || 'batch' }) || NOOP;
    let power = null;
    if (arg('power')) { power = spawn('nvidia-smi', ['--query-gpu=timestamp,power.draw,utilization.gpu,memory.used', '--format=csv,noheader,nounits', '-lms', '200'], { stdio: ['ignore', fs.openSync(arg('power'), 'a'), 'ignore'] }); }
    const series = Date.now().toString(36);
    let n = 0;
    for (let r = 0; r < repeat; r++) for (const c of cases) {
        n++;
        const runId = `${tag}-${series}-${n}`;
        // The owner's dates form one conversation (an evening after evening coach); every synthetic run is its own.
        const conversationId = c.label.startsWith('owner') ? `${tag}-${series}-owner-r${r + 1}` : runId;
        const t0 = Date.now();
        let row;
        try {
            const res = rules ? runRules({ numbers: c.numbers }) : await runCoachAgent({ numbers: c.numbers, backend, tracer, runId, conversationId, profile: arg('profile', 'v5'), ablate, gather });
            row = { run: n, label: c.label, pass: r + 1, runId, start: t0, end: Date.now(), source: res.source, fellBack: res.fellBack, failure: res.failure, model: res.model, focus: res.plan?.focus?.metric, ...res.stats, plan: res.plan };
        } catch (e) {
            row = { run: n, label: c.label, pass: r + 1, runId, start: t0, end: Date.now(), crashed: String(e?.message || e).slice(0, 200) };
        }
        const { plan, ...brief } = row;
        console.log(JSON.stringify({ ...brief, toolCalls: (row.toolCalls || []).map((x) => x.name).join(','), ttft: undefined }));
        if (out) fs.appendFileSync(out, JSON.stringify(row) + '\n');
        await tracer.flush();
    }
    power?.kill();
    await tracer.flush(); backend.close();
    if (tracer.enabled) console.error(`sentry envelopes by HTTP status: ${JSON.stringify(require('../src/agent/trace').sentStats())}`);
    setTimeout(() => process.exit(0), 1500);
})().catch((e) => { console.error(e); process.exit(1); });
