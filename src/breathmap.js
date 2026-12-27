// Breath map across repeats of one song: phrase x attempt, how each phrase ended, where the breath
// before it came late, and one takeaway. Pure (no DOM), so it is tested on its own.
//
// Rows are the phrases of a reference attempt: the latest one with the most common number of
// phrases (so the numbering stays put while you practise). Each phrase of another attempt goes to
// the reference phrase it belongs to:
//   - by the melody notes both were matched to (when both attempts were checked against a melody);
//   - otherwise by where it lies within the song (share of the way from the first onset to the last offset).
// Two phrases in one row = you took an extra breath inside it; an empty row = you sang it in one
// breath with a neighbouring phrase.
'use strict';

const STATE_ORDER = ['air', 'note', 'tune', 'clean']; // the first one present wins
const LATE_GAP_S = 0.6; // a breath snatched in a pause under 0.6 s: "quick" in the phrase table

const stateOf = (p) => STATE_ORDER.find((k) => (k === 'clean' ? true : (p.issues || []).includes(k)));
const worst = (a, b) => (STATE_ORDER.indexOf(a) <= STATE_ORDER.indexOf(b) ? a : b);
const lateBreath = (p) => p.gapS != null && p.gapS < LATE_GAP_S;
const median = (a) => { const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : null; };

function melodySpan(p) {
    const ks = (p.refNotes || []).map((x) => x.k).filter(Number.isInteger);
    return ks.length ? [Math.min(...ks), Math.max(...ks)] : null;
}
// A phrase's place in the song as a share of the way from the first onset to the last offset.
function relSpan(r, p) {
    const ph = r.phrases, a = ph[0].onset, b = ph.at(-1).offset;
    return b > a ? [(p.onset - a) / (b - a), (p.offset - a) / (b - a)] : [0, 1];
}

/** Which reference row each phrase of `r` goes to (array of row indices, one per phrase). */
function mapPhrases(ref, r) {
    if (r === ref) return r.phrases.map((_, i) => i);
    const refSpans = ref.ref?.ok ? ref.phrases.map(melodySpan) : null;
    const useMelody = refSpans && r.ref?.ok && refSpans.filter(Boolean).length >= ref.phrases.length / 2;
    const refPos = ref.phrases.map((p) => relSpan(ref, p));
    return r.phrases.map((p) => {
        const sp = useMelody ? melodySpan(p) : null;
        if (sp) {
            // The reference phrase sharing the most melody notes; else the one nearest in the melody.
            let best = -1, bestOv = 0, bestD = Infinity;
            refSpans.forEach((q, j) => {
                if (!q) return;
                const ov = Math.min(sp[1], q[1]) - Math.max(sp[0], q[0]) + 1;
                const d = Math.abs((sp[0] + sp[1]) / 2 - (q[0] + q[1]) / 2);
                if (ov > bestOv || (ov === bestOv && bestOv <= 0 && d < bestD)) { best = j; bestOv = ov; bestD = d; }
            });
            if (best >= 0) return best;
        }
        // By position: the reference phrase it overlaps most in the song's own time (so both halves
        // of a phrase split by an extra breath land on it); else the nearest one.
        const [x0, x1] = relSpan(r, p);
        let j = 0, bestOv = -Infinity;
        refPos.forEach(([a, b], k) => { const ov = Math.min(x1, b) - Math.max(x0, a); if (ov > bestOv + 1e-9) { bestOv = ov; j = k; } });
        return j;
    });
}

/**
 * songs: attempts at one song (records with .result from analyseSong), oldest first.
 * Returns null with fewer than 2 analysed attempts. Otherwise:
 *   rows:  [{ i }]  reference phrase numbers
 *   cols:  [{ id, n, createdAt }]
 *   cells: cells[row][col] = { state: 'clean'|'air'|'note'|'tune'|'joined', late, split, phrases: [i...] }
 *   refN:  the attempt whose phrases are the rows; how: 'melody'|'position'|'mixed'
 */
