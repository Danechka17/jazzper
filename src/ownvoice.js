// "Sing like yourself": your own best notes as the model to sing back. People copy a recording of
// their own voice more accurately than another singer's, poor-pitch singers most of all
// (Pfordresher & Mantell 2014). Kept only after you agree, on this computer (see main.js).
'use strict';

// Encode mono float samples as a 16-bit WAV file.
function encodeWav(samples, rate) {
    const n = samples.length, buf = new ArrayBuffer(44 + 2 * n), v = new DataView(buf);
    const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    str(0, 'RIFF'); v.setUint32(4, 36 + 2 * n, true); str(8, 'WAVE'); str(12, 'fmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true);
    v.setUint32(28, 2 * rate, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, 2 * n, true);
    for (let i = 0; i < n; i++) v.setInt16(44 + 2 * i, Math.max(-1, Math.min(1, samples[i])) * 0x7fff, true);
    return new Uint8Array(buf);
}

// A clip of [fromS, toS] seconds out of the samples, with 40 ms fades, peak at -3 dBFS.
function clip(samples, rate, fromS, toS) {
    const a = Math.max(0, Math.floor(fromS * rate)), b = Math.min(samples.length, Math.floor(toS * rate));
    if (b - a < rate * 0.6) return null;
    const out = samples.slice(a, b), fade = Math.floor(0.04 * rate);
    let peak = 0;
    for (let i = 0; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]));
    const g = peak > 1e-4 ? 0.7 / peak : 1;
    for (let i = 0; i < out.length; i++) out[i] *= g * Math.min(1, i / fade, (out.length - 1 - i) / fade);
    return out;
}

// How good a note is as a model: long in tune, close to the note, steady.
const modelScore = (r) => r.pitch.inTuneS - Math.abs(r.pitch.centsFromTarget || 0) / 20 - Math.max(0, (r.pitch.wobbleCents || 0) - 15) / 10;
const goodModel = (r) => r?.ok && r.targetMidi != null && r.pitch && r.pitch.inTuneS >= 3 && Math.abs(r.pitch.centsFromTarget || 0) <= 25 && (r.pitch.wobbleCents ?? 0) <= 30;

// From a take's recording: decode, cut the steady middle of the note, and encode as WAV.
async function noteClip(take, onsetMs, inTuneS) {
    const ctx = new OfflineAudioContext(1, 1, 44100);
    const buf = await ctx.decodeAudioData(await take.blob.arrayBuffer());
    const from = (onsetMs - take.startedAt) / 1000 + 0.45, len = Math.min(2.4, Math.max(0.8, inTuneS - 0.7));
    const c = clip(buf.getChannelData(0), buf.sampleRate, from, from + len);
    return c ? encodeWav(c, buf.sampleRate) : null;
}

// Playback speed of a kept note (sung as `kept`, `cents` away from it, say +21) for the note wanted:
// the model must sit ON the note, not where the singer happened to be that day.
const ownRate = (wanted, kept, cents = 0) => 2 ** ((wanted - kept) / 12 - (Number.isFinite(cents) ? cents : 0) / 1200);

module.exports = { ownRate, encodeWav, clip, modelScore, goodModel, noteClip };
