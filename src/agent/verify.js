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
// v5: "breath depth ... values around 1.4 to 3.6 seconds" (a range, and further away); time in tune in between is fine.
const PREP_SECONDS = /\b(?:prep(?:aration)?|depth)\b(?:(?!in tune|time|hold|held|last|long)[^.;]){0,70}?\b\d+(?:[.,]\d+)?(?:\s*(?:to|–|-)\s*\d+(?:[.,]\d+)?)?\s*(?:s|secs?|seconds?)\b/i;
const ZERO_READING = /(?<![\d.])0(?:[.,]0+)?\s*(?:cents?|¢|seconds?|secs?|s)\b/i;
// What each exercise really asks for: an instruction it does not have confuses the singer.
const EX_FORBID = {
    calm: { re: /\bhold(?:ing)?\b[^.]{0,30}\b(?:breath|seconds?|s)\b|\bhold for\b/i, why: 'the kite path has no breath hold: slow in, longer out' },
    dandelion: { re: /\bsing(?:ing)?\b/i, why: 'the dandelion is blown, not sung' },
    sail: { re: /\bsing(?:ing)?\b/i, why: 'the sailboat is a long "sss" hiss, not singing' },
};
// v5: what the numbers mean. The traces of accepted v4 plans showed causes the app never measures
// ("likely from chest tension"), a body link called a reason when the map found none, a change told
// the wrong way round ("higher than last week (41 → 37)"), and a calm-down result moved into singing.
const SPELL = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50 };
const SPELLED_ANY = new RegExp(`\\b(${Object.keys(SPELL).join('|')})\\b(?=\\s+(?:cents?|seconds?|percent|times|days|sessions?|notes?|songs?|tests?|calm-?downs?|breaths?)\\b)`, 'gi');
const UNMEASURED = /\b(?:tension|tense|posture|(?:breath |vocal )?support|nerves|nervous|stress(?:ed)?|fatigue|tired(?:ness)?|throat|jaw|diaphragm)\b/i;
// The body links (voice profile > links.findings) and the words that name each one.
const FACTOR_WORDS = {
    depth: /\b(?:deep(?:er|est)? breaths?|breath(?:ing)? depth|depth|shallow(?: breath(?:ing|s)?)?|(?:breath )?prep(?:aration)?(?: breaths?| depth)?)\b/i,
    hold: /\bchest\b/i,
    calm: /\bcalm-?downs?\b|\bcalm(?:ing)? (?:breathing|before)\b/i,
    pulse: /\b(?:pulse|heart rate)\b/i,
    hrv: /\b(?:HRV|heart rhythm)\b/i,
    eda: /\b(?:EDA|skin)\b/i,
    warm: /\bwarm(?:ing)?[- ]?ups?\b|\bwarmed up\b/i,
};
const CLAIM = /\b(?:because|due to|caused?|causes|causing|leads? to|results? (?:from|in)|comes? from|from (?:a |an |your )?(?:lack|poor|shallow|weak|inconsistent|unbalanced)|likely|probably|linked|links?|tied to|helps?|helped|helping|matters|makes?|keeps?|reduces?|stabili[sz]e|supports?|supported|improves?|affects?|(?:increases?|decreases?|rises?|drops?|worsens?|improves?) when)\b/i;
const HEDGE = /\b(?:may|might|could|can|try|trying|test (?:it|this|whether|if)|A\/B|experiment|see (?:if|whether)|not sure|no clear|not (?:yet )?known|unknown|not enough)\b/i;
const UP = /^(?:higher|increas\w*|up|rose|ris(?:en|ing)|gr[eo]w\w*|more|longer)$/i;
const DIR_WORD = /\b(?:higher|increas\w*|up|rose|ris(?:en|ing)|gr[eo]w\w*|more|longer|lower|decreas\w*|down|dropp\w*|drops?|fell|fall\w*|less|fewer|shorter)\b/gi;
const OTHER_ACTIVITY = /\b(?:calm-?downs?|breathing tests?|belly (?:breathing )?tests?|dandelion|sailboat|kite)\b/i, IN_SINGING = /\b(?:during|while|when) (?:you )?(?:singing|sing|songs?|the songs?|long notes|notes|phrases)\b/i;
// Every change told in a sentence, as { before, after }: "from a to b", "a → b", "now, up/down from was",
// "now (this week) vs was (last week)".
function changes(sen) {
    const out = [], num = '(-?\\+?\\d+(?:\\.\\d+)?)';
    for (const m of sen.matchAll(new RegExp(`\\bfrom\\s+${num}(?:(?!\\d)[^.;]){0,30}?\\bto\\s*${num}|${num}\\s*(?:[a-z%]+\\s*)?(?:→|->)\\s*${num}`, 'gi')))
        out.push({ before: +(m[1] ?? m[3]), after: +(m[2] ?? m[4]), at: m.index, end: m.index + m[0].length, text: m[0] });
    for (const m of sen.matchAll(new RegExp(`${num}\\s*(?:[a-z%]+)?(?:(?!\\d)[^.;]){0,40}?\\b(?:up|down|higher|lower|more|less|fewer|longer|shorter)\\s+(?:than|from)\\s+(?:(?:last week|the week before|before)['’]?s?\\s+)?\\(?\\s*${num}`, 'gi')))
        out.push({ before: +m[2], after: +m[1], at: m.index, end: m.index + m[0].length, text: m[0] });
    for (const m of sen.matchAll(new RegExp(`${num}(?:(?!\\d)[^.;]){0,25}?this week\\)?\\s*(?:vs\\.?|versus|compared with|against)\\s*${num}\\s*(?:[a-z%]+\\s*)?\\(?last week`, 'gi')))
        out.push({ before: +m[2], after: +m[1], at: m.index, end: m.index + m[0].length, text: m[0] });
    return out;
}
const sentences = (t) => String(t).split(/(?<!\bvs\.)(?<=[.!?;])\s+/); // "4.6 s (this week vs. 0 last week)" is one sentence
// "Wobble has increased", "has not improved from last week": a change told in words, checked against the week
// comparison tool. Less wobble and distance are better; more time in tune is better.
const WEEK_METRIC = [[/\bwobble\b/i, 'medianWobbleCents', -1], [/\btime in tune\b|\bin-tune time\b/i, 'medianInTuneS', 1], [/\bdistance\b|\boff by\b/i, 'medianDistanceCents', -1]];
function weekClaims(sen, wk, add, field) {
    if (!wk || !(/\bweek\b/i.test(sen) || /\b(?:has|have)\b(?:\s+not)?\s+\w*(?:improv|increas|decreas|risen|dropped|fallen|grown|reduc)/i.test(sen))) return;
    // "a clear improvement from last week" when last week has no notes at all: nothing to compare with.
    if (!wk.lastWeek?.longNotes && /\b(?:from|than|since|over|compared with) last week\b/i.test(sen) && /improv|better|worse|increas|decreas|higher|lower/i.test(sen)) { add(field, 'wrong-verdict', 'a change since last week, but last week has no long notes'); return; }
    let met = null;
    for (const clause of sen.split(/,|;|\s+(?:and|but|while|despite|although|though)\s+/i)) {
        met = WEEK_METRIC.find(([re]) => re.test(clause)) || (/\b(?:has|have|is|was)\b/i.test(clause) ? met : null); // "wobble is high and has not improved": the clause keeps the measure named before
        if (!met) continue;
        if (/\b(?:focus|try|aim|goal|work on|keep|practi[cs]e|to (?:reduce|improve|increase|lower|raise))\b/i.test(clause)) continue; // advice, not a finding
        const t = clause.toLowerCase(), neg = /\b(?:not|no)\b|n['’]t\b/.test(t);
        let claim = null;
        if (/improv|better/.test(t)) claim = neg ? 'bad' : 'good';
        else if (/worse/.test(t)) claim = neg ? 'good' : 'bad';
        else if (!neg && /increas|\brose\b|risen|higher|\bmore\b|\bup\b|grew|grown/.test(t)) claim = 'up';
        else if (!neg && /decreas|dropp|\bfell\b|fallen|lower|\bless\b|reduc|\bdown\b|smaller/.test(t)) claim = 'down';
        if (!claim) continue;
        const [, key, sign] = met, before = wk.lastWeek?.[key], now = wk.thisWeek?.[key];
        if (!wk.lastWeek?.longNotes || before == null) { add(field, 'wrong-verdict', `a change since last week, but last week has no ${key} to compare with`); continue; }
        if (now == null || now === before) continue;
        // "Last week, wobble was lower": the clause speaks about last week against now.
        const aboutLast = /\blast week\b/.test(sen.toLowerCase().slice(0, sen.toLowerCase().indexOf(clause.toLowerCase()) + clause.length)) && /\bwas\b/.test(t) && !/this week|from last week|than last week|since last week/.test(t);
        let up = now > before; if (aboutLast) up = !up;
        const good = sign > 0 ? now > before : now < before;
        const ok = claim === 'up' ? up : claim === 'down' ? !up : claim === 'good' ? good : !good;
        if (!ok) add(field, 'wrong-verdict', `${key}: ${before} last week, ${now} this week`);
    }
}
function meaningProblems(plan, results, add) {
    const wk = results.find((r) => r && r.thisWeek && r.lastWeek);
    const findings = results.flatMap((r) => r?.links?.findings || []);
    const verdict = Object.fromEntries(findings.map((f) => [f.id, f.verdict]));
    for (const [field, raw] of TEXT_FIELDS(plan)) {
        if (typeof raw !== 'string' || !raw || /\.how$|^sessions|^experiment/.test(field)) continue; // a cue or an experiment is advice, not a finding
        for (const sen of sentences(raw)) {
            const um = sen.match(UNMEASURED);
            if (um) add(field, 'unsupported-cause', um[0]);
            if (CLAIM.test(sen) && !HEDGE.test(sen)) for (const [id, re] of Object.entries(FACTOR_WORDS)) {
                const m = sen.match(re);
                if (m && verdict[id] !== 'helps' && verdict[id] !== 'maybe' && !(id === 'calm' && OTHER_ACTIVITY.test(sen) && !IN_SINGING.test(sen) && verdict[id] == null)) add(field, 'unsupported-link', `${m[0]}: the body map says ${verdict[id] || 'nothing'} for it`);
            }
            for (const m of sen.matchAll(/(?:\bfrom\s+(-?\d+(?:\.\d+)?)(?:(?!\d)[^.;]){0,30}?\bto|(-?\d+(?:\.\d+)?)\s*(?:[a-z%]+\s*)?(?:→|->))\s*(-?\d+(?:\.\d+)?)/gi)) { // "from a to b", "a → b"; "-5 to -7" alone is a range
                const a = +(m[1] ?? m[2]), b = +m[3], before = sen.slice(0, m.index);
                if (a === b || /\brange|between\b/i.test(before.slice(-40))) continue; // "from 1.0 to 1.7" as a range is not a change
                if (a < 0 && b < 0) continue; // "-24 to -29": lower pitch, but a bigger distance; either word is right
                const word = [...before.slice(-60).matchAll(DIR_WORD)].at(-1)?.[0]; // the direction word nearest the numbers
                if (!word) continue;
                const up = UP.test(word);
                if (up && b < a) add(field, 'wrong-direction', `"${word}" but ${m[0]} is a fall`);
                if (!up && b > a) add(field, 'wrong-direction', `"${word}" but ${m[0]} is a rise`);
            }
            // "15 cents, up from 16", "9 cents, which is higher than last week's 10": the number now, then the one before.
            for (const m of sen.matchAll(/(-?\d+(?:\.\d+)?)\s*(?:[a-z%]+)?(?:(?!\d)[^.;]){0,40}?\b(up|down|higher|lower|more|less|fewer|longer|shorter)\s+(?:than|from)\s+(?:(?:last week|the week before|before)['’]?s?\s+)?(?:\(?\s*)?(-?\d+(?:\.\d+)?)/gi)) {
                const now = +m[1], was = +m[3];
                if (now === was || (now < 0 && was < 0)) continue;
                const up = UP.test(m[2]);
                if (up ? now < was : now > was) add(field, 'wrong-direction', `${now} is ${now < was ? 'lower' : 'higher'} than ${was}, not "${m[2]}"`);
            }
            // "a small improvement in wobble (12 → 13 cents)": better or worse depends on the measure. Less wobble,
            // a smaller distance from the note and fewer phrases out of air are better; more time in tune is better.
            const verdictWord = sen.match(/\b(?:improv\w*|better|worse\w*|got worse)\b/i);
            if (verdictWord) for (const c of changes(sen)) {
                const ctx = sen.slice(Math.max(0, c.at - 60), c.end + 12).toLowerCase();
                const lowerBetter = /wobble|distance|off by|flat|sharp|out of air|cents/.test(ctx), higherBetter = /in tune|in-tune|hold|held|seconds|\bs\b|stars/.test(ctx) && !lowerBetter;
                if (!lowerBetter && !higherBetter) continue;
                const good = lowerBetter ? Math.abs(c.after) < Math.abs(c.before) : c.after > c.before;
                if (Math.abs(c.after) === Math.abs(c.before)) continue;
                const saysGood = /improv|better/i.test(verdictWord[0]);
                if (saysGood && c.before === 0 && higherBetter) { add(field, 'wrong-verdict', `"${verdictWord[0]}" against 0, which means no data that week`); continue; }
                if (saysGood !== good) add(field, 'wrong-verdict', `"${verdictWord[0]}" but ${c.text} is ${good ? 'better' : 'worse'}${lowerBetter ? ' (lower is better here)' : ''}`);
            }
            weekClaims(sen, wk, add, field);
            // "a breathing test shows low pulse during singing": the activity named first, then said to be singing.
            const wa = sen.match(new RegExp(`(${OTHER_ACTIVITY.source})[^.;]{0,90}?(${IN_SINGING.source})`, 'i'));
            if (wa && !HEDGE.test(wa[0])) add(field, 'wrong-activity', `${wa[1]} was measured on its own, not ${wa[2]}`);
        }
    }
}
function verifyPlan(plan, results, context = {}, { strict = true, level = strict ? 3 : 1 } = {}) {
    const v3 = level >= 3, v5 = level >= 4;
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
    for (const [field, raw0] of TEXT_FIELDS(plan)) {
        if (typeof raw0 !== 'string' || !raw0) continue;
        const raw = v5 ? raw0.replace(SPELLED_ANY, (w) => String(SPELL[w.toLowerCase()])) : raw0; // v5: "five times" is checked as 5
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
        const dm = raw.match(DEPTH_SECONDS) || (level >= 4 && raw.match(PREP_SECONDS));
        if (dm) add(field, 'unit-meaning', dm[0]);
        if (!/\.how$/.test(field)) { const z = raw.match(ZERO_READING); if (z) add(field, 'zero-reading', z[0]); }
    }
    if (v5) meaningProblems(plan, results, add);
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

// v5: when the repair still fails on a few sentences of meaning, those sentences are taken out and the rest of
// the plan is checked again, instead of throwing the whole plan away. Only finished text fields, at most 3 sentences.
const TRIMMABLE = new Set(['unsupported-cause', 'unsupported-link', 'wrong-direction', 'wrong-verdict', 'wrong-activity', 'unit-meaning', 'time-span', 'number', 'wrong-unit', 'spelled-number', 'zero-reading']);
const getAt = (o, f) => f.split('.').reduce((x, k) => { const m = k.match(/^(\w+)\[(\d+)\]$/); return m ? x?.[m[1]]?.[+m[2]] : x?.[k]; }, o);
function setAt(o, f, v) { const ks = f.split('.'), last = ks.pop(); const parent = ks.length ? getAt(o, ks.join('.')) : o; const m = last.match(/^(\w+)\[(\d+)\]$/); if (m) parent[m[1]][+m[2]] = v; else parent[last] = v; }
function trimPlan(plan, problems, results, context, opts) {
    if (!problems.length || problems.some((p) => !TRIMMABLE.has(p.kind) || /\.title$|^sessions/.test(p.field))) return null;
    const out = JSON.parse(JSON.stringify(plan));
    let removed = 0;
    for (const f of new Set(problems.map((p) => p.field))) {
        const text = getAt(out, f);
        if (typeof text !== 'string') return null;
        const kept = sentences(text).filter((sen) => { const t = JSON.parse(JSON.stringify(out)); setAt(t, f, sen); return !verifyPlan(t, results, context, opts).problems.some((p) => p.field === f); });
        removed += sentences(text).length - kept.length;
        if (!kept.length && f === 'summary') return null; // a plan needs its summary
        setAt(out, f, kept.join(' '));
    }
    if (removed > 3 || !verifyPlan(out, results, context, opts).ok) return null;
    return { plan: out, removed };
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
    'unsupported-cause': (d) => `"${d}": the app does not measure this, so it cannot be the reason; say only what the numbers show`,
    'unsupported-link': (d) => `${d}; do not call it a reason. Say "may" and suggest the A/B experiment, or leave it out`,
    'wrong-direction': (d) => `${d}: say the direction the numbers really moved`,
    'wrong-activity': (d) => `${d}: say which activity the number comes from`,
    'wrong-verdict': (d) => `${d}: call it better only when the measure really got better`,
};
function explain(problems, plan) {
    const fieldText = (f) => { try { return f.split('.').reduce((o, k) => { const m = k.match(/^(\w+)\[(\d+)\]$/); return m ? o?.[m[1]]?.[+m[2]] : o?.[k]; }, plan); } catch { return null; } };
    return problems.slice(0, 8).map((p) => {
        const t = fieldText(p.field);
        return `- In ${p.field}${typeof t === 'string' && t ? ` ("${t.slice(0, 140)}")` : ''}: ${(FIX[p.kind] || ((d) => `${p.kind} ${d}`))(p.detail)}.`;
    }).join('\n');
}

module.exports = { verifyPlan, trimPlan, dataNumbers, unitNumbers, describe, explain, sentences };
