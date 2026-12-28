// Bird Valley: the voice flies the bird, level by level (the slingshot idea, steered by voice).
//   pitch     = height: sing higher and the bird climbs, lower and it dips
//   duration  = distance: it flies while you sing, and glides down when you stop
//   steadiness= a smooth path: a wobbly voice makes the bird wobble
// The power lines between the poles are the staff: the bird flies between the wires, each note you
// pass is written on them, and going off the note gives a small harmless zap (three feathers = three
// zaps). The nest sits on the wire right after the last note: stop singing there to land.
'use strict';
const { drawSky } = require('./flight');
const { drawBird } = require('./bird');
const { SIG_STEP, fitKey, drawClef, drawSignature, drawHead, drawNote } = require('./staff');
const { setup } = require('./games');

// Levels follow beginner solfège practice (docs/SOLFEGE_NOTES.md): your start note is do, every
// phrase stays in one key (major, or natural minor in its own stage), starts and ends on do, moves
// by steps first, then skips inside the tonic chord (do-mi-sol), then la, then the half steps (fa,
// ti), leaps do-sol and the octave, minor, longer phrases. Shapes are arches: what goes up comes back
// down by the same notes (or by steps after a leap).
// Segments: [from s, to s, semitones above your start note]; berries along them.
const SOL = { ti_: -1, do: 0, re: 2, mi: 4, fa: 5, sol: 7, la: 9, ti: 11, do2: 12, me: 3 };
const phrase = (id, stage, name, notes, len) => {
    let t = 0;
    const segs = notes.split(' ').map((k) => { const seg = [+t.toFixed(2), +(t + len).toFixed(2), SOL[k]]; t += len; return seg; });
    return { id, stage, name, segs, solfa: notes.replace(/do2/g, 'do’').replace(/ti_/g, 'ti,') };
};
const STAGES = ['One note', 'Steps', 'Skips in the chord', 'Five notes', 'Leaps in the chord', 'Up to do', 'Minor', 'Longer phrases'];
const LEVELS = [
    { id: 1, stage: 0, name: 'First hop', segs: [[0, 3, 0]], solfa: 'do' },
    { id: 2, stage: 0, name: 'Further', segs: [[0, 6, 0]], solfa: 'do' },
    phrase(3, 1, 'A step up and back', 'do re do', 2),
    phrase(4, 1, 'Three steps', 'do re mi re do', 1.6),
    phrase(5, 1, 'Down the steps', 'mi re do', 2),
    phrase(6, 1, 'Up and down', 'do re mi re do re mi re do', 1),
    phrase(7, 2, 'A little skip', 'do mi do', 2),
    phrase(8, 2, 'Skip up, step down', 'do mi re do', 1.6),
    phrase(9, 2, 'The bugle', 'do mi sol mi do', 1.5),
    phrase(10, 2, 'From the top', 'sol mi re do', 1.6),
    phrase(11, 3, 'Five notes', 'do re mi sol mi re do', 1.2),
    phrase(12, 3, 'Up to la', 'sol la sol mi do', 1.4),
    phrase(13, 3, 'Fa next door', 'do re mi fa mi re do', 1.2),
    phrase(14, 3, 'Five steps', 'do re mi fa sol fa mi re do', 1),
    phrase(15, 4, 'Big jump', 'do sol do', 2),
    phrase(16, 4, 'Jump, then walk down', 'do sol fa mi re do', 1.3),
    phrase(17, 4, 'Jump down, walk back', 'sol do re mi re do', 1.3),
    phrase(18, 4, 'Jump up, skip down', 'do sol mi do', 1.6),
    phrase(19, 5, 'Under do', 'do ti_ do', 2),
    phrase(20, 5, 'Home from below', 'do re do ti_ do', 1.5),
    phrase(21, 5, 'Walk down home', 'sol fa mi re do ti_ do', 1.2),
    phrase(22, 5, 'The whole chord', 'do mi sol do2 sol mi do', 1.2),
    phrase(23, 6, 'Minor step', 'do re me re do', 1.6),
    phrase(24, 6, 'Minor chord', 'do me sol me do', 1.5),
    phrase(25, 6, 'Minor five steps', 'do re me fa sol fa me re do', 1),
    phrase(26, 6, 'Minor, from the top', 'sol fa me re do', 1.4),
    phrase(27, 7, 'Pentatonic arch', 'do re mi sol la sol mi re do', 1),
    phrase(28, 7, 'Chord and la', 'do mi sol la sol mi do', 1.2),
    phrase(29, 7, 'Scale to the top', 'do re mi fa sol la ti do2', 1),
    phrase(30, 7, 'Long flight', 'do', 10),
];
const LAND_TOL = 1.3; // semitones (any octave)
// Landing: when you STOPPED singing counts (not when the silence was noticed): from late in the last note on;
// your height is the middle of the last stretch you sang, without the breathy fade-out of the last 150 ms.
// Time to find the note: the bird hovers at the sling while you search; the flight (and the clock)
// starts once you hold the first note for FIND_HOLD_MS, or after FIND_MAX_MS anyway.
const FIND_TOL = 1.0, FIND_HOLD_MS = 300, FIND_MAX_MS = 6000;
// After the last level the run goes on with bonus phrases made by the same rules: in one key (major,
// or minor every third one), from do up by steps or tonic-chord skips to a top note and back down by
// the same notes, a little faster each time.
function bonusLevel(id) {
    let k = id * 7919; const rnd = () => ((k = (k * 1103515245 + 12345) % 2147483648) / 2147483648);
    const minor = id % 3 === 0, scale = minor ? [0, 2, 3, 5, 7] : [0, 2, 4, 5, 7, 9], chord = minor ? [0, 3, 7] : [0, 4, 7];
    const up = [0];
    const peakN = 3 + Math.floor(rnd() * 2);
    while (up.length < peakN) {
        const cur = up.at(-1), i = scale.indexOf(cur);
        const skip = chord.includes(cur) && rnd() < 0.35 ? chord[chord.indexOf(cur) + 1] : undefined;
        const next = skip ?? scale[i + 1];
        if (next == null) break;
        up.push(next);
    }
    const notes = [...up, ...up.slice(0, -1).reverse()];
    const len = Math.max(0.9, 1.3 - (id - LEVELS.length) * 0.04);
    const segs = notes.map((n, i) => [+(i * len).toFixed(2), +((i + 1) * len).toFixed(2), n]);
    return { id, name: `Bonus ${id - LEVELS.length}${minor ? ' · minor' : ''}`, segs, bonus: true };
}
const levelById = (id) => LEVELS.find((l) => l.id === id) || bonusLevel(id);
const fold = (d) => ((((d + 6) % 12) + 12) % 12) - 6;

