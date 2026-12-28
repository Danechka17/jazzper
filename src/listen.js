'use strict';
const { icon } = require('./words');

// The audio of your last takes stays in memory only (never written to disk, never sent), so you can
// listen back; it is gone when Jazzper closes. At most 8 takes are kept.
const takes = new Map();
let recorder = null, recChunks = [], player = null, recAt = null;
const blobs = new Map(); // id -> { blob, startedAt }: for keeping a best note (see ownvoice.js)
// "Save my takes": only when the singer agreed (data.keepTakes). Each take's sound and camera video go
// to one WebM file in this computer's Jazzper folder (takes/<date>/...). Never uploaded.
let keep = null, camStream = null, vrec = null, vChunks = [], vGen = 0; // vGen: a stop while the camera is still opening cancels that start
function setKeep(k) { keep = k; }
async function keepCamera() {
    if (camStream && camStream.getVideoTracks().some((t) => t.readyState === 'live')) return camStream;
    try { camStream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, frameRate: 24 } }); } catch { camStream = null; }
    return camStream;
}
function stopKeepCamera() { if (camStream) { camStream.getTracks().forEach((t) => t.stop()); camStream = null; } }
async function vStart(micStream) {
    if (vrec && vrec.state !== 'inactive') { const old = vrec; old.onstop = null; try { old.stop(); } catch { /* already stopped */ } } // a second start drops the unfinished take
    vrec = null; vChunks = [];
    if (!keep || !keep.on() || !micStream) return;
    const g = ++vGen;
    const cam = await keepCamera();
    if (g !== vGen) return;
    const tracks = [...(cam ? cam.getVideoTracks() : []), ...micStream.getAudioTracks()];
    const video = tracks.some((t) => t.kind === 'video');
    const type = ['video/webm;codecs=vp8,opus', 'video/webm', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported(t) && (video || t.startsWith('audio')));
    try {
        const chunks = vChunks = [];
        const r = new MediaRecorder(new MediaStream(tracks), { mimeType: type, videoBitsPerSecond: 700000, audioBitsPerSecond: 96000 });
        r.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
        r.start(1000);
        vrec = r; vrec.chunks = chunks; vrec.at = new Date(); vrec.label = keep.label();
    } catch { vrec = null; }
}
function vStop(id) {
    vGen++;
    const r = vrec; vrec = null;
    if (!r || r.state === 'inactive') return;
    r.onstop = async () => {
        if (!id || !keep) return;
        const blob = new Blob(r.chunks, { type: r.mimeType });
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const ok = await keep.save({ at: r.at.toISOString(), ms: Date.now() - r.at.getTime(), label: r.label, id, video: /^video/.test(r.mimeType), bytes });
        if (keep.done) keep.done(ok, id);
    };
    r.stop();
}
function recStart(micStream) {
    if (!micStream || typeof MediaRecorder === 'undefined') return;
    vStart(micStream);
    try {
        const chunks = recChunks = [];
        recorder = new MediaRecorder(micStream);
        recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
        recorder.start(250);
        recAt = Date.now();
    } catch { recorder = null; }
}
function recStop(id) {
    const r = recorder, chunks = recChunks, startedAt = recAt; // a new recording may start before this one has stopped
    recorder = null;
    vStop(id);
    if (!r || r.state === 'inactive') return;
    r.onstop = () => {
        if (!id) return;
        const blob = new Blob(chunks, { type: r.mimeType });
        takes.set(id, URL.createObjectURL(blob));
        blobs.set(id, { blob, startedAt });
        while (takes.size > 8) { const [k, u] = takes.entries().next().value; URL.revokeObjectURL(u); takes.delete(k); blobs.delete(k); }
        const b = document.getElementById('btn-listen');
        if (b && b.dataset.id === id) b.hidden = false;
    };
    r.stop();
}
const listenBtn = (id) => `<button id="btn-listen" class="mini listen" data-id="${id}"${takes.has(id) ? '' : ' hidden'}>${icon('play')}<span>Listen</span></button>`;
function wireListen() {
    const b = document.getElementById('btn-listen');
    if (!b) return;
    b.onclick = () => {
        if (player && !player.paused) { player.pause(); player = null; b.innerHTML = `${icon('play')}<span>Listen</span>`; return; }
        const u = takes.get(b.dataset.id);
        if (!u) return;
        player = new Audio(u);
        player.onended = () => { b.innerHTML = `${icon('play')}<span>Listen</span>`; };
        player.play();
        b.innerHTML = `${icon('stop')}<span>Stop</span>`;
    };
}

function stopListening() { if (player) { player.pause(); player = null; } }

// The take's sound, once its recording has stopped (waits up to 3 s).
async function takeBlob(id) { for (let i = 0; i < 30 && !blobs.has(id); i++) await new Promise((r) => setTimeout(r, 100)); return blobs.get(id) || null; }

// Games and the kite: only the saved take (they have no Listen button).
const keepStart = (micStream) => vStart(micStream), keepStop = (id) => vStop(id);
module.exports = { setKeep, keepStart, keepStop, stopKeepCamera, recStart, recStop, listenBtn, wireListen, stopListening, takeBlob };
