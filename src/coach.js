'use strict';
// The personal vocal coach: a compact digest of the singer's numbers, a rule-based plan that
// works offline, an optional deeper look by Claude (same shape, asked in the main process), and
// a check of whether the last plan helped, measured on the metric that plan aimed at.

const { passport, bodyMap, median } = require('./profile');

const DAY = 86400000;
const EXERCISES = ['note', 'song', 'calm', 'dandelion', 'sail', 'slide', 'valley', 'checkup', 'belly'];
const EX_NAME = { note: 'Long Flight', song: 'Song Forest', calm: 'Kite', dandelion: 'Dandelion', sail: 'Sailboat', slide: 'Slide',
    valley: 'Bird Valley', checkup: 'Bird’s check-up', belly: 'Belly or chest?' };
const EXPERIMENTS = ['calm', 'belly', 'noscreen', 'ownvoice', 'none'];

const notesOf = (data) => (data.attempts || []).filter((a) => a.result?.ok && a.result.pitch);
const lastN = (xs, n) => xs.slice(-n);
const num = (v, d = 1) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(d));

// Each metric is measured from data before or after a date, so a plan can be checked later.
const METRICS = {
    hold: { name: 'time in tune on long notes', unit: 's', better: 'up', min: 0.5,
        get: (data, from = 0, to = Infinity) => { const n = lastN(notesOf(data).filter((a) => inside(a, from, to) && a.result.pitch.inTuneS != null), 5); return n.length >= 3 ? num(median(n.map((a) => a.result.pitch.inTuneS))) : null; } },
    pitch: { name: 'distance from the note', unit: 'cents', better: 'down', min: 6,
        get: (data, from = 0, to = Infinity) => { const n = lastN(notesOf(data).filter((a) => a.targetMidi !== null && inside(a, from, to) && a.result.pitch.centsFromTarget != null), 5); return n.length >= 3 ? num(median(n.map((a) => Math.abs(a.result.pitch.centsFromTarget))), 0) : null; } },
    wobble: { name: 'pitch wobble on long notes', unit: 'cents', better: 'down', min: 4,
        get: (data, from = 0, to = Infinity) => { const n = lastN(notesOf(data).filter((a) => inside(a, from, to) && a.result.pitch.wobbleCents != null), 5); return n.length >= 3 ? num(median(n.map((a) => a.result.pitch.wobbleCents)), 0) : null; } },
    match: { name: 'singing back a note you hear', unit: 'cents', better: 'down', min: 8,
        get: (data, from = 0, to = Infinity) => { const c = lastCheckup(data, from, to); const m = (c?.match || []).filter((x) => x.cents != null); return m.length >= 3 ? num(median(m.map((x) => Math.abs(x.cents))), 0) : null; } },
    hear: { name: 'smallest difference you hear', unit: 'cents', better: 'down', min: 8,
        get: (data, from = 0, to = Infinity) => num(lastCheckup(data, from, to)?.hear?.threshold, 0) },
    move: { name: 'steps from note to note', unit: 'cents', better: 'down', min: 10,
        get: (data, from = 0, to = Infinity) => { const e = (lastCheckup(data, from, to)?.move || []).flatMap((m) => m.errs || []); return e.length >= 3 ? num(median(e.map((x) => Math.abs(x.err))), 0) : null; } },
    breath: { name: 'phrases that ran out of air', unit: '%', better: 'down', min: 8,
        get: (data, from = 0, to = Infinity) => { const ph = lastN((data.songs || []).filter((s) => s.result?.ok && inside(s, from, to)), 4).flatMap((s) => s.result.phrases || []); return ph.length >= 6 ? Math.round(100 * ph.filter((p) => p.outOfAir).length / ph.length) : null; } },
};
function when(x) { return Date.parse(x.at || x.createdAt || x.startedAt || 0) || 0; }
function inside(x, from, to) { const t = when(x); return t >= from && t < to; }
function lastCheckup(data, from, to) { return (data.checkups || []).filter((c) => inside(c, from, to)).at(-1) || null; }

