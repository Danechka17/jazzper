// Browser-only stand-in for the Electron preload (window.vocalLab), used by the web demo
// (npm run build:web). Fake mode: synthetic voice and breathing, no camera, no microphone,
// no API key. Everything is kept in this browser (localStorage and IndexedDB). The desktop
// app never loads this file.
'use strict';

const { offlineCoach, cleanPlan } = require('./coach');

// The simulated camera finds the breathing at once (no 40 s warm-up), see src/fake-sdk.js.
window.__vlFakeFast = true;

// "Sing like yourself": kept notes as WAV bytes in IndexedDB (the desktop app keeps files).
const DB = 'jazzper-demo-voice';
function idb() {
    return new Promise((res, rej) => {
        const r = indexedDB.open(DB, 1);
        r.onupgradeneeded = () => r.result.createObjectStore('notes', { keyPath: 'midi' });
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
    });
}
async function tx(mode, fn) {
    const db = await idb();
    return new Promise((res, rej) => {
        const t = db.transaction('notes', mode), st = t.objectStore('notes');
        let out;
        Promise.resolve(fn(st)).then((v) => { out = v; });
        t.oncomplete = () => { db.close(); res(out); };
        t.onerror = () => { db.close(); rej(t.error); };
    });
}
const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const okMidi = (m) => Number.isInteger(m) && m >= 24 && m <= 108;

window.vocalLab = {
    web: true,
    getApiKey: async () => null,
    getConfig: async () => ({ debug: false, testVideo: null, fake: true, realMic: false, standing: false, idleStopMs: null }),
    saveSnapshot: () => {},
    setZoom: (f) => { document.documentElement.style.zoom = String(f || 1); },
    onClose: () => {},
    closeReady: () => {},
    voiceList: async () => {
        try { return (await tx('readonly', (st) => req(st.getAll()))).map(({ midi, at, score, cents, sec }) => ({ midi, at, score, cents, sec })); } catch { return []; }
    },
    voiceSave: async (midi, bytes, info) => {
        if (!okMidi(midi) || !(bytes instanceof Uint8Array) || bytes.length > 4e6) return false;
        try {
            await tx('readwrite', (st) => req(st.put({ midi, bytes, at: new Date().toISOString(), score: Number(info?.score) || 0, cents: Number(info?.cents) || 0, sec: Number(info?.sec) || 0 })));
            return true;
        } catch { return false; }
    },
    voiceRead: async (midi) => {
        if (!okMidi(midi)) return null;
        try { return (await tx('readonly', (st) => req(st.get(midi))))?.bytes || null; } catch { return null; }
    },
    voiceDelete: async (midi) => {
        try { await tx('readwrite', (st) => req(midi == null ? st.clear() : st.delete(midi))); return true; } catch { return false; }
    },
    // The coach agent (a local model or Claude) runs only in the desktop app; here Jazzper's own rules make the plan.
    coachStatus: async () => ({ claude: false, local: false, trace: false }),
    coachAsk: async (dg) => ({ ok: true, plan: cleanPlan(offlineCoach(dg)), source: 'jazzper' }),
    onCoachProgress: () => {},
};

