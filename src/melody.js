// Melody tools for song mode: read a MIDI file, guess the key of what was sung, and line up a
// sung verse with a reference melody. Pure functions, no DOM.
//
// Reference: a Standard MIDI File (.mid). The singer may sing in another key or octave and at
// another tempo, so the sung pitch is matched to the melody by dynamic time warping (DTW) over
// pitch classes, trying all 12 transpositions.

'use strict';

const NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const noteName = (m) => `${NAMES[((Math.round(m) % 12) + 12) % 12]}${Math.floor(Math.round(m) / 12) - 1}`;
const median = (a) => {
    if (!a.length) return NaN;
    const s = [...a].sort((x, y) => x - y), k = s.length >> 1;
    return s.length % 2 ? s[k] : 0.5 * (s[k - 1] + s[k]);
};
const fold = (d) => d - 12 * Math.round(d / 12); // semitones, into [-6, 6]

// ------------------------------------------------------------------ MIDI file
/**
 * Parse a Standard MIDI File. Returns { tracks: [{ name, channel, notes: [{t, d, midi}] }] } with
 * times in seconds (tempo changes applied). Each track/channel pair with notes becomes one entry;
 * the drum channel (10) is left out. Throws on a file that is not MIDI.
 */
function parseMidi(bytes) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let p = 0;
    const u32 = () => { const v = (b[p] << 24 | b[p + 1] << 16 | b[p + 2] << 8 | b[p + 3]) >>> 0; p += 4; return v; };
    const u16 = () => { const v = b[p] << 8 | b[p + 1]; p += 2; return v; };
    const str = (n) => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(b[p + i]); p += n; return s; };
    const vlq = () => { let v = 0, c; do { c = b[p++]; v = (v << 7) | (c & 0x7f); } while (c & 0x80 && p < b.length); return v; };
    if (b.length < 14 || str(4) !== 'MThd') throw new Error('not a MIDI file');
    const hl = u32(), start = p;
    const format = u16(), ntrks = u16(), division = u16();
    p = start + hl;
    const smpte = division & 0x8000;
    const tps = smpte ? (256 - (division >> 8)) * (division & 0xff) : null; // ticks per second
    const tpq = smpte ? null : division;
    const tempos = [{ tick: 0, us: 500000 }];
    const raw = []; // {track, ch, name, tick, end, midi}
    const names = [];
    for (let tr = 0; tr < ntrks && p + 8 <= b.length; tr++) {
        if (str(4) !== 'MTrk') break;
        const len = u32(), end = Math.min(b.length, p + len);
        let tick = 0, status = 0;
        const open = new Map(); // ch*128+midi -> [start ticks]
        while (p < end) {
            tick += vlq();
            let s = b[p];
            if (s & 0x80) { p++; status = s; } else s = status; // running status
            if (s === 0xff) {
                const type = b[p++], l = vlq();
                if (type === 0x51 && l === 3) tempos.push({ tick, us: b[p] << 16 | b[p + 1] << 8 | b[p + 2] });
                if (type === 0x03 && !names[tr]) names[tr] = str(l).trim(); else p += l;
                if (type === 0x2f) break;
            } else if (s === 0xf0 || s === 0xf7) { p += vlq(); }
            else {
                const kind = s & 0xf0, ch = s & 0x0f;
                const d1 = b[p++], d2 = kind === 0xc0 || kind === 0xd0 ? 0 : b[p++];
                const key = ch * 128 + d1;
                if (kind === 0x90 && d2 > 0) {
                    if (!open.has(key)) open.set(key, []);
                    open.get(key).push(tick);
                } else if (kind === 0x80 || (kind === 0x90 && d2 === 0)) {
                    const st = open.get(key);
                    if (st && st.length) raw.push({ track: tr, ch, tick: st.shift(), end: tick, midi: d1 });
                }
            }
        }
        p = end;
    }
    tempos.sort((x, y) => x.tick - y.tick);
    const sec = (tick) => {
        if (tps) return tick / tps;
        let s = 0, last = 0, us = tempos[0].us;
        for (const tm of tempos) {
            if (tm.tick >= tick) break;
            s += ((tm.tick - last) * us) / tpq / 1e6; last = tm.tick; us = tm.us;
        }
        return s + ((tick - last) * us) / tpq / 1e6;
    };
    const groups = new Map();
    for (const n of raw) {
        if (n.ch === 9) continue; // drums
        const k = `${n.track}:${n.ch}`;
        if (!groups.has(k)) groups.set(k, { name: names[n.track] || '', track: n.track, channel: n.ch + 1, notes: [] });
        const t = sec(n.tick);
        groups.get(k).notes.push({ t, d: Math.max(0.03, sec(n.end) - t), midi: n.midi });
    }
    const tracks = [...groups.values()].filter((g) => g.notes.length).map((g) => {
        g.notes.sort((x, y) => x.t - y.t || y.midi - x.midi);
        if (!g.name) g.name = `Track ${g.track + 1}${format === 0 ? ` · channel ${g.channel}` : ''}`;
        return g;
    });
    return { format, tracks };
}

