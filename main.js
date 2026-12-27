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
ipcMain.handle('vocal-lab:coach-status', () => ({ claude: !!findClaudeKey() || process.env.VOCAL_LAB_COACH_FAKE === '1' }));
let coachBusy = false;
ipcMain.handle('vocal-lab:coach-ask', async (e, dg) => {
    const { PLAN_SCHEMA, SYSTEM, cleanPlan, offlineCoach } = require('./src/coach');
    const text = JSON.stringify(dg ?? null);
    if (!dg || typeof dg !== 'object' || text.length > 60000) return { ok: false, error: 'The digest looks wrong.' };
    // Tests: a canned answer in the same shape, so the page can be checked without a key.
    if (process.env.VOCAL_LAB_COACH_FAKE === '1') { await new Promise((r) => setTimeout(r, 800)); return { ok: true, plan: cleanPlan({ ...offlineCoach(dg), summary: 'Claude (test answer): ' + offlineCoach(dg).summary }), model: 'test' }; }
    const apiKey = findClaudeKey();
    if (!apiKey) return { ok: false, error: 'No ANTHROPIC_API_KEY found.' };
    if (coachBusy) return { ok: false, error: 'Already asking.' };
    coachBusy = true;
    try {
        const Anthropic = require('@anthropic-ai/sdk');
        const client = new (Anthropic.default || Anthropic)({ apiKey, timeout: 120000, maxRetries: 2 });
        const res = await client.beta.messages.create({
            model: 'claude-opus-5-6',
            max_tokens: 16000,
            betas: ['server-side-fallback-2026-07-01'],
            fallbacks: 'default',
            output_config: { effort: 'medium', format: { type: 'json_schema', schema: PLAN_SCHEMA } },
            system: SYSTEM,
            messages: [{ role: 'user', content: `Here is my practice digest as JSON. Make my plan.\n\n${text}` }],
        });
        if (res.stop_reason !== 'end_turn') return { ok: false, error: res.stop_reason === 'refusal' ? 'Claude declined this request.' : `No usable answer (${res.stop_reason}).` };
        const last = res.content.filter((b) => b.type === 'text').at(-1);
        let plan = null;
        try { plan = cleanPlan(JSON.parse(last?.text || 'null')); } catch { plan = null; }
        return plan ? { ok: true, plan, model: res.model } : { ok: false, error: 'The answer did not fit the plan format.' };
    } catch (err) {
        const status = err?.status ? ` (${err.status})` : '';
        return { ok: false, error: `Could not reach Claude${status}.` };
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

app.on('window-all-closed', () => app.quit());
