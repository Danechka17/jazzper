// Breath Island, part two: three short games on the microphone (and the camera, where it helps).
//   Dandelion  the calming sigh: two sniffs in through the nose, one long slow blow out (Balban 2023).
//   Sailboat   the long hiss "sss": steady air for as long as is comfortable (a classic singers' drill).
//   Slide      voice glides on a straw, a lip trill or "woo" along hills (semi-occluded vocal tract).
// Each game is a small state machine fed with microphone frames (every 20 ms); draw() paints it.
'use strict';
const { drawSky } = require('./flight');
const { drawBird, beakAt } = require('./bird');
const { setup } = require('./games');

const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
const clamp01 = (x) => Math.max(0, Math.min(1, x));

// Air on the microphone (a blow or a hiss): 9 dB above the room, off again below +6 dB for 350 ms.
function makeAir(onDb = 9, offDb = 6) {
    const a = { floor: null, buf: [], on: false, since: null, offSince: null };
    a.learn = (db) => { a.buf.push(db); };
    a.fix = () => { a.floor = Math.min(-42, median(a.buf) ?? -60); };
    a.feed = (t, db) => {
        if (a.floor == null) return false;
        if (!a.on && db > a.floor + onDb) { a.on = true; a.since = t; a.offSince = null; }
        else if (a.on && db < a.floor + offDb) { if (a.offSince == null) a.offSince = t; if (t - a.offSince > 350) a.on = false; }
        else if (a.on) a.offSince = null;
        return a.on;
    };
    return a;
}

const GAME_INFO = {
    dandelion: { rounds: 5, title: 'Dandelion' },
    sail: { rounds: 3, title: 'Sailboat' },
    slide: { rounds: 4, title: 'Slide' },
};
// The calming sigh as in cyclic sighing (Balban 2023): a full sniff in through the nose, a short second
// sniff that tops the lungs up, then a long slow blow out. Between sighs one or two normal breaths
// (owner: "two sniffs, one blow, and at once again" was too rushed; sighs back to back can also make
// you light-headed): the rest after a blow is longer after a longer blow.
const SNIFF2_MS = 2000, IN_MS = 3500; // the second sniff starts at 2 s, the blow at 3.5 s
const restAfter = (sec) => Math.round(Math.max(6000, Math.min(9000, 4500 + 500 * (sec || 0))));
const READY_MS = 1200; // "get ready" for the last moment of the rest
const SEEDS = 36, SEED_FULL_S = 6; // all seeds fly after a 6 s blow (as long as 3 stars ask), at level 2
// Dandelion by level, like the stairs rings: the blow that clears the whole head gets longer as the
// player gets better (a calming out-breath is usually 4-8 s; 10 s is a long, well-controlled one).
// Two rounds in a row with the head (nearly) blown clear go one level up; two clear misses in a row
// (less than 60 % of the target) go one level down. A round the bird did not hear does not count.
const DANDELION_LEVELS = [5, 6, 7, 8, 10], DANDELION_START = 2;
const dandelionFull = (level) => DANDELION_LEVELS[Math.max(1, Math.min(DANDELION_LEVELS.length, level || DANDELION_START)) - 1];
function dandelionLevelAfter(st, r) {
    const n = DANDELION_LEVELS.length;
    let level = Number.isInteger(st?.level) && st.level >= 1 && st.level <= n ? st.level : DANDELION_START, run = Number.isInteger(st?.run) ? st.run : 0;
    if (r.unheard) return { level, run, change: 0 };
    const full = dandelionFull(level), good = r.sec >= 0.9 * full, miss = r.sec < 0.6 * full;
    run = good ? Math.max(0, run) + 1 : miss ? Math.min(0, run) - 1 : 0;
    let change = 0;
    if (run >= 2 && level < n) { level++; change = 1; }
    else if (run <= -2 && level > 1) { level--; change = -1; }
    if (change) run = 0;
    return { level, run, change };
}
const FALSE_START_S = 1; // a blow or hiss shorter than this is not a round (no star could come from it anyway)
const ISLAND_S = 20, BUOY_S = 12;  // the sailboat reaches the buoy at 12 s of hiss and the island at 20 s
// Slide: slower hills that grow (3, 4, 5, then 7 semitones), and a forgiving judge: within 2
// semitones of the hill, and up to 0.6 s late or early (a voice follows a moving line a little behind).
// The first 0.5 s of each hill is not judged: time to start the glide.
const HILL_MS = 5000, HILL_GAP_MS = 2600, HILL_AMP = [3, 4, 5, 7], ON_HILL = 2, HILL_LAG_MS = 600, HILL_START_MS = 500;

