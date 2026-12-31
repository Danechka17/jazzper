// The Progress screen: the list of long notes, the chart of every good take, the breath pattern
// (insight), the record cards and this week's garden. The app's state comes in through app.
'use strict';
const { drawProgress, PALETTE } = require('./timeline');
const { fmt, icon, breathSize } = require('./words');
const { midiName } = require('./pitch');
const { measuredInhale, zoneVerdict, inhaleZone, pearson } = require('./analysis');
const $ = (id) => document.getElementById(id);
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

module.exports = function progressView(app) {
    const D = app.data;
    const { inTune, groupOf, groupName, breathWords, bestOf } = app.words;
    function weekStats() {
        // This calendar week from Monday, as the garden under it shows (not the last 7 days).
        const mon = new Date(); mon.setHours(0, 0, 0, 0); mon.setDate(mon.getDate() - ((mon.getDay() + 6) % 7));
        const since = mon.getTime(), days = new Set();
        let s = 0;
        for (const a of D().attempts) { const t = Date.parse(a.createdAt); if (t >= since) { days.add(new Date(t).toDateString()); if (a.result.ok) s += a.result.phraseS; } }
        for (const g of D().songs || []) { const t = Date.parse(g.createdAt); if (t >= since) { days.add(new Date(t).toDateString()); if (g.result.ok) s += g.result.durS; } }
        for (const c of D().checks || []) { const t = Date.parse(c.at); if (t >= since) days.add(new Date(t).toDateString()); }
        return { days: days.size, minutes: Math.round(s / 60), seconds: Math.round(s) };
    }

    function attemptLine(a) {
        const r = a.result;
        if (!r.ok) return 'no note found';
        const bw = breathWords(a);
        const parts = [r.pitch ? `${fmt(inTune(a))} s in tune` : `${fmt(r.phraseS)} s`];
        parts.push(bw ? bw.short : r.camera?.status === 'none' ? 'breath not seen' : '');
        if (a.exp) parts.push(`experiment ${a.exp.cond}`);
        return parts.filter(Boolean).join(' · ');
    }

    function renderAttempts() {
        const list = $('attempts');
        $('att-count').textContent = D().attempts.length ? `(${D().attempts.length})` : '';
        list.innerHTML = '';
        const prevId = bestOf(app.current() || D().attempts.at(-1))?.id;
        D().attempts.forEach((a, i) => {
            const d = document.createElement('div');
            d.className = 'att' + (a.id === app.selectedId() ? ' sel' : '') + (a.id === prevId ? ' prev' : '');
            d.style.setProperty('--c', PALETTE[i % PALETTE.length]);
            d.innerHTML = `<span class="t">${a.targetMidi != null ? midiName(a.targetMidi) : 'Any note'} <span class="muted">#${app.no(a)}</span></span>
                <span class="muted">${app.whenText(a.createdAt)}</span>
                <span class="m">${attemptLine(a)}</span>`;
            d.onclick = () => app.openItem('att', a);
            list.prepend(d); // newest first
        });
        renderRecords();
        renderProgress();
        renderInsight();
        app.renderSongs();
        app.renderExpList();
    }

    // Progress: every good take on one chart; the focus note is the shown take's, else the latest.
    let progressHits = [];
    function renderProgress() {
        const ok = D().attempts.filter((a) => a.result.ok);
        const fa = app.current() || ok.at(-1), focus = fa ? groupOf(fa) : null;
        const items = ok.map((a) => {
            const z = measuredInhale(a) ? zoneVerdict(a.result.breath.prepDepthX, inhaleZone(D().attempts.filter((b) => b.id !== a.id), a.calib?.at)) : null;
            return { id: a.id, n: a.n, sample: a.sample, inTune: inTune(a), len: a.result.phraseS, zone: z || (measuredInhale(a) ? 'unknown' : null), focus: groupOf(a) === focus, sel: a.id === app.selectedId() };
        });
        // A measured breath before the zone exists counts as "in" colour-wise only when a zone exists.
        for (const it of items) if (it.zone === 'unknown') it.zone = null;
        progressHits = drawProgress($('overlay'), items, { focusName: fa ? groupName(fa) : '' });
        $('progress-title').textContent = `Long notes${fa ? ` on ${groupName(fa)}` : ''} · seconds in tune`;
    }

    function renderInsight() {
        // Only attempts whose inhale before the note the camera could measure.
        const ok = D().attempts.filter((a) => a.result.ok && a.result.breath && a.result.breath.prepDepthX != null
            && a.result.camera?.status !== 'none' && !(a.result.camera?.status === 'partial' && a.result.camera.where === 'before'));
        const el = $('insight');
        if (ok.length < 4) { el.innerHTML = `${4 - ok.length} more long note${4 - ok.length === 1 ? '' : 's'} with the camera on, and you will see how your breath and your notes go together.`; return; }
        const res = pearson(ok.map((a) => a.result.breath.prepDepthX), ok.map(inTune));
        const lines = [];
        // A pattern needs breaths of different sizes and enough notes: four small breaths of nearly the same
        // size say nothing about deeper ones (a correlation of 4 points is mostly chance).
        const sizes = new Set(ok.map((a) => breathSize(a.result.breath.prepDepthX)));
        if (sizes.size < 2) lines.push(`So far every breath before a note was <b>${[...sizes][0]}</b>. Try one note after a deeper breath to see what changes.`);
        else if (res && ok.length < 6) lines.push(`${6 - ok.length} more long note${6 - ok.length === 1 ? '' : 's'}, and you will see whether a deeper breath helps your notes.`);
        else if (res) {
            const a = Math.abs(res.r), strength = a > 0.7 ? 'A clear pattern' : a > 0.4 ? 'A pattern' : a > 0.2 && ok.length >= 8 ? 'A slight pattern' : null;
            lines.push(strength ? `<b>${strength}:</b> after a deeper breath your notes stay in tune ${res.r > 0 ? 'longer' : 'shorter'} (${res.n} notes).`
                : `So far, how deeply you breathe in and how long your notes stay in tune don’t go together (${res.n} notes): the note itself matters more for you right now.`);
        }
        const z = app.zoneFor(D().calib?.at);
        if (z.ready) {
            const mid = (z.lo + z.hi) / 2, size = mid < 1.6 ? 'small' : mid < 3 ? 'medium' : 'deep';
            const pc = (x) => Math.max(0, Math.min(100, (100 * x) / 4));
            lines.push(`Your best notes start after a <b>${size} breath</b>. ${Math.round(z.inZoneShare * 100)}% of your notes started with a breath like that.`
                + `<div class="zone-bar" title="Breath before your best notes"><div class="zb-fill" style="left:${pc(z.lo)}%;width:${pc(z.hi) - pc(z.lo)}%"></div><span class="zb-q" style="left:${pc(1)}%">your quiet breath</span><span class="zb-l">small</span><span class="zb-m">medium</span><span class="zb-r">deep</span></div>`);
        } else if (D().calib?.at && z.need) {
            // Breath sizes are measured against the quiet breath, so the zone starts again after each one.
            lines.push(`${icon('breath')} <b>${z.need} more long note${z.need === 1 ? '' : 's'}</b> and you will see which breath comes before your best notes. `
                + '<span class="muted">It is counted from your latest quiet breath, because breath sizes are measured against it.</span>');
        }
        el.innerHTML = lines.join('<br>') + '<span class="muted small">A pattern in your practice, not a diagnosis.</span>';
    }
    function renderRecords() {
        const el = $('records');
        if (!el) return;
        const ok = D().attempts.filter((a) => a.result.ok);
        const best = ok.length ? ok.reduce((x, y) => (inTune(y) > inTune(x) ? y : x)) : null;
        const weekAgo = Date.now() - 7 * 86400000;
        const old = ok.filter((a) => Date.parse(a.createdAt) < weekAgo);
        const oldBest = old.length ? Math.max(...old.map(inTune)) : null;
        const gain = best && oldBest != null && Date.parse(best.createdAt) >= weekAgo ? inTune(best) - oldBest : 0;
        const songs = (D().songs || []).filter((x) => x.result.ok);
        // The song take with the most phrases clean to the end (a tie goes to the larger share).
        const bs = songs.length ? songs.reduce((x, y) => (y.result.cleanN > x.result.cleanN || (y.result.cleanN === x.result.cleanN && y.result.cleanN / y.result.phrases.length > x.result.cleanN / x.result.phrases.length) ? y : x)) : null;
        const w = weekStats();
        const card = (ic, k, v, sub, extra = '') => `<div class="rec card"><div class="k">${icon(ic)}${k}</div><div class="v">${v}</div><div class="s muted">${sub}</div>${extra}</div>`;
        el.innerHTML = card('trophy', 'Longest note in tune', best ? `${fmt(inTune(best))} s` : '—', best ? `${groupName(best)} · ${app.whenText(best.createdAt)}${gain >= 0.3 ? ` · <span class="ok-text">+${fmt(gain)} s this week</span>` : ''}` : 'sing a long note')
            + card('music', 'Song phrases clean to the end', bs ? `${bs.result.cleanN} of ${bs.result.phrases.length}` : '—', bs ? (bs.title ? esc(bs.title) : `Song ${app.no(bs)}`) : 'sing a song')
            + card('sprout', 'This week', `${w.days} practice day${w.days === 1 ? '' : 's'}`, w.seconds < 60 ? `${w.seconds} s of singing` : `${w.minutes} min of singing`, garden());
        $('pr-week').textContent = '';
    }
    // One flower for every day you practised this week (Monday to Sunday). Missed days stay as soil:
    // nothing is lost, the week simply starts again.
    function garden() {
        const now = new Date(), mon = new Date(now); mon.setHours(0, 0, 0, 0); mon.setDate(mon.getDate() - ((mon.getDay() + 6) % 7));
        const days = new Set();
        const add = (iso) => { const t = new Date(iso); if (t >= mon) days.add(t.toDateString()); };
        D().attempts.forEach((a) => add(a.createdAt)); (D().songs || []).forEach((g) => add(g.createdAt)); (D().checks || []).forEach((c) => add(c.at));
        const cells = Array.from({ length: 7 }, (_, i) => {
            const d = new Date(mon); d.setDate(mon.getDate() + i);
            const did = days.has(d.toDateString()), today = d.toDateString() === now.toDateString(), future = d > now && !today;
            const pet = ['p1', 'p2', 'p3'][i % 3];
            const pic = did ? `<svg viewBox="0 0 24 32" class="flower ${pet}"><path class="stem" d="M12 31V15"/><path class="lf" d="M12 24q-6-1-7-6q6 0 7 6z"/><g class="petals"><circle cx="12" cy="7" r="4"/><circle cx="17" cy="11" r="4"/><circle cx="7" cy="11" r="4"/><circle cx="9" cy="16" r="4"/><circle cx="15" cy="16" r="4"/></g><circle class="mid" cx="12" cy="12" r="3"/></svg>`
                : `<svg viewBox="0 0 24 32" class="seed${today ? ' is-today' : ''}${future ? ' future' : ''}"><ellipse cx="12" cy="29" rx="7" ry="2.2"/>${today ? '<path class="stem" d="M12 28v-4"/><path class="lf" d="M12 25q-3-1-4-4q3 0 4 4z"/>' : ''}</svg>`;
            return `<div class="g-day${did ? ' did' : ''}" title="${d.toLocaleDateString([], { weekday: 'long' })}${did ? ': you practised' : ''}" style="--i:${i}">${pic}<span>${'MTWTFSS'[i]}</span></div>`;
        }).join('');
        return `<div class="garden">${cells}</div>`;
    }
    return { renderAttempts, weekStats, hits: () => progressHits };
};
