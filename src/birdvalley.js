// Bird Valley: the voice flies the bird, level by level (the slingshot idea, steered by voice).
//   pitch     = height: sing higher and the bird climbs, lower and it dips
//   duration  = distance: it flies while you sing, and glides down when you stop
//   steadiness= a smooth path: a wobbly voice makes the bird wobble
// Each level has berries along the way and a nest to land in: stop singing over the nest.
// Nothing to read while you fly: the bird glows gold on the right note, looks up or down toward
// the next berry when you are off, and the nest opens when it is time to stop.
'use strict';
const { drawSky } = require('./flight');
const { drawBird } = require('./bird');
const { drawBerry } = require('./flight');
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
const BERRY_TOL = 0.7, LAND_TOL = 0.9; // semitones (any octave)
// Landing: when you STOPPED singing counts (not when the silence was noticed), within LAND_WINDOW_S of the nest;
// your height is the middle of the last stretch you sang, without the breathy fade-out of the last 150 ms.
const LAND_WINDOW_S = 1.0;
// Time to find the note: the bird hovers at the sling while you search; the flight (and the clock)
// starts once you hold the first note for FIND_HOLD_MS, or after FIND_MAX_MS anyway.
const FIND_TOL = 0.8, FIND_HOLD_MS = 350, FIND_MAX_MS = 6000;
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

// One berry per note at least (short notes get theirs at 70 % of the note), then one a second. Each
// berry has a window: from the moment the voice should have arrived (0.35 s into the note, or the
// berry before) up to the berry; it is picked only if the voice stayed on the note through it.
function levelPlan(lv) {
    const end = lv.segs.at(-1)[1], berries = [];
    for (const [a, b, n] of lv.segs) {
        const first = Math.min(a + 0.8, a + (b - a) * 0.7);
        let from = a + Math.min(0.35, (b - a) * 0.3);
        for (let t = first; t < b - 0.15 || t === first; t += 1) { berries.push({ t: +t.toFixed(2), from: +from.toFixed(2), n, state: 'ahead', on: 0, all: 0 }); from = t; }
    }
    return { end, berries, nest: { t: end, n: lv.segs.at(-1)[2] }, lastBerry: berries.at(-1)?.t ?? end };
}
const noteAt = (lv, s) => { for (const [a, b, n] of lv.segs) if (s >= a && s < b) return n; return lv.segs.at(-1)[2]; };

function valleyStars(r) {
    if (!r.landed) return 0;
    const got = r.berries ? r.got / r.berries : 1;
    return got >= 0.9 && r.wobble < 0.35 ? 3 : got >= 0.6 ? 2 : 1;
}