// Five stars a round (owner: five steps everywhere). Dandelion: the share of the head blown (all of
// it = 5); sailboat: 3 s, halfway to the buoy, the buoy, halfway to the island, the island; slide:
// the share of the glide on the hill.
function roundStars(kind, r) {
    if (kind === 'dandelion') { const f = r.full || SEED_FULL_S, k = (r.sec || 0) / f; return k >= 1 - 0.01 ? 5 : k >= 0.85 ? 4 : k >= 0.67 ? 3 : k >= 0.45 ? 2 : r.sec >= 1 ? 1 : 0; }
    if (kind === 'sail') return r.sec >= ISLAND_S ? 5 : r.sec >= (BUOY_S + ISLAND_S) / 2 ? 4 : r.sec >= BUOY_S ? 3 : r.sec >= (3 + BUOY_S) / 2 ? 2 : r.sec >= 3 ? 1 : 0;
    return r.share >= 0.6 ? 5 : r.share >= 0.48 ? 4 : r.share >= 0.35 ? 3 : r.share >= 0.2 ? 2 : r.share >= 0.1 ? 1 : 0;
}
// The game's stars: the sailboat counts its best crossing; the others the usual (median) round.
function gameStars(kind, rounds) {
    const s = rounds.map((r) => roundStars(kind, r));
    if (!s.length || Math.max(...s) === 0) return 0;
    return kind === 'sail' ? Math.max(...s) : Math.max(1, median(s));
}
// The camera's chest trace for Dandelion: how far the chest has risen since the breath in began,
// and whether it is falling now (a slow exhale), in units of one quiet breath (calib.tidalAmp; without
// a calibration, a third of the trace's own range over the last 12 s). Only stable frames count.
function makeChest(calib) {
    const c = { pts: [], sign: calib?.sign || 1, amp: calib?.tidalAmp || null };
    c.feed = (t, v, stable) => { if (stable === false) return; c.pts.push({ t, v: c.sign * v }); while (c.pts.length && c.pts[0].t < t - 12000) c.pts.shift(); };
    c.unit = () => {
        if (c.amp) return c.amp;
        if (c.pts.length < 30) return null;
        const vs = c.pts.map((p) => p.v);
        return Math.max(1e-6, (Math.max(...vs) - Math.min(...vs)) / 3);
    };
    const mean = (a, b, t) => { const s = c.pts.filter((p) => p.t >= t - a && p.t < t - b); return s.length >= 3 ? s.reduce((x, p) => x + p.v, 0) / s.length : null; };
    c.live = (t) => c.pts.length && t - c.pts.at(-1).t < 1500;
    c.level = (t) => mean(300, 0, t);
    // Slope over the last 0.6 s, breaths per second (negative: breathing out).
    c.slope = (t) => { const u = c.unit(), a = mean(300, 0, t), b = mean(600, 300, t); return u && a != null && b != null ? (a - b) / u / 0.3 : null; };
    return c;
}
const CAM_FALL = -0.12; // breaths per second: the chest is going down (breathing out)
const foldSemis = (d) => ((((d + 6) % 12) + 12) % 12) - 6; // any octave counts

/**
 * o: { kind, base (MIDI, slide), sound(freq, ms, vol), scale (tests shorten the phases) }
 */
