// Breath Island: the breathing exercises as small games, drawn on one canvas over the big cue.
// The camera's breathing trace moves the bird; nothing here measures anything new.
'use strict';
const { drawSky } = require('./flight');
const { drawBird } = require('./bird');
const { inhales } = require('./analysis');

// The points from t0 on (the series is in time order): found by halving, not by reading it all.
function lastMs(a, t0) { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m].t < t0) lo = m + 1; else hi = m; } return a.slice(lo); }
function setup(canvas) {
    const dpr = window.devicePixelRatio || 1, w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w, h };
}

// How far in you are breathing right now, 0 (out) .. 1 (in): the chest trace against its own range
// over the last 12 s (at least 1.5 quiet breaths, so quiet breathing stays small). Null without data.
function breathLift(chest, now, calib) {
    const sign = calib?.sign || 1, unit = calib?.tidalAmp || 0;
    const seg = lastMs(chest, now - 12000).map((p) => sign * p.v);
    if (seg.length < 20) return null;
    const lo = Math.min(...seg), hi = Math.max(...seg), range = Math.max(hi - lo, 1.5 * unit, 1e-9);
    return Math.max(0, Math.min(1, (seg.at(-1) - lo) / range));
}

const ease = (f) => 0.5 - 0.5 * Math.cos(Math.PI * Math.max(0, Math.min(1, f)));
// The slow-breathing guide: 0..1 over one cycle of inMs up and outMs down, eased (the experiment's pacer).
function paceAt(el, inMs, outMs) {
    const cyc = inMs + outMs, x = ((el % cyc) + cyc) % cyc;
    return x < inMs ? ease(x / inMs) : 1 - ease((x - inMs) / outMs);
}

// ---------------------------------------------------------------- the Kite's cloud path
// Slow paced breathing ("resonance breathing", HRV biofeedback: Lehrer & Gevirtz 2014) aims at about
// 6 breaths a minute, where most adults' heart rhythm swings the most (individual best rates lie at
// about 4.5-7/min; Lehrer et al. 2003 step down 6.5 -> 4.5). Going straight from a usual 10-16/min to
// 6/min is hard, so the guide starts at the person's own quiet rate and slows gradually (never faster
// than their own). A longer out than in is felt as more relaxing (Van Diest et al. 2014; its effect on
// HRV is mixed, Meehan & Shaffer 2024), and a real breath rests a moment at the bottom. The height asks
// for a breath somewhat deeper than a quiet one (in units of their own quiet breath), growing a little
// as the breaths get slower, as real slow breaths do.
const PACE = { toBpm: 6, minBpm: 6, maxBpm: 14, fallbackBpm: 10, rampShare: 0.6, inShare: 0.38, restShare: 0.12,
    depthMin: 1.25, depthMax: 2, tol: 0.35, lagMs: 600, leadMs: 250, floor: 0.4 };
/** Breaths for the paced part: [{t0, bpm, inMs, outMs, restMs, depth}], from the own rate down to 6/min. */
function paceSchedule(ownBpm, totalMs) {
    const from = Math.max(PACE.minBpm, Math.min(PACE.maxBpm, Number.isFinite(ownBpm) && ownBpm > 0 ? ownBpm : PACE.fallbackBpm));
    const to = Math.min(PACE.toBpm, from), ramp = PACE.rampShare * totalMs, cycles = [];
    let t = 0;
    while (true) {
        const bpm = from + (to - from) * Math.min(1, t / ramp), P = 60000 / bpm;
        if (cycles.length && t + P / 2 > totalMs) break; // ends near totalMs, on a whole breath
        const depth = Math.max(PACE.depthMin, Math.min(PACE.depthMax, PACE.depthMin * Math.sqrt(from / bpm)));
        cycles.push({ t0: t, bpm: +bpm.toFixed(2), inMs: P * PACE.inShare, outMs: P * (1 - PACE.inShare - PACE.restShare), restMs: P * PACE.restShare, depth: +depth.toFixed(2) });
        t += P;
    }
    return { from, to, cycles, endMs: t };
}
/** Where the guide is at `el` ms into the paced part: part in|out|rest, ms left in it, value 0..1 (x depth = height). */
function paceState(sched, el) {
    const cs = sched.cycles;
    if (el < 0) return { i: 0, part: 'rest', left: -el, value: 0, depth: cs[0].depth, bpm: cs[0].bpm };
    let i = cs.length - 1;
    while (i > 0 && cs[i].t0 > el) i--;
    const c = cs[i], x = el - c.t0;
    const base = { i, depth: c.depth, bpm: c.bpm };
    if (x < c.inMs) return { ...base, part: 'in', left: c.inMs - x, value: ease(x / c.inMs) };
    // Out: quicker at first, then slower (like a passive breath out), still smooth at the top.
    if (x < c.inMs + c.outMs) { const f = (x - c.inMs) / c.outMs; return { ...base, part: 'out', left: c.inMs + c.outMs - x, value: 1 - ease(f ** 0.75) }; }
    return { ...base, part: 'rest', left: Math.max(0, c.inMs + c.outMs + c.restMs - x), value: 0 };
}
/** The guide's height at `el`, in quiet-breath units. */
const paceHeight = (sched, el) => { const s = paceState(sched, el); return s.value * s.depth; };
/**
 * Quiet breathing in [from, to): the size of one quiet breath (trace units, median trough -> peak)
 * and the rate (breaths a minute, from the gaps between peaks). Nulls when unclear.
 */
