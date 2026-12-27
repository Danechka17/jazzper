// Numbers turned into short words and icons for the result screens (no state, no DOM).
'use strict';

const fmt = (x, d = 1) => (x == null || !Number.isFinite(x) ? '—' : x.toFixed(d));
const sgn = (x) => (x > 0 ? '+' : x < 0 ? '−' : '±') + Math.abs(Math.round(x));
const ICON = {
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    target: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5"/><circle cx="12" cy="12" r=".6" fill="currentColor"/>',
    note: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
    breath: '<path d="M3 9h10a3 3 0 1 0-3-3"/><path d="M3 13h14a3 3 0 1 1-3 3"/><path d="M3 17h6"/>',
    wave: '<path d="M3 12q2.25-5 4.5 0t4.5 0 4.5 0 4.5 0"/>',
    slope: '<path d="M3 8h7c4 0 5 8 11 8"/><path d="M18 13l3 3-3 3"/>',
    volume: '<path d="M4 10v4h4l5 4V6L8 10z"/><path d="M16.5 9a4 4 0 0 1 0 6M19 6.5a7.5 7.5 0 0 1 0 11"/>',
    heart: '<path d="M12 20s-7.5-4.6-7.5-10.2A4.2 4.2 0 0 1 12 7.3a4.2 4.2 0 0 1 7.5 2.5C19.5 15.4 12 20 12 20z"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    camera: '<rect x="3" y="6.5" width="13" height="11" rx="2.5"/><path d="M16 10.5l5-3v9l-5-3"/>',
    sparkle: '<path d="M11 3l1.8 5.2L18 10l-5.2 1.8L11 17l-1.8-5.2L4 10l5.2-1.8z"/><path d="M19 14.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z"/>',
    trophy: '<path d="M8 4h8v5a4 4 0 0 1-8 0z"/><path d="M8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8.5 20h7M10 17h4"/>',
    sprout: '<path d="M12 21v-9"/><path d="M12 12C12 8 9 6 5 6c0 4 3 6 7 6z"/><path d="M12 14c0-3 2.5-5 6-5 0 3-2.5 5-6 5z"/>',
    play: '<path d="M8 5.5l11 6.5-11 6.5z" fill="currentColor"/>',
    pause: '<path d="M8 6v12M16 6v12" stroke-width="3.5"/>',
    stop: '<rect x="7" y="7" width="10" height="10" rx="1.5" fill="currentColor"/>',
    alert: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17.3v.4"/>',
    leaf: '<path d="M5 19C5 11 11 5 19 5c0 8-6 14-14 14z"/><path d="M5 19l8-8"/>',
    down: '<path d="M12 5v14M6 13l6 6 6-6"/>',
    up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
    same: '<path d="M5 12h14M15 8l4 4-4 4"/>',
    eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
    music: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
    flask: '<path d="M9 3h6M10 3v6l-5.5 9.5A1.7 1.7 0 0 0 6 21h12a1.7 1.7 0 0 0 1.5-2.5L14 9V3"/><path d="M7.5 15h9"/>',
};
const icon = (k, cls = '') => `<svg class="ic ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICON[k] || ''}</svg>`;
const ND = '<span class="nd">not enough data</span>';
function stat(k, v, s = '', low = false, ic = '') {
    return `<div class="stat${low ? ' low' : ''}"><div class="k">${ic ? icon(ic) : ''}${k}</div><div class="v">${v}</div><div class="s">${s}</div></div>`;
}
// Words for numbers. Tuning in cents (100 = a semitone).
const tuneWord = (c) => (c == null ? null : Math.abs(c) <= 15 ? 'in tune' : Math.abs(c) <= 35 ? (c < 0 ? 'a bit low' : 'a bit high') : (c < 0 ? 'low' : 'high'));
const spreadWord = (c) => (c == null ? null : c <= 15 ? 'in tune' : c <= 35 ? 'a little off' : 'off');
const steadyWord = (w) => (w == null ? null : w <= 8 ? 'steady' : w <= 18 ? 'a little wobbly' : 'wobbly');
const breathSize = (x) => (x == null ? null : x < 1.6 ? 'small' : x < 3 ? 'medium' : 'deep');
const camWord = (w) => !w ? 'not known' : (w.okShare ?? 0) >= 0.8 && (w.stableShare ?? 0) >= 0.6 ? 'saw you well'
    : (w.okShare ?? 0) >= 0.4 ? 'saw you only part of the time' : 'could not see you well';
const moveWord = (r) => (r == null ? ND : r >= 1.5 ? 'belly moved much more' : r >= 1.1 ? 'belly moved more' : r > 0.9 ? 'both moved alike' : r > 0.67 ? 'chest moved more' : 'chest moved much more');

module.exports = { fmt, sgn, ICON, icon, ND, stat, tuneWord, spreadWord, steadyWord, breathSize, camWord, moveWord };
