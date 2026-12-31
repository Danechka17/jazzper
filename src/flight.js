// Long Flight: the long note as a game. Breathe in to pull the sling (camera), start singing to
// fly (microphone), stay in the light band to fly through the rings: one ring for each second in
// tune. Stars for each flight. Only the bird, the sky and the scoring live here; the note itself
// is still heard and measured by renderer.js and analysis.js.
'use strict';

const { detectKey, NAMES } = require('./melody');

// Five-note stairs from your note, up and back down: do re mi fa sol fa mi re do.
const STAIRS = [0, 2, 4, 5, 7, 5, 4, 2, 0];

// Stars for one flight, from its seconds in tune and the earlier flights on the same note (the old
// rule, kept for the stairs takes in the history): 1 = 2 s in tune, 2 = your usual, 3 = your record.
function flightStars(sec, earlier = []) {
    if (!(sec >= 2)) return 0;
    const prev = earlier.filter(Number.isFinite);
    if (!prev.length) return sec >= 8 ? 3 : sec >= 4 ? 2 : 1;
    if (sec >= Math.max(...prev) - 0.05) return 3; // a tie with the record counts (shown as the same tenth)
    const usual = prev.length >= 3 ? [...prev].sort((a, b) => a - b)[prev.length >> 1] : 4;
    return sec >= usual ? 2 : 1;
}

// Five stars for a long note, judged the way a voice teacher does (docs/LONG_NOTES.md): an even,
// free sound for a comfortable length, ended while there is still air. Not a record length: singing
// to the last breath squeezes the throat, so seconds past the goal earn nothing more.
const GOAL_S = 8; // the goal length of a long note
const SWELL_S = 8; // a swell (messa di voce): about 4 s louder, 4 s softer
const SWELL_DB = 6; // louder and softer by at least this much
function steadyOk(p) {
    if (p.wobbleCents == null) return false;
    return p.wobbleCents <= 18 || (!!p.vibrato && p.wobbleCents <= 45); // a regular vibrato is fine
}
function cleanEnd(p, len) {
    return p.breakAtS == null && !(p.sagCents < -20 || p.sagCents > 20) && !(p.levelDropAtS != null && p.levelDropAtS < len - 0.8);
}
function noteChecks(r, task) {
    const p = r && r.ok ? r.pitch : null;
    if (!p) return [];
    // on: all the time on the note, a miss in between allowed (as the rings count it); inT: without a miss.
    const len = r.phraseS || 0, inT = p.inTuneS || 0, on = Math.max(inT, p.onNoteS ?? 0), all = !p.lostCause;
    if (task === 'swell') {
        const lv = p.level || {}, up = lv.peakDb - lv.startDb, down = lv.peakDb - lv.endDb, at = len > 0 ? lv.peakAtS / len : null;
        return [
            { ok: inT >= 3, text: 'a real note: 3 s in tune' },
            { ok: up >= SWELL_DB, text: 'grew louder' },
            { ok: down >= SWELL_DB, text: 'came back soft' },
            { ok: up >= SWELL_DB && down >= SWELL_DB && at >= 0.3 && at <= 0.75 && len >= SWELL_S - 2, text: `loudest in the middle of ${SWELL_S - 2} s or more` },
            { ok: all && inT >= 3, text: 'the note did not move as it grew' },
        ];
    }
    return [
        { ok: on >= 3, text: 'a real note: 3 s on it' },
        { ok: on >= GOAL_S, text: `the goal: ${GOAL_S} s on the note` },
        { ok: on >= 3 && steadyOk(p), text: 'an even sound, no wobble' },
        { ok: on >= 3 && all, text: p.lostCause === 'start' ? 'on the note from the very start' : 'in tune to the end, no slips' },
        { ok: on >= 3 && cleanEnd(p, len), text: 'a clean ending, with air to spare' },
    ];
}
// The stars: the first one is the gate (no real note, no stars); then one for each check passed.
function noteStars(r, task) {
    const c = noteChecks(r, task);
    return c.length && c[0].ok ? c.filter((x) => x.ok).length : 0;
}
const ringsFor = (sec) => Math.max(0, Math.floor(sec || 0));
const starsText = (n, of = 5) => '★'.repeat(n) + '☆'.repeat(Math.max(0, of - n));