function quietBreathing(chest, from, to, sign = 1) {
    const pts = chest.filter((p) => p.t >= from && p.t < to && p.s !== false).map((p) => ({ t: p.t, v: sign * p.v }));
    if (pts.length < 60) return { amp: null, bpm: null };
    const vs = pts.map((p) => p.v).sort((a, b) => a - b), q = (f) => vs[Math.floor(f * (vs.length - 1))];
    const cyc = inhales(pts, 0.25 * (q(0.9) - q(0.1)));
    const med = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : null; };
    const gaps = cyc.slice(1).map((c, k) => c.t1 - cyc[k].t1).filter((g) => g > 1500 && g < 20000);
    return { amp: cyc.length >= 3 ? med(cyc.map((c) => c.amp)) : null, bpm: gaps.length >= 2 ? +(60000 / med(gaps)).toFixed(1) : null };
}
/**
 * How far in you are breathing during the paced part, in quiet-breath units above the bottom of your
 * recent breaths (the lowest smoothed point over the last 12 s or 1.5 breaths). Null without data.
 */
function paceLift(chest, now, unit, sign = 1, cycMs = 10000) {
    const win = Math.max(12000, 1.5 * cycMs);
    const seg = lastMs(chest, now - win).map((p) => sign * p.v);
    if (seg.length < 20 || !(unit > 0)) return null;
    const k = 8, sm = [];
    let s = 0;
    for (let i = 0; i < seg.length; i++) { s += seg[i]; if (i >= k) s -= seg[i - k]; if (i >= k - 1) sm.push(s / k); }
    return (sm.at(-1) - Math.min(...sm)) / unit;
}
/** On the path: within the tolerance of the guide now or a moment before/after (a breath follows a little late). */
// Only the moving part of the path is scored: near the bottom (the rest, the end of the out-breath) any
// quiet breather is "on it" (simulated: 76 % for a flat line), so those moments do not count.
function paceCounts(sched, el) { return paceHeight(sched, el) >= PACE.floor; }
function onPacePath(sched, el, lift, tol = PACE.tol) {
    if (lift == null) return null;
    for (let d = -PACE.lagMs; d <= PACE.leadMs; d += 100) if (Math.abs(lift - paceHeight(sched, el + d)) <= tol) return true;
    return false;
}

// The kite: a diamond with a cross, a ribbon tail with bows that waves in the wind.
function drawKite(ctx, x, y, s, t) {
    ctx.save();
    ctx.translate(x, y + 2 * Math.sin(t / 700));
    ctx.rotate(-0.12 + 0.05 * Math.sin(t / 900));
    // The tail first, behind the kite: it trails down and to the left.
    ctx.strokeStyle = '#7A5A40'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(0, s);
    const tail = [];
    for (let k = 1; k <= 24; k++) { const u = k / 24, tx = -u * s * 1.6, ty = s + u * s * 1.4 + 8 * Math.sin(t / 260 - u * 6); tail.push([tx, ty]); ctx.lineTo(tx, ty); }
    ctx.stroke();
    for (const [n, c] of [[6, '#14A38B'], [12, '#F2B33D'], [18, '#E8735A'], [24, '#14A38B']]) {
        const [tx, ty] = tail[n - 1]; ctx.fillStyle = c;
        ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(tx - 7, ty - 5); ctx.lineTo(tx - 7, ty + 5); ctx.closePath(); ctx.fill();
        ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(tx + 7, ty - 5); ctx.lineTo(tx + 7, ty + 5); ctx.closePath(); ctx.fill();
    }
    // The sail: four panels, two colours.
    const P = [[0, -s], [s * 0.72, -s * 0.1], [0, s], [-s * 0.72, -s * 0.1]];
    const tri = (a, b, c) => { ctx.fillStyle = c; ctx.beginPath(); ctx.moveTo(0, -s * 0.1); ctx.lineTo(...P[a]); ctx.lineTo(...P[b]); ctx.closePath(); ctx.fill(); };
    tri(0, 1, '#F2B33D'); tri(1, 2, '#14A38B'); tri(2, 3, '#F2B33D'); tri(3, 0, '#14A38B');
    ctx.strokeStyle = 'rgba(122,90,64,.8)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(...P[0]); ctx.lineTo(...P[2]); ctx.moveTo(...P[3]); ctx.lineTo(...P[1]); ctx.stroke();
    ctx.beginPath(); P.forEach((p, k) => (k ? ctx.lineTo(...p) : ctx.moveTo(...p))); ctx.closePath(); ctx.stroke();
    ctx.restore();
}
// The bird on a little hill, holding the kite string in its beak.
function drawKiteFlyer(ctx, w, h, t, kx, ky) {
    const hx = w * 0.12, groundY = h - 34;
    ctx.fillStyle = '#8FD19E'; ctx.beginPath(); ctx.ellipse(hx, groundY + 30, w * 0.16, 52, 0, Math.PI, 2 * Math.PI); ctx.fill();
    const bx = hx, by = groundY - 30;
    // The string: from the beak up to the kite, sagging a little.
    ctx.strokeStyle = 'rgba(90,70,50,.75)'; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(bx + 24, by - 6); ctx.quadraticCurveTo((bx + kx) / 2, Math.max(by, ky) - 10, kx, ky + 6); ctx.stroke();
    drawBird(ctx, bx, by, 56, { t, puff: 0.2 });
}

