// The bird's check-up (about 4 minutes): the three listening and singing tasks of the vocal
// passport, after the Seattle Singing Accuracy Protocol (Demorest, Pfordresher et al. 2015):
//   Hear   two tones, higher or lower? (an adaptive staircase, no singing)
//   Match  hear one note, sing it back
//   Move   hear a short tune of 2-3 notes, sing it back (in any key)
// Only sounds are given as the model: the screen never shows where the note is before you sing.
'use strict';
const { drawSky } = require('./flight');
const { drawBird } = require('./bird');
const { setup } = require('./games');
const { makeStaircase, scoreMatch, scoreMove } = require('./profile');

const HEAR_TRIALS = 14;
const MATCH_OFFS = [0, -3, 4, 2, -2];
const MOVES = [[2, 2], [4, -2], [-3, -2], [5, -5]];
const NOTE_MS = 1100, PAT_MS = 480, PAT_GAP = 110;
const hz = (m) => 440 * 2 ** ((m - 69) / 12);

/** o: { base (MIDI, a comfortable note), sound(freq, ms, vol), scale, rnd } */
function makeCheckup(o) {
    const sc = o.scale || 1, rnd = o.rnd || Math.random;
    const c = { phase: 'intro-hear', phaseStart: null, base: o.base, stair: makeStaircase(100), trial: 0, match: [], move: [], i: 0,
        pts: [], muteUntil: 0, fb: null, done: false, t: 0, heard: [] };
    const set = (ph, t) => { c.phase = ph; c.phaseStart = t; };
    const el = (t) => t - c.phaseStart;
    const play = (t, notes) => { // notes: [[midi, ms]]; the microphone is ignored until they end
        let at = 0;
        for (const [m, ms] of notes) { setTimeout(() => o.sound?.(hz(m), ms, 0.16), at); at += ms + PAT_GAP; }
        c.muteUntil = t + at + 180;
        return at;
    };
    const nextHear = (t) => {
        if (c.trial >= HEAR_TRIALS) { set('intro-match', t); return; }
        const ref = c.base + Math.round(rnd() * 4 - 2), up = rnd() < 0.5, d = c.stair.cents / 100;
        c.cur = { ref, up, d };
        play(t, [[ref, 500], [ref + (up ? d : -d), 500]]);
        set('hear-play', t);
    };
    const nextMatch = (t) => {
        if (c.i >= MATCH_OFFS.length) { c.i = 0; set('intro-move', t); return; }
        c.cur = { target: c.base + MATCH_OFFS[c.i] };
        play(t, [[c.cur.target, NOTE_MS]]);
        c.pts = []; set('match-play', t);
    };
    const nextMove = (t) => {
        if (c.i >= MOVES.length) { c.done = true; set('done', t); o.sound?.(784, 500, 0.08); return; }
        const steps = MOVES[c.i], start = c.base + (steps[0] < 0 ? 2 : -1), notes = [start];
        for (const s of steps) notes.push(notes.at(-1) + s);
        c.cur = { steps, notes };
        play(t, notes.map((m) => [m, PAT_MS]));
        c.pts = []; set('move-play', t);
    };
    c.answer = (dir) => {
        if (c.phase !== 'hear-ask') return;
        const ok = (dir === 'up') === c.cur.up;
        c.stair.answer(ok);
        c.heard.push({ cents: Math.round(c.cur.d * 100), ok });
        c.fb = { ok, dir: c.cur.up ? 'up' : 'down' };
        c.trial++;
        set('hear-fb', c.t);
    };
    c.feed = (t, db, f0) => {
        c.t = t;
        if (c.phaseStart == null) c.phaseStart = t;
        const voiced = f0 && t > c.muteUntil;
        const m = voiced ? 12 * Math.log2(f0 / 440) + 69 : null;
        switch (c.phase) {
        case 'intro-hear': if (el(t) > 3500 * sc) nextHear(t); break;
        case 'hear-play': if (t > c.muteUntil) set('hear-ask', t); break;
        case 'hear-ask': if (el(t) > 15000) c.answer(rnd() < 0.5 ? 'up' : 'down'); break; // no answer: a guess
        case 'hear-fb': if (el(t) > 750 * sc) nextHear(t); break;
        case 'intro-match': if (el(t) > 3500 * sc) nextMatch(t); break;
        case 'intro-move': if (el(t) > 3500 * sc) nextMove(t); break;
        case 'match-play': case 'move-play': if (t > c.muteUntil) { set(c.phase.replace('play', 'sing'), t); c.lastVoice = null; c.firstVoice = null; } break;
        case 'match-sing': case 'move-sing': {
            if (m != null) { c.pts.push({ t, m }); c.lastVoice = t; if (c.firstVoice == null) c.firstVoice = t; }
            const match = c.phase === 'match-sing';
            const enough = c.firstVoice != null && c.lastVoice - c.firstVoice > (match ? 1300 : (c.cur.notes.length * 0.45 * 1000));
            const quietAfter = c.lastVoice != null && t - c.lastVoice > 700;
            const timeout = el(t) > (match ? 6000 : 9000) * Math.max(sc, 0.5);
            if ((enough && (quietAfter || (match && c.lastVoice - c.firstVoice > 2200))) || timeout) {
                if (match) {
                    const r = scoreMatch(c.cur.target, c.pts);
                    c.match.push({ target: c.cur.target, cents: r ? r.cents : null, octave: r?.octave });
                    c.fb = r ? { cents: r.cents } : { none: true };
                } else {
                    const r = scoreMove(c.cur.steps, c.pts);
                    c.move.push({ steps: c.cur.steps, errs: r.errs, got: r.got });
                    c.fb = r.errs ? { errs: r.errs } : { none: true, got: r.got };
                    c.fbPts = c.pts.slice();
                }
                c.i++;
                set(match ? 'match-fb' : 'move-fb', t);
            }
            break;
        }
        case 'match-fb': if (el(t) > 1400 * sc) nextMatch(t); break;
        case 'move-fb': if (el(t) > 1800 * sc) nextMove(t); break;
        default:
        }
    };
    c.cue = () => {
        const p = c.phase;
        if (p === 'intro-hear') return ['1 · Hear', 'Two short tones. Is the second one higher or lower? Use the buttons or the ↑ ↓ keys.', ''];
        if (p === 'hear-play') return ['Listen…', `${c.trial + 1} of ${HEAR_TRIALS}`, ''];
        if (p === 'hear-ask') return ['Higher or lower?', `${c.trial + 1} of ${HEAR_TRIALS}`, ''];
        if (p === 'hear-fb') return [c.fb.ok ? 'Right ✓' : `It went ${c.fb.dir}`, c.fb.ok ? 'the steps get smaller as you go' : 'that one was close', c.fb.ok ? 'belly' : ''];
        if (p === 'intro-match') return ['2 · Match', 'You hear one note. Then sing it back on “ah”, about 2 s. Any octave is fine.', ''];
        if (p === 'match-play') return ['Listen…', `note ${c.i + 1} of ${MATCH_OFFS.length}`, ''];
        if (p === 'match-sing') return ['Your turn: “ah”', `note ${c.i + 1} of ${MATCH_OFFS.length}`, 'belly'];
        if (p === 'match-fb') return c.fb.none ? ['No note heard', 'sing a little louder, closer to the laptop', ''] : [Math.abs(c.fb.cents) <= 25 ? 'Spot on ✓' : Math.abs(c.fb.cents) <= 60 ? 'Close' : `A little ${c.fb.cents < 0 ? 'low' : 'high'}`, `${Math.abs(c.fb.cents)} cents ${c.fb.cents < 0 ? 'below' : 'above'}`, Math.abs(c.fb.cents) <= 25 ? 'belly' : ''];
        if (p === 'intro-move') return ['3 · Move', 'You hear 3 short notes. Sing them back on “la”, in any key.', ''];
        if (p === 'move-play') return ['Listen…', `tune ${c.i + 1} of ${MOVES.length}`, ''];
        if (p === 'move-sing') return ['Your turn: “la la la”', `tune ${c.i + 1} of ${MOVES.length}`, 'belly'];
        if (p === 'move-fb') {
            if (c.fb.none) return ['Not all notes heard', 'sing each note a moment longer, with a tiny gap', ''];
            const worst = Math.max(...c.fb.errs.map((e) => Math.abs(e.err)));
            return [worst <= 40 ? 'Just like that ✓' : c.fb.errs.some((e) => e.dirWrong) ? 'A step went the other way' : 'Close', 'the green dots are your notes, the white ones the tune', worst <= 40 ? 'belly' : ''];
        }
        return ['All done!', 'your vocal passport is ready', 'belly'];
    };
    c.result = () => ({ base: c.base, hear: { threshold: c.stair.threshold(), trials: c.heard }, match: c.match, move: c.move });
    // Developer fake microphone: a fairly good singer, a little flat.
    c.fake = (t) => {
        if (c.phase === 'match-sing' && el(t) > 300 && el(t) < 2300) return { db: -25, f0: hz(c.cur.target - 0.15) };
        if (c.phase === 'move-sing' && el(t) > 300) {
            const k = Math.floor((el(t) - 300) / 600), x = (el(t) - 300) % 600;
            if (k < c.cur.notes.length && x < 500) return { db: -25, f0: hz(c.cur.notes[k] - 2 - (k ? 0.2 : 0)) };
        }
        return { db: -65, f0: null };
    };
    c.fakeAnswer = () => (c.phase === 'hear-ask' && el(c.t) > 400 ? (c.cur.d > 0.3 ? (c.cur.up ? 'up' : 'down') : (rnd() < 0.5 ? 'up' : 'down')) : null);
    return c;
}