/** Did the last plan help? entry: a stored data.coach item. Its metric before the plan vs after it. */
function review(data, entry, now = Date.now()) {
    const metric = entry?.plan?.focus?.metric;
    if (!metric || !METRICS[metric]) return null;
    const M = METRICS[metric], at = Date.parse(entry.at);
    const before = entry.baseline ?? M.get(data, 0, at), after = M.get(data, at, now + 1);
    const days = Math.max(0, Math.round((now - at) / DAY));
    const since = notesOf(data).filter((a) => when(a) >= at).length + (data.songs || []).filter((s) => when(s) >= at).length
        + (data.checks || []).filter((c) => when(c) >= at).length + (data.checkups || []).filter((c) => when(c) >= at).length;
    const base = { metric, name: M.name, unit: M.unit, before, after, days, since };
    if (before == null || after == null) return { ...base, verdict: 'too-early' };
    const d = M.better === 'up' ? after - before : before - after;
    return { ...base, change: num(after - before), verdict: d >= M.min ? 'better' : d <= -M.min ? 'worse' : 'same' };
}

/** Only numbers and short labels: no audio, no video, no name, no free text typed by the singer. */
function digest(data, now = Date.now()) {
    const pp = passport(data), map = bodyMap(data), from14 = now - 14 * DAY;
    const days = new Set([...notesOf(data), ...(data.songs || []), ...(data.checks || []), ...(data.checkups || [])]
        .filter((x) => when(x) >= from14).map((x) => new Date(when(x)).toDateString()));
    const recent = notesOf(data).filter((a) => when(a) >= from14);
    const allT = [...notesOf(data), ...(data.songs || []), ...(data.checks || []), ...(data.checkups || [])].map(when).filter((t) => t > 0);
    const firstAt = allT.length ? Math.min(...allT) : null;
    const games = {};
    for (const c of (data.checks || []).filter((x) => when(x) >= from14)) {
        const g = games[c.kind] || (games[c.kind] = { times: 0, stars: [] });
        g.times++; if (c.stars != null) g.stars.push(c.stars);
    }
    for (const g of Object.values(games)) { g.medianStars = g.stars.length ? median(g.stars) : null; delete g.stars; }
    const metrics = {};
    for (const [k, M] of Object.entries(METRICS)) metrics[k] = { name: M.name, unit: M.unit, better: M.better, now: M.get(data) };
    const last = (data.coach || []).at(-1) || null;
    return {
        today: new Date(now).toISOString().slice(0, 10),
        practice: { daysLast14: days.size, daysSinceFirst: firstAt ? Math.floor((now - firstAt) / DAY) : 0, longNotesLast14: recent.length, longNotesAll: notesOf(data).length,
            songsAll: (data.songs || []).filter((s) => s.result?.ok).length, checkups: (data.checkups || []).length, games },
        skills: Object.fromEntries(Object.entries(pp.skills).map(([k, s]) => [k, s.level == null ? { level: null, missing: s.need } : { level: s.level, word: s.word, value: s.value ?? null }])),
        habits: pp.habits.map((h) => ({ id: h.id, title: h.title, evidence: h.evidence })),
        bodyMap: map.need ? { notesNeeded: map.need } : { findings: map.findings.map((f) => ({ id: f.id, factor: f.name, verdict: f.verdict, seconds: f.sec ?? null, notes: [f.nHi, f.nLo] })) },
        experiments: (map.exps || []).map((e) => ({ preset: e.preset, title: e.title, result: e.result })).slice(-4),
        metrics,
        lastPlan: last ? { at: last.at, focus: last.plan.focus, way: last.plan.way ?? 0, review: review(data, last, now) } : null,
        exercises: EXERCISES.map((k) => ({ id: k, name: EX_NAME[k] })),
    };
}