/**
 * The kite game (Calm down): the bird flies a kite, and your breath lifts it.
 * st: { now, phase: wait|base|pace|after, lift (0..1 or null), guide: (t) => 0..1 or null,
 *       trail: [{t, lift}], progress 0..1 }
 * Returns whether the kite is on the cloud path now (pace phase), else null.
 */
function drawBalloonGame(canvas, st) {
    const { ctx, w, h } = setup(canvas);
    if (w < 10 || h < 10) return null;
    drawSky(ctx, w, h, st.now);
    const bx = w * 0.34, top = h * 0.36, bottom = h - 120, pps = w / 11; // pixels per second
    const Yl = (l) => bottom - (bottom - top) * l, X = (t) => bx + ((t - st.now) / 1000) * pps;
    let onPath = null;
    if (st.guide) {
        // The cloud path: a soft white road the kite should stay on, as wide as the tolerance
        // (st.tol, in the same 0..1 units; at least the old 64 px road).
        ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        const path = () => { ctx.beginPath(); for (let t = st.now - 3500; t <= st.now + 8000; t += 80) { const x = X(t), y = Yl(st.guide(t)); if (t === st.now - 3500) ctx.moveTo(x, y); else ctx.lineTo(x, y); } };
        const tolPx = st.tol != null ? 2 * st.tol * (bottom - top) : 64;
        path(); ctx.strokeStyle = 'rgba(255,255,255,.4)'; ctx.lineWidth = Math.max(64, tolPx); ctx.stroke();
        path(); ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.lineWidth = 40; ctx.stroke();
        path(); ctx.strokeStyle = 'rgba(20,163,139,.35)'; ctx.lineWidth = 2; ctx.setLineDash([6, 10]); ctx.stroke();
        ctx.restore();
        if (st.lift != null) onPath = st.onPath != null ? st.onPath : Math.abs(st.lift - st.guide(st.now)) <= 0.22;
    }
    // Where the kite has been: your own breath, drawn as a line behind it.
    if (st.trail.length > 2) {
        ctx.save(); ctx.strokeStyle = 'rgba(11,115,99,.55)'; ctx.lineWidth = 3; ctx.lineCap = 'round';
        ctx.beginPath();
        st.trail.forEach((p, i) => { const x = X(p.t), y = Yl(p.lift) + 34; if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
        ctx.stroke(); ctx.restore();
    }
    const lift = st.lift == null ? (st.phase === 'wait' ? 0 : 0.35) : st.lift;
    const ks = Math.min(46, h * 0.085), ky = Yl(lift) - 30;
    drawKiteFlyer(ctx, w, h, st.now, bx, ky + ks);
    drawKite(ctx, bx, ky, ks, st.now);
    if (onPath) { ctx.save(); ctx.fillStyle = 'rgba(255,233,160,.9)'; for (let k = 0; k < 3; k++) { const a = st.now / 300 + k * 2.1; ctx.beginPath(); ctx.arc(bx + 70 * Math.cos(a), Yl(lift) - 30 + 70 * Math.sin(a), 3, 0, 2 * Math.PI); ctx.fill(); } ctx.restore(); }
    // How far along: a quiet bar at the bottom.
    const pw = Math.min(360, w * 0.4), px = (w - pw) / 2, py = h - 22;
    ctx.fillStyle = 'rgba(255,255,255,.7)'; ctx.beginPath(); ctx.roundRect(px, py, pw, 8, 4); ctx.fill();
    ctx.fillStyle = '#14A38B'; ctx.beginPath(); ctx.roundRect(px, py, Math.max(8, pw * Math.max(0, Math.min(1, st.progress))), 8, 4); ctx.fill();
    return onPath;
}

const pathStars = (share) => (share == null ? null : share >= 0.85 ? 5 : share >= 0.75 ? 4 : share >= 0.6 ? 3 : share >= 0.45 ? 2 : 1); // simulated: a loose follower 82 %, ignoring the path 53 %

module.exports = { breathLift, paceAt, PACE, paceSchedule, paceState, paceHeight, quietBreathing, paceLift, onPacePath, paceCounts, drawBalloonGame, pathStars, setup, drawKite };