// Colours of the sky scene, day and night.
function skyColors() {
    const night = typeof document !== 'undefined' && document.documentElement.dataset.theme === 'night';
    return night
        ? { top: '#0F2723', bottom: '#183A33', sun: '#F3E7B5', glow: 'rgba(243,231,181,.10)', cloud: 'rgba(255,255,255,.06)', hill1: '#1B4840', hill2: '#215548', grid: 0.22 }
        : { top: '#CDEEE4', bottom: '#F1FAF6', sun: '#FFF1BF', glow: 'rgba(255,233,160,.35)', cloud: 'rgba(255,255,255,.75)', hill1: '#BFE9DC', hill2: '#A9E2D2', grid: 0.35 };
}

// The sky behind the pitch lines: a soft gradient, a sun, two slow clouds and two rows of hills.
function drawSky(ctx, w, h, t = 0) {
    const k = skyColors();
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, k.top); g.addColorStop(1, k.bottom);
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    const sx = w - 70, sy = 46;
    const halo = ctx.createRadialGradient(sx, sy, 18, sx, sy, 70);
    halo.addColorStop(0, k.glow); halo.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(sx, sy, 70, 0, 2 * Math.PI); ctx.fill();
    ctx.fillStyle = k.sun; ctx.beginPath(); ctx.arc(sx, sy, 26, 0, 2 * Math.PI); ctx.fill();
    ctx.fillStyle = k.cloud;
    for (const [i, y, s] of [[0, 0.22, 1], [1, 0.38, 0.75]]) {
        const span = w + 200, x = ((i * 0.55 * span) - (t / (90 + 40 * i)) % span + span) % span - 100;
        cloud(ctx, x, h * y, 34 * s);
    }
    const hills = (y0, amp, col, ph) => {
        ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(0, h);
        for (let x = 0; x <= w; x += 16) ctx.lineTo(x, h - y0 - amp * Math.sin(x / 160 + ph) - amp * 0.5 * Math.sin(x / 63 + ph * 2));
        ctx.lineTo(w, h); ctx.closePath(); ctx.fill();
    };
    hills(34, 9, k.hill1, 0.4); hills(16, 6, k.hill2, 2.1);
    return k;
}
function cloud(ctx, x, y, r) {
    ctx.beginPath();
    ctx.arc(x, y, r * 0.6, 0, 2 * Math.PI); ctx.arc(x + r * 0.6, y - r * 0.25, r * 0.7, 0, 2 * Math.PI);
    ctx.arc(x + r * 1.3, y, r * 0.55, 0, 2 * Math.PI); ctx.rect(x, y - r * 0.1, r * 1.3, r * 0.55);
    ctx.fill();
}

// A ring to fly through. state: 'ahead' (gold), 'passed' (green, with a short flash), 'missed' (faded).
function drawRing(ctx, x, y, ry, state, flash = 0) {
    ctx.save();
    const col = state === 'passed' ? '#21A36E' : state === 'missed' ? '#9DB4AE' : '#F2B33D';
    ctx.globalAlpha = state === 'missed' ? 0.35 : state === 'ahead' ? 0.9 : 1;
    if (flash > 0) {
        ctx.globalAlpha = 0.5 * flash; ctx.strokeStyle = col; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.ellipse(x, y, ry * 0.32 + 14 * (1 - flash), ry + 14 * (1 - flash), 0, 0, 2 * Math.PI); ctx.stroke();
        ctx.globalAlpha = 1;
    }
    ctx.strokeStyle = col; ctx.lineWidth = 6;
    ctx.beginPath(); ctx.ellipse(x, y, ry * 0.32, ry, 0, 0, 2 * Math.PI); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.ellipse(x - 1, y, ry * 0.32 - 2, ry - 3, 0, Math.PI * 0.6, Math.PI * 1.25); ctx.stroke();
    ctx.restore();
}

