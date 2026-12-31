// Sounds (a beep for cues, a soft bell) and the bird that cheers a new record.
'use strict';

// Close an audio context once: a stop after the sound already ended must not throw.
const shut = (ctx) => { if (ctx.state !== 'closed') ctx.close().catch(() => {}); };
function beep(freq = 880, ms = 180) {
    try {
        const ctx = new AudioContext(), o = ctx.createOscillator(), g = ctx.createGain();
        o.frequency.value = freq; g.gain.value = 0.15; o.connect(g).connect(ctx.destination);
        o.start(); o.stop(ctx.currentTime + ms / 1000); o.onended = () => shut(ctx);
    } catch { /* no audio output */ }
}

// A soft bell: a sine with its octave, quick attack, slow fade (gentler than beep()).
function chime(freq = 660, ms = 900, vol = 0.12) {
    try {
        const ctx = new AudioContext(), g = ctx.createGain(), t = ctx.currentTime;
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + ms / 1000);
        g.connect(ctx.destination);
        for (const [f, v] of [[freq, 1], [freq * 2, 0.25]]) {
            const o = ctx.createOscillator(), og = ctx.createGain();
            o.type = 'sine'; o.frequency.value = f; og.gain.value = v; o.connect(og).connect(g); o.start(t); o.stop(t + ms / 1000);
        }
        setTimeout(() => shut(ctx), ms + 200);
    } catch { /* no audio output */ }
}
// A reference note to sing back: a soft sine with a little of its octave, gentle start and end.
function tone(freq, ms = 900, vol = 0.14) {
    try {
        const ctx = new AudioContext(), g = ctx.createGain(), t = ctx.currentTime, end = t + ms / 1000;
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.06);
        g.gain.setValueAtTime(vol, end - 0.2); g.gain.exponentialRampToValueAtTime(0.0001, end);
        g.connect(ctx.destination);
        for (const [f, v] of [[freq, 1], [freq * 2, 0.15]]) {
            const o = ctx.createOscillator(), og = ctx.createGain();
            o.type = 'sine'; o.frequency.value = f; og.gain.value = v; o.connect(og).connect(g); o.start(t); o.stop(end);
        }
        setTimeout(() => shut(ctx), ms + 300);
    } catch { /* no audio output */ }
}
// A quiet reference drone (owner's extra): the key's do, soft, held under the singing, so the ear
// keeps its home note. drone(freq) starts or moves it (a short glide), drone(null) fades it out.
let droneNode = null;
function drone(freq, vol = 0.012) {
    try {
        if (freq == null) {
            if (!droneNode) return;
            const d = droneNode; droneNode = null;
            d.g.gain.setTargetAtTime(0.0001, d.ctx.currentTime, 0.25);
            setTimeout(() => shut(d.ctx), 1500);
            return;
        }
        if (droneNode && Math.abs(droneNode.freq - freq) < 0.5) return;
        if (!droneNode) {
            const ctx = new AudioContext(), g = ctx.createGain(), oscs = [];
            g.gain.setValueAtTime(0.0001, ctx.currentTime); g.gain.setTargetAtTime(vol, ctx.currentTime, 0.6);
            g.connect(ctx.destination);
            for (const [h, v] of [[1, 1], [2, 0.3], [3, 0.08]]) { const o = ctx.createOscillator(), og = ctx.createGain(); o.type = 'sine'; og.gain.value = v; o.connect(og).connect(g); o.start(); oscs.push([o, h]); }
            droneNode = { ctx, g, oscs, freq: null };
        }
        const t = droneNode.ctx.currentTime;
        for (const [o, h] of droneNode.oscs) { if (droneNode.freq == null) o.frequency.setValueAtTime(freq * h, t); else o.frequency.setTargetAtTime(freq * h, t, 0.08); }
        droneNode.freq = freq;
    } catch { /* no audio output */ }
}
// A swell to copy (messa di voce): one note, soft, growing loud in the middle, soft again.
function swellTone(freq, ms = 8000, lo = 0.015, hi = 0.2) {
    try {
        const ctx = new AudioContext(), g = ctx.createGain(), t = ctx.currentTime + 0.05, N = 64;
        const curve = new Float32Array(N);
        for (let i = 0; i < N; i++) { const k = Math.sin(Math.PI * i / (N - 1)); curve[i] = lo + (hi - lo) * k * k; }
        curve[N - 1] = 0.0001;
        g.gain.setValueAtTime(0.0001, t - 0.04); g.gain.setValueCurveAtTime(curve, t, ms / 1000);
        g.connect(ctx.destination);
        for (const [f, v] of [[freq, 1], [freq * 2, 0.15]]) {
            const o = ctx.createOscillator(), og = ctx.createGain();
            o.type = 'sine'; o.frequency.value = f; og.gain.value = v; o.connect(og).connect(g); o.start(t); o.stop(t + ms / 1000 + 0.05);
        }
        setTimeout(() => shut(ctx), ms + 400);
    } catch { /* no audio output */ }
}
// A phrase to sing back, played the way it is sung: one voice, each note held for its length, joined
// legato (a short glide and a soft dip between notes), a gentle start and end. notes: [{ freq, ms }].
// Returns stop().
function phrase(notes, vol = 0.13) {
    try {
        const ctx = new AudioContext(), g = ctx.createGain(), t0 = ctx.currentTime + 0.05;
        const total = notes.reduce((x, n) => x + n.ms, 0) / 1000, end = t0 + total;
        g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(vol, t0 + 0.08);
        let t = t0;
        notes.forEach((n, i) => {
            if (i) { g.gain.setValueAtTime(vol, t - 0.05); g.gain.linearRampToValueAtTime(vol * 0.55, t); g.gain.linearRampToValueAtTime(vol, t + 0.07); }
            t += n.ms / 1000;
        });
        g.gain.setValueAtTime(vol, end - 0.25); g.gain.exponentialRampToValueAtTime(0.0001, end);
        g.connect(ctx.destination);
        const oscs = [[1, 1], [2, 0.18], [3, 0.06]].map(([h, v]) => {
            const o = ctx.createOscillator(), og = ctx.createGain(); o.type = 'sine'; og.gain.value = v; o.connect(og).connect(g);
            let tt = t0;
            notes.forEach((n, i) => { if (i) o.frequency.setTargetAtTime(n.freq * h, tt - 0.02, 0.025); else o.frequency.setValueAtTime(n.freq * h, tt); tt += n.ms / 1000; });
            o.start(t0); o.stop(end + 0.05); return o;
        });
        const close = setTimeout(() => shut(ctx), total * 1000 + 400);
        return () => { clearTimeout(close); try { g.gain.cancelScheduledValues(ctx.currentTime); g.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.03); setTimeout(() => shut(ctx), 200); } catch { /* closed */ } void oscs; };
    } catch { return () => {}; }
}
// The little bird that sings along: simple round shapes, drawn in the theme colours.
function mascot(cls = '') {
    return `<svg class="bird ${cls}" width="80" height="72" viewBox="0 0 80 72" aria-hidden="true">
        <path class="b-tail" d="M58 40q16-2 18 10q-10 0-16-4z"/>
        <ellipse class="b-body" cx="38" cy="42" rx="24" ry="21"/>
        <ellipse class="b-belly" cx="40" cy="49" rx="13" ry="11"/>
        <path class="b-wing" d="M44 38q12 0 12 12q-10 2-14-6z"/>
        <path class="b-tuft" d="M34 22q0-9 7-11M38 22q4-7 10-7"/>
        <circle class="b-cheek" cx="27" cy="44" r="3.5"/>
        <circle class="b-eye" cx="30" cy="35" r="3.6"/><circle class="b-shine" cx="31.2" cy="33.8" r="1.2"/>
        <path class="b-beak" d="M17 38l-9-2l9 7z"/>
        <path class="b-feet" d="M33 62v5M43 62v5M30 67h6M40 67h6"/>
    </svg>`;
}
// A short cheer for a real milestone (a new record): the bird pops up and sings a few notes.
function celebrate(title, sub = '') {
    let el = document.getElementById('cheer');
    if (!el) { el = document.createElement('div'); el.id = 'cheer'; document.body.appendChild(el); }
    const notes = Array.from({ length: 7 }, (_, i) => `<span class="fly n${i}">${'♪♫♩♬'[i % 4]}</span>`).join('');
    const dots = Array.from({ length: 10 }, (_, i) => `<i class="spark s${i}"></i>`).join('');
    el.innerHTML = `<div class="cheer-box">${mascot('sing')}<div class="cheer-t">${title}</div>${sub ? `<div class="cheer-s">${sub}</div>` : ''}${notes}${dots}</div>`;
    el.className = 'on';
    [523, 659, 784].forEach((f, i) => setTimeout(() => chime(f, 700, 0.09), i * 140));
    clearTimeout(celebrate.t);
    celebrate.t = setTimeout(() => { el.className = ''; }, 2600);
    el.onclick = () => { el.className = ''; };
}

module.exports = { beep, chime, tone, swellTone, drone, mascot, celebrate, phrase };