// ---------------------------------------------------------------- drawing
function drawCheckup(canvas, c, t) {
    const { ctx, w, h } = setup(canvas);
    if (w < 10 || h < 10) return;
    drawSky(ctx, w, h, t);
    const cx = w / 2, cy = h * 0.62, p = c.phase, el = c.phaseStart == null ? 0 : t - c.phaseStart;
    // The branch.
    ctx.strokeStyle = '#7A5A40'; ctx.lineWidth = 9; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(cx - 170, cy + 44); ctx.quadraticCurveTo(cx, cy + 52, cx + 170, cy + 40); ctx.stroke();
    ctx.fillStyle = '#4E9B5B'; for (const [dx, dy] of [[-150, 36], [140, 30], [-90, 48]]) { ctx.beginPath(); ctx.ellipse(cx + dx, cy + dy, 16, 7, 0.4, 0, 2 * Math.PI); ctx.fill(); }
    let by = cy, glow = false, puff = 0.1, flying = false;
    if (p === 'hear-fb') { const k = Math.sin(Math.min(1, el / 500) * Math.PI); by = cy - (c.fb.dir === 'up' ? 60 : -24) * k; glow = c.fb.ok; flying = k > 0.1; }
    if (p.endsWith('-sing')) { puff = 0.5 + 0.2 * Math.sin(t / 300); glow = true; }
    drawBird(ctx, cx, by, 96, { t, puff, glow, flying });
    // Notes floating up while a tone plays or while you sing.
    if (p.endsWith('-play') || p.endsWith('-sing')) {
        ctx.fillStyle = p.endsWith('-sing') ? '#0B7363' : 'rgba(255,255,255,.95)'; ctx.font = '700 28px system-ui'; ctx.textAlign = 'center';
        for (let k = 0; k < 3; k++) { const a = ((t / 1400 + k / 3) % 1); ctx.globalAlpha = 1 - a; ctx.fillText('♪', cx + 70 + 40 * Math.sin(k * 2 + a * 3), cy - 40 - a * 120); }
        ctx.globalAlpha = 1;
    }
    // Feedback for a tune: heard notes (white) and sung notes (green), side by side.
    if (p === 'move-fb' && c.fb.errs) {
        const heard = [0]; for (const s of c.move.at(-1).steps) heard.push(heard.at(-1) + s);
        const sung = [0]; for (const e of c.fb.errs) sung.push(sung.at(-1) + e.sung / 100);
        const x0 = cx - 120, Y = (s) => cy - 120 - s * 12;
        heard.forEach((s, i) => { ctx.fillStyle = 'rgba(255,255,255,.95)'; ctx.beginPath(); ctx.arc(x0 + i * 120, Y(s), 13, 0, 2 * Math.PI); ctx.fill(); });
        sung.forEach((s, i) => { ctx.fillStyle = '#14A38B'; ctx.beginPath(); ctx.arc(x0 + i * 120 + 18, Y(s), 9, 0, 2 * Math.PI); ctx.fill(); });
    }
    if (p === 'match-fb' && !c.fb.none) { // how close: a ring that is gold when spot on
        const off = Math.max(-1, Math.min(1, c.fb.cents / 100));
        ctx.strokeStyle = Math.abs(c.fb.cents) <= 25 ? '#E8A33D' : 'rgba(255,255,255,.9)'; ctx.lineWidth = 5;
        ctx.beginPath(); ctx.arc(cx, cy - 10, 70, 0, 2 * Math.PI); ctx.stroke();
        ctx.fillStyle = '#14A38B'; ctx.beginPath(); ctx.arc(cx + 95, cy - 10 - off * 70, 10, 0, 2 * Math.PI); ctx.fill();
    }
    // Progress through the three parts.
    const part = p.includes('hear') ? 0 : p.includes('match') ? 1 : p.includes('move') ? 2 : 3;
    ['Hear', 'Match', 'Move'].forEach((n, i) => {
        const x = w - 220 + i * 70, y = 30;
        ctx.fillStyle = i < part ? '#E8A33D' : i === part ? '#14A38B' : 'rgba(255,255,255,.75)';
        ctx.beginPath(); ctx.arc(x, y, 9, 0, 2 * Math.PI); ctx.fill();
        ctx.fillStyle = 'rgba(20,60,55,.8)'; ctx.font = '600 12px system-ui'; ctx.textAlign = 'center'; ctx.fillText(n, x, y + 24);
    });
}

module.exports = { makeCheckup, drawCheckup, HEAR_TRIALS, MATCH_OFFS, MOVES };