// A passed ring (owner's chosen effect): it spreads out as a golden wave and dissolves, with a
// small burst of sparks; k runs 0..1 over about half a second.
const easeOut = (k) => 1 - (1 - Math.max(0, Math.min(1, k))) ** 3;
function ringPop(ctx, x, y, ry, k) {
    if (k >= 1) return;
    const e = easeOut(k);
    ctx.save(); ctx.globalAlpha = 1 - k; ctx.strokeStyle = '#F2B33D'; ctx.lineWidth = 6 * (1 - k) + 1;
    ctx.beginPath(); ctx.ellipse(x, y, ry * 0.32 * (1 + 1.4 * e), ry * (1 + 0.6 * e), 0, 0, 2 * Math.PI); ctx.stroke();
    ctx.fillStyle = '#FFE3A0';
    for (let j = 0; j < 10; j++) { const a = j * 2 * Math.PI / 10 + 0.4, r = 14 + 40 * e; ctx.beginPath(); ctx.arc(x + r * Math.cos(a), y + r * Math.sin(a), 3.2 * (1 - k) + 0.8, 0, 2 * Math.PI); ctx.fill(); }
    ctx.restore();
}
// A spark that flies from (x, y) to the counter at (cx, cy) along an arc; k 0..1.
function sparkTo(ctx, x, y, cx, cy, k) {
    if (k >= 1) return;
    const e = easeOut(k), mx = (x + cx) / 2, my = Math.min(y, cy) - 50;
    const bx = (1 - e) ** 2 * x + 2 * (1 - e) * e * mx + e * e * cx, by = (1 - e) ** 2 * y + 2 * (1 - e) * e * my + e * e * cy;
    ctx.save(); ctx.fillStyle = '#F2B33D'; ctx.shadowColor = '#F2B33D'; ctx.shadowBlur = 10; ctx.beginPath(); ctx.arc(bx, by, 4, 0, 2 * Math.PI); ctx.fill(); ctx.restore();
}
// Soft air curls left behind by the wings (owner's choice instead of a fiery trail): thin light
// spirals that widen, drift back and fade within 0.8 s. trail: [{ t (ms), y }] of the bird; X: time to x.
function airCurls(ctx, trail, now, X, size) {
    const life = 800;
    ctx.save(); ctx.lineCap = 'round';
    for (const p of trail) {
        const age = now - p.t; if (age < 40 || age > life) continue;
        const k = age / life, side = p.i % 2 ? 1 : -1;
        const cx = X(p.t) - size * 0.42 - 10 * k, cy = p.y + side * (size * 0.16 + 9 * easeOut(k));
        const r = 2.5 + 9 * easeOut(k), a0 = p.i * 1.3;
        ctx.beginPath();
        for (let j = 0; j <= 14; j++) { const u = j / 14, a = a0 + side * u * 4.2, rr = r * (0.25 + 0.75 * u); const px = cx + rr * Math.cos(a), py = cy + rr * Math.sin(a) * 0.7; j ? ctx.lineTo(px, py) : ctx.moveTo(px, py); }
        const al = (1 - k) ** 1.4;
        ctx.globalAlpha = 0.28 * al; ctx.strokeStyle = '#6FA3BF'; ctx.lineWidth = 2.2 * (1 - k) + 2; ctx.stroke();
        ctx.globalAlpha = 0.9 * al; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.6 * (1 - k) + 0.7; ctx.stroke();
    }
    ctx.restore();
}

