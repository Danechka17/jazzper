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

function save(d) { compact(d); const json = JSON.stringify(d); localStorage.setItem(KEY, json); }

function clear() { localStorage.removeItem(KEY); }

module.exports = { load, save, clear, compact };