/** Top line of a track: where notes overlap, keep the highest and cut the earlier one short. */
function monophonic(notes) {
    const out = [];
    for (const n of [...notes].sort((x, y) => x.t - y.t || y.midi - x.midi)) {
        const last = out.at(-1);
        if (last && n.t < last.t + 0.03) continue;            // a chord: keep the highest (first)
        if (last && last.t + last.d > n.t) last.d = n.t - last.t; // overlap: cut the earlier note
        out.push({ ...n });
    }
    return out;
}

/**
 * Pick the track that is most likely the sung melody: one named vocal/voice/melody/lead/sing,
 * else the most monophonic track (>= 8 notes) with the highest median pitch.
 */
function pickMelodyTrack(tracks) {
    const cand = tracks.map((tr, i) => {
        const n = tr.notes;
        let overl = 0;
        for (let k = 1; k < n.length; k++) if (n[k].t < n[k - 1].t + n[k - 1].d - 0.05) overl++;
        return { i, n: n.length, mono: n.length ? 1 - overl / n.length : 0, med: median(n.map((x) => x.midi)), named: /vocal|voice|melod|lead|sing|vox|мелод|голос/i.test(tr.name) };
    }).filter((c) => c.n >= 8);
    if (!cand.length) return tracks.length ? 0 : -1;
    const named = cand.filter((c) => c.named);
    if (named.length) return named.sort((a, b) => b.n - a.n)[0].i;
    return cand.sort((a, b) => (b.mono >= 0.8) - (a.mono >= 0.8) || b.med - a.med)[0].i;
}

// ------------------------------------------------------------------ sung notes and key
/**
 * Held notes in a stretch of audio: frames whose pitch moved < 0.3 semitone over 100 ms, grouped
 * while they stay on the same nearest semitone. Returns [{t0, t1, m (median, fractional), cents}].
 */
function sungNotes(audio, t0, t1, { minMs = 150 } = {}) {
    const v = audio.filter((p) => p.t >= t0 && p.t <= t1 && p.f0);
    const m = v.map((p) => ({ t: p.t, m: 12 * Math.log2(p.f0 / 440) + 69 }));
    const held = m.filter((x, i) => i >= 5 && Math.abs(x.m - m[i - 5].m) < 0.3 && x.t - m[i - 5].t < 160);
    const out = [];
    let cur = null;
    for (const h of held) {
        const r = Math.round(h.m);
        if (cur && r === cur.r && h.t - cur.last <= 80) { cur.pts.push(h.m); cur.last = h.t; }
        else { cur = { r, t0: h.t, last: h.t, pts: [h.m] }; out.push(cur); }
    }
    return out.filter((n) => n.last - n.t0 >= minMs).map((n) => {
        const mm = median(n.pts);
        return { t0: n.t0, t1: n.last, m: mm, cents: 100 * (mm - Math.round(mm)) };
    });
}

