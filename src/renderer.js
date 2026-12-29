// Jazzper renderer: camera vitals (SmartSpectra), microphone pitch, one clock.
'use strict';

const {
    SmartSpectraSDK, ProcessingStatus, ValidationCode, MetricType, breathingMetrics,
} = require('@smartspectra/node-sdk/renderer');
const { decodeMetrics } = require('@smartspectra/node-sdk/messages');
const { detectPitch, midiName, hzToMidi, midiToHz, foldOctaves } = require('./pitch');
const { parseMidi, monophonic, pickMelodyTrack, noteName } = require('./melody');
const { airSigns, airRisk, typicalNoteS, notOneNote, analyseAttempt, calibrate, breathCheck, bellyChest, chestOnlyBelly, pearson, calmSummary, inhaleZone, zoneVerdict, analyseSong, compareConditions, blockPlan, measuredInhale } = require('./analysis');
const { streakScale, streakColors } = require('./streak');
const { drawTimeline, drawProgress, drawLivePitch, drawRunPitch, PALETTE, colors } = require('./timeline');
// Button text lives in a .lbl span next to the icon, so changing the text keeps the icon.
const setLabel = (id, html) => { const b = $(id), l = b && b.querySelector('.lbl'); if (l) l.innerHTML = html; else if (b) b.innerHTML = html; };
const store = require('./store');
const { FakeSDK } = require('./fake-sdk');
const { beep, chime, tone, mascot, celebrate, phrase } = require('./cheer');
const { SONGS, asMelody } = require('./songbook');
const { songGrid, takeaway: songTakeaway, trend: songTrend } = require('./breathmap');
const { breathLift, paceSchedule, paceState, paceHeight, quietBreathing, paceLift, onPacePath, paceCounts, PACE, drawBalloonGame, pathStars } = require('./games');
const { makeGame, drawGame, GAME_INFO, ISLAND_S, BUOY_S, DANDELION_LEVELS, dandelionFull, roundStars, gameStars } = require('./breathgames');
const { makeCheckup, drawCheckup } = require('./checkup');
const { LEVELS: VALLEY, STAGES: VALLEY_STAGES, levelById, makeValley, drawValley } = require('./birdvalley');
const { fitKey, drawClef, drawSignature, drawNote } = require('./staff');
const { setup: setupCanvas } = require('./games');
const { passport, bodyMap, LEVELS } = require('./profile');
const { digest, offlineCoach, review, reviewText, firstSentence, keyNumber, shortModel, trail, METRICS, EX_NAME } = require('./coach');
const { extractNumbers } = require('./agent/tools');
const { noteStars, noteChecks, GOAL_S, SWELL_S, ringsFor, starsText, drawSky, drawRing, ringPop, sparkTo, airCurls, berryPicked, berryMissed, drawSling, drawBerry, makeFollower, voiceCentre, startShift, writtenKey, keyName, FOLLOW_TOL, HOLD_MS } = require('./flight');
const { mountFeather } = require('./feather');
const { setupInputs, preference, devicesFor, automaticMic, micConstraints, cameraConstraints } = require('./inputs');
const { fmt, sgn, ICON, icon, ND, stat, tuneWord, spreadWord, steadyWord, breathSize, camWord, moveWord } = require('./words');
const { setKeep, keepStart, keepStop, stopKeepCamera, recStart, recStop, listenBtn, wireListen, stopListening, takeBlob } = require('./listen');
const { modelScore, goodModel, noteClip, ownRate } = require('./ownvoice');
const { drawBird, drawFlag, drawNotes, feetBelow, makeBurst, drawBurst } = require('./bird');

const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------- state
const BUFFER_MS = 300000; // the belly/chest test alone is ~125 s, plus a pause if the camera drops
const validLog = []; // {t, name}: every change of the SDK's framing verdict
let validSince = null; // when the verdict last turned Ok (null while not Ok)
let stableSince = null;  // since when the SDK marks the chest trace as stable (confidence >= 45)
// Standing session: big cues for sung attempts too (readable from 1.5-2 m). On after a
// belly/chest test in this session, or with VOCAL_LAB_STANDING=1.
let standing = false, standingNotes = 0;
// Hands-free series (standing): one press starts SERIES_NOTES notes; the app waits for a
// still, good position before each note and rests between notes, so nobody walks to the
// laptop right before an inhale. Planned breaths alternate belly / chest.
const SERIES_NOTES = 6, SERIES_REST_MS = 8000, STILL_MS = 5000;
// Paced breath before each series note: breathe OUT for 2 s, then IN (belly or chest) for 3 s,
// then sing. The known inhale window is saved with the attempt.
const PACE_OUT_MS = 2000, PACE_IN_MS = 3000;
let series = null; // {i, restUntil}
const plannedBreath = (i) => (i % 2 ? 'belly' : 'chest');
const HOW = { belly: 'belly out, chest still', chest: 'chest up, belly still' };
function armedCue() {
    if (series) {
        const b = plannedBreath(series.i);
        bigCue('SING NOW', 'One long “ah” on a comfortable note', b);
    } else bigCue(`NOTE ${standingNotes} · BREATHE IN`, 'Get in place, breathe in, then sing one long “ah”', '');
}
function startSeries() {
    series = { i: 1, restUntil: null };
    stickyCoach = null; lastActivity = Date.now();
    mode = 'settling';
    refreshButtons();
}
function endSeries(text) {
    series = null; mode = 'idle';
    if (text) bigCue(text, 'Press space for another series, Esc to close', ''); else bigCue(null);
    refreshButtons();
}
const live = { audio: [], chest: [], abdomen: [], talking: [], pulse: [], br: [], hrv: [], eda: [] };
// The microphone curve only grows, in time order, so the frames from t0 on are found by bisection:
// drawing looks at the last seconds without walking a whole session of frames (15 000+ in a long one).
// (Not for the camera traces: their updates may overlap in time.)
function firstAt(a, t0) { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m].t < t0) lo = m + 1; else hi = m; } return lo; }
const since = (a, t0) => a.slice(firstAt(a, t0));
let sdk = null, cameraStarting = false; // cameraStarting: from the press until the SDK is created and started
let inputs, selectedStream = null, frameLog = null, cameraStopping = false;
let sdkRunning = false;
let withCardio = true;
let withEda = true;
let audioCtx = null, analyser = null, micTimer = null, fakeAudio = null;
let data = store.load();               // {consent, calib, attempts[]}
// Attempts saved before per-attempt calibration existed: pin them to the current one.
for (const a of data.attempts || []) if (!a.calib && data.calib) a.calib = { tidalAmp: data.calib.tidalAmp, sign: data.calib.sign, at: data.calib.at };
let selectedId = null;
let lastValid = null;
let startAttempts = 0;
let config = { debug: false, testVideo: null };
// Diagnostic lines, only with VOCAL_LAB_DEBUG=1 (they include measured values).
const dlog = (...a) => { if (config.debug) console.log(...a); };
const WARMUP_MS = 10000;          // breathing trace settles ~10 s after the camera starts
const CAMERA_READY_HOLD_MS = 3000, CAMERA_WAIT_MAX_MS = 60000; // a test starts after 3 s of good framing (or after 60 s anyway)
const IDLE_STOP_MS = 120000;      // stop the camera after 2 idle minutes (saves credits)
// Getting ready, one estimate everywhere: the camera starts in a few seconds, the SDK marks the
// breathing stable after about 40 s of sitting still (its confidence is averaged over 30 s), and
// learning the quiet breath takes 22 s (14 s quiet, then one big breath).
const CAMERA_ON_S = 3, FIND_BREATH_S = 40, CALIB_S = 22, CALIB_QUIET_S = 14;
const findLeftS = (now) => Math.ceil(FIND_BREATH_S - (firstChestAt == null ? 0 : Math.max(0, now - firstChestAt)) / 1000); // 0 or less: overdue
// "then 22 s to learn your quiet breath", when this exercise still needs it.
const thenCalib = () => (needCalib() ? `, then ${CALIB_S} s to learn your quiet breath` : '');
// The web demo (src/web-shim.js) may relabel the main button and the guide; the desktop app has no such hook.
const demo = () => window.__vlDemo || null;
let firstChestAt = null;
let lastActivity = Date.now();
let stickyCoach = null;           // a message that survives refreshButtons() until the next action
let mode = 'idle';                     // idle, or what runs now (see RUNNING)
// Long note without a button: once started, Jazzper keeps listening and takes each note by itself.
let noteTask = 'free', sessionFlights = []; // Long Flight: the task (free, one, swell), this run's take ids
// The sound to sing on (owner, lessons): in lessons a gentle start is often “oo”, “ee” or a lip trill.
const VOWELS = { oo: '“oo”', ee: '“ee”', ah: '“ah”', brr: 'a lip trill “brr”' };
const vowel = () => VOWELS[data.vowel] || VOWELS.ah;
const HEAR_MS = 3000; // Hear: the note sounds long enough to listen and settle on it
// sessionNotes: this run's notes, kept on the live graph
// flash: a short "not counted" message {title, sub, until}
let listening = false, flash = null, sessionNotes = [];
const LISTEN_PAUSE_MS = 3 * 60000;     // no note for 3 min: pause (the camera then stops after 2 idle min)
let modeInfo = {};

const STATUS_NAMES = Object.fromEntries(Object.entries(ProcessingStatus).map(([k, v]) => [v, k.slice(1)]));
const VALID_NAMES = Object.fromEntries(Object.entries(ValidationCode).map(([k, v]) => [v, k.slice(1)]));
const VALID_TEXT = {
    Ok: 'Good signal', NoFaceFound: 'No face found', MultipleFacesFound: 'One person only, please',
    FaceTooClose: 'Move back a little', FaceTooFar: 'Move closer', TooDark: 'Too dark, add light',
    TooBright: 'Too bright', ExcessiveMotion: 'Hold still', ChestNotVisible: 'Upper chest not visible: sit back',
    CameraTuning: 'Camera adjusting…', FaceNotCentered: 'Move to the centre of the frame',
    FaceSizeOutOfRange: 'Adjust your distance', FrameRateTooLow: 'More light, please',
    FaceTooHigh: 'Head too high in the frame', FaceTooLow: 'Head too low in the frame', FaceNotForward: 'Face the camera',
};
// What to do about it when standing ~1.5 m from the laptop (big cue, belly/chest test).
const FIX_STANDING = {
    NoFaceFound: 'Face the camera, step into the frame',
    MultipleFacesFound: 'Only one person in the frame',
    FaceNotCentered: 'Step sideways to the centre',
    FaceTooClose: 'Step back',
    FaceTooFar: 'Step a little closer',
    FaceSizeOutOfRange: 'Step closer or further',
    FaceTooHigh: 'Tilt the screen back, or put the laptop higher',
    FaceTooLow: 'Tilt the screen forward, or put the laptop lower',
    FaceNotForward: 'Turn your face to the camera',
    ChestNotVisible: 'Chest not seen: step a little closer, arms down, nothing in front of you',
    ExcessiveMotion: 'Stand still',
    TooDark: 'More light on you, please',
    TooBright: 'Less light behind you',
    FrameRateTooLow: 'More light, please',
    CameraTuning: 'Camera adjusting…',
};

// What to tell the user when the breathing could not be measured (seated or standing).
const ADVICE_EXTRA = {
    Warming: 'The camera needs about 30 s after it starts before it can follow your breathing. Wait a little before the next note.',
    LowConfidence: 'The camera could not follow your breathing. Keep still, keep your upper chest in view, and avoid very loose or dark clothes.',
    TraceJump: 'A sudden large movement just before the note (not a breath). Keep still for a few seconds before you breathe in.',
    Framing: 'The camera lost a good view of you around this note.',
};
function advice(reason) {
    if (!reason) return '';
    if (ADVICE_EXTRA[reason]) return ADVICE_EXTRA[reason];
    if (reason === 'ExcessiveMotion') return standing ? 'You were moving. Stand still for 3 s before you breathe in.' : 'You were moving. Sit still for 3 s before you breathe in.';
    return (standing ? FIX_STANDING[reason] : null) || VALID_TEXT[reason] || reason;
}

function trim(arr, now) { while (arr.length && arr[0].t < now - BUFFER_MS) arr.shift(); }
const tsMs = (ts) => (typeof ts === 'object' && ts && ts.toNumber ? ts.toNumber() : Number(ts)) / 1000;

function showError(msg) { const b = $('error-banner'); b.textContent = msg; b.hidden = !msg; }

// ---------------------------------------------------------------- SDK
async function getKey() {
    const k = await window.vocalLab.getApiKey();
    if (k) return k;
    $('keybox').hidden = false;
    return new Promise((res) => {
        $('key-ok').onclick = () => { const v = $('key-input').value.trim(); if (!v) return; $('keybox').hidden = true; if ($('key-remember')?.checked) window.vocalLab.saveApiKey?.(v); res(v); };
    });
}

function requested() {
    // "Am I singing right now?" comes from our own microphone, so the face
    // TALKING model is not needed (it adds a model download at start-up).
    const m = [...breathingMetrics];
    if (withCardio) m.push(MetricType.PULSE_RATE, MetricType.HRV);
    if (withEda) m.push(MetricType.EDA_TRACE);
    return m;
}

function onMetrics(buf) {
    let m;
    if (buf && buf.__decoded) m = buf; // developer fake SDK
    else try { m = decodeMetrics(buf); } catch (e) { console.error('decode', e); return; }
    const now = Date.now();
    for (const p of m.breathing?.upperTrace || []) live.chest.push({ t: tsMs(p.timestamp), v: p.value, s: !!p.stable });
    const lastChest = live.chest.at(-1);
    if (lastChest) stableSince = lastChest.s ? (stableSince ?? now) : null;
    if (firstChestAt == null && live.chest.length) firstChestAt = now;
    for (const p of m.breathing?.lowerTrace || []) live.abdomen.push({ t: tsMs(p.timestamp), v: p.value, s: !!p.stable });
    for (const p of m.breathing?.rate || []) live.br.push({ t: tsMs(p.timestamp), v: p.value, c: p.confidence });
    for (const p of m.cardio?.pulseRate || []) live.pulse.push({ t: tsMs(p.timestamp), v: p.value, c: p.confidence });
    for (const h of m.cardio?.hrv || []) live.hrv.push({ t: tsMs(h.timestamp), rmssd: h.rmssd, sdnn: h.sdnn, baevsky: h.baevsky, c: h.confidence, s: !!h.stable });
    for (const p of m.eda?.trace || []) live.eda.push({ t: tsMs(p.timestamp), v: p.value, s: !!p.stable });
    for (const p of m.face?.talking || []) live.talking.push({ t: tsMs(p.timestamp), detected: !!p.detected });
    for (const k of Object.keys(live)) trim(live[k], now);
    const br = live.br.at(-1), pr = live.pulse.at(-1);
    if (br) $('ro-br').textContent = br.c > 0 ? br.v.toFixed(0) : '…';
    if (pr) $('ro-pulse').textContent = pr.v.toFixed(0);
    updateCameraLine();
    if (window.__vlDebug) window.__vlDebug.lastMetricsLagMs = now - (live.chest.at(-1)?.t ?? now);
}


async function onSdkError(code, message) {
    console.error('[vocal-lab] sdk error', code, message);
    if (code === 8 && /stalled at Starting/i.test(message) && startAttempts < 2) {
        // First run downloads the models; give it another go before giving up.
        startAttempts++;
        showError('Still loading the measurement models (first start can take a minute)… retrying.');
        await stopCamera(true);
        return startCamera();
    }
    if (withEda && /\bEDA\b/i.test(message)) {
        withEda = false;
        console.warn('[vocal-lab] EDA not available, retrying without it');
        await stopCamera(true); startCamera(); return;
    }
    if (withCardio && /device keys|configuration|cardio/i.test(message)) {
        // Some keys are not provisioned for cardio metrics: retry without pulse.
        withCardio = false;
        showError('Pulse is not available for this API key; continuing with breathing only.');
        await stopCamera(true);
        return startCamera();
    }
    if (code === 5 || /network|usage verification|connect|timed? ?out/i.test(message)) {
        // A network hiccup (the key check with Presage did not get an answer) stops the camera.
        // Try again by itself a few times, waiting longer each time, before asking the person.
        if (netTimer) return; // already waiting to turn the camera back on
        if (netRetries < NET_RETRY_S.length) {
            const wait = NET_RETRY_S[netRetries++];
            // Set before stopping, so a second error event during the stop does not start a second wait.
            netTimer = setTimeout(() => { netTimer = null; if (!sdk) startCamera(); }, wait * 1000);
            await stopCamera(true);
            showError(`The connection to Presage dropped for a moment. Turning the camera back on in ${wait} s…`);
            return;
        }
        showError('Jazzper can’t reach Presage to check the key. Check the internet, then press Start camera.');
        await stopCamera(true);
        return;
    }
    showError(`SmartSpectra: ${message} (${code})`);
}

// Waits before turning the camera back on after a network error (seconds), then it asks the person.
const NET_RETRY_S = [3, 8, 20];
let netRetries = 0, netTimer = null, pauseTimer = null;
// One start at a time: a second press while it starts (it starts by itself when a task opens)
// would create a second SDK, or stop the one that is starting.
async function startCamera() {
    if (cameraStarting || cameraStopping || sdk || (!config.testVideo && data.consent !== CONSENT_V)) return;
    cameraStarting = true; updateCameraLine();
    refreshButtons();
    try { await startCameraNow(); } finally {
        cameraStarting = false;
        refreshButtons();
        inputs.refresh();
    }
    // The camera was stopped while it was starting: the microphone it started goes too.
    if (!sdk) stopMic();
    else if (listening && mode === 'armed') { recStop(null); recStart(micStream); } // back after a network retry: record from the new microphone
}
function previewCamera(stream) {
    const tr = stream.getVideoTracks()[0];
    if (tr) {
        tr.onmute = () => dlog('[vocal-lab] camera track muted');
        tr.onunmute = () => dlog('[vocal-lab] camera track unmuted');
        tr.onended = () => {
            if ($('preview').srcObject === stream) inputLost('Camera');
        };
    }
    $('preview').srcObject = stream;
    $('preview').play().catch(() => {});
}

function releaseCamera() {
    clearInterval(frameLog);
    frameLog = null;
    $('preview').srcObject = null;
    // The SDK owns the default camera. With useMediaStream it stops only
    // its internal clone, so Jazzper must release the original as well.
    selectedStream?.getTracks().forEach(t => t.stop());
    selectedStream = null;
}

async function inputLost(name) {
    if (cameraStopping || !sdk) return;
    if (mode !== 'idle' || listening || exp) cancelRun();
    await stopCamera();
    showError(`${name} disconnected. Choose an input in Settings, then start the camera again.`);
    inputs.refresh();
}

async function startCameraNow() {
    if (netTimer) { clearTimeout(netTimer); netTimer = null; }
    showError('');
    stickyCoach = null;
    if (mode === 'idle' && !exp) {
        // A new camera or viewing angle needs a fresh trace. Keep the buffers
        // intact when the SDK retries in the middle of an exercise.
        for (const samples of Object.values(live)) samples.length = 0;
        validLog.length = 0;
    }
    if (config.fake) {
        sdk = new FakeSDK();
        sdk.on('processingStatus', (st) => { sdkRunning = st === ProcessingStatus.kRunning; if (sdkRunning && netRetries) { netRetries = 0; showError(''); } $('sdk-status').textContent = sdkRunning ? 'FAKE SDK · measuring' : 'fake'; $('sdk-status').className = 'badge warn'; setLabel('btn-camera', 'Stop camera'); refreshButtons(); });
        sdk.on('validationStatus', () => { const t = Date.now() - (window.__vlFakeFast ? 60000 : 0); lastValid = 'Ok'; validLog.push({ t, name: 'Ok' }); validSince = validSince ?? t; updateCameraLine(); }); // __vlFakeFast: framed all along, as after a warm-up
        sdk.on('metrics', onMetrics);
        sdk.on('error', onSdkError);
        firstChestAt = null; lastActivity = Date.now();
        await sdk.start();
        if (!sdk) return; // stopped while it started
        await startMic();
        return;
    }
    firstChestAt = null;
    lastActivity = Date.now();
    $('btn-camera').disabled = true;
    try {
        const apiKey = await getKey();
        const cameraId = preference('camera');
        if (cameraId && !config.testVideo) {
            selectedStream = await navigator.mediaDevices.getUserMedia(cameraConstraints(cameraId));
        }
        sdk = new SmartSpectraSDK({
            apiKey, requestedMetrics: requested(), enableTelemetry: false,
            ...(config.debug ? { logLevel: 1 /* kInfo */ } : {}),
        });
        if (config.testVideo) {
            const v = document.createElement('video');
            v.src = 'file://' + config.testVideo; v.muted = true; v.loop = true;
            await v.play();
            sdk.useMediaStream(v.captureStream());
            dlog('[vocal-lab] self-test video', config.testVideo);
        } else if (selectedStream) {
            sdk.useMediaStream(selectedStream);
            previewCamera(selectedStream);
        }
        sdk.on('processingStatus', (s) => {
            dlog('[vocal-lab] status', STATUS_NAMES[s] || s);
            const name = STATUS_NAMES[s] || s;
            sdkRunning = s === ProcessingStatus.kRunning;
            if (sdkRunning && netRetries) { netRetries = 0; showError(''); } // back on after a network retry
            const b = $('sdk-status');
            b.textContent = sdkRunning ? 'camera on · measuring' : `camera: ${name}`;
            b.className = 'badge ' + (sdkRunning ? 'live' : s === ProcessingStatus.kError ? 'warn' : '');
            setLabel('btn-camera', sdkRunning ? 'Stop camera' : s === ProcessingStatus.kStarting ? 'Camera starting…' : 'Start camera');
            refreshButtons();
            if (s === ProcessingStatus.kStarting || s === ProcessingStatus.kStopping) $('btn-camera').disabled = true;
        });
        sdk.on('validationStatus', (code) => {
            const name = VALID_NAMES[code] || String(code);
            if (name !== lastValid) { dlog('[vocal-lab] validation', name); lastValid = name; validLog.push({ t: Date.now(), name }); }
            validSince = name === 'Ok' ? (validSince ?? Date.now()) : null;
            updateCameraLine();
        });
        sdk.on('metrics', onMetrics);
        if (config.debug) {
            let sent = 0, notSent = 0;
            sdk.on('frameSentThrough', (ok) => { if (ok) sent++; else notSent++; });
            frameLog = setInterval(() => {
                dlog('[vocal-lab] frames sent', sent, 'not sent', notSent);
                // Debug: dump the last 5 s of both breathing traces (for offline checks).
                const since = Date.now() - 5000, pick = (arr) => arr.filter((p) => p.t >= since).map((p) => [p.t, +p.v.toFixed(4)]);
                dlog('[vocal-lab] traces', JSON.stringify({ chest: pick(live.chest), abdomen: pick(live.abdomen) }));
            }, 5000);
        }
        sdk.on('error', onSdkError);
        sdk.on('streamAvailable', previewCamera);
        dlog('[vocal-lab] calling start()');
        await sdk.start();
        dlog('[vocal-lab] start() resolved');
        if (!sdk) return; // stopped while it started
        if (!config.testVideo) await startMic();
    } catch (e) {
        if (cameraStopping || netTimer) return;
        const deviceError = ['OverconstrainedError', 'NotFoundError', 'NotAllowedError', 'NotReadableError'].includes(e.name);
        await stopCamera();
        showError(deviceError ? 'Cannot open that camera or microphone. Check permissions or choose another input in Settings.' : `Could not start: ${e.message}`);
    }
}

async function stopCamera(keepTest = false) {
    // keepTest: an automatic restart (network drop, model download) must not throw away a running belly/chest test:
    // the test pauses (see tick) and goes on when the camera is back.
    if (cameraStopping) return;
    cameraStopping = true;
    bigCue(null); series = null;
    if (mode === 'settling' || mode === 'resting' || mode === 'pacing') mode = 'idle';
    if (mode === 'song') finishSong();
    if (exp) finishExperiment(true);
    if (keepTest && mode === 'checking') { /* paused, not lost */ }
    else if (mode === 'checking' || mode === 'calibrating' || mode === 'calming' || mode === 'game' || mode === 'checkup' || mode === 'valley') { if (mode === 'calming' || mode === 'game') keepStop(null); mode = 'idle'; }
    if (sdk) {
        try { await sdk.stop(); } catch { /* ignore */ }
        // destroy() finishes off the JS thread (worker joins, the usage drain). Wait for it, at most 8 s: closing
        // the window first lets its late callback land in a dead page, which aborts the whole app.
        try { await Promise.race([Promise.resolve(sdk.destroy()).catch(() => {}), new Promise((r) => setTimeout(r, 8000))]); } catch { /* ignore */ }
        sdk = null;
    }
    sdkRunning = false;
    firstChestAt = null; stableSince = null; lastValid = null; validSince = null;
    stopMic();
    // The microphone loop drives tick(); without it a paused test would freeze on its old screen, so a timer keeps it going.
    if (keepTest && mode === 'checking' && !pauseTimer) pauseTimer = setInterval(() => {
        if (mode !== 'checking') { clearInterval(pauseTimer); pauseTimer = null; return; }
        if (!micTimer) tick(Date.now(), false, null);
    }, 250);
    releaseCamera();
    cameraStopping = false;
    $('sdk-status').textContent = 'camera off';
    $('sdk-status').className = 'badge';
    setLabel('btn-camera', 'Start camera');
    $('btn-camera').disabled = false;
    $('validation').textContent = 'Camera is off.';
    $('validation').className = 'hint';
    refreshButtons();
    inputs.refresh();
}

// ---------------------------------------------------------------- microphone
async function changeInput(id) {
    if (!sdk) return;
    lastActivity = Date.now();
    if (id === 'camera') {
        await stopCamera();
        await startCamera();
        if (!sdk) return 'Camera could not start. Check the connection and choose an available input.';
    } else if (audioCtx) {
        try {
            await startMic(true);
            showError('');
        } catch {
            return 'Could not switch microphones. Check the connection or choose another microphone.';
        }
    }
}

function stopMic() {
    if (micTimer) clearInterval(micTimer);
    micTimer = null;
    if (audioCtx) { audioCtx.close().catch(() => {}); audioCtx = null; }
    if (fakeAudio) { fakeAudio.close().catch(() => {}); fakeAudio = null; }
    if (micStream) { micStream.getTracks().forEach((t) => t.stop()); micStream = null; }
}

let micStream = null;
// Developer fake microphone: silence, plus an 8 s synthetic A3 two seconds after Record.
function startFakeMic() {
    if (micTimer) return;
    // A quiet tone as the "microphone" sound, so listening back can be tested without a microphone.
    try {
        fakeAudio = new AudioContext();
        const o = fakeAudio.createOscillator(), g = fakeAudio.createGain(), dest = fakeAudio.createMediaStreamDestination();
        o.frequency.value = 220; g.gain.value = 0.05; o.connect(g).connect(dest); o.start();
        micStream = dest.stream;
    } catch { /* no audio */ }
    micTimer = setInterval(() => {
        const t = Date.now();
        let f0 = null, db = -65;
        const FAKE_SONG = [[1500, 5000, 0], [5700, 10500, 1], [11100, 13500, 0], [14300, 19500, 1]];
        const fp = mode === 'song' && FAKE_SONG.find(([a, b]) => t - modeInfo.start >= a && t - modeInfo.start <= b);
        if (fp && (t - modeInfo.start - fp[0]) % 1400 < 1250) {
            const k = t - modeInfo.start, note = 57 + [0, 2, 4, 2][Math.floor((k - fp[0]) / 900) % 4];
            const sag = fp[2] && k > fp[1] - 1200 ? -35 * (k - (fp[1] - 1200)) / 1200 : 0;
            f0 = 440 * Math.pow(2, (note + (6 + sag) / 100 - 69) / 12); db = fp[2] && k > fp[1] - 500 ? -30 : -20;
        } else if ((mode === 'armed' || mode === 'singing') && t - modeInfo.start > (window.__vlFakeDelay || 2000) && t - modeInfo.start < 8000 + (window.__vlFakeDelay || 2000) + (typeof window.__vlFakeExtra === 'function' ? window.__vlFakeExtra(modeInfo) : 0)) {
            f0 = (window.__vlFakeHz || 220) * Math.pow(2, (-30 * Math.max(0, (t - modeInfo.start - 7000) / 3000)) / 1200); db = -20; // __vlFakeHz: another note (tests)
        }
        if (mode === 'game' && modeInfo.g) ({ f0, db } = modeInfo.g.fake(t));
        if (mode === 'checkup' && modeInfo.cu) ({ f0, db } = modeInfo.cu.fake(t));
        if (mode === 'valley' && modeInfo.v) ({ f0, db } = modeInfo.v.fake(t));
        // Tests and demo clips: a scripted voice (return {f0, db}, or nothing for the default).
        const sv = typeof window.__vlFakeVoice === 'function' ? window.__vlFakeVoice(t, mode, modeInfo) : null;
        if (sv) ({ f0, db } = sv);
        live.audio.push({ t, f0, db });
        trim(live.audio, t);
        $('ro-note').textContent = f0 ? midiName(hzToMidi(f0)) : '—';
        tick(t, !!f0, f0 || null);
    }, 20);
}

async function startMic(replace = false) {
    if (config.fake && !config.realMic) return startFakeMic();
    if (audioCtx && !replace) return;
    let deviceId = preference('mic');
    if (!deviceId) {
        const mics = async () => devicesFor(await navigator.mediaDevices.enumerateDevices(), 'mic');
        let devices = await mics();
        if (!devices.some(d => d.label)) {
            const tmp = await navigator.mediaDevices.getUserMedia({ audio: true });
            tmp.getTracks().forEach(t => t.stop());
            devices = await mics();
        }
        deviceId = automaticMic(devices)?.deviceId;
    }
    const stream = await navigator.mediaDevices.getUserMedia(micConstraints(deviceId));
    if (!sdk || cameraStopping) { stream.getTracks().forEach(t => t.stop()); return; }
    if (replace) { stopMic(); live.audio.length = 0; }
    micStream = stream;
    stream.getAudioTracks()[0].onended = () => { if (micStream === stream) inputLost('Microphone'); };
    dlog('[vocal-lab] microphone', stream.getAudioTracks()[0]?.label);
    audioCtx = new AudioContext();
    const src = audioCtx.createMediaStreamSource(stream);
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 2048;
    src.connect(analyser);
    const frame = new Float32Array(analyser.fftSize);
    const halfWindowMs = (analyser.fftSize / audioCtx.sampleRate) * 500;
    micTimer = setInterval(() => {
        analyser.getFloatTimeDomainData(frame);
        const { f0, clarity, rms } = detectPitch(frame, audioCtx.sampleRate);
        const db = 20 * Math.log10(Math.max(rms, 1e-6));
        // voiced: a clear voice (songs, calibration, talking checks). pitched: also quiet singing,
        // kept as fq; the long note goes by a steady pitch instead of loudness (see noteTick).
        const pitched = f0 && clarity > 0.8 && db > QUIET_DB, voiced = pitched && db > -50;
        const t = Date.now() - halfWindowMs;
        live.audio.push(voiced ? { t, f0, db } : pitched ? { t, f0: null, db, fq: f0 } : { t, f0: null, db });
        trim(live.audio, t);
        $('mic-meter').style.width = `${Math.max(0, Math.min(100, (db + 60) * 1.8))}%`;
        $('ro-note').textContent = pitched ? midiName(hzToMidi(f0)) : '—';
        tick(t, voiced, pitched ? f0 : null);
    }, 20);
}

// One line under the camera preview: can the breathing be measured right now?
// The user sees a verdict and what to do, never the SDK's confidence number.
function cameraState(now = Date.now()) {
    if (!sdkRunning) return { ready: false, text: 'Camera is off.', cls: '' };
    if (lastValid && lastValid !== 'Ok') return { ready: false, reason: lastValid, text: (standing ? FIX_STANDING[lastValid] : null) || VALID_TEXT[lastValid] || lastValid, cls: lastValid === 'CameraTuning' ? 'warn' : 'err' };
    if (stableSince == null) {
        const on = firstChestAt == null ? 0 : now - firstChestAt;
        if (on < FIND_BREATH_S * 1000) return { ready: false, reason: 'Warming', text: `Camera is tuning in to your breathing: ${standing ? 'stand' : 'sit'} still and don’t talk · about ${Math.max(1, findLeftS(now))} s`, cls: 'warn' };
        return { ready: false, reason: 'LowConfidence', text: `Still tuning in: keep still and quiet${standing ? '' : ', upper chest in view'}. Moving or talking restarts the wait.`, cls: 'warn' };
    }
    return { ready: true, text: 'Ready to measure your breathing ✓', cls: 'ok' };
}
// The camera line shows three stages (starting · finding your breath · ready) and, once ready, says so
// for a few seconds instead of just disappearing.
let camReadyAt = null;
function updateCameraLine() {
    const st = cameraState(), el = $('validation'), now = Date.now();
    const starting = !sdkRunning && (cameraStarting || !!sdk);
    if (st.ready) camReadyAt ??= now; else camReadyAt = null;
    const stage = st.ready ? 3 : sdkRunning ? 2 : starting ? 1 : 0;
    const text = st.ready ? 'Ready: you can start ✓' : starting ? 'Turning the camera on…' : st.text;
    const steps = ['Camera on', 'Finding your breath', 'Ready'].map((n, i) => `<span class="cam-step${i + 1 < stage ? ' done' : i + 1 === stage ? ' now' : ''}">${n}</span>`).join('<i>›</i>');
    el.innerHTML = (stage ? `<span class="cam-steps">${steps}</span> ` : '') + `<span>${config.fake ? '[fake signal] ' : ''}${esc(text)}</span>`;
    el.className = 'hint ' + (st.ready ? 'ok' : st.cls);
    el.hidden = !!EX[view] || (st.ready && now - camReadyAt > 4000); // the guide above says it, or ready long enough
}
// Ready for a calibration/test: good framing and a stable breathing signal for 3 s.
// After a minute of waiting, go anyway (the result then says the camera was unsure).
function cameraReadyFor(now, waitFrom) {
    const st = cameraState(now);
    const held = st.ready && validSince && now - Math.max(validSince, stableSince) >= CAMERA_READY_HOLD_MS;
    return { go: held || now - waitFrom > CAMERA_WAIT_MAX_MS, st };
}

// ---------------------------------------------------------------- flow
// Thin ring around the guide: how much of the exercise is done (null hides it).
function ring(f) {
    const el = $('ring');
    if (!el) return;
    el.toggleAttribute('hidden', f == null); // an <svg> has no .hidden property
    el.classList.toggle('corner', !$('scales').hidden); // belly test: keep clear of the scales
    if (f != null) el.querySelector('.r-fill').style.strokeDasharray = `${(590.6 * Math.max(0, Math.min(1, f))).toFixed(1)} 600`;
}
function pacer(f) { // 0 = small (breathed out) .. 1 = full (breathed in), eased
    const e = 0.5 - 0.5 * Math.cos(Math.PI * Math.max(0, Math.min(1, f)));
    $('pacer').style.transform = `scale(${(0.4 + 0.6 * e).toFixed(3)})`;
}
function bigCue(main, sub = '', cls = '', withPacer = false) {
    const el = $('bigcue');
    if (main == null) { el.hidden = true; $('pacer').hidden = true; ring(null); $('scales').hidden = true; $('setup-live').hidden = true; refreshButtons(); return; }
    $('pacer').hidden = !withPacer;
    if (el.hidden) { el.hidden = false; refreshButtons(); }
    el.classList.toggle('far', view === 'belly' || standing);
    const fr = document.querySelector('.framing');
    if (fr) { const want = view === 'belly' ? 'Head <b>to waist</b> in view' : 'Face <b>and upper chest</b> in view'; if (fr.innerHTML !== want) fr.innerHTML = want; }
    el.querySelector('.big-main').textContent = main;
    el.querySelector('.big-main').className = 'big-main ' + cls;
    el.querySelector('.big-sub').textContent = sub;
    const fix = el.querySelector('.big-fix');
    const st = cameraState();
    fix.textContent = !sdkRunning || st.ready || mode === 'game' || mode === 'checkup' || mode === 'valley' ? '' : st.text; // the microphone games need no camera
    fix.className = 'big-fix ' + (st.ready ? 'ok' : '');
    if (view === 'belly' && mode === 'checking') { // during the test: the setup check stays on, in words
        if (modeInfo.start == null) fix.textContent = '';
        else if (!st.ready && lastValid && lastValid !== 'Ok') fix.textContent = FIX_STANDING[lastValid] || st.text;
        else if (!(live.abdomen.length && Date.now() - live.abdomen.at(-1).t < 3500)) { fix.textContent = 'Belly not seen: step back a little'; fix.className = 'big-fix'; }
    }
}

// ---------------------------------------------------------------- inhale gauge
// Live size of the current breath in, in "x your quiet breath": chest now minus its lowest point
// in the last 4 s. Frozen at note-on while you sing (the camera trace is unreliable then).
const zoneFor = (calibAt) => inhaleZone(data.attempts, calibAt);
function gaugeValue(now) {
    const c = data.calib;
    if (!c?.tidalAmp) return null;
    if ((mode === 'singing' || mode === 'recovering') && modeInfo.gaugeX != null) return modeInfo.gaugeX;
    const seg = live.chest.filter((p) => p.t >= now - 4000);
    if (seg.length < 5) return null;
    const sg = c.sign || 1, cur = sg * seg.at(-1).v;
    const low = Math.min(...seg.map((p) => sg * p.v));
    const x = Math.max(0, (cur - low) / c.tidalAmp);
    if (mode === 'singing' && modeInfo.gaugeX == null) modeInfo.gaugeX = x;
    return x;
}
function updateGauge(now) {
    const el = $('gauge');
    // Only while it helps: getting ready and singing (not on the result, not in breathing exercises).
    const show = sdkRunning && !!data.calib?.tidalAmp && ['note', 'song', 'exp'].includes(view) && stepNow() !== 'result' && mode !== 'calibrating' && !needCalib();
    el.hidden = !show;
    if (!show) return;
    const z = zoneFor(data.calib.at);
    const x = gaugeValue(now);
    const max = Math.max(4, z.ready ? Math.ceil(z.hi * 1.8) : 0);
    // Ring: 270° of a circle with r = 80 (full circle 503, arc 377).
    const ARC = 377, FULL = 503, frac = (v) => Math.max(0, Math.min(1, v / max));
    const zEl = el.querySelector('.g-zone');
    if (z.ready) {
        zEl.setAttribute('stroke-dasharray', `${(ARC * (frac(z.hi) - frac(z.lo))).toFixed(1)} ${FULL}`);
        zEl.setAttribute('stroke-dashoffset', (-ARC * frac(z.lo)).toFixed(1));
    } else zEl.setAttribute('stroke-dasharray', `0 ${FULL}`);
    const f = el.querySelector('.g-fill');
    f.style.strokeDasharray = `${(ARC * frac(x ?? 0)).toFixed(1)} ${FULL}`;
    const v = zoneVerdict(x, z);
    f.classList.toggle('in', v === 'in');
    const st = cameraState(now);
    $('g-val').textContent = x == null || !st.ready ? '…' : breathSize(x);
    el.classList.toggle('dim', !st.ready);
    $('g-text').textContent = !st.ready ? 'waiting for the camera'
        : !z.ready ? `after ${z.need} more note${z.need === 1 ? '' : 's'}, the band shows the breath before your best ones`
        : v === 'in' ? 'Like before your best notes ✓' : v === 'below' ? 'Smaller than before your best notes' : 'Bigger than before your best notes';
}

// The guide at the top of every task: the bird says, in big letters, what to do right now (title),
// and below it how and for how long (sub). Without a sub, a long text is split at its first " · " or ". ".
let coachKey = '';
let feather = null;
function setCoach(text, cls = '', sub = '') {
    feather = null;
    if (demo()?.coach) [text, sub] = demo().coach(text, sub, view);
    if (!sub) {
        const m = /^(.{6,60}?)(?: · |\. |: )(.+)$/.exec(text);
        if (m) { text = m[1]; sub = m[2]; }
    }
    const c = $('coach'), key = `${text}|${sub}|${cls}`;
    if (key === coachKey) return;
    const changed = c.dataset.t !== text;
    coachKey = key; c.dataset.t = text;
    c.className = 'coach ' + cls;
    c.innerHTML = `<div class="coach-bird">${mascot(cls === 'go' ? 'sing' : '')}</div><div class="coach-txt"><div class="coach-t">${text}</div>${sub ? `<div class="coach-s">${sub}</div>` : ''}</div>`;
    if (changed) { c.classList.remove('pop'); void c.offsetWidth; c.classList.add('pop'); }
}
// While the camera gets ready: three ticks, and what to do about the one that is not there yet.
function cameraGuide(st, now, task = '', listeningNow = false) {
    const framed = !lastValid || lastValid === 'Ok';
    const warming = framed && (listeningNow || !shown) && (st.reason === 'Warming' || st.reason === 'LowConfidence');
    const elapsed = firstChestAt == null ? 0 : Math.max(0, now - firstChestAt);
    if (warming && feather) return feather(elapsed, standing || view === 'belly', EX[view].act === 'Sing', task, findLeftS(now), thenCalib());
    const found = stableSince != null;
    const tick = (ok, now, label) => `<span class="ck ${ok ? 'ok' : now ? 'now' : ''}">${ok ? icon('check') : '<i></i>'}${label}</span>`;
    const checks = `<div class="coach-checks">${tick(true, false, 'Camera on')}${tick(framed, !framed, 'You are in the frame')}${tick(found, framed && !found, found ? 'Breathing found' : 'Breathing')}</div>`;
    if (!framed && view === 'belly') return setCoach(FIX_STANDING[lastValid] || st.text, 'warn', `Stand about 2 m back, head to waist in the picture.${checks}`);
    if (!framed) return setCoach(standing ? 'Step into the frame' : 'Fit your face and upper chest in the frame', 'warn', `${st.text.replace(/[.…\s]+$/, '')}.${checks}`);
    if (warming) {
        coachKey = '';
        feather = mountFeather($('coach'), checks);
        return feather(elapsed, standing || view === 'belly', EX[view].act === 'Sing', task, findLeftS(now), thenCalib());
    }
    const sub = st.reason === 'Warming' ? `The camera is finding your breathing · about ${Math.max(1, findLeftS(now))} s${thenCalib()}. Please don’t talk for now.`
        : 'Still finding your breathing: moving or talking restarts the wait.';
    return setCoach(`${standing ? 'Stand' : 'Sit'} still and quiet for a moment`, 'breathe', `${sub}${checks}`);
}
const READY_GUIDE = {
    note: ['Press “Start singing”, then just sing', 'You press only once: Jazzper hears each note by itself. Breathe in, sing a long “ah”, stop, and sing the next one whenever you like.'],
    song: ['Pick a song', 'Then press Start (space) and sing.'],
    calm: ['Press “Start” when you are ready', 'About 3 minutes, sitting. A soft tone marks each change.'],
    belly: ['Set up the laptop, press “Start”, step back 2 m', 'The test begins by itself when the camera sees your face, chest and belly. Everything you need to do comes up in big letters.'],
    check: ['Press “Start”, then follow the circle', 'About a minute. The steps come up in big letters as you go.'],
    exp: ['Pick a question below, then press “Start the experiment”', 'Jazzper guides you through every block.'],
};
// Called every frame: the guide for the waiting moments and for the long note while listening.
// Guided exercises (calibration, calm-down, tests, experiments) set it themselves as they go.
function updateGuide(now) {
    if (!EX[view] || !$('bigcue').hidden) return;
    if (flash && now > flash.until) flash = null;
    if (view === 'note' && listening && ['armed', 'singing', 'recovering'].includes(mode)) return noteGuide(now);
    if (mode !== 'idle' || exp) return;
    if (stickyCoach) return setCoach(stickyCoach.text, stickyCoach.cls, stickyCoach.sub || '');
    if (!sdkRunning) return setCoach(sdk ? 'Turning the camera on…' : 'Turn on the camera to begin', '',
        sdk ? `You can start in about ${CAMERA_ON_S + FIND_BREATH_S + (needCalib() ? CALIB_S : 0)} s: about ${FIND_BREATH_S} s while the camera finds your breathing${thenCalib()}. Meanwhile, sit so your face and upper chest fit in the frame on the left.`
            : `Then about ${FIND_BREATH_S} s while it finds your breathing${thenCalib()}.`);
    const st = cameraState(now);
    // The microphone games need no camera: say so instead of asking to sit still for it.
    if (!st.ready && EX[view].game && stepNow() === 'prepare') return setCoach('Ready when you are', 'go', 'This game listens to your voice only, so you can start right away.');
    if (!st.ready) return cameraGuide(st, now);
    if (needCalib()) return setCoach('First: let Jazzper learn your quiet breath', 'breathe',
        `Press the button below (or space), sit still and breathe normally. At the beep (after ${CALIB_QUIET_S} s), take one big breath in and let it go. ${CALIB_S} s in all.`);
    if (stepNow() === 'result') return setCoach(view === 'note' ? 'Sing more?' : 'Your result is below', 'go',
        view === 'note' ? 'Press “Sing more” (space) and keep singing. Your result is below.' : 'Press the button to go again.');
    const [t, sub] = READY_GUIDE[view] || ['Ready when you are', 'Press the button below.'];
    setCoach(t, 'go', sub);
}
function noteGuide(now) {
    if (flash) return setCoach(flash.title, 'warn', flash.sub);
    const L = modeInfo.live || {};
    if (mode === 'singing') {
        // One note: off the note for a while: which way to slide, and which note this is (a semitone off is easy to miss by ear).
        if (L.target != null && L.cents != null && Math.abs(L.cents) > (L.half || 30) && Math.abs(L.cents) <= 700 && now - modeInfo.onset > 1500 && !L.tiredAt) {
            const here = midiName(L.target + Math.round(L.cents / 100)), nm = midiName(L.target);
            return setCoach(L.cents < 0 ? 'A little higher…' : 'A little lower…', 'warn', here === nm ? `Almost on ${nm}: slide a touch ${L.cents < 0 ? 'up' : 'down'}.` : `You are on ${here}. Slide slowly to ${nm}: finding it late still counts.`);
        }
        if (L.tiredAt) return setCoach('Air running low: end the note gently', 'warn', 'Your voice is fading. No squeezing.');
        if (noteTask === 'swell') { const k = (now - modeInfo.onset) / 1000 / SWELL_S; return setCoach(k < 0.5 ? 'Louder… slowly' : k < 1 ? 'Now softer… slowly' : 'Soft, then end gently', 'go', 'Keep the note where it is while the sound grows and fades.'); }
        if (L.goalAt) return setCoach('Goal ✓ end gently', 'go', 'Stop while the sound is still even: that is the fifth star.');
        return setCoach('Hold it steady and easy', 'go', `The goal is ${GOAL_S} s. The note ends by itself when you stop.`);
    }
    if (mode === 'recovering') return setCoach('Nice! Now breathe normally', 'breathe', 'Jazzper is measuring your breath after the note. Sing the next one whenever you like.');
    const st = cameraState(now);
    // While the camera still looks for the breath: the same feather scene as on Get ready
    // (singing works already; only the breath before the note waits for the camera).
    if (!st.ready) return cameraGuide(st, now, '', true);
    const z = zoneFor(data.calib?.at), x = gaugeValue(now);
    if (x != null && z.ready && zoneVerdict(x, z) === 'in') return setCoach('Ready: sing!', 'go', 'This breath is like the ones before your best notes.');
    const zoneTxt = z.ready ? 'The bird lights up when your breath is like the ones before your best notes.'
        : `After ${z.need} more note${z.need === 1 ? '' : 's'}, the bird will light up at the breath that works best for you.`;
    setCoach(shown ? 'Breathe in, then sing the next note' : `Breathe in, then sing ${noteTask === 'swell' ? 'soft → loud → soft' : `a long ${vowel()}`}`, 'breathe',
        `${shown ? 'No button needed. Your last note is below. ' : 'No button needed: Jazzper hears when you start and when you stop. '}${zoneTxt}`);
}

// ---------------------------------------------------------------- screens
// Home (four tasks) · one exercise in three steps (get ready → do it → result) · Progress.
// One main button per step; everything measured but not needed right now sits behind "Details".
let view = 'home';
let shown = null;           // what the result step shows: 'att' | 'song' | 'exp' | 'calm' | 'check' | 'belly'
let calibSkip = false;      // "use my older calibration" for this session
const EX = {
    note: { title: 'Long Flight', calib: true, act: 'Fly' },
    song: { title: 'Song Forest', calib: true, act: 'Sing' },
    calm: { title: 'Kite · Calm down', calib: false, act: 'Breathe' },
    belly: { title: 'Belly or chest?', calib: false, act: 'Breathe' },
    check: { title: 'Camera check', calib: true, act: 'Breathe' },
    checkup: { title: 'Bird’s check-up', calib: false, act: 'Check-up', game: true },
    valley: { title: 'Bird Valley', calib: false, act: 'Fly', game: true },
    dandelion: { title: 'Dandelion · Calming sigh', calib: false, act: 'Blow', game: true },
    sail: { title: 'Sailboat · Long hiss', calib: false, act: 'Hiss', game: true },
    slide: { title: 'Slide · Voice glides', calib: false, act: 'Glide', game: true },
    exp: { title: 'My experiment', calib: true, act: 'Sing' },
};
const PREP_TEXT = {
    valley: 'Your voice flies the bird along the wires to the nest. First you hear the notes and a ghost bird shows the way. Then sing “ah”: higher voice, higher bird. Take your time to find the first note: the bird waits on the wire and takes off once you are on it. The power lines are the staff: stay on each note and it is written on the wires; slide off it and the bird gets a tiny harmless zap (three feathers, three zaps). After the last note just stop, and the bird flies on into the nest on the pole. Land, and the next level comes by itself; miss, and you simply try again. Any octave counts.',
    checkup: 'About 4 minutes, three parts. Hear: two tones, is the second higher or lower? Match: hear a note and sing it back. Move: hear three notes and sing them back, in any key. Only your ears get the model; the screen shows how close you were after each one. Headphones off, so the microphone hears you clearly. Then you get your vocal passport.',
    dandelion: 'The calming sigh, about 1.5 minutes: sniff in through the nose, then sniff once more to top up, then blow out through the mouth slowly, “ffff”, toward the laptop. The longer and softer the blow, the more seeds fly. Then breathe normally for a few seconds. Five breaths. In a study, five minutes of this a day lowered anxiety more than meditation did.',
    sail: 'The long hiss, a singers’ classic for an even flow of air: breathe in low and wide, then hiss “sssss” quietly and evenly toward the laptop. The boat sails while you hiss; the sea gets rough when the hiss is uneven. The buoy is at 12 s, the island at 20 s. Three crossings. Stop before you squeeze.',
    slide: 'A warm-up for the voice: glide your voice up a hill and back down, on a straw, a lip trill “brrr” or a soft “woo”. You hear the start note before each hill. Any octave counts. Four hills, about half a minute.',
    note: 'Breathe in to pull the sling, then sing one long “ah” to fly. Stay in tune to fly through the rings: one ring for each second. Jazzper starts by itself when you sing.',
    song: 'Pick a song: its notes wait ahead as berries. Sing each berry’s note to pick it, in your own key and tempo, and rest on a branch between phrases: that is where you breathe. Press space when you finish, or just stop: it ends after 8 s of quiet.',
    calm: 'About 3 minutes, sitting. Your breath lifts the bird’s kite (the camera sees it). First a quiet minute, then 90 seconds of slow breathing along the cloud path (4 s in, 6 s out), then one more quiet minute. A soft tone marks each change. Then you see whether your body calmed down.',
    belly: 'Belly breathing means the breath goes low: the belly moves out and the chest stays almost still. The camera can tell the two apart when it sees you from head to waist, so this test is done standing. About 2.5 minutes.',
    check: 'About a minute, sitting, following the circle: breathe normally, hold your breath, take 3 small breaths, then 3 deep ones. You find out whether the camera sees your breathing well in this light and these clothes.',
    exp: 'Pick a question. Jazzper runs it in short blocks in random order, so getting tired or warmed up during the session doesn’t favour either side.',
};
// Version of the consent text: 2 added listening back to the last takes (kept in memory only);
// 3 asks whether to save the takes (sound and camera video) as files on this computer.
const CONSENT_V = 3;
const CALIB_STALE_MS = 12 * 3600 * 1000;
// "In tune" zone around the note, in cents (100 = a semitone): ±50 for a start, then ±40, then ±30
// (the finest). It gets finer after 3 of the last 5 long notes stayed in tune for 5 s or more.
// The values are a starting point to check with singers.
const BAND_STEPS = [50, 40, 30];
// Two zones: free flight (any note, judged against the note you start on) and a chosen note (judged
// against that note). Real amateur singing (13 singers, 181 held notes from the Dai/Mauch/Dixon 2015
// set) stays within ±30 cents of its own start 97 % of the time, but of the nearest true note only
// 54 % (median 24 cents off): so free-flight success must not narrow the chosen-note zone, and a zone
// that is too fine widens again after 3 notes in a row with under 2 s in tune.
const bandKey = (target) => (target != null ? 'bandNote' : 'band');
const bandName = (target = currentTarget()) => { ensureBand(); return ({ 50: 'wide, for a start', 40: 'medium', 30: 'fine' }[data[bandKey(target)]] || 'fine'); };
function ensureBand() {
    if (data.band == null) data.band = data.attempts.length >= 10 ? 30 : 50;
    if (data.bandNote == null) data.bandNote = 50;
}
function maybeFinerBand(att) {
    const key = bandKey(att.targetMidi), cur = data[key];
    const mine = data.attempts.filter((a) => a.result.ok && !a.task && bandKey(a.targetMidi) === key && (a.band ?? 30) === cur);
    const last3 = mine.slice(-3);
    if (cur < 50 && last3.length === 3 && last3.every((a) => inTune(a) < 2)) { data[key] = BAND_STEPS[BAND_STEPS.indexOf(cur) - 1] ?? 50; store.save(data); return 'wider'; }
    if (cur <= 30) return false;
    if (mine.slice(-5).filter((a) => inTune(a) >= 5).length < 3) return false;
    data[key] = BAND_STEPS[BAND_STEPS.indexOf(cur) + 1] ?? 30;
    store.save(data);
    return true;
}
const calibStale = () => !!data.calib && !demo()?.calibFresh && Date.now() - data.calib.at > CALIB_STALE_MS;
const needCalib = () => !!EX[view]?.calib && (!data.calib || (calibStale() && !calibSkip));
const RUNNING = ['valley', 'checkup', 'game', 'armed', 'singing', 'recovering', 'song', 'checking', 'calming', 'expPrep', 'settling', 'pacing', 'resting'];
function stepNow() {
    if (!EX[view]) return '';
    if (mode === 'calibrating') return 'prepare';
    if (RUNNING.includes(mode) || exp || listening) return 'do';
    return shown ? 'result' : 'prepare';
}
// Take, song and experiment numbers count your own records; the web demo's sample history
// (records marked sample) keeps its own numbers and says so.
const nextNo = (list) => ((list || []).filter((r) => !r.sample).at(-1)?.n || 0) + 1;
const no = (r) => (r.sample ? `${r.n} · sample` : `${r.n}`);
const whenText = (t) => {
    const d = new Date(t), today = new Date().toDateString() === d.toDateString();
    return (today ? 'today ' : `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })}, `) + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

function go(v) {
    if (v === view && v !== 'home' && v !== 'progress') return;
    if (RUNNING.includes(mode) || exp || mode === 'calibrating') cancelRun();
    view = v;
    clearResult();
    selectedId = null; selectedSongId = null; selectedExpId = null;
    bigCue(null);
    stickyCoach = null;
    if (EX[v]) {
        if (v === 'song') { $('prep-song').value = data.lastSongTitle || ''; songPick = pickOf(data.lastSongTitle); $('prep-song-names').innerHTML = [...new Set((data.songs || []).map((x) => x.title).filter(Boolean))].map((x) => `<option value="${esc(x)}">`).join(''); }
        if (!sdk && data.consent === CONSENT_V) startCamera();
        else if (data.consent !== CONSENT_V) $('consent').hidden = false;
    }
    if (v === 'progress' || v === 'home') renderAttempts();
    refreshButtons();
    document.activeElement?.blur?.();
}
// Open a saved take / song / experiment from Progress: its exercise screen, result step.
function openItem(kind, item) {
    go(kind === 'att' ? 'note' : kind === 'song' ? 'song' : 'exp');
    if (kind === 'att') { selectedId = item.id; renderResult(item); }
    else if (kind === 'song') { selectedSongId = item.id; renderSong(item); }
    else if (kind === 'calm') renderCalm(item.snaps, item.result, item);
    else { selectedExpId = item.id; renderExperiment(item); }
}
function cancelRun() {
    listening = false; flash = null;
    if (mode === 'armed') recStop(null);
    if (series) endSeries(null);
    if (exp) finishExperiment(true);
    if (mode === 'armed') mode = 'idle';
    else if (mode === 'singing' || mode === 'recovering') finishOrDrop();
    else if (mode === 'song') finishSong();
    else if (mode === 'calming') { keepStop(null); mode = 'idle'; window.__vlCalmPhase = null; stickyCoach = { text: 'Stopped early, so nothing was saved', sub: 'The calm-down compares the first and the last quiet minute: it needs all 3 minutes.', cls: '' }; }
    else if (mode === 'checkup') { mode = 'idle'; stickyCoach = { text: 'Check-up stopped, nothing was saved', sub: 'Start it again any time: it takes about 4 minutes.', cls: '' }; }
    else if (mode === 'valley') { endValleyRun(Date.now()); return; }
    else if (mode === 'game') { if (modeInfo.g?.rounds.length) { finishGame(Date.now()); return; } keepStop(null); mode = 'idle'; stickyCoach = { text: 'Stopped early, so nothing was saved', sub: 'Start again whenever you are ready.', cls: '' }; }
    else if (mode === 'checking' || mode === 'calibrating' || mode === 'expPrep') { if (mode === 'checking') stickyCoach = { text: 'Stopped early, so nothing was saved', sub: '', cls: '' }; mode = 'idle'; }
    bigCue(null);
    refreshButtons();
}

// The result step: a short answer in #result, the numbers (and the timeline) behind "Details".
function showResult(kind, summary, more = '', timeline = false) {
    shown = kind;
    $('result').hidden = false;
    $('result').innerHTML = summary;
    $('result-more').innerHTML = more;
    $('more').hidden = !more && !timeline;
    $('more').querySelector('.timeline-wrap').hidden = !timeline;
    refreshButtons();
}
function clearResult() {
    stopListening();
    shown = null;
    $('result').hidden = true; $('result').innerHTML = '';
    $('more').hidden = true; $('more').open = false; $('result-more').innerHTML = '';
}

// What the one main button says and does right now.
function primary() {
    if (!sdkRunning && view === 'belly' && !sdk && !cameraStarting && mode === 'idle') return { label: 'Start · turns the camera on <kbd>space</kbd>', act: () => { clearResult(); startBreathCheck('belly'); } };
    if (!sdkRunning) return sdk || cameraStarting ? { label: 'Starting the camera…', disabled: true } : { label: 'Turn on the camera', act: startCamera };
    if (mode === 'calibrating') return { label: 'Learning your quiet breath…', disabled: true };
    // On a result, "again" first goes back to Get ready, where the quiet breath is learned if needed.
    if (needCalib() && mode === 'idle' && !exp && shown && stepNow() === 'result') return { label: 'Try again', act: () => { clearResult(); selectedId = null; selectedSongId = null; selectedExpId = null; refreshButtons(); } };
    if (needCalib() && mode === 'idle' && !exp) return { label: `Learn my quiet breath · ${CALIB_S} s`, act: startCalibration };
    const again = shown && stepNow() === 'result';
    const SP = ' <kbd>space</kbd>';
    switch (view) {
    case 'note':
        if (['settling', 'pacing', 'resting'].includes(mode)) return { label: 'Stop the series' + SP, act: () => endSeries(null) };
        if (listening) return { label: 'Pause' + SP, act: pauseListening, rec: true };
        if (['armed', 'singing', 'recovering'].includes(mode)) return { label: 'Stop' + SP, act: stopAttempt, rec: true };
        return { label: (again ? 'Sing more' : 'Start singing') + SP, act: () => { clearResult(); standing ? startSeries() : startListening(); } };
    case 'song':
        if (mode === 'song') return { label: 'Finish' + SP, act: finishSong, rec: true };
        return { label: (again ? 'Sing again' : 'Start singing') + SP, act: () => { clearResult(); startSong(); } };
    case 'calm':
        if (mode === 'calming') return { label: 'Stop' + SP, act: cancelRun, rec: true };
        return { label: (again ? 'Once more' : 'Start · 3 min') + SP, act: () => { clearResult(); startCalm(); } };
    case 'valley': {
        if (mode === 'valley') return { label: 'Stop' + SP, act: cancelRun, rec: true };
        const lv = VALLEY.find((l) => l.id === valleyLevel) || VALLEY[0];
        return { label: `Fly · level ${lv.id}, ${lv.name}` + SP, act: () => { clearResult(); startValley(); } };
    }
    case 'checkup':
        if (mode === 'checkup') return { label: 'Stop' + SP, act: cancelRun, rec: true };
        return { label: (again ? 'Check-up again' : 'Start the check-up') + SP, act: () => { clearResult(); startCheckup(); } };
    case 'dandelion': case 'sail': case 'slide':
        if (mode === 'game') return { label: 'Stop' + SP, act: cancelRun, rec: true };
        return { label: (again ? 'Play again' : 'Start') + SP, act: () => { clearResult(); startGame(view); } };
    case 'belly': case 'check':
        if (mode === 'checking') return { label: 'Stop' + SP, act: cancelRun, rec: true };
        return { label: (again ? 'Check again' : 'Start') + SP, act: () => { clearResult(); startBreathCheck(view === 'belly' ? 'belly' : 'check'); } };
    case 'exp':
        if (!exp) {
            if (again) return { label: 'New experiment', act: () => { clearResult(); refreshButtons(); } };
            return { label: 'Start the experiment', act: startExpFromPrep };
        }
        if (mode === 'expPrep') return { label: 'Follow the guide…', disabled: true };
        if (['armed', 'singing', 'recovering'].includes(mode)) return { label: 'Stop' + SP, act: stopAttempt, rec: true };
        if (exp.waitManual) return { label: 'I’m ready' + SP, act: () => { exp.waitManual = false; expReadyCoach(); } };
        return { label: `Sing note ${exp.noteInBlock + 1} of ${exp.notesPerBlock}` + SP, act: () => { clearResult(); startAttempt(); } };
    default: return { label: 'Start', disabled: true };
    }
}
function startExpFromPrep() {
    const key = document.querySelector('input[name=exp-preset]:checked').value;
    const A = $('exp-a').value.trim() || 'A', B = $('exp-b').value.trim() || 'B';
    if (key === 'ownvoice' && !(data.ownVoice?.on && ownNotes.size)) { stickyCoach = { text: 'First keep a note in your own voice: sing a Long Flight and say yes to “Keep my best notes”.', cls: '' }; refreshButtons(); return; }
    startExperiment(key, { A, B });
}
let primaryNow = null, uiKey = '';
function refreshButtons() {
    inputs?.sync();
    $('btn-camera').disabled = cameraStarting || cameraStopping;
    const step = stepNow();
    if (step === 'prepare' && document.body.dataset.step !== 'prepare') inputs?.refresh();
    document.body.dataset.view = EX[view] ? 'ex' : view;
    document.body.dataset.ex = EX[view] ? view : '';
    document.body.dataset.step = step;
    $('v-home').hidden = view !== 'home';
    $('v-progress').hidden = view !== 'progress';
    $('v-me').hidden = view !== 'me';
    $('tab-me').classList.toggle('on', view === 'me');
    if (view === 'me') renderMe();
    $('v-ex').hidden = !EX[view];
    $('tab-home').classList.toggle('on', view !== 'progress' && view !== 'me');
    $('tab-progress').classList.toggle('on', view === 'progress');
    if (data.calib) {
        const q = data.calib.quality;
        $('calib-status').textContent = `learned ${whenText(data.calib.at)}` + (q && !q.ok ? ' · it looked unreliable: learn it again' : '');
    } else $('calib-status').textContent = 'not learned yet';
    if (!EX[view]) { renderHome(); return; }
    $('ex-title').textContent = EX[view].title;
    $('step-do').textContent = demo()?.act ? demo().act(EX[view].act) : EX[view].act;
    for (const li of document.querySelectorAll('.steps li')) li.className = li.dataset.s === step ? 'on' : (['prepare', 'do', 'result'].indexOf(li.dataset.s) < ['prepare', 'do', 'result'].indexOf(step) ? 'done' : '');
    // Step 1
    $('prep').hidden = step !== 'prepare';
    $('prep-text').textContent = PREP_TEXT[view];
    $('opt-note').hidden = view !== 'note';
    $('opt-song').hidden = view !== 'song';
    if (view === 'song' && step === 'prepare') renderSongPicks();
    $('opt-exp').hidden = view !== 'exp';
    $('opt-calm').hidden = view !== 'calm';
    $('opt-valley').hidden = view !== 'valley';
    document.body.toggleAttribute('data-vprep', view === 'valley' && step === 'prepare'); // the level screen, variant B
    document.body.toggleAttribute('data-vres', view === 'valley' && step === 'result'); // its result card, same look
    // The owner's layout B beyond Bird Valley: before and after, one card on the sky with the
    // exercise's name; the small dark button under it; no camera box (it shows only on a problem).
    const card = CARD_VIEWS.includes(view) && !exp && !series;
    document.body.toggleAttribute('data-cprep', card && step === 'prepare');
    document.body.toggleAttribute('data-cres', card && step === 'result');
    if (card) $('prep').dataset.title = $('ex-title').textContent;
    $('opt-belly').hidden = view !== 'belly' || step === 'do';
    { const fr = document.querySelector('.framing'), want = view === 'belly' ? 'Head <b>to waist</b> in view' : 'Face <b>and upper chest</b> in view'; if (fr && fr.innerHTML !== want) fr.innerHTML = want; }
    if (view === 'belly' && !$('opt-belly').innerHTML) $('opt-belly').innerHTML = BELLY_SETUP;
    if (view === 'valley' && step !== 'do') renderValleyMap();
    if (view === 'calm') {
        $('opt-calm').innerHTML = `<span class="feel-q">How do you feel right now?</span>${feelButtons(calmFeel)}<span class="muted">optional</span>`;
        for (const b of $('opt-calm').querySelectorAll('.feel-b')) b.onclick = () => { calmFeel = Number(b.dataset.f) === calmFeel ? null : Number(b.dataset.f); refreshButtons(); };
    }
    if (view === 'note') {
        for (const b of document.querySelectorAll('.pick')) { b.classList.toggle('on', b.dataset.task === noteTask); b.setAttribute('aria-checked', String(b.dataset.task === noteTask)); }
        $('pick-note').hidden = noteTask === 'free';
        $('pick-note-k').textContent = 'Note';
        $('pick-note-hint').textContent = noteTask === 'swell' ? 'a comfortable middle note · soft, louder, soft again' : 'any octave counts · headphones help when you listen while singing';
        for (const b of document.querySelectorAll('[data-vowel]')) { const on = b.dataset.vowel === (VOWELS[data.vowel] ? data.vowel : 'ah'); b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); }
    }
    if (view === 'note') $('band-line').innerHTML = `${icon('target')} In-tune zone: <b>${bandName()}</b> <span class="muted">${data[bandKey(currentTarget())] > 30 ? '· it gets finer as your notes get longer' : '· the finest level'}</span>`;
    $('ex-block').hidden = !exp;
    if (exp) $('ex-block').textContent = `Block ${exp.block + 1} of ${exp.plan.length} · now: ${exp.labels[expCond()]}`;
    const blind = !!exp && exp.preset === 'noscreen' && expCond() === 'B';
    $('live').classList.toggle('blind', blind); document.body.classList.toggle('blind', blind && RUNNING.includes(mode));
    const cl = $('calib-line');
    if (!EX[view].calib) cl.innerHTML = '';
    else if (mode === 'calibrating') cl.innerHTML = '<b>Learning your quiet breath:</b> sit still and breathe normally… at the beep, take one big breath in and let it go.';
    else if (needCalib()) cl.innerHTML = `<b>First, Jazzper learns your quiet breath</b> (${CALIB_S} s): sit still, breathe normally, and at the beep take one big breath. Every breath is then measured against your own quiet one.`
        + (data.calib ? ` <span class="muted">Your last one is from ${whenText(data.calib.at)}; light and clothes may be different now.</span> <button class="link" id="calib-skip">use that one and start now</button>` : '');
    else if (data.calib.quality?.ok === false) cl.innerHTML = `<span class="warn-text">Quiet breath learned ${whenText(data.calib.at)}, but the camera did not catch it clearly</span> <button class="link" id="calib-redo">learn again</button>`;
    else cl.innerHTML = `<span class="ok-text">✓ Quiet breath learned ${whenText(data.calib.at)}</span> <button class="link" id="calib-redo">learn again</button>`;
    if ($('calib-skip')) $('calib-skip').onclick = () => { calibSkip = true; refreshButtons(); };
    if ($('calib-redo')) $('calib-redo').onclick = startCalibration;
    // Step 2
    const liveOn = step === 'do' && ['note', 'song', 'exp'].includes(view) && mode !== 'expPrep' && !(exp && exp.waitManual && mode === 'idle');
    $('live').hidden = !liveOn;
    $('live-bar').hidden = view === 'song' || (view === 'note' && listening);
    // Step 3 (an experiment shows each note's result between notes, too)
    if (shown) $('result').hidden = !(step === 'result' || (step === 'do' && exp && mode === 'idle') || (listening && mode === 'armed'));
    if (shown) $('more').hidden = !(step === 'result' || (listening && mode === 'armed')) || (!$('result-more').innerHTML && $('more').querySelector('.timeline-wrap').hidden);
    // The one button
    primaryNow = primary();
    if (demo()?.primary) primaryNow = demo().primary(primaryNow, { view, mode, step }) || primaryNow;
    const key = `${primaryNow.label}|${!!primaryNow.disabled}|${!!primaryNow.rec}`;
    if (key !== uiKey) {
        uiKey = key;
        setLabel('btn-record', primaryNow.label);
        $('btn-record').disabled = !!primaryNow.disabled;
        $('btn-record').classList.toggle('recording', !!primaryNow.rec);
        $('btn-record').classList.toggle('nodot', !/Start|Try again|Sing|Stop|Finish/.test(primaryNow.label) || /camera|breath/.test(primaryNow.label));
    }
    const alt = $('btn-alt');
    if (exp && step === 'do') { alt.hidden = false; alt.textContent = 'Stop the experiment'; alt.onclick = () => finishExperiment(true); }
    else if (step === 'result' && view !== 'exp') { alt.hidden = false; alt.textContent = view === 'note' ? 'Change the task' : view === 'song' ? 'Back to the start' : 'Back'; alt.onclick = () => { clearResult(); refreshButtons(); }; }
    else if (step === 'do' && mode !== 'idle') { alt.hidden = false; alt.textContent = 'Cancel (Esc)'; alt.onclick = () => cancelRun(); }
    else alt.hidden = true;
    // The coach line: one instruction, only when it adds something
    $('coach').hidden = !$('bigcue').hidden; // the big cue says it already
    updateGuide(Date.now());
}

// ---- home and progress
const inTuneOf = (a) => a.result.pitch?.inTuneS ?? a.result.phraseS;
function weekStats() {
    // This calendar week from Monday, as the garden under it shows (not the last 7 days).
    const mon = new Date(); mon.setHours(0, 0, 0, 0); mon.setDate(mon.getDate() - ((mon.getDay() + 6) % 7));
    const since = mon.getTime(), days = new Set();
    let s = 0;
    for (const a of data.attempts) { const t = Date.parse(a.createdAt); if (t >= since) { days.add(new Date(t).toDateString()); if (a.result.ok) s += a.result.phraseS; } }
    for (const g of data.songs || []) { const t = Date.parse(g.createdAt); if (t >= since) { days.add(new Date(t).toDateString()); if (g.result.ok) s += g.result.durS; } }
    for (const c of data.checks || []) { const t = Date.parse(c.at); if (t >= since) days.add(new Date(t).toDateString()); }
    return { days: days.size, minutes: Math.round(s / 60), seconds: Math.round(s) };
}
function renderHome() {
    const hb = document.querySelector('.hello .bird-slot');
    if (hb && !hb.innerHTML) hb.innerHTML = mascot('wave');
    if (view !== 'home') return;
    const ok = data.attempts.filter((a) => a.result.ok);
    const best = ok.length ? ok.reduce((x, y) => (inTuneOf(y) > inTuneOf(x) ? y : x)) : null;
    const last = ok.at(-1);
    $('last-note').innerHTML = best ? `Your record: <b>${fmt(inTuneOf(best))} s</b> in tune${last && last !== best ? ` · last: ${fmt(inTuneOf(last))} s` : ''}` : 'Not tried yet';
    const sg = (data.songs || []).filter((x) => x.result.ok).at(-1);
    $('last-song').innerHTML = sg ? `${sg.title ? esc(sg.title) : `Song ${no(sg)}`}: <b>${sg.result.cleanN} of ${sg.result.phrases.length}</b> phrases clean to the end` : 'Not tried yet';
    const calm = (data.checks || []).filter((c) => c.kind === 'calm').at(-1);
    const cu = (data.checkups || []).at(-1);
    $('last-valley').innerHTML = data.valley ? `${VALLEY.reduce((x, l) => x + (data.valley.best[l.id] || 0), 0)} of ${VALLEY.length * 5} stars` : 'Not tried yet';
    $('last-checkup').innerHTML = cu ? `Last check-up ${whenText(cu.at)}` : 'Not done yet';
    $('last-breath').innerHTML = calm ? `Last calm-down ${whenText(calm.at)}: ${calm.result.settled ? 'calmer than at the start ✓' : 'about the same'}` : '';
    const exps = (data.experiments || []).filter((e) => e.done);
    $('last-exp').innerHTML = exps.length ? `${exps.length} experiment${exps.length > 1 ? 's' : ''} done` : 'Not tried yet';
    const today = new Date().toDateString();
    const nToday = data.attempts.filter((a) => new Date(a.createdAt).toDateString() === today && a.result.ok).length;
    const sToday = (data.songs || []).filter((x) => new Date(x.createdAt).toDateString() === today).length;
    let text, btn, to;
    if (nToday < 3) { text = nToday ? `${nToday} long note${nToday > 1 ? 's' : ''} so far today. A couple more to warm up, then sing your song.` : 'Warm up with three long notes, then sing your song.'; btn = 'Start with a long note'; to = 'note'; }
    else if (!sToday) { text = `Nice warm-up: ${nToday} long notes today. Now sing your song.`; btn = 'Sing a song'; to = 'song'; }
    else { text = `Good practice today: ${nToday} long notes and ${sToday} song${sToday > 1 ? 's' : ''}.${best ? ` One more long note to beat ${fmt(inTuneOf(best))} s?` : ''}`; btn = 'One more long note'; to = 'note'; }
    // First time: one clear way in, instead of a choice of four tasks.
    const first = !data.attempts.length && !(data.songs || []).length;
    if (first) { text = 'Start with one long note, about 2 minutes. Jazzper turns the camera on, learns your quiet breath, and then you just sing. The bird shows you what to do at every step.'; btn = 'Start here'; to = 'note'; }
    document.querySelector('.today').classList.toggle('first', first);
    $('today-k').textContent = first ? 'New here?' : 'Today';
    $('today-text').textContent = text;
    $('today-go').textContent = btn;
    $('today-go').onclick = () => go(to);
}

function warmLeftMs(now) {
    return firstChestAt == null ? WARMUP_MS : Math.max(0, WARMUP_MS - (now - firstChestAt));
}

function startCalibration() {
    stickyCoach = null; lastActivity = Date.now();
    showError(''); // an old "calibration looks unreliable" must not look like a new error
    mode = 'calibrating';
    modeInfo = { start: null };
    refreshButtons();
}

// Breath check: does the camera tell a held breath, small breaths and deep breaths apart?
const CHECK_STEPS = [
    { key: 'quiet', s: 10, text: 'Breath check · breathe normally' },
    { key: 'hold', s: 12, text: 'Breathe in normally… and HOLD your breath. Stay still' },
    { key: 'rest', s: 5, text: 'Breathe normally' },
    { key: 'small', s: 15, text: 'Take 3 SMALL, shallow breaths' },
    { key: 'deep', s: 20, text: 'Take 3 slow, DEEP breaths' },
];

// Belly/chest test, standing about 2 m back with the laptop raised (camera at chest height, screen
// tilted back): the camera's belly trace comes from body-pose landmarks and needs the waist in the
// picture. It starts once the camera sees face, chest and belly; if the belly trace drops out anyway,
// the result falls back on the chest alone (chest swing in belly vs chest phases), marked less precise.
// A short beep marks each phase change.
const BELLY_SETUP = `<svg viewBox="0 0 260 172" role="img" aria-label="Laptop raised on a box at chest height, screen tilted back, you standing about 2 m away">
  <rect x="0" y="150" width="260" height="4" rx="2" fill="#CFE3DA"/>
  <rect x="14" y="98" width="62" height="52" rx="4" fill="#E8D9BF"/><text x="45" y="129" font-size="11" text-anchor="middle" fill="#8B6B4A">box</text>
  <rect x="12" y="92" width="64" height="6" rx="2" fill="#5D6B66"/><path d="M12 92 L3 50 L10 49 L19 92 Z" fill="#5D6B66"/><path d="M14 89 L7 53 L9 53 L16 89 Z" fill="#9FC9BC"/><circle cx="7.5" cy="51.5" r="2.4" fill="#0B7363"/>
  <path d="M10 52 L196 30 M10 52 L196 118" stroke="#9FE3CF" stroke-width="1.5" stroke-dasharray="4 4"/>
  <circle cx="214" cy="42" r="11" fill="#0B7363"/><rect x="202" y="56" width="24" height="44" rx="10" fill="#0B7363"/>
  <rect x="204" y="100" width="8" height="48" rx="4" fill="#0B7363"/><rect x="216" y="100" width="8" height="48" rx="4" fill="#0B7363"/>
  <defs><marker id="ob-ar" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 Z" fill="#8A9A94"/></marker></defs>
  <path d="M20 160 L196 160" stroke="#8A9A94" stroke-width="1.5" marker-end="url(#ob-ar)" marker-start="url(#ob-ar)"/><text x="108" y="170" font-size="11" text-anchor="middle" fill="#5D6B66">about 2 m</text>
</svg>
<ol>
  <li><b>Raise the laptop</b> on a box, a shelf or a stack of books, so the camera is at chest height.</li>
  <li><b>Tilt the screen back</b> a little. Wear a fitted, plain top; light on you from the front, no window behind you.</li>
  <li><b>Press Start, then step back about 2 m.</b> No hurry: the test waits for you.</li>
  <li><b>Stand facing the camera, arms down.</b> The screen shows you and three big ticks: Face, Chest, Belly. When all three are green you hear a chime, a 3-2-1, and the test begins.</li>
</ol>
<div class="ob-then">Then: 12 s of normal breathing, 20 s of slow deep breaths with the <b>belly</b> (chest still), a short rest, 20 s with the <b>chest</b> (belly still), and both once more. A beep marks each change; big words say what to do. About 2.5 minutes.</div>`;
// What the camera sees right now, for the standing setup: face, chest, belly (the belly trace arrives).
const FACE_CODES = ['NoFaceFound', 'MultipleFacesFound', 'FaceNotCentered', 'FaceTooClose', 'FaceTooFar', 'FaceSizeOutOfRange', 'FaceTooHigh', 'FaceTooLow', 'FaceNotForward'];
function bellySees(now) {
    const recent = (arr, ms) => arr.length > 0 && now - arr.at(-1).t < ms;
    const face = sdkRunning && !!lastValid && !FACE_CODES.includes(lastValid);
    const chest = face && lastValid !== 'ChestNotVisible' && recent(live.chest, 2500);
    const belly = chest && recent(live.abdomen, 3500);
    return { face, chest, belly, still: lastValid !== 'ExcessiveMotion' };
}
function setupLive(show, sees) {
    const el = $('setup-live');
    el.hidden = !show;
    $('bigcue').classList.toggle('setup', show);
    if (!show) return;
    const v = $('big-preview'), src = $('preview').srcObject;
    if (v.srcObject !== src) v.srcObject = src;
    const first = !sees.face ? 'face' : !sees.chest ? 'chest' : !sees.belly ? 'belly' : null;
    const ck = (k, label) => `<div class="sl-ck ${sees[k] ? 'ok' : first === k ? 'now' : ''}"><i>${sees[k] ? '✓' : ''}</i>${label}</div>`;
    const html = ck('face', 'Face') + ck('chest', 'Chest') + ck('belly', 'Belly');
    if ($('sl-checks').innerHTML !== html) $('sl-checks').innerHTML = html;
}
const BELLY_STEPS = [
    // Rest phases keep people from over-breathing (dizziness) and are not scored.
    { key: 'normal', s: 12, text: 'Belly/chest test · stand still, breathe normally' },
    { key: 'belly1', s: 20, text: 'BELLY only: slow deep breaths, belly out, chest still' },
    { key: 'rest1', s: 10, text: 'Rest: breathe normally' },
    { key: 'chest1', s: 20, text: 'CHEST only: slow deep breaths, chest up, belly still' },
    { key: 'rest2', s: 10, text: 'Rest: breathe normally' },
    { key: 'belly2', s: 20, text: 'BELLY only again: belly out, chest still' },
    { key: 'rest3', s: 10, text: 'Rest: breathe normally' },
    { key: 'chest2', s: 20, text: 'CHEST only again: chest up, belly still' },
];



function startBreathCheck(kind = 'check') {
    if (!sdkRunning && kind === 'belly' && mode === 'idle') { // Start also turns the camera on, then begins
        // The camera reports "running" a moment after it starts: wait for it (up to 20 s), then begin.
        const t0 = Date.now();
        startCamera().then(function go() {
            if (sdkRunning) { if (mode === 'idle' && view === 'belly') startBreathCheck(kind); }
            else if (Date.now() - t0 < 20000) setTimeout(go, 250);
        });
        return;
    }
    if (!sdkRunning || mode !== 'idle' || (kind === 'check' && !data.calib)) return;
    stickyCoach = null; lastActivity = Date.now();
    mode = 'checking';
    modeInfo = { start: null, kind, steps: kind === 'belly' ? BELLY_STEPS : CHECK_STEPS, step: -1 };
    refreshButtons();
}

// ---------------------------------------------------------------- before you perform
// Rest (>= 45 s, until HRV has a stable value, max 120 s) -> 90 s paced breathing that starts at
// the person's own quiet rate and slows to 6/min (games.js paceSchedule) -> 60 s rest. Snapshots of pulse, HRV, EDA proxy and breathing rate are
// taken at the end of each block and compared with the person's own "before".
const CALM = { baseMinMs: 45000, baseMaxMs: 120000, paceMs: 90000, afterMs: 60000, inMs: 4000, outMs: 6000 };
const cm = (k) => CALM[k] * (window.__vlCalmScale || 1); // developer tests can shorten the blocks
function startCalm() {
    if (!sdkRunning || mode !== 'idle') return;
    stickyCoach = null; lastActivity = Date.now();
    mode = 'calming';
    modeInfo = { phase: 'wait', phaseStart: Date.now(), snaps: {}, trail: [], path: { in: 0, n: 0 }, takeId: 'c' + Date.now() };
    keepStart(micStream);
    window.__vlCalmPhase = 'wait';
    chime(523, 1000);
    refreshButtons();
}
function calmSnap(now) {
    const recent = (arr, ms) => arr.filter((p) => p.t >= now - ms);
    const pulse = recent(live.pulse, 15000).filter((p) => p.c >= 40).map((p) => p.v);
    const hrv = recent(live.hrv, 15000).filter((h) => h.s).at(-1);
    // Live check: HRV confidence stayed at 10/100 for 4 min (stable needs 50). Keep the unsure
    // value too: shown with "≈", never counted in the verdict.
    const hrvAny = recent(live.hrv, 15000).at(-1);
    // The SDK's EDA trace is centred near zero (live: about -0.03..+0.02), so its level says
    // little; its activity (spread over 15 s) is what changes with arousal.
    const edaV = recent(live.eda, 15000).map((p) => p.v);
    const edaMean = edaV.length ? edaV.reduce((x, y) => x + y, 0) / edaV.length : null;
    const eda = edaV.length > 10 ? [Math.sqrt(edaV.reduce((s2, v) => s2 + (v - edaMean) ** 2, 0) / (edaV.length - 1))] : [];
    const br = recent(live.br, 15000).filter((p) => p.c >= 45).at(-1);
    const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
    return { at: now, pulse: avg(pulse), rmssd: hrv ? hrv.rmssd : null, baevsky: hrv ? hrv.baevsky : null, eda: avg(eda), br: br ? br.v : null,
        hrvUnsure: !hrv && hrvAny ? { rmssd: hrvAny.rmssd, baevsky: hrvAny.baevsky, c: hrvAny.c } : undefined };
}
// The body in the 20 s before a note: HRV (only a stable reading) and EDA activity, for the map.
function preVitals(onset) {
    const inWin = (p) => p.t >= onset - 20000 && p.t <= onset + 500;
    const h = live.hrv.filter((x) => inWin(x) && x.s).at(-1);
    const ev = live.eda.filter(inWin).map((p) => p.v);
    const m = ev.length ? ev.reduce((x, y) => x + y, 0) / ev.length : 0;
    const edaAct = ev.length > 10 ? Math.sqrt(ev.reduce((s2, v) => s2 + (v - m) ** 2, 0) / (ev.length - 1)) : null;
    const v = { rmssd: h ? +h.rmssd.toFixed(1) : null, edaAct: edaAct == null ? null : +edaAct.toFixed(4) };
    return v.rmssd == null && v.edaAct == null ? undefined : v;
}
function setCalmPhase(phase, now) {
    modeInfo.phase = phase; modeInfo.phaseStart = now; window.__vlCalmPhase = phase;
    if (phase === 'base') modeInfo.calmFrom = now;
}
// Share of the calm-down done: the quiet start takes 45-120 s, so it is counted as at least 45 s.
function calmDone(now) {
    if (!modeInfo.calmFrom) return 0;
    const base = modeInfo.phase === 'base' ? Math.max(cm('baseMinMs'), now - modeInfo.calmFrom) : modeInfo.baseMs || cm('baseMinMs');
    return Math.min(1, (now - modeInfo.calmFrom) / (base + cm('paceMs') + cm('afterMs')));
}
function tickCalm(now) {
    lastActivity = now;
    const el = now - modeInfo.phaseStart, sec = (ms) => Math.max(0, Math.ceil(ms / 1000));
    if (modeInfo.phase === 'wait') {
        const st = cameraState(now);
        if (!(lastValid === 'Ok' && (st.ready || el > CAMERA_WAIT_MAX_MS))) {
            setCoach(`Calm down · ${st.text}`, 'breathe');
            bigCue('Get settled', 'The kite takes off when the camera sees your breath. Sit comfortably, face and upper chest in view.', '');
            return;
        }
        setCalmPhase('base', now);
        return;
    }
    if (modeInfo.phase === 'base') {
        const hrvOk = live.hrv.some((h) => h.s && h.t >= now - 5000);
        setCoach('Calm down · 1 of 3: sit still and quiet, breathe as usual.', 'breathe');
        bigCue('Just sit and breathe', 'Nothing to do: the kite rises and sinks with your own breath. The cloud path comes in a moment.', '');
        if ((el >= cm('baseMinMs') && hrvOk) || el >= cm('baseMaxMs')) {
            modeInfo.snaps.before = calmSnap(now);
            modeInfo.baseMs = el;
            modeInfo.pace = calmPacePlan(now);
            dlog('[vocal-lab] calm pace', JSON.stringify({ ...modeInfo.pace.info, cycles: modeInfo.pace.sched.cycles.length }));
            setCalmPhase('pace', now);
        }
        return;
    }
    if (modeInfo.phase === 'pace') {
        const P = modeInfo.pace, ps = paceState(P.sched, el), breathIn = ps.part === 'in';
        const step = `${ps.i}-${breathIn}`;
        if (step !== modeInfo.step) { modeInfo.step = step; chime(breathIn ? 523 : 392, 900, 0.08); }
        setCoach(`Calm down · 2 of 3: follow the cloud path with your breath · now ${Math.round(ps.bpm)} breaths a minute, slowing to ${P.sched.to}.`, 'breathe');
        // The short rest at the bottom counts as the end of the breath out.
        const c = P.sched.cycles[ps.i], left = Math.max(1, Math.ceil((breathIn ? ps.left : c.t0 + c.inMs + c.outMs + c.restMs - el) / 1000));
        if (breathIn) bigCue(`Breathe in · ${left}`, 'gently, through the nose: a little deeper than usual, the kite rises along the cloud path', 'belly');
        else bigCue(`Breathe out · ${left}`, ps.part === 'rest' ? 'and rest a moment at the bottom' : 'slow and soft: let the kite sink with the path', 'chest');
        if (el >= P.sched.endMs) { modeInfo.snaps.during = calmSnap(now); setCalmPhase('after', now); chime(659, 1200); }
        return;
    }
    if (modeInfo.phase === 'after') {
        setCoach('Calm down · 3 of 3: breathe normally, sit still.', 'breathe');
        bigCue('Just sit and breathe', 'Normally again. The kite drifts down. Almost done.', '');
        if (el >= cm('afterMs')) finishCalm(now);
    }
}
// The paced part, planned from the quiet first minute: the person's own rate (the SDK's estimate,
// else the trace's own breaths) and the size of one quiet breath (the trace, else the calibration).
function calmPacePlan(now) {
    const from = modeInfo.calmFrom ?? now - cm('baseMinMs'), sign = data.calib?.sign || 1;
    const q = quietBreathing(live.chest, from + 5000, now, sign);
    const brs = live.br.filter((p) => p.t >= from && p.c >= 45).map((p) => p.v).sort((a, b) => a - b);
    const sdkBpm = brs.length >= 3 ? brs[brs.length >> 1] : null;
    const own = sdkBpm ?? q.bpm;
    let unit = q.amp || data.calib?.tidalAmp || null;
    if (!unit) { const vs = live.chest.filter((p) => p.t >= now - 30000).map((p) => sign * p.v); if (vs.length > 30) unit = (Math.max(...vs) - Math.min(...vs)) / 3; }
    const sched = paceSchedule(own, cm('paceMs'));
    return { sched, unit, sign, info: { own: own ?? null, ownFrom: sdkBpm != null ? 'sdk' : q.bpm != null ? 'trace' : 'none', from: sched.from, to: sched.to, unit: unit ?? null, unitFrom: q.amp ? 'quiet' : data.calib?.tidalAmp ? 'calib' : 'range' } };
}
// Pace-phase heights are in quiet-breath units; the screen shows 0..PACE_VIEW of them.
const PACE_VIEW = 2.4;
// The kite: your breath (camera) lifts it; in the slow part it follows the cloud path (games.js paceSchedule).
function calmGame(now) {
    const mi = modeInfo, pace = mi.phase === 'pace' && mi.pace?.unit;
    const el = now - mi.phaseStart, cyc = pace ? 60000 / paceState(mi.pace.sched, el).bpm : 10000;
    const lift = mi.phase === 'wait' ? null : pace ? paceLift(live.chest, now, mi.pace.unit, mi.pace.sign, cyc) : breathLift(live.chest, now, data.calib);
    const shown = lift == null ? null : pace ? Math.max(-0.1, Math.min(1.15, lift / PACE_VIEW)) : lift;
    if (pace && lift != null) mi.units = (mi.units ?? lift) + (lift - (mi.units ?? lift)) * 0.2;
    mi.lift = shown == null ? mi.lift ?? null : (mi.lift ?? shown) + (shown - (mi.lift ?? shown)) * 0.2;
    if (mi.lift != null && (!mi.trail.length || now - mi.trail.at(-1).t > 80)) { mi.trail.push({ t: now, lift: mi.lift }); while (mi.trail[0].t < now - 4500) mi.trail.shift(); }
    // Without a quiet-breath size (no trace yet) the path keeps the same shape and pace on the kite's
    // own 0..1 scale.
    const guide = pace ? (t) => paceHeight(mi.pace.sched, t - mi.phaseStart) / PACE_VIEW
        : mi.phase === 'pace' ? (t) => 0.8 * paceState(mi.pace.sched, t - mi.phaseStart).value : null;
    const on = drawBalloonGame($('game'), { now, phase: mi.phase, lift: mi.phase === 'wait' ? null : mi.lift, trail: mi.trail, progress: calmDone(now),
        guide, tol: pace ? PACE.tol / PACE_VIEW : null, onPath: pace ? onPacePath(mi.pace.sched, el, mi.units ?? null) : null });
    if (mi.phase === 'pace' && on != null && (!pace || paceCounts(mi.pace.sched, el))) { mi.path.n++; if (on) mi.path.in++; }
}
// ---------------------------------------------------------------- Breath Island games
// Dandelion, Sailboat and Slide: microphone games (see breathgames.js). Each takes about a minute.
function startGame(kind) {
    if (!sdkRunning || mode !== 'idle') return;
    stickyCoach = null; lastActivity = Date.now();
    selectedId = null; selectedSongId = null;
    document.activeElement?.blur?.();
    mode = 'game';
    const base = kind === 'slide' ? Math.max(48, suggestedNote() - 3) : undefined;
    // Dandelion by level (breathgames.js): the level and its run of clear heads or misses are kept in
    // the saved data after each round (old data has none: level 2, a full head at 6 s).
    const level = kind === 'dandelion' ? { level: data.dandelionLevel, run: data.dandelionRun } : undefined;
    const onLevel = kind === 'dandelion' ? (s) => { data.dandelionLevel = s.level; data.dandelionRun = s.run; store.save(data); } : undefined;
    modeInfo = { start: Date.now(), takeId: 'g' + Date.now(), g: makeGame({ kind, base, sound: tone, scale: window.__vlGameScale || 1, calib: data.calib, level, onLevel }) };
    keepStart(micStream);
    dlog('[vocal-lab] game start', kind, base ?? '');
    refreshButtons();
}
function tickGame(now) {
    lastActivity = now;
    const g = modeInfo.g, a = live.audio.at(-1);
    if (!a) return;
    if (g.kind === 'dandelion') { // the camera's chest trace, new frames only
        const last = modeInfo.chestT ?? 0;
        for (const p of live.chest) if (p.t > last) g.chest(p.t, p.v, p.s);
        if (live.chest.length) modeInfo.chestT = live.chest.at(-1).t;
    }
    g.feed(a.t, a.db, a.f0 || a.fq || null);
    if (g.done && now - g.phaseStart > 900) finishGame(now);
}
function finishGame(now) {
    const g = modeInfo.g, sum = g.summary();
    keepStop(modeInfo.takeId);
    (data.checks = data.checks || []).push({ kind: g.kind, id: modeInfo.takeId, at: new Date().toISOString(), rounds: sum.rounds, stars: sum.stars, base: g.kind === 'slide' ? g.base : undefined, level: sum.level });
    store.save(data);
    dlog('[vocal-lab] game', JSON.stringify(sum));
    bigCue(null);
    mode = 'idle'; lastActivity = now;
    if (sum.stars >= 3) [523, 659, 784].forEach((f, i) => setTimeout(() => chime(f, 900, 0.08), i * 200));
    renderGame(data.checks.at(-1));
    refreshButtons();
}
function renderGame(c) {
    const kind = c.kind, R = c.rounds, info = GAME_INFO[kind];
    const best = (k) => Math.max(0, ...R.map((r) => r[k] || 0));
    const earlier = (data.checks || []).filter((x) => x.kind === kind && x !== c);
    const prevBest = kind === 'slide' ? Math.max(0, ...earlier.flatMap((x) => x.rounds.map((r) => r.share || 0))) : Math.max(0, ...earlier.flatMap((x) => x.rounds.map((r) => r.sec || 0)));
    let head, line, tip, chips;
    if (kind === 'dandelion') {
        const secs = R.map((r) => r.sec), med = [...secs].sort((a, b) => a - b)[secs.length >> 1] || 0;
        head = R.every((r) => r.unheard) ? 'The bird could not hear the blow' : `Your blow out: about <b>${fmt(med, 1)} s</b>`;
        const camR = R.filter((r) => r.by === 'camera' || r.by === 'both'), rise = R.map((r) => r.inRise).filter((x) => x != null);
        const camLine = camR.length ? ` The camera saw your chest go down in ${camR.length} of ${R.length} blows${rise.length ? `, after a breath in about ${fmt(rise.reduce((x, y) => x + y, 0) / rise.length, 1)} times as big as your quiet breath` : ''}.` : '';
        line = (R.some((r) => r.unheard) ? (sdkRunning ? 'Some blows were too quiet for the microphone and the camera did not see the chest go down: blow toward the laptop, and keep the upper chest in view.' : 'Some blows were too quiet for the microphone: blow toward the laptop, from about an arm’s length.') : med >= 6 ? 'Long and slow: just what calms the body. The out-breath was much longer than the in-breath.' : 'Try to make the blow longer and softer than the sniffs: the long out-breath is what calms.') + camLine;
        tip = 'A few minutes of this a day is a good habit. Press <b>Play again</b> for more breaths.';
        const lv = c.level;
        if (lv?.to) line += ` <span class="muted">Level ${lv.to} of ${DANDELION_LEVELS.length}${lv.to > lv.from ? ` (up from ${lv.from}) ✓` : lv.to < lv.from ? ` (down from ${lv.from}, a little easier)` : ''}: next time a full head takes ${dandelionFull(lv.to)} s.</span>`;
        chips = R.map((r, i) => `<span class="flight">${i + 1} · ${r.unheard ? '—' : fmt(r.sec, 1) + ' s'}${r.full ? ` <span class="muted">(goal ${r.full} s)</span>` : ''} ${'★'.repeat(r.stars)}</span>`);
    } else if (kind === 'sail') {
        const b = best('sec'), st = R.filter((r) => r.steady != null).map((r) => r.steady);
        head = b >= ISLAND_S ? `Reached the island: <b>${fmt(b, 1)} s</b> of hiss` : b >= BUOY_S ? `Past the buoy: <b>${fmt(b, 1)} s</b> of hiss` : `Longest hiss: <b>${fmt(b, 1)} s</b>`;
        line = st.length ? (Math.min(...st) >= 0.8 ? 'The hiss stayed even: a calm sea.' : 'The sea got rough in places: the hiss went louder and softer. Aim for one even “sss”.') : '';
        tip = b >= ISLAND_S ? 'An even hiss of 20 s and more is the kind of air control long phrases need.' : 'Breathe in low and wide, then let the air out slowly; stop before you squeeze.';
        chips = R.map((r, i) => `<span class="flight">${i + 1} · ${r.unheard ? '—' : fmt(r.sec, 1) + ' s'} ${'★'.repeat(r.stars)}</span>`);
    } else {
        const avg = R.length ? R.reduce((x, r) => x + r.share, 0) / R.length : 0;
        head = `On the hills <b>${Math.round(100 * avg)} %</b> of the glide`;
        line = avg >= 0.6 ? 'Smooth glides up and down: the voice is warm.' : 'Let the voice slide slowly, like a siren, and follow the hill’s shape; the top is a fourth or a fifth above the start note.';
        tip = 'Straw and lip-trill glides are a gentle warm-up before a song.';
        chips = R.map((r, i) => `<span class="flight">Hill ${i + 1} · ${Math.round(100 * r.share)} % ${'★'.repeat(r.stars)}</span>`);
    }
    const rec = kind === 'slide' ? best('share') > prevBest && earlier.length : best('sec') > prevBest && earlier.length;
    showResult(kind, [
        starsHtml(c.stars, 5),
        `<div class="r-head"><div class="r-big">${head}${rec ? ' · new record!' : ''}</div><div class="r-sub muted">${info.title} · ${whenText(c.at)}</div></div>`,
        line ? `<div class="r-line">${line}</div>` : '',
        `<div class="flights">${chips.join('')}</div>`,
        `<div class="r-tip"><b>Tip:</b> ${tip} ${c.id ? takeBtn(c.id) : ''}</div>`,
    ].join(''));
    wireTakeBtn();
}
// ---------------------------------------------------------------- Bird Valley
let valleyLevel = null; // set on first view: the next level you have not landed yet (not level 1 after every restart)
const valleyBest = (id) => data.valley?.best?.[id] || 0;
const valleyOpen = (id) => id === 1 || valleyBest(id - 1) >= 1;
// The level screen (owner's choice B, 2026-12-29): one card with the level to fly now (its notes on a
// little staff, its stars, Fly), and the stages as a strip at the bottom; a stage opens its levels.
// No paragraph of rules: three steps, Listen → Sing → Land.
let valleyStage = null, valleyStageFor = null;
function renderValleyMap() {
    if (valleyLevel == null) valleyLevel = (VALLEY.find((l) => valleyOpen(l.id) && !valleyBest(l.id)) || VALLEY.filter((l) => valleyOpen(l.id)).at(-1) || VALLEY[0]).id;
    if (!valleyOpen(valleyLevel)) valleyLevel = 1;
    const lv = VALLEY.find((l) => l.id === valleyLevel) || VALLEY[0];
    if (valleyStageFor !== lv.id) { valleyStage = lv.stage; valleyStageFor = lv.id; } // a new level shows its own stage
    const total = VALLEY.reduce((x, l) => x + valleyBest(l.id), 0), st = valleyBest(lv.id);
    const stars5 = (n) => `<span class="vh-st" aria-label="${n} of 5 stars">${'★'.repeat(n)}<i>${'★'.repeat(Math.max(0, 5 - n))}</i></span>`;
    const node = (l) => {
        const open = valleyOpen(l.id), n = valleyBest(l.id);
        return `<button class="vm-n${l.id === valleyLevel ? ' on' : ''}" data-lv="${l.id}" ${open ? '' : 'disabled'} title="${esc(l.solfa || '')}" aria-label="Level ${l.id}, ${l.name}${open ? `, ${n} stars` : ', locked'}">`
            + `<span class="vm-d">${open ? l.id : '🔒'}</span><span class="vm-t">${esc(l.name)}</span>${open ? stars5(n) : ''}</button>`;
    };
    const stages = VALLEY_STAGES.map((name, k) => {
        const ls = VALLEY.filter((l) => l.stage === k), got = ls.reduce((x, l) => x + valleyBest(l.id), 0), open = ls.some((l) => valleyOpen(l.id));
        return { k, name, ls, got, open };
    }).filter((x) => x.ls.length);
    const html = `<div class="vh">
        <div class="vh-card">
            <div class="vh-k">Level ${lv.id} · ${esc(VALLEY_STAGES[lv.stage] || '')}</div>
            <div class="vh-n">${esc(lv.name)}</div>
            <canvas id="vh-staff" class="vh-staff" aria-label="${esc(lv.solfa || '')}"></canvas>
            <div class="vh-stars">${stars5(st)}</div>
            <div class="vh-go"><button type="button" class="vh-fly" id="vh-fly"><span class="tri"></span>Fly<kbd>space</kbd></button><button type="button" class="vh-hear" id="vh-hear">▶ Hear the tune</button></div>
            <div class="vh-how"><span>👂 Listen</span><b>→</b><span>🎤 Sing</span><b>→</b><span>🐦 Land</span></div>
        </div>
        ${stages.map((x) => `<div class="vm-stage vh-levels${x.k === valleyStage ? ' on' : ''}" data-stage="${x.k}"><div class="vm">${x.ls.map(node).join('')}</div></div>`).join('')}
        <div class="vh-strip"><span class="vh-total">★ ${total} / ${VALLEY.length * 5}</span>${stages.map((x) => `<button type="button" class="vh-sg${x.k === valleyStage ? ' on' : ''}" data-sg="${x.k}" ${x.open ? '' : 'disabled'}>${x.k + 1} · ${esc(x.name)}<small class="vh-rng">levels ${x.ls[0].id}–${x.ls.at(-1).id}</small><i class="vh-bar"><i style="width:${Math.round(100 * x.got / (x.ls.length * 5))}%"></i></i></button>`).join('')}</div>
    </div>`;
    if ($('opt-valley').dataset.html !== html) {
        $('opt-valley').innerHTML = html; $('opt-valley').dataset.html = html;
        for (const b of $('opt-valley').querySelectorAll('[data-lv]')) b.onclick = () => { valleyLevel = Number(b.dataset.lv); refreshButtons(); };
        for (const b of $('opt-valley').querySelectorAll('[data-sg]')) b.onclick = () => { valleyStage = Number(b.dataset.sg); refreshButtons(); };
        $('vh-fly').onclick = () => $('btn-record').click();
        $('vh-hear').onclick = () => { const base = suggestedNote(); phrase(lv.segs.map(([a, b, n]) => ({ freq: midiToHz(base + n), ms: (b - a) * 1000 }))); };
        requestAnimationFrame(() => drawValleyStaff($('vh-staff'), lv, suggestedNote()));
    }
}
// The level's tune on a little staff: clef, key signature, the notes with their syllables.
function drawValleyStaff(cv, lv, base) {
    if (!cv) return;
    const { ctx, w, h } = setupCanvas(cv), key = fitKey(base, lv.segs.map((x) => x[2])), gap = 11;
    const ps = lv.segs.map((x) => key.pos(x[2])), mid = (Math.max(8, ...ps) + Math.min(0, ...ps)) / 2;
    const lineY = (p) => h / 2 - 8 - (p - mid) * gap / 2;
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = '#C7D8D3'; ctx.lineWidth = 1.3;
    for (let l = 0; l < 5; l++) { ctx.beginPath(); ctx.moveTo(0, lineY(l * 2)); ctx.lineTo(w, lineY(l * 2)); ctx.stroke(); }
    drawClef(ctx, key, 2, lineY, gap, '#8FA9A2');
    const sw = drawSignature(ctx, key, 2 + gap * 3.3, lineY, gap, '#8FA9A2');
    const x0 = 2 + gap * 3.3 + sw + gap * 1.5, dx = Math.min(90, (w - x0 - 16) / lv.segs.length);
    lv.segs.forEach(([, , n], i) => {
        const x = x0 + dx * (i + 0.5), nm = key.name(n);
        drawNote(ctx, x, key.pos(n), lineY, gap, '#1d3b34', nm.sign, '#C7D8D3');
        ctx.fillStyle = '#0F5C50'; ctx.font = '800 11px "Nunito Sans", system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(key.solfa(n), x, h - 8);
    });
}
// A run: one press flies level after level. A landing goes on to the next level (bonus levels
// after 8); a miss tries the same level again by itself; three misses in a row, or Stop, end the run.
function startValley(level = null, run = null) {
    if (!sdkRunning || (mode !== 'idle' && !run)) return;
    stickyCoach = null; lastActivity = Date.now();
    document.activeElement?.blur?.();
    level = level || VALLEY.find((l) => l.id === valleyLevel) || VALLEY[0];
    mode = 'valley';
    const vBase = run?.base ?? suggestedNote();
    primeOwn(level.segs.map(([, , n]) => vBase + n));
    modeInfo = { start: Date.now(), run: run || { base: vBase, flights: [], misses: 0 }, v: makeValley({ level, base: vBase, sound: tone, play: (notes) => { window.__vlHeard = 'phrase'; return phrase(notes.map((n) => ({ freq: midiToHz(n.midi), ms: n.ms }))); } }) };
    refreshButtons();
}
function tickValley(now) {
    lastActivity = now;
    const v = modeInfo.v, a = live.audio.at(-1);
    if (!a || modeInfo.next) return;
    v.feed(a.t, a.db, a.f0 || a.fq || null);
    if (v.done) finishValley(now);
}
function saveValley(v) {
    const r = v.result();
    data.valley = data.valley || { best: {}, lib: 3 };
    const before = valleyBest(r.level);
    if (!v.lv.bonus) data.valley.best[r.level] = Math.max(before, r.stars);
    (data.checks = data.checks || []).push({ kind: 'valley', at: new Date().toISOString(), ...r, base: v.base });
    store.save(data);
    dlog('[vocal-lab] valley', JSON.stringify(r));
    const nextLv = VALLEY.find((l) => l.id === r.level + 1);
    if (r.stars >= 1 && nextLv && valleyLevel === r.level) valleyLevel = nextLv.id;
    return { r, before };
}
function finishValley(now) {
    const v = modeInfo.v, run = modeInfo.run, { r, before } = saveValley(v);
    if (r.flew) run.flights.push({ ...r, name: v.lv.name, newBest: r.stars > before && before > 0 });
    if (r.stars >= 2) [523, 659, 784].forEach((f, i) => setTimeout(() => chime(f, 900, 0.08), i * 200));
    if (!r.flew) return endValleyRun(now); // nobody sang: stop here
    run.misses = r.landed ? 0 : run.misses + 1;
    if (run.misses >= 3) return endValleyRun(now);
    const next = r.landed ? levelById(v.lv.id + 1) : v.lv;
    modeInfo.next = { at: now, landed: r.landed, level: next };
    setTimeout(() => { if (mode === 'valley' && modeInfo.next) startValley(next, run); }, r.landed ? 1900 : 1600);
}
// The top bar of the game: the level, what to do now, the feathers, the note now, Hear.
const FEATHER = (lost) => `<svg viewBox="0 0 18 22" class="${lost ? 'lost' : ''}" aria-hidden="true"><path d="M9 1C15 6 14 15 9 21C4 15 3 6 9 1Z" fill="#14A38B"/><path d="M9 3V21" stroke="#fff" stroke-opacity=".7" stroke-width="1"/></svg>`;
// The game's top bar: write a part only when it changes (it is refreshed every frame).
function setBar(id, html) { const el = $(id); if (el.innerHTML !== html) el.innerHTML = html; }
function valleyBar(v, now) {
    const bar = $('gamebar'); bar.hidden = false;
    const lv = v.lv, solfa = lv.segs.map(([, , n]) => (v.key ? v.key.solfa(n) : '')).join(' ');
    setBar('gb-title', esc(lv.bonus ? lv.name : `Level ${lv.id} · ${lv.name}`));
    const sub = v.phase === 'preview' ? `Listen: ${solfa}` : v.phase === 'fly' ? `Sing: ${solfa} · then stop at the nest` : v.phase === 'land' || v.phase === 'knock' ? '' : `Your turn: sing ${solfa} on one breath, then stop at the nest`;
    setBar('gb-sub', esc(sub));
    const lost = v.zaps.length; setBar('gb-lives', [0, 1, 2].map((k) => FEATHER(k >= 3 - lost)).join(''));
    const s = v.phase === 'fly' ? v.x : 0, n = noteAtValley(lv, s), m = v.base + n, nm = v.key ? v.key.name(n).letter : midiName(m);
    setBar('gb-now', v.key ? `${esc(nm)}${Math.floor((m - (nm.includes('♯') ? 1 : nm.includes('♭') ? -1 : 0)) / 12) - 1} <small>${esc(v.key.solfa(n))}</small>` : esc(midiName(m)));
    $('gb-hear').disabled = !(v.phase === 'ready' || v.phase === 'find' || v.phase === 'preview');
}
const CARD_VIEWS = ['note', 'song', 'dandelion', 'sail', 'slide', 'calm'];
let camBadSince = null;
// The breathing games' top bar: the exercise and what to do now (the big words stay on the sky).
function breathBar() {
    $('gamebar').hidden = false;
    setBar('gb-title', esc($('ex-title').textContent));
    setBar('gb-sub', esc(mode === 'calming' ? 'Follow the kite with your breath' : 'Breathe with the bird'));
    setBar('gb-lives', '');
}
// Long Flight's top bar (layout B, like Bird Valley): the task, the rings, the note you sing now, Hear.
const RING_ICON = '<svg viewBox="0 0 16 24" aria-hidden="true"><ellipse cx="8" cy="12" rx="5" ry="10" fill="none" stroke="#F2B33D" stroke-width="3.5"/></svg>';
function noteBar(now) {
    const L = modeInfo.live; if (!L) return;
    $('gamebar').hidden = false;
    const task = noteTask === 'swell' ? 'Swell' : noteTask === 'one' ? 'One note' : 'Free flight';
    setBar('gb-title', `Long Flight · ${task}`);
    const singing = mode === 'singing' || mode === 'recovering';
    const sub = mode === 'armed' ? (noteTask === 'swell' ? 'Breathe in, then one note: soft → loud → soft' : `Breathe in to pull the sling, then sing one long ${vowel()}`)
        : mode === 'recovering' ? 'Nice. Breathe normally for a moment…'
        : singing ? (L.lostAt != null ? 'Off the rings now: end the note, or find it again' : noteTask === 'swell' ? 'Grow louder, then softer: follow the hill' : `Even and easy: the goal is ${GOAL_S} s`) : 'Sing when you are ready';
    setBar('gb-sub', esc(sub));
    setBar('gb-lives', `<span class="gb-rings">${RING_ICON}<b>${singing ? L.rings || 0 : 0}</b></span>`);
    $('gb-lives').setAttribute('aria-label', 'Rings');
    const head = live.audio.at(-1), f = head && now - head.t < 300 ? head.f0 ?? head.fq : null;
    setBar('gb-now', f ? esc(midiName(Math.round(hzToMidi(f)))) : '—');
    $('gb-hear').disabled = noteTask === 'free' || mode === 'singing';
}
// Song Forest's top bar: the song, the berries picked (icon and number only), the note you sing now.
const BERRY_ICON = '<svg viewBox="0 0 20 22" aria-hidden="true"><circle cx="10" cy="13" r="7" fill="#D1497F"/><circle cx="7.5" cy="10.5" r="2" fill="#fff" opacity=".55"/><path d="M10 6q1-4 5-4" stroke="#2F8F6B" stroke-width="2" fill="none" stroke-linecap="round"/></svg>';
function songBar(now) {
    const mi = modeInfo, f = mi.follow;
    $('gamebar').hidden = false;
    setBar('gb-title', `Song Forest · ${esc(data.lastSongTitle || 'Free flight')}`);
    const head = live.audio.at(-1), f0 = head && now - head.t < 300 ? head.f0 ?? head.fq : null;
    setBar('gb-sub', esc(f ? 'Sing each berry’s note' : 'Sing the way you normally would'));
    setBar('gb-lives', f ? `<span class="gb-rings">${BERRY_ICON}<b>${f.got.length}</b></span>` : '');
    $('gb-lives').setAttribute('aria-label', 'Berries picked');
    setBar('gb-now', f0 ? esc(midiName(Math.round(hzToMidi(f0)))) : '—');
    $('gb-hear').disabled = true;
}
function noteHear() { $('hear-note').click(); }
const noteAtValley = (lv, s) => { for (const [a, b, n] of lv.segs) if (s >= a && s < b) return n; return lv.segs.at(-1)[2]; };
function valleyHear() { const v = modeInfo?.v; if (mode === 'valley' && v && !modeInfo.next) v.hear(Date.now()); }
function valleyCue(v, now) {
    valleyBar(v, now);
    const nx = modeInfo.next;
    if (nx) return bigCue(nx.landed ? 'In the nest!' : 'Missed: again!', nx.landed ? `next: ${nx.level.bonus ? nx.level.name : `level ${nx.level.id}, ${nx.level.name}`}` : 'same level, take your time', nx.landed ? 'belly' : '');
    if (v.phase === 'preview') return bigCue('Listen…', 'the ghost bird flies the tune', '');
    if (v.phase === 'ready') return bigCue('Your turn', 'start on the first note, a long “ah”: higher voice, higher bird', '');
    if (v.phase === 'find') return Math.abs(v.off ?? 9) <= 1.0 ? bigCue('That’s it, hold it…', 'the bird takes off', 'belly') : bigCue(v.off < 0 ? 'A little higher…' : 'A little lower…', 'slide until the bird glows gold, then it flies', '');
    if (v.phase === 'fly') return bigCue('', '', '');
    if (v.phase === 'land') return bigCue(v.landed ? 'In the nest!' : 'Missed the nest', '', v.landed ? 'belly' : '');
    if (v.phase === 'knock') return bigCue('Bzz! Out of feathers', 'the bird is fine: try again', '');
}
function endValleyRun(now) {
    modeInfo.v?.stop?.();
    const run = modeInfo.run;
    if (run && modeInfo.v?.lastVoice != null) run.heard = true; // a voice was heard, it just did not find the first note
    bigCue(null);
    mode = 'idle'; lastActivity = now;
    const fl = run?.flights || [];
    if (!fl.length) {
        showResult('valley', `<div class="vr"><div class="vr-h">The bird did not take off</div><div class="vr-l">${run?.heard ? 'Hear the tune again, then start on its first note with a long “ah”.' : 'We did not hear you: check the microphone and sing a clear “ah”.'}</div>`
            + '<div class="vh-go"><button type="button" class="vh-fly" id="vr-next"><span class="tri"></span>Again<kbd>space</kbd></button><button type="button" class="vh-hear" id="vr-levels">Levels</button></div></div>');
        $('vr-next').onclick = () => $('btn-record').click();
        $('vr-levels').onclick = () => { clearResult(); refreshButtons(); };
        refreshButtons(); return;
    }
    // The result card (owner's design: stars on top, one line of praise or one tip, the flights lit one by one).
    const nests = fl.filter((f) => f.landed), last = fl.at(-1), stars = nests.length ? Math.round(nests.reduce((x, f) => x + f.stars, 0) / nests.length) : 0;
    const early = last.flew && !last.landed && !last.knocked && last.sec < levelById(last.level).segs.at(-1)[1] - 0.8;
    const head = last.landed ? (nests.length > 1 ? `${nests.length} nests in a row` : 'In the nest!') : last.knocked ? 'Out of feathers' : 'Almost';
    const line = last.landed && last.stars >= 4 ? 'Right on the notes.'
        : last.landed && last.offCents != null && Math.abs(last.offCents) > 30 ? (last.offCents > 0 ? 'You sang a little high: aim a touch lower.' : 'You sang a little low: aim a touch higher.')
        : last.landed ? 'In the nest. Next time hold each note a little steadier.'
        : last.knocked ? 'Listen once more, then move to each new note before you hold it.'
        : early ? 'Keep the last note going until the bird reaches the nest.'
        : last.flew ? 'End on do, the note you started on: the nest is there.'
        : 'Try again.';
    const nextLv = last.landed ? levelById(last.level + 1) : levelById(last.level);
    showResult('valley', `<div class="vr">
        ${starsHtml(stars, 5)}
        <div class="vr-h">${head}</div><div class="vr-l">${esc(line)}</div>
        <div class="vr-rows">${fl.map((f, k) => `<div class="vr-row" style="--d:${0.25 + k * 0.18}s"><span>${esc(levelById(f.level).bonus ? f.name : `Level ${f.level} · ${f.name}`)}</span>`
            + `<span class="vr-r">${f.landed ? `<span class="vh-st">${'★'.repeat(f.stars)}<i>${'★'.repeat(5 - f.stars)}</i></span>` : f.knocked ? 'out of feathers' : 'missed the nest'}${f.newBest ? ' <b class="vr-rec">Record!</b>' : ''}</span></div>`).join('')}</div>
        <div class="vh-go"><button type="button" class="vh-fly" id="vr-next"><span class="tri"></span>${last.landed ? `Next: ${esc(nextLv.bonus ? nextLv.name : `level ${nextLv.id}`)}` : 'Again'}<kbd>space</kbd></button><button type="button" class="vh-hear" id="vr-levels">Levels</button></div>
    </div>`);
    $('vr-next').onclick = () => $('btn-record').click();
    $('vr-levels').onclick = () => { clearResult(); refreshButtons(); };
    refreshButtons();
}

// ---------------------------------------------------------------- the bird's check-up
function startCheckup() {
    if (!sdkRunning || mode !== 'idle') return;
    stickyCoach = null; lastActivity = Date.now();
    document.activeElement?.blur?.();
    mode = 'checkup';
    modeInfo = { start: Date.now(), cu: makeCheckup({ base: Math.max(50, Math.min(64, suggestedNote())), sound: tone, scale: window.__vlGameScale || 1 }) };
    refreshButtons();
}
function tickCheckup(now) {
    lastActivity = now;
    const cu = modeInfo.cu, a = live.audio.at(-1);
    if (!a) return;
    cu.feed(a.t, a.db, a.f0 || a.fq || null);
    if (config.fake) { const ans = cu.fakeAnswer(); if (ans) cu.answer(ans); }
    if (cu.done && now - cu.phaseStart > 1200) finishCheckup(now);
}
function finishCheckup(now) {
    const r = modeInfo.cu.result();
    (data.checkups = data.checkups || []).push({ at: new Date().toISOString(), ...r });
    store.save(data);
    dlog('[vocal-lab] check-up', JSON.stringify({ hear: Math.round(r.hear.threshold || 0), match: r.match.map((m) => m.cents), move: r.move.map((m) => m.errs?.map((e) => e.err)) }));
    bigCue(null);
    mode = 'idle'; lastActivity = now;
    [523, 659, 784].forEach((f, i) => setTimeout(() => chime(f, 900, 0.08), i * 200));
    const pp = passport(data);
    // Silence through both singing parts: say so first; a passport of dashes looks like a bug.
    const sungNone = r.match.every((m) => m.cents == null) && r.move.every((m) => !m.errs);
    if (sungNone) {
        showResult('checkup', '<div class="r-head"><div class="r-big">We heard no singing in this check-up</div><div class="r-sub muted">The listening part was saved; Match and Move need your voice.</div></div>'
            + '<div class="r-tip"><b>Tip:</b> check that the microphone is on (Settings → microphone, or the level bar moves when you say “ah”), then sing each note back right after you hear it.</div>');
        refreshButtons();
        return;
    }
    showResult('checkup', `<div class="r-head"><div class="r-big">Your vocal passport is ready</div><div class="r-sub muted">Bird’s check-up · ${whenText(Date.now())}</div></div>`
        + passportHtml(pp, true) + (pp.habits.length ? `<div class="r-line"><b>Habits to work on:</b> ${pp.habits.map((x) => esc(x.title.toLowerCase())).join(' · ')}</div>` : '')
        + '<div class="r-tip">The whole passport, your habits and what goes with your best notes are on <button class="link" id="open-me">My voice</button>.</div>');
    $('open-me').onclick = () => go('me');
    refreshButtons();
}

// ---------------------------------------------------------------- My voice: passport, habits, map
const SKILLS = [
    ['hear', 'Hear', 'Hear the difference between two notes', 'checkup'],
    ['match', 'Match', 'Sing back a note you hear', 'checkup'],
    ['move', 'Move', 'Step from note to note', 'checkup'],
    ['hold', 'Hold', 'Keep a long note in tune', 'note'],
    ['breath', 'Breath', 'Enough air to the end of a phrase', 'song'],
];
function levelDots(l) { return `<span class="lv" aria-label="${l == null ? 'not measured yet' : LEVELS[l]}">${[0, 1, 2, 3].map((k) => `<i class="${l != null && k <= l ? 'on' : ''}"></i>`).join('')}</span>`; }
function passportHtml(pp, compact = false) {
    const prev = (data.checkups || []).length >= 2 ? passport({ ...data, checkups: data.checkups.slice(0, -1) }) : null;
    return `<div class="pass">${SKILLS.map(([k, name, what, goTo]) => {
        const s = pp.skills[k], p = prev?.skills[k];
        const delta = s.level != null && p?.level != null && s.level !== p.level ? `<span class="pass-d ${s.level > p.level ? 'up' : 'down'}">${s.level > p.level ? '▲' : '▼'} since last time</span>` : '';
        return `<div class="pass-row"><span class="pass-k">${name}</span>${levelDots(s.level)}<span class="pass-w">${s.word || '—'}</span>${delta}`
            + `<span class="pass-t muted">${s.level != null ? esc(s.text) : `${esc(what)}: <button class="link" data-me-go="${goTo}">${esc(s.need)}</button>`}</span></div>`;
    }).join('')}</div>${compact ? '' : ''}`;
}
function wireMeGo(root) { for (const b of root.querySelectorAll('[data-me-go]')) b.onclick = () => go(b.dataset.meGo); }
const EXP_FOR = { calm: 'calm', deep: 'belly' };
function renderMe() {
    const pp = passport(data), cu = (data.checkups || []).at(-1);
    $('me-passport').innerHTML = `<div class="card-title">${icon('target')}<span>Vocal passport</span></div>`
        + `<div class="muted small">${cu ? `Check-up ${whenText(cu.at)}${cu.sample ? ' (sample)' : ''} · long notes and songs up to now${data.checkups.some((c) => c.sample) || data.attempts.some((x) => x.sample) ? ', sample history included' : ''}` : 'From your long notes and songs. The check-up adds hearing, matching and moving.'}</div>`
        + passportHtml(pp)
        + `<div class="me-act"><button class="primary small-btn" data-me-go="checkup">${cu ? 'Check-up again' : 'Do the check-up'} · 4 min</button></div>`;
    $('me-habits').innerHTML = `<div class="card-title">${icon('breath')}<span>Habits Jazzper noticed</span></div>`
        + (pp.habits.length ? pp.habits.map((h) => `<div class="habit"><b>${esc(h.title)}</b> <span class="muted">· ${esc(h.evidence)}</span><div class="habit-tip">${esc(h.tip)} <button class="link" data-me-go="${h.go}">Practise →</button></div></div>`).join('')
            : '<div class="muted">No repeated habit yet. A habit needs several notes that show it, never one bad take. Sing a few Long Flights and do the check-up.</div>')
        + '<div class="muted small">Patterns in your practice, not a diagnosis.</div>';
    renderMap();
    renderOwnVoice();
    renderCoach();
    for (const id of ['me-passport', 'me-habits', 'me-map', 'me-voice', 'me-coach']) wireMeGo($(id));
}
function renderMap() {
    const m = bodyMap(data), f = m.findings || [];
    const zone = (z) => { const fs = f.filter((x) => x.zone === z); return fs.some((x) => x.verdict === 'helps') ? 'helps' : fs.some((x) => x.verdict === 'hurts') ? 'hurts' : fs.some((x) => x.verdict?.startsWith('maybe')) ? 'maybe' : fs.some((x) => x.verdict === 'none') ? 'none' : 'unknown'; };
    const hearL = passport(data).skills.hear.level;
    const body = `<svg class="body-map" viewBox="0 0 200 260" role="img" aria-label="Body and voice map">
        <path class="bm-body" d="M100 18c16 0 26 12 26 28s-10 30-26 30-26-14-26-30 10-28 26-28zM86 80h28l4 16c22 4 40 14 46 34l14 70h-24l-10-52-6 104H62l-6-104-10 52H22l14-70c6-20 24-30 46-34z"/>
        <circle class="bm-z ${hearL == null ? 'unknown' : hearL >= 2 ? 'helps' : 'maybe'}" cx="126" cy="46" r="9"><title>Ears: hearing</title></circle>
        <circle class="bm-z ${zone('throat')}" cx="100" cy="88" r="9"><title>Voice: warm-up</title></circle>
        <ellipse class="bm-z ${zone('chest')}" cx="100" cy="126" rx="30" ry="18"><title>Chest: breath</title></ellipse>
        <circle class="bm-z ${zone('heart')}" cx="116" cy="124" r="8"><title>Heart: pulse, heart rhythm (HRV) and calm</title></circle>
        <circle class="bm-z ${zone('skin')}" cx="34" cy="196" r="8"><title>Skin: calm or excited (EDA)</title></circle>
        <ellipse class="bm-z unknown" cx="100" cy="172" rx="26" ry="15"><title>Belly: test it with an experiment</title></ellipse>
        </svg>`;
    const word = { helps: 'goes with better notes', hurts: 'goes with shorter notes', maybe: 'maybe helps', 'maybe-not': 'maybe hurts', none: 'no clear link', unknown: 'not enough data' };
    const rows = f.map((x) => `<div class="map-row ${x.verdict}"><i class="bm-dot ${x.verdict.replace('-not', '')}"></i><div><b>${esc(x.name)}</b> <span class="map-v">${word[x.verdict]}</span><div class="muted">${esc(x.text)}</div>`
        + (x.exp && x.verdict !== 'unknown' ? `<button class="link" data-exp="${EXP_FOR[x.exp] || x.exp}">Test it with an experiment →</button>` : '') + '</div></div>').join('');
    const exps = (data.experiments || []).filter((e) => e.done).slice(-3).map((e) => {
        const atts = expAttempts(e), cmp = compareConditions(atts.filter((a) => a.exp.cond === 'A').map((a) => a.result.phraseS), atts.filter((a) => a.exp.cond === 'B').map((a) => a.result.phraseS));
        return `<div class="map-row exp"><i class="bm-dot ${cmp.ok && cmp.clear ? (cmp.diff > 0 ? 'helps' : 'hurts') : 'none'}"></i><div><b>Tested: ${esc(e.title)}</b><div class="muted">${cmp.ok ? `${esc(e.labels.A)}: ${fmt(cmp.meanA)} s · ${esc(e.labels.B)}: ${fmt(cmp.meanB)} s${cmp.clear ? ' · a clear difference' : ' · no clear difference'}` : 'not enough notes'}</div></div></div>`;
    }).join('');
    const bellyDone = (data.experiments || []).some((e) => e.done && e.preset === 'belly');
    const bellyRow = bellyDone ? '' : '<div class="map-row unknown"><i class="bm-dot unknown"></i><div><b>Belly breath or chest breath</b> <span class="map-v">test it</span><div class="muted">The camera sees both; an experiment shows which one goes with your longer notes.</div><button class="link" data-exp="belly">Test it with an experiment →</button></div></div>';
    $('me-map').innerHTML = `<div class="card-title">${icon('heart')}<span>Body &amp; voice map</span></div>`
        + `<div class="map-wrap">${body}<div class="map-list">${m.need ? `<div class="muted">${m.need} more long note${m.need > 1 ? 's' : ''} with the camera on, and the map starts to fill in.</div>` : rows}${bellyRow}${exps}`
        + `<div class="muted small">Your notes compared with your own notes on similar pitches. A pattern is not a cause: an experiment (A and B in random order) tells you what really helps you.</div></div></div>`;
    for (const b of $('me-map').querySelectorAll('[data-exp]')) b.onclick = () => { go('exp'); const r = document.querySelector(`input[name=exp-preset][value=${b.dataset.exp}]`); if (r) { r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); } };
}
// ---------------------------------------------------------------- the coach
// A plan from the singer's own numbers: offline rules always, Claude's deeper look on request.
// Claude gets only the digest shown under "What is sent", after the singer agrees once.
let coachClaude = false, coachLocal = false, coachTrace = false, coachBusy = false, coachShowSend = null, coachErr = '', coachNote = '', coachProgress = '';
window.vocalLab.coachStatus?.().then((s) => { coachClaude = !!s?.claude; coachLocal = !!s?.local; coachTrace = !!s?.trace; if (view === 'me') renderCoach(); }).catch(() => {});
window.vocalLab.onCoachProgress?.((m) => { coachProgress = m; if (coachBusy && view === 'me') renderCoach(); });
function keepPlan(plan, source, model) {
    const M = METRICS[plan.focus.metric];
    (data.coach = data.coach || []).push({ at: new Date().toISOString(), source, model: model || undefined, plan, baseline: M.get(data) });
    data.coach = data.coach.slice(-12);
    store.save(data);
}
const EX_ICON = { note: 'note', song: 'music', calm: 'leaf', dandelion: 'sprout', sail: 'breath', slide: 'slope', valley: 'wave', checkup: 'target', belly: 'breath' };
// Which family an exercise belongs to: the tile colour (voice, breath, ear, song).
const EX_KIND = { note: 'voice', slide: 'voice', valley: 'voice', song: 'song', checkup: 'ear', calm: 'breath', dandelion: 'breath', sail: 'breath', belly: 'breath' };
// A trend for the focus number: line, soft area, the last value as a dot; lower-is-better metrics draw "up" as better too.
function sparkSvg(vals, verdict, big = false) {
    if (vals.length < 2) return '';
    const W = big ? 300 : 96, H = big ? 70 : 28, P = big ? 6 : 4, lo = Math.min(...vals), hi = Math.max(...vals), k = hi > lo ? (H - 2 * P) / (hi - lo) : 0;
    const pts = vals.map((v, i) => [P + i * (W - 2 * P) / (vals.length - 1), hi > lo ? P + (hi - v) * k : H / 2]);
    const [x, y] = pts.at(-1), line = pts.map((q) => q.map((n) => n.toFixed(1)).join(',')).join(' ');
    return `<svg class="co-spark ${verdict || ''}${big ? ' big' : ''}" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true">`
        + (big ? `<polygon points="${P},${H} ${line} ${x.toFixed(1)},${H}"/>` : '') + `<polyline points="${line}"/><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${big ? 4.5 : 3.2}"/></svg>`;
}
// A small ring: how the plan's minutes split between voice, breath, ear and song.
function mixRing(sessions) {
    const by = {}; let all = 0;
    for (const s of sessions) for (const x of s.exercises) { const k = EX_KIND[x.exercise] || 'voice'; by[k] = (by[k] || 0) + x.minutes; all += x.minutes; }
    if (!all) return '';
    const R = 15, C = 2 * Math.PI * R; let off = 0;
    const arcs = ['voice', 'breath', 'ear', 'song'].filter((k) => by[k]).map((k) => { const len = C * by[k] / all, a = `<circle class="k-${k}" cx="20" cy="20" r="${R}" stroke-dasharray="${len.toFixed(2)} ${(C - len).toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}"/>`; off += len; return a; }).join('');
    const legend = ['voice', 'breath', 'ear', 'song'].filter((k) => by[k]).map((k) => `<span class="co-lg"><i class="k-${k}"></i>${({ voice: 'voice', breath: 'breath', ear: 'ear', song: 'song' })[k]} ${by[k]}′</span>`).join('');
    return `<span class="co-mix"><svg viewBox="0 0 40 40" width="40" height="40" aria-hidden="true"><g transform="rotate(-90 20 20)">${arcs}</g><text x="20" y="24.5">${all}′</text></svg><span class="co-lgs">${legend}</span></span>`;
}
// The number a callout shows: a measured one with a unit ("2.2 s", "35 cents", "40%") before a bare count ("10 vs 10 notes").
function patNumber(t) {
    const all = [...String(t || '').matchAll(/[+−-]?\d+(?:[.,]\d+)?(?:\s*(?:→|->|to)\s*[−-]?\d+(?:[.,]\d+)?)?\s*(?:%|cents?\b|seconds?\b|s\b|bpm\b)/g)].map((m) => m[0].trim().replace(/\s+to\s+/, ' → '));
    return (all.at(-1) || keyNumber(t)).replace(/\s*seconds?$/, ' s');
}
// An icon for a pattern, from what it talks about.
function patIcon(t) {
    const s = String(t).toLowerCase();
    return /breath|air|inhal|belly|chest/.test(s) ? 'breath' : /pulse|heart|calm|hrv/.test(s) ? 'heart' : /wobble|shak/.test(s) ? 'wave' : /warm/.test(s) ? 'sprout' : /song|phrase/.test(s) ? 'music' : /hear|ear/.test(s) ? 'eye' : /note|pitch|cent|tune|flat|sharp/.test(s) ? 'note' : /day|week|time|often|break/.test(s) ? 'clock' : 'sparkle';
}
function byLine(entry) {
    if (entry.source === 'claude') return 'AI coach · Claude, with tools';
    if (entry.source === 'agent') return `AI coach · ${esc(shortModel(entry.model) || 'local model')}, on this computer`;
    return 'Jazzper’s own rules';
}
function planHtml(entry, reviewLine) {
    const p = entry.plan, M = METRICS[p.focus.metric];
    const r = review(data, entry), now = M.get(data), lowGood = M.better === 'down';
    const dir = r && r.verdict !== 'too-early' ? r.verdict : '';
    const arrow = dir === 'better' ? (lowGood ? 'down' : 'up') : dir === 'worse' ? (lowGood ? 'up' : 'down') : 'same';
    const head = firstSentence(p.summary), rest = p.summary.slice(head.length).trim();
    const rv = p.review || reviewLine;
    // 1. The glance: one focus, its number now, its trend, and whether the last plan moved it.
    const badge = dir ? `<span class="co-v ${dir}" title="${esc(rv || '')}">${icon(arrow)}<span>last plan</span> ${r.before} → ${r.after} ${esc(M.unit)}</span>`
        : `<span class="co-v" title="${esc(rv || 'Jazzper checks this number again after your next sessions.')}">${icon('clock')}measuring</span>`;
    const hero = `<div class="co-hero ${dir}"><div class="co-hl"><span class="co-k">Focus</span><b class="co-hn">${esc(M.name)}</b>`
        + `<div class="co-big">${now != null ? `${now}<small>${esc(M.unit)}</small>` : '—<small>no number yet</small>'}</div>${badge}</div>`
        + `<div class="co-hc" title="${esc(p.focus.reason || '')}">${sparkSvg(trail(data, p.focus.metric), dir, true) || `<div class="co-nochart"><span class="co-bird">${mascot('')}</span><span>Your trend line grows here after a few more takes.</span></div>`}`
        + `<div class="co-hint">${lowGood ? 'lower is better' : 'higher is better'}</div></div></div>`;
    // 2. The sessions as picture tiles: width = minutes, colour = voice / breath / ear / song; the how-to is one hover away.
    const sessions = p.sessions.map((s, i) => {
        const total = s.exercises.reduce((t, x) => t + x.minutes, 0);
        const tiles = s.exercises.map((x) => `<button class="co-tile k-${EX_KIND[x.exercise] || 'voice'}" data-me-go="${x.exercise}" style="flex-grow:${x.minutes}" title="${esc(EX_NAME[x.exercise] + (x.how ? ': ' + x.how : ''))}">`
            + `<span class="co-ti">${icon(EX_ICON[x.exercise] || 'note')}</span><b>${x.minutes}′</b><span class="co-tn">${esc(EX_NAME[x.exercise])}</span></button>`).join('');
        return `<div class="co-s"><div class="co-sh"><span class="co-sn">${i + 1}</span><span class="co-st co-cl1" title="${esc(s.title)}">${esc(s.title)}</span><span class="co-tot">${total}′</span></div><div class="co-tiles">${tiles}</div></div>`;
    }).join('');
    // 3. What stands out: an icon and the number; the sentence behind it opens on a click.
    const pat = (x) => { const n = patNumber(x.evidence) || patNumber(x.why);
        return `<details class="co-pat"><summary><span class="co-pi">${icon(patIcon(x.title + ' ' + (x.evidence || '')))}</span>${n ? `<span class="co-num">${esc(n)}</span>` : ''}<span class="co-pt co-cl2">${esc(x.title)}</span></summary>`
            + `${x.evidence ? `<div>${esc(x.evidence)}</div>` : ''}${x.why ? `<div class="muted">${esc(x.why)}</div>` : ''}</details>`; };
    const pats = p.patterns.length ? `<div class="co-k">What stands out</div><div class="co-pats">${p.patterns.slice(0, 3).map(pat).join('')}</div>` : '';
    const ex = p.experiment.preset !== 'none' ? `<button class="co-exp" data-exp="${p.experiment.preset}" title="${esc(p.experiment.why || '')}">${icon('flask')}<span><b>Test it</b> ${esc(EXP_SHORT[p.experiment.preset] || 'an A/B experiment')}</span><span class="co-go">→</span></button>` : '';
    return `<div class="co-sum" title="${esc(p.summary)}">${esc(head)}</div>${hero}`
        + `<div class="co-k co-kr"><span>Your next sessions</span>${mixRing(p.sessions)}</div><div class="co-ss">${sessions}</div>`
        + `<div class="co-row">${pats ? `<div class="co-rowp">${pats}</div>` : ''}${ex}</div>`
        + (rest || rv ? `<!--rest-->${esc([rv, rest].filter(Boolean).join(' '))}<!--/rest-->` : '');
}
const EXP_SHORT = { calm: 'calm down first: longer notes?', belly: 'belly or chest breath?', noscreen: 'eyes off the screen?', ownvoice: 'your own voice as the guide?' };
function renderCoach() {
    const el = $('me-coach'), last = (data.coach || []).at(-1);
    const r = last ? review(data, last) : null;
    const busyTxt = coachProgress ? coachProgress[0].toUpperCase() + coachProgress.slice(1) + '…' : 'Looking…';
    const btn = (id, label) => `<button class="small-btn" id="${id}" ${coachBusy ? 'disabled' : ''}>${coachBusy ? busyTxt : label}</button>`;
    const buttons = (coachLocal ? btn('co-local', 'Ask the coach agent (on this computer)') : '') + (coachClaude ? ' ' + btn('co-claude', 'Ask Claude for a deeper look') : '');
    const send = coachShowSend ? (() => {
        const claude = coachShowSend === 'claude';
        return `<div class="co-send"><b>${claude ? 'Send these numbers to Claude?' : 'Let the coach agent read your numbers?'}</b>`
            + `<div class="muted">${claude ? 'Only the numbers below go to Anthropic’s API, and only the ones the agent asks for through its tools: skill levels, habits, map links, results of long notes, breathing tests and calm-downs, and your practice counts. No audio, no video, no name.'
                : 'The agent runs on this computer. It reads only the numbers below through read-only tools; nothing leaves the computer.'} Before the plan is shown, Jazzper checks every number in it against these tools’ answers.</div>`
            + `<details><summary>What the agent can read</summary><pre class="co-pre">${esc(JSON.stringify(digest(data), null, 1))}</pre></details>`
            + (coachTrace ? `<label class="check"><input type="checkbox" id="co-trace" ${data.coachTrace ? 'checked' : ''}> Also send anonymous timings and token counts of this run to the developer (Sentry): model name, steps, tool names, seconds. Never audio, video, signals or your numbers.</label>` : '')
            + `<div class="me-act"><button class="primary small-btn" id="co-yes">${claude ? 'Send and make my plan' : 'Make my plan'}</button> <button class="small-btn" id="co-no">Not now</button></div></div>`;
    })() : '';
    let plan = last ? planHtml(last, r && r.verdict !== 'too-early' ? reviewText(r) : '') : '', rest = '';
    plan = plan.replace(/<!--rest-->([\s\S]*)<!--\/rest-->/, (_, t) => { rest = t; return ''; });
    const meta = [rest ? `<div><b>The coach’s note:</b> ${rest}</div>` : '', coachNote ? `<div>${esc(coachNote)}</div>` : '',
        data.coachConsent ? '<div>You agreed to let the coach agent read your numbers (and Claude, if you used it). <button class="link" id="co-forget">Stop sending</button></div>' : '',
        '<div>Jazzper checks every number in a plan against your own records before showing it.</div>'].join('');
    el.innerHTML = `<div class="co-top"><div class="card-title">${icon('sparkle')}<span>Your coach</span></div>${last ? `<span class="co-by">${byLine(last)} · ${whenText(last.at)}</span>` : ''}</div>`
        + (last ? plan : `<div class="co-empty"><span class="co-bird">${mascot('')}</span><div class="muted">Jazzper reads your passport, habits, map and experiments and makes a plan for your next sessions. Later it checks whether the plan helped and changes it.</div></div>`)
        + `<div class="me-act co-btns"><button class="primary small-btn" id="co-make">${last ? 'New plan' : 'Make my plan'}</button> ${buttons}</div>${send}`
        + (coachErr ? `<div class="co-err">${esc(coachErr)} Jazzper’s own plan works without it.</div>` : '')
        + `<details class="co-meta"${coachNote ? ' open' : ''}><summary>A coach for practice, not a doctor or a teacher’s verdict · how this plan was made</summary>${meta}</details>`;
    wireMeGo(el);
    for (const b of el.querySelectorAll('[data-exp]')) b.onclick = () => { go('exp'); const x = document.querySelector(`input[name=exp-preset][value=${b.dataset.exp}]`); if (x) { x.checked = true; x.dispatchEvent(new Event('change', { bubbles: true })); } };
    $('co-make').onclick = () => { coachErr = ''; coachNote = ''; keepPlan(offlineCoach(digest(data)), 'jazzper'); renderCoach(); };
    const ask = (which) => () => { if (data.coachConsent?.[which]) askAgent(which); else { coachShowSend = which; renderCoach(); } };
    if ($('co-local')) $('co-local').onclick = ask('local');
    if ($('co-claude')) $('co-claude').onclick = ask('claude');
    if ($('co-yes')) $('co-yes').onclick = () => {
        const which = coachShowSend;
        data.coachConsent = { ...(typeof data.coachConsent === 'object' ? data.coachConsent : {}), [which]: new Date().toISOString() };
        if ($('co-trace')) data.coachTrace = $('co-trace').checked;
        store.save(data); coachShowSend = null; askAgent(which);
    };
    if ($('co-no')) $('co-no').onclick = () => { coachShowSend = null; renderCoach(); };
    if ($('co-forget')) $('co-forget').onclick = () => { delete data.coachConsent; delete data.coachTrace; store.save(data); renderCoach(); };
}
async function askAgent(which) {
    coachBusy = true; coachErr = ''; coachNote = ''; coachProgress = ''; renderCoach();
    let res;
    try { res = await window.vocalLab.coachAsk(digest(data), extractNumbers(data), { backend: which, trace: !!data.coachTrace && coachTrace }); } catch { res = { ok: false, error: 'Could not reach the coach agent.' }; }
    coachBusy = false;
    if (res?.ok && res.plan) {
        keepPlan(res.plan, res.fellBack ? 'jazzper' : res.source, res.model);
        if (res.fellBack) coachErr = res.failure === 'verifier' ? 'The agent’s plan did not pass the number check twice, so Jazzper’s own plan is shown.' : 'The agent stopped before it finished.';
        else if (res.run) coachNote = `The agent looked at ${res.run.tools.length} things (${[...new Set(res.run.tools)].map((t) => t.replace(/^get_|_/g, (m) => (m === '_' ? ' ' : ''))).join(', ')}) in ${Math.round(res.run.ms / 1000)} s${res.run.rejected ? '; the number check sent one draft back' : ''}.`;
    } else coachErr = res?.error || 'No answer.';
    if (view === 'me') renderCoach();
}
// ---------------------------------------------------------------- sing like yourself
let ownNotes = new Map(); // MIDI -> { midi, at, score, cents, sec }
const ownUrl = new Map();
async function loadOwn() { try { ownNotes = new Map(((await window.vocalLab.voiceList?.()) || []).map((n) => [n.midi, n])); } catch { ownNotes = new Map(); } if (view === 'me') renderOwnVoice(); }
function nearestOwn(midi) { let best = null; for (const m of ownNotes.keys()) if (Math.abs(m - midi) <= 3 && (best == null || Math.abs(m - midi) < Math.abs(best - midi))) best = m; return best; }
async function playOwn(midi, ms, exact = false) {
    const m = exact ? midi : nearestOwn(midi);
    if (m == null) return false;
    let u = ownUrl.get(m);
    if (!u) { const b = await window.vocalLab.voiceRead(m); if (!b) return false; u = URL.createObjectURL(new Blob([b], { type: 'audio/wav' })); ownUrl.set(m, u); }
    const a = new Audio(u);
    a.preservesPitch = false; a.playbackRate = ownRate(midi, m, ownNotes.get(m)?.cents); // a nearby note: your voice, a little higher or lower
    a.play().catch(() => {});
    if (ms) setTimeout(() => { a.pause(); }, ms);
    return true;
}
// Loads your kept notes for these pitches ahead, so a quick run of notes plays on time.
async function primeOwn(midis) {
    if (!data.ownVoice?.on) return;
    for (const m of new Set(midis.map(nearestOwn).filter((x) => x != null))) {
        if (ownUrl.has(m)) continue;
        try { const b = await window.vocalLab.voiceRead(m); if (b) ownUrl.set(m, URL.createObjectURL(new Blob([b], { type: 'audio/wav' }))); } catch { /* a tone then */ }
    }
}
// Song Forest: the first notes of the song, moved to where you sing comfortably.
async function hearSongStart() {
    const mel = melodyFor({ title: $('prep-song').value.trim() });
    if (!mel || !mel.notes.length) return;
    const t0 = mel.notes[0].t, first = mel.notes.filter((n) => n.t - t0 < 5).slice(0, 7);
    const shift = startShift(mel.notes, voiceCentre(data).midi); // the same key the berries start in
    await primeOwn(first.map((n) => n.midi + shift));
    let own = 0;
    first.forEach((n) => setTimeout(() => { if (hearNote(n.midi + shift, Math.min(900, Math.max(250, n.d * 1000))) === 'own') own++; }, (n.t - t0) * 1000));
    const end = (first.at(-1).t - t0) * 1000 + 400;
    const kn = keyName(writtenKey(mel.notes), shift);
    setTimeout(() => { $('song-hear-st').textContent = (own ? `in your own voice (${own} of ${first.length} notes)` : `in ${kn}, your key`) + ' · or sing it in any key'; }, end);
}
// The start note: your own voice where you have one within 3 semitones, else a tone.
function hearNote(midi, ms) {
    if (data.ownVoice?.on && nearestOwn(midi) != null) { playOwn(midi, ms); return (window.__vlHeard = 'own'); }
    tone(midiToHz(midi), ms); return (window.__vlHeard = 'tone');
}
async function keepOwn(att) {
    const r = att.result;
    if (!data.ownVoice?.on || !goodModel(r) || !window.vocalLab.voiceSave) return false;
    const old = ownNotes.get(r.targetMidi), score = modelScore(r);
    if (old && old.score >= score) return false;
    try {
        const take = await takeBlob(att.id);
        const wav = take && await noteClip(take, r.onset, r.pitch.inTuneS);
        if (!wav || !(await window.vocalLab.voiceSave(r.targetMidi, wav, { score, cents: r.pitch.centsFromTarget, sec: r.pitch.inTuneS }))) return false;
    } catch (e) { dlog('[vocal-lab] own voice', e?.message); return false; }
    const u = ownUrl.get(r.targetMidi); if (u) { URL.revokeObjectURL(u); ownUrl.delete(r.targetMidi); }
    await loadOwn();
    dlog('[vocal-lab] own voice kept', r.targetMidi, score.toFixed(2));
    return true;
}
function ownLine(html) { const res = $('result'); if (!res || !shown || !res.innerHTML) return null; /* hidden for a moment while listening for the next note is fine */ let el = res.querySelector('.own-line'); if (!el) { el = document.createElement('div'); el.className = 'r-line own-line'; res.appendChild(el); } el.innerHTML = html; return el; }
async function ownAfterNote(att) {
    const r = att.result;
    if (exp || !goodModel(r)) return;
    const name = midiName(r.targetMidi);
    if (data.ownVoice?.on) { if (await keepOwn(att) && selectedId === att.id) ownLine(`${icon('play')} Kept as your own <b>${name}</b>: you will hear it as the start note. <button class="link" data-own-play="${r.targetMidi}">Listen</button>`); }
    else if (!data.ownVoice?.asked) {
        const el = ownLine(`${icon('play')} A lovely steady <b>${name}</b>. Keep your best notes as your own model to sing along with? <button class="mini" id="own-yes">Keep my best notes</button> <button class="link" id="own-no">No thanks</button><div class="muted small">People copy their own voice more accurately than a tone or another singer. The sound stays on this computer; delete it any time in My voice.</div>`);
        if (!el) return;
        $('own-yes').onclick = async () => { data.ownVoice = { on: true, at: new Date().toISOString(), asked: true }; store.save(data); ownLine('Keeping it…'); ownLine((await keepOwn(att)) ? `${icon('play')} Kept as your own <b>${name}</b>. From now on Jazzper keeps your best take of each note.` : 'Turned on: your next good note is kept.'); };
        $('own-no').onclick = () => { data.ownVoice = { on: false, asked: true }; store.save(data); el.remove(); };
    }
    for (const b of document.querySelectorAll('[data-own-play]')) b.onclick = () => playOwn(Number(b.dataset.ownPlay), 0, true);
}
function renderOwnVoice() {
    const on = !!data.ownVoice?.on, ns = [...ownNotes.values()].sort((a, b) => a.midi - b.midi);
    $('me-voice').innerHTML = `<div class="card-title">${icon('play')}<span>Sing like yourself</span></div>`
        + '<div class="muted">Your own best notes as the model: the start note in Long Flight is played in your voice. People copy their own voice more accurately than a tone or another singer, especially when pitch is hard for them.</div>'
        + (on ? (ns.length ? `<div class="own-notes">${ns.map((n) => `<span class="own-chip"><button class="own-p" data-own-play="${n.midi}" aria-label="Play ${midiName(n.midi)}">▶ ${midiName(n.midi)}</button><span class="muted">${fmt(n.sec, 1)} s · ${whenText(n.at)}</span><button class="own-x" data-own-del="${n.midi}" aria-label="Delete ${midiName(n.midi)}">×</button></span>`).join('')}</div>`
            : '<div class="r-line">On. Sing a steady Long Flight on a note and it is kept here.</div>')
            + `<div class="me-act"><button class="link" data-me-go="exp" id="own-exp">Test it: own voice or a tone? →</button> · <button class="link" id="own-off">Turn off and delete</button></div>`
            : '<div class="me-act"><button class="primary small-btn" id="own-on">Keep my best notes</button> <span class="muted small">The sound stays on this computer only.</span></div>');
    for (const b of $('me-voice').querySelectorAll('[data-own-play]')) b.onclick = () => playOwn(Number(b.dataset.ownPlay), 0, true);
    for (const b of $('me-voice').querySelectorAll('[data-own-del]')) b.onclick = async () => { await window.vocalLab.voiceDelete(Number(b.dataset.ownDel)); await loadOwn(); renderOwnVoice(); };
    if ($('own-on')) $('own-on').onclick = () => { data.ownVoice = { on: true, at: new Date().toISOString(), asked: true }; store.save(data); renderOwnVoice(); };
    if ($('own-off')) $('own-off').onclick = async () => { data.ownVoice = { on: false, asked: true }; store.save(data); await window.vocalLab.voiceDelete(null); await loadOwn(); renderOwnVoice(); };
    if ($('own-exp')) $('own-exp').onclick = () => { go('exp'); const r = document.querySelector('input[name=exp-preset][value=ownvoice]'); if (r) { r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); } };
}
function finishCalm(now) {
    const sn = modeInfo.snaps;
    sn.after = calmSnap(now);
    const sum = calmSummary(sn.before, sn.after);
    const pth = modeInfo.path.n > 50 ? +(modeInfo.path.in / modeInfo.path.n).toFixed(2) : undefined; // share of the slow part on the cloud path
    keepStop(modeInfo.takeId);
    (data.checks = data.checks || []).push({ kind: 'calm', id: modeInfo.takeId, at: new Date().toISOString(), snaps: sn, result: sum, feelBefore: calmFeel ?? undefined, path: pth, pace: modeInfo.pace?.info });
    calmFeel = null;
    data.lastCalmAt = now;
    store.save(data);
    dlog('[vocal-lab] calm-down', JSON.stringify({ snaps: sn, sum }));
    window.__vlCalmPhase = null;
    bigCue(null);
    mode = 'idle'; lastActivity = now;
    [523, 659, 784].forEach((f, i) => setTimeout(() => chime(f, 1200, 0.08), i * 220));
    renderCalm(sn, sum, data.checks.at(-1));
    stickyCoach = { text: 'Done. A long note right after a calm-down often feels easier.', cls: 'go' };
    refreshButtons();
}
// "How do you feel?" before and after the calm-down: one tap, no numbers; works without the camera.
const FEEL = [['😣', 'tense'], ['😐', 'okay'], ['😌', 'calm']];
let calmFeel = null;
const feelButtons = (sel) => FEEL.map(([e, w], i) => `<button class="feel-b${sel === i ? ' on' : ''}" data-f="${i}"><span>${e}</span>${w}</button>`).join('');
const feelAsk = (check) => (check ? `<span class="feel-q">And how do you feel now?</span>${feelButtons(check.feelAfter)}` : '');
function feelLine(c) {
    const b = c.feelBefore != null ? FEEL[c.feelBefore] : null, a = c.feelAfter != null ? FEEL[c.feelAfter] : null;
    if (b && a) return `${icon('heart')} You felt <b>${b[0]} ${b[1]}</b> at the start and <b>${a[0]} ${a[1]}</b> now${c.feelAfter > c.feelBefore ? ' ✓' : ''}.`;
    return a ? `${icon('heart')} You feel <b>${a[0]} ${a[1]}</b> now.` : '';
}
function wireFeel(check) {
    for (const b of document.querySelectorAll('#feel-after .feel-b')) b.onclick = () => {
        check.feelAfter = Number(b.dataset.f); store.save(data);
        $('feel-after').innerHTML = feelLine(check);
    };
}
function renderCalm(sn, sum, check) {
    const f = (x, d = 0) => fmt(x, d);
    const pb = sn.before?.pulse, pa = sn.after?.pulse, d = pb != null && pa != null ? Math.round(pb - pa) : null;
    const brB = sn.before?.br, brD = sn.during?.br;
    // Lower / about the same / higher, from before to after (10 % either way counts as the same).
    const dir = (b0, a0, lowerIs) => (b0 == null || a0 == null ? null : a0 < b0 * 0.9 ? lowerIs[0] : a0 > b0 * 1.1 ? lowerIs[2] : lowerIs[1]);
    const hrv = dir(sn.before?.rmssd, sn.after?.rmssd, ['less relaxed', 'about the same', 'more relaxed']);
    const tension = dir(sn.before?.baevsky, sn.after?.baevsky, ['lower', 'about the same', 'higher']);
    const skin = dir(sn.before?.eda, sn.after?.eda, ['calmer', 'about the same', 'more active']);
    const arrow = (k) => icon(k, 'arrow');
    const rows = [
        d != null ? `<div class="ba">${icon('heart')}<span class="ba-k">Pulse</span>${arrow(d >= 2 ? 'down' : d <= -2 ? 'up' : 'same')}<span>${d >= 2 ? `<b>${d} beats lower</b> than at the start` : d <= -2 ? `${-d} beats higher than at the start` : 'about the same as at the start'}</span></div>` : '',
        brB != null && brD != null ? `<div class="ba">${icon('breath')}<span class="ba-k">Breathing</span>${arrow(brD < brB - 1 ? 'down' : brD > brB + 1 ? 'up' : 'same')}<span>${brD < brB - 1 ? `slowed from ${f(brB)} to ${f(brD)} breaths a minute with the circle` : 'about the same pace as at the start'}</span></div>` : '',
    ].filter(Boolean);
    const feel = check?.feelBefore != null || check?.feelAfter != null ? feelLine(check) : '';
    showResult('calm', [
        check?.path != null ? starsHtml(pathStars(check.path), 5) : '',
        `<div class="r-head"><div class="r-big">${icon('leaf', 'big-ic')}${sum.settled ? 'Calmer than at the start ✓' : 'About the same as at the start'}</div><div class="r-sub muted">Calm down · ${whenText(check?.at || Date.now())}</div></div>`,
        check?.path != null ? `<div class="r-line">On the cloud path <b>${Math.round(100 * check.path)} %</b> of the slow part${check.pace?.from ? ` · the path slowed from your own ${Math.round(check.pace.from)} to ${Math.round(check.pace.to)} breaths a minute` : ''}</div>` : '',
        rows.length ? `<div class="ba-list">${rows.join('')}</div>` : '<div class="r-line muted">The camera could not follow your pulse well enough this time: not enough data.</div>',
        sum.settled ? '' : '<div class="r-line muted">That is fine before singing: a little alertness helps, and the body varies from day to day.</div>',
        `<div id="feel-after" class="feel">${feel || feelAsk(check)}</div>`,
        `<div class="r-tip"><b>Next:</b> sing a long note or your song while you are settled. ${check?.id ? takeBtn(check.id) : ''}</div>`,
    ].join(''), [
        '<div class="tiles">',
        stat('Pulse', d == null ? ND : Math.abs(d) < 2 ? 'about the same' : d > 0 ? 'lower' : 'higher', d == null ? '' : `${f(pb)} → ${f(pa)} beats a minute`, d == null, 'heart'),
        stat('Breathing with the circle', brD == null ? ND : Math.abs(brD - 6) <= 2 ? 'followed it ✓' : brD > 8 ? 'faster than the circle' : 'slower than the circle', brD == null ? '' : `about ${f(brD)} breaths a minute (the circle: 6)`, brD == null, 'breath'),
        stat('Heart rhythm', hrv ?? ND, hrv ? 'from heart-rate variability, compared with your start' : 'the camera was not sure yet', !hrv, 'wave'),
        stat('Tension', tension ?? ND, tension ? 'from the same heartbeat pattern' : '', !tension, 'leaf'),
        stat('Skin response', skin ?? ND, skin ? 'a camera estimate, compared with your start' : '', !skin, 'sparkle'),
        '</div>',
        `<div class="muted small">${sum.calm} of ${sum.measured} signs point to a calmer state. A practice aid, not a medical measurement: everything is compared only with your own start.</div>`,
    ].join(''));
    wireFeel(check); wireTakeBtn();
}

// ---------------------------------------------------------------- personal experiments
// A/B within one session: blocks of notes in random order (e.g. A B B A), each block after its
// condition (slow breathing vs quiet rest, belly vs chest breath, or the singer's own A/B).
// Result: difference in note length etc. with a bootstrap range, in plain words.
const EXP_PRESETS = {
    calm: { title: 'Does slow breathing before singing help my notes?', A: 'after slow breathing', B: 'after quiet rest',
        prep: { A: 'pace', B: 'rest' } },
    belly: { title: 'Belly breath or chest breath before the note?', A: 'with a belly breath', B: 'with a chest breath',
        prep: { A: 'cue', B: 'cue' }, cue: { A: 'Breathe in with your BELLY (chest stays still), then sing.', B: 'Breathe in with your CHEST (belly stays still), then sing.' } },
    noscreen: { title: 'Can I hold the note without looking at the screen?', A: 'watching the screen', B: 'eyes closed',
        prep: { A: 'cue', B: 'cue' }, cue: { A: 'Watch the screen while you sing.', B: 'Close your eyes (or look away) and sing. The screen stays blank for this block.' } },
    ownvoice: { title: 'Does my own voice as the start note help?', A: 'start note in my own voice', B: 'start note as a tone',
        prep: { A: 'cue', B: 'cue' }, cue: { A: 'You hear the start note in your own voice. Then sing it.', B: 'You hear the start note as a tone. Then sing it.' } },
    custom: { title: 'My own question', A: 'A', B: 'B', prep: { A: 'manual', B: 'manual' } },
};
const EXP_BLOCKS = 4, EXP_NOTES_PER_BLOCK = 2;
let exp = null; // the running experiment (also kept in data.experiments)
let selectedExpId = null;

function openExpDialog() {
    if (!sdkRunning || mode !== 'idle' || exp) return;
    go('exp');
}
function startExperiment(key, labels) {
    const pr = EXP_PRESETS[key];
    exp = {
        id: `e${Date.now()}`, n: nextNo(data.experiments), preset: key, createdAt: new Date().toISOString(),
        title: key === 'custom' ? `${labels.A} vs ${labels.B}` : pr.title,
        labels: key === 'custom' ? labels : { A: pr.A, B: pr.B },
        plan: blockPlan(EXP_BLOCKS), notesPerBlock: EXP_NOTES_PER_BLOCK, block: 0, noteInBlock: 0, attemptIds: [], done: false,
        calibAt: data.calib?.at,
    };
    if (key === 'ownvoice') exp.target = nearestOwn(suggestedNote()) ?? suggestedNote();
    (data.experiments = data.experiments || []).push(exp);
    store.save(data);
    beginExpBlock();
}
const expCond = () => exp.plan[exp.block];
const expPrep = () => EXP_PRESETS[exp.preset].prep[expCond()];
function beginExpBlock() {
    exp.noteInBlock = 0;
    const kind = expPrep(), now = Date.now();
    lastActivity = now;
    if (kind === 'pace' || kind === 'rest') {
        mode = 'expPrep';
        modeInfo = { kind, phaseStart: now, step: null };
        beep(660, 200);
    } else {
        mode = 'idle';
        exp.waitManual = kind === 'manual';
        expReadyCoach();
    }
    refreshButtons();
}
function expHead() { return `Experiment · block ${exp.block + 1} of ${exp.plan.length} · ${expCond()}: ${exp.labels[expCond()]}`; }
function expReadyCoach() {
    const c = expCond(), cue = EXP_PRESETS[exp.preset].cue?.[c];
    const text = exp.waitManual
        ? `${expHead()}. Get into this condition now, then press space.`
        : `${expHead()} · note ${exp.noteInBlock + 1} of ${exp.notesPerBlock}. ${cue ? cue + ' ' : ''}Press space, breathe in, sing one long “ah”.`;
    stickyCoach = { text, cls: 'go' };
    if (standing) bigCue(`${c} · NOTE ${exp.noteInBlock + 1} OF ${exp.notesPerBlock}`, cue || exp.labels[c], c === 'A' ? 'belly' : 'chest');
    refreshButtons();
}
function tickExpPrep(now) {
    lastActivity = now;
    const el = now - modeInfo.phaseStart, sec = (ms) => Math.max(0, Math.ceil(ms / 1000)), dur = cm('paceMs');
    if (modeInfo.kind === 'pace') {
        const cyc = cm('inMs') + cm('outMs'), inCycle = el % cyc, breathIn = inCycle < cm('inMs');
        const step = `${Math.floor(el / cyc)}-${breathIn}`;
        if (step !== modeInfo.step) { modeInfo.step = step; beep(breathIn ? 880 : 520, 160); }
        setCoach(`${expHead()} · breathe with the circle… ${sec(dur - el)} s`, 'breathe');
        pacer(breathIn ? inCycle / cm('inMs') : 1 - (inCycle - cm('inMs')) / cm('outMs'));
        if (breathIn) bigCue('Breathe in…', 'slowly, through the nose', 'belly', true);
        else bigCue('Breathe out…', 'long and gentle', 'chest', true);
    } else {
        setCoach(`${expHead()} · sit quietly and breathe as usual… ${sec(dur - el)} s`, 'breathe');
        bigCue('Just sit and breathe', `Quietly, as usual · ${sec(dur - el)} s`, '');
    }
    if (el >= dur) {
        bigCue(null); beep(660, 300);
        mode = 'idle';
        expReadyCoach();
    }
}
function expAfterNote(att) {
    if (!exp || !att.exp || att.exp.id !== exp.id) return;
    if (!att.result.ok) { expReadyCoach(); return; } // no note found: same note again
    exp.attemptIds.push(att.id);
    exp.noteInBlock++;
    if (exp.noteInBlock >= exp.notesPerBlock) {
        exp.block++;
        if (exp.block >= exp.plan.length) { finishExperiment(false); return; }
        store.save(data);
        beginExpBlock();
        return;
    }
    store.save(data);
    expReadyCoach();
}
function finishExperiment(cancelled) {
    const e = exp;
    e.done = !cancelled; e.cancelled = cancelled || undefined; delete e.waitManual;
    exp = null;
    if (mode === 'expPrep') mode = 'idle';
    stickyCoach = { text: cancelled ? 'Experiment stopped. The notes so far are kept.' : 'Experiment done ✓', cls: cancelled ? '' : 'go' };
    bigCue(null);
    store.save(data);
    selectedExpId = e.id; selectedId = null; selectedSongId = null;
    renderAttempts();
    renderExperiment(e);
    refreshButtons();
}
const expById = (id) => (data.experiments || []).find((x) => x.id === id) || null;
const expAttempts = (e) => data.attempts.filter((a) => a.exp?.id === e.id && a.result.ok);

function renderExpList() {
    const list = $('exps'), es = data.experiments || [];
    $('exps-title').hidden = false;
    list.innerHTML = es.length ? '' : '<div class="muted empty">No experiments yet.</div>';
    for (const e of es) {
        const atts = expAttempts(e);
        const cmp = compareConditions(atts.filter((a) => a.exp.cond === 'A').map((a) => a.result.phraseS), atts.filter((a) => a.exp.cond === 'B').map((a) => a.result.phraseS));
        const d = document.createElement('div');
        d.className = 'att' + (e.id === selectedExpId ? ' sel' : '');
        d.style.setProperty('--c', '#E07B2A');
        d.innerHTML = `<span class="t">⚗ ${e.preset === 'custom' ? `${e.labels.A} vs ${e.labels.B}` : e.title}</span><span class="muted">${whenText(e.createdAt)}</span>`
            + `<span class="m">${atts.length} notes${e.done ? '' : e === exp ? ' · running' : ' · stopped'}${cmp.ok ? (cmp.clear ? ' · clear difference' : ' · no clear difference') : ''}</span>`;
        d.onclick = () => openItem('exp', e);
        list.prepend(d);
    }
}

function renderExperiment(e) {
    const atts = expAttempts(e);
    const A = atts.filter((a) => a.exp.cond === 'A'), B = atts.filter((a) => a.exp.cond === 'B');
    const LA = e.labels.A, LB = e.labels.B;
    const say = (l) => (e.preset === 'custom' ? `with “${l}”` : l);
    // minDiff: smallest difference worth calling a difference (below it, "about the same").
    const metric = (name, get, unit, better, d = 1, minDiff = 0, word = null) => {
        const c = compareConditions(A.map(get), B.map(get));
        if (c.ok) c.clear = c.clear && Math.abs(c.diff) >= minDiff;
        const sg = (x) => (Math.abs(x) < 0.5 * 10 ** -d ? '0' : `${x < 0 ? '−' : ''}${fmt(Math.abs(x), d)}`);
        if (!c.ok) return { name, row: `<tr><td>${name}</td><td colspan="4">${ND}</td></tr>`, c };
        const verdictWord = !c.clear ? 'no clear difference'
            : `${better === 'neutral' ? (c.diff > 0 ? 'bigger' : 'smaller') : (c.diff > 0) === (better === 'higher') ? 'better' : 'worse'} with A`;
        const cell = (m, n) => `${word ? word(m) : `${fmt(m, d)}${unit}`} <span class="muted">· ${n} notes</span>`;
        const diffCell = word ? '' : `${c.diff > 0 && sg(c.diff) !== '0' ? '+' : ''}${sg(c.diff)}${unit} <span class="muted">(between ${sg(c.lo)} and ${sg(c.hi)})</span>`;
        return { name, c, row: `<tr><td>${name}</td><td>${cell(c.meanA, c.nA)}</td><td>${cell(c.meanB, c.nB)}</td>`
            + `<td>${diffCell}</td><td>${c.clear ? `<b>${verdictWord}</b>` : `<span class="muted">${verdictWord}</span>`}</td></tr>` };
    };
    const rows = [
        metric('Note held', (a) => a.result.phraseS, ' s', 'higher', 1, 0.3),
        metric('Time before the pitch drifted', (a) => a.result.pitch ? (a.result.pitch.driftAtS ?? a.result.phraseS) : NaN, ' s', 'higher', 1, 0.3),
        metric('Steadiness', (a) => a.result.pitch?.wobbleCents ?? NaN, '', 'lower', 0, 3, steadyWord),
        metric('Breath before the note', (a) => (measuredInhale(a) ? a.result.breath.prepDepthX : NaN), '', 'neutral', 1, 0.2, breathSize),
    ];
    const len = rows[0].c;
    let main;
    if (!len.ok) main = `<div class="verdict warn"><b>Not enough notes to compare yet</b> (${len.nA} with A, ${len.nB} with B; at least 2 each).</div>`;
    else if (len.clear) main = `<div class="r-line"><b>${say(LA)[0].toUpperCase() + say(LA).slice(1)}, your notes lasted ${fmt(Math.abs(len.diff))} s ${len.diff > 0 ? 'longer' : 'shorter'} on average</b> than ${say(LB)}: <b class="ok-text">a clear difference ✓</b></div>`
        + '<div class="r-tip"><b>Next:</b> run it once more on another day. If it shows up again, it really works for you.</div>';
    else main = `<div class="r-line">${say(LA)[0].toUpperCase() + say(LA).slice(1)}, your notes lasted ${fmt(Math.abs(len.diff))} s ${len.diff >= 0 ? 'longer' : 'shorter'} on average than ${say(LB)}: <b>too small to tell yet</b>.</div>`
        + '<div class="r-tip"><b>Next:</b> try another round, on another day. A real difference shows up again.</div>';
    showResult('exp', `<div class="r-head"><div class="r-big small">${e.title}</div><div class="r-sub muted">Experiment ${no(e)} · ${whenText(e.createdAt)}${e.done ? '' : ' · stopped early'}</div></div>${main}`, [
        `<div class="muted song-sub">A = ${LA} · B = ${LB} · block order ${e.plan.join(' ')}</div>`,
        `<table class="phrases"><tr><th></th><th>A: ${LA}</th><th>B: ${LB}</th><th>A − B (range)</th><th></th></tr>${rows.map((r) => r.row).join('')}</table>`,
        '<details class="cam-details"><summary>How this is worked out</summary>Blocks of notes ran in random order, so tiredness or warming up over the session '
            + 'does not favour one condition. Each cell: the average and the number of notes. The “between” range is a 90 % bootstrap interval: '
            + 'the notes of each condition are resampled 4000 times; if the range stays on one side of zero, the difference is called clear. '
            + 'It is about you, today, and does not say why.</details>',
    ].join(''));
}

// ---------------------------------------------------------------- song mode
// Sing a verse; it is split into phrases at the pauses, and each phrase gets the breath before
// it, its length, tuning on held notes and whether it ended out of air.
const SONG_SILENCE_END_MS = 8000, SONG_MAX_MS = 180000;
let selectedSongId = null;
function startSong() {
    if (!sdkRunning || mode !== 'idle') return;
    if (!data.calib) return;
    const t = $('prep-song').value.trim();
    if (!shown) data.lastSongTitle = t || undefined; // the get-ready field names this song
    stickyCoach = null; lastActivity = Date.now();
    selectedId = null; selectedSongId = null;
    document.activeElement?.blur?.(); // Enter/space must not "click" a focused button while singing
    mode = 'song';
    data.songTakeN = (data.songTakeN || 0) + 1; // the streak's two modes take turns from take to take
    modeInfo = { start: Date.now(), voicedAny: false, lastVoiced: null, marks: [], breaths: [], sung: [], streakMode: data.songTakeN % 2 ? 'grow' : 'tint' };
    // Song Forest: the song's notes become berries that wait for you (see makeFollower).
    const mel = data.lastSongTitle && melodyFor({ title: data.lastSongTitle });
    // They start in a key that suits this singer (voiceCentre); the first held note then sets the key.
    if (mel && mel.notes.length >= 4) {
        const c = voiceCentre(data), shift = startShift(mel.notes, c.midi);
        modeInfo.follow = makeFollower(mel.notes.map((n) => ({ t: n.t, midi: n.midi })), { shift });
        modeInfo.wkey = writtenKey(mel.notes); modeInfo.keyFrom = c.from;
        modeInfo.songMid = mel.notes.map((n) => n.midi + shift).sort((a, b) => a - b)[mel.notes.length >> 1];
        modeInfo.popsSeen = 0; modeInfo.pops = [];
    } else modeInfo.follow = null;
    hop = null;
    recStart(micStream);
    beep(880, 150);
    if (standing) bigCue('SING YOUR VERSE', 'Press space when you finish', '');
    refreshButtons();
}
const SONG_DEAF_MS = 900;
const savedTakes = new Map(); // take id -> its saved file ("Save my takes")
const takeBtn = (id) => window.vocalLab?.takesOpen ? `<button class="mini ghost" data-take="${id}"${savedTakes.has(id) ? '' : ' hidden'}>Open the recording</button>` : '';
function wireTakeBtn() { for (const b of document.querySelectorAll('[data-take]')) b.onclick = () => window.vocalLab.takesOpen(savedTakes.get(b.dataset.take)); }
function tickSong(now, voiced) {
    lastActivity = now;
    // Singing has started only after 0.5 s of voice (gaps under 0.2 s allowed). A single voiced
    // blip, e.g. the start beep picked up by the mic, must not arm the 8 s silence stop
    // (live: five songs ended by themselves this way before any singing).
    // The start beep (880 Hz, 150 ms) and its echo must not count as the first note: it would set the song's key (seen live: A5).
    if (modeInfo.follow) { const f0 = voiced && now - modeInfo.start > SONG_DEAF_MS ? live.audio.at(-1)?.f0 : null; modeInfo.follow.feed(now, f0 ? hzToMidi(f0) : null); }
    if (voiced && now - modeInfo.start > SONG_DEAF_MS) {
        // A new phrase (voice after a pause of 0.35 s or more): remember the breath just taken.
        if (modeInfo.lastVoiced == null || now - modeInfo.lastVoiced > 350) modeInfo.breaths.push({ t: now, x: cameraState(now).ready ? gaugeValue(now) : null });
        const f0 = live.audio.at(-1)?.f0;
        if (f0) { modeInfo.sung.push(hzToMidi(f0)); modeInfo.firstOnset = modeInfo.firstOnset ?? now; }
        if (modeInfo.lastVoiced == null || now - modeInfo.lastVoiced > 200) modeInfo.runFrom = now;
        modeInfo.lastVoiced = now;
        if (now - modeInfo.runFrom >= 500) modeInfo.voicedAny = true;
    }
    const el = Math.round((now - modeInfo.start) / 1000);
    const quiet = modeInfo.voicedAny ? now - modeInfo.lastVoiced : 0;
    const clock = `${Math.floor(el / 60)}:${String(el % 60).padStart(2, '0')}`;
    // One calm line that keeps its place: a title, the time, and how to finish.
    setCoach(modeInfo.voicedAny ? 'Sing your verse' : 'Breathe in and start singing', 'go',
        quiet > 3000 ? `${clock} · stay quiet to finish: ${Math.ceil((SONG_SILENCE_END_MS - quiet) / 1000)} s · or press space`
            : `${clock} · breathe where you normally would · space to finish`);
    if ((modeInfo.voicedAny && quiet > SONG_SILENCE_END_MS) || now - modeInfo.start > SONG_MAX_MS) finishSong();
}
function finishSong() {
    const end = Date.now(), t0 = modeInfo.start - 9000;
    const song = {
        id: `s${end}`,
        n: nextNo(data.songs),
        createdAt: new Date().toISOString(),
        audio: slice(live.audio, t0, end).map((p) => ({ t: p.t, f0: p.f0 && +p.f0.toFixed(2), db: +p.db.toFixed(1) })),
        chest: slice(live.chest, t0, end),
        abdomen: slice(live.abdomen, t0, end),
        valid: framingLog(t0, end),
        conf: slice(live.br, t0, end).map((p) => ({ t: p.t, c: +(+p.c).toFixed(1) })),
        afterCalm: data.lastCalmAt != null && end - data.lastCalmAt < 10 * 60000 ? true : undefined,
        marks: modeInfo.marks.length ? modeInfo.marks : undefined,
    };
    if (data.calib) song.calib = { tidalAmp: data.calib.tidalAmp, sign: data.calib.sign, at: data.calib.at };
    if (data.lastSongTitle) song.title = data.lastSongTitle; // the same song again, until renamed
    reanalyseSong(song);
    (data.songs = data.songs || []).push(song);
    recStop(song.id);
    store.save(data);
    mode = 'idle'; lastActivity = end;
    if (standing) bigCue(`SONG ${song.n} DONE`, song.result.ok ? `${song.result.phrases.length} phrases · see the screen` : 'No singing found', '');
    selectedSongId = song.id; selectedId = null;
    renderAttempts();
    renderSong(song);
    const bsg = bestSongOf(song), r0 = song.result;
    if (r0.ok && bsg && r0.cleanN / r0.phrases.length > bsg.result.cleanN / bsg.result.phrases.length + 1e-9) celebrate('Your best yet!', `${r0.cleanN} of ${r0.phrases.length} phrases clean to the end`);
    else if (r0.ok && r0.phrases.length >= 3 && r0.cleanN === r0.phrases.length && !bsg && (!berriesOf(r0) || berriesOf(r0).got >= 0.9 * berriesOf(r0).all)) celebrate('Every phrase clean!', `${r0.cleanN} of ${r0.phrases.length} to the end`);
    refreshButtons();
}
// ---- Song Forest: pick a song before singing. A songbook tune brings its notes (berries on the
// way); your own song can bring them as a MIDI file; a free flight has none.
let songPick = 'free', prepMel = false, picksKey = '';
const pickOf = (title) => (!title ? 'free' : SONGS.find((x) => songKey(x.title) === songKey(title))?.id || 'own');
// Stars for a song: phrases clean to the end and, with notes, berries picked (right notes).
function berriesOf(r) {
    if (!r?.ok || !r.ref?.ok) return null;
    const all = r.phrases.flatMap((p) => p.refNotes || []);
    // Out of the whole melody, as the live counter shows it: notes not sung at all are berries not picked.
    return all.length ? { got: all.filter((x) => x.verdict !== 'wrong').length, all: Math.max(all.length, r.ref.span || 0), whole: r.ref.total } : null;
}
function songStars(sg) {
    const r = sg?.result;
    if (!r?.ok) return 0;
    const clean = r.cleanN / r.phrases.length, b = berriesOf(r);
    const score = b ? 0.5 * clean + 0.5 * (b.got / b.all) : clean;
    return score >= 0.95 ? 5 : score >= 0.8 ? 4 : score >= 0.6 ? 3 : score >= 0.35 ? 2 : score >= 0.15 ? 1 : 0;
}
function bestStarsFor(title) {
    const xs = (data.songs || []).filter((x) => x.result.ok && songKey(x.title) === songKey(title));
    return xs.length ? Math.max(...xs.map(songStars)) : null;
}
function renderSongPicks() {
    const own = songPick === 'own', m = own && data.melodies?.[songKey($('prep-song').value)];
    const key = `${songPick}|${(data.songs || []).length}|${m ? m.file : ''}`;
    $('own-song').hidden = !own;
    $('song-hear').hidden = !melodyFor({ title: $('prep-song').value.trim() });
    $('prep-mel-st').textContent = !own ? '' : m ? `notes: ${m.file}` : 'optional: then Jazzper knows the right notes';
    if (key === picksKey) return;
    picksKey = key;
    const st = (title) => { const n = bestStarsFor(title); return n == null ? '<span>new</span>' : `<span class="sp-st">${starsText(n)}</span>`; };
    $('song-picks').innerHTML = SONGS.map((x) => `<button type="button" class="song-pick${songPick === x.id ? ' on' : ''}" role="radio" aria-checked="${songPick === x.id}" data-pick="${x.id}"><b>${esc(x.title)}</b><span>${esc(x.part)}</span>${st(x.title)}</button>`).join('')
        + `<button type="button" class="song-pick other${own ? ' on' : ''}" role="radio" aria-checked="${own}" data-pick="own"><b>My own song</b><span>its name, and its notes if you have them</span></button>`
        + `<button type="button" class="song-pick other${songPick === 'free' ? ' on' : ''}" role="radio" aria-checked="${songPick === 'free'}" data-pick="free"><b>Free flight</b><span>no notes: phrases and breath only</span></button>`;
    for (const b of $('song-picks').querySelectorAll('.song-pick')) b.onclick = () => {
        songPick = b.dataset.pick;
        const sb = SONGS.find((x) => x.id === songPick);
        if (sb) {
            $('prep-song').value = sb.title;
            const k = songKey(sb.title), cur = data.melodies?.[k];
            if (!cur || cur.songbook) { (data.melodies = data.melodies || {})[k] = asMelody(sb); store.save(data); }
        } else if (songPick === 'free') $('prep-song').value = '';
        else if (pickOf($('prep-song').value) !== 'own') $('prep-song').value = '';
        picksKey = ''; b.blur(); refreshButtons();
    };
}
const songById = (id) => (data.songs || []).find((x) => x.id === id) || null;

function renderSongs() {
    const list = $('songs'), songs = data.songs || [];
    $('songs-title').hidden = false;
    list.innerHTML = songs.length ? '' : '<div class="muted empty">No songs yet.</div>';
    for (const sg of songs) {
        const r = sg.result, d = document.createElement('div');
        d.className = 'att' + (sg.id === selectedSongId ? ' sel' : '');
        d.style.setProperty('--c', '#6150D0');
        d.innerHTML = `<span class="t">♪ ${sg.title ? esc(sg.title) : `Song ${no(sg)}`}</span><span class="muted">${whenText(sg.createdAt)}</span>`
            + `<span class="m">${r.ok ? `clean to the end ${r.cleanN} of ${r.phrases.length} · ${fmt(r.durS, 0)} s` : r.reason}</span>`;
        d.onclick = () => openItem('song', sg);
        list.prepend(d);
    }
}

// ---- song name, optional reference melody (MIDI), best performance of the same song
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const songKey = (t) => (t || '').trim().toLowerCase();
function melodyFor(sg) {
    const m = sg.title && data.melodies?.[songKey(sg.title)];
    const tr = m && m.tracks[m.track];
    return tr ? { notes: monophonic(tr.notes.map(([t, d, midi]) => ({ t, d, midi }))) } : null;
}
function reanalyseSong(sg) { sg.result = analyseSong(sg, sg.calib, melodyFor(sg)); }
function reanalyseTitle(key) { for (const x of data.songs || []) if (songKey(x.title) === key) reanalyseSong(x); }
// Your best earlier performance of the same song: most phrases clean to the end (share), then
// fewest out of air.
function bestSongOf(sg) {
    if (!sg.title) return null;
    const before = (data.songs || []).slice(0, data.songs.indexOf(sg)).filter((x) => x.result.ok && songKey(x.title) === songKey(sg.title));
    const score = (x) => x.result.cleanN / x.result.phrases.length - 0.001 * x.result.outOfAir.length;
    return before.length ? before.reduce((a, b) => (score(b) > score(a) ? b : a)) : null;
}
async function loadMelodyFile(file) {
    // From Get ready (your own song): the notes are kept under the name you typed, or the file's name.
    if (prepMel) {
        prepMel = false;
        if (!$('prep-song').value.trim()) $('prep-song').value = file.name.replace(/\.midi?$/i, '').slice(0, 60);
    }
    const sg = selectedSongId && songById(selectedSongId);
    const title = sg?.title || (view === 'song' && stepNow() === 'prepare' ? $('prep-song').value.trim() : '');
    if (!title) return;
    let parsed;
    try { parsed = parseMidi(new Uint8Array(await file.arrayBuffer())); } catch { showError(`${file.name} is not a MIDI file (.mid).`); return; }
    const tracks = parsed.tracks.filter((t) => t.notes.length >= 8);
    if (!tracks.length) { showError(`${file.name} has no melody: no track with 8 or more notes.`); return; }
    showError('');
    (data.melodies = data.melodies || {})[songKey(title)] = {
        file: file.name, track: Math.max(0, pickMelodyTrack(tracks)),
        tracks: tracks.map((t) => ({ name: t.name, notes: t.notes.map((n) => [+n.t.toFixed(3), +n.d.toFixed(3), n.midi]) })),
    };
    reanalyseTitle(songKey(title));
    store.save(data);
    renderSongs();
    if (sg) renderSong(sg); else { picksKey = ''; refreshButtons(); }
}

function songTools(sg) {
    const names = [...new Set((data.songs || []).map((x) => x.title).filter(Boolean))];
    const m = sg.title && data.melodies?.[songKey(sg.title)], r = sg.result;
    let mel;
    if (!sg.title) mel = '<span class="muted">Name it to compare with your best time, and to add its melody.</span>';
    else if (!m) mel = '<button class="mini" id="mel-load">Add the melody (MIDI file)…</button> <span class="muted">optional: then wrong notes are found too</span>';
    else {
        const st = !r.ref ? '' : r.ref.ok
            ? `${r.ref.matched} notes matched${r.ref.shift || r.ref.octave ? ` · you sang ${describeShift(r.ref.shift + 12 * r.ref.octave)} than the file` : ''}`
                // Lines matched one by one fit almost any melody (checked on real singing against 14 other
                // songs), so a wrong file cannot be ruled out: say so instead of sounding sure.
                + (r.ref.mode === 'phrase by phrase' ? ' · <span class="warn-text">matched line by line, so Jazzper can’t be sure this is the right melody: check that the wrong notes make sense</span>' : '')
            : `<span class="warn-text">not matched: ${r.ref.why}</span>`;
        mel = `Melody: <b>${esc(m.file)}</b> <select id="mel-track" title="Which part of the file is the sung melody">${m.tracks.map((t, k) => `<option value="${k}"${k === m.track ? ' selected' : ''}>${esc(t.name)} (${t.notes.length} notes)</option>`).join('')}</select>`
            + ` <button class="mini" id="mel-load">Replace…</button> <button class="mini" id="mel-remove">Remove</button> <span class="muted">${st}</span>`;
    }
    return `<div class="song-tools"><label>Song <input type="text" id="song-title" list="song-names" placeholder="name, e.g. Autumn Leaves · verse" value="${esc(sg.title || '')}"></label>`
        + `<datalist id="song-names">${names.map((x) => `<option value="${esc(x)}">`).join('')}</datalist>${mel}</div>`;
}
const describeShift = (k) => {
    const a = Math.abs(k), oct = Math.floor(a / 12), st = a % 12;
    const parts = [oct ? `${oct} octave${oct > 1 ? 's' : ''}` : '', st ? `${st} semitone${st > 1 ? 's' : ''}` : ''].filter(Boolean).join(' and ');
    return `${parts} ${k < 0 ? 'lower' : 'higher'}`;
};
function wireSongTools(sg) {
    $('song-title').onchange = (e) => {
        const t = e.target.value.trim();
        sg.title = t || undefined; data.lastSongTitle = t || undefined;
        reanalyseSong(sg); store.save(data); renderSongs(); renderSong(sg);
    };
    if ($('mel-load')) $('mel-load').onclick = () => { $('mel-file').value = ''; $('mel-file').click(); };
    if ($('mel-track')) $('mel-track').onchange = (e) => { data.melodies[songKey(sg.title)].track = Number(e.target.value); reanalyseTitle(songKey(sg.title)); store.save(data); renderSongs(); renderSong(sg); };
    if ($('mel-remove')) $('mel-remove').onclick = () => { delete data.melodies[songKey(sg.title)]; reanalyseTitle(songKey(sg.title)); store.save(data); renderSongs(); renderSong(sg); };
}

const starsHtml = (n, of = 5) => `<div class="r-stars" role="img" aria-label="${n} of ${of} stars">${Array.from({ length: of }, (_, k) => k).map((k) => `<svg class="st ${k < n ? 'on' : 'off'}" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l2.6 5.6 6 .6-4.5 4 1.3 6-5.4-3.1-5.4 3.1 1.3-6-4.5-4 6-.6z"/></svg>`).join('')}</div>`;
function renderSong(sg) {
    const r = sg.result;
    const title = `<div class="r-sub muted">${sg.title ? esc(sg.title) : `Song ${no(sg)}`} · ${whenText(sg.createdAt)}</div>`;
    if (!r.ok) { showResult('song', `<div class="r-head"><div class="r-big small">No singing found</div>${title}</div><div class="r-line">Sing at least one phrase of a second or longer, then press Finish.</div>` + songTools(sg)); wireSongTools(sg); return; }
    const ph = r.phrases, n = ph.length;
    const list = (a) => (a.length === 1 ? `phrase ${a[0]}` : `phrases ${a.slice(0, -1).join(', ')} and ${a.at(-1)}`);
    const withIssue = (k) => ph.filter((p) => p.issues.includes(k)).map((p) => p.i);
    // One headline: phrases sung clean to the end. Then why the others were not, split into the
    // breath (ran short of air at the end) and the notes (off pitch / wrong note), which have
    // different fixes.
    const lines = [];
    const air = withIssue('air'), wrong = withIssue('note'), tune = withIssue('tune');
    if (air.length) {
        let t = `<span class="issue-air">Breath:</span> probably ran short of air at the end of ${list(air)} (the pitch got unsteady or went flat at the end, and the next breath was bigger than your usual).`;
        t += r.breathOut != null && r.breathOk != null && r.breathOut < 0.8 * r.breathOk
            ? ` ${air.length === 1 ? 'It' : 'They'} started after a smaller breath than the others: try a fuller breath in the pause before.`
            : ' Try a fuller breath in the pause before, or a new breath place inside the phrase.';
        lines.push(t);
    }
    if (wrong.length) {
        const ex = ph.filter((p) => p.wrong?.length).flatMap((p) => p.wrong.map((w) => `${w.sung} instead of ${w.want}`)).slice(0, 3);
        lines.push(`<span class="issue-note">Notes:</span> a different note than the melody in ${list(wrong)} (${ex.join(', ')}): this is about the melody, not the breath.`);
    }
    if (tune.length) lines.push(`<span class="issue-tune">Tuning:</span> held notes were off in ${list(tune)} from the start of the phrase: the note itself, not running out of air.`);
    const offKey = ph.filter((p) => p.offKey?.length);
    const ber = berriesOf(r);
    const main = ber ? `<b>${ber.got} of ${ber.all}</b> berries${ber.whole && ber.whole > ber.all + 2 ? ` <span class="muted small">in the part you sang (the song has ${ber.whole})</span>` : ''}` : `Clean to the end: <b>${r.cleanN} of ${n}</b> phrase${n === 1 ? '' : 's'}${r.cleanN === n ? ' ✓' : ''}`;
    const sub2 = ber ? `<div class="r-line">${r.cleanN} of ${n} phrase${n === 1 ? '' : 's'} sung to the end${r.cleanN === n ? ' ✓' : ''}</div>` : '';
    const unsure = r.ref?.ok && r.ref.mode === 'phrase by phrase' ? '<div class="verdict warn">Matched line by line, so Jazzper can’t be sure this was the right melody: check that the wrong notes make sense.</div>' : '';
    const bs = bestSongOf(sg);
    const vs = !sg.title ? '' : !bs ? `<div class="vs muted">Your first time singing “${esc(sg.title)}” here: it becomes the one to beat.</div>`
        : (() => {
            const now = r.cleanN / n, then = bs.result.cleanN / bs.result.phrases.length;
            const head = now > then + 1e-9 ? '<b class="ok-text">Your best yet ✓</b>' : 'Your best so far';
            return `<div class="vs">${head}: song ${no(bs)}, ${bs.result.cleanN} of ${bs.result.phrases.length} clean${bs.result.outOfAir.length ? `, ran short ×${bs.result.outOfAir.length}` : ''}. This time: ${r.cleanN} of ${n}${r.outOfAir.length ? `, ran short ×${r.outOfAir.length}` : ''}.</div>`;
        })();
    const keyLine = r.ref?.ok ? `Notes checked against the melody file${r.ref.shift || r.ref.octave ? ` (moved ${describeShift(r.ref.shift + 12 * r.ref.octave)} to your key)` : ''}.`
        : r.key ? `No melody file: notes checked against the key you sang in, most likely <b>${r.key.name}</b>.${offKey.length ? ` Held notes outside that key in ${list(offKey.map((p) => p.i))} (${[...new Set(offKey.flatMap((p) => p.offKey))].join(', ')}): a wrong note, or a blue note on purpose.` : ''}`
        : '';
    const camWarn = r.measuredShare < 0.5 ? `<div class="verdict warn">The camera measured the breath before only ${ph.filter((p) => p.breathX != null).length} of ${n} phrases. ${advice(ph.find((p) => p.camWorst)?.camWorst || null)}</div>` : '';
    const rows = ph.map((p) => {
        const breath = p.breathX != null ? `${breathSize(p.breathX)}${p.gapS != null && p.gapS < 0.6 ? ' <span class="muted">· quick</span>' : ''}` : ND;
        const tc = r.ref?.ok ? p.refCents : p.noteCents;
        const notes = r.ref?.ok
            ? (p.refNotes?.length ? `${p.refNotes.filter((x) => x.verdict === 'ok').length} of ${p.refNotes.length} right${tc != null ? ` · ${spreadWord(tc)}` : ''}${p.wrong?.length ? ` · <span class="issue-note">${p.wrong.map((w) => `${w.sung} for ${w.want}`).join(', ')}</span>` : ''}` : '<span class="muted">not matched</span>')
            : (tc != null ? `${spreadWord(tc)}${p.offKey?.length ? ` · <span class="muted">${p.offKey.join(', ')} outside the key</span>` : ''}` : '<span class="muted">no held notes</span>');
        const endTxt = p.clean ? '<span class="ok-text">clean to the end ✓</span>'
            : p.issues.map((k) => (k === 'air' ? `<b class="issue-air">out of air</b> <span class="muted">${p.why || ''}</span>` : k === 'note' ? '<b class="issue-note">wrong note</b>' : '<b class="issue-tune">off pitch</b>')).join(' · ');
        return `<tr><td>${p.i}</td><td>${fmt(p.lenS)} s</td><td>${breath}</td><td>${notes}</td><td>${endTxt}</td>${r.hasMarks ? `<td>${p.marked ? '✋' : ''}</td>` : ''}</tr>`;
    }).join('');
    // One pattern, if there is one: the phrases that did not hold vs the ones that did.
    const bad = ph.filter((p) => !p.clean), good = ph.filter((p) => p.clean);
    const med = (a) => { const v = [...a].sort((x, y) => x - y); return v.length ? v[v.length >> 1] : null; };
    const goodB = med(good.map((p) => p.breathX).filter((x) => x != null));
    const the = bad.length === 1 ? 'The phrase that didn’t hold' : `The ${bad.length} phrases that didn’t hold ${bad.length === 2 ? 'both' : 'all'}`;
    let pattern = '';
    if (bad.length && good.length && goodB != null && bad.every((p) => p.breathX != null && p.breathX < 0.8 * goodB)) pattern = `${the} started after a smaller breath than the clean ones.`;
    else if (bad.length && bad.every((p) => p.gapS != null && p.gapS < 0.6) && good.some((p) => p.gapS == null || p.gapS >= 0.6)) pattern = `${the} came after a quick breath, under ¾ of a second.`;
    else if (bad.length >= 2 && bad.every((p) => p.lenS > med(ph.map((q) => q.lenS)))) pattern = `${the} were your longest phrases.`;
    const tip = air.length ? 'Before those phrases, take a fuller breath in the pause, or find a new breath place inside the phrase.'
        : wrong.length ? 'Listen to the melody of those lines once more, then sing them slowly.'
        : tune.length ? 'Sing those lines a little slower and let each long note settle.'
        : 'Every phrase held to the end. Try the next verse, or the same one a bit louder.';
    showResult('song', [
        unsure,
        `<div class="r-head">${starsHtml(songStars(sg), 5)}<div class="r-big">${main}</div>${title}</div>`,
        sub2,
        lines.length ? `<div class="r-line">${lines.join('<br>')}</div>` : '',
        pattern ? `<div class="r-why">${icon('sparkle')} ${pattern}</div>` : '',
        vs,
        camWarn,
        `<div class="r-tip"><b>Next time:</b> ${tip}</div>`,
        '<canvas id="breathmap" class="breathmap" title="Click a phrase to see it"></canvas>',
        `<div class="hill-legend muted"><span>one hill per phrase: as wide as it lasted</span><span><i class="bm-sw s-clean"></i>clean to the end</span><span><i class="bm-sw s-air"></i>out of air</span>${r.ref?.ok ? '<span><i class="bm-sw s-note"></i>wrong note</span>' : ''}<span><i class="bm-sw s-tune"></i>off pitch</span><span><i class="hl-b"></i>breath before it</span><span><i class="hl-late"></i>breath came late</span></div>`,
        '<div id="phrase-info" class="phrase-info muted">Click a phrase above to see it.</div>',
        acrossHtml(sg),
        listenBtn(sg.id), takeBtn(sg.id),
        songTools(sg),
    ].join(''), [
        `<div class="muted song-sub">${n} phrase${n === 1 ? '' : 's'} in ${fmt(r.durS, 0)} s · longest: phrase ${r.longest.i}, ${fmt(r.longest.lenS)} s${keyLine ? ` · ${keyLine}` : ''}</div>`,
        r.hasMarks ? `<div class="muted song-sub">${marksLine(r)}</div>` : '',
        `<table class="phrases"><tr><th>#</th><th>Length</th><th>Breath before</th><th>${r.ref?.ok ? 'Notes vs the melody' : 'Tuning (held notes)'}</th><th>Result</th>${r.hasMarks ? '<th>You</th>' : ''}</tr>${rows}</table>`,
        '<details class="cam-details"><summary>How this is measured</summary>Phrases are split at pauses of 0.35 s or longer. '
            + 'A phrase is <b>clean to the end</b> when it did not run short of air, its held notes stayed within 35¢ (a third of a semitone), and, with a melody file, no note was a different note. '
            + '“Out of air”: compared with your other phrases in this song, the pitch got unsteadier in the last 0.6 s and the next breath was bigger; '
            + 'or the last held note sagged 20¢ flat (falling air pressure lowers the pitch). Based on singers running out of air (one-breath challenges, long notes) and one singer’s own marks: a hint, not a measurement. '
            + '“Breath before” is how much your chest rose in the pause, in units of your quiet breath (camera; not measured if you moved or were out of view). '
            + 'Tuning is measured from your own tuning for the verse, so a whole song sung a little off concert pitch is not counted against you. '
            + 'Without a melody file, wrong notes cannot be told apart from right ones; notes outside the key you sang in are only pointed out. '
            + 'With a melody file (MIDI), what you sang is lined up with it in time and key (you can sing in any key, octave and tempo), and each note is compared: within 35¢ right, more than 70¢ a different note.</details>',
    ].join(''), true);
    wireSongTools(sg);
    wireListen(); wireTakeBtn();
    const showPhrase = (i) => {
        const p = ph.find((q) => q.i === i);
        if (!p) return;
        drawBreathMap($('breathmap'), sg, i);
        $('phrase-info').innerHTML = phraseInfo(sg, p);
        for (const c of document.querySelectorAll('.bm-cell.cur')) c.classList.toggle('sel', c.dataset.ph.split(',').map(Number).includes(i));
    };
    drawBreathMap($('breathmap'), sg);
    $('breathmap').onclick = (e) => {
        const cv = e.currentTarget, x = e.offsetX, hit = (cv._hits || []).find((h) => x >= h.x0 && x <= h.x1);
        if (hit) showPhrase(hit.p.i);
    };
    // Across attempts: a cell of this attempt shows its phrase here; another attempt's cell opens it.
    for (const c of document.querySelectorAll('.bm-cell[data-ph]')) c.onclick = () => {
        const i = Number(c.dataset.ph.split(',')[0]);
        if (c.dataset.id === sg.id) showPhrase(i);
        else { const other = songById(c.dataset.id); if (other) { songSel = i; openItem('song', other); } }
    };
    if (songSel != null) { const i = songSel; songSel = null; showPhrase(i); $('breathmap').scrollIntoView({ block: 'nearest' }); }
}
// Phrase to show once a song result opens (a click in the across-attempts map of another attempt).
let songSel = null;
const CELL_WORD = { clean: 'clean to the end', air: 'ran out of air', note: 'wrong note', tune: 'off pitch', joined: 'sung in one breath with the phrase next to it' };
// The breath map across your attempts at this song: phrase x attempt, coloured by how it ended.
function acrossHtml(sg) {
    if (!sg.title) return '';
    const same = (data.songs || []).filter((x) => x.result?.ok && songKey(x.title) === songKey(sg.title));
    const upto = same.slice(0, same.indexOf(sg) + 1); // this attempt and the ones before it
    const g = songGrid(upto.length >= 2 ? upto : same);
    if (!g) return `<div class="bm-across"><div class="bm-head"><b>Across your attempts</b></div><div class="muted">Sing “${esc(sg.title)}” once more to see, phrase by phrase, where the air runs short and whether it gets better.</div></div>`;
    const tk = songTakeaway(g), tr = songTrend(g);
    const head = g.cols.map((c) => `<div class="bm-col${c.id === sg.id ? ' cur' : ''}" title="${esc(whenText(c.createdAt))}${c.sample ? ' · sample' : ''}">${c.sample ? 's' : '#'}${c.n}</div>`).join('');
    const body = g.rows.map((row, j) => `<div class="bm-row${tk?.row === j ? ' hot' : ''}">${row.i}</div>` + g.cols.map((c, k) => {
        const x = g.cells[j][k], cur = c.id === sg.id;
        const tip = `Song #${no(c)}, phrase ${row.i}: ${CELL_WORD[x.state]}${x.split ? ', with an extra breath inside it' : ''}${x.late ? ', the breath before it came late' : ''}${x.phrases.length ? ' · click to see it' : ''}`;
        return `<button type="button" class="bm-cell s-${x.state}${x.late ? ' late' : ''}${x.split ? ' split' : ''}${cur ? ' cur' : ''}" ${x.phrases.length ? `data-ph="${x.phrases.join(',')}" data-id="${c.id}"` : 'disabled'} title="${esc(tip)}" aria-label="${esc(tip)}"></button>`;
    }).join('')).join('');
    const trendTxt = tr ? `Clean phrases: ${tr.first.clean} of ${tr.first.of} in #${no(tr.first)} → ${tr.latest.clean} of ${tr.latest.of} in #${no(tr.latest)}`
        + (tr.dir === 'up' ? ' <span class="ok-text">getting better ✓</span>' : tr.dir === 'down' ? ' · fewer than before' : ' · about the same') : '';
    return `<div class="bm-across">`
        + `<div class="bm-head"><b>Across your attempts</b> <span class="muted">· “${esc(sg.title)}”, ${g.cols.length} attempts · rows: phrases as in #${g.refN}${g.how === 'position' ? ', matched by where they fall in the song' : g.how === 'mixed' ? ', matched by the melody where it could be' : ', matched by the melody'}</span></div>`
        + (tk ? `<div class="bm-take k-${tk.kind}">${icon(tk.kind === 'clean' ? 'check' : 'sparkle')} ${esc(tk.text)}</div>` : '')
        + `<div class="bm-grid" style="--cols:${g.cols.length}"><div class="bm-corner muted">phrase</div>${head}${body}</div>`
        + `<div class="hill-legend muted"><span><i class="bm-sw s-clean"></i>clean</span><span><i class="bm-sw s-air"></i>out of air</span><span><i class="bm-sw s-note"></i>wrong note</span><span><i class="bm-sw s-tune"></i>off pitch</span><span><i class="bm-sw s-joined"></i>one breath with the next</span><span><i class="bm-sw late"></i>breath came late</span><span><i class="bm-sw split"></i>extra breath inside</span></div>`
        + (trendTxt ? `<div class="bm-trend muted">${trendTxt}</div>` : '')
        + '</div>';
}
function phraseInfo(sg, p) {
    const r = sg.result, z = inhaleZone(data.attempts, sg.calib?.at), v = p.breathX != null ? zoneVerdict(p.breathX, z) : null;
    const tc = r.ref?.ok ? p.refCents : p.noteCents;
    const end = p.clean ? `<span class="ok-text">${icon('check')} clean to the end</span>`
        : p.issues.map((k) => (k === 'air' ? '<b class="issue-air">ran short of air at the end</b>' : k === 'note' ? `<b class="issue-note">a different note${p.wrong?.length ? `: ${p.wrong.map((w) => `${w.sung} instead of ${w.want}`).join(', ')}` : ''}</b>` : '<b class="issue-tune">held notes off pitch</b>')).join(' · ');
    return `<b>Phrase ${p.i}</b> · ${fmt(p.lenS)} s · ${end}<br>${icon('breath')} Breath before: ${p.breathX != null ? `${breathSize(p.breathX)}${v === 'in' ? ', like before your best notes' : v === 'below' ? ', smaller than before your best notes' : v === 'above' ? ', bigger than before your best notes' : ''}${p.gapS != null && p.gapS < 0.6 ? ', taken quickly' : ''}` : 'not enough data'}`
        + `${tc != null ? ` · ${icon('target')} notes ${spreadWord(tc)}` : ''}${p.marked ? ' · ✋ you marked it' : ''}`;
}

function marksLine(r) {
    const you = r.marked, app = r.outOfAir, both = you.filter((i) => app.includes(i));
    const l = (a) => (a.length ? a.join(', ') : 'none');
    return `✋ You marked running short of air after phrase${you.length === 1 ? '' : 's'} ${l(you)}; the app found ${l(app)}`
        + (you.length ? ` · ${both.length} of ${you.length} match` : '') + '.';
}

// The journey report: one hill per phrase, as wide as the phrase and as high as it was long.
// Fill: how it ended (the same colours as the map across attempts: clean, out of air, wrong note,
// off pitch). Above each hill, the breath before it (camera, when it saw it; warm = smaller than the
// breaths before your best notes) and its size; a warm notch at the foot where the breath came late
// (a pause under 0.6 s). Seconds along the bottom. Click a hill to see that phrase.
const HILL = {
    day: { clean: ['#CDEFE4', '#14A38B'], air: ['#FBDDBF', '#E07B2A'], note: ['#F6CFE1', '#C2367A'], tune: ['#E2DDFA', '#6150D0'] },
    night: { clean: ['#1E5547', '#3FD1B5'], air: ['#5E3C1E', '#F2A04B'], note: ['#552840', '#F07AB0'], tune: ['#35305E', '#B3A7FF'] },
};
function drawBreathMap(cv, sg, sel = null) {
    const r = sg.result, ph = r.phrases;
    const dpr = window.devicePixelRatio || 1, W = cv.clientWidth || 600, H = 196;
    cv.width = W * dpr; cv.height = H * dpr; cv.style.height = `${H}px`;
    const g = cv.getContext('2d');
    g.scale(dpr, dpr);
    const night = document.documentElement.dataset.theme === 'night', pal = HILL[night ? 'night' : 'day'];
    const t0 = ph[0].onset - 900, t1 = ph.at(-1).offset + 500;
    const X = (t) => 14 + ((W - 28) * (t - t0)) / (t1 - t0);
    const top0 = 44, base = H - 34, maxLen = Math.max(...ph.map((p) => p.lenS), 1), Hh = (len) => 22 + (base - top0 - 22) * Math.min(1, len / maxLen);
    const zone = inhaleZone(data.attempts, sg.calib?.at), maxB = Math.max(3, zone.ready ? zone.hi * 1.2 : 0);
    const K = colors();
    // Ground and seconds from the first phrase.
    g.fillStyle = night ? '#1B3F38' : '#A9E2D2'; g.globalAlpha = 0.35; g.fillRect(0, base, W, 6); g.globalAlpha = 1;
    g.font = '10.5px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle';
    const durS = (ph.at(-1).offset - ph[0].onset) / 1000, step = durS > 60 ? 15 : durS > 30 ? 10 : 5;
    for (let s = 0; s <= durS + 0.01; s += step) {
        const x = X(ph[0].onset + s * 1000);
        g.strokeStyle = K.grid; g.lineWidth = 1; g.beginPath(); g.moveTo(x, base + 6); g.lineTo(x, base + 10); g.stroke();
        g.fillStyle = K.text; g.fillText(`${s} s`, x, base + 24);
    }
    cv._hits = [];
    for (const p of ph) {
        const x0 = X(p.onset), x1 = Math.max(X(p.offset), x0 + 18), hh = Hh(p.lenS), top = base - hh;
        const kind = p.issues.includes('air') ? 'air' : p.issues.includes('note') ? 'note' : p.issues.includes('tune') ? 'tune' : 'clean';
        const [fill, line] = pal[kind];
        const rad = Math.min(14, (x1 - x0) / 2);
        g.beginPath(); g.moveTo(x0, base); g.lineTo(x0, top + rad); g.quadraticCurveTo(x0, top, x0 + rad, top);
        g.lineTo(x1 - rad, top); g.quadraticCurveTo(x1, top, x1, top + rad); g.lineTo(x1, base); g.closePath();
        g.fillStyle = fill; g.fill();
        g.lineWidth = p.i === sel ? 3 : 1.5; g.strokeStyle = p.i === sel ? K.ink : line; g.stroke();
        // Out of air: the last stretch of the hill is shaded, where the voice gave out.
        if (kind === 'air' && x1 - x0 > 24) { g.save(); g.clip(); g.fillStyle = line; g.globalAlpha = 0.28; g.fillRect(x1 - Math.min(18, (x1 - x0) * 0.25), top, 20, hh); g.restore(); }
        const bn = (p.refNotes || []).length, label = bn ? `${p.refNotes.filter((x) => x.verdict !== 'wrong').length}/${bn}` : `${fmt(p.lenS)} s`;
        g.font = '600 12px system-ui';
        if (x1 - x0 >= 30 && hh >= 30) { g.fillStyle = K.ink; g.fillText(label, (x0 + x1) / 2, top + Math.min(hh / 2, 17)); }
        g.font = '600 11px system-ui'; g.fillStyle = p.i === sel ? K.ink : K.text; g.fillText(String(p.i), (x0 + x1) / 2, base + 12 - 2);
        if (p.breathX != null) {
            const bx = x0, by = 14, rr = 8, fr = Math.min(1, p.breathX / maxB), low = zone.ready && p.breathX < zone.lo;
            g.lineWidth = 2; g.strokeStyle = low ? K.warm : K.chest; g.beginPath(); g.arc(bx, by, rr, 0, 2 * Math.PI); g.stroke();
            g.save(); g.beginPath(); g.arc(bx, by, rr - 1.5, 0, 2 * Math.PI); g.clip();
            g.fillStyle = low ? K.warm : K.chest; g.fillRect(bx - rr, by + rr - 2 * rr * fr, 2 * rr, 2 * rr * fr); g.restore();
            g.font = '10px system-ui'; g.fillStyle = K.text; g.fillText(p.breathX < 0.05 ? '<0.1×' : `${fmt(p.breathX)}×`, bx, by + rr + 9); // a tiny breath, not none
        }
        if (p.gapS != null && p.gapS < 0.6) {
            // Breath came late: a small warm notch at the foot of the hill.
            g.fillStyle = K.warm; g.beginPath(); g.moveTo(x0 - 6, base + 1); g.lineTo(x0 + 6, base + 1); g.lineTo(x0, base - 8); g.closePath(); g.fill();
        }
        if (p.marked) { g.font = '600 12px system-ui'; g.fillStyle = K.ink; g.fillText('✋', x1 - 6, top - 10); }
        cv._hits.push({ x0: x0 - 6, x1: x1 + 2, p });
    }
    g.textAlign = 'left';
}

// Live "scales" in the belly test: which one moves more right now (range over the last 4 s).
// Where each step of the test really happened. If the camera dropped, the step it dropped in was
// started again after the camera came back (modeInfo.resumes), so later steps moved later by that much.
function testPhases(steps, info) {
    let acc = 0;
    const phases = {};
    for (const [i, st] of steps.entries()) {
        const shift = (info.resumes || []).reduce((x, r) => x + (r.idx <= i ? r.delta : 0), 0);
        phases[st.key] = [info.start + acc * 1000 + shift, info.start + (acc + st.s) * 1000 + shift];
        acc += st.s;
    }
    return phases;
}
// Size of the recent breathing swing: the 10th to 90th percentile of the last 4 s after taking out
// slow drift (a straight line through the window), so one spike or a slow lean does not count as a breath.
function swingNow(arr, now) {
    const pts = arr.filter((p) => p.t >= now - 4000);
    if (pts.length < 20) return 0;
    const n = pts.length, t0 = pts[0].t;
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (const p of pts) { const x = (p.t - t0) / 1000; sx += x; sy += p.v; sxx += x * x; sxy += x * p.v; }
    const den = n * sxx - sx * sx, k = den > 1e-9 ? (n * sxy - sx * sy) / den : 0, c0 = (sy - k * sx) / n;
    const r = pts.map((p) => p.v - (c0 + k * (p.t - t0) / 1000)).sort((x, y) => x - y);
    return r[Math.floor(0.9 * (n - 1))] - r[Math.floor(0.1 * (n - 1))];
}
// The live bars. Belly and chest traces have different sizes (the waist trace is usually smaller), so each bar
// shows its swing relative to the SAME trace's own quiet breathing in the first "normal" phase
// (the middle of its bar = "as in quiet breathing"). Before that reference exists both bars stay low.
function updateScales(now) {
    const el = $('scales');
    el.hidden = false;
    const mi = modeInfo, ref = mi.scaleRef = mi.scaleRef || { b: [], c: [] };
    const waist = live.abdomen.some((p) => p.t >= now - 3500);
    const b = waist ? swingNow(live.abdomen, now) : 0, c = swingNow(live.chest, now);
    const quiet = mi.step === 0; // the "normal" step
    if (quiet && now - mi.start > 4000 + 1000 * (mi.resumes?.length ? 4 : 0)) { if (b) ref.b.push(b); if (c) ref.c.push(c); }
    const med = (a) => { const v = [...a].sort((x, y) => x - y); return v.length > 5 ? v[Math.floor(v.length / 2)] : 0; };
    const rb = med(ref.b), rc = med(ref.c);
    const sm = mi.bars = mi.bars || { b: 0, c: 0 };
    let nb = 0, nc = 0;
    if (rc > 0) nc = c / rc;
    if (rb > 0 && waist) nb = b / rb;
    else if (waist && rc > 0) nb = 0; // no belly reference yet
    sm.b += (nb - sm.b) * 0.35; sm.c += (nc - sm.c) * 0.35; // calm the bars a little
    const h = (x) => `${Math.round(Math.min(100, (100 * x) / 3))}%`; // quiet breathing = a third of the bar, 3x or more = full
    $('sc-belly').parentNode.parentNode.hidden = !waist;
    $('sc-belly').style.height = h(sm.b);
    $('sc-chest').style.height = h(sm.c);
    const ready = rc > 0 && (rb > 0 || !waist);
    $('sc-belly').parentNode.parentNode.classList.toggle('more', ready && waist && sm.b > sm.c * 1.25 && sm.b > 1.5);
    $('sc-chest').parentNode.parentNode.classList.toggle('more', ready && sm.c > (waist ? sm.b : 0) * 1.25 && sm.c > 1.5);
}
function finishBellyTest(now) {
    const t0 = modeInfo.start;
    const phases = testPhases(BELLY_STEPS, modeInfo);
    const res = bellyChest(live.chest, live.abdomen, phases);
    const co = chestOnlyBelly(live.chest, phases, data.calib); // works without the belly trace
    if (res) res.chestOnly = co;
    // Capture quality per phase: share of time the SDK said "Ok", the warnings it
    // gave, and the breathing-rate confidence (the traces inherit it).
    if (res) {
        res.quality = {};
        for (const [k, [a, b]] of Object.entries(phases)) {
            let okMs = 0; const warn = {};
            for (let t = a; t < b; t += 100) {
                const v = validLog.filter((x) => x.t <= t).at(-1)?.name || 'unknown';
                if (v === 'Ok') okMs += 100; else warn[v] = (warn[v] || 0) + 0.1;
            }
            const conf = live.br.filter((p) => p.t >= a && p.t <= b).map((p) => p.c);
            res.quality[k] = { okShare: +(okMs / (b - a)).toFixed(2), warnS: warn,
                rateConf: conf.length ? +(conf.reduce((x, y) => x + y, 0) / conf.length).toFixed(1) : null };
        }
    }
    (data.checks = data.checks || []).push({ kind: 'belly', at: new Date().toISOString(), phases, result: res,
        chest: slice(live.chest, t0 - 2000, now), abdomen: slice(live.abdomen, t0 - 2000, now) });
    store.save(data);
    dlog('[vocal-lab] belly test', JSON.stringify(res));
    bigCue(null);
    standing = true;
    mode = 'idle';
    lastActivity = now;
    beep(660, 400);
    const f = (x) => fmt(x, 1);
    if (!res || !res.abdomenSeen) {
        if (!co) showResult('belly', '<div class="r-head"><div class="r-big small">The camera did not see your breathing well enough</div></div>'
            + '<div class="r-tip"><b>Next time:</b> raise the laptop to chest height, stand about 2 m back with your head to waist in the picture, wear a fitted top, keep still, and make every belly and chest breath slow and deep. Then try again.</div>');
        else {
            const pct = Math.round(100 * (1 - Math.min(1, co.ratio)));
            const head = co.shallow ? 'Your breaths were too small to tell'
                : co.separated ? 'The camera can tell your belly breath from your chest breath ✓' : 'No clear difference between your belly and chest breaths';
            showResult('belly', [
                `<div class="r-head"><div class="r-big small">${head}</div><div class="r-sub muted">${whenText(Date.now())}</div></div>`,
                `<div class="r-line">${icon('breath')} <b>Less precise this time:</b> the camera lost sight of your belly, so this is from the chest alone. Your chest moved ${co.separated ? `about <b>${pct}% less</b>` : 'almost the same'} when you breathed with your belly than when you breathed with your chest.</div>`,
                `<div class="r-tip"><b>Next:</b> ${co.shallow ? 'breathe slower and deeper in all four phases, and try again.' : co.separated ? 'try the experiment “Belly breath or chest breath before the note?” to see which gives you longer notes.' : 'make the belly breaths very clearly belly-only (hand on the chest to keep it still), in a fitted top, and try again.'} For the full result keep the belly ticked green: step back a little or raise the laptop.</div>`,
            ].join(''), `<div class="tiles">${stat('Chest in belly breaths', `${fmt(co.amps.belly1 > co.amps.belly2 ? co.amps.belly1 : co.amps.belly2, 1)} swing`, 'the larger of the two belly phases', false, 'breath')}`
                + `${stat('Chest in chest breaths', `${fmt(Math.min(co.amps.chest1, co.amps.chest2), 1)} swing`, 'the smaller of the two chest phases', false, 'breath')}`
                + `${stat('Difference', co.separated ? 'clear ✓' : 'not clear', 'belly phases should stay clearly below chest phases', !co.separated, 'eye')}</div>`);
        }
    } else showResult('belly', [
        `<div class="r-head"><div class="r-big small">${res.separated ? 'The camera can tell your belly breath from your chest breath ✓' : 'No clear difference between your belly and chest breaths'}</div><div class="r-sub muted">${whenText(Date.now())}</div></div>`,
        `<div class="r-line">${icon('breath')} When you breathed with your belly, about <b>${Math.round(100 * res.bellyPhaseRatio / (1 + res.bellyPhaseRatio))}%</b> of the movement was in your belly. With your chest, about <b>${Math.round(100 / (1 + res.chestPhaseRatio))}%</b> was in your chest.</div>`,
        `<div class="r-tip"><b>Next:</b> ${res.tracesCopy ? 'your belly and chest moved exactly alike, which loose clothing can cause: try a fitted top.' : res.separated ? 'try the experiment “Belly breath or chest breath before the note?” to see which gives you longer notes.' : 'make the belly breaths very clearly belly-only (hand on the chest to keep it still), and try again.'}</div>`,
    ].join(''), `<div class="tiles">${stat('Belly breaths', moveWord(res.bellyPhaseRatio), 'how much your belly moved compared with your chest', false, 'breath')}`
        + `${stat('Chest breaths', moveWord(res.chestPhaseRatio), 'the same, while you breathed with your chest', false, 'breath')}`
        + `${stat('Timing', res.timingSeparated ? 'different' : 'together', res.timingSeparated ? 'belly and chest moved at different moments' : 'belly and chest moved at the same moments', false, 'clock')}</div>`);
    refreshButtons();
}

function finishBreathCheck(now) {
    const t0 = modeInfo.start;
    const phases = testPhases(CHECK_STEPS, modeInfo);
    const res = breathCheck(live.chest, phases, data.calib);
    const chk = { at: new Date().toISOString(), phases, result: res, chest: slice(live.chest, t0 - 2000, now) };
    (data.checks = data.checks || []).push(chk);
    store.save(data);
    dlog('[vocal-lab] breath check', JSON.stringify(res));
    mode = 'idle';
    if (!res) showResult('check', '<div class="r-head"><div class="r-big small">The camera did not see your breathing</div></div>'
        + '<div class="r-tip"><b>Next time:</b> more light on your face, sit back so your upper chest is in view, keep still, then check again.</div>');
    else showResult('check', [
        `<div class="r-head"><div class="r-big small">${res.separated ? 'The camera sees your breathing well ✓' : 'The camera sees your breathing only partly'}</div><div class="r-sub muted">${whenText(Date.now())}</div></div>`,
        `<div class="r-line">${res.separated ? `Your deep breaths looked about ${fmt(res.ratio)}× bigger than your small ones, every time.` : 'Some small and deep breaths looked the same size.'}${res.holdX > 0.5 ? ' It also saw movement while you held your breath.' : ''}</div>`,
        `<div class="r-tip"><b>${res.separated ? 'Good to go:' : 'Next time:'}</b> ${res.separated ? 'breath measurements will be reliable here.' : 'more light on your face, a fitted top, sit back so your upper chest is in view, and keep still. Then check again.'}</div>`,
    ].join(''), `<div class="tiles">${stat('Deep breaths', breathSize(res.deepX) ?? ND, 'compared with your quiet breath', false, 'breath')}${stat('Small breaths', breathSize(res.smallX) ?? ND, 'compared with your quiet breath', false, 'breath')}`
        + `${stat('Deep vs small', res.separated ? 'clearly bigger ✓' : 'hard to tell apart', 'the deep ones should look clearly bigger', !res.separated, 'eye')}${stat('While holding your breath', res.holdX > 0.5 ? 'some movement' : 'still ✓', 'should be still', res.holdX > 0.5, 'clock')}</div>`);
    refreshButtons();
}

function startAttempt() {
    stickyCoach = null; lastActivity = Date.now();
    if (standing) { standingNotes = series ? series.i : standingNotes + 1; armedCue(); }
    mode = 'armed';
    modeInfo = { start: Date.now(), voicedSince: null, lastVoiced: null, onset: null };
    if (exp) modeInfo.exp = { id: exp.id, cond: expCond(), block: exp.block };
    modeInfo.flight = listening && !exp && !series && view === 'note'; // a Long Flight run (kept if Pause ends this note)
    const tgt = currentTarget();
    const grp = data.attempts.filter((a) => a.result.ok && groupOf(a) === (tgt != null ? `t${tgt}` : 'auto'));
    ensureBand();
    modeInfo.live = { target: tgt, half: data[bandKey(tgt)], fs: [], refHz: tgt != null ? midiToHz(tgt) : null, offSince: null, lostAt: null,
        best: grp.length ? Math.max(...grp.map(inTune)) : null };
    document.activeElement?.blur?.();
    recStart(micStream);
    refreshButtons();
    const cue = exp && EXP_PRESETS[exp.preset].cue?.[expCond()];
    setCoach(cue ? `${cue} Sing when you are ready.` : 'Breathe in when you are ready… then sing.', 'breathe');
    // Experiment "own voice or a tone": the start note before each note, in the block's way.
    if (exp?.preset === 'ownvoice' && tgt != null) { modeInfo.muteUntil = Date.now() + 1600; setTimeout(() => (expCond() === 'A' ? hearNote(tgt, 1200) : tone(midiToHz(tgt), 1200)), 150); }
}
// The note to sing: none for a free flight; the chosen one otherwise.
// The note chosen in the picker: null for Auto. A value the list cannot show reads as '' (Number('') is 0,
// the lowest MIDI note, which nobody can sing), so it falls back to the suggested note.
function pickedNote() {
    const v = $('target').value;
    if (v === 'auto') return null;
    const n = Number(v);
    return v !== '' && Number.isFinite(n) && n > 0 ? n : suggestedNote();
}
function currentTarget() {
    const sel = pickedNote();
    if (exp?.preset === 'ownvoice') return exp.target;
    if (view !== 'note' || exp || series) return sel;
    if (noteTask === 'free') return null;
    return sel;
}
// A comfortable note to suggest: the middle of your recent notes (A3 before there are any).
function suggestedNote() {
    const ms = data.attempts.filter((a) => a.result.ok && a.result.targetMidi >= 28 && a.result.targetMidi <= 88).slice(-12).map((a) => a.result.targetMidi);
    // No takes yet: where this voice sings (check-up, songs), else A3.
    return ms.length ? Math.round([...ms].sort((a, b) => a - b)[ms.length >> 1]) : Math.min(88, Math.max(28, Math.round(voiceCentre(data).midi)));
}

function stopAttempt() {
    if (mode === 'singing' || mode === 'recovering') finishOrDrop();
    else { mode = 'idle'; refreshButtons(); }
}
function startListening() {
    listening = true; flash = null; sessionNotes = []; sessionFlights = []; runView = null; hop = null; flyEase = null;
    startAttempt();
}
function pauseListening() {
    listening = false; flash = null;
    if (mode === 'singing' || mode === 'recovering') finishOrDrop();
    else if (mode === 'armed') { recStop(null); mode = 'idle'; }
    stickyCoach = { text: 'Paused', sub: 'Press “Sing more” (space) to go on.', cls: '' };
    refreshButtons();
}
// Stop, Pause, Cancel or leaving mid-note: a note cut off under 1.5 s is not saved (the same rule as a
// short sound that ends by itself), so a cough or the first second of the next note is no take.
function finishOrDrop() {
    if (mode === 'singing' && !exp && (modeInfo.lastVoiced ?? 0) - (modeInfo.onset ?? Infinity) < 1500) { recStop(null); mode = 'idle'; refreshButtons(); return false; }
    finishAttempt(); return true;
}
// A sound that was not one long note (too short, talking, a tune): not saved; listen again.
function notCounted(why) {
    if (config.debug) console.log('[vocal-lab] not counted:', why);
    recStop(null);
    flash = { title: 'That one was not counted', sub: `${why[0].toUpperCase()}${why.slice(1)}. Sing one long “ah” whenever you are ready.`, until: Date.now() + 5000 };
    startAttempt();
}

// Called every 20 ms from the mic loop.
function tick(now, voiced, hz = null) {
    if (voiced || hz) lastActivity = now;
    if (mode === 'settling') {
        lastActivity = now;
        const warm = warmLeftMs(now);
        // Still = SDK says Ok AND the chest trace itself is calm (no walking / settling):
        // its range over the last 3 s must stay within 2.5 quiet breaths.
        const unit = data.calib?.tidalAmp || 1;
        const recent = live.chest.filter((p) => p.t >= now - 3000).map((p) => p.v);
        const calm = recent.length > 20 && Math.max(...recent) - Math.min(...recent) < 2.5 * unit;
        if (!calm) series.calmSince = null; else series.calmSince = series.calmSince ?? now;
        series.settleFrom = series.settleFrom ?? now;
        // Also wait for the SDK to mark the breathing as stable (unless that has not come for a minute).
        const stableOk = stableSince != null || now - series.settleFrom > CAMERA_WAIT_MAX_MS;
        const okFor = validSince && warm <= 0 && series.calmSince && stableOk
            ? now - Math.max(validSince, series.calmSince, stableSince ?? 0) : 0;
        const b = plannedBreath(series.i);
        bigCue(`NOTE ${series.i} of ${SERIES_NOTES} · STAND STILL`,
            `${okFor > 0 ? `Get ready: ${Math.ceil((STILL_MS - okFor) / 1000)} s` : 'Stand still and breathe quietly'} · then: breathe out, slow ${b.toUpperCase()} breath in, sing`, '');
        setCoach(`Series: note ${series.i} of ${SERIES_NOTES}, waiting for a still position…`, 'breathe');
        if (okFor >= STILL_MS) { mode = 'pacing'; series.paceAt = now; series.paceStep = null; series.settleFrom = null; }
        return;
    }
    if (mode === 'pacing') {
        lastActivity = now;
        const el = now - series.paceAt, b = plannedBreath(series.i);
        if (el < PACE_OUT_MS) {
            if (series.paceStep !== 'out') { series.paceStep = 'out'; beep(660, 150); }
            bigCue(`BREATHE OUT · ${Math.ceil((PACE_OUT_MS - el) / 1000)}`, 'Let the air out gently', '');
        } else if (el < PACE_OUT_MS + PACE_IN_MS) {
            if (series.paceStep !== 'in') { series.paceStep = 'in'; beep(b === 'belly' ? 1175 : 880, 150); series.inFrom = now; }
            bigCue(`${b.toUpperCase()} IN · ${Math.ceil((PACE_OUT_MS + PACE_IN_MS - el) / 1000)}`, `Slow breath in: ${HOW[b]}`, b);
        } else {
            series.inTo = now;
            beep(1400, 200);
            startAttempt();
        }
        return;
    }
    if (mode === 'resting') {
        lastActivity = now;
        const next = series.i + 1;
        bigCue(`REST · ${Math.max(0, Math.ceil((series.restUntil - now) / 1000))}`, `Breathe normally · next: note ${next}, ${plannedBreath(next).toUpperCase()} breath (${HOW[plannedBreath(next)]})`, '');
        if (now >= series.restUntil) { series.i = next; series.inFrom = series.inTo = null; mode = 'settling'; }
        return;
    }
    if (mode === 'calming') { tickCalm(now); return; }
    if (mode === 'game') { tickGame(now); return; }
    if (mode === 'checkup') { tickCheckup(now); return; }
    if (mode === 'valley') { tickValley(now); return; }
    if (mode === 'song') { tickSong(now, voiced); return; }
    if (mode === 'expPrep') { tickExpPrep(now); return; }
    if ((mode === 'calibrating' || mode === 'checking') && modeInfo.start == null) {
        // Start only once the camera can follow the breathing (good framing + stable signal for 3 s).
        modeInfo.waitFrom = modeInfo.waitFrom ?? now;
        const belly = modeInfo.kind === 'belly';
        const what = mode === 'calibrating' ? 'Calibration' : belly ? 'Belly/chest test' : 'Breath check';
        let { go, st } = cameraReadyFor(now, modeInfo.waitFrom);
        if (belly) {
            // Standing setup: wait (as long as it takes) until the camera sees face, chest and belly
            // for 2 s, then a chime and a 3-2-1. The person sees themselves and three big ticks.
            const sees = bellySees(now), all = sees.face && sees.chest && sees.belly && sees.still;
            modeInfo.allSince = all ? modeInfo.allSince ?? now : null;
            if (!modeInfo.goAt && modeInfo.allSince && now - modeInfo.allSince >= 2000) { modeInfo.goAt = now; chime(784, 600); }
            if (modeInfo.goAt && !sees.face) modeInfo.goAt = null; // walked out of the picture: wait again
            if (!modeInfo.goAt) {
                const away = now - modeInfo.waitFrom < 6000;
                const big = away && !sees.face ? 'Step back about 2 m' : !sees.face ? (FIX_STANDING[lastValid] || 'Face the camera')
                    : !sees.chest ? (FIX_STANDING[lastValid] || 'Chest not seen: arms down, step a little closer')
                    : !sees.belly ? 'Belly not seen: step back a little, or raise the laptop' : !sees.still ? 'Stand still' : 'Hold still…';
                setCoach(`Belly/chest test: ${big}`, all ? 'breathe' : 'warn');
                bigCue(big, all ? 'all three seen · starting in a moment' : 'head to waist in the picture · arms down · facing the camera', '');
                setupLive(true, sees);
                return;
            }
            const left = 3 - Math.floor((now - modeInfo.goAt) / 1000);
            if (left > 0) {
                if (modeInfo.beepN !== left) { modeInfo.beepN = left; beep(660, 120); }
                bigCue(`Starting · ${left}`, 'stay where you are, breathe normally', '');
                setupLive(true, sees);
                return;
            }
            setupLive(false);
            go = true; st = cameraState(now);
        }
        if (!go) {
            if (!belly && !st.ready && sdkRunning) return cameraGuide(st, now, what);
            const msg = st.ready ? 'hold still, starting in a moment…' : st.text;
            setCoach(`${what} starts when the camera can follow your breathing · ${msg}`, 'breathe');
            return;
        }
        modeInfo.cameraUnsure = !st.ready;
        modeInfo.start = now;
    }
    if (mode === 'checking' && modeInfo.start != null) {
        // The camera dropped (network error, restart): pause, never throw the run away.
        const idx = Math.max(0, modeInfo.step);
        if (!sdkRunning && !modeInfo.pausedAt) { modeInfo.pausedAt = now; modeInfo.okSince = null; dlog('[vocal-lab] test paused in step', modeInfo.steps[idx]?.key); }
        if (modeInfo.pausedAt) {
            const gone = Math.round((now - modeInfo.pausedAt) / 1000);
            const sees = bellySees(now);
            const back = sdkRunning && (modeInfo.kind !== 'belly' || (sees.face && sees.chest));
            modeInfo.okSince = back ? modeInfo.okSince ?? now : null;
            if (modeInfo.okSince && now - modeInfo.okSince >= 1500) {
                // Back: start the part it dropped in again from its beginning; earlier parts stay as they were.
                let acc = 0; for (let i = 0; i < idx; i++) acc += modeInfo.steps[i].s;
                const shift = (modeInfo.resumes || []).reduce((x, r) => x + (r.idx <= idx ? r.delta : 0), 0);
                const delta = now - (modeInfo.start + acc * 1000 + shift);
                (modeInfo.resumes = modeInfo.resumes || []).push({ idx, delta });
                modeInfo.pausedAt = null; modeInfo.okSince = null; modeInfo.step = -1;
                dlog('[vocal-lab] test resumed, step', modeInfo.steps[idx].key, 'again after', gone, 's');
                chime(784, 400);
            } else if (gone > 240) {
                modeInfo.pausedAt = null; mode = 'idle'; bigCue(null); standing = true;
                setCoach('The test was stopped: the camera did not come back. Start it again when the internet is back.', 'warn');
                refreshButtons();
                return;
            } else {
                $('scales').hidden = true; setupLive(false);
                const dead = netRetries >= NET_RETRY_S.length;
                bigCue('Camera reconnecting…', dead ? 'Cannot reach Presage: check the internet and press Start camera · the test waits for you' : `stay where you are · the test goes on from the start of this part · ${gone} s`, '');
                setCoach('Belly/chest test paused: the camera is reconnecting', 'warn');
                return;
            }
        }
    }
    if (mode === 'checking') {
        let acc = 0;
        const shiftMs = (modeInfo.resumes || []).reduce((x, r) => x + r.delta, 0);
        const el = (now - modeInfo.start - shiftMs) / 1000;
        for (const [i, st] of modeInfo.steps.entries()) {
            if (el < acc + st.s) {
                if (i !== modeInfo.step) { modeInfo.step = i; if (modeInfo.kind === 'belly') beep(st.key.startsWith('belly') ? 1175 : st.key.startsWith('chest') ? 880 : 660); }
                setCoach(`${st.text}… ${Math.ceil(acc + st.s - el)}`, 'breathe');
                const sec = Math.ceil(acc + st.s - el), total = modeInfo.steps.reduce((x, y) => x + y.s, 0);
                if (modeInfo.kind === 'belly') {
                    if (st.key.startsWith('belly')) bigCue('Belly', `belly out, chest still · slow, deep breaths · ${sec}`, 'belly');
                    else if (st.key.startsWith('chest')) bigCue('Chest', `chest up, belly still · slow, deep breaths · ${sec}`, 'chest');
                    else if (st.key.startsWith('rest')) bigCue('Rest', `breathe normally, small and quiet · ${sec}`, '');
                    else bigCue('Breathe normally', `stand still · ${sec}`, '');
                    updateScales(now);
                } else {
                    // A guide circle for the camera check: small, big, or held still.
                    const k = st.key, into = (el - acc) * 1000, per = (st.s * 1000) / 3;
                    const wave = (amp) => amp * (0.5 - 0.5 * Math.cos((2 * Math.PI * (into % per)) / per));
                    if (k === 'small') { bigCue('Small breaths', 'just a little air, three times', 'belly', true); pacer(wave(0.3)); }
                    else if (k === 'deep') { bigCue('Deep breaths', 'slow and full, three times', 'belly', true); pacer(wave(1)); }
                    else if (k === 'hold') { bigCue('Hold your breath', `breathe in normally, then stay still · ${sec}`, '', true); pacer(0.55); }
                    else bigCue('Breathe normally', `sit still · ${sec}`, '');
                }
                ring((el) / total);
                return;
            }
            acc += st.s;
        }
        if (modeInfo.kind === 'belly') finishBellyTest(now); else finishBreathCheck(now);
        return;
    }
    if (mode === 'idle' && sdkRunning && now - lastActivity > (config.idleStopMs || IDLE_STOP_MS)) {
        stopCamera();
        stickyCoach = { text: 'The camera stopped to save credits', sub: 'It turns off after 2 idle minutes. Press the button below when you are ready.', cls: '' };
        refreshButtons();
        return;
    }
    if (mode === 'calibrating') {
        const el = (now - modeInfo.start) / 1000;
        if (el < CALIB_QUIET_S) setCoach(`Breathe normally… ${Math.ceil(CALIB_QUIET_S - el)} · at the beep, take one BIG breath`, 'breathe');
        else if (el < CALIB_S) {
            if (!modeInfo.promptAt) { modeInfo.promptAt = now; beep(1175, 300); }
            setCoach('Now one BIG breath in… and let it go.', 'breathe');
        } else {
            const c = calibrate(live.chest, { quietFrom: modeInfo.start + 2000, quietTo: modeInfo.start + CALIB_QUIET_S * 1000, inhalePromptAt: modeInfo.promptAt });
            mode = 'idle';
            lastActivity = now;
            dlog('[vocal-lab] calibration quality', JSON.stringify(c.quality));
            if (!c.tidalAmp) { showError('Calibration failed: no breathing trace. Check that your upper chest is visible.'); refreshButtons(); return; }
            const why = 'the camera did not catch your quiet breathing clearly this time (moving, talking or a sigh can do that)';
            // A shaky calibration would make every breath look the wrong size (and the bird not puff up).
            // With a good earlier one, keep that and say so; nothing is lost.
            if (!c.quality.ok && data.calib?.tidalAmp && data.calib.quality?.ok !== false) {
                calibSkip = true;
                showError('');
                stickyCoach = { text: 'Jazzper keeps your earlier quiet breath', sub: `${why[0].toUpperCase()}${why.slice(1)}. You can sing now, or press “learn again” below and sit still.`, cls: 'warn' };
                refreshButtons();
                return;
            }
            data.calib = { ...c, at: Date.now() };
            store.save(data);
            for (const a of data.attempts) a.result = analyseAttempt(a, a.calib || data.calib);
            renderAttempts();
            showError('');
            stickyCoach = c.quality.ok
                ? { text: 'Quiet breath learned ✓', sub: view === 'note' ? 'Now press “Start singing” (space) and just sing.' : 'Now press the button below (space).', cls: 'go' }
                : { text: 'Let’s learn it once more', sub: 'Sit still and press “learn again”, or just start.', cls: 'warn', why };
            refreshButtons();
        }
        return;
    }
    if (mode === 'armed' || mode === 'singing' || mode === 'recovering') { noteTick(now, hz); return; }
    if (mode !== 'idle') lastActivity = now;
}

// ---- the long note, by ear. A note is a steady pitch, not a loud sound: a quiet voice counts,
// and background music or talking (pitch all over the place) does not start or extend a note.
const QUIET_DB = -62;        // pitched frames down to here are kept (a quiet voice far from the laptop)
const NOTE_STEADY_C = 70;    // note-on: 0.4 s of frames within this of each other
const NOTE_KEEP_C = 120;     // in the note: frames within this of the note's pitch belong to it
const NOTE_SHARE = 0.35;     // the note lasts while at least this share of the last 0.6 s is on it
// A tracker octave slip lands (almost) exactly whole octaves away; only those are folded back.
const foldOct = (x, m) => { const k = Math.round((x - m) / 1200); return k && Math.abs(x - m - 1200 * k) < 60 ? x - 1200 * k : x; };
const centsA4 = (hz) => 1200 * Math.log2(hz / 440);
const medianOf = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
const newSteady = () => ({ since: null, cs: [], win: [] });
// A steady-pitch candidate over the last 0.5 s: most frames (60%) within NOTE_STEADY_C of their
// median, so a stray frame of music or noise does not reset it. True once it has held 0.4 s;
// c.since is then the first frame of it, c.cs its pitches.
function steadyPitch(c, hz, now) {
    c.win.push({ t: now, x: hz ? centsA4(hz) : null });
    while (c.win.length && c.win[0].t < now - 500) c.win.shift();
    const xs = c.win.filter((f) => f.x != null);
    if (xs.length < 10) { c.since = null; c.cs = []; return false; }
    const m = medianOf(xs.map((f) => f.x));
    const near = xs.filter((f) => Math.abs(foldOct(f.x, m) - m) <= NOTE_STEADY_C);
    if (near.length / c.win.length < 0.6) { c.since = null; c.cs = []; return false; }
    if (c.since == null) c.since = near[0].t;
    c.cs = near.map((f) => foldOct(f.x, m));
    return now - c.since >= 400;
}
function beginNote(since, c, now) {
    if (config.debug) console.log('[vocal-lab] note on', ((since - modeInfo.start) / 1000).toFixed(1), 's after listening started, pitch', midiName(Math.round(69 + c / 100)));
    modeInfo.gaugeX = gaugeValue(now);
    mode = 'singing'; modeInfo.onset = since; modeInfo.noteC = c; modeInfo.lastVoiced = now; modeInfo.ring = []; modeInfo.onN = 0; modeInfo.allN = 0;
    modeInfo.cand = newSteady(); modeInfo.next = newSteady();
    if (listening) { stopListening(); flash = null; } // the last result hides while you sing, and stays if this sound is not counted
    setCoach('Singing… hold it steady as long as you comfortably can.', 'go');
    if (standing) bigCue(`NOTE ${standingNotes} · SINGING`, 'Hold your “ah” steady as long as you comfortably can', 'belly');
}
// The note ends (or is not counted); with listening, a new note may begin at once (sung without a gap).
function endNote(now, next = null) {
    if (config.debug) console.log('[vocal-lab] note off', ((modeInfo.lastVoiced - modeInfo.onset) / 1000).toFixed(1), 's long', next ? '(the next note began)' : '');
    if (listening && !exp) {
        // Talking, a tune or music never holds one pitch, so it does not start a note; what is left
        // to check: long enough, and mostly on its pitch (music or noise around it is not the note).
        const len = modeInfo.lastVoiced - modeInfo.onset;
        const why = len < 1500 ? 'shorter than 1.5 s' : modeInfo.allN && modeInfo.onN / modeInfo.allN < 0.5 ? 'not one steady sound' : null;
        if (why) { notCounted(why); if (next) beginNote(next.since, medianOf(next.cs), now); return; }
    }
    modeInfo.offset = modeInfo.lastVoiced;
    if (next) { finishAttempt(next.since - 50); if (mode === 'armed') beginNote(next.since, medianOf(next.cs), now); return; }
    mode = 'recovering';
    setCoach('Nice. Breathe normally while I catch your recovery breath…', 'breathe');
    if (standing) bigCue('BREATHE NORMALLY', series && series.i < SERIES_NOTES ? `Stay in place for 6 seconds · next: ${plannedBreath(series.i + 1).toUpperCase()} breath` : 'Stay in place for 6 seconds', '');
}
function noteTick(now, hz) {
    const mi = modeInfo;
    mi.cand = mi.cand || newSteady(); mi.next = mi.next || newSteady();
    if (mi.muteUntil && now < mi.muteUntil && mode !== 'singing') hz = null; // the reference tone is playing
    if (mode === 'armed') {
        if (hz) mi.lastVoiced = now;
        if (steadyPitch(mi.cand, hz, now)) beginNote(mi.cand.since, medianOf(mi.cand.cs), now);
    } else if (mode === 'singing') {
        const x = hz ? foldOct(centsA4(hz), mi.noteC) : null;
        const inNote = x != null && Math.abs(x - mi.noteC) <= NOTE_KEEP_C;
        if (inNote) mi.noteC += (x - mi.noteC) * 0.02;
        // The note holds while most frames are on it: a stray sound near its pitch (music, a word)
        // does not keep it going, and a short dip in the voice does not end it.
        mi.ring.push({ t: now, on: inNote });
        if (now <= mi.lastVoiced + 100) { mi.allN++; if (inNote) mi.onN++; }
        while (mi.ring.length && mi.ring[0].t < now - 600) mi.ring.shift();
        const share = mi.ring.filter((r) => r.on).length / mi.ring.length;
        if (inNote && share >= NOTE_SHARE) mi.lastVoiced = now;
        if (mi.live) trackLive(now, inNote ? hz : null);
        // Listening: another steady note right away (no gap) ends this one and starts the next.
        // (0.6 s of it, so music over a quiet voice does not cut the note in pieces)
        if (listening && !exp && steadyPitch(mi.next, hz && !inNote ? hz : null, now) && now - mi.next.since >= 600 && Math.abs(medianOf(mi.next.cs) - mi.noteC) > 150) { endNote(now, mi.next); return; }
        if (now - mi.lastVoiced > 800) { endNote(now); return; }
    } else if (mode === 'recovering') {
        lastActivity = now;
        // Singing again before the 6 s of recovery are over: close this note there and take the new one.
        if (listening && !exp && steadyPitch(mi.next, hz, now)) {
            const next = { since: mi.next.since, cs: [...mi.next.cs] };
            finishAttempt(next.since - 50);
            if (mode === 'armed') beginNote(next.since, medianOf(next.cs), now);
            return;
        }
        if (now - mi.offset > 6000) finishAttempt();
        return;
    }
    if (listening && mode === 'armed') {
        // Keep the listen-back recording short: start it again every 8 s without a note starting.
        if (!mi.cand.since && now - (mi.recAt ?? mi.start) > 8000) { recStop(null); recStart(micStream); mi.recAt = now; }
        if (now - Math.max(mi.start, mi.lastVoiced ?? 0) > LISTEN_PAUSE_MS) {
            pauseListening();
            stickyCoach = { text: 'Paused after 3 quiet minutes', sub: 'Press “Sing more” (space) when you want to go on.', cls: '' };
            refreshButtons();
            return;
        }
    } else if (mode === 'armed' && now - mi.start > 60000) {
        recStop(null);
        if (series) { mode = 'resting'; series.restUntil = now + SERIES_REST_MS; } else { mode = 'idle'; if (standing) bigCue(null); }
        refreshButtons();
    }
    else if (standing && mode === 'armed') armedCue();
    refreshButtons();
}

// Same rule as the analysis, live: from 0.7 s after note-on, the pitch must stay within 30 cents of
// the target (or, with "any note", of the pitch it settled on); 0.4 s outside ends "in tune".
function trackLive(now, hz) {
    const L = modeInfo.live, f0 = hz || null, el = now - modeInfo.onset;
    // A chosen note counts in any octave: the ring height and band follow the octave being sung (the median of the last frames).
    if (L.target != null && f0) {
        L.base = L.base ?? L.refHz;
        (L.oks = L.oks || []).push(Math.round(Math.log2(f0 / L.base))); if (L.oks.length > 25) L.oks.shift();
        L.refHz = L.base * Math.pow(2, [...L.oks].sort((a, b) => a - b)[L.oks.length >> 1]);
    }
    // Rings: one for each second of the note that was mostly on the pitch. A miss does not end the
    // flight: rings keep coming while you sing, and finding the note late still counts.
    if (L.refHz != null || el >= 700) {
        const ref = L.refHz ?? (L.fs.length ? [...L.fs].sort((x, y) => x - y)[L.fs.length >> 1] : null);
        const k = Math.floor(el / 1000), on = !!(f0 && ref && Math.abs(1200 * Math.log2(f0 / ref)) <= (L.half || 30));
        const sl = (L.slots = L.slots || [])[k] || (L.slots[k] = { on: 0, n: 0 });
        sl.n++; if (on) { sl.on++; L.onMs = (L.onMs || 0) + Math.min(60, now - (L.lastT ?? now)); }
        L.cents = f0 && ref ? 1200 * Math.log2(f0 / ref) : null;
    }
    L.lastT = now;
    // Any note (no target): once off, a voice that settles on a new steady pitch for 0.6 s has found
    // its note: the band moves there and the flight goes on (the result judges the note it settled on too).
    if (L.target == null && f0) {
        (L.recent = L.recent || []).push({ t: now, f0 }); while (L.recent[0].t < now - 600) L.recent.shift();
        if (L.lostAt != null && L.recent.length >= 20 && now - L.recent[0].t >= 550) {
            const m = [...L.recent.map((p) => p.f0)].sort((a, b) => a - b)[L.recent.length >> 1];
            if (L.recent.every((p) => Math.abs(1200 * Math.log2(p.f0 / m)) <= (L.half || 30))) { L.refHz = m; L.lostAt = null; L.offSince = null; L.refound = (L.refound || 0) + 1; }
        }
    }
    if (!f0 || L.lostAt != null) return;
    if (L.refHz == null) {
        if (el < 700) { L.fs.push(f0); return; }
        const fs = L.fs.length ? [...L.fs].sort((x, y) => x - y) : [f0];
        L.refHz = fs[fs.length >> 1];
    }
    if (el < 700) return;
    const c = 1200 * Math.log2(f0 / L.refHz);
    if (Math.abs(c) > (L.half || 30)) { L.offSince = L.offSince ?? now; if (now - L.offSince >= 400) L.lostAt = L.offSince; } else L.offSince = null;
}
function slice(arr, t0, t1) { return arr.filter((p) => p.t >= t0 && p.t <= t1); }
// Framing verdicts in [t0, t1], starting with the one in force at t0.
function framingLog(t0, t1) {
    const before = validLog.filter((x) => x.t <= t0).at(-1);
    return [...(before ? [{ t: t0, name: before.name }] : []), ...validLog.filter((x) => x.t > t0 && x.t <= t1)];
}

function finishAttempt(endAt = null) {
    const onset = modeInfo.onset ?? modeInfo.start;
    const end = endAt ?? Date.now();
    const t0 = Math.min(onset - 9000, modeInfo.start - 2000);
    const att = {
        id: `a${Date.now()}`,
        n: nextNo(data.attempts),
        createdAt: new Date().toISOString(),
        exercise: $('exercise').value.trim() || 'Long tone',
        targetMidi: modeInfo.live ? modeInfo.live.target : currentTarget(),
        task: modeInfo.flight && noteTask === 'swell' ? 'swell' : undefined,
        vowel: modeInfo.flight ? (VOWELS[data.vowel] ? data.vowel : 'ah') : undefined,
        withCardio,
        plannedBreath: series ? plannedBreath(series.i) : undefined,
        inhaleWindow: series && series.inFrom ? [series.inFrom, series.inTo] : undefined,
        audio: slice(live.audio, t0, end).map((p) => ({ t: p.t, f0: (p.f0 ?? p.fq) ? +(p.f0 ?? p.fq).toFixed(2) : null, db: +p.db.toFixed(1) })),
        chest: slice(live.chest, t0, end),
        abdomen: slice(live.abdomen, t0, end),
        pulse: slice(live.pulse, t0 - 10000, end),
        // What the SDK said about its own measurement (kept for the verdict and "details").
        conf: slice(live.br, t0, end).map((p) => ({ t: p.t, c: +(+p.c).toFixed(1) })),
        valid: framingLog(t0, end),
        cameraOnAt: firstChestAt,
        vitals: preVitals(onset),
        afterCalm: data.lastCalmAt != null && Date.now() - data.lastCalmAt < 10 * 60000 ? true : undefined,
        exp: modeInfo.exp,
        band: modeInfo.live?.half && modeInfo.live.half !== 30 ? modeInfo.live.half : undefined,
        liveOnset: modeInfo.onset ?? undefined, // the note heard live (the take may also hold the end of the one before)
        liveOffset: modeInfo.onset != null ? (modeInfo.offset ?? modeInfo.lastVoiced ?? undefined) : undefined,
    };
    // Each attempt keeps the calibration it was recorded with: a later calibration in
    // another place must not rescale old attempts.
    if (data.calib) att.calib = { tidalAmp: data.calib.tidalAmp, sign: data.calib.sign, at: data.calib.at };
    att.result = analyseAttempt(att, att.calib || data.calib);
    data.attempts.push(att);
    store.save(data);
    if (modeInfo.flight && att.result.ok) sessionFlights.push(att.id);
    mode = 'idle';
    if (series) {
        if (series.i < SERIES_NOTES) { mode = 'resting'; series.restUntil = Date.now() + SERIES_REST_MS; }
        else endSeries(`SERIES DONE · ${SERIES_NOTES} notes`);
    } else if (standing) bigCue(`NOTE ${standingNotes} DONE`, att.result.ok ? `${att.result.phraseS.toFixed(1)} s · press space for the next note` : 'No long note found · press space to try again', '');
    selectedId = att.id;
    renderAttempts();
    renderResult(att, true);
    const bandMove = att.result.ok && !exp && !att.task ? maybeFinerBand(att) : false;
    if (bandMove === true) setTimeout(() => celebrate('Level up!', `Your in-tune zone is now ${bandName(att.targetMidi).split(',')[0]}: notes must stay closer to the pitch`), 2800);
    else if (bandMove === 'wider') stickyCoach = { text: 'The in-tune zone is a little wider again', sub: 'A few notes in a row were hard to keep on the pitch: practise with the wider zone, it gets finer again when your notes hold.', cls: '' };
    refreshButtons();
    expAfterNote(att);
    recStop(att.id);
    ownAfterNote(att);
    if (listening && !exp && !series && view === 'note') {
        // Keep this note on the live graph, against its own in-tune band (as in its result).
        const r = att.result;
        if (r.ok && r.targetMidi != null) {
            const refHz = midiToHz(r.targetMidi) * (att.targetMidi == null && r.pitch ? Math.pow(2, r.pitch.startCents / 1200) : Math.pow(2, r.pitch?.octave || 0));
            // Its rings stay too, where they were flown: passed or missed, at the height they were on.
            const Lv = modeInfo.live, on = modeInfo.onset, secs = on ? Math.floor(((modeInfo.offset ?? modeInfo.lastVoiced ?? on) - on) / 1000) : 0;
            const rings = Lv?.refHz ? Array.from({ length: secs }, (_, i) => { const sl = Lv.slots?.[i]; return { t: on + (i + 1) * 1000, pass: !!(sl && sl.n && sl.on / sl.n >= 0.6) }; }) : [];
            sessionNotes.push({ id: att.id, t0: r.onset, t1: r.offset, refHz, half: att.band ?? 30, label: `${fmt(inTune(att))} s`, rings, ringC: Lv?.refHz ? fromA4(Lv.refHz) : null });
            if (sessionNotes.length > 12) sessionNotes.shift();
        }
        startAttempt(); // listen for the next note
    }
}


// ---------------------------------------------------------------- rendering

function zoneLine(att) {
    const b = att.result.breath;
    if (!b || b.prepDepthX == null) return '';
    // Zone from the other attempts, so a note never judges itself.
    const z = inhaleZone(data.attempts.filter((a) => a.id !== att.id), att.calib?.at);
    const v = zoneVerdict(b.prepDepthX, z);
    if (!v) return '';
    const range = `${fmt(z.lo)}–${fmt(z.hi)}×`;
    return v === 'in' ? `<br><b class="ok-text">in your zone ✓</b> (${range})` : `<br><b class="warn-text">${v === 'below' ? 'smaller' : 'bigger'} than your zone</b> (${range})`;
}

// Seconds in tune from note-on (falls back to the note length when there is no pitch).
const inTune = (a) => a.result.pitch?.inTuneS ?? a.result.phraseS;
// Takes are compared within a group: the same chosen target note, or all "Auto" takes (the note
// was not aimed at, so it is your long note on any pitch).
const groupOf = (a) => (a.task === 'swell' ? 's' : '') + (a.targetMidi != null ? `t${a.targetMidi}` : 'auto'); // a swell is its own kind of take
// Stars for a flight, against the earlier flights on the same note (see flight.js).
function starsOf(att) {
    if (!att?.result.ok) return 0;
    return noteStars(att.result, att.task);
}
const groupName = (a) => (a.targetMidi != null ? midiName(a.targetMidi) : 'any note');
function vsLine(att) {
    const bs = bestOf(att), nm = groupName(att);
    const a = att.result;
    if (!bs) return `<div class="vs muted">Your first take on ${nm}: it becomes your record to beat.</div>`;
    const b = bs.result, d = inTune(att) - inTune(bs);
    const br = a.breath?.prepDepthX != null && b.breath?.prepDepthX != null ? ` · breath in ${fmt(a.breath.prepDepthX)}× now, ${fmt(b.breath.prepDepthX)}× then` : '';
    if (d >= 0.3) return `<div class="vs"><b class="ok-text">New record on ${nm} ✓</b> in tune ${fmt(inTune(att))} s, ${fmt(d)} s more than your previous best (take ${no(bs)}, dashed on the timeline)${br}.</div>`;
    return `<div class="vs">Your best on ${nm}: take ${no(bs)}, in tune ${fmt(inTune(bs))} s (dashed on the timeline). This take: ${Math.abs(d) < 0.3 ? 'as good' : `${fmt(-d)} s short of it`}${br}.</div>`;
}
function deltaS(att) {
    const bs = bestOf(att);
    if (!bs) return '';
    const d = inTune(att) - inTune(bs);
    return `<span class="d${Math.abs(d) < 0.3 ? ' same' : d < 0 ? ' down' : ''}">${d >= 0 ? '+' : '−'}${fmt(Math.abs(d))} s vs your best (take ${no(bs)})</span>`;
}
// What the pitch did, in words, and the likely reason: lost late (last 30 % of the note) points to
// the air running out; lost early or off from the start is about the note itself.
function tuneStory(att) {
    const r = att.result, p = r.pitch;
    if (!p) return '';
    const target = att.targetMidi != null;
    if (!p.lostCause) return `<b class="ok-text">in tune to the end ✓</b>`;
    if (p.lostCause === 'start') return target ? `<b class="warn-text">off ${midiName(r.targetMidi)} from the start</b> (${sgn(p.startCents)}¢${Math.abs(p.startCents) >= 70 ? `, you sang ${midiName(r.targetMidi + Math.round(p.startCents / 100))}` : ''}): the note itself, not the breath`
        : '<b class="warn-text">the pitch moved away right after the start</b>: the note itself, not the breath';
    const at = `went ${p.lostDir} at ${fmt(p.inTuneS)} s`;
    if (p.lostCause === 'late') {
        const z = r.breath?.prepDepthX != null ? zoneVerdict(r.breath.prepDepthX, inhaleZone(data.attempts.filter((a) => a.id !== att.id), att.calib?.at)) : null;
        return `<b class="warn-text">${at}</b>, in the last third of the note: most likely the air running out${z === 'below' ? ', after a breath smaller than your zone' : ''}`;
    }
    return `<b class="warn-text">${at}</b>, early in the note: not from running out of air, ${target ? 'the pitch slid off the note' : 'the pitch slid away from where you started'}`;
}

// Breath before the note in words, compared with the breath before your best notes.
function breathWords(att) {
    const r = att.result, b = r.breath, cam = r.camera?.status;
    if (!b || b.prepDepthX == null || b.prepClear === false || cam === 'none' || (cam === 'partial' && r.camera.where === 'before')) return null;
    const z = inhaleZone(data.attempts.filter((a) => a.id !== att.id), att.calib?.at);
    const v = zoneVerdict(b.prepDepthX, z);
    const size = b.prepDepthX < 1.6 ? 'A small breath' : b.prepDepthX < 3 ? 'A medium breath' : 'A deep breath';
    if (v === 'in') return { text: `${size}, like before your best notes ✓`, v, short: 'breath ✓' };
    if (v === 'below') return { text: `${size}: smaller than before your best notes`, v, short: 'smaller breath' };
    if (v === 'above') return { text: `${size}: bigger than before your best notes`, v, short: 'bigger breath' };
    return { text: size, v: null, short: size.slice(2).toLowerCase() };
}
// Why the note ended, and one thing to try. Lost late (last 30 % of the note) points to the air;
// lost early or off from the start is about the note itself.
function causeAdvice(att) {
    const r = att.result, p = r.pitch, tgt = att.targetMidi != null, bw = breathWords(att);
    if (!p) return { cause: 'There was no clear pitch in this take, so only its length was measured.', tip: 'Sing an open “ah” on one comfortable note.' };
    if (!p.lostCause) return { cause: 'You stayed in tune until you stopped ✓', tip: nextStarTip(att) };
    if (p.lostCause === 'start' && tgt && (p.onNoteS ?? 0) >= 1 && p.foundAtS != null) return { cause: `You found ${midiName(r.targetMidi)} after ${fmt(p.foundAtS)} s and were on it for ${fmt(p.onNoteS)} s in all. Stars count the time in tune from the start, so the next win is landing on it right away.`, tip: 'Hum the note quietly first, then start the “ah” on that same pitch.' };
    if (p.lostCause === 'start') return tgt
        ? { cause: `The note was off ${midiName(r.targetMidi)} from the start${Math.abs(p.startCents) >= 70 ? ` (you sang ${midiName(r.targetMidi + Math.round(p.startCents / 100))})` : ''}: that is about finding the note, not the breath.`, tip: 'Hum the note quietly first, then sing it.' }
        : { cause: 'The pitch moved away right after the start: that is about the note, not the breath.', tip: 'Start a little softer and let the note settle before you hold it.' };
    const dir = p.lostDir === 'flat' ? 'slipped low' : p.lostDir === 'sharp' ? 'crept up' : 'moved off';
    if (p.lostCause === 'late') return { cause: `Your voice ${dir} at ${fmt(p.inTuneS)} s, near the end: most likely the air was running out${bw?.v === 'below' ? ', after a smaller breath than before your best notes' : ''}.`, tip: 'Take a slightly deeper breath before the note, and let it out slowly.' };
    return { cause: `Your voice ${dir} at ${fmt(p.inTuneS)} s while you still had air, so it was the note, not the breath.`, tip: 'Keep the sound steady and bright through the middle of the note.' };
}
// One thing to try, from the first star still missing (the swell has its own).
function nextStarTip(att) {
    const miss = noteChecks(att.result, att.task).find((c) => !c.ok);
    if (!miss) return 'Five stars. Next time try another note, or another sound.';
    if (att.task === 'swell') return /louder/.test(miss.text) ? 'Start really soft, then let the sound grow slowly, without pushing.'
        : /soft/.test(miss.text) ? 'After the loudest point, let the sound get quieter just as slowly as it grew.'
        : /middle/.test(miss.text) ? `Make it about ${SWELL_S} s: grow for half of it, fade for the other half.` : 'Keep the note in place while it gets louder: louder tends to pull it up.';
    if (/goal/.test(miss.text)) return `Aim for ${GOAL_S} s at an easy volume: a calm breath in, then let the air out slowly.`;
    if (/even/.test(miss.text)) return 'Sing a little softer and keep the sound even, like a straight line.';
    if (/clean/.test(miss.text)) return 'End the note while the sound is still even: stop before the air runs out, no squeezing.';
    return 'Keep the same breath and the same easy sound.';
}
function compareLine(att) {
    const bs = bestOf(att), nm = groupName(att);
    const prev = data.attempts.slice(0, data.attempts.indexOf(att)).filter((a) => a.result.ok && groupOf(a) === groupOf(att)).at(-1);
    if (!bs) return `Your first long note on ${nm}: now it is the one to beat.`;
    const d = inTune(att) - inTune(bs);
    if (d >= 0.3) return `<b class="ok-text">New record on ${nm} ✓</b> ${fmt(d)} s longer than your best before (take ${no(bs)}).`;
    const last = prev && prev !== bs ? ` · last time ${fmt(inTune(prev))} s` : '';
    const today = new Date(att.createdAt).toDateString();
    const first = data.attempts.find((a) => a.result.ok && groupOf(a) === groupOf(att) && new Date(a.createdAt).toDateString() === today);
    const gain = first && first !== att ? inTune(att) - inTune(first) : 0;
    const warm = gain >= 0.3 ? `<br><span class="ok-text">${icon('sparkle')} ${fmt(gain)} s longer than your first try today</span>` : '';
    return `Your record on ${nm}: <b>${fmt(inTune(bs))} s</b> (take ${no(bs)})${last}.${warm}`;
}
function renderResult(att, fresh = false) {
    if (!att) { clearResult(); refreshButtons(); return; }
    if (fresh && att.result.ok) {
        const bs = bestOf(att);
        if (!att.exp && starsOf(att) === 5) celebrate('Five stars!', att.task === 'swell' ? 'a clean swell: soft, loud, soft' : 'even, in tune, and a clean ending');
    }
    const r = att.result;
    const head = `<div class="r-sub muted">Long Flight · ${r.targetMidi != null ? (att.targetMidi != null ? midiName(r.targetMidi) + (r.pitch?.octave ? ` (sung ${Math.abs(r.pitch.octave) > 1 ? Math.abs(r.pitch.octave) + ' octaves' : 'an octave'} ${r.pitch.octave < 0 ? 'lower' : 'higher'})` : '') : `any note (${midiName(r.targetMidi)})`) : 'any note'} · take ${no(att)} · ${whenText(att.createdAt)}</div>`;
    if (!r.ok) { showResult('att', `<div class="r-head"><div class="r-big small">No long note found</div>${head}</div><div class="r-tip"><b>Next time:</b> breathe in, then sing one steady “ah” for at least 2 seconds.</div>`); return; }
    const p = r.pitch, b = r.breath, pu = r.pulse;
    const cam = r.camera || { status: 'unknown' };
    const prepBad = cam.status === 'none' || (cam.status === 'partial' && cam.where === 'before');
    const noteBad = cam.status === 'none' || (cam.status === 'partial' && cam.where === 'during');
    const lowChest = noteBad || (b && b.talkingShare != null && b.talkingShare > 0.3);
    const tip = advice(cam.reason);
    const ca = causeAdvice(att), bw = breathWords(att);
    const breathLine = bw ? `<div class="r-line"><b>Breath before the note:</b> ${bw.text}</div>`
        : prepBad ? `<div class="r-line muted">The camera couldn’t see your breath before this note. ${tip}</div>` : '';
    // Long Flight: stars for this flight, and the flights of this run to click through.
    const stars = att.exp ? '' : starsHtml(starsOf(att), 5);
    // What each star was for (a teacher's checklist): the ones still to get are the next thing to work on.
    const checks = att.exp ? [] : noteChecks(r, att.task);
    const checkList = checks.length ? `<ul class="r-checks">${checks.map((c) => `<li class="${c.ok ? 'ok' : 'no'}">${c.ok ? '★' : '☆'} ${esc(c.text)}</li>`).join('')}</ul>` : '';
    const run = sessionFlights.includes(att.id) && sessionFlights.length > 1 ? sessionFlights.map((id) => data.attempts.find((a) => a.id === id)).filter(Boolean) : [];
    const flights = run.length ? `<div class="flights">${run.map((a, k) => `<button class="flight${a.id === att.id ? ' sel' : ''}" data-id="${a.id}">${k + 1} · ${a.result.targetMidi != null ? midiName(a.result.targetMidi) : ''} ${fmt(inTune(a))} s<span class="fs">${starsText(starsOf(a), 5)}</span></button>`).join('')}</div>` : '';
    const big = att.task === 'stairs' && p ? `On ${midiName(r.targetMidi)} for <b>${fmt(p.onNoteS ?? 0)} s</b> <span class="of">${(p.onNoteS ?? 0) >= 2 ? 'step passed ✓' : `of ${fmt(r.phraseS)} s · 2 s pass the step`}</span>`
        : p && p.lostCause === 'start' && att.targetMidi != null && (p.onNoteS ?? 0) >= 1 && p.foundAtS != null ? `On ${midiName(r.targetMidi)} for <b>${fmt(p.onNoteS)} s</b> <span class="of">found after ${fmt(p.foundAtS)} s · in tune from the start: 0 s</span>`
        : p ? `In tune for <b>${fmt(p.inTuneS)} s</b>${p.inTuneS < r.phraseS - 0.3 ? ` <span class="of">of ${fmt(r.phraseS)} s</span>` : ''}` : `Note held <b>${fmt(r.phraseS)} s</b>`;
    const summary = [
        `<div class="r-head">${stars}${checkList}<div class="r-big">${big}${cam.status === 'ok' ? `<span class="cam-ok" title="Breathing measured">${icon('camera')}${icon('check')}</span>` : ''}</div>${head}</div>`,
        att.task === 'swell' ? '' : `<div class="r-line">${compareLine(att)}</div>`,
        `<div class="r-why">${ca.cause}</div>`,
        breathLine,
        `<div class="r-tip"><b>Next time:</b> ${ca.tip}</div>`,
        `<div class="r-actions">${listenBtn(att.id)}${takeBtn(att.id)}<button id="btn-del" class="mini ghost" data-id="${att.id}">Not a note? Remove it</button></div>`,
        flights,
    ].join('');
    const pu0 = pu?.before, pu1 = pu?.after, pd = pu0 != null && pu1 != null ? Math.round(pu1 - pu0) : null;
    const endWord = !p || !Number.isFinite(p.sagCents) ? null : p.sagCents < -15 ? 'slid a little low' : p.sagCents > 15 ? 'crept a little high' : 'held level';
    const endSub = [p?.driftAtS != null ? `started to drift at ${fmt(p.driftAtS)} s` : '', p?.breakAtS != null ? `voice cracked at ${fmt(p.breakAtS)} s (not counted)` : ''].filter(Boolean).join(' · ');
    const breathOk = !prepBad && b && b.prepDepthX != null && b.prepClear !== false;
    const more = [
        '<div class="tiles">',
        stat('In tune', p ? `${fmt(p.inTuneS)} s <span class="of">of ${fmt(r.phraseS)} s</span>` : ND, p ? deltaS(att) || 'from the start of the note' : 'no clear pitch in this take', false, 'check'),
        stat('Breath before the note', breathOk ? breathSize(b.prepDepthX) : ND,
            breathOk ? ((bw?.v === 'in' ? 'like before your best notes' : bw?.v === 'below' ? 'smaller than before your best notes' : bw?.v === 'above' ? 'bigger than before your best notes' : 'compared with your quiet breath')
                + (b.prepPeakBeforeS > 1 ? ` · full ${fmt(b.prepPeakBeforeS, 0)} s before you sang` : '')) : 'the camera didn’t see it clearly', !breathOk, 'breath'),
        stat('Tuning', p ? (p.oneNote === false ? 'moving' : tuneWord(p.centsFromTarget)) : ND,
            p ? (p.oneNote === false ? 'the pitch moved between notes' : att.targetMidi != null ? `on ${midiName(r.targetMidi)}` : `nearest note: ${midiName(r.targetMidi)}`) : '', false, 'target'),
        stat('Steadiness', p && p.wobbleCents != null ? steadyWord(p.wobbleCents) : ND, p?.vibrato ? 'with vibrato: a regular wave in the voice' : 'straight tone, no vibrato', false, 'wave'),
        stat('Towards the end', endWord ?? ND, endSub, false, 'slope'),
        stat('Voice', p ? (p.levelDropAtS != null ? `got quieter at ${fmt(p.levelDropAtS)} s` : 'stayed strong') : ND, '', false, 'volume'),
        stat('Pulse', pd == null ? ND : Math.abs(pd) < 3 ? 'about the same' : pd > 0 ? 'a little higher after' : 'a little lower after',
            pd == null ? (att.withCardio ? 'still warming up' : '') : `${fmt(pu0, 0)} → ${fmt(pu1, 0)} beats a minute`, pd == null, 'heart'),
        '</div>',
        cam.status === 'unknown' ? '' : `<div class="muted small cam-words">${icon('camera')} Before the note the camera ${camWord(cam.prep)}; during the note it ${camWord(cam.note)}.</div>`,
    ].join('');
    showResult('att', summary, more, true);
    wireListen(); wireTakeBtn();
    for (const b of $('result').querySelectorAll('.flight')) b.onclick = () => { const a = data.attempts.find((x) => x.id === b.dataset.id); if (a) { selectedId = a.id; renderResult(a); refreshButtons(); } };
    const del = $('btn-del');
    if (del) del.onclick = () => {
        // Not a note (talking, a cough, music): take it out of the records, as if it never happened.
        data.attempts = data.attempts.filter((a) => a.id !== del.dataset.id);
        sessionNotes = sessionNotes.filter((n) => n.id !== del.dataset.id);
        store.save(data);
        selectedId = null; clearResult(); renderAttempts();
        flash = listening ? { title: 'Removed', sub: 'Sing the next note whenever you are ready.', until: Date.now() + 3000 } : null;
        refreshButtons();
    };
}

function attemptLine(a) {
    const r = a.result;
    if (!r.ok) return 'no note found';
    const bw = breathWords(a);
    const parts = [r.pitch ? `${fmt(r.pitch.inTuneS)} s in tune` : `${fmt(r.phraseS)} s`];
    parts.push(bw ? bw.short : r.camera?.status === 'none' ? 'breath not seen' : '');
    if (a.exp) parts.push(`experiment ${a.exp.cond}`);
    return parts.filter(Boolean).join(' · ');
}

function renderAttempts() {
    const list = $('attempts');
    $('att-count').textContent = data.attempts.length ? `(${data.attempts.length})` : '';
    list.innerHTML = '';
    const prevId = bestOf(current() || data.attempts.at(-1))?.id;
    data.attempts.forEach((a, i) => {
        const d = document.createElement('div');
        d.className = 'att' + (a.id === selectedId ? ' sel' : '') + (a.id === prevId ? ' prev' : '');
        d.style.setProperty('--c', PALETTE[i % PALETTE.length]);
        d.innerHTML = `<span class="t">${a.targetMidi != null ? midiName(a.targetMidi) : 'Any note'} <span class="muted">#${no(a)}</span></span>
            <span class="muted">${whenText(a.createdAt)}</span>
            <span class="m">${attemptLine(a)}</span>`;
        d.onclick = () => openItem('att', a);
        list.prepend(d); // newest first
    });
    renderRecords();
    renderProgress();
    renderInsight();
    renderSongs();
    renderExpList();
}

// Progress: every good take on one chart; the focus note is the shown take's, else the latest.
let progressHits = [];
function renderProgress() {
    const ok = data.attempts.filter((a) => a.result.ok);
    const fa = current() || ok.at(-1), focus = fa ? groupOf(fa) : null;
    const items = ok.map((a) => {
        const z = measuredInhale(a) ? zoneVerdict(a.result.breath.prepDepthX, inhaleZone(data.attempts.filter((b) => b.id !== a.id), a.calib?.at)) : null;
        return { id: a.id, n: a.n, sample: a.sample, inTune: inTune(a), len: a.result.phraseS, zone: z || (measuredInhale(a) ? 'unknown' : null), focus: groupOf(a) === focus, sel: a.id === selectedId };
    });
    // A measured breath before the zone exists counts as "in" colour-wise only when a zone exists.
    for (const it of items) if (it.zone === 'unknown') it.zone = null;
    progressHits = drawProgress($('overlay'), items, { focusName: fa ? groupName(fa) : '' });
    $('progress-title').textContent = `Long notes${fa ? ` on ${groupName(fa)}` : ''} · seconds in tune`;
}

function renderInsight() {
    // Only attempts whose inhale before the note the camera could measure.
    const ok = data.attempts.filter((a) => a.result.ok && a.result.breath && a.result.breath.prepDepthX != null
        && a.result.camera?.status !== 'none' && !(a.result.camera?.status === 'partial' && a.result.camera.where === 'before'));
    const el = $('insight');
    if (ok.length < 4) { el.innerHTML = `${4 - ok.length} more long note${4 - ok.length === 1 ? '' : 's'} with the camera on, and you will see how your breath and your notes go together.`; return; }
    const res = pearson(ok.map((a) => a.result.breath.prepDepthX), ok.map(inTune));
    const lines = [];
    // A pattern needs breaths of different sizes and enough notes: four small breaths of nearly the same
    // size say nothing about deeper ones (a correlation of 4 points is mostly chance).
    const sizes = new Set(ok.map((a) => breathSize(a.result.breath.prepDepthX)));
    if (sizes.size < 2) lines.push(`So far every breath before a note was <b>${[...sizes][0]}</b>. Try one note after a deeper breath to see what changes.`);
    else if (res && ok.length < 6) lines.push(`${6 - ok.length} more long note${6 - ok.length === 1 ? '' : 's'}, and you will see whether a deeper breath helps your notes.`);
    else if (res) {
        const a = Math.abs(res.r), strength = a > 0.7 ? 'A clear pattern' : a > 0.4 ? 'A pattern' : a > 0.2 && ok.length >= 8 ? 'A slight pattern' : null;
        lines.push(strength ? `<b>${strength}:</b> after a deeper breath your notes stay in tune ${res.r > 0 ? 'longer' : 'shorter'} (${res.n} notes).`
            : `So far, how deeply you breathe in and how long your notes stay in tune don’t go together (${res.n} notes): the note itself matters more for you right now.`);
    }
    const z = zoneFor(data.calib?.at);
    if (z.ready) {
        const mid = (z.lo + z.hi) / 2, size = mid < 1.6 ? 'small' : mid < 3 ? 'medium' : 'deep';
        const pc = (x) => Math.max(0, Math.min(100, (100 * x) / 4));
        lines.push(`Your best notes start after a <b>${size} breath</b>. ${Math.round(z.inZoneShare * 100)}% of your notes started with a breath like that.`
            + `<div class="zone-bar" title="Breath before your best notes"><div class="zb-fill" style="left:${pc(z.lo)}%;width:${pc(z.hi) - pc(z.lo)}%"></div><span class="zb-q" style="left:${pc(1)}%">your quiet breath</span><span class="zb-l">small</span><span class="zb-m">medium</span><span class="zb-r">deep</span></div>`);
    } else if (data.calib?.at && z.need) {
        // Breath sizes are measured against the quiet breath, so the zone starts again after each one.
        lines.push(`${icon('breath')} <b>${z.need} more long note${z.need === 1 ? '' : 's'}</b> and you will see which breath comes before your best notes. `
            + '<span class="muted">It is counted from your latest quiet breath, because breath sizes are measured against it.</span>');
    }
    el.innerHTML = lines.join('<br>') + '<span class="muted small">A pattern in your practice, not a diagnosis.</span>';
}
function renderRecords() {
    const el = $('records');
    if (!el) return;
    const ok = data.attempts.filter((a) => a.result.ok);
    const best = ok.length ? ok.reduce((x, y) => (inTune(y) > inTune(x) ? y : x)) : null;
    const weekAgo = Date.now() - 7 * 86400000;
    const old = ok.filter((a) => Date.parse(a.createdAt) < weekAgo);
    const oldBest = old.length ? Math.max(...old.map(inTune)) : null;
    const gain = best && oldBest != null && Date.parse(best.createdAt) >= weekAgo ? inTune(best) - oldBest : 0;
    const songs = (data.songs || []).filter((x) => x.result.ok);
    // The song take with the most phrases clean to the end (a tie goes to the larger share).
    const bs = songs.length ? songs.reduce((x, y) => (y.result.cleanN > x.result.cleanN || (y.result.cleanN === x.result.cleanN && y.result.cleanN / y.result.phrases.length > x.result.cleanN / x.result.phrases.length) ? y : x)) : null;
    const w = weekStats();
    const card = (ic, k, v, sub, extra = '') => `<div class="rec card"><div class="k">${icon(ic)}${k}</div><div class="v">${v}</div><div class="s muted">${sub}</div>${extra}</div>`;
    el.innerHTML = card('trophy', 'Longest note in tune', best ? `${fmt(inTune(best))} s` : '—', best ? `${groupName(best)} · ${whenText(best.createdAt)}${gain >= 0.3 ? ` · <span class="ok-text">+${fmt(gain)} s this week</span>` : ''}` : 'sing a long note')
        + card('music', 'Song phrases clean to the end', bs ? `${bs.result.cleanN} of ${bs.result.phrases.length}` : '—', bs ? (bs.title ? esc(bs.title) : `Song ${no(bs)}`) : 'sing a song')
        + card('sprout', 'This week', `${w.days} practice day${w.days === 1 ? '' : 's'}`, w.seconds < 60 ? `${w.seconds} s of singing` : `${w.minutes} min of singing`, garden());
    $('pr-week').textContent = '';
}
// One flower for every day you practised this week (Monday to Sunday). Missed days stay as soil:
// nothing is lost, the week simply starts again.
function garden() {
    const now = new Date(), mon = new Date(now); mon.setHours(0, 0, 0, 0); mon.setDate(mon.getDate() - ((mon.getDay() + 6) % 7));
    const days = new Set();
    const add = (iso) => { const t = new Date(iso); if (t >= mon) days.add(t.toDateString()); };
    data.attempts.forEach((a) => add(a.createdAt)); (data.songs || []).forEach((g) => add(g.createdAt)); (data.checks || []).forEach((c) => add(c.at));
    const cells = Array.from({ length: 7 }, (_, i) => {
        const d = new Date(mon); d.setDate(mon.getDate() + i);
        const did = days.has(d.toDateString()), today = d.toDateString() === now.toDateString(), future = d > now && !today;
        const pet = ['p1', 'p2', 'p3'][i % 3];
        const pic = did ? `<svg viewBox="0 0 24 32" class="flower ${pet}"><path class="stem" d="M12 31V15"/><path class="lf" d="M12 24q-6-1-7-6q6 0 7 6z"/><g class="petals"><circle cx="12" cy="7" r="4"/><circle cx="17" cy="11" r="4"/><circle cx="7" cy="11" r="4"/><circle cx="9" cy="16" r="4"/><circle cx="15" cy="16" r="4"/></g><circle class="mid" cx="12" cy="12" r="3"/></svg>`
            : `<svg viewBox="0 0 24 32" class="seed${today ? ' is-today' : ''}${future ? ' future' : ''}"><ellipse cx="12" cy="29" rx="7" ry="2.2"/>${today ? '<path class="stem" d="M12 28v-4"/><path class="lf" d="M12 25q-3-1-4-4q3 0 4 4z"/>' : ''}</svg>`;
        return `<div class="g-day${did ? ' did' : ''}" title="${d.toLocaleDateString([], { weekday: 'long' })}${did ? ': you practised' : ''}" style="--i:${i}">${pic}<span>${'MTWTFSS'[i]}</span></div>`;
    }).join('');
    return `<div class="garden">${cells}</div>`;
}

const current = () => data.attempts.find((a) => a.id === selectedId) || null;
// The take this one is compared with: your best earlier take on the same note (most seconds in
// tune). One earlier take may be a fluke; your record is what you are trying to beat.
function bestOf(att) {
    if (!att || !att.result.ok) return null;
    const before = data.attempts.slice(0, data.attempts.indexOf(att)).filter((a) => a.result.ok && groupOf(a) === groupOf(att));
    return before.length ? before.reduce((x, y) => (inTune(y) > inTune(x) ? y : x)) : null;
}
let legendKey = '';
function setLegend(key, html) { if (key !== legendKey) { legendKey = key; $('legend').innerHTML = html; } }
const LG = (cls, color, text) => `<span><i class="${cls}" style="${color ? `background:${color}` : ''}"></i>${text}</span>`;

function drawLive(now) {
    const L = modeInfo.live;
    $('live-key').hidden = !(view === 'song' && mode === 'song' && modeInfo.follow);
    if (view === 'song') {
        const singing = mode === 'song';
        $('live-k').textContent = singing ? 'Singing' : 'Song';
        $('live-sec').textContent = singing ? `${Math.round((now - modeInfo.start) / 1000)} s` : '';
        if (singing) songScene(now); else drawLivePitch($('live-pitch'), [], { t0: now - 6000, t1: now + 4000, kind: 'notes', name: midiName, backdrop: (c, w, h) => drawSky(c, w, h, now) });
        return;
    }
    if (!L) return;
    const singing = mode === 'singing' || mode === 'recovering';
    const end = mode === 'recovering' ? modeInfo.offset : now;
    const sec = singing && modeInfo.onset ? Math.max(0, ((L.lostAt ?? end) - modeInfo.onset) / 1000) : 0;
    $('live-k').textContent = mode === 'armed' ? 'Breathe in, then sing' : L.lostAt != null ? 'In tune for' : 'In tune';
    $('live-sec').textContent = `${sec.toFixed(1)} s`;
    $('live-sec').classList.toggle('lost', L.lostAt != null);
    const scale = Math.max(10, (L.best || 0) * 1.25, sec + 2);
    $('live-fill').style.width = `${(100 * sec / scale).toFixed(1)}%`;
    $('live-fill').classList.toggle('lost', L.lostAt != null);
    $('live-rec').hidden = !L.best;
    if (L.best) { $('live-rec').style.left = `${(100 * L.best / scale).toFixed(1)}%`; $('live-rec-t').textContent = `record ${fmt(L.best)} s`; }
    if (listening) { // Long Flight: notes in a row at their real pitch, the bird flies through the rings
        const g = drawRun(now, L);
        const hint = g ? birdScene(g, now, L, g.pts, singing) : null;
        $('live-k').textContent = mode === 'armed' ? ($('live-k').textContent || 'Breathe in, then sing') : L.lostAt != null ? 'In tune for' : 'Flying in tune';
        $('live-rings-k').textContent = 'Rings'; $('live-rings').parentNode.hidden = false;
        $('live-rings').textContent = singing ? String(L.rings || 0) : '0';
        $('live-goal').textContent = L.target != null ? `aim: ${midiName(L.target)}` : '';
        // One note: change the note right here between notes (not while singing one).
        const canPick = noteTask !== 'free' && !exp && !series;
        $('live-pick').hidden = !canPick;
        if (canPick) { const busy = mode === 'singing'; $('lp-down').disabled = $('lp-up').disabled = busy; $('live-pick').title = busy ? 'Change the note after this one' : ''; }
        $('live-legend').textContent = hint || 'fly through the rings: each one is a second on the note · end gently to land';
        return;
    }
    const pts = since(live.audio, Math.max(now - 8000, modeInfo.start)).filter((p) => (p.f0 ?? p.fq)
        && (modeInfo.noteC == null || Math.abs(1200 * Math.log2((p.f0 ?? p.fq) / 440) - modeInfo.noteC) <= 250)).map((p) => ({
        t: p.t, v: L.refHz ? 1200 * Math.log2((p.f0 ?? p.fq) / L.refHz) : 100 * (hzToMidi(p.f0 ?? p.fq) - Math.round(hzToMidi(p.f0 ?? p.fq))),
    }));
    const g = drawLivePitch($('live-pitch'), pts, { t0: now - 8000, t1: now + BIRD_AHEAD_MS, kind: 'cents', half: L.half || 30 });
    if (g) { g.center = 0; g.rest = 0; }
    const hint = g ? birdScene(g, now, L, pts, singing) : null;
    $('live-legend').textContent = (hint ? hint + ' · ' : '') + (L.target != null ? `your voice · the band is “in tune” on ${midiName(L.target)}` : 'your voice · the band is “in tune” around the note you settle on');
}

// ---- notes in a row (listening): one real pitch scale, cents from A4
let runView = null, hop = null, runKey = null; // runView: eased centre and half-range of the scale; hop: the bird's height
const fromA4 = (f) => 1200 * Math.log2(f / 440);
// Live pitch on the real scale. A tracker octave slip (exactly an octave off the last few frames)
// is folded back, so it does not throw the line to the edge.
function runPts(from, to, center = null) {
    const out = [], win = [];
    let last = null;
    for (let i = firstAt(live.audio, from); i < live.audio.length; i++) {
        const p = live.audio[i], f = p.f0 ?? p.fq;
        if (p.t > to) break;
        if (!f) continue;
        if (center != null) { // only what belongs to the note (music or talking around it is left out)
            let c = fromA4(f);
            if (Math.abs(c - center) > 700) c -= 1200 * Math.round((c - center) / 1200);
            if (Math.abs(c - center) <= 250) { out.push({ t: p.t, v: c }); last = p.t; }
            continue;
        }
        if (last != null && p.t - last > 300) win.length = 0; // a new sound: no folding across the gap
        let c = fromA4(f);
        if (win.length >= 5) {
            const ref = [...win].sort((a, b) => a - b)[win.length >> 1];
            if (Math.abs(c - ref) > 700) c -= 1200 * Math.round((c - ref) / 1200);
        }
        win.push(c); if (win.length > 15) win.shift();
        out.push({ t: p.t, v: c }); last = p.t;
    }
    return out;
}
// Long Flight's view: 8 s wide, so the rings (one a second) stand well apart. Before a flight the
// sling sits near the left edge, with the sky ahead; in flight the view stays put until the bird
// is 40 % of the way across, then follows it, so the sling scrolls away behind.
const FLY_SPAN_MS = 8000, FLY_BACK_MS = 900, FLY_LEAD = 0.4;
// The view: the current flight on the right at its usual scale (8 s, the sling near the left of
// that part, following the bird once it is 40 % across), and the notes sung before in this run
// squeezed into the left part (up to half the width): a row of strips, higher and lower, like steps.
// Edges are eased so nothing jumps when a note ends or a new one starts.
let flyEase = null;
function flightWindow(now) {
    const flying = (mode === 'singing' || mode === 'recovering') && modeInfo.onset;
    const head = flying ? (mode === 'recovering' ? modeInfo.offset : now) : now;
    const c0 = flying ? Math.max(modeInfo.onset - FLY_BACK_MS, head - FLY_SPAN_MS * FLY_LEAD) : now - FLY_BACK_MS;
    const first = sessionNotes[0];
    const past = first ? Math.max(0, Math.min(40000, c0 - (first.t0 - 400))) : 0;
    const share = past > 0 ? Math.min(0.5, past / (past + FLY_SPAN_MS)) : 0;
    const d = now - c0;
    if (!flyEase) flyEase = { d, share };
    else { flyEase.d += (d - flyEase.d) * 0.12; flyEase.share += (share - flyEase.share) * 0.08; }
    const k0 = now - flyEase.d, sh = flyEase.share, p0 = k0 - Math.max(past, 1);
    const warp = (t) => (t < k0 ? sh * Math.max(0, (t - p0) / (k0 - p0)) : sh + (1 - sh) * (t - k0) / FLY_SPAN_MS);
    return [sh > 0.01 ? p0 : k0, k0 + FLY_SPAN_MS, warp];
}
function drawRun(now, L) {
    const [t0, t1, warp] = flightWindow(now);
    const notes = sessionNotes.filter((n) => n.t1 >= t0).map((n) => ({
        t0: n.t0, t1: n.t1, center: fromA4(n.refHz), half: n.half ?? 30, label: n.label, pts: runPts(Math.max(n.t0, t0), n.t1, fromA4(n.refHz)),
    }));
    let cur = null;
    if ((mode === 'singing' || mode === 'recovering') && modeInfo.onset) {
        cur = {
            t0: modeInfo.onset, t1: mode === 'recovering' ? modeInfo.offset : t1, current: true, half: L.half || 30,
            center: L.refHz ? fromA4(L.refHz) : null, pts: runPts(Math.max(modeInfo.onset - 150, t0), mode === 'recovering' ? modeInfo.offset : now, modeInfo.noteC ?? null),
        };
        notes.push(cur);
    }
    // The scale follows the notes in view (at least ±3.5 semitones), easing so it never jumps.
    const cs = notes.filter((n) => n.center != null).map((n) => n.center);
    if (cur?.pts.length) cs.push(cur.pts.at(-1).v);
    const aim = L.target != null ? fromA4(midiToHz(L.target)) : null;
    if (aim != null) cs.push(aim);
    if (!cs.length) {
        const lastOk = data.attempts.filter((a) => a.result.ok && a.result.targetMidi != null).at(-1);
        cs.push(runView ? runView.c : fromA4(midiToHz(lastOk ? lastOk.result.targetMidi : 57)));
    }
    const mn = Math.min(...cs), mx = Math.max(...cs);
    const want = { c: (mn + mx) / 2, r: Math.max(350, (mx - mn) / 2 + 220) };
    if (!runView) runView = want;
    else { runView.c += (want.c - runView.c) * 0.06; runView.r += (want.r - runView.r) * 0.06; }
    // The background staff (owner, style A): C major in the
    // octave of the notes in view (kept while the view stays near it, so the clef does not flip).
    const midC = 69 + runView.c / 100;
    const doM = runKey && midC >= runKey.doMidi - 4 && midC <= runKey.doMidi + 16 ? runKey.doMidi : 12 * Math.floor(midC / 12);
    // The clef is chosen again when the notes have moved off the staff (not only when do changes).
    const fitRun = fitKey(doM, [Math.round(midC - doM)]);
    if (!runKey || runKey.doMidi !== doM || (fitRun.clef !== runKey.clef && Math.abs(runKey.pos(midC - doM) - 4) > 4.5)) runKey = fitRun;
    // A larger staff than elsewhere (up to 48 px a gap): the rings are as tall as the in-tune range
    // itself, so a semitone needs room to show.
    const g = drawRunPitch($('live-pitch'), { t0, t1, warp, lo: runView.c - runView.r, hi: runView.c + runView.r, notes, name: midiName,
        backdrop: (ctx, w, h) => drawSky(ctx, w, h, now), staffKey: runKey, maxGap: 48 });
    if (!g) return null;
    // Their rings too, while there is room for them (zoomed far out, the strips alone tell the story).
    for (const n of sessionNotes) if (n.ringC != null && n.t1 >= t0) for (const r of n.rings || []) {
        const rx = g.X(r.t);
        // Small and faint where the past is squeezed (no rings drawn where they would touch).
        const room = g.X(r.t) - g.X(r.t - 1000);
        // Passed rings dissolved when you flew through them (owner's effect): only the missed ones stay, pale.
        if (!r.pass && room >= 18 && rx >= g.left - 10 && rx <= g.w + 20) { g.ctx.save(); g.ctx.globalAlpha = 0.55; drawRing(g.ctx, rx, g.Y(n.ringC), Math.min(ringRy(g, n.ringC, L), room * 0.9), 'missed', 0); g.ctx.restore(); }
    }
    const lastDone = notes.filter((n) => !n.current && n.center != null).at(-1);
    g.pts = cur ? cur.pts : [];
    g.center = cur ? cur.center : null;
    g.rest = aim ?? (lastDone ? lastDone.center : runView.c);
    g.aim = aim; g.flight = true;
    // The note is written once, at the start by the clef (owner): its letter and syllable.
    const lab = aim ?? cur?.center ?? null;
    if (lab != null && g.key) {
        const m = Math.round(69 + lab / 100), nm = g.key.name(m - g.key.doMidi), so = g.key.solfa(m - g.key.doMidi);
        const oct = Math.floor((m - (nm.letter.includes('♯') ? 1 : nm.letter.includes('♭') ? -1 : 0)) / 12) - 1;
        const txt = `${nm.letter}${oct}${so ? ` · ${so}` : ''}`, x = 14, y = Math.max(g.lineY(-3), g.Y(lab) + g.gap * 2.2);
        const c = g.ctx; c.save(); c.font = `800 14px ${getComputedStyle(document.body).fontFamily}`; c.textBaseline = 'middle';
        const tw = c.measureText(txt).width; c.fillStyle = 'rgba(255,255,255,.9)'; c.beginPath(); c.roundRect(x - 8, y - 13, tw + 16, 26, 13); c.fill();
        c.fillStyle = '#0F5C50'; c.fillText(txt, x, y + 1); c.restore();
    }
    return g;
}
// The bird's height on screen: it follows small changes and hops (a short arc) to a new note.
const HOP_MS = 380;
function birdY(now, target) {
    if (!hop) hop = { y: target, at: 0 };
    if (hop.at && now - hop.at < HOP_MS) {
        const p = (now - hop.at) / HOP_MS, e = p < 0.5 ? 2 * p * p : 1 - 2 * (1 - p) * (1 - p);
        hop.y = hop.from + (target - hop.from) * e - Math.sin(Math.PI * p) * hop.lift;
        return hop.y;
    }
    if (Math.abs(target - hop.y) > 22) { hop.from = hop.y; hop.at = now; hop.lift = Math.min(46, 16 + Math.abs(target - hop.y) * 0.35); return hop.y; }
    hop.at = 0; hop.y += (target - hop.y) * 0.35;
    return hop.y;
}

// ---- Song Forest live: your voice flies the bird along the song; the next notes wait ahead as
// berries (picked when you sing their note), and in the pauses the bird rests on a branch.
const SONG_BACK_MS = 2500, SONG_AHEAD_MS = 8000; // the bird near the left: little empty sky behind it, the berries ahead in view
function songScene(now) {
    const mi = modeInfo, f = mi.follow;
    // Only this take's voice: the last take's trail must not linger (the bird would drop in from it).
    // Without a song nothing waits ahead, so most of the view is what you just sang.
    const back = f ? SONG_BACK_MS : 8500, ahead = f ? SONG_AHEAD_MS : 2000;
    // Quiet singing too (fq: a clear pitch under the loudness line), so soft passages are not holes in the curve.
    // The tracker's octave slips are folded back, or the curve leaps off the scale and back.
    const pts = foldOctaves(since(live.audio, Math.max(now - back, mi.start)).filter((p) => (p.f0 || p.fq)).map((p) => ({ t: p.t, v: hzToMidi(p.f0 || p.fq) })));
    // The scale goes by sung sound only: runs of 0.15 s or more (a click or a breath gives a lone point).
    const sung = [];
    for (let i = 0, j = 0; i < pts.length; i = j) {
        j = i + 1; while (j < pts.length && pts[j].t - pts[j - 1].t <= 60 && Math.abs(pts[j].v - pts[j - 1].v) <= 2) j++;
        if (pts[j - 1].t - pts[i].t >= 150) sung.push(...pts.slice(i, j));
    }
    const recent = sung.slice(-60).map((p) => p.v);
    const near = recent.length ? medianOf(recent) : (mi.songMid ?? (mi.voiceMid ??= suggestedNote())); // before you sing: where your voice usually is
    // With a song: the scale is the melody's, in its current key and in the octave of your voice, and
    // wide enough for all of it. Without one: it follows your voice. Either way it moves smoothly.
    let want = near;
    if (f) { // the octave changes only when your voice is clearly in another one (no flipping back and forth)
        // (before your voice leaves the view: the scale is only ±span semitones high)
        const c0 = f.centre(null), edge = Math.max(5, Math.max(7, Math.ceil(f.span / 2) + 2) - 1.5);
        const nowV = sung.length ? medianOf(sung.slice(-15).map((p) => p.v)) : near;
        const out = sung.length && now - sung.at(-1).t < 300 && mi.oct != null && Math.abs(c0 - 12 * mi.oct - nowV) > edge;
        mi.outSince = out ? (mi.outSince ?? now) : null; // out of view for a moment (a slip, a laugh) does not flip the scale
        if (mi.oct == null || Math.abs(c0 - 12 * mi.oct - near) > 8 || (out && now - mi.outSince > 700)) { mi.oct = Math.round((c0 - nowV) / 12); mi.outSince = null; }
        want = c0 - 12 * mi.oct;
    }
    // Free singing: the scale holds all you sang in view (the lowest and highest tenth set aside),
    // stays put while that fits, and moves or widens only when the voice nears an edge (a scale that
    // follows every phrase slides the curve already drawn up and down).
    if (!f) {
        const vs = sung.map((p) => p.v).sort((a, b) => a - b);
        const lo = vs.length ? vs[Math.floor(vs.length * 0.1)] : near - 3, hi = vs.length ? vs[Math.floor(vs.length * 0.9)] : near + 3;
        const need = Math.min(12, Math.max(7, Math.ceil((hi - lo) / 2) + 2));
        mi.freeSpan = Math.max(need, (mi.freeSpan ?? need) - (need < (mi.freeSpan ?? need) - 1 ? 0.01 : 0)); // widens at once, narrows slowly
        // What you sing now always stays in view: when all of it does not fit, the older notes give way.
        const room = mi.freeSpan - 1.5, aim = mi.freeAim, nowV = sung.length ? medianOf(sung.slice(-15).map((p) => p.v)) : near;
        if (aim == null || lo < aim - room || hi > aim + room || Math.abs(nowV - aim) > room - 1)
            mi.freeAim = Math.max(nowV - (room - 2), Math.min(nowV + (room - 2), (lo + hi) / 2));
        want = mi.freeAim;
    }
    mi.songMid = (mi.songMid ?? want) + (want - (mi.songMid ?? want)) * (f ? 0.12 : 0.05);
    const mid = Math.round(mi.songMid), span = f ? Math.max(7, Math.ceil(f.span / 2) + 2) : Math.round(mi.freeSpan);
    // The background staff in the song's key as you sing it (C major in free singing); kept while
    // the key and the octave stay, so the clef does not flip.
    const tonic = f && mi.wkey ? (((mi.wkey.tonic + (f.key() ?? 0)) % 12) + 12) % 12 : 0, minor = !!(f && mi.wkey?.mode === 'minor');
    const doM = mid - ((((mid - tonic) % 12) + 12) % 12);
    // The clef is chosen again when the song has moved off the staff (the start guesses your voice;
    // a low voice then sang under the lines in the treble clef).
    const fit = fitKey(doM, [mid - doM], minor);
    if (!mi.staffKey || mi.staffKey.doMidi !== doM || mi.staffKey.minor !== minor || (fit.clef !== mi.staffKey.clef && Math.abs(mi.staffKey.pos(mid - doM) - 4) > 4.5)) mi.staffKey = fit;
    // No pitch line here (owner: the broken purple line looked bad): the bird is your voice, with soft air curls behind it.
    // At the start the view begins where the song starts, so the bird sets off from the left (owner:
    // it started in the middle with an empty sky behind it); it then moves right until there is
    // `back` of song behind it, and stays there.
    const t0 = Math.max(now - back, mi.start - 600), t1 = t0 + back + ahead;
    const g = drawLivePitch($('live-pitch'), pts, { t0, t1, kind: 'notes', name: midiName, mid, span, staffKey: mi.staffKey, curve: false,
        backdrop: (c, w, h) => drawSky(c, w, h, now) });
    if (!g) return;
    const { ctx, X, Y } = g;
    let got = 0;
    if (!f) $('live-rings').parentNode.hidden = true;
    if (f) {
        // The owner's chosen effects (the demo): a picked berry bursts with "+1" and flies to the
        // counter, which jumps; a missed one jiggles, greys and falls. The streak grows the bird or
        // colours it (the two modes take turns from take to take).
        mi.pickAt ??= new Map(); mi.missAt ??= new Map(); mi.bumped ??= new Set();
        for (const x of f.got) if (!mi.pickAt.has(x)) { mi.pickAt.set(x, now); mi.streak = (mi.streak || 0) + 1; mi.gulpAt = now; chime(1760, 70, 0.045); }
        for (const x of f.missed) if (!mi.missAt.has(x)) { mi.missAt.set(x, now); mi.streak = 0; }
        const cAt = counterAt(g), still = lessMotion();
        for (const x of f.missed) {
            if (x.t < now - SONG_BACK_MS) continue;
            const age = (now - mi.missAt.get(x)) / 1000, bx = X(x.t), by = Y(f.at(x.i, mid));
            if (still) { drawBerry(ctx, bx, by, 'missed'); continue; }
            berryMissed(ctx, bx, by, age);
        }
        for (const x of f.got) {
            const age = (now - mi.pickAt.get(x)) / 1000, bx = X(x.t), by = Y(f.at(x.i, mid));
            if (still) { if (x.t >= now - SONG_BACK_MS) drawBerry(ctx, bx, by, 'got'); continue; }
            if (age >= 0.6 && !mi.bumped.has(x)) { mi.bumped.add(x); bumpCounter(); }
            berryPicked(ctx, bx, by, age, cAt);
        }
        got = f.got.length;
        const kn = keyName(mi.wkey, f.key() ?? 0);
        $('live-key').textContent = kn ? `Your key: ${kn}` : '';
        $('live-key').title = f.shift == null ? (mi.keyFrom === 'checkup' ? 'Chosen from your check-up notes; your first note sets it' : mi.keyFrom === 'recent' ? 'Chosen from your recent singing; your first note sets it' : 'A middle key to start; your first note sets it') : 'Set by your first note';
        // The next ones wait ahead, spaced as in the song; they glide up when you pick one.
        const p0 = f.notes[Math.min(f.ptr, f.notes.length - 1)].t;
        mi.berryOff = mi.berryOff == null ? p0 : mi.berryOff + (p0 - mi.berryOff) * 0.15;
        mi.tempo = (mi.tempo ?? 1) + (f.tempo() - (mi.tempo ?? 1)) * 0.05; // the berries' spacing follows your tempo
        // While you sing the next berry's note, it comes to the bird and is picked there (owner: berries
        // seemed to pop late: the next one waited 0.65 s ahead and jumped back to the bird when picked).
        const hd = f.hold && !f.hold.used && f.ptr < f.notes.length ? f.hold.m - f.at(f.ptr, mid) : null;
        const onNext = hd != null && Math.abs(hd - 12 * Math.round(hd / 12)) <= FOLLOW_TOL;
        mi.magnet = (mi.magnet ?? 0) + ((onNext ? 1 : 0) - (mi.magnet ?? 0)) * (onNext ? 0.35 : 0.15);
        const lead = 450 * (1 - mi.magnet);
        for (let j = f.notes.length - 1; j >= f.ptr; j--) {
            const tt = now + lead + (f.notes[j].t - mi.berryOff) * 1000 * mi.tempo;
            if (tt > t1 + 500) continue;
            drawBerry(ctx, X(tt), Y(f.at(j, mid)), j === f.ptr ? 'next' : 'ahead', now);
        }
        $('live-rings').parentNode.hidden = false;
        $('live-rings-k').textContent = 'Berries';
        $('live-rings').textContent = `${got} / ${f.notes.length}`;
    }
    // The bird: at the head of your voice while you sing; on a branch in the pauses, puffing up with your breath.
    const head = pts.at(-1), size = Math.min(54, g.h * 0.2), resting = !head || now - head.t > 350;
    const y = birdY(now, Math.max(size * 0.6, Math.min(g.h - size * 0.6, head && !resting ? Y(head.v) : f && f.ptr < f.notes.length ? Y(f.at(f.ptr, mid)) : head ? Y(head.v) : Y(mid)))), x = X(now); // resting: at the next berry's height // never off the bottom or the top
    if (resting) {
        const bx = sdkRunning && data.calib?.tidalAmp ? gaugeValue(now) : null, z = zoneFor(data.calib?.at);
        const puff = bx == null ? 0 : Math.min(1, bx / (z.ready ? z.hi : 3));
        mi.puff = (mi.puff ?? 0) + (puff - (mi.puff ?? 0)) * 0.12;
        ctx.save(); ctx.strokeStyle = '#8B6B4A'; ctx.lineWidth = 6; ctx.lineCap = 'round';
        const fy = y + feetBelow(size, mi.puff) + 3;
        ctx.beginPath(); ctx.moveTo(x - 58, fy + 4); ctx.lineTo(x + 40, fy - 2); ctx.stroke();
        ctx.strokeStyle = '#7FCFB8'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(x - 30, fy + 2); ctx.quadraticCurveTo(x - 24, fy - 10, x - 12, fy - 12); ctx.stroke();
        ctx.restore();
        drawBird(ctx, x, y, size, { puff: mi.puff, t: now });
    } else {
        if (!lessMotion() && (!mi.trail?.length || now - mi.trail.at(-1).t >= 110)) { (mi.trail ??= []).push({ t: now, y, i: (mi.trailN = (mi.trailN || 0) + 1) }); if (mi.trail.length > 9) mi.trail.shift(); }
        if (mi.trail) airCurls(ctx, mi.trail, now, X, size);
        drawBird(ctx, x, y, size * streakScale(mi, f ? f.notes.length : 0, now, lessMotion()), { flying: true, t: now, colors: streakColors(mi, f ? f.notes.length : 0, now) });
    }
    // One short, big command on the sky (owner: too much small text, unclear what to do now). Only
    // when there is something to do other than sing on: start, or breathe on the branch.
    const cue = !mi.voicedAny ? (f ? 'Sing the first berry' : 'Sing!') : resting && now - (head?.t ?? 0) > 900 ? 'Breathe in' : '';
    if (cue !== mi.cueText) { mi.cueText = cue; mi.cueAt = now; }
    if (cue) bigSkyCue(ctx, g, cue, Math.min(1, (now - mi.cueAt) / 250));
    $('live-legend').textContent = f ? (resting && mi.voicedAny ? 'rest on the branch and breathe in · the next berry is waiting'
        : `A berry counts when you hold its note for ${(HOLD_MS / 1000).toFixed(2)} s, within ${FOLLOW_TOL} of a semitone (any octave) · your tempo`) : 'your voice, note by note · breathe where you normally would';
}
// A big command on the game's sky: bold, centred near the top, on a soft white pill.
function bigSkyCue(ctx, g, text, a) {
    const w = g.w, y = Math.max(56, g.h * 0.16);
    ctx.save(); ctx.globalAlpha = a;
    ctx.font = '800 40px "Nunito Sans", system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const tw = ctx.measureText(text).width, ph = 66;
    ctx.fillStyle = 'rgba(255,255,255,.82)';
    ctx.beginPath(); ctx.roundRect(w / 2 - tw / 2 - 30, y - ph / 2, tw + 60, ph, ph / 2); ctx.fill();
    ctx.fillStyle = '#1F5F4E'; ctx.fillText(text, w / 2, y + 2);
    ctx.restore();
}
// Less motion: the system setting (and later the app's own switch in Settings).
const lessMotion = () => !!data.lessMotion || (typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches);
// Where the ring counter in the game's top bar is, in the canvas's own coordinates (sparks fly there).
function counterAt(g) {
    const el = $('gb-lives'), cv = $('live-pitch');
    if (el && !el.hidden && el.offsetParent && cv) { const a = el.getBoundingClientRect(), b = cv.getBoundingClientRect(); return { x: a.left + a.width / 2 - b.left, y: a.top + a.height / 2 - b.top }; }
    return { x: g.left + 20, y: 10 };
}
function bumpCounter() { const el = $('gb-lives'); if (!el) return; el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump'); }
// A ring's half height: the in-tune band (what counts), with a little room; the bird's middle must be inside it to count.
function ringRy(g, c, L) { const half = L.half || 30; if (g.gap) return Math.max(16, (g.Y(c - half) - g.Y(c + half)) / 2 + 6); return Math.max(22, Math.min(54, (g.Y(c - half) - g.Y(c + half)) / 2 + 16)); }
// ---- the bird on the live note screen
// Before the note it sits on a branch and puffs up with your breath in (camera); in your zone it
// glows and chimes once: ready. While you sing it flies at the head of your pitch line, towards a
// flag at your record; past it, a cheer. When the air predictor says the note is about to end (time
// against your recent long notes, a fading or shaky voice, and the camera chest trace when it is valid:
// airRisk) it gets tired, as a hint to end the note gently. Returns a line for under the graph, or null.
const BIRD_AHEAD_MS = 2500;
// Swell (messa di voce): a hill along the bottom shows the loudness to aim for (soft, loud in the
// middle, soft again over SWELL_S), and a line shows your loudness, from how loud you started.
const SWELL_RANGE_DB = 14; // the top of the hill
function swellGuide(g, now, L) {
    const { ctx, X } = g, on = modeInfo.onset, base = g.h - 8, top = 52;
    if (!on) return;
    const t1 = on + SWELL_S * 1000, y = (k) => base - top * Math.max(0, Math.min(1.15, k));
    ctx.save();
    ctx.beginPath(); ctx.moveTo(X(on), base);
    for (let i = 0; i <= 40; i++) { const t = on + (t1 - on) * i / 40; ctx.lineTo(X(t), y(Math.sin(Math.PI * i / 40))); }
    ctx.lineTo(X(t1), base); ctx.closePath();
    ctx.fillStyle = 'rgba(242,179,61,.18)'; ctx.fill();
    ctx.strokeStyle = 'rgba(242,179,61,.75)'; ctx.lineWidth = 2; ctx.setLineDash([6, 5]); ctx.stroke(); ctx.setLineDash([]);
    const pts = since(live.audio, on).filter((p) => Number.isFinite(p.db) && p.t <= (modeInfo.offset ?? now));
    if (L.swBase == null && pts.length && pts.at(-1).t - on >= 500) L.swBase = medianOf(pts.filter((p) => p.t <= on + 500).map((p) => p.db));
    if (L.swBase != null && pts.length > 2) {
        ctx.beginPath(); let lv = null;
        pts.forEach((p, i) => { lv = lv == null ? p.db : lv + (p.db - lv) * 0.15; const xy = [X(p.t), y((lv - L.swBase) / SWELL_RANGE_DB)]; if (i) ctx.lineTo(...xy); else ctx.moveTo(...xy); });
        ctx.strokeStyle = '#D9822B'; ctx.lineWidth = 3.5; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke();
    }
    ctx.fillStyle = 'rgba(120,80,20,.75)'; ctx.font = '600 12px system-ui, sans-serif'; ctx.textAlign = 'left';
    if (X(on) + 4 >= g.left) ctx.fillText('soft', X(on) + 4, base - 4);
    ctx.textAlign = 'center'; ctx.fillText('loud', X((on + t1) / 2), base - top - 6);
    ctx.textAlign = 'right'; ctx.fillText('soft', X(t1) - 4, base - 4);
    ctx.restore();
}
function birdScene(g, now, L, pts, singing) {
    const { ctx, X, Y, h } = g, size = Math.min(64, h * 0.26), xNow = X(now);
    if (mode === 'armed') {
        const x = sdkRunning && data.calib?.tidalAmp ? gaugeValue(now) : null;
        const z = zoneFor(data.calib?.at), st = cameraState(now);
        // Full puff at the top of your zone (or 3x your quiet breath before there is one), eased so it
        // swells and settles smoothly instead of following every wobble of the trace.
        const target = x == null || !st.ready ? 0 : Math.min(1, x / (z.ready ? z.hi : 3));
        L.puff = (L.puff ?? 0) + (target - (L.puff ?? 0)) * 0.12;
        const puff = L.puff;
        const ready = x != null && st.ready && z.ready && zoneVerdict(x, z) === 'in';
        if (ready && !L.readyChimed) { L.readyChimed = true; chime(784, 700, 0.07); }
        const by = birdY(now, Y(g.rest ?? 0));
        if (g.flight) {
            // Long Flight: the bird sits in the sling; your breath in pulls it back. The rings show where to fly.
            if (g.aim != null) for (let k = 1; k <= 5; k++) drawRing(ctx, X(now + k * 1000), Y(g.aim), ringRy(g, g.aim, L), 'preview');
            const bx = xNow - 26 * puff, byy = by + 5 * puff;
            L.slingY = by;
            drawSling(ctx, xNow, by + size * 0.62, g.h - 4, true, bx - size * 0.45, byy + 6);
            drawBird(ctx, bx, byy, size * 1.1, { puff, glow: ready, t: now });
        } else {
            ctx.save(); ctx.strokeStyle = '#8B6B4A'; ctx.lineWidth = 5; ctx.lineCap = 'round';
            const fy = by + feetBelow(size * 1.1, puff) + 3; // the branch stays under the feet as the bird swells
            ctx.beginPath(); ctx.moveTo(xNow - 50, fy + 3); ctx.lineTo(xNow + 44, fy - 2); ctx.stroke(); ctx.restore();
            drawBird(ctx, xNow, by, size * 1.1, { puff, glow: ready, t: now });
        }
        $('live-k').textContent = ready ? 'Ready: sing!' : 'Breathe in, then sing';
        if (g.flight) return x == null || !st.ready ? 'breathe in to pull the sling, then sing to fly' : !z.ready ? 'your breath in pulls the sling back · sing to fly'
            : ready ? 'a perfect pull: like before your best flights ✓ sing!' : 'your breath in pulls the sling · it glows at the pull before your best flights';
        return x == null || !st.ready ? null : !z.ready ? 'the bird puffs up with your breath in'
            : ready ? 'this breath is like the ones before your best notes ✓' : 'the bird puffs up with your breath in · it lights up at the breath before your best notes';
    }
    if (!singing || !modeInfo.onset) return null;
    // The air predictor (see airRisk) is rechecked every 0.25 s and must stay high for 0.4 s before the
    // bird gets tired. Its camera part counts only while the framing has been Ok for 80 % of the note.
    if (mode === 'singing' && (!L.airAt || now - L.airAt >= 250)) {
        L.airAt = now;
        if (L.typLenS == null) L.typLenS = typicalNoteS(data.attempts);
        L.camN = (L.camN || 0) + 1;
        if (sdkRunning && lastValid === 'Ok') L.camOkN = (L.camOkN || 0) + 1;
        const cameraOk = !!data.calib?.tidalAmp && (L.camOkN || 0) / L.camN >= 0.8;
        const a = airRisk(live.audio, live.chest, modeInfo.onset, now, { typLenS: L.typLenS, calib: data.calib, cameraOk })
            || airSigns(live.audio, modeInfo.onset, now);
        L.air = a;
        L.lowSince = a?.low ? (L.lowSince ?? now) : null;
        if (L.lowSince && now - L.lowSince >= 400 && !L.tiredAt) L.tiredAt = now;
    }
    const tired = !!L.tiredAt;
    const cen = g.center ?? null; // null: the note has not settled yet
    const head = pts.at(-1), inTuneNow = head && L.lostAt == null && (cen == null || Math.abs(head.v - cen) <= (L.half || 30));
    const y = birdY(now, head ? Y(head.v) : Y(g.rest ?? 0)), x = head ? X(head.t) : xNow;
    const prev = pts.length > 8 ? pts.at(-8) : null;
    const tilt = Math.max(-0.35, Math.min(0.45, (prev ? (Y(head.v) - Y(prev.v)) / 40 : 0) + (tired ? 0.25 : 0)));
    let flyY = null, flyTilt = null;
    // The goal (lessons: a comfortable length, not the last breath): a flag at GOAL_S after note-on.
    const sec = ((L.lostAt ?? now) - modeInfo.onset) / 1000;
    const goal = noteTask === 'swell' ? null : GOAL_S;
    if (goal && mode === 'singing' && L.lostAt == null && !L.goalAt && sec > goal) {
        L.goalAt = now;
        [659, 784, 988].forEach((f, i) => setTimeout(() => chime(f, 600, 0.07), i * 120));
    }
    if (goal && (L.lostAt == null || L.goalAt)) {
        const tf = modeInfo.onset + goal * 1000;
        if (X(tf) >= g.left) drawFlag(ctx, X(tf), 14, 44, L.goalAt ? 'goal ✓' : `goal ${goal} s`, !!L.goalAt);
    }
    if (noteTask === 'swell') swellGuide(g, now, L);
    if (mode === 'singing' && inTuneNow && (!L.notes || !L.notes.length || now - L.notes.at(-1).t > 650)) {
        (L.notes = L.notes || []).push({ t: now, y, ch: '♪♫♩'[L.notes.length % 3], gold: !!L.goalAt });
        if (L.notes.length > 12) L.notes.shift();
    }
    let fx = x;
    if (g.flight) {
        // A spring between the voice and the bird (the demo's smooth flight), and soft air curls behind.
        const target = head ? Y(head.v) : Y(g.rest ?? 0), dt = Math.min(0.05, (now - (L.spT ?? now)) / 1000); L.spT = now;
        if (L.sy == null) { L.sy = target; L.svy = 0; }
        L.svy += (140 * (target - L.sy) - 17 * L.svy) * dt; L.sy += L.svy * dt;
        flyY = L.sy; flyTilt = Math.max(-0.4, Math.min(0.45, L.svy / 520 + (tired ? 0.25 : 0)));
        if (mode === 'singing' && !lessMotion() && (!L.trail?.length || now - L.trail.at(-1).t >= 110)) { (L.trail ??= []).push({ t: now, y: L.sy, i: (L.trailN = (L.trailN || 0) + 1) }); if (L.trail.length > 9) L.trail.shift(); }
        if (L.trail) airCurls(ctx, L.trail, now, X, size);
        // The sling stays where you took off and scrolls away; the bird springs forward from it.
        L.flyAt = L.flyAt ?? now;
        const sx = X(modeInfo.onset);
        if (L.slingY != null && sx > -40) drawSling(ctx, sx, L.slingY + size * 0.62, g.h - 4, false);
        fx = x - 26 * (L.puff ?? 0) * Math.max(0, 1 - (now - L.flyAt) / 260);
        // One ring for each second in tune, on the note's height once it has settled.
        if (cen != null) {
            const end = mode === 'recovering' ? modeInfo.offset : now;
            const secNow = Math.max(0, (end - modeInfo.onset) / 1000), ry = ringRy(g, cen, L);
            const over = mode === 'recovering';
            const K = over ? Math.floor(secNow) : Math.floor(secNow) + 6; // while you sing, the next rings wait ahead
            L.ringAt = L.ringAt || {};
            let got = 0;
            for (let k = 1; k <= K; k++) {
                const sl = L.slots?.[k - 1], done = k <= secNow;
                const pass = done && sl && sl.n && sl.on / sl.n >= 0.6;
                if (pass) got++;
                const rx = X(modeInfo.onset + k * 1000);
                if (rx < g.left - 10 || rx > g.w + 20) continue;
                const state = pass ? 'passed' : done ? 'missed' : 'ahead';
                if (state === 'passed' && !L.ringAt[k]) L.ringAt[k] = now;
                // Passed: it spreads as a golden wave and dissolves, a spark flies to the ring counter.
                if (state === 'passed') { const age = now - L.ringAt[k]; ringPop(ctx, rx, Y(cen), ry, age / 550); if (age < 600) { const c = counterAt(g); sparkTo(ctx, rx, Y(cen), c.x, c.y, age / 600); } else if (!L.bumped?.[k]) { (L.bumped ??= {})[k] = 1; bumpCounter(); } }
                else drawRing(ctx, rx, Y(cen), ry, state, 0);
            }
            L.rings = got;
        }
    }
    if (L.notes) drawNotes(ctx, L.notes, X, now);
    // The note is over: the bird drops for a moment, then bursts into feathers.
    if (mode === 'recovering' && modeInfo.offset) {
        // From the moment the app knows the note is over (a little after the last sound).
        L.fallAt = L.fallAt ?? now;
        const FALL_MS = 520, el = now - L.fallAt;
        if (el < FALL_MS) {
            const y0 = L.sy ?? y, q = el / FALL_MS, yf = y0 + (g.h - 40 - y0) * 0.7 * q * q;
            L.fallX = fx; L.fallY = yf;
            drawBird(ctx, fx, yf, size, { flying: false, tired: true, tilt: 0.45 + 0.6 * q, t: now });
        } else {
            if (!L.burst) { L.burst = makeBurst(L.fallX ?? fx, L.fallY ?? y, now, size); modeInfo.muteUntil = now + 400; chime(523, 160, 0.04); }
            drawBurst(ctx, L.burst, now);
        }
    } else drawBird(ctx, fx, flyY ?? y, size, { flying: mode === 'singing', tired, tilt: flyTilt ?? tilt, t: now });
    if (mode === 'recovering') return 'nice. breathe normally for a moment…';
    if (L.goalAt && now - L.goalAt < 3000) return 'goal ✓ end gently whenever you like';
    if (tired) return 'the air is running low: end the note gently, no squeezing';
    return L.lostAt != null ? 'off the rings now: you can end the note, or find it again' : null;
}
// Debug: a slow frame or a late microphone tick while singing goes to the log, with what took the time.
let lagLast = 0, lagT = 0, lagN = 0;
function lagNote(now, ms) {
    if (!config.debug || !(mode === 'singing' || mode === 'armed' || mode === 'recovering' || mode === 'song')) return;
    const gap = lagLast ? now - lagLast : 0; lagLast = now;
    const au = live.audio, mic = au.length > 1 ? au.at(-1).t - au.at(-2).t : 0;
    if ((gap > 50 || ms > 12 || mic > 60) && now - lagT > 1000) { lagT = now; lagN++; console.log(`[vocal-lab] lag #${lagN}: frame gap ${gap} ms, draw ${ms.toFixed(1)} ms, mic gap ${mic} ms, mode ${mode}, view ${view}, notes ${sessionNotes.length}, audio ${au.length}`); }
}
function frame() {
    const now = Date.now(), step = stepNow(), p0 = performance.now();
    updateGuide(now);
    if (step === 'do' && !$('live').hidden) { drawLive(now); lagNote(now, performance.now() - p0); if (document.body.dataset.game === 'note') noteBar(now); if (document.body.dataset.game === 'song') songBar(now); }
    const game = (view === 'calm' && mode === 'calming') || (EX[view]?.game && (mode === 'game' || mode === 'checkup' || mode === 'valley'));
    if (game && mode === 'valley') { const v = modeInfo.v; drawValley($('game'), v, now, { lessMotion: lessMotion() }); valleyCue(v, now); }
    const inGame = game && mode === 'valley' ? 'valley' : view === 'note' && listening && step === 'do' && !exp && !series ? 'note' : view === 'song' && mode === 'song' ? 'song'
        : game && (mode === 'game' || mode === 'calming') && CARD_VIEWS.includes(view) ? 'breath' : '';
    if ((document.body.dataset.game || '') !== inGame) { if (inGame) document.body.dataset.game = inGame; else { delete document.body.dataset.game; $('gamebar').hidden = true; } }
    const ask = mode === 'checkup' && modeInfo.cu?.phase === 'hear-ask';
    if ($('cu-ans').hidden === ask) $('cu-ans').hidden = !ask;
    if (game && mode === 'checkup') { const cu = modeInfo.cu; drawCheckup($('game'), cu, now); const [m, sub, cls] = cu.cue(); bigCue(m, sub, cls); }
    if ($('game').hidden === game) { $('game').hidden = !game; $('bigcue').classList.toggle('game', game); }
    if (game && mode === 'calming') calmGame(now);
    if (inGame === 'breath') breathBar();
    // The camera only on a problem (owner): in the game and card layouts its box comes back by
    // itself while the camera has lost your face or chest for over a second, with what to fix.
    const cardish = !!inGame || document.body.hasAttribute('data-cprep');
    const st = cardish && sdkRunning ? cameraState(now) : null, bad = !!st && !!st.reason && !['Warming', 'LowConfidence'].includes(st.reason);
    camBadSince = bad ? (camBadSince ?? now) : null;
    const warn = bad && now - camBadSince > 1000;
    if (document.body.hasAttribute('data-camwarn') !== warn) document.body.toggleAttribute('data-camwarn', warn);
    if (warn && inGame && inGame !== 'valley') $('gb-sub').textContent = `Camera: ${st.text}`;
    if (game && mode === 'game') { const g = modeInfo.g; g.lift = breathLift(live.chest, now, data.calib); drawGame($('game'), g, now); const [m, sub, cls] = g.cue(now); bigCue(m, sub, cls); }
    const att = current(), sg = selectedSongId && songById(selectedSongId);
    if ($('more').open && !$('more').hidden && mode === 'idle') {
        if (shown === 'song' && sg && sg.result.ok) {
            const ph = sg.result.phrases;
            drawTimeline($('timeline'), sg, {
                t0: ph[0].onset - 3000, t1: ph.at(-1).offset + 2000, targetMidi: null, sign: sg.calib?.sign, analysis: null, zeroAt: ph[0].onset,
                pitchLabel: 'song · cents from nearest note',
            });
            const K = colors();
            setLegend(`s${sg.id}${document.documentElement.dataset.theme}`, LG('', K.pitch, `Song ${no(sg)}: pitch`) + LG('', K.chest, 'breath') + LG('', K.level, 'voice level'));
        } else if (shown === 'att' && att && att.result.ok) {
            const r = att.result;
            const t0 = att.audio[0]?.t ?? 0, t1 = att.audio.at(-1)?.t ?? 1;
            const pv = bestOf(att);
            const K = colors();
            drawTimeline($('timeline'), att, {
                t0, t1, targetMidi: r.targetMidi, sign: data.calib?.sign, analysis: r, zeroAt: r.ok ? r.onset : t0,
                pitchLabel: r.targetMidi == null ? '' : att.targetMidi != null ? `target ${midiName(r.targetMidi)}` : `nearest note ${midiName(r.targetMidi)}`,
                band: r.pitch ? (att.targetMidi != null
                    ? { center: 0, half: att.band ?? 30, label: `Your pitch around ${midiName(r.targetMidi)} · the light band = in tune` }
                    : { center: r.pitch.startCents, half: att.band ?? 30, label: 'Your pitch · the light band = in tune around where you started' }) : null,
                prev: pv ? { data: pv, shift: r.onset - pv.result.onset, targetMidi: pv.result.targetMidi, sign: pv.calib?.sign ?? data.calib?.sign } : null,
            });
            setLegend(`a${att.id}${pv?.id}${document.documentElement.dataset.theme}`, LG('', K.pitch, `Take ${no(att)}: pitch`) + LG('', K.chest, 'breath') + LG('', K.level, 'voice level')
                + (pv ? LG('dash', '', `Take ${no(pv)}, your best on ${groupName(att)}, lined up at note-on`) : ''));
        }
    }
    updateGauge(now);
    requestAnimationFrame(frame);
}

// ---------------------------------------------------------------- wiring
function fillTargets() {
    const sel = $('target');
    sel.innerHTML = '<option value="auto">Auto (nearest note)</option>';
    for (let m = 28; m <= 88; m++)   // E1 to E6: low basses (F2 is a common comfortable note) to high sopranos
        sel.innerHTML += `<option value="${m}">${midiName(m)}</option>`;
}

function exportData() {
    const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    const d = new Date(), p2 = (n) => String(n).padStart(2, "0");
    a.download = `jazzper-${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}_${p2(d.getHours())}-${p2(d.getMinutes())}-${p2(d.getSeconds())}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function deleteAll() {
    const btn = $('btn-delete');
    if (btn.dataset.confirm !== '1') {
        btn.dataset.confirm = '1';
        setLabel('btn-delete', 'Click again to delete everything');
        setTimeout(() => { btn.dataset.confirm = ''; setLabel('btn-delete', 'Delete all my data'); }, 4000);
        return;
    }
    store.clear();
    window.vocalLab.voiceDelete?.(null); ownNotes = new Map();
    data = store.load();
    data.consent = CONSENT_V; // keep the user in the app (the cleared copy is saved with it)
    for (const k of Object.keys(live)) live[k].length = 0;
    selectedId = null;
    btn.dataset.confirm = ''; setLabel('btn-delete', 'Delete all my data');
    renderAttempts(); renderResult(null); refreshButtons();
    $('calib-status').textContent = `Not calibrated yet. Takes ${CALIB_S} s.`;
}

async function init() {
    config = await window.vocalLab.getConfig();
    loadOwn();
    standing = !!config.standing;
    // Re-run the analysis on stored raw curves so improvements apply to old attempts too.
    // A target of 0 was never chosen: the note picker once read an empty value as 0 for voices below G2. Such takes are read as Auto.
    for (const a of data.attempts) if (a.targetMidi === 0) a.targetMidi = null;
    // Bird Valley levels were rebuilt by solfège stages on 2026-12-28: only levels 1-2 (one held note)
    // mean the same; stars of the old levels 3-8 would open the wrong new ones.
    if (data.valley && (data.valley.lib || 1) < 2) { const b = data.valley.best || {}; data.valley.best = { ...(b[1] ? { 1: b[1] } : {}), ...(b[2] ? { 2: b[2] } : {}) }; data.valley.lib = 2; }
    // Five stars since the power-line valley (2026-12-28): old bests 1-3 become 2, 3, 5.
    if (data.valley && data.valley.lib === 2) { const b = data.valley.best || {}; for (const k of Object.keys(b)) b[k] = [0, 2, 3, 5][b[k]] ?? b[k]; data.valley.lib = 3; }
    for (const a of data.attempts) a.result = analyseAttempt(a, a.calib || data.calib);
    for (const sg of data.songs || []) reanalyseSong(sg);
    // Breath games saved with three stars: their stars again on the five-star scale, from the rounds.
    for (const c of data.checks || []) if (GAME_INFO[c.kind] && Array.isArray(c.rounds)) { for (const r of c.rounds) r.stars = roundStars(c.kind, r); c.stars = gameStars(c.kind, c.rounds); }
    fillTargets();
    // Long Flight: what to practise (kept), and hearing the note first.
    noteTask = ['free', 'one', 'swell'].includes(data.noteTask) ? data.noteTask : 'free';
    if (noteTask !== 'free') $('target').value = String(suggestedNote());
    for (const b of document.querySelectorAll('.pick')) b.onclick = () => {
        noteTask = b.dataset.task; data.noteTask = noteTask; store.save(data);
        if (noteTask === 'free') $('target').value = 'auto';
        else if ($('target').value === 'auto') $('target').value = String(suggestedNote());
        b.blur(); refreshButtons();
    };
    for (const b of document.querySelectorAll('[data-vowel]')) b.onclick = () => { data.vowel = b.dataset.vowel; store.save(data); b.blur(); refreshButtons(); };
    $('target').addEventListener('change', () => refreshButtons());
    // Long Flight, one note: a semitone down or up between notes; the new note sounds at once and the
    // waiting flight takes it (its rings, band and record); the microphone ignores the tone.
    const liveRetarget = (d) => {
        if (mode === 'singing') return;
        const m = Math.max(28, Math.min(88, (currentTarget() ?? suggestedNote()) + d));
        $('target').value = String(m);
        if (mode === 'armed' && modeInfo.live) {
            const L = modeInfo.live, grp = data.attempts.filter((a) => a.result.ok && groupOf(a) === `t${m}`);
            Object.assign(L, { target: m, refHz: midiToHz(m), base: null, oks: [], fs: [], best: grp.length ? Math.max(...grp.map(inTune)) : null });
        }
        if (d !== 0 || mode === 'armed') modeInfo.muteUntil = Date.now() + HEAR_MS + 500;
        hearNote(m, HEAR_MS);
        refreshButtons();
    };
    $('lp-down').onclick = (e) => { liveRetarget(-1); e.currentTarget.blur(); };
    $('lp-up').onclick = (e) => { liveRetarget(1); e.currentTarget.blur(); };
    $('lp-hear').onclick = (e) => { liveRetarget(0); e.currentTarget.blur(); };
    $('song-hear-b').onclick = () => { $('song-hear-st').textContent = ''; hearSongStart(); };
    $('hear-note').onclick = (e) => {
        const base = pickedNote() ?? suggestedNote();
        if (mode === 'armed') modeInfo.muteUntil = Date.now() + HEAR_MS + 500; // the microphone ignores the tone
        hearNote(base, HEAR_MS);
        e.currentTarget.blur();
    };
    // Display (owner's extras): text size for the whole window, and less motion (off by default).
    const applyDisplay = () => {
        window.vocalLab?.setZoom?.(data.zoom || 1);
        for (const b of document.querySelectorAll('[data-zoom]')) { const on = Number(b.dataset.zoom) === (data.zoom || 1); b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); b.setAttribute('role', 'radio'); }
        $('set-still').checked = !!data.lessMotion;
    };
    for (const b of document.querySelectorAll('[data-zoom]')) b.onclick = () => { data.zoom = Number(b.dataset.zoom); if (data.zoom === 1) delete data.zoom; store.save(data); applyDisplay(); };
    $('set-still').onchange = (e) => { data.lessMotion = e.target.checked || undefined; store.save(data); };
    applyDisplay();
    $('consent-check').onchange = (e) => { $('consent-ok').disabled = !e.target.checked; $('consent-need').hidden = e.target.checked; };
    // "Save my takes": asked on the consent screen, changed in Settings.
    const canKeep = !!window.vocalLab?.takeSave;
    for (const el of document.querySelectorAll('.keep-opt')) el.hidden = !canKeep;
    function syncKeep() { if ($('consent-keep')) $('consent-keep').checked = !!data.keepTakes; if ($('set-keep')) $('set-keep').checked = !!data.keepTakes; if (!data.keepTakes) stopKeepCamera(); }
    if (canKeep) {
        setKeep({
            on: () => !!data.keepTakes,
            label: () => [EX[view]?.title || view, view === 'song' ? data.lastSongTitle : ''].filter(Boolean).join(' - '),
            save: (t) => window.vocalLab.takeSave(t),
            done: (r, id) => { if (r?.ok && id) { savedTakes.set(id, r.file); const b = document.querySelector(`[data-take="${id}"]`); if (b) b.hidden = false; } const el = $('keep-status'); if (el) el.textContent = r?.ok ? `Saved: ${r.file}` : r?.why === 'disk' ? 'Not saved: less than 3 GB free on the disk.' : 'Not saved.'; if (r && !r.ok && r.why === 'disk') setCoach('Your take was not saved: the disk has less than 3 GB free.'); },
        });
        $('set-keep').onchange = (e) => { data.keepTakes = e.target.checked; store.save(data); syncKeep(); };
        $('btn-takes').onclick = () => window.vocalLab.takesOpen();
        syncKeep();
    }
    $('consent-ok').onclick = () => { data.consent = CONSENT_V; if (canKeep) data.keepTakes = $('consent-keep').checked; store.save(data); syncKeep(); $('consent').hidden = true; if (EX[view] && !sdk) startCamera(); };
    $('btn-privacy').onclick = () => { $('settings').hidden = true; $('consent').hidden = false; };
    for (const b of document.querySelectorAll('[data-go]')) b.onclick = (e) => { e.stopPropagation(); go(b.dataset.go); };
    $('nav-home').onclick = () => go('home');
    // Back goes one step back: from a result to the exercise's start (its levels, its choices), from there home.
    $('btn-back').onclick = () => { if (stepNow() === 'result') { clearResult(); refreshButtons(); return; } go('home'); };
    // Back from the game goes to the level map (owner: it went to the main menu), without a result.
    $('gb-back').onclick = () => {
        if (['note', 'song', 'breath'].includes(document.body.dataset.game)) { cancelRun(); clearResult(); stickyCoach = null; refreshButtons(); return; }
        if (mode !== 'valley') { go('home'); return; }
        modeInfo.v?.stop?.(); modeInfo.next = null;
        mode = 'idle'; lastActivity = Date.now(); bigCue(null); clearResult(); refreshButtons();
    };
    $('gb-hear').onclick = () => (mode === 'valley' ? valleyHear() : noteHear());
    inputs = setupInputs({
        state: () => ({
            busy: cameraStarting || cameraStopping,
            active: mode !== 'idle' || listening || !!exp,
            on: sdkRunning,
            camera: $('preview').srcObject?.getVideoTracks()[0]?.label,
            mic: audioCtx ? micStream?.getAudioTracks()[0]?.label : null,
        }),
        change: changeInput,
    });
    $('btn-settings').onclick = () => { $('settings').hidden = false; inputs.sync(); inputs.refresh(); };
    $('settings-close').onclick = () => { $('settings').hidden = true; };
    $('more').ontoggle = () => { legendKey = ''; };
    if (data.consent !== CONSENT_V) $('consent').hidden = false;
    $('btn-camera').onclick = () => {
        if (!sdk) return startCamera();
        if (listening) cancelRun();
        return stopCamera();
    };
    $('btn-calibrate').onclick = () => {
        $('settings').hidden = true;
        if (!EX[view]?.calib) go('note');
        if (sdkRunning && mode === 'idle') { clearResult(); startCalibration(); } else setCoach('Turn on the camera first, then learn your quiet breath.');
    };
    const applyTheme = (t) => {
        if (t === 'night') document.documentElement.dataset.theme = 'night'; else delete document.documentElement.dataset.theme;
        setLabel('btn-theme', t === 'night' ? 'Day' : 'Night');
        renderAttempts();
        const sg = selectedSongId && songById(selectedSongId);
        if (sg && shown === 'song') renderSong(sg);
    };
    $('btn-theme').onclick = () => {
        const t = document.documentElement.dataset.theme === 'night' ? 'day' : 'night';
        localStorage.setItem('jazzper.theme', t);
        applyTheme(t);
        $('btn-theme').blur();
    };
    applyTheme(localStorage.getItem('jazzper.theme') || 'day');
    $('btn-record').onclick = () => { if (primaryNow && primaryNow.act && !primaryNow.disabled) primaryNow.act(); };
    for (const r of document.querySelectorAll('input[name=exp-preset]')) r.onchange = () => { $('exp-custom').hidden = document.querySelector('input[name=exp-preset]:checked').value !== 'custom'; };
    $('btn-export').onclick = exportData;
    $('prep-mel').onclick = () => { prepMel = true; $('mel-file').value = ''; $('mel-file').click(); };
    $('prep-song').addEventListener('input', () => refreshButtons());
    $('mel-file').onchange = (e) => { const f = e.target.files?.[0]; if (f) loadMelodyFile(f); };
    $('overlay').onclick = (e) => {
        const b = e.target.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top;
        const hit = progressHits.reduce((best, h) => { const d = Math.hypot(h.x - x, h.y - y); return d < 12 && (!best || d < best.d) ? { ...h, d } : best; }, null);
        if (hit) { const a = data.attempts.find((x) => x.id === hit.id); if (a) openItem('att', a); }
    };
    $('btn-delete').onclick = deleteAll;
    document.addEventListener('keydown', (e) => {
        if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
        if (!$('settings').hidden || !$('consent').hidden) return;
        if (e.code === 'Space' && EX[view] && !$('btn-record').disabled) { e.preventDefault(); $('btn-record').click(); return; }
        if ((e.code === 'Enter' || e.code === 'NumpadEnter') && mode === 'song') { e.preventDefault(); modeInfo.marks.push(Date.now()); modeInfo.markFlash = Date.now(); return; }
        if (mode === 'checkup' && (e.code === 'ArrowUp' || e.code === 'ArrowDown')) { e.preventDefault(); modeInfo.cu.answer(e.code === 'ArrowUp' ? 'up' : 'down'); return; }
        if (e.code === 'KeyH' && mode === 'valley') { e.preventDefault(); valleyHear(); return; }
        if (e.code === 'KeyH' && document.body.dataset.game === 'note' && !$('gb-hear').disabled) { e.preventDefault(); noteHear(); return; }
        // Esc is Back everywhere (owner), as Space is start and stop: the game's back arrow, else the page's Back.
        if (e.code === 'Escape') {
            e.preventDefault();
            if (!$('gamebar').hidden) { $('gb-back').click(); return; }
            if (RUNNING.includes(mode) || exp || mode === 'calibrating') { cancelRun(); return; }
            const back = $('btn-back');
            if (view !== 'home' && back && back.offsetParent !== null && !back.disabled) { back.click(); return; }
            bigCue(null); return;
        }
        // Letter keys open an exercise (when nothing is running).
        const k = { KeyV: 'me', KeyL: 'note', KeyG: 'song', KeyP: 'calm', KeyS: 'belly', KeyB: 'check', KeyE: 'exp' }[e.code];
        if (k && mode === 'idle' && !exp) go(k);
    });
    // The window asks before it closes: stop the camera cleanly first (see main.js).
    window.vocalLab.onClose(async () => {
        try {
            store.flush();
            for (let i = 0; i < 100 && (cameraStarting || cameraStopping); i++) await new Promise((r) => setTimeout(r, 100));
            if (sdk) await stopCamera();
            if (config.debug) console.log('[vocal-lab] closing: camera stopped');
        } catch { /* close anyway */ }
        window.vocalLab.closeReady();
    });
    // Saves wait until no exercise runs (see store.js), and go out at once when the window hides or closes.
    store.setGate(() => mode === 'idle');
    document.addEventListener('visibilitychange', () => { if (document.hidden) store.flush(); });
    // Auto-pause (owner): when the window loses focus while you sing or play, the exercise stops as
    // if you pressed Stop (what you did so far is kept). Not in the test mode, whose window is often
    // in the background.
    window.addEventListener('blur', () => {
        if (config.fake || !['valley', 'game', 'armed', 'singing', 'recovering', 'song', 'calming', 'checkup'].includes(mode)) return;
        if (!$('btn-record').disabled) { $('btn-record').click(); stickyCoach = { text: 'Paused: the window lost focus', sub: 'Press the button (or space) to go on.', cls: '' }; refreshButtons(); }
    });
    window.addEventListener('beforeunload', () => {
        store.flush();
        if (sdk) try { sdk.destroy(); } catch { /* ignore */ }
        releaseCamera();
        stopMic();
    });
    // Test hooks, used by tools/e2e.mjs and tools/drive.mjs.
    window.__vlDebug = { live, get data() { return data; }, get modeInfo() { return modeInfo; }, save: () => { store.save(data); store.flush(); }, celebrate, sdkError: (c, m) => sdk && sdk.emit('error', c, m), setValid: (n) => { lastValid = n; }, camState: () => cameraState() };
    renderAttempts();
    refreshButtons();
    requestAnimationFrame(frame);
    if (config.testVideo) { $('consent').hidden = true; startCamera(); }
}

init();
