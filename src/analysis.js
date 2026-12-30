// Pure analysis of one sung attempt. Times are milliseconds on one clock.
//
//   audio:   [{t, f0 (Hz|null), db}]   ~50 Hz, from the microphone
//   chest:   [{t, v}]                  SmartSpectra upper (chest) breathing trace, arbitrary units
//   talking: [{t, detected}]           SmartSpectra face "talking" flag (if requested)
//   pulse:   [{t, v}]                  SmartSpectra pulse rate (if available)
//
// Nothing here is medical: these are descriptive numbers about practice attempts.

'use strict';

const { hzToMidi, centsOff } = require('./pitch');
const { sungNotes, detectKey, inScale, alignMelody, noteVerdict, noteName } = require('./melody');

const median = (a) => {
    if (!a.length) return NaN;
    const s = [...a].sort((x, y) => x - y);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]);
};
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN);
const std = (a) => {
    if (a.length < 2) return NaN;
    const m = mean(a);
    return Math.sqrt(a.reduce((s, x) => s + (x - m) * (x - m), 0) / (a.length - 1));
};
const quantile = (a, q) => {
    if (!a.length) return NaN;
    const s = [...a].sort((x, y) => x - y);
    const i = (s.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i);
    return s[lo] + (s[hi] - s[lo]) * (i - lo);
};
const inRange = (arr, t0, t1) => arr.filter((p) => p.t >= t0 && p.t <= t1);

function rollingMedian(values, k) {
    const h = k >> 1, out = new Array(values.length);
    for (let i = 0; i < values.length; i++) {
        out[i] = median(values.slice(Math.max(0, i - h), Math.min(values.length, i + h + 1)));
    }
    return out;
}

/** Value of a trace at time t (linear interpolation; nearest at the edges). */
function valueAt(trace, t) {
    if (!trace.length) return NaN;
    if (t <= trace[0].t) return trace[0].v;
    for (let i = 1; i < trace.length; i++) {
        if (trace[i].t >= t) {
            const a = trace[i - 1], b = trace[i];
            const w = b.t === a.t ? 0 : (t - a.t) / (b.t - a.t);
            return a.v + w * (b.v - a.v);
        }
    }
    return trace[trace.length - 1].v;
}

/**
 * Longest voiced stretch: frames with a pitch and level above the gate,
 * merging gaps shorter than maxGapMs. Returns {onset, offset} or null.
 */
// The recorder already marks a frame voiced only if it has a clear pitch above -50 dB,
// so the gate here is permissive: quiet endings of a long note still count.
function findPhrase(audio, { gateDb = -55, minMs = 400, maxGapMs = 500, near = null } = {}) {
    const runs = [];
    let cur = null;
    for (const p of audio) {
        const voiced = p.f0 != null && p.db > gateDb;
        if (voiced) {
            if (cur && p.t - cur.offset <= maxGapMs) cur.offset = p.t;
            else { cur = { onset: p.t, offset: p.t }; runs.push(cur); }
        }
    }
    const good = runs.map((r) => trimQuietTail(audio, r)).filter((r) => r.offset - r.onset >= minMs);
    if (!good.length) return null;
    // With the note-on heard live (`near`), take that note: a take can also hold the end of the
    // note before it, which may be longer.
    // note before it, which may be longer. A short break inside the live note can split it: then
    // the longest part from that note-on on.
    if (near != null) {
        const from = good.filter((r) => r.onset >= near - 1500);
        if (from.length) return from.reduce((a, b) => (b.offset - b.onset > a.offset - a.onset ? b : a));
    }
    return good.reduce((a, b) => (b.offset - b.onset > a.offset - a.onset ? b : a));
}

/**
 * After the voice stops, the pitch tracker can still lock onto quiet room noise just above the
 * gate (seen live: -50 dB "pitch" two octaves down for 1.3 s). Those frames are not singing:
 * end the run at the last frame within 15 dB of the run's median level (10 dB if its pitch is
 * more than 3 semitones from the run's median pitch).
 */
function trimQuietTail(audio, run, dropDb = 15) {
    const v = inRange(audio, run.onset, run.offset).filter((p) => p.f0 != null);
    if (v.length < 10) return run;
    const lvl = median(v.map((p) => p.db)), mid = median(v.map((p) => hzToMidi(p.f0)));
    // Quiet AND far from the sung pitch (> 3 semitones) is noise even 10 dB down.
    const noise = (p) => p.db < lvl - dropDb || (p.db < lvl - 10 && Math.abs(hzToMidi(p.f0) - mid) > 3);
    let i = v.length - 1;
    while (i > 0 && noise(v[i])) i--;
    return { onset: run.onset, offset: v[i].t };
}

/**
 * The note as heard live (by its steady pitch, see the app's noteTick): from the live note-on to
 * the last frame that was still on the note. Then the analysis does not depend on a loudness gate,
 * so a quiet voice or music in the room does not cut or stretch the note.
 */
function livePhrase(att) {
    if (att.liveOnset == null || att.liveOffset == null || att.liveOffset - att.liveOnset < 400) return null;
    const v = inRange(att.audio || [], att.liveOnset - 50, att.liveOffset + 50).filter((p) => p.f0 != null);
    if (v.length < 10) return null;
    return { onset: v[0].t, offset: v.at(-1).t };
}

/** Nearest semitone to the median pitch of the first second of the phrase. */
function autoTarget(audio, onset) {
    const f = inRange(audio, onset + 200, onset + 1200).filter((p) => p.f0).map((p) => hzToMidi(p.f0));
    return f.length ? Math.round(median(f)) : null;
}

/** First time (ms) a series leaves ref by more than tol for at least holdMs. */
function firstSustainedExcursion(series, ref, tol, holdMs) {
    let start = null;
    for (const p of series) {
        if (Math.abs(p.v - ref) > tol) {
            if (start == null) start = p;
            if (p.t - start.t >= holdMs) return { t: start.t, sign: Math.sign(start.v - ref) };
        } else start = null;
    }
    return null;
}