/** o: { level (one of LEVELS), base (MIDI), sound(freq, ms, vol), note(midi, ms): plays a preview note (your own voice where kept) } */
function makeValley(o) {
    const lv = o.level, plan = levelPlan(lv), hz = (n) => 440 * 2 ** ((o.base + n - 69) / 12);
    const v = { lv, plan, base: o.base, phase: 'preview', phaseStart: null, x: 0, y: null, trail: [], got: 0, wob: 0, wobN: 0,
        lastVoice: null, sungHist: [], done: false, landed: false, muteUntil: 0, t: 0 };
    const set = (ph, t) => { v.phase = ph; v.phaseStart = t; };
    v.feed = (t, db, f0) => {
        v.t = t;
        if (v.phaseStart == null) {
            v.phaseStart = t;
            // The preview: you hear the level's notes, one short tone per segment.
            lv.segs.forEach(([, , n], i) => setTimeout(() => (o.note ? o.note(o.base + n, 420) : o.sound?.(hz(n), 420, 0.14)), 300 + i * 520));
            v.muteUntil = t + 300 + lv.segs.length * 520 + 250;
        }
        const m = f0 && t > v.muteUntil ? 12 * Math.log2(f0 / 440) + 69 - o.base : null;
        if (v.phase === 'preview') { if (t > v.muteUntil + 300) set('ready', t); return; }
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
            }
            v.x = s;
            v.trail.push({ s, y: v.y }); if (v.trail.length > 600) v.trail.shift();
            // A berry is picked only if the voice stayed on its note through its window: a moment on the
            // note while sliding past it, or falling off on the way, does not pick it (silence counts as off).
            const heard = m != null ? want + fold(m - want) : null;
            for (const b of plan.berries) if (b.state === 'ahead' && s >= b.from && s < b.t) { b.all++; if (heard != null && Math.abs(heard - b.n) <= BERRY_TOL) b.on++; }
            for (const b of plan.berries) if (b.state === 'ahead' && s >= b.t) { b.state = b.all >= 3 && b.on / b.all >= 0.7 && Math.abs(v.y - b.n) <= BERRY_TOL ? 'got' : 'missed'; if (b.state === 'got') { v.got++; o.sound?.(1319, 90, 0.05); } }
            const silent = v.lastVoice != null && t - v.lastVoice > 260;
            if (silent || s > plan.end + 1.6) {
                const stopS = silent ? (v.lastVoice - v.flyAt) / 1000 : s;
                const body = v.sungHist.filter((p) => p.t >= v.lastVoice - 700 && p.t <= v.lastVoice - 150).map((p) => p.y).sort((a, b) => a - b);
                const height = body.length >= 3 ? body[body.length >> 1] : v.y;
                // The last note ends where the nest is: stopping any time from its last berry on (up to
                // LAND_WINDOW_S after the end) lands; the bird then glides into the nest by itself.
                v.landed = stopS >= plan.lastBerry - 0.15 && stopS <= plan.end + LAND_WINDOW_S && Math.abs(height - plan.nest.n) <= LAND_TOL && silent;
                v.landX = stopS; set('land', t);
                o.sound?.(v.landed ? 784 : 330, 400, 0.1);
            }
            return;
        }
        if (v.phase === 'land' && t - v.phaseStart > 1400) { v.done = true; set('end', t); }
    };
    v.result = () => {
        const r = { level: lv.id, landed: v.landed, got: v.got, berries: plan.berries.length, sec: +(v.landX ?? 0).toFixed(1), wobble: v.wobN ? +(v.wob / v.wobN).toFixed(2) : 0, flew: v.flyAt != null };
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
function drawNest(ctx, x, y, open, t) {
    ctx.save(); ctx.translate(x, y);
    if (open) { ctx.fillStyle = `rgba(255,214,120,${0.35 + 0.25 * Math.sin(t / 120)})`; ctx.beginPath(); ctx.arc(0, -6, 40, 0, 2 * Math.PI); ctx.fill(); }
    ctx.fillStyle = '#8B5E3C'; ctx.beginPath(); ctx.ellipse(0, 0, 34, 14, 0, 0, Math.PI); ctx.fill();
    ctx.strokeStyle = '#A9784F'; ctx.lineWidth = 3;
    for (let k = -2; k <= 2; k++) { ctx.beginPath(); ctx.moveTo(-30, 2 + k * 2); ctx.quadraticCurveTo(0, 12 + k, 30, 2 - k * 2); ctx.stroke(); }
    ctx.fillStyle = '#F4EBD9'; for (const dx of [-10, 4]) { ctx.beginPath(); ctx.ellipse(dx, -2, 7, 9, 0, 0, 2 * Math.PI); ctx.fill(); }
    ctx.restore();
}

function drawValley(canvas, v, t) {
    const { ctx, w, h } = setup(canvas);
    if (w < 10 || h < 10) return;
    drawSky(ctx, w, h, t);
    const lv = v.lv, plan = v.plan, ns = lv.segs.map((s) => s[2]);
    const lo = Math.min(...ns) - 3, hi = Math.max(...ns) + 4, top = 140, bottom = h - 70;
    const Y = (n) => bottom - ((n - lo) / (hi - lo)) * (bottom - top);
    const pps = Math.min(150, (w * 0.62) / Math.max(4, plan.end)), cam = Math.max(0, (v.x || 0) * pps - w * 0.35);
    const X = (s) => 110 + s * pps - cam;
    // Ground and the nest's tree.
    ctx.fillStyle = '#8FD19E'; ctx.beginPath(); ctx.moveTo(0, h); for (let x = 0; x <= w; x += 10) ctx.lineTo(x, h - 34 + 8 * Math.sin((x + cam) / 90)); ctx.lineTo(w, h); ctx.fill();
    const nx = X(plan.nest.t), ny = Y(plan.nest.n) + 20;
    ctx.strokeStyle = '#7A5A40'; ctx.lineWidth = 12; ctx.beginPath(); ctx.moveTo(nx + 6, h - 30); ctx.lineTo(nx + 6, ny + 6); ctx.stroke();
    ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(nx + 6, ny + 30); ctx.lineTo(nx + 44, ny + 8); ctx.stroke();
    const near = v.phase === 'fly' && v.x >= plan.lastBerry - 0.2 && plan.end - v.x > -0.6; // open from the last berry: you may stop now
    drawNest(ctx, nx, ny, near || (v.phase === 'land' && v.landed), t);
    // The preview path (dotted) and the berries.
    ctx.save(); ctx.setLineDash([4, 10]); ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.lineWidth = 3; ctx.beginPath();
    for (let s = 0; s <= plan.end; s += 0.05) { const x = X(s), y = Y(noteAt(lv, s)); if (s === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); }
    ctx.stroke(); ctx.restore();
    const next = plan.berries.find((b) => b.state === 'ahead');
    for (const b of plan.berries) drawBerry(ctx, X(b.t), Y(b.n), b.state === 'ahead' ? (b === next ? 'next' : 'ahead') : b.state, t);
    // The sling at the start.
    const sx = X(0) - 40, sy = bottom;
    ctx.strokeStyle = '#7A5A40'; ctx.lineWidth = 8; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(sx, h - 30); ctx.lineTo(sx, sy - 40); ctx.moveTo(sx, sy - 40); ctx.lineTo(sx - 16, sy - 70); ctx.moveTo(sx, sy - 40); ctx.lineTo(sx + 16, sy - 70); ctx.stroke();
    // Your path so far.
    if (v.trail.length > 1) {
        ctx.strokeStyle = 'rgba(11,115,99,.7)'; ctx.lineWidth = 4; ctx.beginPath();
        v.trail.forEach((p, i) => { const x = X(p.s), y = Y(p.y); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
        ctx.stroke();
    }
    // The bird.
    let bx, by, flying = false, tilt = 0, glow = false, puff = 0.2;
    if (v.phase === 'preview' || v.phase === 'ready') {
        bx = sx; by = sy - 78; puff = v.phase === 'ready' ? 0.5 + 0.3 * Math.sin(t / 300) : 0.2;
        if (v.phase === 'preview') { // a ghost bird shows the way
            const k = ((t - (v.phaseStart || t)) / 2200) % 1, s = k * plan.end;
            ctx.globalAlpha = 0.35; drawBird(ctx, X(s), Y(noteAt(lv, s)), 40, { t, flying: true }); ctx.globalAlpha = 1;
        }
    } else if (v.phase === 'find') {
        bx = sx + 34; by = Y(v.y ?? noteAt(lv, 0)); flying = true;
        glow = Math.abs(v.off ?? 9) <= FIND_TOL;
        tilt = Math.max(-0.5, Math.min(0.5, (v.off ?? 0) * 0.18));
        if (!glow) { ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 3; const dir = (v.off ?? 0) > 0 ? 1 : -1;
            for (let k = 0; k < 3; k++) { const yy = by + dir * (34 + k * 10); ctx.beginPath(); ctx.moveTo(bx + 30, yy); ctx.lineTo(bx + 54, yy + dir * 8); ctx.stroke(); } }
    } else if (v.phase === 'fly') {
        const want = noteAt(lv, v.x + 0.3), off = v.y - want;
        bx = X(v.x); by = Y(v.y); flying = true;
        glow = Math.abs(off) <= BERRY_TOL;
        tilt = Math.max(-0.5, Math.min(0.5, off * 0.18)) + (v.wobN ? 0.15 * (v.wob / v.wobN) * Math.sin(t / 60) : 0); // looks toward where the berries are
        if (!glow) { // a soft streak above or below: go that way
            ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 3;
            const dir = off > 0 ? 1 : -1;
            for (let k = 0; k < 3; k++) { const yy = by + dir * (34 + k * 10); ctx.beginPath(); ctx.moveTo(bx + 30, yy); ctx.lineTo(bx + 54, yy + dir * 8); ctx.stroke(); }
        }
    } else {
        const k = Math.min(1, (t - v.phaseStart) / 900), lx = X(v.landX ?? v.x);
        bx = lx + (v.landed ? (nx - lx) * k : 30 * k); by = v.landed ? Y(v.y ?? 0) + (ny - 12 - Y(v.y ?? 0)) * k : (Y(v.y ?? 0)) + (h - 60 - Y(v.y ?? 0)) * k;
        flying = k < 1; glow = v.landed;
    }
    drawBird(ctx, bx, by, 58, { t, flying, glow, puff, tilt });
    if (v.phase === 'land' && v.landed) { // a little burst of stars
        ctx.fillStyle = '#E8A33D'; for (let k = 0; k < 6; k++) { const a = k * 1.05 + t / 400, r = 40 + 20 * Math.sin(t / 150); ctx.beginPath(); ctx.arc(nx + r * Math.cos(a), ny - 20 + r * Math.sin(a), 4, 0, 2 * Math.PI); ctx.fill(); }
    }
}

module.exports = { LEVELS, STAGES, bonusLevel, levelById, makeValley, drawValley, levelPlan, valleyStars, noteAt };