function makeGame(o) {
    const kind = o.kind, sc = o.scale || 1, info = GAME_INFO[kind], cam = makeChest(o.calib);
    const g = { kind, phase: 'ready', phaseStart: null, round: 0, rounds: [], air: kind === 'dandelion' ? makeAir(6, 4) : makeAir(), done: false,
        lift: null, seeds: [], wob: 0, trail: [], base: o.base ?? 55, cur: null, t: 0 };
    if (kind === 'dandelion') { const s0 = dandelionLevelAfter(o.level || {}, { unheard: true }); g.level = s0.level; g.run = s0.run; g.levelFrom = s0.level; g.full = dandelionFull(g.level); g.levelChange = 0; }
    const set = (ph, t) => { g.phase = ph; g.phaseStart = t; };
    const el = (t) => t - g.phaseStart;
    const endRound = (t, r) => {
        if (kind === 'dandelion') {
            r.level = g.level; r.full = g.full;
            const nx = dandelionLevelAfter({ level: g.level, run: g.run }, r);
            g.level = nx.level; g.run = nx.run; g.levelChange = nx.change; g.full = dandelionFull(g.level);
            o.onLevel?.({ level: g.level, run: g.run, change: nx.change });
        }
        r.stars = roundStars(kind, r);
        g.rounds.push(r); g.cur = null; g.round++;
        o.sound?.(r.stars >= 3 ? 784 : 659, 500, 0.08);
        g.restMs = kind === 'dandelion' ? restAfter(r.sec) : 4000;
        if (g.round >= info.rounds) { g.done = true; set('end', t); } else if (kind !== 'slide') set('rest', t);
    };
    // Dandelion with the camera: feed the chest trace (stable frames). The breath in is checked
    // (the chest rose), and a slow exhale the microphone cannot hear still blows the seeds.
    g.chest = (t, v, stable) => cam.feed(t, v, stable);
    g.camOn = () => kind === 'dandelion' && cam.live(g.t) && cam.unit() != null;
    g.hillAt = (i) => g.t0 + i * (HILL_MS + HILL_GAP_MS) * sc; // slide: when hill i starts
    g.path = (t) => { // slide: the target pitch at time t (null between hills)
        if (g.t0 == null) return null;
        const i = Math.floor((t - g.t0) / ((HILL_MS + HILL_GAP_MS) * sc));
        if (i < 0 || i >= info.rounds) return null;
        const x = (t - g.hillAt(i)) / (HILL_MS * sc);
        return x >= 0 && x <= 1 ? g.base + HILL_AMP[i] * Math.sin(Math.PI * x) ** 2 : null;
    };
    g.feed = (t, db, f0) => {
        g.t = t; g.db = db;
        if (g.phaseStart == null) g.phaseStart = t;
        const on = g.phase === 'ready' ? false : g.air.feed(t, db);
        if (g.phase === 'ready') {
            g.air.learn(db);
            if (el(t) >= 2500 * Math.min(1, sc * 2)) {
                g.air.fix();
                if (kind === 'slide') { g.t0 = t + 1800; o.sound?.(440 * 2 ** ((g.base - 69) / 12), 700, 0.12); set('glide', t); }
                else { set('in', t); o.sound?.(523, 250, 0.08); }
            }
            return;
        }
        if (kind === 'slide') {
            if (g.phase !== 'glide') return;
            const p = g.path(t), m = f0 ? 12 * Math.log2(f0 / 440) + 69 : null;
            if (m != null) { g.trail.push({ t, m }); }
            while (g.trail.length && g.trail[0].t < t - 4000) g.trail.shift();
            const i = Math.floor((t - g.t0) / ((HILL_MS + HILL_GAP_MS) * sc));
            if (p != null) {
                g.cur = g.cur || { n: 0, in: 0 };
                const near = (x) => { const q = g.path(x); return q != null && Math.abs(foldSemis(m - q)) <= ON_HILL; };
                const hit = m != null && [0, -200, -400, -HILL_LAG_MS, 200, 400, HILL_LAG_MS].some((d) => near(t + d * sc));
                if (t - g.hillAt(i) >= HILL_START_MS * sc) { g.cur.n++; if (hit) g.cur.in++; }
                g.onPath = hit;
            } else {
                g.onPath = null;
                if (g.cur) endRound(t, { share: +(g.cur.in / Math.max(1, g.cur.n)).toFixed(2) });
                if (!g.done && g.round < info.rounds) { const next = g.hillAt(g.round) - 900 * sc; if (!g.cued?.[g.round] && t >= next) { (g.cued = g.cued || {})[g.round] = true; o.sound?.(440 * 2 ** ((g.base - 69) / 12), 400, 0.1); } }
            }
            return;
        }
        if (g.phase === 'in') {
            // Dandelion: two sniffs (a tone for each); sailboat: one low, wide breath in.
            if (kind === 'dandelion' && g.camOn()) {
                const lv = cam.level(t), u = cam.unit();
                if (lv != null) { if (g.inLow == null || lv < g.inLow) g.inLow = Math.min(g.inLow ?? lv, lv); g.inPeak = Math.max(g.inPeak ?? lv, lv); g.rise = (g.inPeak - g.inLow) / u; }
            }
            if (kind === 'dandelion' && !g.sniff2 && el(t) >= SNIFF2_MS * sc) { g.sniff2 = true; o.sound?.(659, 250, 0.08); }
            if (el(t) >= (kind === 'dandelion' ? IN_MS : 3200) * sc) { g.sniff2 = false; set(kind === 'dandelion' ? 'out' : 'hiss', t); g.cur = { from: null, n: 0, wob: 0, dbs: [], rise: g.rise ?? null, top: g.inPeak ?? null }; g.inLow = g.inPeak = g.rise = null; if (kind === 'dandelion') g.seeds = []; }
            return;
        }
        if (g.phase === 'out' || g.phase === 'hiss') {
            const c = g.cur;
            let blowing = on;
            if (kind === 'dandelion' && g.camOn()) {
                const sl = cam.slope(t), falling = sl != null && sl < CAM_FALL;
                if (falling) { c.camLast = t; c.camMs = (c.camMs || 0) + (c.camT ? t - c.camT : 0); }
                c.camT = t;
                // The camera starts a blow on its own after 0.4 s of steady fall; it keeps one going
                // through short flat bits (0.7 s).
                if (falling && c.fallSince == null) c.fallSince = t;
                if (!falling && (c.camLast == null || t - c.camLast > 700)) c.fallSince = null;
                const camBlow = c.fallSince != null && (t - c.fallSince >= 400 || c.from != null);
                if (camBlow) { blowing = true; c.cam = true; }
                if (on) c.mic = true;
                c.camLevel = cam.level(t);
            }
            if (blowing && c.from == null) c.from = t;
            if (blowing) c.lastOn = t;
            if (c.from != null) {
                const sec = ((blowing ? t : c.lastOn ?? t) - c.from) / 1000;
                c.sec = sec;
                if (kind === 'dandelion') while (g.seeds.length < Math.min(SEEDS, Math.floor((sec * SEEDS) / g.full))) g.seeds.push(t);
                if (kind === 'sail' && on) {
                    c.dbs.push(db); if (c.dbs.length > 100) c.dbs.shift();
                    const mean = c.dbs.reduce((x, y) => x + y, 0) / c.dbs.length;
                    c.n++; const wobbly = c.dbs.length > 25 && Math.abs(db - mean) > 4.5; if (wobbly) c.wob++;
                    g.wob += ((wobbly ? 1 : 0) - g.wob) * 0.05;
                }
                // A sound under 1 s (a cough, a click, a stray exhale) is a false start, not a round: forget it and keep listening.
                if (!blowing && sec < FALSE_START_S * sc && t - c.from <= 15000) { Object.assign(c, { from: null, sec: 0, n: 0, wob: 0, dbs: [], camMs: 0, fallSince: null, cam: false, mic: false, lastOn: undefined }); g.wob = 0; return; }
                const cap = kind === 'dandelion' ? 15000 : 45000;
                if (!blowing || t - c.from > cap) endRound(t, { sec: +(Math.min(sec, cap / 1000)).toFixed(1), steady: kind === 'sail' && c.n > 20 ? +(1 - c.wob / c.n).toFixed(2) : undefined,
                    ...(kind === 'dandelion' ? { by: c.cam && c.mic ? 'both' : c.cam ? 'camera' : 'mic', inRise: c.rise != null ? +c.rise.toFixed(2) : undefined,
                        fall: c.top != null && c.camLevel != null && cam.unit() ? +((c.top - c.camLevel) / cam.unit()).toFixed(2) : undefined } : {}) });
            } else if (el(t) > 7000 * sc) endRound(t, { sec: 0, unheard: true });
            return;
        }
        if (g.phase === 'rest' && el(t) >= (g.restMs ?? 4000) * sc) { set('in', t); o.sound?.(523, 250, 0.08); }
    };
    // The big words over the scene.
    g.cue = (t) => {
        const n = `${Math.min(g.round + 1, info.rounds)} of ${info.rounds}`;
        if (g.phase === 'ready') return ['Quiet for a moment', 'the bird is listening to the room', ''];
        if (g.phase === 'end') return ['Well done!', '', ''];
        if (kind === 'dandelion') {
            const seen = g.camOn() && (g.rise ?? 0) >= 0.4 ? ' · the camera sees your chest rise ✓' : '';
            if (g.phase === 'in') return [g.sniff2 ? 'and sniff once more · 2' : 'Sniff in through the nose · 1', `Breath ${n}: two short sniffs, the second tops the lungs up${seen}`, 'belly'];
            if (g.phase === 'out') return g.cur?.from == null ? ['Now blow out slowly: “ffff”', 'through slightly closed lips, no voice, like cooling hot tea', 'chest'] : [`“ffff” · ${Math.floor(g.cur.sec || 0)} s`, g.cur.cam ? 'slow and long, no voice: the camera sees your chest go down ✓' : `slow and long, no voice: ${g.full} s blows the whole head`, 'chest'];
            const lv = g.levelChange > 0 ? `Level ${g.level}: well blown, the next head needs ${g.full} s` : g.levelChange < 0 ? `Level ${g.level}: a little easier, ${g.full} s for the next head` : 'a new dandelion grows…';
            const left = Math.ceil(((g.restMs ?? 6000) * sc - el(t)) / 1000);
            if (el(t) >= ((g.restMs ?? 6000) - READY_MS) * sc) return ['Get ready', 'sniff in at the tone', ''];
            return ['Breathe normally', g.levelChange ? lv : `next breath in ${left} s`, ''];
        }
        if (kind === 'sail') {
            if (g.phase === 'in') return ['Breathe in low and wide', `Crossing ${n}: belly and ribs out, shoulders still`, 'belly'];
            if (g.phase === 'hiss') return g.cur?.from == null ? ['Now hiss: “sssss”', 'quiet and even, like a slow leak', 'chest'] : [`Sailing · ${Math.floor(g.cur.sec || 0)} s`, g.wob > 0.3 ? 'the sea gets rough: keep the hiss even' : 'keep it even and quiet; stop before you squeeze', 'chest'];
            return ['Rest and breathe', 'the boat goes back to the harbour', ''];
        }
        const p = g.path(t);
        if (p != null) return [g.onPath ? 'Sliding along the hill ✓' : 'Glide up and back down', 'on a straw, a lip trill “brrr” or a soft “woo”', 'belly'];
        return [`Hill ${n}`, 'hear the start note, then glide up the hill and back down with it', ''];
    };
    g.summary = () => ({ kind, rounds: g.rounds, stars: gameStars(kind, g.rounds), ...(kind === 'dandelion' ? { level: { from: g.levelFrom, to: g.level } } : {}) });
    // Developer fake microphone: what a good player would sound like.
    g.fake = (t) => {
        if (kind === 'slide') { const p = g.path(t); return p == null ? { db: -65, f0: null } : { db: -28, f0: 440 * 2 ** ((p + 0.3 - 69) / 12) }; }
        const blow = (g.phase === 'out' || g.phase === 'hiss') && el(t) > 600 * sc && el(t) < (kind === 'sail' ? 14000 : 6500) * sc;
        return { db: blow ? -32 + (kind === 'sail' ? Math.sin(t / 300) : 0) : -64 + Math.random(), f0: null };
    };
    return g;
}