function pitchMetrics(audio, onset, offset, targetMidi, { driftCents = 25, holdMs = 400, fixedTarget = true, band = 30 } = {}) {
    const voiced = inRange(audio, onset + 300, offset - 150).filter((p) => p.f0);
    if (voiced.length < 10) return null;
    // Octave errors: a pitch tracker sometimes jumps exactly an octave. Fold any frame
    // that is more than 7 semitones from the phrase median back by whole octaves.
    const raw0 = voiced.map((p) => centsOff(p.f0, targetMidi));
    // A chosen note counts in any octave (a low voice sings the A3 on screen as A2): the whole take
    // is moved by the octaves between its median and the note. Not for "Auto" (no note was aimed at).
    const octave = fixedTarget ? Math.round(median(raw0) / 1200) : 0;
    const raw = octave ? raw0.map((c) => c - 1200 * octave) : raw0;
    const mid = median(raw);
    const cents = raw.map((c) => (Math.abs(c - mid) > 700 ? c - 1200 * Math.round((c - mid) / 1200) : c));
    const sm = rollingMedian(cents, 9).map((v, i) => ({ t: voiced[i].t, v }));
    // Reference pitch: skip the first 0.7 s, where singers often scoop into the note.
    let refPts = sm.filter((p) => p.t >= onset + 700 && p.t <= onset + 2200);
    if (refPts.length < 10) refPts = sm.filter((p) => p.t <= onset + 1500);
    const ref = median(refPts.map((p) => p.v));
    // Not one note: the smoothed pitch covers more than 1.5 semitones (a glide or a scale).
    const spread = quantile(sm.map((p) => p.v), 0.9) - quantile(sm.map((p) => p.v), 0.1);
    const drift = firstSustainedExcursion(sm.filter((p) => p.t >= onset + 700), ref, driftCents, holdMs);
    // Wobble: spread of the raw pitch around its 0.5 s moving average while the
    // note is steady; (p84 - p16) / 2 is a robust 1-sigma, octave errors excluded.
    const steadyRaw = voiced.map((p, i) => ({ t: p.t, v: cents[i] }))
        .filter((p) => (!drift || p.t < drift.t) && Math.abs(p.v - ref) < 300);
    const ma = movingAverage(steadyRaw, 500);
    const resid = steadyRaw.map((p, i) => p.v - ma[i].v);
    const steadyMad = resid.length > 10 ? (quantile(resid, 0.84) - quantile(resid, 0.16)) / 2 : null;
    // Voice break at the end: the smoothed pitch jumps more than 3 semitones away from the note
    // in the last 1.5 s and does not come back (a crack, or the tracker losing the voice).
    // The note is judged up to the break.
    let breakAt = null, jumped = false;
    for (let i = sm.length - 1; i >= 0 && sm[i].t >= offset - 1500; i--) {
        if (Math.abs(sm[i].v - ref) > 300) breakAt = sm[i].t; else { jumped = true; break; }
    }
    if (!jumped) breakAt = null; // off the note for the whole last 1.5 s: a different note, not a break
    const endTo = breakAt ?? offset;
    // Sag: tuning over the last second before the end (or the break) vs the first steady second.
    let endPts = sm.filter((p) => p.t >= endTo - 1300 && p.t < endTo);
    if (endPts.length < 5) endPts = sm.filter((p) => p.t < endTo).slice(-5);
    const endRef = median(endPts.map((p) => p.v));

    // In tune to the end: from note-on until the smoothed pitch leaves +-30 cents (or the take's wider
    // beginner band) of the note for
    // 0.4 s. The note is the chosen target; with "Auto" there is no note the singer aimed at
    // (nearest semitone of an a cappella note is arbitrary), so it is the pitch they started on. The first 0.7 s, where singers scoop into a note, is not judged; off the note
    // already at 0.7 s counts as 0 s in tune. Where it was lost says what to work on: in the last
    // 30 % of the note it is most likely the air running out (falling air pressure lowers the pitch,
    // so it usually goes flat); earlier, it is the note itself.
    const judged = sm.filter((p) => p.t >= onset + 700 && p.t < endTo);
    const lost = judged.length ? firstSustainedExcursion(judged, fixedTarget ? 0 : ref, band, holdMs) : null;
    const lostAtStart = !!lost && lost.t - judged[0].t < 100;
    const inTuneS = lost ? (lostAtStart ? 0 : (lost.t - onset) / 1000) : (endTo - onset) / 1000;
    const noteS = (offset - onset) / 1000;
    // Time on the note: every moment within the band counts, even after a miss (finding the note
    // late still counts). Used where the singer aims at a given note (the stairs).
    const tgtC = fixedTarget ? 0 : ref;
    let onMs = 0, foundAt = null;
    for (let i = 1; i < sm.length; i++) {
        if (sm[i].t > endTo) break;
        if (Math.abs(sm[i].v - tgtC) <= band) { onMs += Math.min(100, sm[i].t - sm[i - 1].t); foundAt = foundAt ?? sm[i].t; }
    }
    // Found the chosen note late (a scoop or a search at the start): the time in tune counts from
    // when the voice settled on it (0.3 s in the band) until it left again. The late find still
    // costs the "in tune from start to end" star (lostCause 'start').
    let settledAt = null, heldS = null;
    if (lostAtStart && fixedTarget) {
        let from = null;
        for (const p of sm) {
            if (p.t >= endTo) break;
            if (Math.abs(p.v) <= band) { from = from ?? p.t; if (p.t - from >= 300) { settledAt = from; break; } } else from = null;
        }
        if (settledAt != null) {
            const l2 = firstSustainedExcursion(sm.filter((p) => p.t >= settledAt && p.t < endTo), 0, band, holdMs);
            heldS = ((l2 ? l2.t : endTo) - settledAt) / 1000;
        }
    }
    const lostCause = !lost ? null : lostAtStart ? 'start' : inTuneS >= 0.7 * noteS ? 'late' : 'early';

    const lv = rollingMedian(inRange(audio, onset + 300, offset).map((p) => p.db), 15);
    const lvSeries = inRange(audio, onset + 300, offset).map((p, i) => ({ t: p.t, v: lv[i] }));
    const lvRef = median(lvSeries.filter((p) => p.t <= onset + 1500).map((p) => p.v));
    const levelDrop = lvSeries.length ? firstSustainedExcursion(
        lvSeries.map((p) => ({ t: p.t, v: Math.min(p.v, lvRef) })), lvRef, 6, 300) : null;
    // Loudness over the note (for the swell): the first and last second, and the loudest moment.
    let level = null;
    if (lvSeries.length >= 10) {
        const t0 = lvSeries[0].t, t1 = lvSeries.at(-1).t;
        const first = median(lvSeries.filter((p) => p.t <= t0 + 1000).map((p) => p.v));
        const last = median(lvSeries.filter((p) => p.t >= t1 - 1000).map((p) => p.v));
        const pk = lvSeries.reduce((a, p) => (p.v > a.v ? p : a), lvSeries[0]);
        level = { startDb: first, endDb: last, peakDb: pk.v, peakAtS: (pk.t - onset) / 1000 };
    }

    const vib = vibrato(voiced.map((p, i) => ({ t: p.t, v: cents[i] })).filter((p) => !drift || p.t < drift.t));
    return {
        vibrato: vib,
        octave,                                   // whole octaves between the note sung and the note asked (0 = the same octave)
        oneNote: spread <= 150,                   // false: the pitch moved (glide / scale)
        spreadCents: spread,
        centsFromTarget: median(cents),          // overall tuning (negative = flat)
        startCents: ref,                          // tuning in the first second
        wobbleCents: steadyMad,                   // robust spread while steady
        sagCents: endRef - ref,                   // end vs start (negative = went flat)
        breakAtS: breakAt != null ? (breakAt - onset) / 1000 : null, // voice broke at the end
        driftAtS: drift ? (drift.t - onset) / 1000 : null,
        driftDir: drift ? (drift.sign > 0 ? 'sharp' : 'flat') : null,
        levelDropAtS: levelDrop ? (levelDrop.t - onset) / 1000 : null,
        level,                                    // loudness: {startDb, endDb, peakDb, peakAtS}
        inTuneS: heldS ?? inTuneS,                // seconds in tune (+-30 cents of the target) from note-on, or from when a late-found note settled
        fromStartS: inTuneS,                      // seconds in tune counted from note-on only (0 when off at the start)
        settledAtS: settledAt != null ? (settledAt - onset) / 1000 : null, // a late-found note: when the voice settled on it
        onNoteS: onMs / 1000,                     // all the time within the band, misses in between allowed
        foundAtS: foundAt != null ? (foundAt - onset) / 1000 : null, // when it first reached the note
        lostDir: lost ? (lost.sign > 0 ? 'sharp' : 'flat') : null,
        lostCause,                                // null (in tune to the end) | 'start' | 'early' | 'late'
        contour: sm.map((p) => ({ t: p.t - onset, c: p.v })), // for overlays
    };
}

/**
 * Vibrato: periodic pitch wobble of 3.5-8 Hz. Resample the steady part of the
 * contour to 50 Hz, remove the slow line (0.6 s moving average), and look for an
 * autocorrelation peak in that band. Returns {rateHz, extentCents} or null.
 * extentCents is the half-width (± cents) of an equivalent sine: sqrt(2) * sigma.
 */
function vibrato(series) {
    if (series.length < 60) return null;
    const dt = 20, t0 = series[0].t, t1 = series.at(-1).t;
    const grid = [];
    for (let t = t0; t <= t1; t += dt) grid.push({ t, v: valueAt(series, t) });
    const ma = movingAverage(grid, 600);
    const x = grid.map((p, i) => p.v - ma[i].v);
    const n = x.length, m = mean(x);
    const den = x.reduce((sum, v) => sum + (v - m) ** 2, 0);
    if (!den) return null;
    let best = null;
    for (let lag = Math.round(1000 / 8 / dt); lag <= Math.round(1000 / 3.5 / dt); lag++) {
        let num = 0;
        for (let i = 0; i + lag < n; i++) num += (x[i] - m) * (x[i + lag] - m);
        const r = num / den;
        if (!best || r > best.r) best = { lag, r };
    }
    const sigma = Math.sqrt(den / n);
    if (!best || best.r < 0.3 || sigma < 8) return null;
    return { rateHz: 1000 / (best.lag * dt), extentCents: Math.SQRT2 * sigma, strength: best.r };
}

/**
 * Inhales in a breathing trace: detrend with an 8 s moving average, then find
 * alternating troughs and peaks with hysteresis h (absolute units). Returns
 * [{t0, t1, amp}] for each trough -> peak rise (t1 = time of the peak).
 */
