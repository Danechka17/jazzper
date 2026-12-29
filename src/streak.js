// The streak in Song Forest (owner: two modes that take turns from take to take, no sounds).
// st: the take's state, changed here: { streakMode: 'grow' | 'tint', streak (berries in a row),
// gulpAt (ms of the last berry), streakK (the eased share) }; total: berries in the song.
'use strict';

// 'grow': each berry in a row puffs the bird up past its new size and lets it settle a step bigger;
// the steps are sized so a whole song in one streak ends at GROW_MAX times. A miss eases it back.
const GROW_MAX = 1.6;
function streakShare(st, total, now) {
    const want = total ? Math.min(1, (st.streak || 0) / Math.max(1, total)) : 0;
    st.streakK = (st.streakK ?? 0) + (want - (st.streakK ?? 0)) * 0.12;
    return { k: st.streakK, gulp: st.gulpAt ? (now - st.gulpAt) / 1000 : 9 };
}
/** The bird's size factor in the 'grow' mode (1 otherwise, and with less motion). */
function streakScale(st, total, now, still = false) {
    if (st.streakMode !== 'grow' || still) return 1;
    const { k, gulp } = streakShare(st, total, now);
    const puff = gulp < 0.08 ? Math.sin((Math.PI / 2) * gulp / 0.08) : Math.exp(-(gulp - 0.08) / 0.17);
    return (1 + (GROW_MAX - 1) * k) * (1 + 0.42 * puff * (st.streak ? 1 : 0));
}
// 'tint': the bird turns from its teal through plum to a muted berry red (hue goes up, so the middle
// is a clean plum; saturation dips there so it is not neon), its breast flashing warm at each berry.
const TINT = { body: [[170, 78, 36], [338, 46, 47]], wing: [[171, 72, 21], [336, 50, 27]], belly: [[160, 70, 95], [338, 70, 94]] };
const hslOf = ([h, s, l]) => `hsl(${h.toFixed(1)} ${s.toFixed(1)}% ${l.toFixed(1)}%)`;
const tintMix = (a, b, k) => a.map((v, j) => v + (b[j] - v) * k - (j === 1 ? Math.min(40, a[1] * 0.55) * Math.sin(Math.PI * k) : 0));
/** The bird's colours in the 'tint' mode, or undefined for its own colours. */
function streakColors(st, total, now) {
    if (st.streakMode !== 'tint') return undefined;
    const { k, gulp } = streakShare(st, total, now), u = Math.min(1, k * 1.25);
    if (u < 0.01 && gulp > 0.25) return undefined;
    const c = Object.fromEntries(Object.entries(TINT).map(([n, [a, b]]) => [n, hslOf(tintMix(a, b, u))]));
    if (gulp < 0.25 && st.streak) c.belly = hslOf(tintMix(tintMix(TINT.belly[0], TINT.belly[1], u), [45, 100, 92], 0.6 * (1 - gulp / 0.25)));
    return c;
}

module.exports = { GROW_MAX, streakScale, streakColors };
