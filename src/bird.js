// The bird on the live note screen, drawn on the canvas: it puffs up with your breath in before the
// note, flies at the head of your pitch line while you sing, and gets tired when your voice fades.
'use strict';

// Shapes of the mascot (viewBox 80 x 72, facing left); drawn mirrored, so it flies to the right.
const P = typeof Path2D === 'undefined' ? null : {
    tail: new Path2D('M58 40q16-2 18 10q-10 0-16-4z'),
    wing: new Path2D('M44 38q12 0 12 12q-10 2-14-6z'),
    tuft: new Path2D('M34 22q0-9 7-11M38 22q4-7 10-7'),
    beak: new Path2D('M17 38l-9-2l9 7z'),
    feet: new Path2D('M33 62v5M43 62v5M30 67h6M40 67h6'),
};
let K = null, kKey = null;
function birdColors() {
    const key = document.documentElement.dataset.theme || 'day';
    if (kKey === key) return K;
    const s = getComputedStyle(document.documentElement), v = (n) => s.getPropertyValue(n).trim();
    const night = key === 'night';
    K = { body: v('--teal'), wing: night ? '#1F8C78' : v('--accent'), belly: night ? '#BFEDE0' : '#E9FBF5', ok: v('--ok'), warn: v('--warn'),
        gold: '#E8A33D', text: v('--cv-text') || '#567' };
    kKey = key;
    return K;
}

/**
 * Draw the bird with its centre at (x, y), `size` px tall.
 * st: { puff 0..1 (breath in), glow (breath in your zone), flying, tired, tilt (radians), t (ms),
 *       headUp 0..1 (the head tips up, as when blowing), beakOpen 0..1 }
 */