// What to practise for each habit and each skill, and which metric shows whether it worked.
const FOR_HABIT = {
    flat: ['pitch', 'Your notes sit a little low. Hearing the start note first and aiming slightly higher usually fixes it.'],
    sharp: ['pitch', 'Your notes sit a little high. A softer, more relaxed start often brings them down.'],
    highflat: ['pitch', 'High notes drop below the target; lighter, smaller steps up help.'],
    scoop: ['pitch', 'Notes start below and slide up. Think the note before you sing and start right on it.'],
    sag: ['hold', 'Long notes sink as the air runs low. Even, slow air keeps them up.'],
    wobble: ['wobble', 'The pitch wavers. A steady flow of air steadies the note.'],
    under: ['move', 'Steps between notes come out too small. Big, clear leaps train the distance.'],
    over: ['move', 'Steps between notes come out too big. Smaller, careful steps help.'],
    air: ['breath', 'Phrases run out of air. A calm breath before each phrase and slower air help.'],
    phraseflat: ['breath', 'Phrase endings go flat as the air runs out.'],
};
const FOR_SKILL = {
    hear: ['hear', 'Hearing small differences is the base for everything else.'],
    match: ['match', 'Singing back a heard note is the core skill; short, clear targets train it.'],
    move: ['move', 'Steps from note to note are where songs go wrong; Bird Valley trains them one by one.'],
    hold: ['hold', 'Longer in-tune notes come from steady air.'],
    breath: ['breath', 'Breath decides how long a phrase lasts.'],
};
// Each focus has several ways to work on it. When a plan did not move its number, the next plan
// tries the next way instead of repeating the same exercises; when it worked, it keeps the way.
const WAYS = {
    pitch: [
        { ex: ['note', 'slide', 'valley'], how: 'Listen to the start note, hum it inside, then start right on it.' },
        { ex: ['valley', 'checkup', 'note'], how: 'Short, clear targets: hear the notes, then fly them one by one.' },
        { ex: ['calm', 'note', 'song'], how: 'Tension pulls notes off: calm down first, then sing softly on the note.' },
    ],
    hold: [
        { ex: ['note', 'sail', 'valley'], how: 'One calm breath, then let the air out slowly and evenly.' },
        { ex: ['sail', 'dandelion', 'note'], how: 'Train the steady air on its own first (an even “sss”), then put the note on it.' },
        { ex: ['calm', 'note', 'song'], how: 'A slower body gives a longer note: calm down first, then sing.' },
    ],
    wobble: [
        { ex: ['sail', 'note', 'slide'], how: 'Keep the air flowing like the even hiss; the pitch follows the air.' },
        { ex: ['slide', 'note', 'calm'], how: 'Gentle glides loosen the voice so it can settle on one note.' },
    ],
    move: [
        { ex: ['valley', 'slide', 'checkup'], how: 'Hear the step first, then jump to the new note in one go.' },
        { ex: ['checkup', 'valley', 'song'], how: 'Think of the two notes as a tiny tune, then sing it.' },
    ],
    match: [
        { ex: ['valley', 'note', 'checkup'], how: 'Hear the note, wait a moment, then sing it back.' },
        { ex: ['note', 'valley', 'slide'], how: 'Slide gently into the note and stop where it feels right; your own voice as the start note helps.' },
    ],
    hear: [
        { ex: ['checkup', 'valley', 'note'], how: 'Listen to whether the second note goes up or down before you answer.' },
        { ex: ['valley', 'note', 'checkup'], how: 'Close your eyes for a moment while the notes play.' },
    ],
    breath: [
        { ex: ['sail', 'dandelion', 'song'], how: 'Breathe in through the nose before each phrase, then let the air out slowly.' },
        { ex: ['calm', 'song', 'sail'], how: 'Slow breathing first gives longer phrases; plan where you will breathe in the song.' },
    ],
};
const WARM = ['dandelion', 'slide'];

