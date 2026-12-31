// Long Flight in words: how a long note went, against your earlier ones (record, breath zone, why it
// ended, the next star to get). Pure text from the saved takes; renderer.js builds the screens.
'use strict';
const { midiName } = require('./pitch');
const { inhaleZone, zoneVerdict } = require('./analysis');
const { fmt, sgn, icon } = require('./words');
const { noteStars, noteChecks, GOAL_S, SWELL_S } = require('./flight');

// The takes come from the app's data (read when asked: it is replaced on load and after edits).
module.exports = function noteWords(getData) {
    const takes = () => getData().attempts;
    const no = (r) => (r.sample ? `${r.n} · sample` : `${r.n}`);
    function zoneLine(att) {
        const b = att.result.breath;
        if (!b || b.prepDepthX == null) return '';
        // Zone from the other attempts, so a note never judges itself.
        const z = inhaleZone(takes().filter((a) => a.id !== att.id), att.calib?.at);
        const v = zoneVerdict(b.prepDepthX, z);
        if (!v) return '';
        const range = `${fmt(z.lo)}–${fmt(z.hi)}×`;
        return v === 'in' ? `<br><b class="ok-text">in your zone ✓</b> (${range})` : `<br><b class="warn-text">${v === 'below' ? 'smaller' : 'bigger'} than your zone</b> (${range})`;
    }

    // Seconds in tune from note-on (falls back to the note length when there is no pitch).
    // A take's seconds: on a chosen note, all the time on it (slips allowed, as the goal counts it);
    // otherwise the time in tune from note-on.
    const inTune = (a) => { const p = a.result.pitch; if (!p) return a.result.phraseS; return a.targetMidi != null || a.result.targetMidi != null ? Math.max(p.inTuneS ?? 0, p.onNoteS ?? 0) : p.inTuneS; };
    // Takes are compared within a group: the same chosen target note, or all "Auto" takes (the note
    // was not aimed at, so it is your long note on any pitch).
    const groupOf = (a) => (a.task === 'swell' ? 's' : '') + (a.targetMidi != null ? `t${a.targetMidi}` : 'auto'); // a swell is its own kind of take
    // Stars for a flight, against the earlier flights on the same note (see flight.js).
    function starsOf(att) {
        if (!att?.result.ok) return 0;
        return noteStars(att.result, att.task);
    }
    const groupName = (a) => (a.targetMidi != null ? midiName(a.targetMidi) : 'any note');
    function vsLine(att) {
        const bs = bestOf(att), nm = groupName(att);
        const a = att.result;
        if (!bs) return `<div class="vs muted">Your first take on ${nm}: it becomes your record to beat.</div>`;
        const b = bs.result, d = inTune(att) - inTune(bs);
        const br = a.breath?.prepDepthX != null && b.breath?.prepDepthX != null ? ` · breath in ${fmt(a.breath.prepDepthX)}× now, ${fmt(b.breath.prepDepthX)}× then` : '';
        if (d >= 0.3) return `<div class="vs"><b class="ok-text">New record on ${nm} ✓</b> in tune ${fmt(inTune(att))} s, ${fmt(d)} s more than your previous best (take ${no(bs)}, dashed on the timeline)${br}.</div>`;
        return `<div class="vs">Your best on ${nm}: take ${no(bs)}, in tune ${fmt(inTune(bs))} s (dashed on the timeline). This take: ${Math.abs(d) < 0.3 ? 'as good' : `${fmt(-d)} s short of it`}${br}.</div>`;
    }
    function deltaS(att) {
        const bs = bestOf(att);
        if (!bs) return '';
        const d = inTune(att) - inTune(bs);
        return `<span class="d${Math.abs(d) < 0.3 ? ' same' : d < 0 ? ' down' : ''}">${d >= 0 ? '+' : '−'}${fmt(Math.abs(d))} s vs your best (take ${no(bs)})</span>`;
    }
    // What the pitch did, in words, and the likely reason: lost late (last 30 % of the note) points to
    // the air running out; lost early or off from the start is about the note itself.
    function tuneStory(att) {
        const r = att.result, p = r.pitch;
        if (!p) return '';
        const target = att.targetMidi != null;
        if (!p.lostCause) return `<b class="ok-text">in tune to the end ✓</b>`;
        if (p.lostCause === 'start') return target ? `<b class="warn-text">off ${midiName(r.targetMidi)} from the start</b> (${sgn(p.startCents)}¢${Math.abs(p.startCents) >= 70 ? `, you sang ${midiName(r.targetMidi + Math.round(p.startCents / 100))}` : ''}): the note itself, not the breath`
            : '<b class="warn-text">the pitch moved away right after the start</b>: the note itself, not the breath';
        const at = `went ${p.lostDir} at ${fmt(p.inTuneS)} s`;
        if (p.lostCause === 'late') {
            const z = r.breath?.prepDepthX != null ? zoneVerdict(r.breath.prepDepthX, inhaleZone(takes().filter((a) => a.id !== att.id), att.calib?.at)) : null;
            return `<b class="warn-text">${at}</b>, in the last third of the note: most likely the air running out${z === 'below' ? ', after a breath smaller than your zone' : ''}`;
        }
        return `<b class="warn-text">${at}</b>, early in the note: not from running out of air, ${target ? 'the pitch slid off the note' : 'the pitch slid away from where you started'}`;
    }

    // Breath before the note in words, compared with the breath before your best notes.
    function breathWords(att) {
        const r = att.result, b = r.breath, cam = r.camera?.status;
        if (!b || b.prepDepthX == null || b.prepClear === false || cam === 'none' || (cam === 'partial' && r.camera.where === 'before')) return null;
        const z = inhaleZone(takes().filter((a) => a.id !== att.id), att.calib?.at);
        const v = zoneVerdict(b.prepDepthX, z);
        const size = b.prepDepthX < 1.6 ? 'A small breath' : b.prepDepthX < 3 ? 'A medium breath' : 'A deep breath';
        if (v === 'in') return { text: `${size}, like before your best notes ✓`, v, short: 'breath ✓' };
        if (v === 'below') return { text: `${size}: smaller than before your best notes`, v, short: 'smaller breath' };
        if (v === 'above') return { text: `${size}: bigger than before your best notes`, v, short: 'bigger breath' };
        return { text: size, v: null, short: size.slice(2).toLowerCase() };
    }
    // Why the note ended, and one thing to try. Lost late (last 30 % of the note) points to the air;
    // lost early or off from the start is about the note itself.
    function causeAdvice(att) {
        const r = att.result, p = r.pitch, tgt = att.targetMidi != null, bw = breathWords(att);
        if (!p) return { cause: 'There was no clear pitch in this take, so only its length was measured.', tip: 'Sing an open “ah” on one comfortable note.' };
        if (!p.lostCause) return { cause: 'You stayed in tune until you stopped ✓', tip: nextStarTip(att) };
        if (p.lostCause === 'start' && tgt && (p.onNoteS ?? 0) >= 1 && p.foundAtS != null) return { cause: `You found ${midiName(r.targetMidi)} after ${fmt(p.settledAtS ?? p.foundAtS)} s and then held it for ${fmt(p.inTuneS)} s. The time counts from there; landing on it right away is one more star.`, tip: 'Hum the note quietly first, then start the “ah” on that same pitch.' };
        if (p.lostCause === 'start') return tgt
            ? { cause: `The note was off ${midiName(r.targetMidi)} from the start${Math.abs(p.startCents) >= 70 ? ` (you sang ${midiName(r.targetMidi + Math.round(p.startCents / 100))})` : ''}: that is about finding the note, not the breath.`, tip: 'Hum the note quietly first, then sing it.' }
            : { cause: 'The pitch moved away right after the start: that is about the note, not the breath.', tip: 'Start a little softer and let the note settle before you hold it.' };
        const dir = p.lostDir === 'flat' ? 'slipped low' : p.lostDir === 'sharp' ? 'crept up' : 'moved off';
        if (p.lostCause === 'late') return { cause: `Your voice ${dir} at ${fmt(p.inTuneS)} s, near the end: most likely the air was running out${bw?.v === 'below' ? ', after a smaller breath than before your best notes' : ''}.`, tip: 'Take a slightly deeper breath before the note, and let it out slowly.' };
        return { cause: `Your voice ${dir} at ${fmt(p.inTuneS)} s while you still had air, so it was the note, not the breath.`, tip: 'Keep the sound steady and bright through the middle of the note.' };
    }
    // One thing to try, from the first star still missing (the swell has its own).
    function nextStarTip(att) {
        const miss = noteChecks(att.result, att.task).find((c) => !c.ok);
        if (!miss) return 'Five stars. Next time try another note, or another sound.';
        if (att.task === 'swell') return /louder/.test(miss.text) ? 'Start really soft, then let the sound grow slowly, without pushing.'
            : /soft/.test(miss.text) ? 'After the loudest point, let the sound get quieter just as slowly as it grew.'
            : /middle/.test(miss.text) ? `Make it about ${SWELL_S} s: grow for half of it, fade for the other half.` : 'Keep the note in place while it gets louder: louder tends to pull it up.';
        if (/goal/.test(miss.text)) return `Aim for ${GOAL_S} s at an easy volume: a calm breath in, then let the air out slowly.`;
        if (/even/.test(miss.text)) return 'Sing a little softer and keep the sound even, like a straight line.';
        if (/very start/.test(miss.text)) return 'Hear the note again, breathe in, and start right on it: think the note before you sing.';
        if (/clean/.test(miss.text)) return 'End the note while the sound is still even: stop before the air runs out, no squeezing.';
        return 'Keep the same breath and the same easy sound.';
    }
    function compareLine(att) {
        const bs = bestOf(att), nm = groupName(att);
        const prev = takes().slice(0, takes().indexOf(att)).filter((a) => a.result.ok && groupOf(a) === groupOf(att)).at(-1);
        if (!bs) return `Your first long note on ${nm}: now it is the one to beat.`;
        const d = inTune(att) - inTune(bs);
        if (d >= 0.3) return `<b class="ok-text">New record on ${nm} ✓</b> ${fmt(d)} s longer than your best before (take ${no(bs)}).`;
        const last = prev && prev !== bs ? ` · last time ${fmt(inTune(prev))} s` : '';
        const today = new Date(att.createdAt).toDateString();
        const first = takes().find((a) => a.result.ok && groupOf(a) === groupOf(att) && new Date(a.createdAt).toDateString() === today);
        const gain = first && first !== att ? inTune(att) - inTune(first) : 0;
        const warm = gain >= 0.3 ? `<br><span class="ok-text">${icon('sparkle')} ${fmt(gain)} s longer than your first try today</span>` : '';
        return `Your record on ${nm}: <b>${fmt(inTune(bs))} s</b> (take ${no(bs)})${last}.${warm}`;
    }
    // The take this one is compared with: your best earlier take on the same note (most seconds in
    // tune). One earlier take may be a fluke; your record is what you are trying to beat.
    function bestOf(att) {
        if (!att || !att.result.ok) return null;
        const before = takes().slice(0, takes().indexOf(att)).filter((a) => a.result.ok && groupOf(a) === groupOf(att));
        return before.length ? before.reduce((x, y) => (inTune(y) > inTune(x) ? y : x)) : null;
    }
    return { zoneLine, inTune, groupOf, starsOf, groupName, vsLine, deltaS, tuneStory, breathWords, causeAdvice, nextStarTip, compareLine, bestOf };
};