// A berry just picked: a ring that opens and fades, and six specks flying out. k: 0 → 1.
function berryPop(ctx, x, y, k) {
    ctx.save();
    const e = 1 - (1 - k) ** 2;
    ctx.globalAlpha = 1 - k;
    ctx.strokeStyle = '#21A36E'; ctx.lineWidth = 3 * (1 - k) + 1;
    ctx.beginPath(); ctx.arc(x, y, 12 + 18 * e, 0, 2 * Math.PI); ctx.stroke();
    ctx.fillStyle = '#F2B33D';
    for (let j = 0; j < 6; j++) { const a = j * Math.PI / 3 + 0.4, r = 14 + 22 * e; ctx.beginPath(); ctx.arc(x + r * Math.cos(a), y + r * Math.sin(a), 3 * (1 - k) + 1, 0, 2 * Math.PI); ctx.fill(); }
    ctx.restore();
}
// A picked berry (owner's choice): the burst, a "+1" that rises and fades, and the berry flying in
// an arc to the counter at c = { x, y }; age in seconds.
function berryPicked(ctx, x, y, age, c) {
    if (age >= 0.9) return;
    if (age < 0.5) berryPop(ctx, x, y, age / 0.5);
    ctx.save(); ctx.globalAlpha = 1 - age / 0.9; ctx.fillStyle = '#21A36E'; ctx.font = '800 18px "Nunito Sans", system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('+1', x, y - 22 - 40 * easeOut(age / 0.9)); ctx.restore();
    if (age < 0.6) {
        const k = easeOut(age / 0.6), mx = (x + c.x) / 2, my = Math.min(y, c.y) - 60;
        const qx = (1 - k) ** 2 * x + 2 * (1 - k) * k * mx + k * k * c.x, qy = (1 - k) ** 2 * y + 2 * (1 - k) * k * my + k * k * c.y;
        ctx.save(); ctx.translate(qx, qy); ctx.scale(1 - 0.4 * k, 1 - 0.4 * k); drawBerry(ctx, 0, 0, 'ahead'); ctx.restore();
    }
}
// A missed berry: it jiggles, greys and falls, turning and shrinking, gone in 1.3 s.
function berryMissed(ctx, x, y, age) {
    if (age >= 1.3) return;
    const k = age / 1.3, jig = age < 0.18 ? 3 * Math.sin(age * 90) : 0, fall = Math.max(0, age - 0.18);
    ctx.save(); ctx.translate(x + jig, y + 260 * fall ** 2); ctx.rotate(1.6 * fall); ctx.scale(1 - 0.45 * k, 1 - 0.45 * k); ctx.globalAlpha = 1 - k ** 2;
    drawBerry(ctx, 0, 0, age < 0.18 ? 'ahead' : 'missed'); ctx.restore();
}

// The sling: a wooden fork standing on the ground at x, with its rubber band. While loaded the band
// runs to the back of the bird at (bx, by); after the launch it hangs straight between the prongs.
function drawSling(ctx, x, forkY, groundY, loaded, bx, by) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#8A5A3B'; ctx.lineWidth = 9;
    ctx.beginPath(); ctx.moveTo(x, groundY); ctx.lineTo(x, forkY); ctx.stroke();
    ctx.lineWidth = 7;
    ctx.beginPath(); ctx.moveTo(x, forkY + 2); ctx.lineTo(x - 15, forkY - 24); ctx.moveTo(x, forkY + 2); ctx.lineTo(x + 15, forkY - 24); ctx.stroke();
    ctx.strokeStyle = '#5B3A26'; ctx.lineWidth = 3.5;
    ctx.beginPath();
    if (loaded) { ctx.moveTo(x - 15, forkY - 22); ctx.lineTo(bx, by); ctx.lineTo(x + 15, forkY - 22); }
    else { ctx.moveTo(x - 15, forkY - 22); ctx.quadraticCurveTo(x, forkY - 12, x + 15, forkY - 22); }
    ctx.stroke();
    ctx.restore();
}

// A berry on the song path: pink ahead (the next one bobs), green once picked, faded when missed.
function drawBerry(ctx, x, y, state, t = 0) {
    ctx.save();
    const r = state === 'next' ? 12 : 10, bob = state === 'next' ? 1.5 * Math.sin(t / 220) : 0;
    ctx.globalAlpha = state === 'missed' ? 0.3 : 1;
    const col = state === 'got' ? '#21A36E' : state === 'missed' ? '#9DB4AE' : '#D1497F';
    ctx.translate(x, y + bob);
    ctx.strokeStyle = '#4C7A3A'; ctx.lineWidth = 2; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(0, -r + 1); ctx.quadraticCurveTo(2, -r - 6, 6, -r - 8); ctx.stroke();
    ctx.fillStyle = '#5FA94A'; ctx.beginPath(); ctx.ellipse(6, -r - 6, 5, 2.6, -0.5, 0, 2 * Math.PI); ctx.fill();
    ctx.fillStyle = col; ctx.beginPath(); ctx.arc(0, 0, r, 0, 2 * Math.PI); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.55)'; ctx.beginPath(); ctx.arc(-3.5, -3.5, 3, 0, 2 * Math.PI); ctx.fill();
    ctx.restore();
}