/** The rule-based plan: the same shape Claude returns, so the page shows both the same way. */
function offlineCoach(dg) {
    const habit = dg.habits.find((h) => FOR_HABIT[h.id]);
    const skills = Object.entries(dg.skills).filter(([, s]) => s.level != null).sort((a, b) => a[1].level - b[1].level);
    const first = !dg.practice.longNotesAll && !dg.practice.checkups;
    let [metric, why] = first ? ['hold', 'First Jazzper needs a few notes from you: the check-up and three Long Flights fill in your passport.']
        : habit ? FOR_HABIT[habit.id] : skills.length ? FOR_SKILL[skills[0][0]] : ['hold', 'The check-up maps hearing, matching and moving between notes.'];
    // What the last plan tells us.
    const last = dg.lastPlan, r = last?.review;
    let way = 0, summary;
    if (last && r && METRICS[last.focus?.metric]) {
        const lm = last.focus.metric, lw = last.way ?? 0, n = WAYS[lm].length;
        if (r.verdict === 'too-early' && r.since < 4) { metric = lm; way = lw; why = last.focus.reason || why; summary = `Keep going with this plan: a few more tries and Jazzper can tell whether it helps your ${METRICS[lm].name}.`; }
        else if (r.verdict === 'better') {
            if (metric === lm || !habit) { metric = lm; way = lw; summary = `It works: your ${METRICS[lm].name} went ${r.before} → ${r.after} ${r.unit}. Same way, a little further.`; }
            else summary = `Your ${METRICS[lm].name} got better (${r.before} → ${r.after} ${r.unit}). Next: ${METRICS[metric].name}.`;
        } else if (r.verdict === 'same' || r.verdict === 'worse') {
            metric = lm; way = (lw + 1) % n;
            summary = `The last way did not move your ${METRICS[lm].name} yet (${r.before} → ${r.after} ${r.unit}). Let’s try another way.`;
        }
    }
    if (first) summary = 'Welcome! Let’s find out how your voice works today.';
    const w = WAYS[metric][way] || WAYS[metric][0];
    let ex = first ? ['checkup', 'note', 'valley'] : [...w.ex];
    if (!first && dg.metrics[metric]?.now == null && !ex.includes('checkup') && ['match', 'hear', 'move'].includes(metric)) ex = ['checkup', ...ex].slice(0, 3);
    // What the body map says works for this singer goes into the plan.
    const fs = dg.bodyMap.findings || [], has = (id, v) => fs.some((f) => f.id === id && f.verdict === v);
    const calmHelps = ['calm', 'pulse', 'hrv', 'eda'].some((id) => has(id, 'helps'));
    const deepHelps = has('depth', 'helps'), warmHelps = has('warm', 'helps');
    const cue = (base) => [base, deepHelps ? 'Your notes go longer after a deeper breath: take one first.' : ''].filter(Boolean).join(' ');
    const mins = (e, m) => (e === 'checkup' ? 4 : e === 'calm' ? 3 : m);
    const warm = calmHelps && !ex.includes('calm') ? 'calm' : WARM.find((x) => !ex.includes(x)) || 'slide';
    const warmHow = warm === 'calm' ? 'Your notes go better when you are calm: the Kite first.' : warmHelps ? 'Your notes get better once the voice is warm: never skip this.' : 'Easy start: let the voice and the breath wake up.';
    const warm2 = ['slide', 'dandelion', 'sail'].find((x) => x !== (ex[1] || ex[0]) && x !== warm) || 'slide';
    // Few practice days lately: fewer, shorter sessions are easier to keep.
    const light = !first && dg.practice.daysLast14 < 3 && dg.practice.daysSinceFirst >= 14; // not for someone who just started
    const long = light ? 5 : 8;
    let sessions = [
        { title: 'Warm up and aim', exercises: [{ exercise: warm, minutes: mins(warm, 2), how: warmHow }, { exercise: ex[0], minutes: mins(ex[0], long), how: first ? why : cue(w.how) }] },
        { title: 'Main practice', exercises: [{ exercise: warm2, minutes: 2, how: warm2 === 'slide' ? 'Glide over the hills to warm the range.' : warm2 === 'sail' ? 'An even “sss” to wake up the air.' : 'One long, slow blow to settle the breath.' }, { exercise: ex[1] || ex[0], minutes: mins(ex[1] || ex[0], long), how: 'Slow and calm beats many tries.' }] },
        { title: 'Put it together', exercises: [{ exercise: ex[2] || ex[0], minutes: mins(ex[2] || ex[0], 6), how: 'Use what you practised.' }, { exercise: dg.practice.songsAll ? 'song' : 'note', minutes: 6, how: 'Finish with something you enjoy.' }] },
    ];
    for (const s of sessions) s.exercises = s.exercises.filter((x, i, a) => a.findIndex((y) => y.exercise === x.exercise) === i);
    if (light) { sessions = sessions.slice(0, 2); summary = `${summary ? summary + ' ' : ''}Short sessions, more often: two of about ten minutes this week.`; }
    const patterns = [
        ...dg.habits.slice(0, 3).map((h) => ({ title: h.title, evidence: h.evidence, why: FOR_HABIT[h.id]?.[1] || '' })),
        ...fs.filter((f) => ['helps', 'hurts'].includes(f.verdict)).slice(0, 2)
            .map((f) => ({ title: `${f.factor}: ${f.verdict === 'helps' ? 'goes with better notes' : 'goes with shorter notes'}`, evidence: `${f.notes[0]} vs ${f.notes[1]} notes, ${Math.abs(f.seconds)} s difference`, why: 'A pattern in your own notes, not proven cause.' })),
    ];
    const unsure = fs.find((f) => f.verdict?.startsWith('maybe'));
    const done = new Set(dg.experiments.map((e) => e.preset));
    const expPreset = unsure && ['calm', 'pulse', 'hrv', 'eda'].includes(unsure.id) && !done.has('calm') ? 'calm' : !done.has('belly') ? 'belly' : 'none';
    return {
        summary: summary || `Focus for the next sessions: ${METRICS[metric].name}.`,
        patterns,
        focus: { metric, reason: why },
        way,
        sessions,
        review: reviewText(r),
        experiment: { preset: expPreset, why: expPreset === 'none' ? '' : expPreset === 'calm' ? 'Your notes may change when you are calmer; an A/B test with a calm-down shows if it really helps you.' : 'The camera sees belly and chest breathing; an A/B test shows which one goes with your longer notes.' },
    };
}
function reviewText(r) {
    if (!r) return '';
    if (r.verdict === 'too-early') return `Last plan (${r.name}): not enough new practice yet to tell (${r.since} ${r.since === 1 ? 'try' : 'tries'} since).`;
    const ch = `${r.before} → ${r.after} ${r.unit}`;
    return r.verdict === 'better' ? `Last plan helped: ${r.name} ${ch}.` : r.verdict === 'worse' ? `Last plan did not help yet: ${r.name} ${ch}. Let’s try another way.` : `Last plan: ${r.name} stayed about the same (${ch}).`;
}