// The plan of a level: its notes (one per segment, written on the staff once passed), where the
// nest is (right after the last note, on the do wire) and from when stopping lands.
const NEST_AFTER_S = 0.5;
function levelPlan(lv) {
    const end = lv.segs.at(-1)[1], last = lv.segs.at(-1);
    const notes = lv.segs.map(([a, b, n]) => ({ a, b, n, zapped: false }));
    // Stopping lands from the last second of the last note on (as the last berry was before).
    let lastMark = last[0] + Math.min(0.8, (last[1] - last[0]) * 0.7);
    while (lastMark + 1 < last[1] - 0.15) lastMark += 1;
    return { end, notes, nest: { t: end + NEST_AFTER_S, n: last[2] }, landFrom: lastMark - 0.15 };
}
const noteAt = (lv, s) => { for (const [a, b, n] of lv.segs) if (s >= a && s < b) return n; return lv.segs.at(-1)[2]; };

// Zaps (owner's design): off the note by more than ZAP_TOL semitones for ZAP_MS (after the first
// ZAP_GRACE_S of each note, the move to it) gives a small harmless zap; then ZAP_COOL_MS of grace.
// LIVES feathers: the last zap lands the bird on the grass.
// Beginner-friendly (owner, 2026-12-29: "still far too strict"): off by more than 1.3 semitones (a
// half step either way still counts), for 0.6 s, after 0.45 s to settle on each new note.
const ZAP_TOL = 1.3, ZAP_MS = 600, ZAP_GRACE_S = 0.45, ZAP_COOL_MS = 1200, LIVES = 3;

// Five stars by how close you sang (owner, 2026-12-29: five stars came too easily; a whole level a
// semitone flat still got 5). acc = the typical distance from each note, in cents (its median over
// the note, after the move onto it, averaged over the notes): up to 25 cents 5 stars, 45 4, 70 3,
// further 2; each zap one less, a wobbly voice one less; at least 1 in the nest, 0 without it.
function valleyStars(r) {
    if (!r.landed) return 0;
    const acc = r.acc ?? 0;
    let st = acc <= 25 ? 5 : acc <= 45 ? 4 : acc <= 70 ? 3 : 2;
    st -= r.zaps || 0;
    if (r.wobble >= 0.35) st -= 1;
    return Math.max(1, st);
}