function inhales(trace, h, { detrendMs = 8000 } = {}) {
    if (trace.length < 5) return [];
    const ma = movingAverage(trace, detrendMs);
    const x = trace.map((p, i) => ({ t: p.t, v: p.v - ma[i].v }));
    if (h == null) h = 0.3 * (quantile(x.map((p) => p.v), 0.9) - quantile(x.map((p) => p.v), 0.1));
    // Alternate: confirm a trough when the trace rises h above its running min,
    // then a peak when it falls h below its running max; record trough -> peak.
    const out = [];
    let lookingFor = 'trough', ext = x[0], trough = null;
    for (const p of x) {
        if (lookingFor === 'trough') {
            if (p.v < ext.v) ext = p;
            else if (p.v > ext.v + h) { trough = ext; ext = p; lookingFor = 'peak'; }
        } else {
            if (p.v > ext.v) ext = p;
            else if (p.v < ext.v - h) {
                // A "trough" at the very first sample is just where the data began, not a breath.
                if (trough.t !== x[0].t) out.push({ t0: trough.t, t1: ext.t, amp: ext.v - trough.v });
                ext = p; lookingFor = 'trough';
            }
        }
    }
    return out;
}

/**
 * Quiet-breathing calibration. "1x" = the median size of your quiet inhales
 * (falls back to the p90-p10 spread of the detrended trace). The prompted deep
 * breath tells which trace direction is "in" and doubles as a sanity check:
 * a deep breath should look clearly bigger than a quiet one.
 */
function calibrate(chest, { quietFrom, quietTo, inhalePromptAt }) {
    const quiet = inRange(chest, quietFrom, quietTo);
    if (quiet.length < 30) return { tidalAmp: null, sign: 1, quality: { ok: false, reason: 'no breathing trace' } };
    const ma = movingAverage(quiet, 8000);
    const vals = quiet.map((p, i) => p.v - ma[i].v);
    const spread = quantile(vals, 0.9) - quantile(vals, 0.1);

    let sign = 1, deepRaw = null;
    if (inhalePromptAt != null) {
        const before = median(inRange(chest, inhalePromptAt - 1500, inhalePromptAt + 300).map((p) => p.v));
        const win = inRange(chest, inhalePromptAt + 300, inhalePromptAt + 5000).map((p) => p.v - before);
        const up = Math.max(...win), down = -Math.min(...win);
        if (Number.isFinite(up) && Number.isFinite(down)) { sign = up >= down ? 1 : -1; deepRaw = Math.max(up, down); }
    }
    const cyc = inhales(quiet.map((p) => ({ t: p.t, v: sign * p.v })), 0.3 * spread);
    const amps = cyc.map((c) => c.amp);
    const tidalAmp = amps.length >= 3 ? median(amps) : spread;
    const cv = amps.length >= 2 ? std(amps) / mean(amps) : null;
    const deepX = deepRaw != null && tidalAmp > 0 ? deepRaw / tidalAmp : null;
    const reasons = [];
    if (amps.length < 2) reasons.push('fewer than 2 quiet breaths detected');
    if (cv != null && cv > 0.8) reasons.push('quiet breaths very uneven (moving?)');
    if (deepX != null && deepX < 1.5) reasons.push('the big breath did not look bigger than a quiet one');
    // The SDK's own per-point verdict (absent in recordings made before it was saved).
    const flagged = quiet.filter((p) => p.s !== undefined);
    const stableShare = flagged.length ? flagged.filter((p) => p.s).length / flagged.length : null;
    if (stableShare != null && stableShare < 0.8) reasons.push('the camera could not follow your breathing steadily');
    return {
        tidalAmp: tidalAmp > 0 ? tidalAmp : null,
        sign,
        quality: { ok: reasons.length === 0, breaths: amps.length, cv, deepX, reasons, stableShare },
    };
}

/**
 * Breath check protocol: quiet, breath-hold, 3 small, 3 deep breaths.
 * Tests whether the camera trace separates them, in units of the calibrated quiet breath.
 */
function breathCheck(chestRaw, phases, calib) {
    const sign = calib?.sign || 1;
    const chest = chestRaw.map((p) => ({ t: p.t, v: sign * p.v }));
    const unit = calib?.tidalAmp;
    if (!unit) return null;
    const seg = (k) => inRange(chest, phases[k][0], phases[k][1]);
    const h = 0.25 * unit;
    // Breath-hold: movement left after the first 1.5 s, as p90-p10 of the raw trace.
    const hold = inRange(chest, phases.hold[0] + 1500, phases.hold[1]).map((p) => p.v);
    const holdX = hold.length > 10 ? (quantile(hold, 0.9) - quantile(hold, 0.1)) / unit : null;
    const ampsIn = (k) => inhales(seg(k), h, { detrendMs: 12000 }).map((c) => c.amp / unit);
    const small = ampsIn('small'), deep = ampsIn('deep');
    // The protocol asks for three of each, but people also take ordinary breaths in
    // between. Score the three largest inhales of each phase. Taking the largest
    // *small* breaths too makes the separation test stricter, not easier.
    const top3 = (a) => [...a].sort((x, y) => y - x).slice(0, 3);
    const s3 = top3(small), d3 = top3(deep);
    const ms = s3.length ? median(s3) : null, md = d3.length ? median(d3) : null;
    return {
        holdX, small, deep,
        smallX: ms, deepX: md,
        ratio: ms && md ? md / ms : null,
        separated: ms != null && md != null && Math.min(...d3) > Math.max(...s3),
    };
}

/**
 * Belly/chest test. For each phase (first 4 s skipped while the person switches),
 * detrend both traces (8 s moving average) and take their movement size as
 * p90 - p10. The traces are in arbitrary, different units, so we only compare the
 * belly/chest ratio between BELLY phases and CHEST phases of the same person.
 */
/**
 * Chest-belly timing over a stretch of several breaths: how far the belly trace lags the chest
 * trace (cross-correlation peak within +-1.5 s, positive = belly later) and how closely they move
 * together (correlation at that lag). Both traces resampled to 30 Hz and detrended (8 s mean).
 * On the S test with fitted clothes the belly lagged 0.7-1.0 s in BELLY phases and <= 0.4 s in
 * CHEST phases (3 of 3 tests); within a single sung note the traces are too flat to say anything.
 */
function coordination(chest, abdomen, t0, t1, { fs = 30, trimMs = 4000, maxLagMs = 1500 } = {}) {
    const grid = (trace) => {
        const seg = inRange(trace, t0 - 4000, t1 + 4000);
        if (seg.length < 20) return null;
        const ma = movingAverage(seg, 8000);
        const d = seg.map((p, i) => ({ t: p.t, v: p.v - ma[i].v }));
        const out = [];
        let j = 0;
        for (let t = t0 + trimMs; t <= t1; t += 1000 / fs) {
            while (j < d.length - 2 && d[j + 1].t < t) j++;
            const a = d[j], b = d[j + 1];
            out.push(b && b.t > a.t ? a.v + (b.v - a.v) * Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t))) : a.v);
        }
        return out;
    };
    const c = grid(chest), a = grid(abdomen);
    if (!c || !a || c.length < 5 * fs) return null;
    const corr = (x, y) => {
        const mx = mean(x), my = mean(y);
        let sxy = 0, sxx = 0, syy = 0;
        for (let i = 0; i < x.length; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2; }
        return sxx && syy ? sxy / Math.sqrt(sxx * syy) : 0;
    };
    const L = Math.round(maxLagMs * fs / 1000);
    let best = { lag: 0, r: -2 };
    for (let k = -L; k <= L; k++) {
        const x = k >= 0 ? c.slice(0, c.length - k) : c.slice(-k);
        const y = k >= 0 ? a.slice(k) : a.slice(0, a.length + k);
        const r = corr(x, y);
        if (r > best.r) best = { lag: k, r };
    }
    const size = (v) => quantile(v, 0.9) - quantile(v, 0.1);
    return { lagS: +(best.lag / fs).toFixed(2), together: +best.r.toFixed(2), r0: +corr(c, a).toFixed(2), ratio: +(size(a) / size(c)).toFixed(2) };
}

