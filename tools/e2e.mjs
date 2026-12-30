// End-to-end check: starts Jazzper in fake mode (synthetic camera and singing, a throwaway data
// folder), clicks through every task over the Chrome DevTools Protocol and fails on any page error
// or missing screen. About 3 minutes. Usage: npm run e2e
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.E2E_PORT) || 9336;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jazzper-e2e-'));
// The Electron binary itself (not the npx wrapper), so killing it at the end closes the window.
const electron = createRequire(path.join(root, 'package.json'))('electron');
try { await fetch(`http://127.0.0.1:${port}/json`); console.log(`port ${port} is busy: close the other test window first`); process.exit(1); } catch { /* free */ }
const env = { ...process.env, VOCAL_LAB_FAKE: '1', VOCAL_LAB_COACH_FAKE: '1', VOCAL_LAB_USERDATA: dir };
delete env.ELECTRON_RUN_AS_NODE;
const app = spawn(electron, ['.', `--remote-debugging-port=${port}`, '--mute-audio'], { cwd: root, env, stdio: 'ignore' });

const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));
let ws, id = 0;
const pending = new Map(), pageErrors = [], results = [];
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
async function ev(expr) {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result?.exceptionDetails) throw new Error(`${expr.slice(0, 80)}… threw: ${r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text}`);
    return r.result?.result?.value;
}
// Wait until a page expression is truthy (checked every 0.5 s).
async function until(expr, seconds, what) {
    const end = Date.now() + seconds * 1000;
    while (Date.now() < end) { if (await ev(expr)) return; await sleep(0.5); }
    throw new Error(`timed out after ${seconds} s waiting for ${what}`);
}
async function check(name, fn) {
    const t = Date.now();
    try { await fn(); results.push(`ok   ${name} (${((Date.now() - t) / 1000).toFixed(0)} s)`); }
    catch (e) { results.push(`FAIL ${name}: ${e.message}`); }
    console.log(results.at(-1));
}
const click = (sel) => ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) throw new Error('no ${sel.replace(/'/g, '')}'); e.click(); return 1; })()`);
const text = (sel) => ev(`document.querySelector(${JSON.stringify(sel)})?.innerText || ''`);
const step = () => ev('document.body.dataset.step || ""');
const esc = () => ev("document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape' })); 1");
const home = async () => { await esc(); await sleep(0.5); await ev("document.getElementById('btn-back')?.click(); document.getElementById('tab-home').click(); 1"); await sleep(0.5); };