/** o: { level (one of LEVELS), base (MIDI), sound(freq, ms, vol), play([{ midi, ms }]): plays the phrase as it is
 *  sung (held notes, legato) and returns stop() } */
function makeValley(o) {
    const lv = o.level, plan = levelPlan(lv), hz = (n) => 440 * 2 ** ((o.base + n - 69) / 12);
    const v = { lv, plan, base: o.base, phase: 'preview', phaseStart: null, x: 0, y: null, trail: [], wob: 0, wobN: 0,
        lastVoice: null, sungHist: [], done: false, landed: false, knocked: false, muteUntil: 0, t: 0,
        zaps: [], offSince: null, coolUntil: 0 };
    const set = (ph, t) => { v.phase = ph; v.phaseStart = t; };
    // Listening first: the phrase is played as it should be sung, each note held for its length and
    // joined to the next (owner: nobody sings short beeps); the ghost bird flies it in time.
    const listen = (t) => {
        v.stopPlay?.();
        v.stopPlay = o.play?.(lv.segs.map(([a, b, n]) => ({ midi: o.base + n, ms: (b - a) * 1000 })));
        v.listenAt = t + 50; v.muteUntil = t + 50 + plan.end * 1000 + 300;
    };
    /** Hear the phrase again (before the flight). */
    v.hear = (t) => { if (v.phase === 'fly' || v.phase === 'land' || v.phase === 'knock') return false; set('preview', t); listen(t); return true; };
    v.stop = () => v.stopPlay?.();
    v.feed = (t, db, f0) => {
        v.t = t;
        if (v.phaseStart == null) { v.phaseStart = t; listen(t); }
        const m = f0 && t > v.muteUntil ? 12 * Math.log2(f0 / 440) + 69 - o.base : null;
        if (v.phase === 'preview') { if (t > v.muteUntil + 200) set('ready', t); return; }
        if (v.phase === 'ready') {
            if (m != null) { set('find', t); v.onSince = null; v.y = noteAt(lv, 0) + fold(m - noteAt(lv, 0)); v.lastVoice = t; }
            else if (t - v.phaseStart > 20000) { v.done = true; set('end', t); }
            return;
        }
        if (v.phase === 'find') {
            const want = noteAt(lv, 0);
            if (m != null) { const sung = want + fold(m - want); v.y = v.y == null ? sung : v.y + (sung - v.y) * 0.35; v.lastVoice = t; }
            v.off = v.y - want;
            const on = m != null && Math.abs(v.off) <= FIND_TOL;
            v.onSince = on ? v.onSince ?? t : null;
            if ((v.onSince != null && t - v.onSince >= FIND_HOLD_MS) || t - v.phaseStart > FIND_MAX_MS) { set('fly', t); v.flyAt = t; o.sound?.(988, 120, 0.06); }
            else if (t - v.lastVoice > 1200) set('ready', t); // stopped while searching: wait for the next "ah"
            return;
        }
        if (v.phase === 'fly') {
            const s = (t - v.flyAt) / 1000, want = noteAt(lv, s);
            if (m != null) {
                const sung = want + fold(m - want);
                const prev = v.y;
                v.y = prev == null ? sung : prev + (sung - prev) * 0.35;
                v.lastVoice = t; v.sungHist.push({ t, y: sung }); if (v.sungHist.length > 60) v.sungHist.shift();
                v.wobN++; if (Math.abs(sung - prev) > 0.35) v.wob++;
                (v.offs = v.offs || []).push(sung - want);
                const nt0 = plan.notes.find((q) => s >= q.a && s < q.b);
                if (nt0 && s - nt0.a > ZAP_GRACE_S) (nt0.offs = nt0.offs || []).push(sung - nt0.n);
            }
            v.x = s;
            v.trail.push({ s, y: v.y }); if (v.trail.length > 1200) v.trail.shift();
            // Off the note (not in the move to it) for ZAP_MS: a zap. Silence ends the flight instead.
            const ni = plan.notes.findIndex((nt) => s >= nt.a && s < nt.b), nt = plan.notes[ni];
            const off = nt && m != null && s - nt.a > ZAP_GRACE_S && Math.abs(v.y - nt.n) > ZAP_TOL;
            v.offSince = off ? v.offSince ?? t : null;
            if (off && t - v.offSince >= ZAP_MS && t >= v.coolUntil) {
                v.zaps.push({ t, s }); nt.zapped = true; v.coolUntil = t + ZAP_COOL_MS; v.offSince = null;
                o.sound?.(220, 90, 0.04);
                if (v.zaps.length >= LIVES) { v.knocked = true; v.landed = false; v.landX = s; set('knock', t); return; }
            }
            const silent = v.lastVoice != null && t - v.lastVoice > 260;
            if (silent || s > plan.nest.t + 0.2) {
                const stopS = silent ? (v.lastVoice - v.flyAt) / 1000 : s;
                const body = v.sungHist.filter((p) => p.t >= v.lastVoice - 700 && p.t <= v.lastVoice - 150).map((p) => p.y).sort((a, b) => a - b);
                const height = body.length >= 3 ? body[body.length >> 1] : v.y;
                // The last note ends at the nest: stopping any time from late in the last note lands; the
                // bird then flies on into the nest by itself.
                // Holding the last note longer is not a mistake (owner, 2026-12-29: sang the long A3 right, held it
                // past the end and missed): still on it when the bird reaches the nest, it lands by itself.
                v.landed = stopS >= plan.landFrom && Math.abs(height - plan.nest.n) <= LAND_TOL;
                v.landX = stopS; set('land', t);
                o.sound?.(v.landed ? 784 : 330, 400, 0.1);
            }
            return;
        }
        // Landing, then the view pulls back to show the whole melody written on the wires.
        // (The phase stays, so the last picture stays on screen.)
        if (v.phase === 'land' && t - v.phaseStart > 3000) v.done = true;
        if (v.phase === 'knock' && t - v.phaseStart > 3600) v.done = true;
    };
    v.result = () => {
        const clean = plan.notes.filter((nt) => !nt.zapped && nt.b <= (v.landX ?? 0) + 0.3).length;
        const med = (a) => { const b = [...a].sort((x, y) => x - y); return b[b.length >> 1]; };
        const per = plan.notes.filter((nt) => nt.offs?.length >= 5).map((nt) => Math.abs(med(nt.offs)) * 100);
        const acc = per.length ? Math.round(per.reduce((x, y) => x + y, 0) / per.length) : null;
        const r = { level: lv.id, acc, landed: v.landed, knocked: v.knocked, zaps: v.zaps.length, notes: plan.notes.length, clean,
            got: clean, berries: plan.notes.length, offCents: v.offs?.length ? Math.round(100 * [...v.offs].sort((a, b) => a - b)[v.offs.length >> 1]) : null, sec: +(v.landX ?? 0).toFixed(1), wobble: v.wobN ? +(v.wob / v.wobN).toFixed(2) : 0, flew: v.flyAt != null };
        r.stars = valleyStars(r);
        return r;
    };
    // Developer fake microphone: a decent flight that lands.
    v.fake = (t) => {
        if (v.phase === 'ready' && t - v.phaseStart > 500) return { db: -25, f0: hz(noteAt(lv, 0) + 0.1) };
        if (v.phase === 'find') return { db: -25, f0: hz(noteAt(lv, 0) + 0.1) };
        if (v.phase === 'fly') { const s = (t - v.flyAt) / 1000; if (s < plan.end - 0.1) return { db: -25, f0: hz(noteAt(lv, s + 0.15) + 0.1) }; }
        return { db: -65, f0: null };
    };
    return v;
}

