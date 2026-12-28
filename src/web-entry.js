// Web demo entry (npm run build:web): the browser stand-in for the preload first, then a
// believable practice history on the first visit, then the app itself, unchanged.
'use strict';

require('./web-shim');

const KEY = 'vocal-lab.v1', DAY = 86400000;
const SAMPLE_LISTS = ['attempts', 'songs', 'checks', 'checkups', 'coach', 'experiments'];
// The seed's dates are moved by whole days so that its last session is less than a day ago.
function moveDates(o, d) {
    if (Array.isArray(o)) { for (let i = 0; i < o.length; i++) o[i] = moveDates(o[i], d); return o; }
    if (o && typeof o === 'object') { for (const k of Object.keys(o)) o[k] = moveDates(o[k], d); return o; }
    if (typeof o === 'number' && o > 1.6e12 && o < 2.1e12) return o + d;
    if (typeof o === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(o)) { const t = Date.parse(o); return Number.isFinite(t) ? new Date(t + d).toISOString() : o; }
    return o;
}
(async () => {
    if (!localStorage.getItem(KEY)) {
        try {
            const r = await fetch('./seed.json', { cache: 'no-cache' });
            if (r.ok) {
                const seed = await r.json(), end = seed.seedEnd;
                delete seed.seedEnd;
                const days = end ? Math.floor((Date.now() - end) / DAY) : 0;
                const d = days ? moveDates(seed, days * DAY) : seed;
                // Every seeded record is marked as sample history: the app numbers your own takes from 1
                // and labels these, and the demo shows an "Example data" banner while any are kept.
                for (const k of SAMPLE_LISTS) for (const r of d[k] || []) r.sample = 1;
                localStorage.setItem(KEY, JSON.stringify(d));
            }
        } catch { /* start empty */ }
    }
    // Is any sample history left? (The demo never asks to learn the quiet breath again, see
    // calibFresh in src/web-shim.js: its date stays, as the breath zones count from it.)
    try {
        const d = JSON.parse(localStorage.getItem(KEY) || 'null');
        if (d) {
            window.__vlHasSample = SAMPLE_LISTS.some((k) => (d[k] || []).some((r) => r.sample));
        }
    } catch { /* keep as is */ }
    // The demo has nothing to save to disk, so the consent with the optional "save my takes" question is pre-accepted too.
    try { const d = JSON.parse(localStorage.getItem(KEY) || 'null'); if (d && d.consent && d.consent < 3) { d.consent = 3; localStorage.setItem(KEY, JSON.stringify(d)); } } catch { /* keep as is */ }
    require('./renderer');
})();