// ---------------------------------------------------------------- drawing
// grow(k): 0..1, how far seed k has grown back (1 = on the head).
function drawDandelion(ctx, x, groundY, headY, left, t, flying, grow = null) {
    ctx.strokeStyle = '#4E9B5B'; ctx.lineWidth = 4; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(x, groundY); ctx.quadraticCurveTo(x - 14, (groundY + headY) / 2, x, headY); ctx.stroke();
    ctx.fillStyle = '#4E9B5B'; ctx.beginPath(); ctx.ellipse(x - 16, groundY - 30, 16, 6, -0.6, 0, 2 * Math.PI); ctx.fill();
    ctx.fillStyle = '#C9B98A'; ctx.beginPath(); ctx.arc(x, headY, 7, 0, 2 * Math.PI); ctx.fill();
    for (let k = 0; k < SEEDS; k++) {
        const gk = k < flying ? 0 : grow ? grow(k) : 1;
        if (gk <= 0) continue;
        const a = (k / SEEDS) * 2 * Math.PI + 0.02 * Math.sin(t / 500 + k), r = 10 + 36 * gk;
        ctx.globalAlpha = gk;
        const ex = x + r * Math.cos(a), ey = headY + r * Math.sin(a);
        ctx.strokeStyle = 'rgba(255,255,255,.95)'; ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.moveTo(x + 7 * Math.cos(a), headY + 7 * Math.sin(a)); ctx.lineTo(ex, ey); ctx.stroke();
        ctx.fillStyle = 'rgba(255,255,255,.9)'; ctx.beginPath(); ctx.arc(ex, ey, 1.5 + 3 * gk, 0, 2 * Math.PI); ctx.fill();
        ctx.globalAlpha = 1;
    }
    void left;
}
function drawSeed(ctx, x, y, s) {
    ctx.strokeStyle = 'rgba(255,255,255,.95)'; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + 10 * s); ctx.stroke();
    for (let k = -2; k <= 2; k++) { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + k * 3 * s, y - 5 * s); ctx.stroke(); }
    ctx.fillStyle = '#B59B6A'; ctx.beginPath(); ctx.arc(x, y + 11 * s, 1.6, 0, 2 * Math.PI); ctx.fill();
}
// The breath: a few thin, faint, wavy wisps that start a little in front of the beak, drift toward
// the dandelion with a slight wobble and fade in and out on the way. No band, no arrow: the motion
// and the seeds lifting show where the air goes. k: 0..1 how strong the blow is (stays subtle).
function drawWisps(ctx, [x0, y0], [x1, y1], t, k, vis = 1) {
    const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy) || 1, ux = dx / len, uy = dy / len, nx = -uy, ny = ux;
    const N = 5, life = 2600; // ms for one wisp to travel from the beak to the head
    ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (let i = 0; i < N; i++) {
        const u = ((t / life + i / N + 0.13 * Math.sin(i * 7.3)) % 1 + 1) % 1; // where along the way
        const along = 14 + u * (len - 14), side = 9 * Math.sin(i * 2.4 + t / 900) + 5 * Math.sin(u * 5 + i);
        const seg = 26 + 16 * k, amp = 2 + 1.5 * k, alpha = (0.12 + 0.2 * k) * Math.sin(Math.PI * u) * vis;
        if (alpha < 0.01) continue;
        ctx.strokeStyle = `rgba(255,255,255,${alpha.toFixed(3)})`; ctx.lineWidth = 1.2 + 0.6 * k;
        ctx.beginPath();
        for (let s = 0; s <= 12; s++) {
            const f = s / 12, a = along - seg / 2 + f * seg, wv = amp * Math.sin(f * 2 * Math.PI * 1.3 + t / 220 + i) * Math.sin(Math.PI * f);
            const px = x0 + ux * a + nx * (side + wv), py = y0 + uy * a + ny * (side + wv) - 10 * Math.sin(Math.PI * a / len);
            if (s) ctx.lineTo(px, py); else ctx.moveTo(px, py);
        }
        ctx.stroke();
    }
    ctx.restore();
}
function roundDots(ctx, w, g, t) {
    const n = GAME_INFO[g.kind].rounds, r = 9, gap = 30, x0 = w - 30 - (n - 1) * gap, y = 30;
    if (g.level) { // Dandelion: a quiet "Level 3 · 7 s" under the dots
        ctx.save(); ctx.font = '600 12px -apple-system, system-ui, sans-serif'; ctx.textAlign = 'right'; ctx.textBaseline = 'top';
        ctx.fillStyle = 'rgba(20,70,62,.55)'; ctx.fillText(`Level ${g.level} · ${g.full} s`, w - 21, y + 16); ctx.restore();
    }
    for (let i = 0; i < n; i++) {
        const done = g.rounds[i], now = i === g.round && !g.done;
        ctx.beginPath(); ctx.arc(x0 + i * gap, y, r + (now ? 2 + Math.sin(t / 200) : 0), 0, 2 * Math.PI);
        ctx.fillStyle = done ? (done.stars >= 3 ? '#E8A33D' : done.stars ? '#F2C879' : 'rgba(255,255,255,.6)') : 'rgba(255,255,255,.75)';
        ctx.fill(); ctx.strokeStyle = now ? '#14A38B' : 'rgba(20,80,70,.25)'; ctx.lineWidth = 2; ctx.stroke();
    }
}

