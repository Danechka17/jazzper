// Bird Valley's level screen: one card with the level to fly now (its tune on a little staff, its
// stars, Fly, Hear), the stages as a strip at the bottom, a stage's levels above it. The app's state
// comes in through app (data, the chosen level, a refresh).
'use strict';
const { LEVELS: VALLEY, STAGES: VALLEY_STAGES } = require('./birdvalley');
const { fitKey, drawClef, drawSignature, drawNote } = require('./staff');
const { setup: setupCanvas } = require('./games');
const { midiToHz } = require('./pitch');
const { phrase } = require('./cheer');
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const $ = (id) => document.getElementById(id);

module.exports = function valleyView(app) {
    const valleyBest = (id) => app.data().valley?.best?.[id] || 0;
    const valleyOpen = (id) => id === 1 || valleyBest(id - 1) >= 1;
    // The level screen (owner's choice B, 2026-12-29): one card with the level to fly now (its notes on a
    // little staff, its stars, Fly), and the stages as a strip at the bottom; a stage opens its levels.
    // No paragraph of rules: three steps, Listen → Sing → Land.
    let valleyStage = null, valleyStageFor = null;
    function renderValleyMap() {
        let valleyLevel = app.level();
        if (valleyLevel == null) valleyLevel = (VALLEY.find((l) => valleyOpen(l.id) && !valleyBest(l.id)) || VALLEY.filter((l) => valleyOpen(l.id)).at(-1) || VALLEY[0]).id;
        if (!valleyOpen(valleyLevel)) valleyLevel = 1;
        app.setLevel(valleyLevel);
        const lv = VALLEY.find((l) => l.id === valleyLevel) || VALLEY[0];
        if (valleyStageFor !== lv.id) { valleyStage = lv.stage; valleyStageFor = lv.id; } // a new level shows its own stage
        const total = VALLEY.reduce((x, l) => x + valleyBest(l.id), 0), st = valleyBest(lv.id);
        const stars5 = (n) => `<span class="vh-st" aria-label="${n} of 5 stars">${'★'.repeat(n)}<i>${'★'.repeat(Math.max(0, 5 - n))}</i></span>`;
        const node = (l) => {
            const open = valleyOpen(l.id), n = valleyBest(l.id);
            return `<button class="vm-n${l.id === valleyLevel ? ' on' : ''}" data-lv="${l.id}" ${open ? '' : 'disabled'} title="${esc(l.solfa || '')}" aria-label="Level ${l.id}, ${l.name}${open ? `, ${n} stars` : ', locked'}">`
                + `<span class="vm-d">${open ? l.id : '🔒'}</span><span class="vm-t">${esc(l.name)}</span>${open ? stars5(n) : ''}</button>`;
        };
        const stages = VALLEY_STAGES.map((name, k) => {
            const ls = VALLEY.filter((l) => l.stage === k), got = ls.reduce((x, l) => x + valleyBest(l.id), 0), open = ls.some((l) => valleyOpen(l.id));
            return { k, name, ls, got, open };
        }).filter((x) => x.ls.length);
        const html = `<div class="vh">
            <div class="vh-card">
                <div class="vh-k">Level ${lv.id} · ${esc(VALLEY_STAGES[lv.stage] || '')}</div>
                <div class="vh-n">${esc(lv.name)}</div>
                <canvas id="vh-staff" class="vh-staff" aria-label="${esc(lv.solfa || '')}"></canvas>
                <div class="vh-stars">${stars5(st)}</div>
                <div class="vh-go"><button type="button" class="vh-fly" id="vh-fly"><span class="tri"></span>Fly<kbd>space</kbd></button><button type="button" class="vh-hear" id="vh-hear">▶ Hear the tune</button></div>
                <div class="vh-how"><span>👂 Listen</span><b>→</b><span>🎤 Sing</span><b>→</b><span>🐦 Land</span></div>
            </div>
            ${stages.map((x) => `<div class="vm-stage vh-levels${x.k === valleyStage ? ' on' : ''}" data-stage="${x.k}"><div class="vm">${x.ls.map(node).join('')}</div></div>`).join('')}
            <div class="vh-strip"><span class="vh-total">★ ${total} / ${VALLEY.length * 5}</span>${stages.map((x) => `<button type="button" class="vh-sg${x.k === valleyStage ? ' on' : ''}" data-sg="${x.k}" ${x.open ? '' : 'disabled'}>${x.k + 1} · ${esc(x.name)}<small class="vh-rng">levels ${x.ls[0].id}–${x.ls.at(-1).id}</small><i class="vh-bar"><i style="width:${Math.round(100 * x.got / (x.ls.length * 5))}%"></i></i></button>`).join('')}</div>
        </div>`;
        if ($('opt-valley').dataset.html !== html) {
            $('opt-valley').innerHTML = html; $('opt-valley').dataset.html = html;
            for (const b of $('opt-valley').querySelectorAll('[data-lv]')) b.onclick = () => { app.setLevel(Number(b.dataset.lv)); app.refresh(); };
            for (const b of $('opt-valley').querySelectorAll('[data-sg]')) b.onclick = () => { valleyStage = Number(b.dataset.sg); app.refresh(); };
            $('vh-fly').onclick = () => $('btn-record').click();
            $('vh-hear').onclick = () => { const base = app.suggestedNote(); phrase(lv.segs.map(([a, b, n]) => ({ freq: midiToHz(base + n), ms: (b - a) * 1000 }))); };
            requestAnimationFrame(() => drawValleyStaff($('vh-staff'), lv, app.suggestedNote()));
        }
    }
    // The level's tune on a little staff: clef, key signature, the notes with their syllables.
    function drawValleyStaff(cv, lv, base) {
        if (!cv) return;
        const { ctx, w, h } = setupCanvas(cv), key = fitKey(base, lv.segs.map((x) => x[2])), gap = 11;
        const ps = lv.segs.map((x) => key.pos(x[2])), mid = (Math.max(8, ...ps) + Math.min(0, ...ps)) / 2;
        const lineY = (p) => h / 2 - 8 - (p - mid) * gap / 2;
        ctx.clearRect(0, 0, w, h);
        ctx.strokeStyle = '#C7D8D3'; ctx.lineWidth = 1.3;
        for (let l = 0; l < 5; l++) { ctx.beginPath(); ctx.moveTo(0, lineY(l * 2)); ctx.lineTo(w, lineY(l * 2)); ctx.stroke(); }
        drawClef(ctx, key, 2, lineY, gap, '#8FA9A2');
        const sw = drawSignature(ctx, key, 2 + gap * 3.3, lineY, gap, '#8FA9A2');
        const x0 = 2 + gap * 3.3 + sw + gap * 1.5, dx = Math.min(90, (w - x0 - 16) / lv.segs.length);
        lv.segs.forEach(([, , n], i) => {
            const x = x0 + dx * (i + 0.5), nm = key.name(n);
            drawNote(ctx, x, key.pos(n), lineY, gap, '#1d3b34', nm.sign, '#C7D8D3');
            ctx.fillStyle = '#0F5C50'; ctx.font = '800 11px "Nunito Sans", system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            ctx.fillText(key.solfa(n), x, h - 8);
        });
    }
    return { renderValleyMap, drawValleyStaff, valleyBest, valleyOpen };
};
