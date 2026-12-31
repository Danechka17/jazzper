'use strict';
// The verifier: every number and claim in the advice is checked against what the tools returned.
// A plan that fails is sent back once with the list of problems; if it fails again the coach falls
// back to Jazzper's own rule-based plan. The small local model never gets the last word.

const { EXERCISES, EX_NAME, METRICS } = require('../coach');

const TEXT_FIELDS = (p) => [
    ['summary', p.summary], ['review', p.review], ['focus.reason', p.focus?.reason], ['experiment.why', p.experiment?.why],
    ...(p.patterns || []).flatMap((x, i) => [[`patterns[${i}].title`, x.title], [`patterns[${i}].evidence`, x.evidence], [`patterns[${i}].why`, x.why]]),
    ...(p.sessions || []).flatMap((s, i) => [[`sessions[${i}].title`, s.title], ...(s.exercises || []).map((e, j) => [`sessions[${i}].exercises[${j}].how`, e.how])]),
];

const SKILL_UNIT = { hear: 'cents', match: 'cents', move: 'cents', hold: 's' };
/** Numbers by unit, read from the key that holds them: cents and seconds (v2 unit check). */
function unitNumbers(results, { strings = true } = {}) {
    const out = { cents: [], seconds: [] };
    const walk = (v, key = '') => {
        if (typeof v === 'string') { if (!strings) return; // the app's own text: "high notes 35 cents flat", "holds 4.2 s"
            for (const m of v.matchAll(/(-?\d+(?:\.\d+)?)\s*(cents?|¢|s\b|sec|seconds?)/gi)) (/^c|¢/i.test(m[2]) ? out.cents : out.seconds).push(+m[1]);
        } else if (typeof v === 'number' && Number.isFinite(v)) {
            if (/cents|wobble/i.test(key)) out.cents.push(v);
            if (/(?:S|Sec|sec|seconds)$/.test(key) || /^(?:inTuneS|phraseS|prepS|durS|medianSec|medianInTuneS)$/.test(key)) out.seconds.push(v);
        } else if (Array.isArray(v)) v.forEach((x) => walk(x, key));
        else if (v && typeof v === 'object') {
            // An object that names its unit ({ unit: 'cents', now, before, after, change }), or a skill whose unit is known.
            const unit = typeof v.unit === 'string' ? v.unit : SKILL_UNIT[key] || null;
            const bucket = unit && /cent/i.test(unit) ? out.cents : unit === 's' ? out.seconds : null;
            for (const [k, x] of Object.entries(v)) {
                if (bucket && typeof x === 'number' && Number.isFinite(x)) bucket.push(x);
                walk(x, k);
            }
        }
    };
    results.forEach((r) => walk(r));
    return out;
}

/** Every number that appears in the tool results (a Set), including each percent form of a 0..1 share. */
function dataNumbers(results, { keys = false } = {}) {
    const out = [];
    const walk = (v) => {
        if (typeof v === 'number' && Number.isFinite(v)) out.push(v);
        else if (Array.isArray(v)) v.forEach(walk);
        else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (keys) for (const m of k.matchAll(/\d+/g)) out.push(+m[0]); walk(x); } // "longNotesLast14": the 14 is data too
        else if (typeof v === 'string') for (const m of v.matchAll(/\d+(?:\.\d+)?/g)) out.push(+m[0]);
    };
    results.forEach(walk);
    return [...new Set(out.map((x) => +x.toFixed(4)))];
}

function known(x, decimals, vals) {
    const tol = decimals ? 0.5 * 10 ** -decimals + 1e-9 : 0.5 + 1e-9;
    const near = (a) => Math.abs(a - x) <= tol;
    if (vals.some((a) => near(a) || (a > 0 && a <= 1 && near(a * 100)))) return true;
    if (vals.length <= 120) for (let i = 0; i < vals.length; i++) for (let j = i + 1; j < vals.length; j++) if (near(Math.abs(vals[i] - vals[j]))) return true; // a change between two shown numbers
    return false;
}