function drawDandelionGame(ctx, w, h, g, t) {
    const sky = drawSky(ctx, w, h, t), groundY = h - 70;
    const dx = w * 0.64, headY = Math.max(h * 0.42, 200);
    const out = g.phase === 'out' && g.cur?.from != null && g.cur.lastOn != null && t - g.cur.lastOn < 200;
    // After a blow the seeds grow back one by one (about 2.5 s), not all at once.
    const regrow = g.phase === 'rest' || g.phase === 'in';
    if (g.phase === 'rest' && g.regrowFrom !== g.phaseStart) { g.regrowFrom = g.phaseStart; g.blownN = g.seeds.length; }
    if (!regrow) g.blownN = 0;
    const flying = g.phase === 'out' || g.phase === 'end' ? g.seeds.length : 0, bn = g.blownN || 0;
    const grow = regrow && bn ? (k) => (k >= bn ? 1 : clamp01((t - g.regrowFrom - (k / bn) * 2000) / 450)) : null;
    drawDandelion(ctx, dx, groundY, headY, SEEDS - flying, t, flying, grow);
    // Seeds in the air: each drifts up and to the right from where it left the head.
    g.seeds.forEach((born, k) => {
        const age = (t - born) / 1000; if (age > 9) return;
        const a = (k / SEEDS) * 2 * Math.PI, sx = dx + 46 * Math.cos(a), sy = headY + 46 * Math.sin(a);
        drawSeed(ctx, sx + age * (60 + (k % 5) * 14), sy - age * (22 + (k % 3) * 10) + 10 * Math.sin(age * 2 + k), 1);
    });
    // The bird: puffs up while you sniff in; while you blow it lifts its head, opens its beak, slowly
    // empties, and a few faint wisps of air drift from the beak toward the dandelion.
    const sec = g.cur?.sec || 0;
    const puff = g.phase === 'in' ? (g.lift ?? clamp01(((t - g.phaseStart) / IN_MS) * 1.1)) : g.phase === 'out' ? (out ? 0.15 + 0.75 * clamp01(1 - sec / g.full) : 0.9) : 0.15;
    const bx = w * 0.3, by = groundY - 50;
    // The head goes up and down smoothly (about a third of a second), not in one jump.
    g.headUp = (g.headUp || 0) + ((out ? 1 : 0) - (g.headUp || 0)) * 0.12;
    const bst = { t, puff, glow: out, headUp: g.headUp, beakOpen: g.headUp, tilt: -0.1 * g.headUp };
    drawBird(ctx, bx, by, 86, bst);
    // How strong the blow is, for the wisps (0..1): the microphone over the room, or a steady 0.4 for
    // a quiet blow only the camera sees. Smoothed so the air does not flicker.
    const airNow = out ? (g.air.floor != null && g.db != null && g.db > g.air.floor + 4 ? clamp01((g.db - g.air.floor - 4) / 16) : 0.4) : 0;
    g.airK = (g.airK || 0) + (airNow - (g.airK || 0)) * 0.08;
    if (g.airK > 0.02) drawWisps(ctx, beakAt(bx, by, 86, bst), [dx - 40, headY + 4], t, g.airK, g.headUp);
    roundDots(ctx, w, g, t);
    void sky;
}

