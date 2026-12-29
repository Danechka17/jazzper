// Canvas drawing for the synchronised timeline (pitch / chest / level lanes)
// and the progress chart. No chart library: three lanes, one clock.
// Colours come from the page's --cv-* CSS variables, so the charts follow the day/night theme.

'use strict';

const { centsOff } = require('./pitch');
const { movingAverage, quantile } = require('./analysis');
const { SIG_STEP, drawBackStaff } = require('./staff');

let C = {};
let cKey = null;
function colors() {
    const key = document.documentElement.dataset.theme || 'day';
    if (cKey === key) return C;
    const s = getComputedStyle(document.documentElement);
    const v = (n) => s.getPropertyValue(n).trim();
    C = {
        bg: v('--cv-bg'), grid: v('--cv-grid'), text: v('--cv-text'), pitch: v('--cv-pitch'), band: v('--cv-band'),
        chest: v('--cv-chest'), chestLow: v('--cv-chest-low'), level: v('--cv-level'), mark: v('--cv-mark'),
        phrase: v('--cv-phrase'), prev: v('--cv-prev'), zone: v('--cv-zone'), zoneLine: v('--cv-zone-line'),
        warm: v('--cv-warm'), ink: v('--cv-ink'), phr: v('--cv-phr'),
    };
    cKey = key;
    return C;
}
// Mid-lightness colours that read on both the light and the dark background.
const PALETTE = ['#14A38B', '#6150D0', '#E07B2A', '#3A86D6', '#C2367A', '#8A9A2B', '#0E8FA8', '#9A6BD6'];
const FONT = '-apple-system, BlinkMacSystemFont, system-ui, sans-serif';

function setupCanvas(canvas) {
    const dpr = window.devicePixelRatio || 1;
    const r = canvas.getBoundingClientRect();
    if (canvas.width !== Math.round(r.width * dpr) || canvas.height !== Math.round(r.height * dpr)) {
        canvas.width = Math.round(r.width * dpr);
        canvas.height = Math.round(r.height * dpr);
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w: r.width, h: r.height };
}

function laneFrame(ctx, x, y, w, h, label, sub) {
    ctx.strokeStyle = C.grid;
    ctx.beginPath(); ctx.moveTo(x, y + h + 0.5); ctx.lineTo(x + w, y + h + 0.5); ctx.stroke();
    ctx.fillStyle = C.ink;
    ctx.font = `600 12px ${FONT}`;
    ctx.fillText(label, x + 6, y + 15);
    if (sub) { ctx.fillStyle = C.text; ctx.font = `11px ${FONT}`; ctx.textAlign = 'right'; ctx.fillText(sub, x + w - 6, y + 15); ctx.textAlign = 'left'; }
}

function polyline(ctx, pts, X, Y, style, width = 1.5, breakGapMs = 250) {
    ctx.strokeStyle = style;
    ctx.lineWidth = width;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    let prev = null;
    for (const p of pts) {
        const x = X(p.t), y = Y(p.v);
        if (!prev || p.t - prev.t > breakGapMs) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        prev = p;
    }
    ctx.stroke();
}

// Pitch in cents from the target (or the nearest note), 5-point running median to hide glitches.
function pitchSeries(audio, t0, t1, targetMidi, shift = 0) {
    const pts = audio
        .filter((p) => p.t + shift >= t0 && p.t + shift <= t1 && p.f0)
        .map((p) => ({
            t: p.t + shift,
            v: targetMidi != null ? centsOff(p.f0, targetMidi) : centsOff(p.f0, Math.round(69 + 12 * Math.log2(p.f0 / 440))),
        }));
    return pts.map((p, i) => {
        const w = pts.slice(Math.max(0, i - 2), i + 3).filter((q) => Math.abs(q.t - p.t) < 120).map((q) => q.v).sort((a, b) => a - b);
        return { t: p.t, v: w[w.length >> 1] };
    });
}

