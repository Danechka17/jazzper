// The staff: real notation for the pitch games. Notes are given as semitones above do (the level's
// start note, a MIDI number); the staff is written in do's key (major, or natural minor for minor
// phrases), in the treble clef from A3 up and the bass clef below. Positions count half line gaps
// from the bottom line: 0 = bottom line, 1 = first space ... 8 = top line; below 0 and above 8 need
// ledger lines.
'use strict';

const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'], NAT = [0, 2, 4, 5, 7, 9, 11];
// Major keys by the pitch class of do: the letter of do and the key signature (+ sharps, - flats).
const MAJOR = { 0: ['C', 0], 1: ['D♭', -5], 2: ['D', 2], 3: ['E♭', -3], 4: ['E', 4], 5: ['F', -1], 6: ['F♯', 6], 7: ['G', 1], 8: ['A♭', -4], 9: ['A', 3], 10: ['B♭', -2], 11: ['B', 5] };
const SHARPS = [3, 0, 4, 1, 5, 2, 6], FLATS = [6, 2, 5, 1, 4, 0, 3]; // letter index, in the order they are written
// Where the signature's signs go in the treble clef (positions; the bass clef is 2 lower).
const SHARP_POS = [8, 5, 9, 6, 3, 7, 4], FLAT_POS = [4, 7, 3, 6, 2, 5, 1];
// The scale steps a continuous pitch slides between (major, natural minor).
const ANCH = { major: [0, 2, 4, 5, 7, 9, 11, 12], minor: [0, 2, 3, 5, 7, 8, 10, 12] };
const SOLFA = { major: ['do', 're', 'mi', 'fa', 'sol', 'la', 'ti'], minor: ['do', 're', 'me', 'fa', 'sol', 'le', 'te'] };

const mod = (a, n) => ((a % n) + n) % n;

/** The written key of a phrase: do (MIDI) and whether it is minor (it has me, le or te). */
function makeKey(doMidi, minor = false, clefWanted = null) {
    const pc = mod(Math.round(doMidi), 12);
    let letter, sig;
    if (minor) { const rel = MAJOR[mod(pc + 3, 12)]; sig = rel[1]; letter = mod(LETTERS.indexOf(rel[0][0]) - 2, 7); }
    else { letter = LETTERS.indexOf(MAJOR[pc][0][0]); sig = MAJOR[pc][1]; }
    const d0 = mod(pc - NAT[letter] + 6, 12) - 6; // do's sharp or flat
    const abs = (Math.floor((Math.round(doMidi) - d0) / 12) - 1) * 7 + letter; // diatonic steps from C0 (C4 = 28)
    const clef = clefWanted || (doMidi >= 57 ? 'treble' : 'bass');
    // treble8: the tenor's treble clef, sounding an octave lower than written (a small 8 under it).
    const bottom = clef === 'treble' ? 4 * 7 + 2 : clef === 'treble8' ? 3 * 7 + 2 : 2 * 7 + 4; // E4, E3 or G2
    const scale = minor ? 'minor' : 'major';
    const sigOf = (l) => (sig > 0 && SHARPS.slice(0, sig).includes(l) ? 1 : sig < 0 && FLATS.slice(0, -sig).includes(l) ? -1 : 0);
    return {
        doMidi, minor, clef, sig, scale,
        /** Steps of a scale note above do (with octaves), or null when it is not in the scale. */
        step(semi) { const o = Math.floor(semi / 12), i = ANCH[scale].indexOf(mod(semi, 12)); return i < 0 ? null : i + 7 * o; },
        /** Staff position of semitones above do; between scale notes it slides. */
        pos(semi) {
            const a = ANCH[scale], o = Math.floor(semi / 12), r = semi - 12 * o;
            let i = 0; while (i < a.length - 2 && r >= a[i + 1]) i++;
            const u = (r - a[i]) / (a[i + 1] - a[i]);
            return abs - bottom + 7 * o + i + u;
        },
        /** The written name of a scale note ('F♯') and the sign to write before it, if any. */
        name(semi) {
            const st = this.step(Math.round(semi)) ?? this.step(Math.round(semi) - 1) ?? 0, l = mod(letter + st, 7);
            const pc2 = mod(Math.round(doMidi + semi), 12), d = mod(pc2 - NAT[l] + 6, 12) - 6;
            const acc = d === 1 ? '♯' : d === -1 ? '♭' : d === 2 ? '𝄪' : d === -2 ? '𝄫' : '';
            const shown = d === sigOf(l) ? '' : d === 0 ? '♮' : acc;
            return { letter: LETTERS[l] + acc, sign: shown };
        },
        solfa(semi) { const st = this.step(Math.round(semi)); return st == null ? '' : SOLFA[scale][mod(st, 7)]; },
        /** The signs of the key signature: [{ sign, pos }]. */
        signature() {
            const lower = clef === 'bass' ? 2 : 0; // treble8 writes the signature as the treble clef
            if (sig > 0) return SHARP_POS.slice(0, sig).map((p) => ({ sign: '♯', pos: p - lower }));
            return FLAT_POS.slice(0, -sig).map((p) => ({ sign: '♭', pos: p - lower }));
        },
    };
}