function drawBird(ctx, x, y, size, st) {
    if (!P) return;
    const c = st.colors ? { ...birdColors(), ...st.colors } : birdColors(), p = Math.max(0, Math.min(1, st.puff || 0));
    // Puffed up with the breath in: the whole bird grows a little and the body rounds out a lot.
    const k = size / 72 * (1 + 0.18 * p);
    ctx.save();
    ctx.translate(x, y);
    if (st.glow) {
        // A soft halo that breathes slowly: ready to sing.
        const r = size * (1 + 0.08 * Math.sin((st.t || 0) / 300));
        const g = ctx.createRadialGradient(0, 0, size * 0.25, 0, 0, r);
        g.addColorStop(0, c.ok + '88'); g.addColorStop(1, c.ok + '00');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, r, 0, 2 * Math.PI); ctx.fill();
    }
    ctx.rotate(st.tilt || 0);
    ctx.scale(-k, k);              // mirror: beak to the right
    ctx.translate(-40, -42);
    ctx.save(); ctx.translate(7 * p, 0); ctx.fillStyle = c.wing; ctx.fill(P.tail); ctx.restore();
    ctx.fillStyle = c.body; ctx.beginPath(); ctx.ellipse(38 + 2 * p, 42 + p, 24 * (1 + 0.32 * p), 21 * (1 + 0.42 * p), 0, 0, 2 * Math.PI); ctx.fill();
    ctx.fillStyle = c.belly; ctx.beginPath(); ctx.ellipse(40, 50 + 3 * p, 13 * (1 + 0.55 * p), 11 * (1 + 0.6 * p), 0, 0, 2 * Math.PI); ctx.fill();
    // Wing: flaps while flying (slower and lower when tired), folded when sitting.
    const t = (st.t || 0) / 1000;
    const flap = st.flying ? (st.tired ? 0.35 + 0.25 * Math.sin(t * 5) : -0.15 + 0.6 * Math.sin(t * 12)) : 0;
    ctx.save(); ctx.translate(44 + 6 * p, 38 + 2 * p); ctx.rotate(-flap - 0.25 * p); ctx.translate(-44, -38);
    ctx.fillStyle = c.wing; ctx.fill(P.wing); ctx.restore();
    // The head (tuft, cheek, eye, beak) tips up around the body's centre.
    const hu = Math.max(0, Math.min(1, st.headUp || 0)), bo = Math.max(0, Math.min(1, st.beakOpen || 0));
    ctx.save();
    if (hu) { ctx.translate(HEAD_PIVOT[0], HEAD_PIVOT[1]); ctx.rotate(HEAD_UP_RAD * hu); ctx.translate(-HEAD_PIVOT[0], -HEAD_PIVOT[1]); }
    ctx.save(); ctx.translate(0, -7 * p); ctx.strokeStyle = c.wing; ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.stroke(P.tuft); ctx.restore();
    ctx.fillStyle = '#FF9C8F'; ctx.globalAlpha = 0.8; ctx.beginPath(); ctx.arc(26 - 2 * p, 45, 3.5 * (1 + 0.5 * p), 0, 2 * Math.PI); ctx.fill(); ctx.globalAlpha = 1;
    // Eye: blinks now and then; half closed when tired.
    const blink = Math.sin(t * 0.9) > 0.985;
    ctx.save(); ctx.translate(-4 * p, -3 * p);
    ctx.fillStyle = '#10332D';
    if (blink || st.tired) { ctx.beginPath(); ctx.ellipse(30, 35.5, 3.6, st.tired && !blink ? 1.8 : 0.8, 0, 0, 2 * Math.PI); ctx.fill(); }
    else { ctx.beginPath(); ctx.arc(30, 35, 3.6, 0, 2 * Math.PI); ctx.fill(); ctx.fillStyle = '#FFF'; ctx.beginPath(); ctx.arc(31.2, 33.8, 1.2, 0, 2 * Math.PI); ctx.fill(); }
    ctx.restore();
    // Beak: opens a little while singing; beakOpen parts it into a small round "o" (blowing).
    ctx.save(); ctx.translate(-5 * p, 0); ctx.fillStyle = '#F2A65A';
    if (bo) { ctx.save(); ctx.translate(17, 39); ctx.rotate(0.22 * bo); ctx.translate(-17, -39); ctx.fill(P.beak); ctx.restore(); }
    else ctx.fill(P.beak);
    if (st.flying) { ctx.beginPath(); ctx.moveTo(17, 41); ctx.lineTo(9, 44 + 2 * Math.sin(t * 9)); ctx.lineTo(17, 44); ctx.closePath(); ctx.fill(); }
    else if (bo) { ctx.beginPath(); ctx.moveTo(17, 41); ctx.lineTo(10, 43 + 3 * bo); ctx.lineTo(17, 44.5); ctx.closePath(); ctx.fill(); }
    ctx.restore();
    ctx.restore(); // head
    if (!st.flying) { ctx.save(); ctx.translate(0, 8 * p); ctx.strokeStyle = '#F2A65A'; ctx.lineWidth = 2.4; ctx.stroke(P.feet); ctx.restore(); }
    ctx.restore();
}

const HEAD_PIVOT = [38, 42], HEAD_UP_RAD = 0.3;
// Where the beak's mouth is on screen for drawBird(ctx, x, y, size, st): the point the air leaves from.
function beakAt(x, y, size, st) {
    const p = Math.max(0, Math.min(1, st.puff || 0)), k = size / 72 * (1 + 0.18 * p), a = HEAD_UP_RAD * Math.max(0, Math.min(1, st.headUp || 0));
    let bx = 8 - 5 * p - HEAD_PIVOT[0], by = 40 - HEAD_PIVOT[1];
    [bx, by] = [bx * Math.cos(a) - by * Math.sin(a) + HEAD_PIVOT[0] - 40, bx * Math.sin(a) + by * Math.cos(a) + HEAD_PIVOT[1] - 42];
    const sx = -k * bx, sy = k * by, r = st.tilt || 0;
    return [x + sx * Math.cos(r) - sy * Math.sin(r), y + sx * Math.sin(r) + sy * Math.cos(r)];
}

