// Local-only persistence: one JSON blob in this app's localStorage
// (inside the Electron user-data folder on this computer). Nothing is uploaded.
'use strict';

const KEY = 'vocal-lab.v1';

// The recorded curves are kept apart from the rest (2026-12-31): each in its own entry named by its
// content (KEY.c.<hash>), written once; the main entry keeps a {"$vlc": hash} in its place. A save
// then rewrites only the small main entry (about 70 ms to 16 MB before). An old single blob still
// loads as it is and is split at its next save.
const CHUNK = KEY + '.c.';
const isRef = (v) => v && typeof v === 'object' && !Array.isArray(v) && typeof v.$vlc === 'string' && Object.keys(v).length === 1;
function back(o, get, depth) {
    for (const f of Object.keys(o)) {
        const v = o[f];
        if (isRef(v)) { const t = get(CHUNK + v.$vlc); o[f] = t ? JSON.parse(t) : []; } else if (depth < 2 && v && typeof v === 'object' && !Array.isArray(v)) back(v, get, depth + 1);
    }
}
function inflate(d, get) {
    for (const k of ['attempts', 'songs', 'checks']) for (const r of d[k] || []) {
        if (!r || typeof r !== 'object') continue;
        back(r, get, 0);
    }
    return d;
}
function load() {
    try {
        const d = JSON.parse(localStorage.getItem(KEY) || 'null');
        if (d && Array.isArray(d.attempts)) return inflate(d, (k) => localStorage.getItem(k));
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
// Two 32-bit string hashes and the length: a name for a curve's text.
function hash(s) {
    let a = 0x811c9dc5, b = 5381;
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 16777619); b = (Math.imul(b, 33) + c) | 0; }
    return (a >>> 0).toString(36) + (b >>> 0).toString(36) + s.length.toString(36);
}
const lastOf = (a) => { const l = a[a.length - 1]; return l !== null && typeof l === 'object' ? l : { v: l }; };
function curveEntry(a) {
    const c = curveText.get(a), last = a[a.length - 1], lastT = lastOf(a).t ?? lastOf(a).v;
    if (c && c.n === a.length && c.last === last && c.lastT === lastT) return c;
    const s = JSON.stringify(a), e = { n: a.length, last, lastT, s, h: null };
    curveText.set(a, e);
    return e;
}
// Long arrays inside a record (its curves, a result's pitch contour) are the bulk: kept apart. A
// record's own fields and two levels below are looked at.
const isLong = (a) => Array.isArray(a) && a.length > 50 && a[0] !== undefined && typeof a[0] !== 'string';
// refs: null gives the whole text (JSON.stringify(d) exactly); a Map gives the main entry with the
// long arrays left out, and collects hash -> text in it.
function valueJson(v, refs, depth) {
    if (isLong(v) && !v.some((x) => x === undefined || typeof x === 'function')) {
        const e = curveEntry(v);
        if (!refs) return e.s;
        e.h ??= hash(e.s); refs.set(e.h, e.s); return `{"$vlc":"${e.h}"}`;
    }
    if (depth >= 3 || !v || typeof v !== 'object' || Array.isArray(v) || typeof v.toJSON === 'function') return JSON.stringify(v);
    const parts = [];
    for (const k of Object.keys(v)) {
        const s = valueJson(v[k], refs, depth + 1);
        if (s !== undefined) parts.push(`${JSON.stringify(k)}:${s}`);
    }
    return `{${parts.join(',')}}`;
}
const recordJson = (r, refs) => valueJson(r, refs, 0);
function toJson(d, refs = null) {
    const parts = [];
    for (const k of Object.keys(d)) {
        const v = d[k];
        const s = ['attempts', 'songs', 'checks'].includes(k) && Array.isArray(v) ? `[${v.map((r) => recordJson(r, refs) ?? 'null').join(',')}]` : JSON.stringify(v);
        if (s !== undefined) parts.push(`${JSON.stringify(k)}:${s}`);
    }
    return `{${parts.join(',')}}`;
}
// The curve entries already stored (read once), then: new curves first, the main entry, and last the
// entries no record points to any more (a deleted take), so a crash mid-save loses nothing.
let stored = null;
function chunkKeys(ls) { const out = []; for (let i = 0; i < ls.length; i++) { const k = ls.key(i); if (k && k.startsWith(CHUNK)) out.push(k.slice(CHUNK.length)); } return out; }
function writeTo(ls, d, refs = new Map()) {
    const main = toJson(d, refs);
    stored ??= new Set(chunkKeys(ls));
    for (const [h, s] of refs) if (!stored.has(h)) { ls.setItem(CHUNK + h, s); stored.add(h); }
    ls.setItem(KEY, main);
    for (const h of [...stored]) if (!refs.has(h)) { ls.removeItem(CHUNK + h); stored.delete(h); }
    return main;
}
function write(d) {
    compact(d);
    writeTo(localStorage, d, new Map());
}

// Writing the whole blob takes a while once the data grows (about 0.2 s at 12 MB), so a save is not
// written at once: it waits until nothing runs (the gate, set by the app: no exercise on screen),
// then goes out as one write however many saves came in. flush() writes it now (on hide and close).
let pending = null, timer = null, gate = () => true;
function tick() { timer = null; if (!pending) return; if (!gate()) { timer = setTimeout(tick, 500); return; } const d = pending; pending = null; write(d); }
function save(d) { pending = d; if (!timer) timer = setTimeout(tick, 300); }
function flush() { if (timer) { clearTimeout(timer); timer = null; } if (!pending) return; const d = pending; pending = null; write(d); }
const setGate = (fn) => { gate = fn; };

function clear() { pending = null; if (timer) { clearTimeout(timer); timer = null; } for (const h of chunkKeys(localStorage)) localStorage.removeItem(CHUNK + h); stored = null; localStorage.removeItem(KEY); }

module.exports = { load, save, flush, setGate, clear, compact, toJson, writeTo, inflate, _reset: () => { stored = null; } };
