'use strict';
// The local backend: a worker process holds the model; this side sends it chat requests.
const { fork } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

/** Where a model file may be: VOCAL_LAB_LOCAL_MODEL, <userData>/models, ~/.jazzper/models, or the research folder. */
function findModel(userData) {
    const env = process.env.VOCAL_LAB_LOCAL_MODEL;
    if (env && fs.existsSync(env)) return env;
    for (const dir of [userData && path.join(userData, 'models'), path.join(os.homedir(), '.jazzper', 'models')].filter(Boolean)) {
        try { const f = fs.readdirSync(dir).find((x) => /\.gguf$/i.test(x)); if (f) return path.join(dir, f); } catch { /* none */ }
    }
    return null;
}

function localBackend({ modelPath, timeoutMs = 240000 }) {
    let child = null, nextId = 1, info = null;
    const waiting = new Map();
    const start = () => {
        if (child) return;
        const env = { ...process.env };
        if (process.versions.electron) env.ELECTRON_RUN_AS_NODE = '1'; // the app's own Electron binary doubles as Node
        child = fork(path.join(__dirname, 'llm-worker.js'), [], { env, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
        child.on('message', (m) => { const w = waiting.get(m.id); if (w) { waiting.delete(m.id); m.ok ? w.resolve(m) : w.reject(new Error(m.error)); } });
        child.on('exit', () => { for (const w of waiting.values()) w.reject(new Error('The local model process stopped.')); waiting.clear(); child = null; info = null; });
    };
    const call = (msg) => new Promise((resolve, reject) => {
        start();
        const id = nextId++, timer = setTimeout(() => { waiting.delete(id); reject(new Error('The local model took too long.')); child?.kill(); }, timeoutMs);
        waiting.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
        child.send({ id, ...msg });
    });
    return {
        name: 'local', provider: 'llama.cpp', get model() { return info?.modelName || path.basename(modelPath).replace(/\.gguf$/i, ''); },
        get loaded() { return !!info; },
        async load() { if (!info) info = await call({ op: 'load', modelPath }); return info; },
        async chat(req) { await this.load(); return call({ op: 'chat', ...req }); },
        close() { try { child?.send({ op: 'dispose' }); setTimeout(() => child?.kill(), 1500).unref(); } catch { /* gone */ } },
    };
}

module.exports = { localBackend, findModel };