function bellyChest(chest, abdomen, phases) {
    if (!abdomen.length || abdomen.length < 0.5 * chest.length) return { abdomenSeen: false };
    const size = (trace, [a, b]) => {
        const seg = inRange(trace, a - 4000, b + 4000);
        const ma = movingAverage(seg, 8000);
        const d = seg.map((p, i) => ({ t: p.t, v: p.v - ma[i].v })).filter((p) => p.t >= a + 4000 && p.t <= b).map((p) => p.v);
        return d.length > 20 ? quantile(d, 0.9) - quantile(d, 0.1) : null;
    };
    const per = {};
    for (const [k, w] of Object.entries(phases)) {
        const c = size(chest, w), ab = size(abdomen, w);
        const co = coordination(chest, abdomen, w[0], w[1]);
        per[k] = { chest: c, abdomen: ab, ratio: c && ab ? ab / c : null, lagS: co ? co.lagS : null, together: co ? co.together : null };
    }
    const lag = (keys) => keys.map((k) => per[k]?.lagS).filter((x) => x != null);
    const bl = lag(['belly1', 'belly2']), cl = lag(['chest1', 'chest2']);
    const r = (keys) => keys.map((k) => per[k]?.ratio).filter((x) => x != null);
    const bel = r(['belly1', 'belly2']), che = r(['chest1', 'chest2']);
    return {
        abdomenSeen: true, per,
        bellyPhaseRatio: bel.length ? median(bel) : null,
        chestPhaseRatio: che.length ? median(che) : null,
        // Both BELLY phases above both CHEST phases, by at least 30 %.
        separated: bel.length === 2 && che.length === 2 && Math.min(...bel) > 1.3 * Math.max(...che),
        // Timing: in BELLY phases the belly trace lags the chest more (both phases, by >= 0.3 s).
        bellyLagS: bl.length ? median(bl) : null,
        chestLagS: cl.length ? median(cl) : null,
        timingSeparated: bl.length === 2 && cl.length === 2 && Math.min(...bl) >= Math.max(...cl) + 0.3,
        // In CHEST phases a still belly should not copy the chest. If the two traces move
        // identically there (>= 0.9), loose clothing is the likely cause (seen once: loose sweater
        // 0.95-0.97; fitted top <= 0.65).
        tracesCopy: ['chest1', 'chest2'].every((k) => per[k]?.together != null && per[k].together >= 0.9),
    };
}

/**
 * Belly/chest test from the chest trace alone (the camera's belly trace needs the hips in the
 * picture, which a seated laptop view almost never has). Both slow, deep breath types are timed by
 * the app, so the chest trace itself should swing far less when the person breathes with the belly.
 * In the author's 4 usable tests (fitted top) belly-phase chest swing was 0.21-0.40 of the chest-phase
 * swing and every belly phase stayed under 0.6 of every chest phase; the loose-sweater test that the
 * two-trace method also failed gave 0.94.
 * Result: { amps, ratio (belly/chest, median), separated, shallow (chest phases not deeper than a
 * quiet breath: unreliable), tidalX (chest-phase swing in quiet breaths) }.
 */
function chestOnlyBelly(chest, phases, calib) {
    const size = (trace, [a, b]) => {
        const seg = inRange(trace, a - 4000, b + 4000);
        if (seg.length < 30) return null;
        const ma = movingAverage(seg, 8000);
        const d = seg.map((p, i) => ({ t: p.t, v: p.v - ma[i].v })).filter((p) => p.t >= a + 4000 && p.t <= b).map((p) => p.v);
        return d.length > 20 ? quantile(d, 0.9) - quantile(d, 0.1) : null;
    };
    const amps = {};
    for (const k of ['belly1', 'belly2', 'chest1', 'chest2']) amps[k] = phases[k] ? size(chest, phases[k]) : null;
    const bel = [amps.belly1, amps.belly2], che = [amps.chest1, amps.chest2];
    if ([...bel, ...che].some((x) => x == null || !(x > 0))) return null;
    const ratio = median(bel) / median(che);
    const tidal = calib && calib.tidalAmp > 0 ? calib.tidalAmp : null;
    return {
        amps, ratio,
        separated: Math.max(...bel) < 0.75 * Math.min(...che),
        tidalX: tidal ? median(che) / tidal : null,
        shallow: tidal ? Math.min(...che) < 0.7 * tidal : false,
    };
}

function movingAverage(trace, winMs) {
    const out = [];
    let j0 = 0, sum = 0, j1 = 0;
    for (let i = 0; i < trace.length; i++) {
        const t = trace[i].t;
        while (j1 < trace.length && trace[j1].t <= t + winMs / 2) { sum += trace[j1].v; j1++; }
        while (trace[j0].t < t - winMs / 2) { sum -= trace[j0].v; j0++; }
        out.push({ t, v: sum / (j1 - j0) });
    }
    return out;
}

/**
 * Breath around the phrase. The SDK's breathing trace is not reliable while
 * you vocalise, so the headline numbers come from the silent moments:
 * the preparatory inhale before the note and the recovery breath after it.
 */
function breathMetrics(chestRaw, talking, onset, offset, calib) {
    if (!chestRaw.length || !calib || !calib.tidalAmp) return null;
    const sign = calib.sign || 1;
    const chest = chestRaw.map((p) => ({ t: p.t, v: sign * p.v }));
    // The preparatory inhale. Usual case: the chest rises right into the note, so
    // take the lowest point 4 s..0.15 s before note-on and the highest point after
    // it up to 0.4 s after note-on (measured camera lag ~0-0.2 s).
    const pre = inRange(chest, onset - 4000, onset - 150);
    if (pre.length < 5) return null;
    let trough = pre.reduce((a, b) => (b.v < a.v ? b : a));
    let peak = inRange(chest, trough.t, onset + 400).reduce((a, b) => (b.v > a.v ? b : a), trough);
    const amp = calib.tidalAmp;
    let prepClear = true;
    // Breathed in earlier and waited (or let air out) before singing: no rise into
    // the note. Look for the fullest point in the 6 s before note-on instead. If
    // that sits at the window edge, the trace is just sloping (often after a
    // movement), and the inhale is reported as unclear.
    if ((peak.v - trough.v) / amp < 0.5) {
        const win = inRange(chest, onset - 6000, onset);
        if (win.length >= 5) {
            const pk = win.reduce((a, b) => (b.v > a.v ? b : a));
            const tr = inRange(chest, pk.t - 5000, pk.t).reduce((a, b) => (b.v < a.v ? b : a), pk);
            if (pk.t - win[0].t < 300 || tr.t === pk.t) prepClear = false;
            else { peak = pk; trough = tr; }
        }
    }
    const atOnset = valueAt(chest, onset);

    const tk = inRange(talking, onset, offset);
    const talkingShare = tk.length ? tk.filter((p) => p.detected).length / tk.length : null;

    const post = inRange(chest, offset, offset + 6000);
    const atOffset = valueAt(chest, offset);
    let recovery = null;
    if (post.length > 5) {
        const top = post.reduce((a, b) => (b.v > a.v ? b : a));
        recovery = { depthX: (top.v - atOffset) / amp, afterS: (top.t - offset) / 1000 };
    }
    return {
        prepClear,
        prepDepthX: prepClear ? (peak.v - trough.v) / amp : null,   // "× your quiet breath"
        prepDurationS: (peak.t - trough.t) / 1000,
        prepPeakBeforeS: Math.max(0, (onset - peak.t) / 1000), // 0 = breathed in right up to the note
        releasedBeforeX: Math.max(0, (peak.v - atOnset) / amp), // breath let out before singing
        chestFallDuringX: (peak.v - atOffset) / amp, // shown as low-confidence
        talkingShare,
        recovery,
    };
}

function pulseMetrics(pulse, onset, offset) {
    const before = inRange(pulse, onset - 15000, onset).map((p) => p.v);
    const after = inRange(pulse, offset, offset + 15000).map((p) => p.v);
    if (!before.length && !after.length) return null;
    return { before: before.length ? mean(before) : null, after: after.length ? mean(after) : null };
}

function analyseAttempt(att, calib, opts = {}) {
    const phrase = livePhrase(att) || findPhrase(att.audio, { near: att.liveOnset ?? null, ...opts });
    if (!phrase) return { ok: false, reason: 'No sustained note found' };
    const target = att.targetMidi ?? autoTarget(att.audio, phrase.onset);
    return {
        ok: true,
        onset: phrase.onset,
        offset: phrase.offset,
        phraseS: (phrase.offset - phrase.onset) / 1000,
        targetMidi: target,
        pitch: target == null ? null : pitchMetrics(att.audio, phrase.onset, phrase.offset, target, { fixedTarget: att.targetMidi != null, band: att.band ?? 30 }),
        // "Singing now" comes from the microphone; older attempts stored the same flags as a copy.
        breath: breathMetrics(att.chest, att.talking || (att.audio || []).map((p) => ({ t: p.t, detected: !!p.f0 })), phrase.onset, phrase.offset, calib),
        pulse: pulseMetrics(att.pulse || [], phrase.onset, phrase.offset),
        camera: measureQuality(att, phrase.onset, phrase.offset, calib),
    };
}