// The simulated singer (the app's fake-microphone hook): each long note a little different, on the
// note the exercise asks for (so the stairs climb), and in Song Forest the chosen song's real melody
// with a breath between phrases. Anything else falls back to the app's own fake voice.
const { SONGS } = require('./songbook');
const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
let take = null, song = null, goAt = 0;
window.__vlFakeVoice = (t, mode, mi) => {
    if ((mode === 'armed' || mode === 'singing') && mi && mi.start) {
        // Right after the 3-2-1 the voice starts at once; later notes after a short breath. On the
        // stairs the note is heard first (the microphone ignores that tone), then the voice comes in.
        if (!take || take.start !== mi.start) take = { start: mi.start, lead: Math.max(mi.start - goAt < 1500 ? 0.15 : 1.2, mi.muteUntil ? (mi.muteUntil - mi.start) / 1000 - 0.3 : 0), len: 6.5 + Math.random() * 2.5, cents: -12 + Math.random() * 14, wob: 6 + Math.random() * 6, sag: -15 - Math.random() * 25 };
        const k = (t - mi.start) / 1000 - take.lead;
        if (k < 0 || k > take.len) return { f0: null, db: -65 };
        const target = mi.live?.target ?? 57;
        const c = take.cents + (k < 0.25 ? -40 * (1 - k / 0.25) : 0) + (k > take.len - 1.2 ? take.sag * (k - (take.len - 1.2)) / 1.2 : 0)
            + take.wob * Math.sin(2 * Math.PI * 5.3 * k) + take.wob * 0.4 * Math.sin(2 * Math.PI * 0.7 * k + 1);
        return { f0: hz(target + c / 100), db: -20 + Math.sin(k * 3) };
    }
    if (mode === 'song' && mi && mi.start) {
        if (!song || song.start !== mi.start) {
            const title = (document.getElementById('prep-song')?.value || '').trim().toLowerCase();
            const s = SONGS.find((x) => x.title.toLowerCase() === title);
            song = { start: mi.start, notes: null, cents: -14 + Math.random() * 12 };
            if (s) { let shift = 0; song.notes = s.notes.map(([a, d, m], i) => { if (i && i % 8 === 0) shift += 0.7; return [a + shift, d, m]; }); }
        }
        if (!song.notes) return null;
        const k = (t - mi.start) / 1000 - 0.5; // the start beep, then the first phrase
        for (const [a, d, m] of song.notes) if (k >= a && k < a + d) return { f0: hz(m - 5 + (song.cents + 8 * Math.sin(2 * Math.PI * 5 * k)) / 100), db: -19 };
        return { f0: null, db: -65 };
    }
    return null;
};

// A browser gives a site about 5 MB of localStorage. When a save would not fit, the stored copy
// keeps every record but with half as many curve points (never thinned twice), and then, only
// if it still does not fit, the oldest long notes are dropped.
const KEY = 'vocal-lab.v1', rawSet = Storage.prototype.setItem;
function shrink(json) {
    const d = JSON.parse(json);
    for (const r of [...(d.attempts || []), ...(d.songs || [])]) {
        if (r.webThin) continue;
        for (const k of ['audio', 'chest', 'abdomen']) if (Array.isArray(r[k])) r[k] = r[k].filter((_, i) => i % 2 === 0);
        r.webThin = 1;
    }
    return d;
}
Storage.prototype.setItem = function (k, v) {
    try { return rawSet.call(this, k, v); } catch (e) {
        if (this !== localStorage || k !== KEY) throw e;
        const d = shrink(v);
        for (;;) {
            try { return rawSet.call(this, k, JSON.stringify(d)); } catch (e2) {
                if ((d.attempts || []).length > 10) d.attempts.splice(0, 3);
                else if ((d.songs || []).length > 3) d.songs.splice(0, 1);
                else throw e2;
            }
        }
    }
};