// Song Forest: follows the singer through the melody at their own tempo and key. Each held pitch
// (150 ms, a new one after a break in the voice or a change of pitch) is matched to the next note
// of the melody (any octave); a skipped note is passed over; three misses by the same amount in a
// row mean the singer is in another key, so the key moves. The first held note sets the key.
// notes: [{t (s), midi}]. A live guide only: the result is scored by analysis.js.
// Song Forest: follows the singer through the song's notes, in the singer's own key and tempo.
// The key (shift, in semitones, may be fractional) comes from the first note and keeps adapting to
// the singer's tuning; a note sung can match the next one or two ahead (repeated notes often merge);
// and when three notes in a row match nothing, it looks for where the singer really is (the last
// three notes sung, as a shape, against the next few in the song) and moves there, key and place.
// A berry counts when a pitch is held HOLD_MS (steady within half a semitone) and lands within
// FOLLOW_TOL semitones of it, in any octave.
const FOLLOW_TOL = 0.9, ANCHOR_TOL = 1.05, ANCHOR_AHEAD = 8, ANCHOR_DRIFT = 3.5, HOLD_MS = 150;
// opts.shift: the key to show the berries in before the first note (semitones from the written
// key, see startShift). The first held note then sets the key from what was really sung.
function makeFollower(notes, opts = {}) {
    const f = { notes, ptr: 0, shift: null, preset: Number.isFinite(opts.shift) ? opts.shift : null, got: [], missed: [], hold: null, mism: [], recent: [] };
    const fold = (x) => x - 12 * Math.round(x / 12);
    const diff = (m, i) => fold(m - (notes[i].midi + f.shift));
    const take = (i, t, m) => {
        for (let k = f.ptr; k < i; k++) f.missed.push({ i: k, t });
        f.got.push({ i, t }); f.ptr = i + 1; f.mism = [];
        if (m != null) f.shift += 0.3 * diff(m, i); // follow the singer's tuning a little
    };
    function reanchor(t) {
        const R = f.recent.slice(-3);
        if (R.length < 3) return false;
        let best = null;
        for (let j = Math.max(0, f.ptr - 1); j <= Math.min(notes.length - 3, f.ptr + ANCHOR_AHEAD); j++) {
            const offs = R.map((r, k) => r.m - notes[j + k].midi);
            const sh = offs[0] + [0, ...offs.slice(1).map((o) => fold(o - offs[0]))].sort((x, y) => x - y)[1]; // median, octave-safe
            const err = Math.max(...offs.map((o) => Math.abs(fold(o - sh))));
            if (Math.abs(fold(sh - f.shift)) > ANCHOR_DRIFT) continue; // a singer’s key drifts (live: up to 3 semitones by the last phrase), it does not jump further
            if (err <= ANCHOR_TOL && (!best || err < best.err - 0.05 || (Math.abs(err - best.err) <= 0.05 && Math.abs(j - f.ptr) < Math.abs(best.j - f.ptr)))) best = { j, sh, err };
        }
        if (!best) return false;
        f.shift = best.sh;
        for (let k = 0; k < 3; k++) { for (let q = f.ptr; q < best.j + k; q++) f.missed.push({ i: q, t }); if (best.j + k >= f.ptr) { f.got.push({ i: best.j + k, t: R[k].t }); f.ptr = best.j + k + 1; } }
        f.mism = [];
        return true;
    }
    function judge(m, t) {
        f.recent.push({ m, t }); if (f.recent.length > 6) f.recent.shift();
        if (f.ptr >= notes.length) return;
        if (f.shift == null) { f.shift = m - notes[f.ptr].midi; take(f.ptr, t, null); return; }
        // After a run of misses, the last three notes as a shape say best where the singer is.
        if (f.mism.length >= 2 && reanchor(t)) return;
        for (let k = f.ptr; k <= Math.min(notes.length - 1, f.ptr + 2); k++) if (Math.abs(diff(m, k)) <= FOLLOW_TOL) return take(k, t, m);
        const d = diff(m, f.ptr);
        f.mism.push(d);
        if (f.mism.length < 3) return;
        const last = f.mism.slice(-3);
        // The same note, sung the same way off three times: that is the singer's key now.
        if (Math.abs(d) <= 2.5 && last.every((x) => Math.abs(x - d) <= 0.6)) { f.shift += last.reduce((a, b) => a + b) / 3; take(f.ptr, t, null); return; }
        reanchor(t);
    }
    // db (optional): the level. The same note sung again on one breath ("Freu-de", "twin-kle") keeps
    // its pitch: a new syllable shows as a dip in level (6 dB or more) and a rise back, so that starts a
    // new note too, once the held one has been judged. With no dip at all, see legato().
    f.feed = (t, m, db = null) => {
        if (m == null || !Number.isFinite(m)) { f.hold = null; return; }
        const lv = Number.isFinite(db) ? db : null;
        if (f.hold && f.hold.used && lv != null && f.hold.peak != null) {
            if (lv <= f.hold.peak - 6) f.hold.dipAt = f.hold.dipAt ?? t;
            else if (f.hold.dipAt != null && lv >= f.hold.peak - 3 && t - f.hold.dipAt >= 40 && t - f.hold.dipAt <= 500) f.hold = null;
            else if (f.hold.dipAt != null && t - f.hold.dipAt > 500) { f.hold.dipAt = null; f.hold.peak = lv; } // a fade, not a new syllable
        }
        if (!f.hold || Math.abs(m - f.hold.m) > 0.5) f.hold = { m, since: t, used: false, peak: lv, dipAt: null };
        else { f.hold.m += (m - f.hold.m) * 0.2; if (lv != null && f.hold.dipAt == null) f.hold.peak = f.hold.peak == null ? lv : Math.max(lv, f.hold.peak - 0.05); }
        if (!f.hold.used && t - f.hold.since >= HOLD_MS) {
            f.hold.used = true; const n0 = f.got.length; judge(f.hold.m, t);
            if (f.got.length > n0) { f.hold.took = f.got.at(-1).i; f.hold.tookAt = t; }
        } else if (f.hold.used && f.hold.took != null) legato(t);
    };
    // The same note again with no break at all ("ah-ah", a soft "l"): when the next note is the same
    // pitch and the held one has lasted its written length (at the singer's tempo), the next berry is
    // picked too, so a repeated note never merges into one.
    function legato(t) {
        const i = f.hold.took, j = f.ptr;
        if (j !== i + 1 || j >= notes.length || Math.abs(notes[j].midi - notes[i].midi) > 0.4 || Math.abs(diff(f.hold.m, j)) > FOLLOW_TOL) return;
        const dur = (notes[j].t - notes[i].t) * 1000 * f.tempo();
        if (dur > 0 && t - f.hold.tookAt >= Math.max(HOLD_MS * 2, dur * 0.9)) { take(j, t, f.hold.m); f.hold.took = j; f.hold.tookAt = t; }
    }
    // The singer's tempo against the song's: seconds sung per second written, from the last few
    // notes picked one after another (1 = as written, 1.3 = slower). Used to space the berries ahead.
    f.tempo = () => {
        const r = [];
        for (let k = f.got.length - 1; k > 0 && r.length < 5; k--) {
            const a = f.got[k - 1], b = f.got[k], dw = notes[b.i].t - notes[a.i].t;
            if (b.i - a.i <= 2 && dw > 0.15) r.push((b.t - a.t) / 1000 / dw);
        }
        if (r.length < 2) return 1;
        r.sort((x, y) => x - y);
        return Math.max(0.5, Math.min(2.2, r[Math.floor(r.length / 2)]));
    };
    // Where note i sits for this singer: in their key, in the octave nearest `near`.
    // The whole melody moves by one octave, never note by note: an octave leap ("happy birth-DAY dear")
    // must stay a leap up, not fold down to the bottom of the screen.
    const lo = Math.min(...notes.map((n) => n.midi)), hi = Math.max(...notes.map((n) => n.midi));
    const sh = (near) => f.shift ?? f.preset ?? (near != null ? near - notes[f.ptr < notes.length ? f.ptr : 0].midi : 0);
    f.centre = (near) => (lo + hi) / 2 + sh(near) - (near == null ? 0 : 12 * Math.round(((lo + hi) / 2 + sh(near) - near) / 12));
    f.span = hi - lo;
    f.at = (i, near) => {
        const m = notes[i].midi + sh(near);
        return near == null ? m : m - 12 * Math.round(((lo + hi) / 2 + sh(near) - near) / 12);
    };
    // The key the berries are in now, in whole semitones from the written key.
    f.key = () => (f.shift ?? f.preset) == null ? null : Math.round(f.shift ?? f.preset);
    return f;
}

