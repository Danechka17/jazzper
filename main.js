// Jazzper: Electron main process.
// - Opens one window that loads only the bundled local page.
// - Wires the SmartSpectra SDK IPC channel (the SDK's native runtime runs here).
// - Grants camera + microphone to that local page only; everything else is denied.
// - Hands the renderer the API key from the environment or a local .env file.

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, BrowserWindow, ipcMain, session } = require('electron');
// In a packaged app the SDK's native runtime is shipped unpacked in
// resources/smartspectra (a .dylib/.dll/.so cannot be loaded from inside app.asar).
// Point the SDK at it before its main module loads the native library.
if (app.isPackaged) {
    const lib = { darwin: 'libsmartspectra_capi.dylib', win32: 'smartspectra_capi.dll', linux: 'libsmartspectra_capi.so' }[process.platform];
    if (lib) process.env.SMARTSPECTRA_CAPI_PATH = path.join(process.resourcesPath, 'smartspectra', lib);
}
const { bindSmartSpectraIpc } = require('@smartspectra/node-sdk/main');
// Quitting while the SDK still winds a session down (its native teardown finishes on a worker thread
// after the window has gone) crashed the app at exit ("napi_throw" in the log, 15 times). Every
// teardown is noted here, and the app quits only once they are done (at most 8 s).
const sdkTeardowns = new Set();
{
    const { SmartSpectraSDK } = require('@smartspectra/node-sdk');
    const destroy = SmartSpectraSDK.prototype.destroy;
    SmartSpectraSDK.prototype.destroy = function (...a) {
        const p = Promise.resolve(destroy.apply(this, a));
        sdkTeardowns.add(p); p.finally(() => sdkTeardowns.delete(p)).catch(() => {});
        return p;
    };
}
async function sdkSettled(ms = 8000) {
    const t = Date.now();
    while (Date.now() - t < ms) {
        if (!sdkTeardowns.size) { await new Promise((r) => setTimeout(r, 300)); if (!sdkTeardowns.size) return; } // a port closing just now may start one
        else await Promise.race([Promise.allSettled([...sdkTeardowns]), new Promise((r) => setTimeout(r, 500))]);
    }
}