/** The key for a phrase (semitones above do), in the clef that keeps its notes nearest the middle line. */
function fitKey(doMidi, semis, minor = semis.some((n) => [3, 8, 10].includes(mod(n, 12)))) {
    // The tenor clef only for low voices (do under middle C); higher voices read the plain treble clef.
    const off = (k) => semis.reduce((x, n) => x + Math.abs(k.pos(n) - 4), 0) + (k.clef === 'treble8' && doMidi >= 60 ? 1e3 : 0);
    // Ties go to the plain treble clef, then the bass clef.
    return ['treble', 'bass', 'treble8'].map((c) => makeKey(doMidi, minor, c)).reduce((a, b) => (off(b) < off(a) - 0.01 ? b : a));
}

const SIG_STEP = 0.85; // gaps between the signs of the key signature
const MUSIC_FONT = '"Apple Symbols", "Noto Music", "Segoe UI Symbol", serif';
/** The clef at x; lineY(pos) gives the y of a staff position. */
function drawClef(ctx, key, x, lineY, gap, color) {
    ctx.save(); ctx.fillStyle = color; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    if (key.clef !== 'bass') {
        ctx.font = `${gap * 5.2}px ${MUSIC_FONT}`; ctx.fillText('𝄞', x, lineY(0) - gap * 0.3);
        if (key.clef === 'treble8') { ctx.font = `700 ${gap * 0.8}px "Nunito Sans", system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.fillText('8', x + gap * 1.05, lineY(0) + gap * 1.0); }
    }
    else { ctx.font = `${gap * 3.7}px ${MUSIC_FONT}`; ctx.fillText('𝄢', x, lineY(6) + gap * 1.55); }
    ctx.restore();
}
function drawSignature(ctx, key, x, lineY, gap, color) {
    ctx.save(); ctx.fillStyle = color; ctx.font = `${gap * 1.35}px ${MUSIC_FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    key.signature().forEach((s, i) => ctx.fillText(s.sign, x + i * gap * SIG_STEP, lineY(s.pos) + (s.sign === '♭' ? -gap * 0.25 : 0)));
    ctx.restore();
    return key.signature().length * gap * SIG_STEP;
}
/** A note head at (x, y), tilted as printed; hollow = a soft target not sung yet. */
function drawHead(ctx, x, y, gap, color, alpha = 1) {
    ctx.save(); ctx.globalAlpha *= alpha; ctx.fillStyle = color; ctx.translate(x, y); ctx.rotate(-0.35);
    ctx.beginPath(); ctx.ellipse(0, 0, gap * 0.37, gap * 0.26, 0, 0, 2 * Math.PI); ctx.fill(); ctx.restore();
}
/** A written note: head, stem (up below the middle line, down from it), the sign and ledger lines. */
function drawNote(ctx, x, pos, lineY, gap, color, sign = '', ledger = color) {
    const y = lineY(pos);
    ctx.save(); ctx.strokeStyle = ledger; ctx.lineWidth = 1.4;
    for (let p = -2; p >= pos - 0.01; p -= 2) { ctx.beginPath(); ctx.moveTo(x - gap * 0.7, lineY(p)); ctx.lineTo(x + gap * 0.7, lineY(p)); ctx.stroke(); }
    for (let p = 10; p <= pos + 0.01; p += 2) { ctx.beginPath(); ctx.moveTo(x - gap * 0.7, lineY(p)); ctx.lineTo(x + gap * 0.7, lineY(p)); ctx.stroke(); }
    ctx.restore();
    drawHead(ctx, x, y, gap, color);
    ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = Math.max(1.4, gap * 0.09); ctx.beginPath();
    if (pos < 4) { ctx.moveTo(x + gap * 0.32, y - gap * 0.07); ctx.lineTo(x + gap * 0.32, y - gap * 3.4); }
    else { ctx.moveTo(x - gap * 0.32, y + gap * 0.07); ctx.lineTo(x - gap * 0.32, y + gap * 3.4); }
    ctx.stroke();
    if (sign) { ctx.fillStyle = color; ctx.font = `${gap * 1.4}px ${MUSIC_FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(sign, x - gap * 1.05, y + (sign === '♭' ? -gap * 0.2 : 0)); }
    ctx.restore();
}

/** The background staff of the pitch games: five soft white glowing lines (owner's choice), with
 *  the clef and the key signature at the left. lineY(pos, x) may bend the lines. */
function drawBackStaff(ctx, w, lineY, gap, key, opt = {}) {
    const night = typeof document !== 'undefined' && document.documentElement.dataset.theme === 'night';
    ctx.save();
    for (const [lw, a] of [[gap * 0.42, night ? 0.05 : 0.16], [gap * 0.18, night ? 0.1 : 0.3], [1.6, night ? 0.35 : 0.95]]) {
        ctx.strokeStyle = `rgba(255,255,255,${a})`; ctx.lineWidth = lw; ctx.lineCap = 'round';
        for (let l = 0; l < 5; l++) { ctx.beginPath(); for (let x = 0; x <= w; x += 8) { const y = lineY(l * 2, x); x ? ctx.lineTo(x, y) : ctx.moveTo(x, y); } ctx.stroke(); }
    }
    ctx.restore();
    if (key && !opt.noClef) {
        const col = night ? 'rgba(255,255,255,.45)' : 'rgba(255,255,255,.95)';
        ctx.save(); ctx.shadowColor = night ? 'transparent' : 'rgba(80,140,125,.35)'; ctx.shadowBlur = 4;
        drawClef(ctx, key, 6, (p) => lineY(p, 30), gap, col);
        drawSignature(ctx, key, 6 + gap * 3.2, (p) => lineY(p, 60), gap, col);
        ctx.restore();
    }
}

module.exports = { SIG_STEP, makeKey, fitKey, drawClef, drawSignature, drawHead, drawNote, drawBackStaff, MUSIC_FONT };