// ---------------------------------------------------------------- drawing
// Variant A of the owner's power-line design: the five wires between the poles are the staff, the bird
// flies between them, each passed note is written on the wires (grey when it had a zap) with its
// letter and syllable under the staff, the nest sits on the wire right after the last note.
const ease = (k) => 1 - (1 - Math.max(0, Math.min(1, k))) ** 3;
const clamp01 = (k) => Math.max(0, Math.min(1, k));
const SPAN = 2.3; // seconds of flight between two poles
const INK = '#1d3b34', GREY = '#9DB4AE', TARGET = '#5C4FCC';
const NIGHT = () => typeof document !== 'undefined' && document.documentElement.dataset.theme === 'night';

function label(ctx, s, x, y, size, col, weight = 800) { ctx.fillStyle = col; ctx.font = `${weight} ${size}px "Nunito Sans", system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(s, x, y); }
function pole(ctx, x, top, bottom) { ctx.fillStyle = '#7C6A58'; ctx.fillRect(x - 4, top - 8, 8, bottom - top + 8); ctx.fillStyle = '#6A5A4A'; ctx.fillRect(x - 16, top - 10, 32, 5); }
function insulator(ctx, x, y) { ctx.fillStyle = '#7FC8B4'; ctx.beginPath(); ctx.ellipse(x, y, 3.2, 4.2, 0, 0, 2 * Math.PI); ctx.fill(); ctx.fillStyle = 'rgba(255,255,255,.6)'; ctx.fillRect(x - 1.5, y - 3, 1.2, 2.5); }
function lightning(ctx, x0, y0, x1, y1, k, seed) {
    ctx.save(); ctx.globalAlpha = 1 - k; ctx.strokeStyle = '#FFD84A'; ctx.lineWidth = 3; ctx.lineJoin = 'round'; ctx.shadowColor = '#FFF3A0'; ctx.shadowBlur = 10;
    for (let b = 0; b < 2; b++) { ctx.beginPath(); ctx.moveTo(x0, y0); for (let j = 1; j <= 4; j++) { const u = j / 4, jx = ((seed * 7 + j * 13 + b * 5) % 9) - 4; ctx.lineTo(x0 + (x1 - x0) * u + jx * 1.6, y0 + (y1 - y0) * u); } ctx.stroke(); }
    ctx.restore();
}
function feather(ctx, x, y, a, col = '#14A38B') { ctx.save(); ctx.translate(x, y); ctx.rotate(a); ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(0, -9); ctx.quadraticCurveTo(6, -2, 0, 9); ctx.quadraticCurveTo(-6, -2, 0, -9); ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(0, -8); ctx.lineTo(0, 9); ctx.stroke(); ctx.restore(); }
function dizzy(ctx, x, y, t) { for (let j = 0; j < 3; j++) { const a = t * 4 + j * 2.1; ctx.save(); ctx.fillStyle = '#F2B33D'; ctx.translate(x + 16 * Math.cos(a), y + 5 * Math.sin(a)); ctx.beginPath(); for (let q = 0; q < 10; q++) { const r = q % 2 ? 2 : 5, b = q * Math.PI / 5; ctx.lineTo(r * Math.cos(b), r * Math.sin(b)); } ctx.fill(); ctx.restore(); } }
function nestAt(ctx, x, y, glow, t) {
    ctx.save(); ctx.translate(x, y);
    if (glow) { ctx.fillStyle = `rgba(255,214,120,${0.3 + 0.2 * Math.sin(t / 120)})`; ctx.beginPath(); ctx.arc(0, -4, 30, 0, 2 * Math.PI); ctx.fill(); }
    ctx.fillStyle = '#A36A3C'; ctx.beginPath(); ctx.moveTo(-24, -4); ctx.quadraticCurveTo(-22, 13, 0, 14); ctx.quadraticCurveTo(22, 13, 24, -4); ctx.quadraticCurveTo(0, 4, -24, -4); ctx.fill();
    ctx.strokeStyle = '#C98A4B'; ctx.lineWidth = 1.6; for (let j = 0; j < 6; j++) { const a = -20 + j * 7; ctx.beginPath(); ctx.moveTo(a, 1); ctx.quadraticCurveTo(a + 5, 8, a + 11, 3); ctx.stroke(); }
    ctx.strokeStyle = '#8A5A3B'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(-25, -3); ctx.quadraticCurveTo(0, 5, 25, -3); ctx.stroke(); ctx.restore();
}

/** opt: { lessMotion } (Settings: no flashes or shaking). */
function drawValley(canvas, v, t, opt = {}) {
    const { ctx, w, h } = setup(canvas);
    if (w < 10 || h < 10) return;
    drawSky(ctx, w, h, t);
    const lv = v.lv, plan = v.plan, night = NIGHT();
    const key = v.key || (v.key = fitKey(v.base, lv.segs.map((s) => s[2])));
    // Vertical layout: the staff and every note of the level fit between the top and the labels.
    const ps = plan.notes.map((nt) => key.pos(nt.n)), pLo = Math.min(-1, ...ps) - 1, pHi = Math.max(9, ...ps) + 1;
    const top = 58, bottom = h - 78, gap = Math.max(12, Math.min(26, ((bottom - top) / (pHi - pLo)) * 2));
    const base = bottom - (-pLo) * gap / 2 - ((bottom - top) - (pHi - pLo) * gap / 2) / 2;
    // Time to x: the camera keeps the bird at a third of the width; at the end (and while you listen
    // to the notes first) it pulls back to show the whole level.
    const pps = Math.max(90, Math.min(150, w / 7)), birdX = w / 3, left = gap * 3.3 + 6 + gap * SIG_STEP * Math.abs(key.sig) + gap * 1.2;
    const fitB = (w - left - 90) / plan.nest.t, sinceP = t - (v.phaseStart ?? t);
    // Smooth: the flight runs on the screen's clock (the voice arrives in uneven steps), and the bird's
    // height follows the voice on a spring stepped every frame.
    const flyS = v.phase === 'fly' ? Math.max(v.x, Math.min((t - v.flyAt) / 1000, v.x + 0.12)) : null;
    const target = v.y ?? noteAt(lv, 0), dt = Math.min(0.05, Math.max(0, (t - (v.dLast ?? t)) / 1000)); v.dLast = t;
    if (v.dpy == null || v.phase === 'preview' || v.phase === 'ready') { v.dpy = target; v.dvy = 0; }
    else for (let r = dt; r > 0; r -= 1 / 240) { const hh = Math.min(r, 1 / 240), acc = 160 * (target - v.dpy) - 2 * Math.sqrt(160) * v.dvy; v.dvy += acc * hh; v.dpy += v.dvy * hh; }
    let s = v.phase === 'fly' ? flyS : v.phase === 'land' || v.phase === 'knock' ? v.landX : 0;
    let birdS = s, z = 0;
    if (v.phase === 'preview') z = 1;
    else if (v.phase === 'ready' || v.phase === 'find') z = 1 - ease(sinceP / 700);
    if (v.phase === 'land') {
        const dur = Math.max(0.35, Math.abs(plan.nest.t - v.landX)) * 1000;
        birdS = v.landed ? v.landX + (plan.nest.t - v.landX) * clamp01(sinceP / dur) : v.landX + 0.25 * clamp01(sinceP / 900);
        z = ease((sinceP - Math.max(900, dur + 400)) / 1200);
    }
    if (v.phase === 'knock') z = ease((sinceP - 1900) / 1200);
    const camT = Math.max(0, birdS), B = pps + (fitB - pps) * z, A0 = birdX - camT * pps, A = A0 + ((left + 10) - A0) * z;
    const X = (tt) => A + B * tt;
    const pole0 = plan.nest.t;
    // The wires hang between the poles; behind the clef (no poles there) they run straight, so there is
    // never a bend without a pole.
    const sag = (x) => { const tt = (x - A) / B, u = (((tt - pole0) / SPAN) % 1 + 1) % 1, k = ((tt - pole0) / SPAN) - Math.floor((tt - pole0) / SPAN);
        const px = X(tt - k * SPAN); if (px < left - 8) return 0; return 9 * (1 - (2 * u - 1) ** 2) * (1 - 0.6 * z); };
    const lineY = (pos, x) => base - pos * (gap / 2) + sag(x);
    // Poles: the one right after the last note carries the nest.
    const t0 = (-40 - A) / B, t1 = (w + 40 - A) / B;
    for (let k = Math.ceil((t0 - pole0) / SPAN); pole0 + k * SPAN <= t1; k++) {
        const x = X(pole0 + k * SPAN); if (x < left - 8) continue; // not through the clef and the key signature
        pole(ctx, x, lineY(8, x) - 6, h - 20); for (let l = 0; l < 5; l++) insulator(ctx, x, lineY(l * 2, x) - 2);
    }
    // Wires = the staff; they go on past the nest's pole, empty (owner).
    const xEnd = w;
    ctx.strokeStyle = night ? 'rgba(220,235,230,.55)' : 'rgba(40,54,60,.55)'; ctx.lineWidth = 1.6;
    for (let l = 0; l < 5; l++) { ctx.beginPath(); for (let x = 0; x <= xEnd; x += 6) { const y = lineY(l * 2, x); x ? ctx.lineTo(x, y) : ctx.moveTo(x, y); } ctx.lineTo(xEnd, lineY(l * 2, xEnd)); ctx.stroke(); }
    // The clef and the key signature, fixed at the left.
    const ink = night ? '#E6F2EE' : INK;
    ctx.save(); ctx.globalAlpha = 0.5; drawClef(ctx, key, 6, (p) => lineY(p, 30), gap, ink); drawSignature(ctx, key, 6 + gap * 3.3, (p) => lineY(p, 60), gap, ink); ctx.restore();
    // The notes: a soft head where each note should be; once passed, written for real with its
    // letter and syllable under the staff; grey when it had a zap; never written after a knockout.
    const sungTo = v.phase === 'fly' ? flyS : v.landed ? plan.end + sinceP / 1000 : v.phase === 'land' || v.phase === 'knock' || v.phase === 'end' ? v.landX ?? 0 : -1;
    const labelY = Math.max(lineY(-2, 0), lineY(Math.min(...ps) - 2, 0)) + 16;
    plan.notes.forEach((nt, i) => {
        const tt = (nt.a + nt.b) / 2, x = X(tt), pos = key.pos(nt.n);
        // Notes fade out before they reach the clef and the key signature (never drawn over them).
        const fade = clamp01((x - left + 10) / 24);
        if (fade <= 0 || x > w + 20) return;
        ctx.save(); ctx.globalAlpha = fade;
        const k = (sungTo - nt.b + 0.05) / 0.35, written = k >= 0 && !(v.knocked && nt.b > (v.landX ?? 0) + 0.05);
        if (!written) { drawHead(ctx, x, lineY(pos, x), gap, TARGET, (sungTo > nt.b ? 0.22 : 0.6) * fade); ctx.restore(); return; }
        const col = nt.zapped ? GREY : ink, pop = k < 1 && !opt.lessMotion ? 1 + 0.4 * Math.sin(Math.PI * k) : 1, nm = key.name(nt.n);
        ctx.save(); ctx.translate(x, lineY(pos, x)); ctx.scale(pop, pop); ctx.translate(-x, -lineY(pos, x));
        drawNote(ctx, x, pos, (p) => lineY(p, x), gap, col, nm.sign);
        ctx.restore();
        if (!nt.zapped && k < 1.2 && !opt.lessMotion) { ctx.save(); ctx.globalAlpha = 1 - k / 1.2; ctx.fillStyle = '#F2B33D'; for (let j = 0; j < 8; j++) { const a = j * 0.785, r = 8 + 18 * ease(k); ctx.beginPath(); ctx.arc(x + r * Math.cos(a), lineY(pos, x) + r * Math.sin(a), 2.2, 0, 6.3); ctx.fill(); } ctx.restore(); }
        ctx.save(); ctx.globalAlpha = clamp01(k / 0.6) * fade;
        label(ctx, key.solfa(nt.n), x, labelY, Math.max(12, gap * 0.72), nt.zapped ? '#8AA39C' : night ? '#9FE0CF' : '#0F5C50');
        label(ctx, nm.letter, x, labelY + Math.max(13, gap * 0.7), Math.max(10, gap * 0.55), night ? '#B5C9C3' : '#6b817b', 700);
        ctx.restore();
        ctx.restore();
    });
    // The nest on top of the last pole, right after the last note (owner: on the pole, not on a wire).
    const nx = X(pole0), ny = lineY(8, nx) - 28; // the bowl rests on the cross-arm
    const nestOpen = (v.phase === 'fly' && flyS >= plan.landFrom) || (v.phase === 'land' && v.landed);
    nestAt(ctx, nx, ny, nestOpen, t);
    // The feathers are counted in the top bar; here a lost one floats down from the bird.
    const zs = v.zaps.map((zz) => (zz.t - v.flyAt) / 1000), now = v.flyAt != null ? (t - v.flyAt) / 1000 : 0;
    // The bird.
    const size = Math.max(34, gap * 2);
    let py = key.pos(v.dpy), bx = birdX, by, tilt = Math.max(-0.4, Math.min(0.4, -(v.dvy || 0) * 0.06)), flying = true, glow = 0;
    if (v.phase === 'preview') {
        // A ghost bird shows the way, in time with the notes you hear.
        const gs = (t - (v.listenAt ?? t)) / 1000;
        if (gs >= 0 && gs < plan.end) { const x = X(gs); ctx.save(); ctx.globalAlpha = 0.35; drawBird(ctx, x, lineY(key.pos(noteAt(lv, gs)), x), size, { t, flying: true }); ctx.restore(); }
        bx = X(0); py = key.pos(noteAt(lv, 0)); flying = false; tilt = 0;
    } else if (v.phase === 'ready') { bx = X(0); py = key.pos(noteAt(lv, 0)); flying = false; tilt = 0; }
    else if (v.phase === 'find') { bx = X(0); glow = Math.abs(v.off ?? 9) <= FIND_TOL ? 0.7 : 0; }
    else if (v.phase === 'fly') { bx = X(flyS); const nt = plan.notes.find((q) => flyS >= q.a && flyS < q.b); glow = nt && Math.abs(v.y - nt.n) <= ZAP_TOL ? 0.5 : 0; }
    by = lineY(py, bx);
    if (!flying) by -= size * 0.28;
    if (v.phase === 'land') {
        bx = X(birdS);
        if (v.landed) { const dur = Math.max(0.35, Math.abs(plan.nest.t - v.landX)) * 1000, k = clamp01(sinceP / dur), e = k * k * (3 - 2 * k); by = lineY(py, bx) + (ny - size * 0.3 - lineY(py, bx)) * e; flying = k < 1; if (k >= 1) { tilt = 0; glow = 0.6; } }
        else { const k = clamp01(sinceP / 1200), gy = h - 36; by = lineY(py, bx) + (gy - lineY(py, bx)) * ease(k); flying = k < 1; tilt = 0.3 * (1 - k); }
    }
    if (v.phase === 'knock') {
        const k = clamp01((sinceP - 400) / 1400), gy = h - 36;
        bx = X(v.landX + 0.25 * k); by = lineY(py, bx) + (gy - lineY(py, bx)) * ease(k) + 6 * Math.sin(k * 14) * (1 - k); tilt = 0.5 * Math.sin(k * 9) * (1 - k); flying = k < 1;
    }
    const lastZ = zs.at(-1), since = lastZ != null ? now - lastZ : 9;
    const shake = since < 0.45 && !opt.lessMotion ? 3 * Math.sin(since * 80) * (1 - since / 0.45) : 0, puff = since < 0.7 ? Math.sin(Math.PI * Math.min(1, since / 0.7)) : 0;
    if (since < 0.35) {
        const wy = lineY(Math.round(py / 2) * 2, bx), seed = Math.floor((lastZ || 0) * 10);
        lightning(ctx, bx - 6, wy, bx - 2, by, since / 0.35, seed); lightning(ctx, bx + 8, wy, bx + 6, by + 4, since / 0.35, seed + 3);
        if (!opt.lessMotion) { ctx.save(); ctx.globalAlpha = 0.5 * (1 - since / 0.35); ctx.fillStyle = '#FFF6C0'; ctx.beginPath(); ctx.arc(bx, by, 30 + 30 * since, 0, 2 * Math.PI); ctx.fill(); ctx.restore(); }
    }
    ctx.save(); ctx.translate(bx + shake, by); ctx.rotate(tilt); ctx.scale(1 + 0.18 * puff, 1 + 0.18 * puff);
    drawBird(ctx, 0, 0, size, { t, flying, glow, puff, tired: v.knocked && !flying });
    if (puff > 0.05) { ctx.strokeStyle = '#0F5C50'; ctx.lineWidth = 2; ctx.lineCap = 'round'; for (let j = 0; j < 7; j++) { const a = -Math.PI * 0.95 + j * 0.3, r0 = size * 0.42, r1 = r0 + 7 * puff; ctx.beginPath(); ctx.moveTo(r0 * Math.cos(a), r0 * Math.sin(a) * 0.9); ctx.lineTo(r1 * Math.cos(a), r1 * Math.sin(a) * 0.9); ctx.stroke(); } }
    ctx.restore();
    if (since < 1.6 && !opt.lessMotion) { const k = since / 1.6; ctx.save(); ctx.globalAlpha = 1 - k; feather(ctx, bx - 8 + 22 * Math.sin(k * 6), by + 10 + 110 * k, 0.5 + 3 * k); ctx.restore(); }
    if (since < 0.6) { ctx.save(); ctx.globalAlpha = 1 - since / 0.6; label(ctx, 'bzz!', bx + 26, by - 26 - 14 * since, 14, '#E08A12'); ctx.restore(); }
    if (v.knocked && sinceP > 1800) dizzy(ctx, bx, by - size * 0.55, t / 1000);
    if (v.phase === 'land' && v.landed) { const dur = Math.max(0.35, Math.abs(plan.nest.t - v.landX)) * 1000, k = (sinceP - dur) / 800;
        if (k > 0 && k < 1 && !opt.lessMotion) { ctx.save(); ctx.globalAlpha = 1 - k; ctx.fillStyle = '#F2B33D'; for (let j = 0; j < 10; j++) { const a = j * 0.628, r = 10 + 40 * ease(k); ctx.beginPath(); ctx.arc(nx + r * Math.cos(a), ny - 14 + r * Math.sin(a), 3 * (1 - k) + 0.8, 0, 6.3); ctx.fill(); } ctx.restore(); } }
}

module.exports = { LEVELS, STAGES, LIVES, bonusLevel, levelById, makeValley, drawValley, levelPlan, valleyStars, noteAt };