// ---- Song Forest: the starting key for this singer.
const DEFAULT_CENTRE = 57; // A3: between a low and a high voice, as for the Long Flight start note
const med = (a) => { const s = [...a].sort((x, y) => x - y), n = s.length; return n ? (n % 2 ? s[n >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };
const hzToMidi = (hz) => 69 + 12 * Math.log2(hz / 440);
// Where this singer sings comfortably (MIDI): the notes sung back in the last check-up (the voice
// passport), else recent singing (the middle of each of the last three songs and the last twelve
// Long Flight notes), else A3. Returns { midi, from: 'checkup' | 'recent' | 'default' }.
function voiceCentre(data = {}) {
    const cu = (data.checkups || []).at(-1);
    const back = (cu?.match || []).filter((m) => Number.isFinite(m.cents) && Number.isFinite(m.target)).map((m) => m.target + m.cents / 100 + 12 * (m.octave || 0));
    if (back.length >= 3) return { midi: med(back), from: 'checkup' };
    const vals = [];
    for (const s of (data.songs || []).filter((x) => x.result?.ok && Array.isArray(x.audio)).slice(-3)) {
        const f = s.audio.filter((p) => p.f0 > 50 && p.f0 < 1500).map((p) => hzToMidi(p.f0));
        if (f.length >= 20) vals.push(med(f));
    }
    for (const a of (data.attempts || []).filter((x) => x.result?.ok && x.result.targetMidi >= 28 && x.result.targetMidi <= 88).slice(-12)) vals.push(a.result.targetMidi);
    if (vals.length) return { midi: med(vals), from: 'recent' };
    return { midi: DEFAULT_CENTRE, from: 'default' };
}
// The whole-semitone shift that puts the middle of the melody (its median note) nearest the
// singer's centre: this also picks the octave.
function startShift(notes, centre) {
    const m = med(notes.map((n) => n.midi));
    return m == null || !Number.isFinite(centre) ? 0 : Math.round(centre - m);
}
// The written key of a melody ({ tonic, mode }), from its notes weighted by length; a short tune
// (under 8 notes) is taken to be in the major key of its last note.
function writtenKey(notes) {
    const k = detectKey(notes.map((n) => ({ m: n.midi, t0: n.t * 1000, t1: (n.t + (n.d || 0.4)) * 1000 })));
    return k ? { tonic: k.tonic, mode: k.mode } : notes.length ? { tonic: ((Math.round(notes.at(-1).midi) % 12) + 12) % 12, mode: 'major' } : null;
}
// The key's name once moved by `shift` semitones: 'D major'.
function keyName(key, shift = 0) {
    return key ? `${NAMES[(((key.tonic + Math.round(shift)) % 12) + 12) % 12]} ${key.mode}` : null;
}

module.exports = { makeFollower, voiceCentre, startShift, writtenKey, keyName, FOLLOW_TOL, HOLD_MS, drawBerry, STAIRS, flightStars, noteStars, noteChecks, GOAL_S, SWELL_S, SWELL_DB, ringsFor, starsText, drawSky, drawRing, ringPop, sparkTo, airCurls, berryPop, berryPicked, berryMissed, drawSling };