function songGrid(songs, { maxCols = 10 } = {}) {
    const ok = songs.filter((s) => s.result?.ok && s.result.phrases?.length).slice(-maxCols);
    if (ok.length < 2) return null;
    const counts = {};
    for (const s of ok) counts[s.result.phrases.length] = (counts[s.result.phrases.length] || 0) + 1;
    const modal = Math.max(...Object.values(counts));
    const refSong = [...ok].reverse().find((s) => counts[s.result.phrases.length] === modal);
    const ref = refSong.result;
    const rows = ref.phrases.map((p) => ({ i: p.i }));
    const hows = new Set();
    const cells = rows.map(() => ok.map(() => null));
    ok.forEach((s, c) => {
        const r = s.result, map = mapPhrases(ref, r);
        if (s !== refSong) hows.add(ref.ref?.ok && r.ref?.ok ? 'melody' : 'position');
        r.phrases.forEach((p, k) => {
            const j = map[k], cur = cells[j][c];
            if (!cur) cells[j][c] = { state: stateOf(p), late: lateBreath(p), split: false, phrases: [p.i] };
            else { cur.state = worst(cur.state, stateOf(p)); cur.split = true; cur.phrases.push(p.i); }
        });
        for (let j = 0; j < rows.length; j++) if (!cells[j][c]) cells[j][c] = { state: 'joined', late: false, split: false, phrases: [] };
    });
    return {
        rows, cells, refN: refSong.n, refId: refSong.id,
        cols: ok.map((s) => ({ id: s.id, n: s.n, createdAt: s.createdAt })),
        how: hows.size === 2 ? 'mixed' : [...hows][0] || 'position',
        songs: ok,
    };
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const ISSUE_WORD = { air: 'runs out of air', note: 'has a wrong note', tune: 'goes off pitch' };

/**
 * One-line takeaway from the grid: the phrase that most often runs out of air (or, if none does,
 * the one most often off), how often, what to try, and whether it is getting better.
 * Returns { text, row, kind } or null.
 */
function takeaway(grid) {
    if (!grid) return null;
    const C = grid.cols.length, last = C - 1;
    const sung = (j) => grid.cells[j].filter((x) => x.state !== 'joined').length;
    const cnt = (j, k) => grid.cells[j].filter((x) => x.state === k).length;
    const lastC = (j) => grid.cells[j][last];
    // First a phrase that fails in at least 2 attempts (air first), then any single failure.
    for (const [kind, minN] of [['air', 2], ['note', 2], ['tune', 2], ['air', 1], ['note', 1], ['tune', 1]]) {
        let best = null;
        grid.rows.forEach((row, j) => {
            const n = cnt(j, kind);
            if (!n) return;
            // Most often; then the one that still fails in the latest attempt; then the later phrase.
            const score = n * 10 + (lastC(j).state === kind ? 1 : 0);
            if (!best || score >= best.score) best = { j, n, score };
        });
        if (!best || best.n < minN) continue;
        const j = best.j, row = grid.rows[j], of = sung(j);
        let text = `Phrase ${row.i} ${ISSUE_WORD[kind]} in ${best.n} of ${plural(of, 'attempt', 'attempts')}`;
        if (kind === 'air') {
            const bad = grid.cells[j].filter((x) => x.state === 'air');
            const late = bad.filter((x) => x.late).length, split = grid.cells[j].filter((x) => x.split).length;
            const breaths = grid.songs.map((s, c) => grid.cells[j][c].state === 'air' ? s.result.phrases.find((p) => p.i === grid.cells[j][c].phrases[0])?.breathX : null).filter((v) => v != null);
            const others = grid.songs.flatMap((s) => s.result.phrases.map((p) => p.breathX)).filter((v) => v != null);
            const small = breaths.length >= 2 && others.length >= 4 && median(breaths) < 0.8 * median(others);
            text += late * 2 >= bad.length && late ? ': the breath before it comes late. Breathe earlier, in the pause before it'
                : small ? ': it starts after a smaller breath than your others. Take a fuller breath before it'
                : split ? ': when you add a breath inside it, it holds. Plan that breath place'
                : ': take a fuller breath before it, or plan a breath place inside it';
        } else if (kind === 'note') text += ': listen to that line of the melody once more, then sing it slowly';
        else text += ': sing it a little slower and let each long note settle';
        const st = lastC(j).state;
        if (C >= 3 && st === 'clean' && grid.cells[j].slice(0, last).some((x) => x.state === kind)) text += '. It held in your latest attempt ✓';
        return { text: text + (text.endsWith('✓') ? '' : '.'), row: j, kind };
    }
    return { text: `Every phrase ended clean in ${C === 2 ? 'both' : `all ${C}`} attempts ✓`, row: null, kind: 'clean' };
}

/** Clean phrases in the first and the latest attempt, as shares, for a "getting better?" line. */
function trend(grid) {
    if (!grid) return null;
    const share = (s) => s.result.phrases.filter((p) => stateOf(p) === 'clean').length / s.result.phrases.length;
    const a = grid.songs[0], b = grid.songs.at(-1);
    const ca = a.result.phrases.filter((p) => stateOf(p) === 'clean').length, cb = b.result.phrases.filter((p) => stateOf(p) === 'clean').length;
    const air = (s) => s.result.phrases.filter((p) => stateOf(p) === 'air').length;
    const d = share(b) - share(a);
    return {
        first: { n: a.n, ...(a.sample ? { sample: 1 } : {}), clean: ca, of: a.result.phrases.length, air: air(a) },
        latest: { n: b.n, ...(b.sample ? { sample: 1 } : {}), clean: cb, of: b.result.phrases.length, air: air(b) },
        dir: d > 0.05 ? 'up' : d < -0.05 ? 'down' : 'same',
    };
}

module.exports = { songGrid, takeaway, trend, mapPhrases, stateOf, LATE_GAP_S };