const MIN_UNIT = /^\s*(?:-|–)?\s*(?:min\b|mins\b|minutes?\b)/i;
const SPELLED = /\b(?:one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty|thirty|forty|fifty|hundred)\s+(?:cents?|seconds?|percent|times|days|sessions?)\b/i;
const FIRST = /\b(?:I|I'm|I’ll|I'll|I've|I’ve|my|we|we'll|let me)\b/;
const SPAN = /\b(?:weeks?|months?|years?)\b/i;

/**
 * results: the tool results the model saw. context: { hasLastPlan, verdict } from the digest.
 * Returns { ok, problems: [{ field, kind, detail }] }.
 */
// Breath depth is a ratio to your quiet breath, never seconds ("a deeper breath (1.9 seconds)" was seen live).
const DEPTH_SECONDS = /\b(?:depth|deep(?:er|est)?)\b[^.;]{0,60}?\b\d+(?:[.,]\d+)?\s*(?:s|secs?|seconds?)\b/i;
// A measured zero ("wobble at 0 cents") is almost always a missing value, not a perfect result.
const ZERO_READING = /(?<![\d.])0(?:[.,]0+)?\s*(?:cents?|¢|seconds?|secs?|s)\b/i;
// What each exercise really asks for: an instruction it does not have confuses the singer.
const EX_FORBID = {
    calm: { re: /\bhold(?:ing)?\b[^.]{0,30}\b(?:breath|seconds?|s)\b|\bhold for\b/i, why: 'the kite path has no breath hold: slow in, longer out' },
    dandelion: { re: /\bsing(?:ing)?\b/i, why: 'the dandelion is blown, not sung' },
    sail: { re: /\bsing(?:ing)?\b/i, why: 'the sailboat is a long "sss" hiss, not singing' },
};
function verifyPlan(plan, results, context = {}, { strict = true, level = strict ? 3 : 1 } = {}) {
    const v3 = level >= 3;
    const problems = [];
    const add = (field, kind, detail) => problems.push({ field, kind, detail });
    if (!plan || typeof plan !== 'object') return { ok: false, problems: [{ field: 'plan', kind: 'shape', detail: 'not an object' }] };
    let vals = dataNumbers(results, { keys: v3 });
    if (strict) vals = [...new Set([...vals, ...vals.map(Math.abs)])]; // "39 cents low" is how a stored -39 is said
    const names = Object.values(EX_NAME);
    const days = new Set(results.flatMap((r) => JSON.stringify(r).match(/\d{4}-\d{2}-\d{2}/g) || []));
    const units = level >= 2 ? unitNumbers(results, { strings: v3 }) : null;
    const hasWeeks = strict && results.some((r) => r && r.thisWeek && r.lastWeek); // "this week" / "last week" is what that tool returns
    const QUOTED = /"[^"]{1,80}"|“[^”]{1,80}”|‘[^’]{1,80}’|(?<!\w)'(?:[^']|'(?=\w)){1,80}'(?!\w)/g; // a lyric or a phrase to sing, not the coach speaking
    for (const [field, raw] of TEXT_FIELDS(plan)) {
        if (typeof raw !== 'string' || !raw) continue;
        let text = raw.replace(/\d{4}-\d{2}-\d{2}/g, (d) => { if (!days.has(d)) add(field, 'date', d); return ' '; });
        for (const n of names) text = text.split(n).join(' '); // exercise names may hold no digits, but keep text clean
        for (const m of text.matchAll(/(\d+(?:[.,]\d+)?)/g)) {
            const s = m[1].replace(',', '.'), x = +s, dec = (s.split('.')[1] || '').length;
            const after = text.slice(m.index + m[1].length, m.index + m[1].length + 14);
            if (/^sessions\[\d+\]\.title$/.test(field) && Number.isInteger(x) && x >= 1 && x <= 5) continue; // "Session 2"
            if (MIN_UNIT.test(after) && x >= 1 && x <= 20) continue; // minutes of practice are the plan's own
            // v3: inside an exercise's how-to, a duration or a count is an instruction ("hold 10 seconds, 3 times"), not a measurement.
            if (v3 && /\.how$/.test(field) && x > 0 && x <= 60 && /^\s*(?:s\b|secs?\b|seconds?\b|breaths?\b|times\b|rounds?\b|counts?\b|beats?\b|notes?\b|phrases?\b|tries\b)/i.test(after)) continue;
            if (/^\s*(?:sessions?|times|rounds?|tries)\b/i.test(after) && x >= 1 && x <= 5 && !/^\s*times\b/i.test(after)) continue; // "3 sessions" is the plan's own
            if (!known(x, dec, vals)) add(field, 'number', m[1]);
            else if (units) { // v2: the number exists, but does it exist in this unit? ("58 cents" when 58 is a note number)
                const tail = after.toLowerCase();
                const unit = /^\s*(?:cents?|¢)\b/.test(tail) ? 'cents' : /^\s*(?:s|sec|secs|seconds?)\b/.test(tail) ? 'seconds' : null;
                if (unit && units[unit].length && !known(x, dec, units[unit].map(Math.abs))) add(field, 'wrong-unit', `${m[1]} ${unit}`);
            }
        }
        const spelledText = v3 ? raw.replace(/\b(?:one|two|three|four|five)\s+sessions?\b/gi, ' ') : raw; // v3: "two sessions" is the plan's own count, like "2 sessions"
        if (SPELLED.test(spelledText)) add(field, 'spelled-number', spelledText.match(SPELLED)[0]);
        const spanText = hasWeeks ? raw.replace(/\b(?:this|last|past|previous|next) week\b/gi, ' ') : raw;
        if (SPAN.test(spanText)) add(field, 'time-span', spanText.match(SPAN)[0]);
        const voice = strict ? raw.replace(QUOTED, ' ') : raw;
        if (FIRST.test(voice)) add(field, 'first-person', voice.match(FIRST)[0]);
    }
    // v3: meaning checks. A number can come from the data and still be said wrong.
    if (v3) for (const [field, raw] of TEXT_FIELDS(plan)) {
        if (typeof raw !== 'string' || !raw) continue;
        const dm = raw.match(DEPTH_SECONDS);
        if (dm) add(field, 'unit-meaning', dm[0]);
        if (!/\.how$/.test(field)) { const z = raw.match(ZERO_READING); if (z) add(field, 'zero-reading', z[0]); }
    }
    if (v3) for (const [i, s] of (plan.sessions || []).entries()) for (const [j, e] of (s.exercises || []).entries()) {
        // "no singing", "instead of singing": saying what the exercise is not is fine.
        const rule = EX_FORBID[e.exercise], how = String(e.how || '').replace(/\b(?:no|not|without|instead of|rather than|don['’]t|do not)\s+(?:\w+\s+)?(?:sing(?:ing)?|hold(?:ing)?)\b/gi, ' ');
        if (rule && rule.re.test(how)) add(`sessions[${i}].exercises[${j}].how`, 'exercise-mismatch', `${EX_NAME[e.exercise]}: ${rule.why}`);
    }
    for (const [i, s] of (plan.sessions || []).entries()) for (const [j, e] of (s.exercises || []).entries()) {
        if (!EXERCISES.includes(e.exercise)) add(`sessions[${i}].exercises[${j}]`, 'exercise', String(e.exercise));
        if (!(e.minutes >= 1 && e.minutes <= 20)) add(`sessions[${i}].exercises[${j}]`, 'minutes', String(e.minutes));
    }
    if (!METRICS[plan.focus?.metric]) add('focus.metric', 'metric', String(plan.focus?.metric));
    const n = (plan.sessions || []).length;
    if (n < 3 || n > 5) add('sessions', 'count', `${n} sessions, 3 to 5 wanted`);
    // The last plan: no review of a plan that does not exist, and no flipped verdict.
    const rv = String(plan.review || '') + ' ' + String(plan.summary || '');
    const lastPlanWords = /\b(?:last|previous|earlier|prior|past) plan\b/i;
    // "No prior plan to reference" is honest: only a claim about one counts.
    const claims = rv.replace(/\b(?:no|not any|without (?:a|an)?|there (?:is|was) no|there isn't (?:a|an)?|this is (?:your|the) first)\s+(?:\w+\s+){0,2}plan\b[^.]*/gi, ' ');
    if (!context.hasLastPlan && lastPlanWords.test(claims)) add(lastPlanWords.test(String(plan.review || '')) ? 'review' : 'summary', 'no-last-plan', 'speaks about a last plan that does not exist');
    if (context.verdict === 'better' && /\b(?:did not|didn't|has not|hasn't|not) (?:help|improve|move)|\bworse\b/i.test(rv)) add('review', 'verdict-flipped', 'the last plan helped');
    if ((context.verdict === 'worse' || context.verdict === 'same') && /\b(?:has helped|helped|worked|works|improved)\b/i.test(rv) && !/\bnot\b|n't/i.test(rv)) add('review', 'verdict-flipped', `the last plan did not help (${context.verdict})`);
    return { ok: problems.length === 0, problems };
}

const describe = (problems) => problems.slice(0, 8).map((p) => `- ${p.field}: ${p.kind} (${p.detail})`).join('\n');

// v2 repair notes: the words that failed, quoted from the plan, and what to do instead.
const FIX = {
    number: (d) => `the number ${d} is not in the tool results: use a number exactly as a tool gave it, or leave the number out`,
    'wrong-unit': (d) => `"${d}" is not a measurement in that unit: check which field the number came from (a note number is not cents)`,
    'spelled-number': (d) => `"${d}": write numbers as digits, taken from the tool results`,
    date: (d) => `the date ${d} is not in the data: leave it out`,
    'time-span': (d) => `"${d}": the data shows no such time span; say "recently" or leave it out`,
    'first-person': (d) => `"${d}": speak to the singer as "you"; never "I", "we" or "my"`,
    'no-last-plan': () => 'there was no earlier plan: leave "review" empty and do not mention a last or previous plan',
    'verdict-flipped': (d) => `the review contradicts the measured verdict (${d})`,
    'unit-meaning': (d) => `"${d}": breath depth is how many times deeper than a quiet breath (×), never seconds; use the depth number from the tools or say "deeper" without a number`,
    'zero-reading': (d) => `"${d}": a zero is a missing measurement, not a perfect one; leave that number out`,
    'exercise-mismatch': (d) => `${d}; describe only what the exercise really asks for`,
    count: (d) => `${d}`, exercise: (d) => `unknown exercise "${d}": use only the listed ids`, minutes: (d) => `minutes ${d}: use 2 to 8`, metric: (d) => `unknown focus metric "${d}"`,
    shape: () => 'the answer was not valid plan JSON',
};
function explain(problems, plan) {
    const fieldText = (f) => { try { return f.split('.').reduce((o, k) => { const m = k.match(/^(\w+)\[(\d+)\]$/); return m ? o?.[m[1]]?.[+m[2]] : o?.[k]; }, plan); } catch { return null; } };
    return problems.slice(0, 8).map((p) => {
        const t = fieldText(p.field);
        return `- In ${p.field}${typeof t === 'string' && t ? ` ("${t.slice(0, 140)}")` : ''}: ${(FIX[p.kind] || ((d) => `${p.kind} ${d}`))(p.detail)}.`;
    }).join('\n');
}

module.exports = { verifyPlan, dataNumbers, unitNumbers, describe, explain };