// Krumhansl-Kessler key profiles.
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const SCALE = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10, 11] }; // minor: natural + leading tone

/**
 * Key of a set of held notes (weighted by duration): the best of 24 major/minor profiles.
 * Returns { tonic, mode, name, r, scale: [pitch classes] } or null with fewer than 8 notes.
 */
function detectKey(notes) {
    if (notes.length < 8) return null;
    const h = new Array(12).fill(0);
    for (const n of notes) h[((Math.round(n.m) % 12) + 12) % 12] += Math.max(0.05, (n.t1 - n.t0) / 1000);
    const corr = (prof, k) => {
        const x = h, y = prof.map((_, i) => prof[(i - k + 12) % 12]);
        const mx = x.reduce((a, b) => a + b) / 12, my = y.reduce((a, b) => a + b) / 12;
        let sxy = 0, sxx = 0, syy = 0;
        for (let i = 0; i < 12; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2; }
        return sxx && syy ? sxy / Math.sqrt(sxx * syy) : 0;
    };
    let best = null;
    for (let k = 0; k < 12; k++) for (const mode of ['major', 'minor']) {
        const r = corr(mode === 'major' ? MAJOR : MINOR, k);
        if (!best || r > best.r) best = { tonic: k, mode, r };
    }
    best.name = `${NAMES[best.tonic]} ${best.mode}`;
    best.scale = SCALE[best.mode].map((s) => (s + best.tonic) % 12);
    return best;
}
const inScale = (key, m) => key.scale.includes(((Math.round(m) % 12) + 12) % 12);

// ------------------------------------------------------------------ alignment with a melody
/**
 * Line up what was sung with a reference melody.
 *   audio:   [{t (ms), f0}] of the song;  spans: [{onset, offset}] sung phrases (ms)
 *   melody:  [{t (s), d (s), midi}] monophonic reference
 * Steady sung pitch is binned at 100 ms; the melody is sampled at 100 ms. Subsequence DTW (a
 * stretch may be any part of the melody) with cost = pitch-class distance in semitones (capped
 * at 3), a small extra cost for stretching, and the best of 12 transpositions for the whole song.
 * Two ways are tried: the verse in order (one alignment) and each phrase on its own (lines sung
 * out of order, a chorus repeated); phrase by phrase wins only when it fits clearly better.
 * The path gives a time map (file -> voice), smoothed, and each melody note is then checked
 * against the held frames sung where its neighbours put it.
 * Returns { mode, shift (semitones, sung - file), octave, tuningCents, cost, matched, notes:
 * [{i, t0, t1, want, sung, errCents, mostlyOff}] } or null when there is too little to match.
 */
