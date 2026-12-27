// A quiet interlude while SmartSpectra finds the breath. The feather is just
// balancing, not a breathing pacer or a measure of the signal.
'use strict';
const { mascot } = require('./cheer');
const { icon } = require('./words');

const scene = `<svg class="perch" viewBox="0 0 230 200" aria-hidden="true">
    <circle class="morning" cx="113" cy="106" r="77"/>
    <g fill="var(--leaf)" opacity=".55"><circle cx="42" cy="60" r="3"/><circle cx="175" cy="148" r="4"/><circle cx="184" cy="47" r="2"/></g>
    <path d="M14 181Q86 150 191 165M45 169q-8-10-9-23M161 162l17-18" fill="none" stroke="var(--twig)" stroke-width="5" stroke-linecap="round"/>
    <path fill="var(--leaf)" d="M37 157Q16 155 17 137Q38 139 37 157M41 158Q35 136 56 135Q57 151 41 158M171 151Q172 127 195 130Q193 148 171 151M176 163Q197 157 205 177Q183 180 176 163"/>
    <g class="balance">
        <g transform="translate(176 50) scale(-1.64 1.64)">${mascot()}</g>
        <g transform="translate(118 76) scale(1.13)">
            <g class="plume">
                <path d="M0 0Q-8-11 0-23Q10-37 33-38Q36-23 27-16L20-14L25-13Q18-3 0 0" fill="#FFB54F"/>
                <path d="M-5 7Q5-11 27-31M4-5l1-11M10-12l10-4" stroke="#AB5C1C" fill="none" stroke-width="2" stroke-linecap="round"/>
            </g>
        </g>
    </g>
</svg>`;

const tips = [
    'I’ll balance this feather. You just breathe quietly as usual.',
    'Let your shoulders soften. There’s no need for a big breath.',
    'Relax your jaw. I’ll keep my beak closed, too.',
    'Think of an easy first note. Let’s keep it a secret for now.',
];
let paused = false;

// Keep one SVG mounted across countdown and tip changes, including when
// the singer presses the calibration button before the signal settles.
function mountFeather(el, checks) {
    el.className = 'coach breathe feather';
    el.dataset.t = '';
    el.innerHTML = `${scene}<div class="coach-txt">
        <div class="feather-status"></div><div class="coach-t"></div>
        <div class="coach-s" aria-live="polite"></div>${checks}</div>
        <button type="button" class="feather-toggle"></button>`;
    const button = el.querySelector('button'), title = el.querySelector('.coach-t');
    const status = el.querySelector('.feather-status'), tip = el.querySelector('.coach-s');
    function syncPause() {
        el.classList.toggle('still', paused);
        button.title = paused ? 'Resume animation and tips' : 'Pause animation and tips';
        button.setAttribute('aria-label', button.title);
        button.innerHTML = paused ? icon('play') : icon('pause');
    }
    syncPause();
    button.onclick = (event) => {
        paused = !paused;
        syncPause();
        if (event.detail) button.blur();
    };
    button.onkeydown = (event) => { if (event.code === 'Space') event.stopPropagation(); };
    // left: seconds until the breath is found (the app's one estimate); then: what follows, e.g. ", then 22 s to learn your quiet breath".
    return (elapsed, standing, singing, task, left = Math.ceil((40000 - elapsed) / 1000), then = '') => {
        const timing = left > 0 ? `Finding your breath · about ${left} s${then}` : 'Still finding your breath · keep still and quiet';
        const heading = standing ? 'Let’s stand still together.' : 'Let’s sit still together.';
        const message = task ? `${timing} · ${task} starts automatically` : timing;
        if (title.textContent !== heading) title.textContent = heading;
        if (status.textContent !== message) status.textContent = message;
        if (paused && tip.textContent) return;
        const i = Math.floor(elapsed / 11000);
        const line = i >= tips.length ? 'Keep your upper chest in view and breathe as usual.'
            : i === 3 && !singing ? 'Just notice your next breath. Let it come at its own pace.' : tips[i];
        if (tip.textContent !== line) tip.textContent = line;
    };
}
module.exports = { mountFeather };