// The schema Claude must follow: every object closed, every key listed.
const str = { type: 'string' };
const PLAN_SCHEMA = {
    type: 'object', additionalProperties: false, required: ['summary', 'patterns', 'focus', 'sessions', 'review', 'experiment'],
    properties: {
        summary: str,
        patterns: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['title', 'evidence', 'why'], properties: { title: str, evidence: str, why: str } } },
        focus: { type: 'object', additionalProperties: false, required: ['metric', 'reason'], properties: { metric: { type: 'string', enum: Object.keys(METRICS) }, reason: str } },
        sessions: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['title', 'exercises'], properties: { title: str,
            exercises: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['exercise', 'minutes', 'how'], properties: { exercise: { type: 'string', enum: EXERCISES }, minutes: { type: 'integer' }, how: str } } } } } },
        review: str,
        experiment: { type: 'object', additionalProperties: false, required: ['preset', 'why'], properties: { preset: { type: 'string', enum: EXPERIMENTS }, why: str } },
    },
};

/** Checks and trims a plan from Claude (or anywhere): unknown values are dropped, lengths capped. */
function cleanPlan(p) {
    if (!p || typeof p !== 'object') return null;
    const s = (v, n = 400) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
    const sessions = (Array.isArray(p.sessions) ? p.sessions : []).slice(0, 5).map((x) => ({
        title: s(x?.title, 80) || 'Session',
        exercises: (Array.isArray(x?.exercises) ? x.exercises : []).filter((e) => EXERCISES.includes(e?.exercise)).slice(0, 4)
            .map((e) => ({ exercise: e.exercise, minutes: Math.max(1, Math.min(20, Math.round(+e.minutes || 5))), how: s(e.how, 240) })),
    })).filter((x) => x.exercises.length);
    const metric = METRICS[p.focus?.metric] ? p.focus.metric : null;
    if (!sessions.length || !metric) return null;
    return {
        summary: s(p.summary, 500),
        patterns: (Array.isArray(p.patterns) ? p.patterns : []).slice(0, 5).map((x) => ({ title: s(x?.title, 100), evidence: s(x?.evidence, 240), why: s(x?.why, 300) })).filter((x) => x.title),
        focus: { metric, reason: s(p.focus.reason, 300) },
        sessions,
        review: s(p.review, 400),
        experiment: { preset: EXPERIMENTS.includes(p.experiment?.preset) ? p.experiment.preset : 'none', why: s(p.experiment?.why, 300) },
    };
}