function alignMelody(audio, spans, melody, { binMs = 100, stretch = 0.25, phraseStretch = 0.25 } = {}) {
    const steadyBins = (sp) => {
        const out = [];
        for (let t = sp.onset; t < sp.offset; t += binMs) {
            const f = audio.filter((p) => p.t >= t && p.t < t + binMs && p.f0).map((p) => 12 * Math.log2(p.f0 / 440) + 69);
            // Only steady bins: slides between notes and scoops belong to no melody note.
            if (f.length >= 2 && Math.max(...f) - Math.min(...f) < 0.6) out.push({ t, m: median(f) });
        }
        return out;
    };
    // Held frames (pitch moved < 0.3 semitone over 100 ms), 20 ms apart: what notes are judged on.
    const heldFrames = (sp) => {
        const v = audio.filter((p) => p.t >= sp.onset && p.t <= sp.offset && p.f0).map((p) => ({ t: p.t, m: 12 * Math.log2(p.f0 / 440) + 69 }));
        return v.filter((x, k) => k >= 5 && Math.abs(x.m - v[k - 5].m) < 0.3 && x.t - v[k - 5].t < 160);
    };
    let R = [];
    const sample = (mel) => { const out = []; mel.forEach((n, i) => { for (let t = n.t; t < n.t + n.d - 1e-6; t += binMs / 1000) out.push({ i, m: n.midi, t }); }); return out; };
    R = sample(melody);
    const m = R.length, cap = 3;
    if (m < 10) return null;
    const dtw = (S, shift, keepPath, st = stretch) => {
        const n = S.length;
        let prev = new Float64Array(m), cur = new Float64Array(m);
        const back = keepPath ? new Uint8Array(n * m) : null;
        const c = (i, j) => Math.min(cap, Math.abs(fold(S[i].m - R[j].m - shift)));
        for (let j = 0; j < m; j++) prev[j] = c(0, j); // free start anywhere in the melody
        for (let i = 1; i < n; i++) {
            for (let j = 0; j < m; j++) {
                let best = prev[j] + st, dir = 1;                  // sung longer than the file
                if (j && prev[j - 1] <= best) { best = prev[j - 1]; dir = 0; } // diagonal
                if (j && cur[j - 1] + st < best) { best = cur[j - 1] + st; dir = 2; } // skipped file time
                cur[j] = best + c(i, j);
                if (back) back[i * m + j] = dir;
            }
            [prev, cur] = [cur, prev];
        }
        let jEnd = 0;
        for (let j = 1; j < m; j++) if (prev[j] < prev[jEnd]) jEnd = j;
        if (!keepPath) return { sum: prev[jEnd] };
        const pairs = [];
        let i = n - 1, j = jEnd;
        while (i >= 0) {
            pairs.push([i, j]);
            if (i === 0) break;
            const d = back[i * m + j];
            if (d === 0) { i--; j--; } else if (d === 1) i--; else j--;
        }
        return { sum: prev[jEnd], pairs };
    };
    // segs: lists of spans aligned together. Segments with too little steady singing are left out.
    const tryMode = (segs, minBins, st = stretch) => {
        const parts = segs.map((g) => ({ spans: g, S: g.flatMap(steadyBins) })).filter((g) => g.S.length >= minBins);
        const N = parts.reduce((a, g) => a + g.S.length, 0);
        if (N < 10) return null;
        let best = null;
        for (let s = -6; s < 6; s++) {
            const sum = parts.reduce((a, g) => a + dtw(g.S, s, false, st).sum, 0);
            if (!best || sum < best.sum) best = { sum, shift: s };
        }
        for (const g of parts) g.pairs = dtw(g.S, best.shift, true, st).pairs;
        // Octave: how far the sung pitch sits from the file once the key shift is applied.
        const octave = Math.round(median(parts.flatMap((g) => g.pairs.map(([a, bb]) => g.S[a].m - R[bb].m - best.shift))) / 12);
        const notes = [];
        for (const g of parts) {
            // Time map file -> voice, smoothed (running median over +-0.7 s, symmetric so the ends
            // are not pulled inwards, then kept increasing): a wrong note cannot hide by being skipped.
            const byJ = new Map();
            for (const [a, bb] of g.pairs) { if (!byJ.has(bb)) byJ.set(bb, []); byJ.get(bb).push(g.S[a].t); }
            let an = [...byJ.entries()].sort((x, y) => x[0] - y[0]).map(([bb, ts]) => ({ f: R[bb].t, s: median(ts) }));
            an = an.map((x, k) => { const hw = Math.min(7, k, an.length - 1 - k); return { f: x.f, s: median(an.slice(k - hw, k + hw + 1).map((y) => y.s)) }; });
            for (let k = 1; k < an.length; k++) an[k].s = Math.max(an[k].s, an[k - 1].s);
            const sungAt = (f) => {
                if (f < an[0].f - 0.15 || f > an.at(-1).f + 0.15) return null;
                let k = 1;
                while (k < an.length - 1 && an[k].f < f) k++;
                const a = an[k - 1], b = an[k] || a;
                return b.f === a.f ? a.s : a.s + ((f - a.f) / (b.f - a.f)) * (b.s - a.s);
            };
            const H = g.spans.flatMap(heldFrames);
            const first = Math.min(...g.pairs.map((q) => R[q[1]].i)), last = Math.max(...g.pairs.map((q) => R[q[1]].i));
            for (let k = first; k <= last; k++) {
                const nt = melody[k], a = sungAt(nt.t), b = sungAt(nt.t + nt.d);
                if (a == null || b == null || b - a < 100) continue;
                const edge = b - a >= 400 ? 0.2 * (b - a) : 0; // long notes: the middle 60 %, away from the slides
                const pts = H.filter((x) => x.t >= a + edge && x.t <= b - edge);
                if (pts.length < 5) continue; // nothing steady sung there (a breath, a slide): not judged
                const want = nt.midi + best.shift + 12 * octave;
                const errs = pts.map((x) => fold(x.m - want));
                notes.push({ i: k, t0: a, t1: b, want, sung: median(pts.map((x) => x.m)), err: median(errs), errs });
            }
        }
        return { shift: best.shift, octave, cost: best.sum / N, notes, segments: parts.length };
    };
    const whole = tryMode([spans], 10);
    const per = spans.length > 1 ? tryMode(spans.map((sp) => [sp]), 8, phraseStretch) : null;
    let res, mode, segs;
    if (whole && !(per && per.cost < whole.cost - 0.15)) { res = whole; mode = 'in order'; segs = [spans]; }
    else if (per) { res = per; mode = 'phrase by phrase'; segs = spans.map((sp) => [sp]); } else return null;
    // Chance level: the same melody with its notes shuffled (same rhythm and notes, wrong order),
    // three times. With enough freedom almost any melody fits short phrases somewhat; the real one
    // must fit clearly better than its own scrambled versions.
    const real = R;
    let rs = 99991;
    const rnd = () => { rs = (rs * 16807) % 2147483647; return rs / 2147483647; };
    const nulls = [];
    for (let k = 0; k < 3; k++) {
        const pitches = melody.map((x) => x.midi);
        for (let a = pitches.length - 1; a > 0; a--) { const b = Math.floor(rnd() * (a + 1)); [pitches[a], pitches[b]] = [pitches[b], pitches[a]]; }
        R = sample(melody.map((x, q) => ({ ...x, midi: pitches[q] })));
        const r = mode === 'in order' ? tryMode(segs, 10) : tryMode(segs, 8, phraseStretch);
        if (r) nulls.push(r.cost);
    }
    R = real;
    const chanceCost = nulls.length ? Math.min(...nulls) : null;
    // The whole verse may sit a little off concert pitch: measure from its own tuning (median of
    // the notes that are near the right one).
    const near = res.notes.filter((x) => Math.abs(x.err) < 0.7).map((x) => x.err);
    const tuning = near.length >= 3 ? median(near) : 0;
    for (const x of res.notes) {
        x.errCents = Math.round(100 * fold(x.err - tuning)); x.sung -= tuning;
        // A different note only if most of the time on it was off by more than 70 cents.
        x.mostlyOff = x.errs.filter((e) => Math.abs(fold(e - tuning)) > 0.7).length >= 0.6 * x.errs.length;
        delete x.err; delete x.errs;
    }
    res.notes.sort((a, b) => a.t0 - b.t0);
    return { mode, shift: res.shift, octave: res.octave, tuningCents: Math.round(100 * tuning), cost: +res.cost.toFixed(2), matched: res.notes.length, notes: res.notes,
        wholeCost: whole ? +whole.cost.toFixed(2) : null, phraseCost: per ? +per.cost.toFixed(2) : null,
        chanceCost: chanceCost == null ? null : +chanceCost.toFixed(2) };
}

/** Same note within 35 cents; 35-70 off; more than 70 cents: a different note. */
const noteVerdict = (errCents, mostlyOff = true) => (Math.abs(errCents) <= 35 ? 'ok' : Math.abs(errCents) <= 70 || !mostlyOff ? 'off' : 'wrong');

module.exports = { parseMidi, monophonic, pickMelodyTrack, sungNotes, detectKey, inScale, alignMelody, noteVerdict, noteName, NAMES };