let failed = false;
try {
    // Connect to the window.
    let page;
    for (let k = 0; k < 60 && !page; k++) {
        await sleep(0.5);
        try { page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page' && t.url.includes('index.html')); } catch { /* not up yet */ }
    }
    if (!page) throw new Error('the window did not open');
    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((r) => ws.addEventListener('open', r));
    ws.addEventListener('message', (m) => {
        const d = JSON.parse(m.data);
        if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); }
        if (d.method === 'Runtime.exceptionThrown') pageErrors.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
        if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') pageErrors.push(d.params.args.map((a) => a.value ?? a.description).join(' '));
    });
    await send('Runtime.enable');
    await until('!!window.__vlDebug', 20, 'the app to load');

    await check('consent first, then the home screen with six tasks', async () => {
        if (await ev("document.getElementById('consent').hidden")) throw new Error('consent not shown on a fresh profile');
        await click('#consent-check'); await click('#consent-ok');
        if (!/Start here/.test(await text('#today-go'))) throw new Error('no first-time start');
        const n = await ev("document.querySelectorAll('.task').length");
        if (n !== 6) throw new Error(`${n} task cards`);
        if (!(await ev("!!document.querySelector('.bird-slot svg')"))) throw new Error('no bird');
    });
    await check('input choices are independent, available before capture and refreshed on hot-plug', async () => {
        await ev(`(() => {
            window.__testInputs = [{kind: 'videoinput', deviceId: 'internal', label: 'Built-in camera'},
                {kind: 'videoinput', deviceId: 'usb', label: 'USB camera'},
                {kind: 'audioinput', deviceId: 'laptop', label: 'Internal microphone'}];
            navigator.mediaDevices.enumerateDevices = async () => window.__testInputs;
            return 1;
        })()`);
        await click('#btn-settings');
        await until("document.querySelector('#camera').options.length === 3", 3, 'camera choices');
        await ev("window.__testInputs.push({kind:'audioinput',deviceId:'headset',label:'Headset mic'}); navigator.mediaDevices.dispatchEvent(new Event('devicechange')); 1");
        await until("document.querySelector('#mic').options.length === 3", 3, 'headset mic');
        await ev("document.querySelector('#camera').value='usb'; document.querySelector('#camera').onchange()");
        await ev("document.querySelector('#mic').value='headset'; document.querySelector('#mic').onchange()");
        if (!(await ev("localStorage.getItem('vocal-lab.camera')==='usb' && localStorage.getItem('vocal-lab.mic')==='headset' && !document.querySelector('#preview').srcObject && !window.__vlDebug.live.chest.length"))) throw new Error('device choices activated capture or were not saved');
        await ev("window.__testInputs.pop(); navigator.mediaDevices.dispatchEvent(new Event('devicechange')); 1");
        await until("/unavailable/i.test(document.querySelector('#device-hint').textContent)", 3, 'unplug hint');
        await ev("document.querySelector('#mic').value=''; document.querySelector('#mic').onchange()");
        if (!(await ev("document.querySelector('#camera').value==='usb' && !localStorage.getItem('vocal-lab.mic')"))) throw new Error('automatic mic changed the camera choice');
        await click('#settings-close');
    });
    await check('camera starts (fake)', async () => {
        await ev('window.__vlFakeStable = false; 1');
        await click('#btn-camera');
        await until("/measuring/.test(document.getElementById('sdk-status').textContent)", 15, 'the camera');
    });
    await check('feather stays mounted through changing tips, pause works, readiness comes from the camera', async () => {
        await click('[data-go=note]');
        await until("!!document.querySelector('#coach .plume')", 5, 'the feather');
        await ev("window.__perch = document.querySelector('.perch'); 1");
        if (!(await ev(`(() => {
            const scene = window.__perch.getBoundingClientRect();
            const bird = window.__perch.querySelector('.b-body').getBoundingClientRect();
            return bird.width > scene.width * 0.25 && bird.left > scene.left && bird.right < scene.right
                && bird.top > scene.top && bird.bottom < scene.bottom;
        })()`))) throw new Error('the bird is clipped or missing');
        await click('.feather-toggle');
        if (!(await ev("document.querySelector('#coach').classList.contains('still') && /Resume/.test(document.querySelector('.feather-toggle').title)"))) throw new Error('animation did not pause');
        await click('.feather-toggle');
        await until("/shoulders/.test(document.querySelector('#coach').innerText)", 15, 'a new tip');
        if (!(await ev("window.__perch === document.querySelector('.perch') && document.querySelectorAll('#coach .ck.ok').length === 2"))) throw new Error('the scene restarted or checks are missing');
    });
    await ev('window.__vlFakeStable = true; 1');
    await check('long note: the guide, learn the quiet breath, one press then notes by themselves, the tired bird, a short sound left out, result with words, listen back', async () => {
        await click('[data-go=note]');
        await until("/Learn my quiet breath/.test(document.getElementById('btn-record').innerText)", 5, 'the calibration button');
        if (!/wide, for a start/.test(await text('#band-line'))) throw new Error('beginner zone is not "wide"');
        if (!/Camera on/.test(await text('#coach')) && !/learn your quiet breath/.test(await text('#coach'))) throw new Error(`guide while the camera gets ready: "${await text('#coach')}"`);
        await until("/First: let Jazzper learn your quiet breath/.test(document.getElementById('coach').innerText)", 40, 'the guide to say: learn your quiet breath'); // the tuning tip also names it ("then 22 s to learn…")
        if (await ev("!!document.querySelector('#coach .perch')")) throw new Error('feather still visible after readiness');
        await click('#btn-record');
        await click('#btn-settings');
        if (!(await ev("document.querySelector('#camera').disabled && document.querySelector('#mic').disabled"))) throw new Error('devices were not locked during calibration');
        await click('#settings-close');
        // The fake camera's quiet breath is not always clean: then the retry card shows (checked too).
        await until("/Start singing|Try the breath again/.test(document.getElementById('btn-record').innerText)", 60, 'calibration to finish');
        if (await ev("!!document.getElementById('calib-skip2')")) {
            if (!/try that breath once more/i.test(await text('#calib-line'))) throw new Error('the retry card has no friendly title');
            await click('#calib-skip2'); await sleep(0.3);
            await until("/Start singing/.test(document.getElementById('btn-record').innerText)", 5, 'sing anyway');
        }
        await click('#btn-record'); // the only press: from now on it listens for each note
        await sleep(0.6);
        if (!/Breathe in, then sing/.test(await text('#coach'))) throw new Error(`guide before the note: "${await text('#coach')}"`);
        // Long Flight: the bird flies through rings, one for each second in tune.
        await until("Number(document.getElementById('live-rings').innerText) >= 2", 30, 'rings passed in flight');
        await ev('window.__vlFakeExtra = () => 3500; 1'); // a longer note that sinks at the end
        await until("/Air running low/.test(document.getElementById('coach').innerText)", 20, 'the tired bird');
        await until("!document.getElementById('result').hidden && /next note/.test(document.getElementById('coach').innerText)", 45, 'the result under the bird, listening for the next note');
        // Sing like yourself: the offer after a good note, then that note kept as a file.
        await until("!!document.getElementById('own-yes')", 10, 'the offer to keep my best notes');
        await click('#own-yes');
        await until("(async () => (await window.vocalLab.voiceList()).length >= 1)()", 20, 'the note kept on disk');
        await ev('window.__vlFakeExtra = () => -7000; 1'); // a 1 s sound: not counted
        const n0 = await ev('window.__vlDebug.data.attempts.length');
        await until("/not counted/.test(document.getElementById('coach').innerText)", 15, 'the short sound to be left out');
        if ((await ev('window.__vlDebug.data.attempts.length')) !== n0) throw new Error('a short sound was saved as a note');
        await ev('window.__vlFakeExtra = null; 1');
        await click('#btn-record'); // Pause
        await until("document.body.dataset.step === 'result'", 5, 'the result after Pause');
        const head = await text('#result');
        if (!/In tune for|in tune/i.test(head)) throw new Error(`headline: ${head.slice(0, 80)}`);
        if (!(await ev("document.querySelectorAll('#result .r-stars .st').length === 5"))) throw new Error('no stars for the flight');
        await ev("document.getElementById('more').open = true; 1"); await sleep(1);
        const tiles = await ev("document.querySelectorAll('#more .stat').length");
        if (tiles < 5) throw new Error(`${tiles} detail tiles`);
        if (/¢|\bdB\b/.test(await ev("[...document.querySelectorAll('#more .stat')].map((e) => e.innerText).join(' ')"))) throw new Error('cents or dB in the word tiles');
        await until("document.getElementById('btn-listen') && !document.getElementById('btn-listen').hidden", 5, 'the Listen button');
        await click('#btn-listen'); await sleep(0.5);
        if (!/Stop/.test(await text('#btn-listen'))) throw new Error('Listen does not play');
        await click('#btn-listen');
        if (!/Listen/.test(await text('#btn-listen'))) throw new Error('Stop does not stop');
    });
    await home();
    await check('sing like yourself: the kept note is a real sound file, listed on My voice, and the start note in Song Forest', async () => {
        const w = await ev(`(async () => {
            const l = await window.vocalLab.voiceList(), b = await window.vocalLab.voiceRead(l[0].midi);
            const buf = await new AudioContext().decodeAudioData(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
            const ch = buf.getChannelData(0); let peak = 0; for (let i = 0; i < ch.length; i++) peak = Math.max(peak, Math.abs(ch[i]));
            return { riff: String.fromCharCode(b[0], b[1], b[2], b[3]), dur: buf.duration, peak, midi: l[0].midi };
        })()`);
        if (w.riff !== 'RIFF' || !(w.dur > 0.8 && w.dur <= 2.5) || !(w.peak > 0.2)) throw new Error('the kept note: ' + JSON.stringify(w));
        await click('#tab-me'); await sleep(1);
        if (!(await ev("document.querySelectorAll('#me-voice .own-chip').length >= 1"))) throw new Error('no kept note on My voice');
        await click('#me-voice [data-own-play]'); await sleep(0.5);
        await home();
        await click('[data-go=song]'); await sleep(0.8);
        await click('[data-pick=ode]'); await sleep(0.3);
        await click('#song-hear-b');
        await until("/own voice/.test(document.getElementById('song-hear-st').innerText)", 10, 'the song start in my own voice');
        if (await ev('window.__vlHeard') !== 'own') throw new Error('the song start was played as a tone');
    });
    await home();
    await check('long flight: swell (soft, loud, soft) with its hill, five stars with a checklist', async () => {
        await click('[data-go=note]'); await sleep(0.5);
        await click('[data-task=swell]');
        if (!/soft, louder, soft again/.test(await text('#pick-note-hint'))) throw new Error('no swell hint');
        await click('[data-vowel=oo]');
        // The fake voice sings the chosen note for 9 s, growing 14 dB louder in the middle and fading again.
        await ev(`window.__vlFakeVoice = (t, mode, mi) => { if (mode !== 'armed' && mode !== 'singing') return null; const k = t - (mi.demo ? mi.demo.at + mi.demo.ms + 700 : mi.start + 1500), tg = mi.live?.target; window.__sawDemo ||= !!mi.demo;
            if (k < 0 || k > 9000 || tg == null) return { f0: null, db: -65 }; return { f0: 440 * Math.pow(2, (tg - 69) / 12), db: -36 + 14 * Math.sin(Math.PI * k / 9000) }; }; 1`);
        await ev("document.getElementById('calib-skip2')?.click(); 1"); await sleep(0.3);
        await click('#btn-record');
        try { await until("/Swell/.test(document.getElementById('gb-title').innerText)", 10, 'the swell title'); }
        catch (e) { throw new Error(`${e.message}; button: ${await text('#btn-record')}; calib: ${await text('#calib-line')}`); }
        await until("window.__vlDebug.data.attempts.at(-1)?.task === 'swell'", 45, 'a swell take');
        if (!(await ev('!!window.__sawDemo'))) throw new Error('no swell demo (soft, loud, soft) before singing');
        await ev('window.__vlFakeVoice = null; 1');
        const a = await ev('(() => { const a = window.__vlDebug.data.attempts.at(-1); return { vowel: a.vowel, lv: a.result.pitch?.level }; })()');
        if (a.vowel !== 'oo') throw new Error(`vowel not kept: ${a.vowel}`);
        if (!(a.lv && a.lv.peakDb - a.lv.startDb >= 6 && a.lv.peakDb - a.lv.endDb >= 6)) throw new Error(`no swell in the level: ${JSON.stringify(a.lv)}`);
        await click('#btn-record'); // Pause
        await until("document.body.dataset.step === 'result'", 5, 'the result after Pause');
        if ((await ev("document.querySelectorAll('#result .r-stars .st').length")) !== 5) throw new Error('not five stars');
        if (!/grew louder/i.test(await text('#result .vr-rows'))) throw new Error('no checklist');
        if ((await ev("document.querySelectorAll('#result .vr-row.ok').length")) < 3) throw new Error(`swell checks: ${await text('#result .vr-rows')}`);
        await click('[data-vowel=ah]');
        await click('[data-task=free]');
    });
    await home();
    await check('song: sing, result with the breath map, click a phrase', async () => {
        await click('[data-go=song]');
        await sleep(1);
        // Song Forest: pick a songbook tune; its notes wait ahead as berries.
        if ((await ev("document.querySelectorAll('#song-picks .song-pick').length")) < 8) throw new Error('no song choice');
        await click('[data-pick=ode]');
        if ((await ev("document.getElementById('prep-song').value")) !== 'Ode to Joy') throw new Error('the pick did not name the song');
        await click('#btn-record');
        await until("/\\/ 30/.test(document.getElementById('live-rings').innerText)", 15, 'the berry counter');
        // While singing the guide is one short line that does not grow (it used to repeat a hint every tick).
        await until("/Sing your verse/.test(document.getElementById('coach').innerText)", 20, 'the singing line');
        const lens = [];
        for (let k = 0; k < 6; k++) { lens.push(await ev("document.getElementById('coach').innerText.length")); await sleep(0.3); }
        if (Math.max(...lens) > 160 || /Enter/.test(await text('#coach'))) throw new Error(`song guide grows or nags: ${lens.join(',')}`);
        await until("document.body.dataset.step === 'result'", 60, 'the song result');
        if (!(await ev("!!document.querySelector('canvas.breathmap')"))) throw new Error('no breath map');
        await ev(`(() => { const c = document.querySelector('canvas.breathmap'), h = c._hits[0], r = c.getBoundingClientRect();
            c.dispatchEvent(new MouseEvent('click', { clientX: r.left + (h.x0 + h.x1) / 2 * r.width / c.offsetWidth, clientY: r.top + 40, bubbles: true })); return 1; })()`);
        await sleep(0.5);
        if (!/Phrase 1/.test(await text('#phrase-info'))) throw new Error('phrase click shows nothing');
        if (!(await ev("document.querySelectorAll('#result .r-stars .st').length === 5"))) throw new Error('no stars for the song');
        if (/no data/.test(await text('#result'))) throw new Error('"no data" is back in the song result');
    });
    await home();
    await check('calm down (shortened): ring, before/after, how do you feel', async () => {
        await ev('window.__vlCalmScale = 0.12; 1');
        await click('[data-go=calm]'); await sleep(1);
        await click('#opt-calm .feel-b[data-f="0"]');
        await click('#btn-record');
        await until("!document.getElementById('game').hidden && document.getElementById('bigcue').classList.contains('game')", 20, 'the kite game');
        await until("document.body.dataset.step === 'result'", 90, 'the calm-down result');
        if (!(await ev("!!document.querySelector('.ba-list') || /not enough data/.test(document.getElementById('result').innerText)"))) throw new Error('no before/after');
        await click('#feel-after .feel-b[data-f="2"]');
        if (!/You felt/.test(await text('#result'))) throw new Error('feelings not shown');
    });
    await home();
    await check('check-up: hear, match, move, then the passport and My voice', async () => {
        await ev('window.__vlGameScale = 0.5; 1');
        await click('[data-go=checkup]'); await sleep(1);
        await click('#btn-record');
        await until("!document.getElementById('cu-ans').hidden", 20, 'the higher / lower buttons');
        await until("document.body.dataset.step === 'result'", 200, 'the passport');
        const r = await text('#result');
        if (!/passport is ready/.test(r) || !/Hear[\s\S]*Match[\s\S]*Move/.test(r)) throw new Error('result: ' + r.slice(0, 160));
        if (!(await ev("document.querySelectorAll('#result .lv i.on').length >= 6"))) throw new Error('no skill levels');
        await click('#open-me'); await sleep(1);
        const me = await text('#v-me');
        if (!/Vocal passport/.test(me) || !/Body & voice map/.test(me) || !/You hear a difference/.test(me)) throw new Error('My voice: ' + me.slice(0, 200));
    });
    await check('the coach: an offline plan, then Claude (test answer) only after agreeing', async () => {
        await click('#co-make'); await sleep(0.5);
        if (!(await ev("document.querySelectorAll('#me-coach .co-s').length >= 3"))) throw new Error('no sessions');
        if (!(await ev("!!document.querySelector('#me-coach [data-me-go=checkup], #me-coach [data-me-go=valley], #me-coach [data-me-go=note]')"))) throw new Error('no start buttons');
        await click('#co-claude'); await sleep(0.4);
        if (!(await ev("/skill|level/.test(document.querySelector('#me-coach .co-pre')?.textContent || '')"))) throw new Error('no "what is sent" digest');
        await click('#co-yes');
        await until("/AI coach · Claude/.test(document.getElementById('me-coach').innerText)", 10, 'the Claude plan');
        if (!(await ev("/Stop sending/.test(document.getElementById('me-coach').textContent)"))) throw new Error('no way to stop sending');
    });
    await home();
    await check('bird valley: level 1 flies to the nest, level 2 opens', async () => {
        await click('[data-go=valley]'); await sleep(1);
        // Every level is on the map (30, by solfège stage).
        if (!(await ev("document.querySelectorAll('#opt-valley .vm-n').length >= 30 && document.querySelectorAll('#opt-valley .vm-stage').length >= 8"))) throw new Error('no level map with every level');
        await ev('window.__vlHeard = null; 1');
        await click('#btn-record');
        await until("!document.getElementById('game').hidden", 15, 'the valley canvas');
        await sleep(1);
        if (await ev('window.__vlHeard') !== 'phrase') throw new Error('the valley preview did not play the phrase');
        await until("(window.__vlDebug.data.valley?.best?.[1] || 0) >= 1", 60, 'level 1 landed');
        await until("window.__vlDebug.modeInfo?.v?.lv?.id === 2", 10, 'the run goes on to level 2 by itself');
        await click('#btn-record'); // Stop ends the run
        await until("document.body.dataset.step === 'result'", 10, 'the valley result');
        const r = await text('#result');
        if (!/nest/.test(r)) throw new Error('result: ' + r.slice(0, 160));
        if (!(await ev("!document.querySelector('#opt-valley [data-lv=\"2\"]').disabled"))) throw new Error('level 2 still locked');
    });
    await home();
    for (const [kind, word] of [['dandelion', /blow out/], ['sail', /hiss/], ['slide', /On the hills/]]) {
        await check(`breath island: ${kind} plays to a result with stars`, async () => {
            await ev('window.__vlGameScale = 0.4; 1');
            await click(`[data-go=${kind}]`); await sleep(1);
            await click('#btn-record');
            await until("!document.getElementById('game').hidden", 15, 'the game canvas');
            await until("document.body.dataset.step === 'result'", 120, `the ${kind} result`);
            const r = await text('#result');
            if (!word.test(r)) throw new Error('result: ' + r.slice(0, 120));
            if (!(await ev("document.querySelectorAll('#result .r-stars .st.on').length >= 1"))) throw new Error('no stars');
        });
        await home();
    }
    await check('belly or chest: live bars, small corner ring', async () => {
        await click('[data-go=belly]'); await sleep(1);
        await click('#btn-record');
        await until("!document.getElementById('scales').hidden", 40, 'the bars');
        await until("document.getElementById('ring').classList.contains('corner')", 5, 'the corner ring');
    });
    await home();
    await check('camera check: guide circle', async () => {
        await click('[data-go=check]'); await sleep(1);
        await click('#btn-record');
        await until("!document.getElementById('pacer').hidden", 20, 'the circle');
    });
    await home();
    await check('experiment, eyes closed: block label, blank screen in that block', async () => {
        await click('[data-go=exp]'); await sleep(0.5);
        await click('input[value=noscreen]');
        await click('#btn-record'); await sleep(2);
        if (!/Block 1 of 4/.test(await text('#ex-block'))) throw new Error('no block label');
        const blind = await ev("document.getElementById('live').classList.contains('blind')");
        const label = await text('#ex-block');
        if (/eyes closed/.test(label) !== blind) throw new Error(`label "${label}" but blank screen ${blind}`);
    });
    await home();
    await check('progress: records, garden, chart', async () => {
        await click('#tab-progress'); await sleep(1.5);
        if ((await ev("document.querySelectorAll('#records .rec').length")) !== 3) throw new Error('records');
        if (!(await ev("!!document.querySelector('.garden')"))) throw new Error('no garden');
    });
    await check('settings and dark theme', async () => {
        await click('#btn-settings'); await sleep(0.5);
        await esc(); await click('#btn-theme'); await sleep(0.5);
        await click('#btn-theme');
    });
    await check('camera comes back after a network error', async () => {
        await click('#tab-home');
        await ev("window.__vlDebug.sdkError(5, 'A network error occurred during SmartSpectra processing.'); 1");
        await sleep(0.5);
        if (!/Turning the camera back on/.test(await text('#error-banner'))) throw new Error('no retry message');
        await until("/measuring/.test(document.getElementById('sdk-status').textContent) && document.getElementById('error-banner').hidden", 10, 'the camera to come back');
    });
    await check('a cheer can be shown and dismissed', async () => {
        await ev("window.__vlDebug.celebrate('New best!', 'test'); 1"); await sleep(0.5);
        if (!(await ev("!!document.getElementById('cheer') && !document.getElementById('cheer').hidden"))) throw new Error('no cheer');
        await click('#cheer');
    });
    // Data is saved and smaller: no copied flags left in stored records.
    await check('saved data has no copied "singing now" flags', async () => {
        await sleep(1);
        const s = await ev("localStorage.getItem('vocal-lab.v1')");
        if (!s || !s.includes('"attempts"')) throw new Error('nothing saved');
        if (s.includes('"talking"')) throw new Error('talking still stored');
    });
    await check('get ready shows the camera and microphone choice; it changes the camera and matches Settings', async () => {
        await home();
        await click('[data-go=check]'); await sleep(1); // the singing and breathing games show no camera box now (owner: the camera only on a problem); the camera check does
        if (!(await ev("document.body.dataset.step === 'prepare' && document.getElementById('devices').offsetHeight > 0"))) throw new Error('no device card on Get ready');
        await until("document.querySelector('#camera-quick').options.length === 3 && document.querySelector('#mic-quick').options.length >= 2", 3, 'choices in the card');
        await ev("document.querySelector('#camera-quick').value='internal'; document.querySelector('#camera-quick').onchange(); 1");
        await until("localStorage.getItem('vocal-lab.camera')==='internal' && document.querySelector('#camera').value==='internal'", 5, 'the choice to be saved and shown in Settings');
        await until("/measuring/.test(document.getElementById('sdk-status').textContent) && !document.querySelector('#camera-quick').disabled", 15, 'the camera to restart');
        await home();
        if (await ev("document.getElementById('devices').offsetHeight > 0")) throw new Error('device card still shown outside Get ready');
    });
    // Last: quit (SIGTERM, as Cmd+Q) with the camera on. The page must stop the camera and say
    // so; the window then closes after main.js's 0.5 s grace, well before its 10 s fallback.
    await check('quitting with the camera on stops it first, then the app exits', async () => {
        if (!(await ev("/measuring/.test(document.getElementById('sdk-status').textContent)"))) throw new Error('camera is not on');
        const exited = new Promise((r) => app.once('exit', (code, signal) => r({ code, signal })));
        const t = Date.now();
        app.kill('SIGTERM');
        const r = await Promise.race([exited, sleep(15).then(() => null)]);
        if (!r) throw new Error('the app did not exit');
        const s = (Date.now() - t) / 1000;
        if (r.code !== 0) throw new Error(`exit code ${r.code} ${r.signal || ''}`);
        if (s < 0.45) throw new Error(`exited after ${s.toFixed(2)} s: the window closed without stopping the camera`);
        if (s > 8) throw new Error(`exited after ${s.toFixed(1)} s: the page never said it was ready`);
    });
} catch (e) {
    results.push(`FAIL setup: ${e.message}`); console.log(results.at(-1));
} finally {
    try { ws?.close(); } catch { /* ignore */ }
    app.kill('SIGKILL');
    await sleep(1);
    fs.rmSync(dir, { recursive: true, force: true });
}
const errs = pageErrors.filter((e) => !/sdk error 5|network error/i.test(e)); // the simulated one
if (errs.length) { console.log(`FAIL page errors (${errs.length}):`); for (const e of errs.slice(0, 10)) console.log('   ', String(e).split('\n')[0]); }
failed = results.some((r) => r.startsWith('FAIL')) || errs.length > 0;
console.log(failed ? '\nE2E FAILED' : `\nE2E passed: ${results.length} checks, no page errors`);
process.exit(failed ? 1 : 0);
