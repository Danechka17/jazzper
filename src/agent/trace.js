'use strict';
// Sentry Agent Tracing for the coach, with the privacy rules in one place.
//  - Off unless SENTRY_DSN is set (env, vocal-lab/.env, ~/.jazzper.env) AND the singer ticked the box for this run.
//  - Only numbers and timings leave: model name, token counts, durations, tool names, counts, verdicts.
//    Prompts, tool results and answers are attached only when VOCAL_LAB_SENTRY_CONTENT=1 (developer runs on throwaway data).
//  - No audio, no video, no raw signals ever reach this module: the agent only sees compact numbers.
//  - No automatic integrations (no breadcrumbs, no crash dumps, no screenshots): only the spans we create and caught errors.
// Dry run: VOCAL_LAB_SENTRY_DRYRUN=<file> writes each envelope to that file instead of sending it.

const fs = require('fs');

let Sentry = null, inited = false;
const sent = {}; // HTTP status of every envelope sent, to know traces arrived without debug logs

function loadSdk() {
    if (Sentry) return Sentry;
    Sentry = require('@sentry/node'); // plain Node SDK: it works in Electron's main process, and brings no crash-dump or screenshot code
    return Sentry;
}

function dryTransport(file) {
    return () => ({
        send: async (envelope) => {
            const [, items] = envelope;
            fs.appendFileSync(file, JSON.stringify(items.map(([h, p]) => ({ type: h.type, payload: p }))) + '\n');
            return { statusCode: 200 };
        },
        flush: async () => true,
    });
}

function countingTransport(S) {
    return (options) => {
        const t = S.makeNodeTransport(options);
        return { ...t, send: async (envelope) => { const r = await t.send(envelope); const k = String(r?.statusCode ?? 'none'); sent[k] = (sent[k] || 0) + 1; return r; } };
    };
}

const noopSpan = { setAttribute() {}, setAttributes() {}, setStatus() {}, end() {} };
const NOOP = {
    enabled: false, content: false,
    span: async (spec, fn) => fn(noopSpan),
    capture() {}, message() {}, flush: async () => true,
};

/** { dsn, dryRun, content, release, environment } -> a tracer, or null when tracing cannot start. */
function initTracing(opts = {}) {
    const dryRun = opts.dryRun || process.env.VOCAL_LAB_SENTRY_DRYRUN || '';
    const dsn = dryRun ? 'https://dry@o0.ingest.sentry.io/0' : opts.dsn;
    if (!dsn) return null;
    const S = loadSdk();
    if (!inited) {
        S.init({
            dsn,
            release: opts.release,
            environment: opts.environment || 'production',
            tracesSampleRate: 1,
            sendDefaultPii: false,
            defaultIntegrations: false,
            integrations: [],
            transport: dryRun ? dryTransport(dryRun) : countingTransport(S),
            debug: process.env.VOCAL_LAB_SENTRY_DEBUG === '1',
            dataCollection: { genAI: { inputs: !!opts.content, outputs: !!opts.content } },
        });
        inited = true;
    }
    return {
        enabled: true, content: !!opts.content, sdk: S,
        span: (spec, fn) => S.startSpan({ op: spec.op, name: spec.name, attributes: clean(spec.attributes) }, async (span) => {
            const wrap = { setAttribute: (k, v) => v != null && span.setAttribute(k, v), setAttributes: (a) => span.setAttributes(clean(a)), setStatus: (s) => span.setStatus(s), end: () => span.end() };
            return fn(wrap);
        }),
        capture: (err, extra) => S.captureException(err, { extra: extra || undefined }),
        // A warning issue with no free text: a fixed title, a fingerprint and short tags.
        message: (title, { level = 'warning', fingerprint, tags } = {}) => S.captureMessage(title, { level, fingerprint, tags }),
        flush: () => S.flush(4000),
    };
}
const clean = (a = {}) => Object.fromEntries(Object.entries(a).filter(([, v]) => v != null));

module.exports = { initTracing, NOOP, sentStats: () => ({ ...sent }) };