// ---- helpers for showing a plan at a glance (no DOM)
/** The first sentence of a model text. A full stop inside a number (1.9 s) is not an end. */
function firstSentence(t) {
    const s = String(t || '').trim(), m = s.match(/^[\s\S]*?[.!?…](?=\s|$)/);
    return m ? m[0] : s;
}
/** The number that matters in a short text, with its unit, never cut: "1.9 seconds", "0 cents", "40%". */
function keyNumber(t) {
    const m = String(t || '').match(/[−-]?\d+(?:[.,]\d+)?(?:\s*(?:→|->|to)\s*[−-]?\d+(?:[.,]\d+)?)?\s*(?:%|cents?\b|seconds?\b|s\b|min(?:utes?)?\b|tries\b|times\b|days?\b|notes?\b|phrases?\b|bpm\b)?/);
    return m ? m[0].trim() : '';
}
/** A short model name: "models/Qwen3-4B-Instruct-2507-Q4_K_M.gguf" → "Qwen3-4B"; Claude models → "Claude". */
function shortModel(m) {
    const s = String(m || '').split(/[\\/]/).pop().replace(/\.gguf$/i, '');
    if (!s || s === 'test') return '';
    if (/claude/i.test(s)) return 'Claude';
    const parts = [];
    for (const x of s.split(/[-_]/)) { if (/^(instruct|chat|it|q\d.*|f16|bf16|\d{4}|gguf|k|m|s)$/i.test(x) || (parts.length && /^v?\d+$/.test(x))) break; parts.push(x); }
    return (parts.join('-') || s).slice(0, 24);
}
/** The metric over time: its value after each of the last records, equal neighbours merged. */
function trail(data, metric, n = 12) {
    const M = METRICS[metric];
    if (!M) return [];
    const ts = [...new Set([...notesOf(data), ...(data.songs || []), ...(data.checkups || [])].map(when).filter((t) => t > 0))].sort((a, b) => a - b).slice(-40);
    const out = [];
    for (const t of ts) { const v = M.get(data, 0, t + 1); if (v != null && v !== out.at(-1)) out.push(v); }
    return out.slice(-n);
}

const SYSTEM = `You are the vocal coach inside Jazzper, a singing practice app. The singer sees your answer on the "My voice" page.
You get a digest of their practice: skill levels from a check-up (hear, match, move, hold, breath; levels 0-3 = just starting, getting there, good, very good), repeated habits the app found, a body and voice map (links between breathing, calm, pulse, warm-up and how long notes stay in tune), finished A/B experiments, metrics, and the last plan with a measured review of whether it helped.
Write a short, warm, concrete plan in plain English for someone who is not a musician.
- Use only the numbers in the digest. Never invent measurements. If data is missing, say what to do to get it.
- Find the one or two patterns that matter most and explain in one sentence why they happen.
- The map shows patterns, not causes. When a link is unsure, suggest the A/B experiment that would test it.
- If the last plan has a review, say honestly whether it helped and adjust: keep what worked, change what did not.
- Plan 3 to 5 sessions of about 10 to 15 minutes, using only the exercise ids listed in the digest. In "how", give one practical cue the singer can feel or hear, not a score.
- Pick the focus metric that best shows progress on your main advice.
- Breath depth is how many times deeper than a quiet breath (for example 1.4×), never seconds. A measured 0 means "no data": never report it.
- Describe exercises as they are: Kite is slow breathing along a path (in, then a longer out, no breath hold); Dandelion is blown and Sailboat is a long "sss" hiss, neither is sung.
- No medical claims. Kind and encouraging, never vague. Keep every text field to one or two sentences.`;

module.exports = { digest, offlineCoach, review, reviewText, cleanPlan, firstSentence, keyNumber, shortModel, trail, METRICS, EXERCISES, EX_NAME, EXPERIMENTS, PLAN_SCHEMA, SYSTEM };