// Camera facts in one time window: share of trace points the SDK marked stable, share of time
// its framing verdict was Ok, the most common framing problem, mean breathing-rate confidence.
function cameraWindow(att, a, b) {
    const pts = (att.chest || []).filter((p) => p.t >= a && p.t <= b && p.s !== undefined);
    const stableShare = pts.length ? pts.filter((p) => p.s).length / pts.length : null;
    let okShare = null, worst = null;
    if (att.valid && att.valid.length) {
        let ok = 0, n = 0; const bad = {};
        let j = 0, cur = null;
        for (let t = a; t <= b; t += 100) {
            while (j < att.valid.length && att.valid[j].t <= t) cur = att.valid[j++].name;
            n++;
            if (cur === 'Ok') ok++; else if (cur) bad[cur] = (bad[cur] || 0) + 1;
        }
        okShare = n ? ok / n : null;
        const top = Object.entries(bad).sort((x, y) => y[1] - x[1])[0];
        if (top && top[1] >= 3) worst = top[0]; // at least 0.3 s of the same problem
    }
    const conf = (att.conf || []).filter((p) => p.t >= a && p.t <= b).map((p) => p.c);
    return {
        stableShare: stableShare == null ? null : +stableShare.toFixed(2),
        okShare: okShare == null ? null : +okShare.toFixed(2),
        worst,
        confMean: conf.length ? +mean(conf).toFixed(0) : null,
    };
}

/*
 * Note verdict. The SDK's own confidence is NOT used here: it rates the breathing *rate* over
 * the last 30 s, and singing (one long exhale, plus the previous note inside that window) pulls
 * it below 45 almost all the time even when the trace is fine (live check, 6 clean notes: 5 flagged).
 * What really spoils the inhale before a note is body movement or bad framing, so we use:
 *  1) the SDK's framing verdict (ExcessiveMotion, ChestNotVisible, ...) around the note;
 *  2) a sanity check on the chest trace: in the 8 s before the note it may not swing by more
 *     than TRACE_JUMP_X quiet breaths (checked on 39 saved notes: catches the two gross
 *     movements, no false alarm; deepest real breaths reached 7.9x).
 */
const TRACE_JUMP_X = 12;
function measureQuality(att, onset, offset, calib) {
    const prep = cameraWindow(att, onset - 4000, onset + 400);
    const note = cameraWindow(att, onset, offset + 3000);
    const unit = calib && calib.tidalAmp;
    const pre = (att.chest || []).filter((p) => p.t >= onset - 8000 && p.t <= onset + 500).map((p) => p.v);
    const swingX = unit && pre.length > 10 ? (Math.max(...pre) - Math.min(...pre)) / unit : null;
    const out = (status, reason, where) => ({ status, reason, where, prep, note, swingX: swingX == null ? null : +swingX.toFixed(1) });
    if (swingX != null && swingX > TRACE_JUMP_X) return out('none', 'TraceJump', 'before');
    const hasFraming = att.valid && att.valid.length;
    if (!hasFraming) return out('unknown', null, null);
    const badPrep = 1 - (prep.okShare ?? 1), badNote = 1 - (note.okShare ?? 1);
    if (badPrep >= 0.2) return out('none', prep.worst || 'Framing', 'before');
    if (prep.worst) return out('partial', prep.worst, 'before');
    if (badNote >= 0.3) return out('partial', note.worst || 'Framing', 'during');
    return out('ok', null, null);
}

/**
 * Personal inhale zone. Singers who sustain well tend to take a similar-sized breath each time
 * (NATS ICVT7, Collyer: lung-volume consistency). Only attempts recorded with the same
 * calibration are comparable ("x your quiet breath" depends on it), and only those whose inhale
 * the camera measured. Zone = the inhales before your longest third of notes (at least 3),
 * their median +- median absolute deviation, at least +-20 %. Spread = how much all your inhales vary.
 */
function measuredInhale(a) {
    const r = a.result;
    return r && r.ok && r.breath && r.breath.prepDepthX != null && r.camera?.status !== 'none'
        && !(r.camera?.status === 'partial' && r.camera.where === 'before');
}
function inhaleZone(attempts, calibAt, { minN = 5 } = {}) {
    const use = attempts.filter((a) => measuredInhale(a) && (calibAt == null || a.calib?.at === calibAt));
    if (use.length < minN) return { ready: false, n: use.length, need: minN - use.length };
    const byLen = [...use].sort((x, y) => y.result.phraseS - x.result.phraseS);
    const best = byLen.slice(0, Math.max(3, Math.round(use.length / 3)));
    const bx = best.map((a) => a.result.breath.prepDepthX);
    const center = median(bx);
    // Median +- the median absolute deviation (robust to one odd breath), at least +-20 %.
    const half = Math.max(median(bx.map((x) => Math.abs(x - center))), 0.2 * center);
    const lo = center - half, hi = center + half;
    const all = use.map((a) => a.result.breath.prepDepthX);
    const spread = (quantile(all, 0.75) - quantile(all, 0.25)) / median(all);
    const inZone = use.filter((a) => a.result.breath.prepDepthX >= lo && a.result.breath.prepDepthX <= hi);
    return {
        ready: true, n: use.length, lo: +lo.toFixed(2), hi: +hi.toFixed(2), center: +center.toFixed(2),
        bestIds: best.map((a) => a.id), bestLenS: +median(best.map((a) => a.result.phraseS)).toFixed(1),
        spread: +spread.toFixed(2), steadiness: spread <= 0.3 ? 'steady' : spread <= 0.6 ? 'varied' : 'very varied',
        inZoneShare: +(inZone.length / use.length).toFixed(2),
    };
}
const zoneVerdict = (x, z) => (x == null || !z || !z.ready ? null : x < z.lo ? 'below' : x > z.hi ? 'above' : 'in');

/**
 * Song mode: split a sung verse into phrases (voiced stretches; gaps shorter than joinGapMs are
 * consonants or word breaks, not breaths) and describe each phrase: its length, the breath
 * taken in the gap before it (camera, "x your quiet breath"), how in tune its held notes were
 * (cents from the nearest semitone), and whether it ended out of air (voice level fell by
 * >= 6 dB in the last 0.6 s, or the last held note sagged >= 20 cents flat).
 */
function songPhrases(audio, { gateDb = -55, joinGapMs = 350, minMs = 600 } = {}) {
    const runs = [];
    let cur = null;
    for (const p of audio) {
        if (!(p.f0 != null && p.db > gateDb)) continue;
        if (cur && p.t - cur.offset <= joinGapMs) cur.offset = p.t;
        else { cur = { onset: p.t, offset: p.t }; runs.push(cur); }
    }
    return runs.map((r) => trimQuietTail(audio, r)).filter((r) => r.offset - r.onset >= minMs);
}

function phraseTuning(audio, onset, offset) {
    const v = inRange(audio, onset + 80, offset - 80).filter((p) => p.f0);
    if (v.length < 10) return null;
    const m = v.map((p) => ({ t: p.t, m: hzToMidi(p.f0), db: p.db }));
    // Held notes only: frames whose pitch moved less than 0.3 semitone over the last 100 ms.
    const held = m.filter((x, i) => i >= 5 && Math.abs(x.m - m[i - 5].m) < 0.3);
    if (held.length < 8) return { cents: null, bias: null, heldShare: held.length / m.length };
    const c = held.map((x) => 100 * (x.m - Math.round(x.m)));
    // End of the phrase: the last held note (frames with the same nearest semitone at the end).
    const lastNote = Math.round(held.at(-1).m);
    let a = held.length - 1;
    while (a > 0 && Math.round(held[a - 1].m) === lastNote && held.at(-1).t - held[a - 1].t < 4000) a--;
    const tail = held.slice(a);
    let endSagCents = null;
    if (tail.length >= 15 && tail.at(-1).t - tail[0].t >= 500) {
        const q = Math.floor(tail.length * 0.4);
        endSagCents = 100 * (median(tail.slice(-q).map((x) => x.m)) - median(tail.slice(0, q).map((x) => x.m)));
    }
    return {
        cents: median(c.map(Math.abs)),
        bias: median(c),
        heldShare: held.length / m.length,
        endSagCents,
    };
}