function readKeyFrom(file, name = 'SMARTSPECTRA_API_KEY') {
    try {
        const m = fs.readFileSync(file, 'utf8').match(new RegExp(`^\\s*${name}\\s*=\\s*(.+?)\\s*$`, 'm'));
        return m ? m[1].replace(/^["']|["']$/g, '') : null;
    } catch { return null; }
}

// Developer runs can use a separate profile so they never touch the user's saved attempts.
if (process.env.VOCAL_LAB_USERDATA) app.setPath('userData', process.env.VOCAL_LAB_USERDATA);

function findApiKey() {
    return process.env.SMARTSPECTRA_API_KEY
        || readKeyFrom(path.join(__dirname, '.env'))
        || readKeyFrom(path.join(os.homedir(), '.jazzper.env'))
        || readKeyFrom(path.join(app.getPath('userData'), '.env'))
        || null;
}

function createWindow() {
    const win = new BrowserWindow({
        width: 1320,
        height: 860,
        minWidth: 1100,
        minHeight: 720,
        backgroundColor: '#0b0d12',
        title: 'Jazzper',
        webPreferences: {
            preload: path.join(__dirname, 'dist', 'preload.bundle.js'),
            contextIsolation: true,
            sandbox: true,
            nodeIntegration: false,
            // Keep the 20 ms microphone loop and the frame pump at full rate even when
            // the window is not in front (e.g. while a screen recorder is focused).
            backgroundThrottling: false,
        },
    });
    bindSmartSpectraIpc(win);
    // Closing while the camera runs used to crash the process on exit: the SDK's stop was
    // still draining on a worker thread when Node tore down. So the first close asks the page
    // to stop the camera, and the window really closes only once it has (or after 10 s).
    let closeReady = false, closeAsked = false;
    win.on('close', (e) => {
        if (closeReady || win.webContents.isDestroyed()) return;
        e.preventDefault();
        if (closeAsked) return;
        closeAsked = true;
        let timer = null;
        const finish = (ev) => {
            if (ev && ev.sender !== win.webContents) return;
            ipcMain.removeListener('vocal-lab:close-ready', finish);
            clearTimeout(timer);
            if (closeReady) return;
            closeReady = true;
            setTimeout(() => { if (!win.isDestroyed()) win.close(); }, 500);
        };
        timer = setTimeout(finish, 10000);
        ipcMain.on('vocal-lab:close-ready', finish);
        win.webContents.send('vocal-lab:close');
    });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    // With VOCAL_LAB_DEBUG=1, mirror renderer console lines into the terminal log.
    if (process.env.VOCAL_LAB_DEBUG === '1') {
        win.webContents.on('console-message', (e, ...old) => console.log('[renderer]', typeof e?.message === 'string' ? e.message : old[1]));
    }
    win.loadFile(path.join(__dirname, 'index.html'));
    if (process.env.VOCAL_LAB_DEVTOOLS === '1') win.webContents.openDevTools({ mode: 'detach' });
}

ipcMain.handle('vocal-lab:api-key', () => findApiKey());
// "Remember it on this computer": userData/.env, readable only by this user (findApiKey reads it next time).
ipcMain.handle('vocal-lab:api-key-save', (e, k) => {
    const key = String(k || '').trim();
    if (!/^[\w.-]{8,200}$/.test(key)) return false;
    // Keep any other line already there (a Claude key, a Sentry DSN): replace only this one.
    const file = path.join(app.getPath('userData'), '.env');
    try {
        let lines = [];
        try { lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l.trim() && !/^\s*(export\s+)?SMARTSPECTRA_API_KEY\s*=/.test(l)); } catch { /* first time */ }
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, [...lines, `SMARTSPECTRA_API_KEY=${key}`].join('\n') + '\n', { mode: 0o600 });
        fs.chmodSync(file, 0o600); // also when the file was there before with wider rights
        return true;
    } catch { return false; }
});
// "Sing like yourself": your best notes, kept (only after you agree) as short WAV files in this
// computer's Jazzper folder, one per note. Never uploaded. Deleted from My voice or with all data.
const voiceDir = () => path.join(app.getPath('userData'), 'my-voice');
const okMidi = (m) => Number.isInteger(m) && m >= 24 && m <= 108;
ipcMain.handle('vocal-lab:voice-list', () => {
    try {
        const meta = JSON.parse(fs.readFileSync(path.join(voiceDir(), 'notes.json'), 'utf8'));
        return meta.filter((n) => okMidi(n.midi) && fs.existsSync(path.join(voiceDir(), `note-${n.midi}.wav`)));
    } catch { return []; }
});
ipcMain.handle('vocal-lab:voice-save', (e, midi, bytes, info) => {
    if (!okMidi(midi) || !(bytes instanceof Uint8Array) || bytes.length > 4e6) return false;
    fs.mkdirSync(voiceDir(), { recursive: true });
    fs.writeFileSync(path.join(voiceDir(), `note-${midi}.wav`), bytes);
    let meta = [];
    try { meta = JSON.parse(fs.readFileSync(path.join(voiceDir(), 'notes.json'), 'utf8')); } catch { /* first one */ }
    meta = meta.filter((n) => n.midi !== midi);
    meta.push({ midi, at: new Date().toISOString(), score: Number(info?.score) || 0, cents: Number(info?.cents) || 0, sec: Number(info?.sec) || 0 });
    fs.writeFileSync(path.join(voiceDir(), 'notes.json'), JSON.stringify(meta));
    return true;
});
ipcMain.handle('vocal-lab:voice-read', (e, midi) => {
    if (!okMidi(midi)) return null;
    try { return new Uint8Array(fs.readFileSync(path.join(voiceDir(), `note-${midi}.wav`))); } catch { return null; }
});
// "Save my takes" (only after the singer agreed): sound and camera video of each take as WebM files in
// this computer's Jazzper folder, by date. Never uploaded. Refused when the disk has less than 3 GB free.
const takesDir = () => path.join(app.getPath('userData'), 'takes');
// MediaRecorder's WebM has no duration, so players cannot seek: write a Duration (ms) into the Segment's Info.
function webmWithDuration(buf, ms) {
    try {
        const b = Buffer.from(buf), at = b.indexOf(Buffer.from([0x15, 0x49, 0xA9, 0x66]));
        if (at < 0 || at > 4096 || !(ms > 0)) return b;
        const p = at + 4, first = b[p];
        let L = 1; while (L <= 8 && !(first & (0x80 >> (L - 1)))) L++;
        if (L > 8) return b;
        let size = first & (0xFF >> L); for (let k = 1; k < L; k++) size = size * 256 + b[p + k];
        const body = b.subarray(p + L, p + L + size);
        if (body.indexOf(Buffer.from([0x44, 0x89])) >= 0) return b;
        const dur = Buffer.alloc(11); dur[0] = 0x44; dur[1] = 0x89; dur[2] = 0x88; dur.writeDoubleBE(ms, 3);
        const n = size + 11, len = Buffer.alloc(8); len[0] = 0x01; let v = n; for (let k = 7; k >= 1; k--) { len[k] = v % 256; v = Math.floor(v / 256); }
        return Buffer.concat([b.subarray(0, p), len, body, dur, b.subarray(p + L + size)]);
    } catch { return Buffer.from(buf); }
}
ipcMain.handle('vocal-lab:take-save', (e, t) => {
    try {
        if (!t || !(t.bytes instanceof Uint8Array) || t.bytes.length > 600e6) return { ok: false, why: 'bad take' };
        const st = fs.statfsSync(app.getPath('userData'));
        if (st.bavail * st.bsize < 3e9) return { ok: false, why: 'disk' };
        const at = new Date(t.at), pad = (n) => String(n).padStart(2, '0');
        const day = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
        const name = `${pad(at.getHours())}-${pad(at.getMinutes())}-${pad(at.getSeconds())} ${String(t.label || 'take').replace(/[^\p{L}\p{N} ._-]+/gu, ' ').trim().slice(0, 60)}.webm`;
        fs.mkdirSync(path.join(takesDir(), day), { recursive: true });
        fs.writeFileSync(path.join(takesDir(), day, name), webmWithDuration(t.bytes, Number(t.ms)));
        return { ok: true, file: path.join(day, name) };
    } catch (err) { return { ok: false, why: String(err?.message || err) }; }
});
ipcMain.handle('vocal-lab:takes-open', (e, file) => {
    fs.mkdirSync(takesDir(), { recursive: true });
    const f = typeof file === 'string' ? path.join(takesDir(), file) : '';
    if (f && f.startsWith(takesDir() + path.sep) && fs.existsSync(f)) return require('electron').shell.showItemInFolder(f);
    return require('electron').shell.openPath(takesDir());
});
ipcMain.handle('vocal-lab:voice-delete', (e, midi) => {
    try {
        if (midi == null) { fs.rmSync(voiceDir(), { recursive: true, force: true }); return true; }
        if (!okMidi(midi)) return false;
        fs.rmSync(path.join(voiceDir(), `note-${midi}.wav`), { force: true });
        const f = path.join(voiceDir(), 'notes.json');
        fs.writeFileSync(f, JSON.stringify(JSON.parse(fs.readFileSync(f, 'utf8')).filter((n) => n.midi !== midi)));
        return true;
    } catch { return false; }
});
// The coach's deeper look: Claude reads only the numeric digest the page shows the singer
// before they agree to send it. The key never leaves this process and is never logged.
function findClaudeKey() {
    const name = 'ANTHROPIC_API_KEY';
    return process.env[name] || readKeyFrom(path.join(__dirname, '.env'), name) || readKeyFrom(path.join(os.homedir(), '.jazzper.env'), name)
        || readKeyFrom(path.join(app.getPath('userData'), '.env'), name) || null;
}
const findKey = (name) => process.env[name] || readKeyFrom(path.join(__dirname, '.env'), name) || readKeyFrom(path.join(os.homedir(), '.jazzper.env'), name)
    || readKeyFrom(path.join(app.getPath('userData'), '.env'), name) || null;