// Chest trace for display only: slow drift removed (12 s moving average), robust scale.
function chestSeries(chestArr, sign, t0, t1, shift = 0) {
    const raw = chestArr.filter((p) => p.t + shift >= t0 - 8000 && p.t + shift <= t1).map((p) => ({ t: p.t + shift, v: sign * p.v }));
    if (raw.length < 2) return null;
    const trend = movingAverage(raw, 12000);
    const pts = raw.map((p, i) => ({ t: p.t, v: p.v - trend[i].v })).filter((p) => p.t >= t0 - 500);
    if (pts.length < 2) return null;
    const vals = pts.map((p) => p.v);
    let lo = quantile(vals, 0.02), hi = quantile(vals, 0.98);
    const pad2 = 0.15 * (hi - lo || 1); lo -= pad2; hi += pad2;
    return { pts, lo, hi };
}

/**
 * data: {audio, chest, talking}; view: {t0, t1, targetMidi|null, sign, analysis|null,
 *   prev: {data, shift, targetMidi, sign} | null  (an earlier take, drawn dashed, aligned at note-on)}
 */
function drawTimeline(canvas, data, view) {
    colors();
    const { ctx, w, h } = setupCanvas(canvas);
    ctx.fillStyle = C.bg;
    ctx.fillRect(0, 0, w, h);
    const { t0, t1 } = view;
    const pad = 8, laneGap = 6, top = 18;
    const laneH = [0.42, 0.36, 0.22].map((f) => (h - top - pad - 2 * laneGap) * f);
    const ys = [top, top + laneH[0] + laneGap, top + laneH[0] + laneH[1] + 2 * laneGap];
    const X = (t) => pad + ((t - t0) / (t1 - t0)) * (w - 2 * pad);
    const lw = w - 2 * pad;
    const prev = view.prev;

    // Phase shading from the analysis (the note).
    const a = view.analysis;
    if (a && a.ok) {
        ctx.fillStyle = C.phrase;
        ctx.fillRect(X(a.onset), top, X(a.offset) - X(a.onset), h - top - pad);
    }

    // Lane 1: pitch in cents relative to the target (or nearest note when live).
    const [y1, h1] = [ys[0], laneH[0]];
    const range = 100;
    const Yc = (c) => y1 + h1 / 2 - (Math.max(-range, Math.min(range, c)) / range) * (h1 / 2 - 6);
    // The in-tune band: around the target, or (Auto) around the pitch the note started on.
    const band = view.band || { center: 0, half: 25, label: 'Pitch · cents from target (band ±25¢)' };
    ctx.fillStyle = C.band;
    ctx.fillRect(pad, Yc(band.center + band.half), lw, Yc(band.center - band.half) - Yc(band.center + band.half));
    ctx.strokeStyle = C.grid; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(pad, Yc(0)); ctx.lineTo(pad + lw, Yc(0)); ctx.stroke();
    if (prev) {
        ctx.setLineDash([5, 5]);
        polyline(ctx, pitchSeries(prev.data.audio, t0, t1, prev.targetMidi, prev.shift), X, Yc, C.prev, 1.8, 120);
        ctx.setLineDash([]);
    }
    polyline(ctx, pitchSeries(data.audio, t0, t1, view.targetMidi), X, Yc, C.pitch, 2.4, 120);
    laneFrame(ctx, pad, y1, lw, h1, band.label, view.pitchLabel || '');

    // Lane 2: chest breathing trace; faded where you are singing.
    const [y2, h2] = [ys[1], laneH[1]];
    const Yfor = (s) => { const span = s.hi - s.lo || 1; return (v) => y2 + h2 - 8 - ((Math.max(s.lo, Math.min(s.hi, v)) - s.lo) / span) * (h2 - 26); };
    if (prev) {
        const ps = chestSeries(prev.data.chest || [], prev.sign || 1, t0, t1, prev.shift);
        if (ps) { ctx.setLineDash([5, 5]); polyline(ctx, ps.pts, X, Yfor(ps), C.prev, 1.8, 1000); ctx.setLineDash([]); }
    }
    const cs = chestSeries(data.chest, view.sign || 1, t0, t1);
    if (cs) {
        const Yb = Yfor(cs);
        const talk = data.talking || [];
        let ti = 0, lastDetected = false;
        const isTalking = (t) => { // chest points arrive in time order: walk one pointer
            while (ti < talk.length && talk[ti].t <= t) { lastDetected = talk[ti].detected; ti++; }
            return lastDetected;
        };
        let seg = [], segTalk = null;
        const flush = () => { if (seg.length > 1) polyline(ctx, seg, X, Yb, segTalk ? C.chestLow : C.chest, 2.6, 1000); };
        for (const p of cs.pts) {
            const tk = isTalking(p.t);
            if (segTalk !== null && tk !== segTalk) { seg.push(p); flush(); seg = [p]; } else seg.push(p);
            segTalk = tk;
        }
        flush();
    }
    laneFrame(ctx, pad, y2, lw, h2, 'Breath · chest movement (↑ = in)', 'lighter while you sing: the camera is less sure then');

    // Lane 3: voice level.
    const [y3, h3] = [ys[2], laneH[2]];
    const Yl = (db) => y3 + h3 - 4 - ((Math.max(-70, Math.min(0, db)) + 70) / 70) * (h3 - 20);
    if (prev) {
        ctx.setLineDash([5, 5]);
        polyline(ctx, prev.data.audio.filter((p) => p.t + prev.shift >= t0 && p.t + prev.shift <= t1).map((p) => ({ t: p.t + prev.shift, v: p.db })), X, Yl, C.prev, 1.4, 200);
        ctx.setLineDash([]);
    }
    polyline(ctx, data.audio.filter((p) => p.t >= t0 && p.t <= t1).map((p) => ({ t: p.t, v: p.db })), X, Yl, C.level, 1.8, 200);
    laneFrame(ctx, pad, y3, lw, h3, 'Voice level (dB)');

    // Markers.
    if (a && a.ok) {
        const mark = (t, label, color) => {
            const x = X(t);
            ctx.strokeStyle = color; ctx.lineWidth = 1.2; ctx.setLineDash([3, 3]);
            ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, h - pad); ctx.stroke(); ctx.setLineDash([]);
            ctx.font = `600 11px ${FONT}`;
            const tw = ctx.measureText(label).width;
            ctx.fillStyle = C.bg; ctx.fillRect(x + 3, h - pad - 17, tw + 8, 15);
            ctx.fillStyle = color; ctx.fillText(label, x + 7, h - pad - 6);
        };
        mark(a.onset, 'note on', C.ink);
        mark(a.offset, 'note off', C.ink);
        if (a.pitch && a.pitch.driftAtS != null) mark(a.onset + a.pitch.driftAtS * 1000, `drifts ${a.pitch.driftDir}`, C.mark);
    }

    // Time axis along the top.
    ctx.fillStyle = C.text; ctx.font = `11px ${FONT}`;
    const step = (t1 - t0) > 40000 ? 5000 : 2000;
    const z = view.zeroAt ?? t0;
    for (let t = z + Math.ceil((t0 - z) / step) * step; t <= t1; t += step) {
        ctx.fillText(`${((t - z) / 1000).toFixed(0)}s`, X(t) + 2, 12);
    }
}