function analyseSong(att, calib, melody = null) {
    const ph = songPhrases(att.audio);
    if (!ph.length) return { ok: false, reason: 'No singing found' };
    const unit = calib && calib.tidalAmp, sign = (calib && calib.sign) || 1;
    const chest = (att.chest || []).map((p) => ({ t: p.t, v: sign * p.v }));
    const phrases = ph.map((r, i) => {
        const prevOff = i ? ph[i - 1].offset : r.onset - 4000;
        // Breath before the phrase: lowest chest point in the gap, highest point after it up
        // to 0.4 s into the phrase (camera lag).
        let breathX = null, measured = false;
        const gap = inRange(chest, Math.max(prevOff - 200, r.onset - 4000), r.onset - 50);
        const cam = cameraWindow(att, Math.max(prevOff, r.onset - 4000), r.onset + 400);
        const pre = inRange(chest, r.onset - 8000, r.onset + 500).map((p) => p.v);
        const swing = unit && pre.length > 10 ? (Math.max(...pre) - Math.min(...pre)) / unit : null;
        if (unit && gap.length >= 3) {
            const trough = gap.reduce((a, b) => (b.v < a.v ? b : a));
            const peak = inRange(chest, trough.t, r.onset + 400).reduce((a, b) => (b.v > a.v ? b : a), trough);
            breathX = (peak.v - trough.v) / unit;
            measured = (cam.okShare == null || cam.okShare >= 0.8) && !(swing != null && swing > TRACE_JUMP_X);
        }
        const tune = phraseTuning(att.audio, r.onset, r.offset);
        const lv = inRange(att.audio, r.onset, r.offset).filter((p) => p.f0);
        const body = median(lv.filter((p) => p.t < r.offset - 600).map((p) => p.db));
        const end = median(lv.filter((p) => p.t >= r.offset - 600).map((p) => p.db));
        const endDropDb = Number.isFinite(body) && Number.isFinite(end) ? body - end : null;
        // Shaky end: frame-to-frame pitch jitter (cents) in the last 0.6 s vs the rest of the phrase.
        const jit = (pts) => {
            const d = [];
            for (let k = 1; k < pts.length; k++) if (pts[k].t - pts[k - 1].t < 60) d.push(Math.abs(1200 * Math.log2(pts[k].f0 / pts[k - 1].f0)));
            return d.length >= 8 ? median(d) : null;
        };
        const jBody = jit(lv.filter((p) => p.t < r.offset - 600)), jEnd = jit(lv.filter((p) => p.t >= r.offset - 600));
        const endShake = jBody != null && jEnd != null && jBody > 0 ? jEnd / jBody : null;
        // End wobble: pitch unsteadiness (|cents - 7-frame mean|) in the last 0.6 s vs the body, log2.
        const wob = (pts) => {
            const c = pts.map((p) => 1200 * Math.log2(p.f0 / 440)), w = [];
            for (let k = 3; k < c.length - 3; k++) { let m = 0; for (let j = -3; j <= 3; j++) m += c[k + j]; w.push(Math.abs(c[k] - m / 7)); }
            return w.length >= 5 ? median(w) : null;
        };
        const wBody = wob(lv.filter((p) => p.t >= r.onset + 200 && p.t < r.offset - 600)), wEnd = wob(lv.filter((p) => p.t >= r.offset - 600));
        const endWobble = wBody > 0 && wEnd != null ? Math.log2(Math.max(wEnd, 0.05) / wBody) : null;
        const strong = tune?.endSagCents != null && tune.endSagCents <= -20;
        return {
            i: i + 1, onset: r.onset, offset: r.offset, lenS: (r.offset - r.onset) / 1000,
            gapS: i ? (r.onset - prevOff) / 1000 : null,
            breathX: measured ? breathX : null, breathRawX: breathX, measured,
            camWorst: cam.worst, tuningCents: tune?.cents ?? null, biasCents: tune?.bias ?? null,
            endSagCents: tune?.endSagCents ?? null, endDropDb, endShake, endWobble, strong,
        };
    });
    // Running short of air. Where the signs come from:
    //  - one singer's own marks (Enter while singing, 5 verses, 8 marked of 29 phrases >= 1.2 s): the
    //    voice did NOT fade at the end (pushing through), so "faded >= 6 dB" is only a shown sign;
    //  - YouTube one-breath challenges (17 runs sung until the air ran out, voice separated from the
    //    music) vs normal performances of the same songs (90 phrases), and the user's 38 long notes
    //    sung to the end of the breath: in the last 0.6 s the pitch gets unsteadier than in the rest
    //    of the phrase (long notes: 87 %);
    //  - the body: after running short you take a bigger breath.
    // Rule: within one song, z(end wobble) + z(breath before the next phrase) >= 1 (needs >= 5
    // phrases), or the last held note sagged >= 20 cents. On the singer's marks: 5 of 8 found,
    // 4 false alarms in 21 (AUC 0.74); the 1-SD threshold was one of three tried on those marks.
    // One singer: a hint, not a measurement.
    const marks = (att.marks || []).map((m) => (typeof m === 'number' ? m : m.t));
    const zOf = (vals) => {
        const x = vals.filter(Number.isFinite);
        if (x.length < 5) return vals.map(() => null);
        const m = x.reduce((a, b) => a + b, 0) / x.length, sd = Math.sqrt(x.reduce((a, b) => a + (b - m) ** 2, 0) / x.length) || 1;
        return vals.map((v) => (Number.isFinite(v) ? (v - m) / sd : 0));
    };
    const long = phrases.map((q) => q.lenS >= 1.2);
    const zW = zOf(phrases.map((q, k) => (long[k] && q.endWobble != null ? q.endWobble : NaN)));
    const zA = zOf(phrases.map((q, k) => (long[k] && phrases[k + 1]?.breathX != null ? phrases[k + 1].breathX : NaN)));
    phrases.forEach((q, k) => {
        const next = phrases[k + 1];
        const signs = [];
        const score = long[k] && zW[k] != null && zA[k] != null ? zW[k] + zA[k] : null;
        if (long[k] && zW[k] != null && zW[k] >= 0.75) signs.push('unsteady end');
        if (long[k] && zA[k] != null && zA[k] >= 0.75) signs.push('bigger breath after');
        if (q.endDropDb != null && q.endDropDb >= 6) signs.push('voice faded');
        q.signs = signs; q.shortScore = score;
        q.outOfAir = q.strong || (score != null && score >= 1);
        if (q.strong) q.why = 'went flat'; else if (q.outOfAir) q.why = signs.filter((x) => x !== 'voice faded').join(' + ') || 'unsteady end, bigger breath after';
        // A mark belongs to the phrase it was pressed in, or to the last phrase before it.
        // (live: one press came 5.3 s after the line, in a long pause, so no time limit before the next line)
        q.marked = marks.some((t) => t >= q.onset && (next ? t < next.onset : t <= q.offset + 8000));
    });
    // Notes. Without a reference melody: tuning of each held note (cents from the nearest
    // semitone, so vibrato averages out) and held notes outside the key guessed from the whole
    // verse (a wrong note, or a blue note on purpose). With a reference melody (MIDI file): each
    // melody note is compared with what was sung on it after lining the two up in time and key.
    // A cappella, a whole verse can sit a little off concert pitch (A = 440 Hz) without being out
    // of tune, so notes are measured from the verse's own tuning (circular mean of the cents), and
    // notes more than an octave from the verse's median pitch are tracker errors, not singing.
    const raw = sungNotes(att.audio, ph[0].onset, ph.at(-1).offset);
    const midM = median(raw.map((x) => x.m));
    const ang = raw.reduce((a, x) => [a[0] + Math.cos((2 * Math.PI * x.cents) / 100), a[1] + Math.sin((2 * Math.PI * x.cents) / 100)], [0, 0]);
    const tuningOffset = raw.length ? (100 * Math.atan2(ang[1], ang[0])) / (2 * Math.PI) : 0;
    const notes = raw.filter((x) => Math.abs(x.m - midM) <= 12).map((x) => {
        const m2 = x.m - tuningOffset / 100;
        return { ...x, m: m2, cents: 100 * (m2 - Math.round(m2)) };
    });
    const key = detectKey(notes);
    let ref = null;
    if (melody && melody.notes && melody.notes.length >= 8) {
        const al = alignMelody(att.audio, ph, melody.notes);
        // Accepted unless the match is clearly bad: the lined-up pitch must be close on average
        // (cost: mean semitones per 0.1 s, capped at 3, at most 1.0) and at least 60 % of the judged
        // notes must be the right note (within 70 cents). A stricter test against the melody's own
        // notes shuffled was tried: on "Far From Any Road" (a few notes, much repeated) it refused
        // the right melody for 4 of 5 verses, so it is reported (chanceCost) but not required.
        // Short phrases sung out of order can fit a different melody with similar steps.
        const rightNote = al ? al.notes.filter((x) => Math.abs(x.errCents) <= 70 || !x.mostlyOff).length / Math.max(1, al.notes.length) : 0;
        ref = !al || al.notes.length < 5 ? { ok: false, why: 'too little singing to match' }
            : al.cost > 1.0 || rightNote < 0.6 ? { ok: false, why: 'what you sang does not follow this melody', cost: al.cost }
            : { ok: true, ...al };
    }
    for (const q of phrases) {
        const pn = notes.filter((x) => x.t0 >= q.onset && x.t1 <= q.offset);
        q.noteCents = pn.length >= 2 ? median(pn.map((x) => Math.abs(x.cents))) : null;
        q.offKey = key && !ref?.ok ? [...new Set(pn.filter((x) => x.t1 - x.t0 >= 250 && !inScale(key, x.m)).map((x) => noteName(x.m)))] : [];
        q.issues = [];
        if (q.outOfAir) q.issues.push('air');
        if (ref?.ok) {
            q.refNotes = ref.notes.filter((x) => { const c = (x.t0 + x.t1) / 2; return c >= q.onset && c <= q.offset; })
                .map((x) => ({ k: x.i, want: x.want, sung: x.sung, errCents: x.errCents, verdict: noteVerdict(x.errCents, x.mostlyOff) }));
            // Both notes are named in the singer's own register (the file may be another voice, an
            // octave or two away; tracker octave errors are folded away).
            q.wrong = q.refNotes.filter((x) => x.verdict === 'wrong').map((x) => {
                const want = x.want + 12 * Math.round((x.sung - x.want) / 12);
                return { want: noteName(want), sung: noteName(want + Math.round(x.errCents / 100)) };
            });
            const okish = q.refNotes.filter((x) => x.verdict !== 'wrong');
            q.refCents = okish.length ? median(okish.map((x) => Math.abs(x.errCents))) : null;
            if (q.wrong.length) q.issues.push('note');
        }
        const tc = ref?.ok ? q.refCents : q.noteCents;
        if (tc != null && tc > 35) q.issues.push('tune');
        q.clean = q.issues.length === 0;
    }
    const m = phrases.filter((p) => p.breathX != null);
    const out = phrases.filter((p) => p.outOfAir);
    const okEnd = phrases.filter((p) => !p.outOfAir);
    const medB = (a) => { const x = a.map((p) => p.breathX).filter((v) => v != null); return x.length ? median(x) : null; };
    const tuned = phrases.map((p) => p.tuningCents).filter((v) => v != null);
    return {
        ok: true, phrases,
        durS: (ph.at(-1).offset - ph[0].onset) / 1000,
        tuningCents: tuned.length ? median(tuned) : null,
        longest: phrases.reduce((a, b) => (b.lenS > a.lenS ? b : a)),
        outOfAir: out.map((p) => p.i),
        breathOut: medB(out), breathOk: medB(okEnd),
        breathLen: m.length >= 4 ? pearson(m.map((p) => p.breathX), m.map((p) => p.lenS)) : null,
        measuredShare: phrases.length ? m.length / phrases.length : 0,
        marked: phrases.filter((p) => p.marked).map((p) => p.i),
        hasMarks: marks.length > 0,
        key: key ? { name: key.name, r: +key.r.toFixed(2) } : null,
        tuningOffset: Math.round(tuningOffset),
        ref: ref ? (ref.ok ? { ok: true, mode: ref.mode, shift: ref.shift, octave: ref.octave, cost: ref.cost, matched: ref.matched,
            // Berries out of: the melody's notes from the first to the last one matched (the part you sang),
            // so notes skipped inside it count as missed. total: the whole melody.
            span: ref.notes.length ? Math.max(...ref.notes.map((x) => x.i)) - Math.min(...ref.notes.map((x) => x.i)) + 1 : 0, total: melody.notes.length,
            wrong: phrases.reduce((s2, q) => s2 + (q.wrong?.length || 0), 0) } : ref) : null,
        cleanN: phrases.filter((p) => p.clean).length,
        issueCount: { air: phrases.filter((p) => p.issues.includes('air')).length, note: phrases.filter((p) => p.issues.includes('note')).length, tune: phrases.filter((p) => p.issues.includes('tune')).length },
    };
}

