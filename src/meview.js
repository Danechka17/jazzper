// My voice: the vocal passport (five skills), the habits Jazzper noticed, and the body and voice map.
// The app's state comes in through app.
'use strict';
const { passport, bodyMap, LEVELS } = require('./profile');
const { compareConditions } = require('./analysis');
const { fmt, icon } = require('./words');
const $ = (id) => document.getElementById(id);
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

module.exports = function meView(app) {
    const D = app.data;
    const SKILLS = [
        ['hear', 'Hear', 'Hear the difference between two notes', 'checkup'],
        ['match', 'Match', 'Sing back a note you hear', 'checkup'],
        ['move', 'Move', 'Step from note to note', 'checkup'],
        ['hold', 'Hold', 'Keep a long note in tune', 'note'],
        ['breath', 'Breath', 'Enough air to the end of a phrase', 'song'],
    ];
    function levelDots(l) { return `<span class="lv" aria-label="${l == null ? 'not measured yet' : LEVELS[l]}">${[0, 1, 2, 3].map((k) => `<i class="${l != null && k <= l ? 'on' : ''}"></i>`).join('')}</span>`; }
    function passportHtml(pp, compact = false) {
        const prev = (D().checkups || []).length >= 2 ? passport({ ...D(), checkups: D().checkups.slice(0, -1) }) : null;
        return `<div class="pass">${SKILLS.map(([k, name, what, goTo]) => {
            const s = pp.skills[k], p = prev?.skills[k];
            const delta = s.level != null && p?.level != null && s.level !== p.level ? `<span class="pass-d ${s.level > p.level ? 'up' : 'down'}">${s.level > p.level ? '▲' : '▼'} since last time</span>` : '';
            return `<div class="pass-row"><span class="pass-k">${name}</span>${levelDots(s.level)}<span class="pass-w">${s.word || '—'}</span>${delta}`
                + `<span class="pass-t muted">${s.level != null ? esc(s.text) : `${esc(what)}: <button class="link" data-me-go="${goTo}">${esc(s.need)}</button>`}</span></div>`;
        }).join('')}</div>${compact ? '' : ''}`;
    }
    function wireMeGo(root) { for (const b of root.querySelectorAll('[data-me-go]')) b.onclick = () => app.go(b.dataset.meGo); }
    const EXP_FOR = { calm: 'calm', deep: 'belly' };
    function renderMe() {
        const pp = passport(D()), cu = (D().checkups || []).at(-1);
        $('me-passport').innerHTML = `<div class="card-title">${icon('target')}<span>Vocal passport</span></div>`
            + `<div class="muted small">${cu ? `Check-up ${app.whenText(cu.at)}${cu.sample ? ' (sample)' : ''} · long notes and songs up to now${D().checkups.some((c) => c.sample) || D().attempts.some((x) => x.sample) ? ', sample history included' : ''}` : 'From your long notes and songs. The check-up adds hearing, matching and moving.'}</div>`
            + passportHtml(pp)
            + `<div class="me-act"><button class="primary small-btn" data-me-go="checkup">${cu ? 'Check-up again' : 'Do the check-up'} · 4 min</button></div>`;
        $('me-habits').innerHTML = `<div class="card-title">${icon('breath')}<span>Habits Jazzper noticed</span></div>`
            + (pp.habits.length ? pp.habits.map((h) => `<div class="habit"><b>${esc(h.title)}</b> <span class="muted">· ${esc(h.evidence)}</span><div class="habit-tip">${esc(h.tip)} <button class="link" data-me-go="${h.go}">Practise →</button></div></div>`).join('')
                : '<div class="muted">No repeated habit yet. A habit needs several notes that show it, never one bad take. Sing a few Long Flights and do the check-up.</div>')
            + '<div class="muted small">Patterns in your practice, not a diagnosis.</div>';
        renderMap();
        app.renderOwnVoice();
        app.renderCoach();
        for (const id of ['me-passport', 'me-habits', 'me-map', 'me-voice', 'me-coach']) wireMeGo($(id));
    }
    function renderMap() {
        const m = bodyMap(D()), f = m.findings || [];
        const zone = (z) => { const fs = f.filter((x) => x.zone === z); return fs.some((x) => x.verdict === 'helps') ? 'helps' : fs.some((x) => x.verdict === 'hurts') ? 'hurts' : fs.some((x) => x.verdict?.startsWith('maybe')) ? 'maybe' : fs.some((x) => x.verdict === 'none') ? 'none' : 'unknown'; };
        const hearL = passport(D()).skills.hear.level;
        const body = `<svg class="body-map" viewBox="0 0 200 260" role="img" aria-label="Body and voice map">
            <path class="bm-body" d="M100 18c16 0 26 12 26 28s-10 30-26 30-26-14-26-30 10-28 26-28zM86 80h28l4 16c22 4 40 14 46 34l14 70h-24l-10-52-6 104H62l-6-104-10 52H22l14-70c6-20 24-30 46-34z"/>
            <circle class="bm-z ${hearL == null ? 'unknown' : hearL >= 2 ? 'helps' : 'maybe'}" cx="126" cy="46" r="9"><title>Ears: hearing</title></circle>
            <circle class="bm-z ${zone('throat')}" cx="100" cy="88" r="9"><title>Voice: warm-up</title></circle>
            <ellipse class="bm-z ${zone('chest')}" cx="100" cy="126" rx="30" ry="18"><title>Chest: breath</title></ellipse>
            <circle class="bm-z ${zone('heart')}" cx="116" cy="124" r="8"><title>Heart: pulse, heart rhythm (HRV) and calm</title></circle>
            <circle class="bm-z ${zone('skin')}" cx="34" cy="196" r="8"><title>Skin: calm or excited (EDA)</title></circle>
            <ellipse class="bm-z unknown" cx="100" cy="172" rx="26" ry="15"><title>Belly: test it with an experiment</title></ellipse>
            </svg>`;
        const word = { helps: 'goes with better notes', hurts: 'goes with shorter notes', maybe: 'maybe helps', 'maybe-not': 'maybe hurts', none: 'no clear link', unknown: 'not enough data' };
        const rows = f.map((x) => `<div class="map-row ${x.verdict}"><i class="bm-dot ${x.verdict.replace('-not', '')}"></i><div><b>${esc(x.name)}</b> <span class="map-v">${word[x.verdict]}</span><div class="muted">${esc(x.text)}</div>`
            + (x.exp && x.verdict !== 'unknown' ? `<button class="link" data-exp="${EXP_FOR[x.exp] || x.exp}">Test it with an experiment →</button>` : '') + '</div></div>').join('');
        const exps = (D().experiments || []).filter((e) => e.done).slice(-3).map((e) => {
            const atts = app.expAttempts(e), cmp = compareConditions(atts.filter((a) => a.exp.cond === 'A').map((a) => a.result.phraseS), atts.filter((a) => a.exp.cond === 'B').map((a) => a.result.phraseS));
            return `<div class="map-row exp"><i class="bm-dot ${cmp.ok && cmp.clear ? (cmp.diff > 0 ? 'helps' : 'hurts') : 'none'}"></i><div><b>Tested: ${esc(e.title)}</b><div class="muted">${cmp.ok ? `${esc(e.labels.A)}: ${fmt(cmp.meanA)} s · ${esc(e.labels.B)}: ${fmt(cmp.meanB)} s${cmp.clear ? ' · a clear difference' : ' · no clear difference'}` : 'not enough notes'}</div></div></div>`;
        }).join('');
        const bellyDone = (D().experiments || []).some((e) => e.done && e.preset === 'belly');
        const bellyRow = bellyDone ? '' : '<div class="map-row unknown"><i class="bm-dot unknown"></i><div><b>Belly breath or chest breath</b> <span class="map-v">test it</span><div class="muted">The camera sees both; an experiment shows which one goes with your longer notes.</div><button class="link" data-exp="belly">Test it with an experiment →</button></div></div>';
        $('me-map').innerHTML = `<div class="card-title">${icon('heart')}<span>Body &amp; voice map</span></div>`
            + `<div class="map-wrap">${body}<div class="map-list">${m.need ? `<div class="muted">${m.need} more long note${m.need > 1 ? 's' : ''} with the camera on, and the map starts to fill in.</div>` : rows}${bellyRow}${exps}`
            + `<div class="muted small">Your notes compared with your own notes on similar pitches. A pattern is not a cause: an experiment (A and B in random order) tells you what really helps you.</div></div></div>`;
        for (const b of $('me-map').querySelectorAll('[data-exp]')) b.onclick = () => { app.go('exp'); const r = document.querySelector(`input[name=exp-preset][value=${b.dataset.exp}]`); if (r) { r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); } };
    }
    return { renderMe, passportHtml, wireMeGo };
};
