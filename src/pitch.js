// Pitch detection (YIN, de Cheveigné & Kawahara 2002) on a mono Float32 frame.
// Runs in the renderer on ~40 ms windows; audio never leaves this function.

'use strict';

/**
 * @param {Float32Array} frame  time-domain samples
 * @param {number} sampleRate
 * @param {object} [opt]
 * @returns {{f0: number|null, clarity: number, rms: number}}
 */
function detectPitch(frame, sampleRate, opt = {}) {
    const fmin = opt.fmin ?? 70;
    const fmax = opt.fmax ?? 1100;
    const threshold = opt.threshold ?? 0.15;

    // RMS level of the raw frame.
    let ss = 0;
    for (let i = 0; i < frame.length; i++) ss += frame[i] * frame[i];
    const rms = Math.sqrt(ss / frame.length);

    // Decimate by 2 (simple 2-tap average): quarter of the work, fine for voice.
    const n = frame.length >> 1;
    const x = new Float32Array(n);
    for (let i = 0; i < n; i++) x[i] = 0.5 * (frame[2 * i] + frame[2 * i + 1]);
    const sr = sampleRate / 2;

    const tauMin = Math.max(2, Math.floor(sr / fmax));
    const tauMax = Math.min(Math.floor(sr / fmin), Math.floor(n / 2));
    const W = n - tauMax;
    if (W <= 0 || rms < 1e-4) return { f0: null, clarity: 0, rms };

    // Difference function and cumulative-mean-normalised difference.
    const d = new Float32Array(tauMax + 1);
    for (let tau = 1; tau <= tauMax; tau++) {
        let s = 0;
        for (let i = 0; i < W; i++) {
            const diff = x[i] - x[i + tau];
            s += diff * diff;
        }
        d[tau] = s;
    }
    const dp = new Float32Array(tauMax + 1);
    dp[0] = 1;
    let running = 0;
    for (let tau = 1; tau <= tauMax; tau++) {
        running += d[tau];
        dp[tau] = running > 0 ? (d[tau] * tau) / running : 1;
    }

    // First dip below threshold, then slide to its local minimum.
    let tau = -1;
    for (let t = tauMin; t <= tauMax; t++) {
        if (dp[t] < threshold) {
            while (t + 1 <= tauMax && dp[t + 1] < dp[t]) t++;
            tau = t;
            break;
        }
    }
    if (tau < 0) return { f0: null, clarity: 0, rms };

    // Parabolic interpolation around the minimum.
    let better = tau;
    if (tau > 1 && tau < tauMax) {
        const a = dp[tau - 1], b = dp[tau], c = dp[tau + 1];
        const den = a - 2 * b + c;
        if (den !== 0) better = tau + (a - c) / (2 * den);
    }
    return { f0: sr / better, clarity: 1 - dp[tau], rms };
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

const hzToMidi = (hz) => 69 + 12 * Math.log2(hz / 440);
const midiToHz = (m) => 440 * Math.pow(2, (m - 69) / 12);
const midiName = (m) => NOTE_NAMES[((Math.round(m) % 12) + 12) % 12] + (Math.floor(Math.round(m) / 12) - 1);
const centsOff = (hz, targetMidi) => 100 * (hzToMidi(hz) - targetMidi);

/**
 * A sung pitch line for drawing, with the tracker's octave slips put back. YIN now and then locks on
 * twice or half the period, so a held note shows a frame or a whole second exactly an octave away;
 * drawn as is, the curve jumps off the scale and back. A value about an octave (or two) from the
 * voice just before it is folded back by whole octaves; a real move to another register (the new
 * octave held for longer than holdMs) is kept. Then a median of three removes single-frame spikes.
 *   pts: [{t, v}] in MIDI, time order. Returns new points; the input is not changed.
 */
function foldOctaves(pts, { holdMs = 700, gapMs = 400 } = {}) {
    const out = [];
    let ref = null, refT = -Infinity, alt = null, altSince = null;
    const recent = [];
    for (const p of pts) {
        if (p.t - refT > gapMs) { recent.length = 0; ref = null; alt = null; }
        let v = p.v;
        if (ref != null) {
            const k = Math.round((v - ref) / 12), folded = v - 12 * k;
            if (k !== 0 && Math.abs(folded - ref) < 4.5) {
                // Held long enough in the other octave: the singer really went there.
                if (alt === k) { if (p.t - altSince > holdMs) { recent.length = 0; alt = null; } else v = folded; }
                else { alt = k; altSince = p.t; v = folded; }
            } else alt = null;
        }
        recent.push(v); if (recent.length > 9) recent.shift();
        ref = [...recent].sort((a, b) => a - b)[recent.length >> 1]; refT = p.t;
        out.push({ ...p, v });
    }
    // Median of three within a run (a gap ends a run).
    return out.map((p, i) => {
        const a = out[i - 1], b = out[i + 1];
        if (!a || !b || p.t - a.t > 60 || b.t - p.t > 60) return p;
        const m = [a.v, p.v, b.v].sort((x, y) => x - y)[1];
        return m === p.v ? p : { ...p, v: m };
    });
}

module.exports = { detectPitch, hzToMidi, midiToHz, midiName, centsOff, foldOctaves };