/**
 * "Before you perform" calm-down: compare the resting state before, during and after a slow
 * paced-breathing block. Each snapshot: { pulse, rmssd, baevsky, eda, br } (any may be null).
 * Markers that point to a calmer state after the block: pulse down >= 2 bpm, RMSSD up >= 10 %,
 * Baevsky stress index down >= 10 %, EDA proxy down >= 10 % (all relative to the person's own
 * "before"; no absolute norms). settled = at least 2 calm markers and more calm than not.
 */
function calmSummary(before, after) {
    const rel = (a, b) => (a != null && b != null && a !== 0 ? (b - a) / Math.abs(a) : null);
    const marks = [];
    const add = (name, calm, against) => { if (calm != null) marks.push({ name, calm, against }); };
    if (before.pulse != null && after.pulse != null) {
        const d = after.pulse - before.pulse;
        add('pulse', d <= -2, d >= 2);
    }
    const r = rel(before.rmssd, after.rmssd); if (r != null) add('rmssd', r >= 0.1, r <= -0.1);
    const b = rel(before.baevsky, after.baevsky); if (b != null) add('baevsky', b <= -0.1, b >= 0.1);
    const e = rel(before.eda, after.eda); if (e != null) add('eda', e <= -0.1, e >= 0.1);
    const calm = marks.filter((m) => m.calm).length, against = marks.filter((m) => m.against).length;
    return { markers: marks, calm, against, settled: calm >= 2 && calm > against, measured: marks.length };
}

/**
 * Personal A/B experiment: difference of means (A - B) with a bootstrap 90 % range
 * (resample each condition with replacement; deterministic seed so a result never changes on
 * re-render). clear = the range stays on one side of zero. Needs >= 2 values per condition.
 */