/** Overlay of pitch contours of several attempts, aligned at note-on. */
/**
 * Progress chart: one dot per take, left to right. Height = seconds in tune; a thin line above it
 * reaches the full note length (the part held out of tune). Dot colour = breath before the note:
 * in your zone (teal), outside it (orange), not measured (hollow). Takes on other notes are faded.
 * The dashed stepped line is the record on the focus note so far. Returns dot positions for clicks.
 */
function drawProgress(canvas, items, { focusName = '' } = {}) {
    colors();
    const { ctx, w, h } = setupCanvas(canvas);
    ctx.fillStyle = C.bg; ctx.fillRect(0, 0, w, h);
    const L = 34, R = 12, T = 14, B = 22;
    const yMax = Math.max(10, ...items.map((it) => it.len * 1.15));
    const X = (k) => L + (items.length <= 1 ? (w - L - R) / 2 : ((w - L - R) * k) / (items.length - 1));
    const Y = (v) => T + (h - T - B) * (1 - v / yMax);
    ctx.font = `10px ${FONT}`;
    ctx.fillStyle = C.text; ctx.textAlign = 'right';
    for (let v = 0; v <= yMax; v += 5) {
        ctx.strokeStyle = C.grid; ctx.beginPath(); ctx.moveTo(L, Y(v) + 0.5); ctx.lineTo(w - R, Y(v) + 0.5); ctx.stroke();
        ctx.fillStyle = C.text; ctx.fillText(`${v} s`, L - 6, Y(v) + 3);
    }
    ctx.textAlign = 'center';
    const step = Math.max(1, Math.ceil(items.length / 12));
    // Sample takes (web demo) are labelled s1, s2…; a thin line marks where your own takes begin.
    const lastK = items.length - 1; // the last label always shows; a regular one too close to it is skipped
    items.forEach((it, k) => { if (k === lastK || (k % step === 0 && lastK - k >= Math.max(2, step * 0.6))) ctx.fillText(`${it.sample ? 's' : '#'}${it.n}`, X(k), h - 6); });
    const own = items.findIndex((it) => !it.sample);
    if (own > 0) {
        const x = (X(own - 1) + X(own)) / 2;
        ctx.strokeStyle = C.grid; ctx.lineWidth = 1; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(x + 0.5, T); ctx.lineTo(x + 0.5, h - B); ctx.stroke(); ctx.setLineDash([]);
        ctx.fillStyle = C.text;
        if (w - R - x > 76) { ctx.textAlign = 'left'; ctx.fillText('your takes →', x + 4, h - B - 5); }
        ctx.textAlign = 'right'; ctx.fillText('← sample', x - 4, h - B - 5);
    }
    ctx.textAlign = 'left';
    // Record on the focus note: running best, drawn as steps.
    ctx.strokeStyle = C.ink; ctx.lineWidth = 1.2; ctx.setLineDash([5, 3]); ctx.beginPath();
    let best = null, started = false, lastX = null;
    items.forEach((it, k) => {
        if (!it.focus) return;
        if (best == null || it.inTune > best) {
            if (started) ctx.lineTo(X(k), Y(best));
            best = it.inTune;
            if (!started) { ctx.moveTo(X(k), Y(best)); started = true; } else ctx.lineTo(X(k), Y(best));
        }
        lastX = X(k);
    });
    if (started && best > 0) { ctx.lineTo(Math.max(lastX, X(items.length - 1)), Y(best)); ctx.stroke(); } // no record yet: no line on the axis
    ctx.setLineDash([]);
    if (started && best > 0) {
        // On a small plate, so the dots under it stay readable.
        const txt = `your record${focusName ? ` on ${focusName}` : ''}: ${best.toFixed(1)} s`, tw = ctx.measureText(txt).width, ty = Math.max(T + 10, Y(best) - 7);
        ctx.fillStyle = C.bg; ctx.globalAlpha = 0.85; ctx.fillRect(w - R - 8 - tw, ty - 10, tw + 8, 14); ctx.globalAlpha = 1;
        ctx.fillStyle = C.ink; ctx.textAlign = 'right'; ctx.fillText(txt, w - R - 4, ty); ctx.textAlign = 'left';
    }
    const hits = [];
    items.forEach((it, k) => {
        const x = X(k);
        ctx.globalAlpha = it.focus ? 1 : 0.28;
        ctx.strokeStyle = C.prev; ctx.lineWidth = 2;
        if (it.len > it.inTune + 0.05) { ctx.beginPath(); ctx.moveTo(x, Y(it.inTune)); ctx.lineTo(x, Y(it.len)); ctx.stroke(); ctx.fillStyle = C.prev; ctx.fillRect(x - 3, Y(it.len) - 1, 6, 2); }
        ctx.beginPath(); ctx.arc(x, Y(it.inTune), 5, 0, 2 * Math.PI);
        if (it.zone === 'in') { ctx.fillStyle = C.chest; ctx.fill(); }
        else if (it.zone) { ctx.fillStyle = C.warm; ctx.fill(); }
        else { ctx.fillStyle = C.bg; ctx.fill(); ctx.strokeStyle = C.text; ctx.lineWidth = 1.5; ctx.stroke(); }
        if (it.sel) { ctx.beginPath(); ctx.arc(x, Y(it.inTune), 8.5, 0, 2 * Math.PI); ctx.strokeStyle = C.ink; ctx.lineWidth = 1.5; ctx.stroke(); }
        ctx.globalAlpha = 1;
        hits.push({ x, y: Y(it.inTune), id: it.id });
    });
    if (!items.length) { ctx.fillStyle = C.text; ctx.fillText('Your takes will appear here.', L + 8, h / 2); }
    return hits;
}

