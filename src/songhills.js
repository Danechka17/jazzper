// The song's breath map: one hill per phrase (its colour says how the phrase ended), the breath
// before it as a bar against your usual breath, the chosen phrase lit. Draws on a canvas only.
'use strict';
const { colors } = require('./timeline');
const { fmt } = require('./words');
const { inhaleZone } = require('./analysis');

const HILL = {
    day: { clean: ['#CDEFE4', '#14A38B'], air: ['#FBDDBF', '#E07B2A'], note: ['#F6CFE1', '#C2367A'], tune: ['#E2DDFA', '#6150D0'] },
    night: { clean: ['#1E5547', '#3FD1B5'], air: ['#5E3C1E', '#F2A04B'], note: ['#552840', '#F07AB0'], tune: ['#35305E', '#B3A7FF'] },
};
function drawBreathMap(cv, sg, sel = null, attempts = []) {
    const r = sg.result, ph = r.phrases;
    const dpr = window.devicePixelRatio || 1, W = cv.clientWidth || 600, H = 196;
    cv.width = W * dpr; cv.height = H * dpr; cv.style.height = `${H}px`;
    const g = cv.getContext('2d');
    g.scale(dpr, dpr);
    const night = document.documentElement.dataset.theme === 'night', pal = HILL[night ? 'night' : 'day'];
    const t0 = ph[0].onset - 900, t1 = ph.at(-1).offset + 500;
    const X = (t) => 14 + ((W - 28) * (t - t0)) / (t1 - t0);
    const top0 = 44, base = H - 34, maxLen = Math.max(...ph.map((p) => p.lenS), 1), Hh = (len) => 22 + (base - top0 - 22) * Math.min(1, len / maxLen);
    const zone = inhaleZone(attempts, sg.calib?.at), maxB = Math.max(3, zone.ready ? zone.hi * 1.2 : 0);
    const K = colors();
    // Ground and seconds from the first phrase.
    g.fillStyle = night ? '#1B3F38' : '#A9E2D2'; g.globalAlpha = 0.35; g.fillRect(0, base, W, 6); g.globalAlpha = 1;
    g.font = '10.5px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle';
    const durS = (ph.at(-1).offset - ph[0].onset) / 1000, step = durS > 60 ? 15 : durS > 30 ? 10 : 5;
    for (let s = 0; s <= durS + 0.01; s += step) {
        const x = X(ph[0].onset + s * 1000);
        g.strokeStyle = K.grid; g.lineWidth = 1; g.beginPath(); g.moveTo(x, base + 6); g.lineTo(x, base + 10); g.stroke();
        g.fillStyle = K.text; g.fillText(`${s} s`, x, base + 24);
    }
    cv._hits = [];
    for (const p of ph) {
        const x0 = X(p.onset), x1 = Math.max(X(p.offset), x0 + 18), hh = Hh(p.lenS), top = base - hh;
        const kind = p.issues.includes('air') ? 'air' : p.issues.includes('note') ? 'note' : p.issues.includes('tune') ? 'tune' : 'clean';
        const [fill, line] = pal[kind];
        const rad = Math.min(14, (x1 - x0) / 2);
        g.beginPath(); g.moveTo(x0, base); g.lineTo(x0, top + rad); g.quadraticCurveTo(x0, top, x0 + rad, top);
        g.lineTo(x1 - rad, top); g.quadraticCurveTo(x1, top, x1, top + rad); g.lineTo(x1, base); g.closePath();
        g.fillStyle = fill; g.fill();
        g.lineWidth = p.i === sel ? 3 : 1.5; g.strokeStyle = p.i === sel ? K.ink : line; g.stroke();
        // Out of air: the last stretch of the hill is shaded, where the voice gave out.
        if (kind === 'air' && x1 - x0 > 24) { g.save(); g.clip(); g.fillStyle = line; g.globalAlpha = 0.28; g.fillRect(x1 - Math.min(18, (x1 - x0) * 0.25), top, 20, hh); g.restore(); }
        const bn = (p.refNotes || []).length, label = bn ? `${p.refNotes.filter((x) => x.verdict !== 'wrong').length}/${bn}` : `${fmt(p.lenS)} s`;
        g.font = '600 12px system-ui';
        if (x1 - x0 >= 30 && hh >= 30) { g.fillStyle = K.ink; g.fillText(label, (x0 + x1) / 2, top + Math.min(hh / 2, 17)); }
        g.font = '600 11px system-ui'; g.fillStyle = p.i === sel ? K.ink : K.text; g.fillText(String(p.i), (x0 + x1) / 2, base + 12 - 2);
        if (p.breathX != null) {
            const bx = x0, by = 14, rr = 8, fr = Math.min(1, p.breathX / maxB), low = zone.ready && p.breathX < zone.lo;
            g.lineWidth = 2; g.strokeStyle = low ? K.warm : K.chest; g.beginPath(); g.arc(bx, by, rr, 0, 2 * Math.PI); g.stroke();
            g.save(); g.beginPath(); g.arc(bx, by, rr - 1.5, 0, 2 * Math.PI); g.clip();
            g.fillStyle = low ? K.warm : K.chest; g.fillRect(bx - rr, by + rr - 2 * rr * fr, 2 * rr, 2 * rr * fr); g.restore();
            g.font = '10px system-ui'; g.fillStyle = K.text; g.fillText(p.breathX < 0.05 ? '<0.1×' : `${fmt(p.breathX)}×`, bx, by + rr + 9); // a tiny breath, not none
        }
        if (p.gapS != null && p.gapS < 0.6) {
            // Breath came late: a small warm notch at the foot of the hill.
            g.fillStyle = K.warm; g.beginPath(); g.moveTo(x0 - 6, base + 1); g.lineTo(x0 + 6, base + 1); g.lineTo(x0, base - 8); g.closePath(); g.fill();
        }
        if (p.marked) { g.font = '600 12px system-ui'; g.fillStyle = K.ink; g.fillText('✋', x1 - 6, top - 10); }
        cv._hits.push({ x0: x0 - 6, x1: x1 + 2, p });
    }
    g.textAlign = 'left';
}

module.exports = { drawBreathMap, HILL };