function compareConditions(a, b, { iters = 4000, seed = 12345, level = 0.9 } = {}) {
    a = a.filter(Number.isFinite); b = b.filter(Number.isFinite);
    if (a.length < 2 || b.length < 2) return { ok: false, nA: a.length, nB: b.length };
    let x = seed >>> 0;
    const rnd = () => { x = (x + 0x6D2B79F5) >>> 0; let t = x; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const res = (v) => { let s = 0; for (let i = 0; i < v.length; i++) s += v[Math.floor(rnd() * v.length)]; return s / v.length; };
    const d = [];
    for (let k = 0; k < iters; k++) d.push(res(a) - res(b));
    const lo = quantile(d, (1 - level) / 2), hi = quantile(d, 1 - (1 - level) / 2);
    return {
        ok: true, nA: a.length, nB: b.length, meanA: mean(a), meanB: mean(b), diff: mean(a) - mean(b),
        lo, hi, clear: lo > 0 || hi < 0, sdA: std(a), sdB: std(b),
    };
}

/** Random block order with equal A and B blocks, never the same condition 3 times in a row. */
function blockPlan(nBlocks = 4, rnd = Math.random) {
    for (;;) {
        const p = [...Array(nBlocks / 2).fill('A'), ...Array(nBlocks / 2).fill('B')];
        for (let i = p.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
        if (!/AAA|BBB/.test(p.join(''))) return p;
    }
}

function pearson(xs, ys) {
    const pts = xs.map((x, i) => [x, ys[i]]).filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
    if (pts.length < 4) return null;
    const mx = mean(pts.map((p) => p[0])), my = mean(pts.map((p) => p[1]));
    let sxy = 0, sxx = 0, syy = 0;
    for (const [x, y] of pts) { sxy += (x - mx) * (y - my); sxx += (x - mx) ** 2; syy += (y - my) ** 2; }
    return sxx && syy ? { r: sxy / Math.sqrt(sxx * syy), n: pts.length } : null;
}

/**
 * Live signs that the air is running low, from the microphone only (the camera trace is not used
 * while you sing). Compared with the steady start of the note (0.7-2.5 s after note-on), over the
 * last 0.8 s: the voice is `dropDb` quieter, or the pitch sits `sagCents` lower (falling air
 * pressure lowers both). Judged from 3 s into the note. Returns null while it cannot tell.
 * Checked on 49 recorded long notes of two singers (shown after 0.4 s in a row): it came up in 25,
 * mostly in the second half of the note, and before the middle in 4 (3 dB / 15 cents: 19 of 35 early).
 */
function airSigns(audio, onset, now, { dropDb = 5, sagCents = 30 } = {}) {
    if (now - onset < 3000) return null;
    const steady = [], last = [];
    for (let i = audio.length - 1; i >= 0; i--) {
        const p = audio[i];
        if (p.t < onset + 700) break;
        if (!p.f0 || p.t > now) continue;
        if (p.t >= now - 800) last.push(p);
        if (p.t <= onset + 2500) steady.push(p);
    }
    if (steady.length < 20 || last.length < 15) return null;
    const dbDrop = median(steady.map((p) => p.db)) - median(last.map((p) => p.db));
    const sag = 1200 * Math.log2(median(last.map((p) => p.f0)) / median(steady.map((p) => p.f0)));
    return { dbDrop, sagCents: sag, low: dbDrop >= dropDb || sag <= -sagCents };
}

/**
 * Typical note length for the air predictor: the median of your last five long notes (at least
 * `minS` seconds; short tries and false starts say nothing about your air), 8 s until there are 3.
 * Notes in time order, oldest first.
 */
function typicalNoteS(attempts, { minS = 4 } = {}) {
    const lens = attempts.filter((a) => a.result?.ok && a.result.phraseS >= minS).map((a) => a.result.phraseS);
    return lens.length >= 3 ? median(lens.slice(-5)) : 8;
}

const meanAbsDiff = (a) => { let s = 0; for (let i = 1; i < a.length; i++) s += Math.abs(a[i] - a[i - 1]); return a.length > 1 ? s / (a.length - 1) : NaN; };
function slopePerS(pts) {
    const n = pts.length; if (n < 5) return NaN;
    const mt = pts.reduce((s, p) => s + p.t, 0) / n, mv = pts.reduce((s, p) => s + p.v, 0) / n;
    let sxy = 0, sxx = 0; for (const p of pts) { sxy += (p.t - mt) * (p.v - mv); sxx += (p.t - mt) ** 2; }
    return sxx ? (sxy / sxx) * 1000 : NaN;
}
const AIR_CAM_LAG_MS = 300; // the newest camera points are left out: they may still be settling

/**
 * Features for the air predictor at time `now` of a note that began at `onset` (all causal).
 * Microphone: dbDrop (dB below the steady start, last 0.8 s), sag (cents flat), shimmer (log ratio of
 * frame-to-frame level change, last 0.8 s vs the steady start), dbFromPeak (dB below the loudest
 * half-second so far). Time: tRel = seconds held / your typical note (typicalNoteS).
 * Camera (only if `calib.tidalAmp` and a chest trace): spentX = how far the chest has come down since
 * the inhale peak around note-on, in quiet breaths. Returns null while it cannot tell (as airSigns).
 */
function airFeatures(audio, chest, onset, now, { typLenS = 8, calib = null } = {}) {
    if (now - onset < 3000) return null;
    const steady = [], last = [], since = [];
    for (let i = audio.length - 1; i >= 0; i--) {
        const p = audio[i];
        if (p.t < onset + 700) break;
        if (!p.f0 || p.t > now) continue;
        since.push(p);
        if (p.t > now - 800) last.push(p);
        if (p.t <= onset + 2500) steady.push(p);
    }
    if (steady.length < 20 || last.length < 15) return null;
    steady.reverse(); last.reverse(); since.reverse();
    const sDb = steady.map((p) => p.db), lDb = last.map((p) => p.db);
    const dbDrop = median(sDb) - median(lDb);
    const sag = -1200 * Math.log2(median(last.map((p) => p.f0)) / median(steady.map((p) => p.f0)));
    const shimmer = Math.log((meanAbsDiff(lDb) + 0.05) / (meanAbsDiff(sDb) + 0.05));
    const sm = [];
    for (let k = 0; k + 10 <= since.length; k += 5) sm.push(median(since.slice(k, k + 10).map((p) => p.db)));
    const dbFromPeak = sm.length ? Math.max(...sm) - median(lDb) : 0;
    const f = { dbDrop, sag, shimmer, dbFromPeak, tRel: (now - onset) / 1000 / Math.max(1, typLenS), spentX: null };
    const amp = calib?.tidalAmp, sign = calib?.sign || 1;
    if (amp && chest && chest.length) {
        let peak = -Infinity, nPre = 0;
        for (const p of chest) if (p.t >= onset - 1500 && p.t <= onset + 400) { nPre++; peak = Math.max(peak, sign * p.v); }
        const lastT = chest[chest.length - 1].t, end = Math.min(now - AIR_CAM_LAG_MS, lastT);
        const win = end >= now - 1500 ? chest.filter((p) => p.t <= end && p.t >= end - 1500) : [];
        if (nPre >= 5 && win.length >= 30) f.spentX = (peak - median(win.slice(-8).map((p) => sign * p.v))) / amp;
    }
    return f;
}

/*
 * Air predictor: chance that the note ends within 2 s. Logistic models fitted on 71 long notes
 * (>= 4 s) of the main singer, scored every 0.25 s (research_tools/airpred/REPORT.md). Validated
 * leave-one-day-out: AUC 0.69 (95 % CI 0.63-0.77) against 0.58 (0.52-0.64) for airSigns alone;
 * warned 0.5-4 s before the end in 37 of 71 notes (airSigns: 16). Most of the gain is the time term:
 * seconds held / typical note alone scores 0.70; the voice and chest terms add no measurable AUC but
 * fewer too-early warnings (16 vs 21). The camera model is used only while the chest trace is valid;
 * otherwise the microphone model. Weights are in raw units.
 */
const AIR_MODEL = {
    mic: { b: -1.6115, w: { tRel: 1.1210, dbDrop: 0.04137, shimmer: 0.3619, dbFromPeak: -0.03450 } },
    cam: { b: -2.1550, w: { tRel: 1.5545, dbDrop: 0.06158, shimmer: 0.4199, dbFromPeak: -0.04842, spentX: 0.18609 } },
    threshold: 0.275,
};
const clip50 = (v) => Math.max(-50, Math.min(50, Number.isFinite(v) ? v : 0));
function airRisk(audio, chest, onset, now, { typLenS = 8, calib = null, cameraOk = false, model = AIR_MODEL } = {}) {
    const f = airFeatures(audio, chest, onset, now, { typLenS, calib: cameraOk ? calib : null });
    if (!f) return null;
    const useCam = cameraOk && f.spentX != null;
    const m = useCam ? model.cam : model.mic;
    let z = m.b;
    for (const [k, w] of Object.entries(m.w)) z += w * clip50(f[k]);
    const p = 1 / (1 + Math.exp(-z));
    return { p, low: p >= model.threshold, camera: useCam, features: f };
}

/**
 * Is a sound one long note, or something else (a short sound, talking, a run of notes)? Used when
 * Jazzper listens without a button: only one steady note of at least `minS` seconds is counted.
 * Returns null for a note, or a short reason it was not counted.
 */
function notOneNote(audio, onset, offset, { minS = 1.5, maxSpreadCents = 150, minVoiced = 0.75 } = {}) {
    if ((offset - onset) / 1000 < minS) return 'shorter than 1.5 s';
    const seg = inRange(audio, onset + 300, offset);
    if (seg.length < 20) return 'shorter than 1.5 s';
    const voiced = seg.filter((p) => p.f0);
    if (voiced.length / seg.length < minVoiced) return 'not one steady sound (talking?)';
    const c = voiced.map((p) => 1200 * Math.log2(p.f0 / 440));
    const mid = median(c);
    const folded = c.map((v) => (Math.abs(v - mid) > 700 ? v - 1200 * Math.round((v - mid) / 1200) : v)); // octave slips
    const sm = rollingMedian(folded, 9);
    // Judged on the start only: a real note begins steady and may drift later; talking or a tune never
    // holds one pitch for its first second and a half.
    const head = sm.filter((_, i) => voiced[i].t >= onset + 700 && voiced[i].t <= onset + 2000); // after the scoop into the note
    if (head.length >= 10 && quantile(head, 0.9) - quantile(head, 0.1) > maxSpreadCents) return 'more than one note (talking or a tune?)';
    return null;
}

module.exports = {
    airSigns, airFeatures, airRisk, typicalNoteS, AIR_MODEL, notOneNote,
    median, mean, std, quantile, valueAt, movingAverage,
    findPhrase, autoTarget, pitchMetrics, vibrato, bellyChest, chestOnlyBelly, calibrate, inhales, breathCheck, breathMetrics, pulseMetrics,
    analyseAttempt, pearson, measureQuality, coordination, calmSummary, songPhrases, analyseSong, compareConditions, blockPlan, inhaleZone, zoneVerdict, measuredInhale,
};
