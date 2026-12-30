// Local-only persistence: one JSON blob in this app's localStorage
// (inside the Electron user-data folder on this computer). Nothing is uploaded.
'use strict';

const KEY = 'vocal-lab.v1';

function load() {
    try {
        const d = JSON.parse(localStorage.getItem(KEY) || 'null');
        if (d && Array.isArray(d.attempts)) return d;
    } catch { /* fall through */ }
    return { consent: false, calib: null, attempts: [] };
}


// Stored curves are kept a third smaller without changing any result (checked on 61 real records):
// times to a microsecond, breathing values to 6 significant digits, and no copy of the "singing now"
// flags (they come from the microphone curve). Each record is compacted once.
const done = new WeakSet();
const sig6 = (v) => (typeof v === 'number' && Number.isFinite(v) ? +v.toPrecision(6) : v);
function compactRecord(r) {
    if (!r || typeof r !== 'object' || done.has(r)) return;
    delete r.talking;
    for (const k of Object.keys(r)) {
        const a = r[k];
        if (!Array.isArray(a) || !a.length || typeof a[0] !== 'object' || a[0] === null || typeof a[0].t !== 'number') continue;
        for (const p of a) {
            if (typeof p.t === 'number') p.t = Math.round(p.t * 1000) / 1000;
            if ('v' in p) p.v = sig6(p.v);
        }
    }
    done.add(r);
}
function compact(d) { for (const k of ['attempts', 'songs', 'checks']) for (const r of d[k] || []) compactRecord(r); }

// The recorded curves (microphone, chest, belly, pulse: most of the data) do not change once a take is
// saved, so each is turned into text once and that text is reused: a save then costs about what the
// rest of the data costs. A curve that grew or was replaced is turned into text again. The result is
// exactly JSON.stringify(d) (checked by the tests).
const curveText = new WeakMap();
const isCurve = (a) => Array.isArray(a) && a.length > 50 && typeof a[0] === 'object' && a[0] !== null && typeof a[0].t === 'number';
function curveJson(a) {
    const c = curveText.get(a), last = a[a.length - 1];
    if (c && c.n === a.length && c.last === last && c.lastT === last.t) return c.s;
    const s = JSON.stringify(a);
    curveText.set(a, { n: a.length, last, lastT: last.t, s });
    return s;
}
function recordJson(r) {
    if (!r || typeof r !== 'object' || Array.isArray(r) || typeof r.toJSON === 'function') return JSON.stringify(r);
    const parts = [];
    for (const k of Object.keys(r)) {
        const v = r[k];
        const s = isCurve(v) ? curveJson(v) : JSON.stringify(v);
        if (s !== undefined) parts.push(`${JSON.stringify(k)}:${s}`);
    }
    return `{${parts.join(',')}}`;
}
function toJson(d) {
    const parts = [];
    for (const k of Object.keys(d)) {
        const v = d[k];
        const s = ['attempts', 'songs', 'checks'].includes(k) && Array.isArray(v) ? `[${v.map((r) => recordJson(r) ?? 'null').join(',')}]` : JSON.stringify(v);
        if (s !== undefined) parts.push(`${JSON.stringify(k)}:${s}`);
    }
    return `{${parts.join(',')}}`;
}
function write(d) { compact(d); const json = toJson(d); localStorage.setItem(KEY, json); }

// Writing the whole blob takes a while once the data grows (about 0.2 s at 12 MB), so a save is not
// written at once: it waits until nothing runs (the gate, set by the app: no exercise on screen),
// then goes out as one write however many saves came in. flush() writes it now (on hide and close).
let pending = null, timer = null, gate = () => true;
function tick() { timer = null; if (!pending) return; if (!gate()) { timer = setTimeout(tick, 500); return; } flush(); }
function save(d) { pending = d; if (!timer) timer = setTimeout(tick, 300); }
function flush() { if (timer) { clearTimeout(timer); timer = null; } if (!pending) return; const d = pending; pending = null; write(d); }
const setGate = (fn) => { gate = fn; };

function clear() { pending = null; if (timer) { clearTimeout(timer); timer = null; } localStorage.removeItem(KEY); }

module.exports = { load, save, flush, setGate, clear, compact, toJson };