// The record to beat: a little flag on a pole, gold once you have passed it.
function drawFlag(ctx, x, top, bottom, label, passed) {
    const c = birdColors();
    ctx.save();
    ctx.strokeStyle = passed ? c.gold : c.text; ctx.lineWidth = 2; ctx.globalAlpha = passed ? 1 : 0.7;
    ctx.beginPath(); ctx.moveTo(x, bottom); ctx.lineTo(x, top); ctx.stroke();
    ctx.fillStyle = passed ? c.gold : c.text;
    ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x + 18, top + 7); ctx.lineTo(x, top + 14); ctx.closePath(); ctx.fill();
    ctx.font = '600 12px -apple-system, system-ui, sans-serif'; ctx.textBaseline = 'top';
    // Near the right edge the label ends at the pole instead of being cut off.
    const tw = ctx.measureText(label).width, right = ctx.canvas.clientWidth || ctx.canvas.width;
    ctx.textAlign = x + tw / 2 > right - 4 ? 'right' : 'center'; ctx.fillText(label, ctx.textAlign === 'right' ? Math.min(x + 18, right - 4) : x, bottom + 4);
    ctx.restore();
}

// Little notes the bird sings while you are in tune: they stay where they were sung, so they drift
// left with the scrolling line, and rise and fade.
function drawNotes(ctx, notes, X, now) {
    const c = birdColors();
    ctx.save(); ctx.font = '18px -apple-system, system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const n of notes) {
        const age = (now - n.t) / 1600;
        if (age < 0 || age > 1) continue;
        ctx.globalAlpha = 1 - age; ctx.fillStyle = n.gold ? c.gold : c.body;
        ctx.fillText(n.ch, X(n.t) - 10, n.y - 34 - 40 * age);
    }
    ctx.restore();
}

// How far below the centre the feet reach, for a bird of `size` px puffed up by `puff` (to put the branch there).
const feetBelow = (size, puff = 0) => (25 + 8 * puff) / 72 * size * (1 + 0.18 * puff);

// The end of a note: the bird drops and bursts into feathers that drift and fade (about 1.8 s).
const BURST_MS = 1800;
function makeBurst(x, y, at, size = 60) {
    const c = birdColors(), cols = [c.body, c.wing, c.belly, c.body, c.wing];
    const ps = Array.from({ length: 16 }, (_, i) => {
        const a = (i / 16) * 2 * Math.PI + Math.random() * 0.4, sp = 0.6 + Math.random() * 1.1;
        return { vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 0.5, rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 6,
            len: size * (0.22 + Math.random() * 0.16), col: cols[i % cols.length], sway: Math.random() * 6.28 };
    });
    return { x, y, at, ps, size };
}
function drawBurst(ctx, b, now) {
    const el = (now - b.at) / 1000;
    if (el < 0 || el > BURST_MS / 1000) return false;
    ctx.save();
    // A soft puff where the bird was, for the first moment.
    if (el < 0.25) { ctx.globalAlpha = 0.5 * (1 - el / 0.25); ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(b.x, b.y, b.size * (0.4 + el * 2), 0, 2 * Math.PI); ctx.fill(); }
    for (const p of b.ps) {
        // Out fast, then slowed by the air; feathers sink slowly and rock from side to side.
        const k = 1 - Math.exp(-3 * el), d = b.size * 1.1;
        const x = b.x + p.vx * d * k + Math.sin(p.sway + el * 5) * 6 * el;
        const y = b.y + p.vy * d * k + 26 * el * el;
        ctx.globalAlpha = Math.max(0, 1 - el / (BURST_MS / 1000)) ** 0.8;
        ctx.save(); ctx.translate(x, y); ctx.rotate(p.rot + p.vr * el * 0.4 + Math.sin(p.sway + el * 5) * 0.4);
        ctx.fillStyle = p.col; ctx.strokeStyle = 'rgba(0,0,0,.25)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(-p.len / 2, 0); ctx.quadraticCurveTo(0, -p.len * 0.28, p.len / 2, 0); ctx.quadraticCurveTo(0, p.len * 0.28, -p.len / 2, 0); ctx.fill();
        ctx.beginPath(); ctx.moveTo(-p.len / 2 - 3, 0); ctx.lineTo(p.len / 2, 0); ctx.stroke();
        ctx.restore();
    }
    ctx.restore();
    return true;
}

module.exports = { drawBird, beakAt, drawFlag, drawNotes, feetBelow, makeBurst, drawBurst };
