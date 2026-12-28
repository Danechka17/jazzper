// The vocal passport and the body & voice map: what Jazzper has learned about one singer, from the
// check-up (hear, match, move; after the Seattle Singing Accuracy Protocol, Demorest & Pfordresher
// 2015) and from the long notes, songs and experiments already sung. Plain numbers in, plain words out.
'use strict';

const median = (a) => { const s = a.filter((x) => x != null && Number.isFinite(x)).sort((x, y) => x - y); return s.length ? (s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null; };
const fold = (c) => ((((c + 600) % 1200) + 1200) % 1200) - 600; // cents, any octave
const share = (a, f) => (a.length ? a.filter(f).length / a.length : 0);

// ---------------------------------------------------------------- check-up pieces
// Hear: higher or lower? A 2-down-1-up staircase (it settles where you are right about 71% of the
// time). Starts at 100 cents, steps x0.7 down / x1.4 up, 5..300 cents.
function makeStaircase(start = 100) {
    const s = { cents: start, right: 0, trials: [], reversals: [], dir: null };
    s.answer = (ok) => {
        s.trials.push({ cents: s.cents, ok });
        let move = null;
        if (ok) { s.right++; if (s.right >= 2) { s.right = 0; move = 'down'; } } else { s.right = 0; move = 'up'; }
        if (move) {
            if (s.dir && move !== s.dir) s.reversals.push(s.cents);
            s.dir = move;
            s.cents = Math.max(5, Math.min(300, s.cents * (move === 'down' ? 0.7 : 1.4)));
        }
    };
    // The threshold: geometric mean of the last 6 reversals (or of the last 6 trials, if fewer).
    s.threshold = () => {
        const v = s.reversals.length >= 3 ? s.reversals.slice(-6) : s.trials.slice(-6).map((x) => x.cents);
        return v.length ? Math.exp(v.reduce((x, y) => x + Math.log(y), 0) / v.length) : null;
    };
    return s;
}

// Held notes in a sung line: runs of frames within 70 cents of their own median, at least 180 ms.
// pts: [{t (ms), m (MIDI, fractional)}] voiced frames only.
function heldNotes(pts, minMs = 180) {
    const out = [];
    let run = [];
    const flush = () => {
        if (run.length && run.at(-1).t - run[0].t >= minMs) out.push({ t0: run[0].t, t1: run.at(-1).t, m: median(run.map((p) => p.m)) });
        run = [];
    };
    for (const p of pts) {
        if (run.length && (p.t - run.at(-1).t > 120 || Math.abs(p.m - median(run.slice(-12).map((q) => q.m))) > 0.7)) flush();
        run.push(p);
    }
    flush();
    // Glue neighbours on the same note (a short wobble split them).
    const glued = [];
    for (const n of out) { const l = glued.at(-1); if (l && Math.abs(l.m - n.m) < 0.5 && n.t0 - l.t1 < 250) { l.t1 = n.t1; l.m = (l.m + n.m) / 2; } else glued.push({ ...n }); }
    return glued;
}

// Match: one note heard, one note sung. Error in cents from the middle of the longest held note.
function scoreMatch(target, pts) {
    const ns = heldNotes(pts).sort((a, b) => b.t1 - b.t0 - (a.t1 - a.t0));
    if (!ns.length) return null;
    const c = 100 * (ns[0].m - target);
    return { cents: Math.round(fold(c)), octave: Math.round((c - fold(c)) / 1200) };
}

// Move: a short pattern heard (intervals in semitones), the same sung back in any key. For each
// interval: sung minus heard, in cents (negative = too small a step); a wrong direction is marked.
function scoreMove(steps, pts) {
    const ns = heldNotes(pts);
    if (ns.length < steps.length + 1) return { got: ns.length, need: steps.length + 1, errs: null };
    // Take the first notes; a too-long list (an extra wobble) is trimmed from the end.
    const use = ns.slice(0, steps.length + 1);
    const errs = steps.map((st, i) => {
        const sung = 100 * (use[i + 1].m - use[i].m), want = 100 * st;
        return { want, sung: Math.round(sung), err: Math.round(Math.sign(want || 1) * (sung - want)), dirWrong: want !== 0 && Math.sign(sung) !== Math.sign(want) && Math.abs(sung) > 50 };
    });
    return { got: ns.length, need: steps.length + 1, errs };
}

// ---------------------------------------------------------------- passport
const LEVELS = ['just starting', 'getting there', 'good', 'very good'];
function lvl(x, cuts, lowerIsBetter) { // cuts: thresholds from best to worst
    if (x == null) return null;
    for (let i = 0; i < cuts.length; i++) if (lowerIsBetter ? x <= cuts[i] : x >= cuts[i]) return 3 - i;
    return 0;
}
const semis = (c) => (c < 12 ? `${Math.round(c)} cent${Math.round(c) === 1 ? '' : 's'}, right on the note` : c < 100 ? `${Math.round(c)} cents, about ${c < 30 ? 'a quarter' : c < 60 ? 'half' : 'most'} of a semitone` : `${(c / 100).toFixed(1)} semitones`);

function okNotes(data) { return (data.attempts || []).filter((a) => a.result?.ok && a.result.pitch); }

/**
 * The passport: five skills (hear, match, move, hold, breath), each { level 0..3 or null, word,
 * text, need } and the repeated habits. cu: the latest check-up (data.checkups.at(-1)).
 */
function passport(data) {
    const cu = (data.checkups || []).at(-1) || null;
    const notes = okNotes(data).filter((a) => a.task !== 'stairs').slice(-20); // a stairs step is judged by time on the note, not a long note
    const songs = (data.songs || []).filter((s) => s.result?.ok).slice(-4);
    const sk = {};
    // Hear
    const th = cu?.hear?.threshold;
    sk.hear = th == null ? { level: null, need: 'the check-up' } : { level: lvl(th, [25, 50, 100], true), value: Math.round(th), text: `You hear a difference of ${semis(th)}.` };
    // Match
    const me = (cu?.match || []).filter((m) => m.cents != null);
    if (me.length >= 3) {
        const err = median(me.map((m) => Math.abs(m.cents))), bias = median(me.map((m) => m.cents));
        sk.match = { level: lvl(err, [25, 50, 100], true), value: Math.round(err), bias: Math.round(bias),
            text: `A note you hear, you sing back within ${semis(err)}${Math.abs(bias) >= 20 ? `, usually a little ${bias < 0 ? 'low' : 'high'}` : ''}.` };
    } else sk.match = { level: null, need: 'the check-up' };
    // Move
    const ie = (cu?.move || []).flatMap((m) => m.errs || []);
    if (ie.length >= 3) {
        const err = median(ie.map((e) => Math.abs(e.err))), dirs = ie.filter((e) => e.dirWrong).length;
        sk.move = { level: lvl(err, [30, 60, 120], true) - (dirs ? 1 : 0), value: Math.round(err), text: `Steps from note to note land within ${semis(err)}${dirs ? `; ${dirs} step${dirs > 1 ? 's' : ''} went the wrong way` : ''}.` };
        sk.move.level = Math.max(0, sk.move.level);
    } else sk.move = { level: null, need: 'the check-up' };
    // Hold (long notes)
    if (notes.length >= 3) {
        // The same words and thresholds as the take's own "Steadiness" (words.js steadyWord), so one voice is not
        // "very steady" here and "wobbly" on the take.
        const it = median(notes.map((a) => a.result.pitch.inTuneS)), wobs = notes.map((a) => a.result.pitch.wobbleCents).filter((w) => w != null);
        const wob = wobs.length ? median(wobs) : null;
        sk.hold = { level: lvl(it, [10, 6, 3]), value: +it.toFixed(1), text: `Your long notes stay in tune for about ${it.toFixed(1)} s${wob != null ? `, and the pitch is ${wob <= 8 ? 'steady' : wob <= 18 ? 'a little wobbly' : 'wobbly'}` : ''}.` };
    } else sk.hold = { level: null, need: `${3 - notes.length} more Long Flight${3 - notes.length > 1 ? 's' : ''}` };
    // Breath (songs first, else long notes ended by the air)
    const ph = songs.flatMap((s) => s.result.phrases || []);
    if (ph.length >= 6) {
        const air = share(ph, (p) => p.outOfAir), clean = share(ph, (p) => p.clean);
        sk.breath = { level: lvl(1 - air, [0.95, 0.85, 0.7]), value: Math.round(100 * clean), text: `${Math.round(100 * (1 - air))} % of your song phrases had enough air to the end.` };
    } else if (notes.length >= 5) {
        const late = share(notes, (a) => a.result.pitch.lostCause === 'late');
        sk.breath = { level: lvl(1 - late, [0.9, 0.75, 0.55]), value: Math.round(100 * (1 - late)), text: `${Math.round(100 * (1 - late))} % of your long notes did not run out of air.` };
    } else sk.breath = { level: null, need: 'a song in Song Forest' };
    for (const k of Object.keys(sk)) if (sk[k].level != null) sk[k].word = LEVELS[sk[k].level];
    return { at: cu?.at || null, skills: sk, habits: habits(data, cu, notes, songs) };
}

// Repeated habits: a habit needs several notes that show it, never one bad take.
function habits(data, cu, notes, songs) {
    const out = [];
    const add = (id, title, evidence, tip, go) => out.push({ id, title, evidence, tip, go });
    const me = (cu?.match || []).filter((m) => m.cents != null).map((m) => m.cents);
    // Low or high only against a note the singer aimed at: a free flight (targetMidi null) has no
    // note to miss, so its distance from the nearest semitone says nothing about singing flat.
    const nc = notes.filter((a) => a.targetMidi !== null).map((a) => a.result.pitch.centsFromTarget).filter((c) => c != null && Math.abs(c) < 300);
    const all = [...me, ...nc];
    if (all.length >= 5) {
        const b = median(all), same = share(all, (c) => Math.sign(c) === Math.sign(b));
        if (Math.abs(b) >= 20 && same >= 0.65) add(b < 0 ? 'flat' : 'sharp', `You tend to sing a little ${b < 0 ? 'low (flat)' : 'high (sharp)'}`,
            `${Math.round(100 * same)} % of ${all.length} notes, by about ${Math.abs(Math.round(b))} cents`,
            b < 0 ? 'Think of the note as slightly higher and brighter; check it with the start note in Long Flight “One note”.' : 'Relax and let the note sit a little lower; listen back to a take.', 'note');
    }
    const tg = notes.filter((a) => a.targetMidi !== null && a.result.targetMidi != null && a.result.pitch.centsFromTarget != null && Math.abs(a.result.pitch.centsFromTarget) < 300);
    if (tg.length >= 8) {
        const mid = median(tg.map((a) => a.result.targetMidi));
        const hi = tg.filter((a) => a.result.targetMidi > mid).map((a) => a.result.pitch.centsFromTarget), lo = tg.filter((a) => a.result.targetMidi <= mid).map((a) => a.result.pitch.centsFromTarget);
        if (hi.length >= 3 && lo.length >= 3 && median(hi) - median(lo) <= -25) add('highflat', 'Your higher notes come out flat',
            `about ${Math.round(median(lo) - median(hi))} cents lower than your low notes`, 'Higher notes need a little more air and a lighter, brighter “ah”, not more push. Warm up with Slide first.', 'slide');
    }
    const sc = notes.filter((a) => a.result.pitch.startCents != null && a.result.pitch.centsFromTarget != null);
    if (sc.length >= 5 && share(sc, (a) => a.result.pitch.startCents - a.result.pitch.centsFromTarget <= -25) >= 0.5) add('scoop', 'You slide up into notes',
        'the first moment of a note starts below where it settles', 'Hear the note in your head before you sing, and start it gently right on the pitch.', 'note');
    const sg = notes.filter((a) => a.result.pitch.sagCents != null && Math.abs(a.result.pitch.sagCents) < 300);
    if (sg.length >= 5 && share(sg, (a) => a.result.pitch.sagCents <= -20) >= 0.45) add('sag', 'The pitch sinks at the end of long notes',
        `${Math.round(100 * share(sg, (a) => a.result.pitch.sagCents <= -20))} % of your long notes`, 'That is the air running low: end a little earlier, and train an even flow of air with Sailboat.', 'sail');
    const wb = notes.map((a) => a.result.pitch.wobbleCents).filter((x) => x != null);
    if (wb.length >= 5 && median(wb) > 25) add('wobble', 'The note wavers', `a typical wobble of ${Math.round(median(wb))} cents`, 'An even breath steadies the note: try Sailboat, then a Long Flight.', 'sail');
    const ie = (cu?.move || []).flatMap((m) => m.errs || []);
    const up = ie.filter((e) => e.want > 0), dn = ie.filter((e) => e.want < 0);
    if (up.length >= 2 && median(up.map((e) => e.err)) <= -30) add('under', 'Upward steps come out too small', `by about ${Math.abs(Math.round(median(up.map((e) => e.err))))} cents`, 'Aim a little higher on the way up; Five-note stairs in Long Flight trains exactly this.', 'note');
    if (dn.length >= 2 && median(dn.map((e) => e.err)) >= 30) add('over', 'Downward steps go too far', `by about ${Math.round(median(dn.map((e) => e.err)))} cents`, 'On the way down, keep the lower note light and “high” in your mind.', 'note');
    const ph = songs.flatMap((s) => s.result.phrases || []);
    if (ph.length >= 6 && share(ph, (p) => p.outOfAir) >= 0.25) add('air', 'Song phrases run out of air', `${Math.round(100 * share(ph, (p) => p.outOfAir))} % of ${ph.length} phrases`, 'Breathe at the branch before a long phrase, a little earlier and lower. Sailboat trains the slow out-breath.', 'sail');
    const pe = ph.filter((p) => p.endSagCents != null);
    if (pe.length >= 5 && share(pe, (p) => p.endSagCents <= -25) >= 0.4) add('phraseflat', 'Phrase endings go flat', `${Math.round(100 * share(pe, (p) => p.endSagCents <= -25))} % of the phrases`, 'Keep the last note of a phrase bright; take the breath before you need it.', 'song');
    return out;
}

// ---------------------------------------------------------------- body & voice map
// Which of your own body signals go with your better long notes? Notes are compared with notes on
// similar pitches (seconds in tune over the median of notes within 3 semitones), split in two for
// each signal, and a bootstrap says how sure the difference is. A pattern, not a cause: the map
// offers an experiment to test it.
function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
function compare(hi, lo, seed = 7) {
    const r = rng(seed), B = 400, d0 = median(hi) - median(lo);
    let same = 0;
    for (let b = 0; b < B; b++) {
        const pick = (a) => a.map(() => a[Math.floor(r() * a.length)]);
        if (Math.sign(median(pick(hi)) - median(pick(lo))) === Math.sign(d0)) same++;
    }
    return { d: d0, sure: same / B };
}
const FACTORS = [
    { id: 'depth', zone: 'chest', name: 'A deeper breath before the note', hi: 'deeper breath', lo: 'smaller breath', get: (a) => a.result.breath?.prepDepthX, exp: 'deep' },
    { id: 'hold', zone: 'chest', name: 'The chest stays up while you sing', hi: 'chest stays up', lo: 'chest falls quickly', get: (a) => (a.result.breath?.chestFallDuringX == null ? null : -a.result.breath.chestFallDuringX), exp: null },
    { id: 'calm', zone: 'heart', name: 'A calm-down before singing', hi: 'after a calm-down', lo: 'without', bool: true, exp: 'calm' },
    { id: 'pulse', zone: 'heart', name: 'A lower pulse before the note', hi: 'lower pulse', lo: 'higher pulse', get: (a) => (a.result.pulse?.before == null ? null : -a.result.pulse.before), exp: 'calm' },
    // From the camera before the note (att.vitals, kept since 2026-12-27): heart-rate variability
    // (RMSSD, higher = more relaxed) and skin activity (EDA spread over 20 s, lower = calmer).
    { id: 'hrv', zone: 'heart', name: 'A more relaxed heart rhythm before the note (HRV)', hi: 'higher HRV', lo: 'lower HRV', get: (a) => a.vitals?.rmssd ?? null, exp: 'calm', vital: 'a heart-rhythm (HRV) reading' },
    { id: 'eda', zone: 'skin', name: 'Calmer skin before the note (EDA)', hi: 'calmer skin', lo: 'more active skin', get: (a) => (a.vitals?.edaAct == null ? null : -a.vitals.edaAct), exp: 'calm', vital: 'a skin (EDA) reading' },
    { id: 'warm', zone: 'throat', name: 'Warmed up (3 notes or more sung that day)', hi: 'warmed up', lo: 'first notes of the day', bool: true, exp: null },
];
function bodyMap(data) {
    const notes = okNotes(data).filter((a) => a.result.pitch.inTuneS != null);
    const findings = [];
    if (notes.length < 8) return { need: 8 - notes.length, findings, n: notes.length };
    const allMed = median(notes.map((a) => a.result.pitch.inTuneS)) || 1;
    const score = new Map(notes.map((a) => {
        const near = notes.filter((b) => b.result.targetMidi != null && a.result.targetMidi != null && Math.abs(b.result.targetMidi - a.result.targetMidi) <= 3);
        const m = near.length >= 4 ? median(near.map((b) => b.result.pitch.inTuneS)) : allMed;
        return [a.id, a.result.pitch.inTuneS / Math.max(0.5, m)];
    }));
    const calmAt = (data.checks || []).filter((c) => ['calm', 'dandelion'].includes(c.kind)).map((c) => Date.parse(c.at));
    const dayCount = new Map();
    const sorted = [...notes].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    const warm = new Map(sorted.map((a) => { const d = new Date(a.createdAt).toDateString(), k = dayCount.get(d) || 0; dayCount.set(d, k + 1); return [a.id, k >= 3]; }));
    for (const f of FACTORS) {
        let hi, lo;
        if (f.id === 'calm') {
            const after = (a) => calmAt.some((t) => Date.parse(a.createdAt) - t > 0 && Date.parse(a.createdAt) - t < 20 * 60000);
            hi = notes.filter(after); lo = notes.filter((a) => !after(a));
        } else if (f.id === 'warm') { hi = notes.filter((a) => warm.get(a.id)); lo = notes.filter((a) => !warm.get(a.id)); }
        else {
            const v = notes.filter((a) => f.get(a) != null && Number.isFinite(f.get(a)));
            const m = median(v.map(f.get));
            hi = v.filter((a) => f.get(a) > m); lo = v.filter((a) => f.get(a) <= m);
        }
        const base = { id: f.id, zone: f.zone, name: f.name, hiName: f.hi, loName: f.lo, exp: f.exp, nHi: hi.length, nLo: lo.length };
        if (hi.length < 4 || lo.length < 4) {
            const text = f.vital ? `Needs 8 long notes with ${f.vital} from the camera (${hi.length + lo.length} so far).` : `Not enough notes yet (${hi.length} ${f.hi}, ${lo.length} ${f.lo}).`;
            findings.push({ ...base, verdict: 'unknown', text }); continue;
        }
        const c = compare(hi.map((a) => score.get(a.id)), lo.map((a) => score.get(a.id)));
        const sec = c.d * allMed;
        const verdict = c.sure >= 0.9 && Math.abs(sec) >= 0.5 ? (sec > 0 ? 'helps' : 'hurts') : c.sure >= 0.75 && Math.abs(sec) >= 0.3 ? (sec > 0 ? 'maybe' : 'maybe-not') : 'none';
        const text = verdict === 'none' ? `No clear link so far (${hi.length} vs ${lo.length} notes).`
            : `With ${f.hi}, your notes stayed in tune about ${Math.abs(sec).toFixed(1)} s ${sec > 0 ? 'longer' : 'shorter'} (${hi.length} vs ${lo.length} notes)${verdict.startsWith('maybe') ? ': maybe, not sure yet' : ''}.`;
        findings.push({ ...base, verdict, sec: +sec.toFixed(1), sure: c.sure, text });
    }
    // Experiments already run count more than patterns: they were set up to compare.
    const exps = (data.experiments || []).filter((e) => e.done && e.result).map((e) => ({ id: e.id, preset: e.preset, title: e.title, at: e.createdAt, result: e.result }));
    return { findings, n: notes.length, exps };
}

module.exports = { makeStaircase, heldNotes, scoreMatch, scoreMove, passport, bodyMap, median, fold, LEVELS, FACTORS, compare };