function drawSailGame(ctx, w, h, g, t) {
    drawSky(ctx, w, h, t);
    const seaY = h * 0.64, left = 70, right = w - 150, span = right - left;
    const X = (sec) => left + span * Math.min(1, sec / ISLAND_S);
    // The island at 20 s and the buoy at 12 s.
    ctx.fillStyle = '#E9D29A'; ctx.beginPath(); ctx.ellipse(right + 60, seaY + 6, 110, 30, 0, Math.PI, 2 * Math.PI); ctx.fill();
    ctx.strokeStyle = '#7A5A40'; ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(right + 70, seaY - 20); ctx.quadraticCurveTo(right + 62, seaY - 70, right + 78, seaY - 110); ctx.stroke();
    ctx.fillStyle = '#3E9B5F'; for (let k = 0; k < 5; k++) { ctx.beginPath(); ctx.ellipse(right + 78 + 30 * Math.cos(k * 1.26), seaY - 112 + 12 * Math.sin(k * 1.26), 34, 9, k * 1.26, 0, 2 * Math.PI); ctx.fill(); }
    const bxB = X(BUOY_S);
    ctx.fillStyle = '#E26D5A'; ctx.beginPath(); ctx.moveTo(bxB - 10, seaY + 4); ctx.lineTo(bxB, seaY - 26 + 2 * Math.sin(t / 300)); ctx.lineTo(bxB + 10, seaY + 4); ctx.fill();
    ctx.font = '600 13px system-ui'; ctx.fillStyle = 'rgba(20,60,55,.75)'; ctx.textAlign = 'center';
    ctx.fillText(`${BUOY_S} s`, bxB, seaY - 34); ctx.fillText(`${ISLAND_S} s`, right + 60, seaY - 130);
    // The sea: calmer when the hiss is even.
    const amp = 3 + 14 * g.wob;
    const sea = ctx.createLinearGradient(0, seaY, 0, h); sea.addColorStop(0, '#6CC3D2'); sea.addColorStop(1, '#2F8FA6'); ctx.fillStyle = sea;
    ctx.beginPath(); ctx.moveTo(0, h);
    for (let x = 0; x <= w; x += 8) ctx.lineTo(x, seaY + amp * Math.sin(x / 40 + t / 350) + 4 * Math.sin(x / 13 - t / 500));
    ctx.lineTo(w, h); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.25)'; for (let x = 20; x < w; x += 90) { ctx.fillRect(x + (t / 40) % 90, seaY + 30 + (x % 3) * 22, 30, 3); }
    // The boat with the bird.
    const sec = g.phase === 'hiss' ? g.cur?.sec || 0 : g.phase === 'rest' || g.phase === 'end' ? Math.max(0, (g.rounds.at(-1)?.sec || 0) * (1 - (t - g.phaseStart) / 4000)) : 0;
    const bx = X(sec), by = seaY + amp * Math.sin(bx / 40 + t / 350) - 6, tilt = 0.06 * Math.sin(t / 400) * (1 + 3 * g.wob);
    ctx.save(); ctx.translate(bx, by); ctx.rotate(tilt);
    const fill = g.phase === 'in' ? (g.lift ?? clamp01((t - g.phaseStart) / 3200)) : g.phase === 'hiss' && g.air.on ? 1 : 0.35;
    ctx.fillStyle = '#FFFDF7'; ctx.beginPath(); ctx.moveTo(4, -12); ctx.lineTo(4, -120); ctx.quadraticCurveTo(4 + 40 + 40 * fill, -70, 4 + 60 * (0.6 + 0.4 * fill), -14); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#7A5A40'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(0, -6); ctx.lineTo(0, -126); ctx.stroke();
    ctx.fillStyle = '#E26D5A'; ctx.beginPath(); ctx.moveTo(-60, -10); ctx.lineTo(60, -10); ctx.lineTo(42, 16); ctx.lineTo(-44, 16); ctx.closePath(); ctx.fill();
    drawBird(ctx, -30, -34, 50, { t, puff: g.phase === 'in' ? fill : 0.1 });
    ctx.restore();
    if (g.phase === 'hiss' && g.air.on) { // a little wake
        ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.lineWidth = 2;
        for (let k = 1; k <= 3; k++) { ctx.beginPath(); ctx.moveTo(bx - 60 - k * 18, by + 12); ctx.lineTo(bx - 60 - k * 30, by + 12 + k * 3); ctx.stroke(); }
    }
    roundDots(ctx, w, g, t);
}