// Demo-only touches, without changing the app's own code:
// the "FAKE SDK" badge and "[fake signal]" prefix are hidden (the footer says the signals are simulated),
// the coach says where the AI agent lives, and Settings gets "Reset demo".
function touchUp() {
    sampleBanners();
    const v = document.getElementById('validation');
    if (v && v.textContent.startsWith('[fake signal] ')) v.textContent = v.textContent.slice(14);
    const coach = document.getElementById('me-coach');
    if (coach && coach.firstChild && !coach.querySelector('.web-note')) {
        const n = document.createElement('div');
        n.className = 'muted small web-note';
        n.textContent = 'The coach agent (a model on your computer, or Claude) is available in the desktop app. Here Jazzper’s own rules make the plan.';
        coach.appendChild(n);
    }
}
function webSetup() {
    new MutationObserver(touchUp).observe(document.body, { subtree: true, childList: true, characterData: true });
    const reset = document.getElementById('web-reset');
    if (reset) reset.onclick = (e) => { e.preventDefault(); resetDemo(); };
    // "Delete all my data" (its second click) empties the history, the sample too.
    const del = document.getElementById('btn-delete');
    if (del) del.addEventListener('click', () => { if (del.dataset.confirm === '1') { window.__vlHasSample = false; touchUp(); } }, true);
    touchUp();
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', webSetup); else webSetup();

// ---- "Play demo": nobody sings here, so the start buttons say what happens, a 3-2-1 comes first,
// and the simulated voice starts the moment it ends (src/renderer.js asks window.__vlDemo).
const SP = ' <kbd>space</kbd>';
function demoLabel(label) {
    const l = label.replace(SP, '');
    if (/^(Start singing|Start|Start · 3 min|Start the check-up)$/.test(l)) return 'Play demo';
    if (/^Fly · level /.test(l)) return l.replace(/^Fly/, 'Play demo');
    if (l === 'Sing more') return 'Play more';
    if (/^(Sing again|Once more|Check-up again|Play again|Check again)$/.test(l)) return 'Play again';
    if (/^Sing note /.test(l)) return l.replace(/^Sing/, 'Play');
    return null;
}
let counting = false;
function countdown(view, done) {
    if (counting) return;
    counting = true;
    const ov = document.createElement('div');
    ov.className = 'web-count';
    ov.setAttribute('role', 'status');
    document.body.appendChild(ov);
    const step = document.body.dataset.step;
    let n = 3;
    const show = () => { ov.innerHTML = `<b>${n}</b><span>simulated voice</span>`; };
    show();
    const iv = setInterval(() => {
        n--;
        if (n > 0) return show();
        clearInterval(iv);
        ov.remove();
        counting = false;
        // Left the exercise meanwhile: start nothing.
        if (document.body.dataset.ex !== view || document.body.dataset.step !== step) return;
        goAt = Date.now();
        done();
    }, 700);
}
const READY = {
    'Press “Start singing”, then just sing': ['Ready: press “Play demo”', 'A simulated singer flies the bird for you, after a 3-2-1. In the desktop app you sing yourself.'],
    'Name the song, then press “Start singing”': ['Pick a song, then press “Play demo”', 'A simulated singer sings it for you, after a 3-2-1. In the desktop app you sing yourself.'],
    'Ready when you are': ['Ready: press “Play demo”', 'A simulated voice plays it for you, after a 3-2-1. In the desktop app it is your voice.'],
    'Press “Start” when you are ready': ['Ready: press “Play demo”', 'About 3 minutes. The simulated camera breathes for you.'],
    'Press “Start”, then follow the circle': ['Ready: press “Play demo”', 'About a minute. The simulated camera breathes for you.'],
    'Set up the laptop, press “Start”, step back 2 m': ['Ready: press “Play demo”', 'About 2.5 minutes. The simulated camera does the standing test for you.'],
};
const words = (x) => (x || '').replace(/“Start singing”/g, '“Play demo”').replace(/“Sing more”/g, '“Play more”');
window.__vlDemo = {
    calibFresh: true, // an earlier quiet breath is always good enough here: straight to the exercise
    act: () => 'Play',
    coach: (text, sub) => READY[text] || [words(text), words(sub)],
    primary: (p, ctx) => {
        if (!p || p.disabled || p.rec || !p.act) return p;
        const label = demoLabel(p.label);
        if (!label) return p;
        const act = p.act;
        return { ...p, label: label + (p.label.endsWith(SP) ? SP : ''), act: ctx.view === 'belly' ? act : () => countdown(ctx.view, act) };
    },
};

// ---- Sample history: marked where it shows, with "Start fresh" (empty history) next to "Reset demo".
function startFresh() {
    let d = {};
    try { d = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { /* empty */ }
    const fresh = { consent: d.consent, calib: d.calib || null, attempts: [], songs: [], checks: [], checkups: [], coach: [], experiments: [], noteTask: 'free', melodies: d.melodies };
    rawSet.call(localStorage, KEY, JSON.stringify(fresh));
    window.vocalLab.voiceDelete(null).finally(() => location.reload());
}
function resetDemo() {
    localStorage.removeItem(KEY);
    localStorage.removeItem('jazzper.theme');
    window.vocalLab.voiceDelete(null).finally(() => location.reload());
}
function sampleBanners() {
    for (const id of ['v-home', 'v-progress', 'v-me']) {
        const v = document.getElementById(id);
        if (!v) continue;
        let b = v.querySelector(':scope > .web-sample');
        if (!window.__vlHasSample) { if (b) b.remove(); continue; }
        if (b && b === v.firstElementChild) continue;
        if (!b) {
            b = document.createElement('div');
            b.className = 'web-sample';
            b.innerHTML = '<span class="web-tag">Example data</span><span class="web-sample-t">A five-week sample history, so the screens are not empty' + (id === 'v-me' ? ', the voice passport too' : '') + '. Its takes say “sample”; yours are numbered from 1.</span>'
                + '<button class="pill web-fresh">Start fresh</button><button class="pill ghost web-reset2">Reset demo</button>';
            b.querySelector('.web-fresh').onclick = startFresh;
            b.querySelector('.web-reset2').onclick = resetDemo;
        }
        v.insertBefore(b, v.firstElementChild);
    }
}