/**
 * Live pitch for the "sing" step, one lane. kind 'cents': cents from the reference note with an
 * "in tune" band (teal inside, orange outside). kind 'notes': a note grid with names (songs).
 */
function drawLivePitch(canvas, pts, { t0, t1, kind = 'cents', half = 30, name = null, bars = [], breaths = [], nowT = null, backdrop = null, mid: midIn = null, span = 7, staffKey = null, curve = true }) {
    colors();
    const { ctx, w, h } = setupCanvas(canvas);
    const sky = backdrop ? backdrop(ctx, w, h) : null;
    if (!sky) { ctx.fillStyle = C.bg; ctx.fillRect(0, 0, w, h); }
    if (w < 10) return;
    let left = kind === 'notes' ? 40 : 64;
    const pad = 10;
    // The owner's background staff (style A) for the notes view: a sound's height is its place on it.
    let gap = 0, lineY = null;
    if (kind === 'notes' && staffKey) left = 0; // set below, once the staff's size is known
    const X = (t) => left + ((t - t0) / (t1 - t0)) * (w - left - pad);
    ctx.font = `12px ${FONT}`; ctx.textBaseline = 'middle';
    if (kind === 'cents') {
        const range = 100, Y = (c) => h / 2 - (Math.max(-range, Math.min(range, c)) / range) * (h / 2 - 12);
        ctx.fillStyle = C.zone; ctx.fillRect(left, Y(half), w - left - pad, Y(-half) - Y(half));
        ctx.strokeStyle = C.grid; ctx.beginPath(); ctx.moveTo(left, Y(0)); ctx.lineTo(w - pad, Y(0)); ctx.stroke();
        ctx.fillStyle = C.text;
        ctx.fillText('higher', 8, Y(70)); ctx.fillText('in tune', 8, Y(0)); ctx.fillText('lower', 8, Y(-70));
        ctx.lineWidth = 4; ctx.lineCap = 'round';
        for (let i = 1; i < pts.length; i++) {
            const a = pts[i - 1], b = pts[i];
            if (b.t - a.t > 150) continue;
            ctx.strokeStyle = Math.abs(b.v) <= half ? C.chest : C.warm;
            ctx.beginPath(); ctx.moveTo(X(a.t), Y(a.v)); ctx.lineTo(X(b.t), Y(b.v)); ctx.stroke();
        }
        return { ctx, X, Y, w, h, left, pad };
    }
    const vals = (pts.length ? pts.map((p) => p.v) : bars.map((b) => b.v)).sort((a, b) => a - b);
    const mid = midIn ?? (vals.length ? Math.round(vals[vals.length >> 1]) : 60);
    const lo = mid - span, hi = mid + span;
    let Y = (m) => h - 10 - ((m - lo) / (hi - lo)) * (h - 20);
    if (staffKey) {
        const sp = (m) => staffKey.pos(Math.max(lo - 1, Math.min(hi + 1, m)) - staffKey.doMidi);
        const pLo = Math.min(sp(lo), -1), pHi = Math.max(sp(hi), 9), top = 12, bottom = 12;
        gap = Math.max(10, Math.min(30, 2 * (h - top - bottom) / (pHi - pLo)));
        const base = top + (pHi * gap) / 2 + ((h - top - bottom) - ((pHi - pLo) * gap) / 2) / 2;
        lineY = (p) => base - (p * gap) / 2;
        Y = (m) => lineY(sp(m));
        left = gap * 3.3 + 10 + gap * SIG_STEP * Math.abs(staffKey.sig) + gap * 0.8;
        drawBackStaff(ctx, w, (p) => lineY(p), gap, staffKey);
    }
    for (let m = lo; m <= hi && !staffKey; m++) {
        const nat = ![1, 3, 6, 8, 10].includes(((m % 12) + 12) % 12);
        ctx.strokeStyle = C.grid; ctx.globalAlpha = (nat ? 1 : 0.45) * (sky ? sky.grid : 1);
        ctx.beginPath(); ctx.moveTo(left, Y(m)); ctx.lineTo(w - pad, Y(m)); ctx.stroke();
        ctx.globalAlpha = 1;
        if (nat && name) { ctx.fillStyle = C.text; ctx.fillText(name(m), 6, Y(m)); }
    }
    // Melody guide bars, and a "now" line when they run ahead.
    for (const b of bars) {
        const v = Math.max(lo - 0.5, Math.min(hi + 0.5, b.v));
        ctx.fillStyle = C.zone; ctx.fillRect(X(b.t0), Y(v) - 6, Math.max(4, X(b.t1) - X(b.t0) - 2), 12);
    }
    if (bars.length && nowT != null) { ctx.strokeStyle = C.grid; ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.moveTo(X(nowT), 4); ctx.lineTo(X(nowT), h - 4); ctx.stroke(); ctx.setLineDash([]); }
    // The breath before each phrase: a small circle that fills with the size of the breath.
    for (const b of breaths) {
        const x = X(b.t), y = 14, r = 8;
        ctx.lineWidth = 2; ctx.strokeStyle = b.f == null ? C.grid : b.low ? C.warm : C.chest;
        ctx.beginPath(); ctx.arc(x, y, r, 0, 2 * Math.PI); ctx.stroke();
        if (b.f != null) {
            ctx.save(); ctx.beginPath(); ctx.arc(x, y, r - 1.5, 0, 2 * Math.PI); ctx.clip();
            ctx.fillStyle = b.low ? C.warm : C.chest; ctx.fillRect(x - r, y + r - 2 * r * b.f, 2 * r, 2 * r * b.f); ctx.restore();
        }
    }
    // The sung curve: short dropouts (a consonant, a frame the tracker was unsure of) are bridged up to
    // 0.3 s, and a lone point is drawn as a dot, so the curve does not fall apart into nothing.
    if (!curve) return { ctx, X, Y, w, h, left, pad, lo, hi, gap, lineY, key: staffKey };
    ctx.strokeStyle = C.pitch; ctx.fillStyle = C.pitch; ctx.lineWidth = 3.5; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath();
    let prev = null, runN = 0;
    const dot = (q) => { ctx.moveTo(X(q.t) + 1.75, Y(q.v)); ctx.arc(X(q.t), Y(q.v), 1.75, 0, 2 * Math.PI); };
    const lone = [];
    for (const p of pts) {
        const v = Math.max(lo - 0.5, Math.min(hi + 0.5, p.v));
        if (!prev || p.t - prev.t > 300 || Math.abs(v - prev.v) > 4) { if (prev && runN === 1) lone.push(prev); ctx.moveTo(X(p.t), Y(v)); runN = 1; } else { ctx.lineTo(X(p.t), Y(v)); runN++; }
        prev = { t: p.t, v };
    }
    if (prev && runN === 1) lone.push(prev);
    ctx.stroke();
    if (lone.length) { ctx.beginPath(); lone.forEach(dot); ctx.fill(); }
    return { ctx, X, Y, w, h, left, pad, lo, hi, gap, lineY, key: staffKey };
}