// Tracing (Sentry Agent Tracing) exists only when SENTRY_DSN is set, and only runs the singer ticked the box for are traced.
const traceAvailable = () => !!findKey('SENTRY_DSN') || !!process.env.VOCAL_LAB_SENTRY_DRYRUN;
const { findModel, localBackend } = require('./src/agent/llm-local');
// The default model: an OpenAI-compatible server on this machine (llama.cpp's llama-server, LM Studio, Ollama...).
const llmUrl = () => findKey('VOCAL_LAB_LLM_URL') || require('./src/agent/llm-openai').DEFAULT_URL;
async function localServer() {
    const url = llmUrl();
    if (!/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])[:/]/.test(url) && findKey('VOCAL_LAB_LLM_REMOTE') !== '1') return null; // numbers stay on this machine unless asked otherwise
    const b = require('./src/agent/llm-openai').openaiBackend({ url });
    return (await b.info()).ok ? b : null;
}
ipcMain.handle('vocal-lab:coach-status', async () => ({
    claude: !!findClaudeKey() || process.env.VOCAL_LAB_COACH_FAKE === '1',
    local: !!(await localServer()) || !!findModel(app.getPath('userData')),
    trace: traceAvailable(),
}));
let coachBusy = false, local = null, localIdle = null;
function localModel() {
    const file = findModel(app.getPath('userData'));
    if (!file) return null;
    if (!local || local.file !== file) { local?.backend.close(); local = { file, backend: localBackend({ modelPath: file }) }; }
    clearTimeout(localIdle);
    localIdle = setTimeout(() => { local?.backend.close(); local = null; }, 180000); // give the memory back after 3 quiet minutes
    localIdle.unref?.();
    return local.backend;
}
app.on('before-quit', () => {
    clearTimeout(localIdle); local?.backend.close();
});
function makeTracer(on) {
    if (!on || !traceAvailable()) return require('./src/agent/trace').NOOP;
    try {
        return require('./src/agent/trace').initTracing({ dsn: findKey('SENTRY_DSN'), content: process.env.VOCAL_LAB_SENTRY_CONTENT === '1',
            release: `jazzper@${app.getVersion()}`, environment: process.env.VOCAL_LAB_SENTRY_ENV || (process.env.VOCAL_LAB_FAKE === '1' ? 'fake-data' : 'production') }) || require('./src/agent/trace').NOOP;
    } catch (err) { console.error('tracing off:', err?.message); return require('./src/agent/trace').NOOP; }
}
// The coach agent: a model with read-only tools over the singer's own numbers, a verifier, Jazzper's rules as the fallback.
// `numbers` come from the page (extractNumbers: only numbers); `opts` = { backend: 'local' | 'claude', trace: boolean }.
ipcMain.handle('vocal-lab:coach-ask', async (e, dg, numbers, opts) => {
    const { cleanPlan, offlineCoach } = require('./src/coach');
    const text = JSON.stringify(dg ?? null);
    if (!dg || typeof dg !== 'object' || text.length > 60000) return { ok: false, error: 'The digest looks wrong.' };
    // Tests: a canned answer in the same shape, so the page can be checked without a model or a key.
    if (process.env.VOCAL_LAB_COACH_FAKE === '1') { await new Promise((r) => setTimeout(r, 800)); return { ok: true, plan: cleanPlan({ ...offlineCoach(dg), summary: 'Claude (test answer): ' + offlineCoach(dg).summary }), model: 'test', source: 'claude' }; }
    if (!numbers || typeof numbers !== 'object' || !numbers.profile || JSON.stringify(numbers).length > 400000) return { ok: false, error: 'The numbers look wrong.' };
    if (coachBusy) return { ok: false, error: 'Already asking.' };
    const wantClaude = opts?.backend === 'claude';
    let backend;
    if (wantClaude) {
        const apiKey = findClaudeKey();
        if (!apiKey) return { ok: false, error: 'No ANTHROPIC_API_KEY found.' };
        const Anthropic = require('@anthropic-ai/sdk');
        backend = require('./src/agent/llm-claude').claudeBackend({ client: new (Anthropic.default || Anthropic)({ apiKey, timeout: 120000, maxRetries: 2 }) });
    } else {
        backend = (await localServer()) || localModel();
        if (!backend) return { ok: false, error: 'No local model found (no server at ' + llmUrl() + ' and no model file).' };
    }
    coachBusy = true;
    const tracer = makeTracer(opts?.trace === true);
    try {
        const { runCoachAgent } = require('./src/agent/agent');
        const r = await runCoachAgent({ numbers, backend, tracer, onProgress: (m) => { try { e.sender.send('vocal-lab:coach-progress', m); } catch { /* window closed */ } } });
        await tracer.flush();
        const st = r.stats;
        // Developer log of one run (numbers and timings only), for measuring the agent.
        if (process.env.VOCAL_LAB_COACH_LOG) { try { fs.appendFileSync(process.env.VOCAL_LAB_COACH_LOG, JSON.stringify({ at: new Date().toISOString(), backend: r.backend, model: r.model, source: r.source, fellBack: r.fellBack, failure: r.failure, traced: tracer.enabled, stats: st, plan: r.plan }) + '\n'); } catch { /* log only */ } }
        return { ok: true, plan: r.plan, model: r.model, source: wantClaude ? 'claude' : 'agent', fellBack: r.fellBack, failure: r.failure,
            run: { steps: st.steps, tools: st.toolCalls.map((t) => t.name), rejected: st.rejections.length, tokens: st.usage, ms: st.totalMs, traced: tracer.enabled } };
    } catch (err) {
        tracer.capture(err); await tracer.flush();
        return { ok: false, error: 'The coach could not finish.' };
    } finally { coachBusy = false; }
});
// Developer self-test: VOCAL_LAB_TEST_VIDEO=/path/clip.mp4 feeds a file instead of the camera.
ipcMain.handle('vocal-lab:config', () => ({
    debug: process.env.VOCAL_LAB_DEBUG === '1',
    testVideo: process.env.VOCAL_LAB_TEST_VIDEO || null,
    fake: process.env.VOCAL_LAB_FAKE === '1',
    realMic: process.env.VOCAL_LAB_REAL_MIC === '1', // with fake: the real microphone (tests the listening with real sound)
    standing: process.env.VOCAL_LAB_STANDING === '1',
    idleStopMs: Number(process.env.VOCAL_LAB_IDLE_MS) || null,
}));

app.whenReady().then(() => {
    // Camera (for SmartSpectra) and microphone (for pitch) are allowed only for
    // our own bundled file:// page. No other permission is ever granted.
    session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
        const url = (details && details.requestingUrl) || (wc && wc.getURL()) || '';
        callback(permission === 'media' && url.startsWith('file://'));
    });
    session.defaultSession.setPermissionCheckHandler((wc, permission, origin) =>
        permission === 'media' && String(origin || '').startsWith('file://'));
    createWindow();
});

app.on('window-all-closed', () => { sdkSettled().finally(() => app.quit()); });
// Cmd+Q quits without that event: hold the quit until the SDK has wound down, then quit for real.
let sdkQuitHeld = false;
app.on('will-quit', (e) => {
    if (sdkQuitHeld || !sdkTeardowns.size) return;
    e.preventDefault(); sdkQuitHeld = true;
    sdkSettled().finally(() => app.quit());
});