function drawSlideGame(ctx, w, h, g, t) {
    drawSky(ctx, w, h, t);
    const bx = w * 0.3, pps = w / 10, top = 150, bottom = h - 60;
    const lo = g.base - 2, hi = g.base + 9, Y = (m) => bottom - ((m - lo) / (hi - lo)) * (bottom - top), X = (tt) => bx + ((tt - t) / 1000) * pps;
    // The hills: the target pitch drawn as the ground you slide on.
    ctx.beginPath(); ctx.moveTo(0, h);
    for (let x = 0; x <= w + 8; x += 6) { const tt = t + ((x - bx) / pps) * 1000, p = g.path(tt); ctx.lineTo(x, Y(p ?? g.base) + 16); }
    ctx.lineTo(w, h); ctx.closePath();
    const gr = ctx.createLinearGradient(0, top, 0, h); gr.addColorStop(0, '#8FD19E'); gr.addColorStop(1, '#4E9B5B'); ctx.fillStyle = gr; ctx.fill();
    ctx.beginPath();
    for (let x = 0; x <= w + 8; x += 6) { const tt = t + ((x - bx) / pps) * 1000, p = g.path(tt); if (x === 0) ctx.moveTo(x, Y(p ?? g.base)); else ctx.lineTo(x, Y(p ?? g.base)); }
    ctx.strokeStyle = 'rgba(255,255,255,.8)'; ctx.lineWidth = 12; ctx.lineJoin = 'round'; ctx.stroke();
    // Your voice behind the bird.
    if (g.trail.length > 1) {
        ctx.strokeStyle = '#0B7363'; ctx.lineWidth = 4; ctx.lineCap = 'round'; ctx.beginPath();
        let last = null;
        for (const p of g.trail) {
            const tgt = g.path(p.t) ?? g.base, m = tgt + foldSemis(p.m - tgt), x = X(p.t), y = Y(m);
            if (last && p.t - last < 120) ctx.lineTo(x, y - 8); else ctx.moveTo(x, y - 8);
            last = p.t;
        }
        ctx.stroke();
    }
    const v = g.trail.at(-1), fresh = v && t - v.t < 200, tgt = g.path(t) ?? g.base;
    const m = fresh ? tgt + foldSemis(v.m - tgt) : tgt;
    drawBird(ctx, bx, Y(m) - 30, 62, { t, flying: !!fresh, glow: g.onPath, tilt: fresh ? -0.4 * Math.atan(((g.path(t + 150) ?? tgt) - tgt) * 2) : 0 });
    roundDots(ctx, w, g, t);
}

function drawGame(canvas, g, t) {
    const { ctx, w, h } = setup(canvas);
    if (w < 10 || h < 10) return;
    if (g.kind === 'dandelion') drawDandelionGame(ctx, w, h, g, t);
    else if (g.kind === 'sail') drawSailGame(ctx, w, h, g, t);
    else drawSlideGame(ctx, w, h, g, t);
}

module.exports = { makeGame, drawGame, makeAir, roundStars, gameStars, GAME_INFO, foldSemis, ISLAND_S, BUOY_S, DANDELION_LEVELS, DANDELION_START, dandelionFull, dandelionLevelAfter };
