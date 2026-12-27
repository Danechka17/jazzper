// Breath Island: the breathing exercises as small games, drawn on one canvas over the big cue.
// The camera's breathing trace moves the bird; nothing here measures anything new.
'use strict';
const { drawSky } = require('./flight');
const { drawBird } = require('./bird');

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
    const seg = chest.filter((p) => p.t >= now - 12000).map((p) => sign * p.v);
    if (seg.length < 20) return null;
    const lo = Math.min(...seg), hi = Math.max(...seg), range = Math.max(hi - lo, 1.5 * unit, 1e-9);
    return Math.max(0, Math.min(1, (seg.at(-1) - lo) / range));
}

// The slow-breathing guide: 0..1 over one cycle of inMs up and outMs down, eased.
function paceAt(el, inMs, outMs) {
    const cyc = inMs + outMs, x = ((el % cyc) + cyc) % cyc;
    const ease = (f) => 0.5 - 0.5 * Math.cos(Math.PI * Math.max(0, Math.min(1, f)));
    return x < inMs ? ease(x / inMs) : 1 - ease((x - inMs) / outMs);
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
        // The cloud path: a soft white road the kite should stay on.
        ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        const path = () => { ctx.beginPath(); for (let t = st.now - 3500; t <= st.now + 8000; t += 80) { const x = X(t), y = Yl(st.guide(t)); if (t === st.now - 3500) ctx.moveTo(x, y); else ctx.lineTo(x, y); } };
        path(); ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.lineWidth = 64; ctx.stroke();
        path(); ctx.strokeStyle = 'rgba(20,163,139,.35)'; ctx.lineWidth = 2; ctx.setLineDash([6, 10]); ctx.stroke();
        ctx.restore();
        if (st.lift != null) onPath = Math.abs(st.lift - st.guide(st.now)) <= 0.22;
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

const pathStars = (share) => (share == null ? null : share >= 0.7 ? 3 : share >= 0.45 ? 2 : 1);

module.exports = { breathLift, paceAt, drawBalloonGame, pathStars, setup, drawKite };