/**
 * Notes in a row (the long note while listening): pitch on one real scale, so a higher note is
 * higher. Values are cents from A4. Each note has its own "in tune" band: the earlier notes of the
 * run pale, with their seconds in tune; the current one bright. Grid lines are semitones.
 *   notes: [{t0, t1, center, half, pts:[{t, v}], label, current}]  (center null: not settled yet)
 */
function drawRunPitch(canvas, { t0, t1, lo, hi, notes, name, backdrop = null, warp = null, staffKey = null, maxGap = 30 }) {
    colors();
    const { ctx, w, h } = setupCanvas(canvas);
    // backdrop: draws the scene behind the lines (the Long Flight sky) and gives the grid's opacity.
    const sky = backdrop ? backdrop(ctx, w, h) : null;
    if (!sky) { ctx.fillStyle = C.bg; ctx.fillRect(0, 0, w, h); }
    if (w < 10) return null;
    const top = 14, bottom = 30, pad = 10;
    // staffKey: the owner's background staff (style A): white glowing lines with the clef and key
    // signature; the height of a sound is its place on the staff (between scale notes it slides).
    let left = 52, Y;
    const sp = staffKey ? (c) => staffKey.pos(69 + Math.max(lo, Math.min(hi, c)) / 100 - staffKey.doMidi) : null;
    let gap = 0, lineY = null;
    if (staffKey) {
        const pLo = Math.min(sp(lo), -1), pHi = Math.max(sp(hi), 9);
        gap = Math.max(10, Math.min(maxGap, 2 * (h - top - bottom) / (pHi - pLo)));
        const base = top + (pHi * gap) / 2 + ((h - top - bottom) - ((pHi - pLo) * gap) / 2) / 2;
        lineY = (p) => base - (p * gap) / 2;
        Y = (c) => lineY(sp(c));
        left = gap * 3.3 + 10 + gap * SIG_STEP * Math.abs(staffKey.sig) + gap * 0.8;
    } else Y = (c) => top + (1 - (Math.max(lo, Math.min(hi, c)) - lo) / (hi - lo)) * (h - top - bottom);
    // warp: an optional time axis (0..1 across the plot), e.g. the past squeezed to the left.
    const X = warp ? (t) => left + warp(t) * (w - left - pad) : (t) => left + ((t - t0) / (t1 - t0)) * (w - left - pad);
    ctx.font = `12px ${FONT}`; ctx.textBaseline = 'middle';
    if (staffKey) drawBackStaff(ctx, w, (p) => lineY(p), gap, staffKey);
    else {
    // Semitone grid; names on the natural notes when there is room for them.
    const step = (h - top - bottom) / ((hi - lo) / 100);
    for (let m = Math.ceil(lo / 100); m <= Math.floor(hi / 100); m++) {
        const midi = 69 + m, nat = ![1, 3, 6, 8, 10].includes(((midi % 12) + 12) % 12);
        ctx.strokeStyle = C.grid; ctx.lineWidth = 1; ctx.globalAlpha = (nat ? 0.9 : 0.4) * (sky ? sky.grid : 1);
        ctx.beginPath(); ctx.moveTo(left, Y(m * 100)); ctx.lineTo(w - pad, Y(m * 100)); ctx.stroke();
        ctx.globalAlpha = 1;
        if (name && nat && step >= 9) { ctx.fillStyle = C.text; ctx.fillText(name(midi), 8, Y(m * 100)); }
    }
    }
    const line = (pts, center, half) => {
        // One path per colour run, so see-through lines do not pile up where segments overlap.
        let col = null;
        for (let i = 1; i < pts.length; i++) {
            const a = pts[i - 1], b = pts[i];
            const c = center == null || Math.abs(b.v - center) <= half ? C.chest : C.warm;
            if (c !== col || b.t - a.t > 150) {
                if (col) ctx.stroke();
                col = c; ctx.strokeStyle = c; ctx.beginPath(); ctx.moveTo(X(a.t), Y(a.v));
                if (b.t - a.t > 150) { ctx.moveTo(X(b.t), Y(b.v)); continue; }
            }
            ctx.lineTo(X(b.t), Y(b.v));
        }
        if (col) ctx.stroke();
    };
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const n of notes) {
        const xa = Math.max(left, X(n.t0)), xb = Math.min(w - pad, X(n.t1));
        if (xb <= left) continue;
        // No band rectangle: the rings show the in-tune range. Notes sung before stay as their own
        // strips (thick, soft), so a run of notes reads as steps up and down, each on its own.
        ctx.lineWidth = n.current ? 4 : 7; ctx.globalAlpha = n.current ? 1 : 0.7;
        line(n.pts, n.center, n.half);
        ctx.globalAlpha = 1;
        if (!n.current && n.center != null && xb - xa > 24) {
            const xm = (xa + xb) / 2, yb = Y(n.center) + 44; // under its rings
            ctx.textAlign = 'center'; ctx.fillStyle = C.text;
            ctx.font = `600 13px ${FONT}`; ctx.fillText(n.label || '', xm, Math.min(h - 10, yb + 14));
            ctx.font = `12px ${FONT}`; ctx.textAlign = 'left';
        }
    }
    return { ctx, X, Y, w, h, left, pad, gap, lineY, key: staffKey };
}

module.exports = { drawTimeline, drawProgress, drawLivePitch, drawRunPitch, PALETTE, colors };
