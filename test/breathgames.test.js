'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { makeGame, roundStars, gameStars, foldSemis, dandelionLevelAfter, dandelionFull, DANDELION_LEVELS, DANDELION_START } = require('../src/breathgames');

// Feed a game 20 ms frames from a sound function until it is done (or time runs out).
function play(kind, sound, opt = {}) {
    const g = makeGame({ kind, base: 55, ...opt });
    for (let t = 0; t < 400000 && !g.done; t += 20) { const s = sound(g, t); g.feed(t, s.db, s.f0); }
    return g;
}
const quiet = { db: -62, f0: null };

test('dandelion: blows of about 6 s give five stars at level 2; then the level asks for 7 s', () => {
    const g = play('dandelion', (g, t) => (g.phase === 'out' && t - g.phaseStart > 500 && t - g.phaseStart < 6600 ? { db: -35, f0: null } : quiet));
    assert.equal(g.rounds.length, 5);
    for (const r of g.rounds) assert.ok(Math.abs(r.sec - 6) < 0.6, String(r.sec));
    assert.deepEqual(g.rounds.slice(0, 2).map((r) => r.stars), [5, 5]);
    assert.equal(g.rounds[2].full, 7); // two clear heads: the third asks for 7 s
    assert.ok(g.rounds.slice(2).every((r) => r.stars === roundStars('dandelion', r) && r.stars >= 3));
});

test('dandelion: no blow heard counts as unheard, no stars', () => {
    const g = play('dandelion', () => quiet);
    assert.equal(g.rounds.length, 5);
    assert.ok(g.rounds.every((r) => r.unheard && r.sec === 0));
    assert.equal(g.summary().stars, 0);
});

test('sailboat: the best crossing counts; an even hiss is steady', () => {
    let k = 0;
    const g = play('sail', (g, t) => {
        if (g.phase !== 'hiss') return quiet;
        const el = t - g.phaseStart, len = [8000, 21000, 13000][g.round];
        return el > 400 && el < 400 + len ? { db: -30, f0: null } : quiet;
    });
    void k;
    assert.equal(g.rounds.length, 3);
    assert.deepEqual(g.rounds.map((r) => r.stars), [2, 5, 3]);
    assert.equal(g.summary().stars, 5);
    assert.ok(g.rounds.every((r) => r.steady >= 0.9));
});

test('slide: singing the hills an octave up counts; silence does not', () => {
    const good = play('slide', (g, t) => { const p = g.path(t); return p == null ? quiet : { db: -28, f0: 440 * 2 ** ((p + 12.4 - 69) / 12) }; });
    assert.equal(good.rounds.length, 4);
    assert.ok(good.rounds.every((r) => r.share > 0.9));
    assert.equal(good.summary().stars, 5);
    const none = play('slide', () => quiet);
    assert.equal(none.summary().stars, 0);
});

test('stars and octave folding', () => {
    assert.equal(roundStars('dandelion', { sec: 4.2 }), 3);
    assert.equal(roundStars('sail', { sec: 12 }), 3);
    assert.equal(gameStars('dandelion', [{ sec: 6 }, { sec: 2 }, { sec: 7 }]), 5);
    assert.equal(foldSemis(12.4).toFixed(1), '0.4');
    assert.equal(foldSemis(-11).toFixed(0), '1');
});

test('slide: a glide half a second late and a little off still counts', () => {
    const g = play('slide', (g, t) => { const p = g.path(t - 500); return p == null ? quiet : { db: -28, f0: 440 * 2 ** ((p - 1.6 - 69) / 12) }; });
    assert.ok(g.rounds.every((r) => r.share >= 0.6), JSON.stringify(g.rounds));
});

test('dandelion with the camera: a slow exhale the microphone cannot hear still blows the seeds', () => {
    const g = makeGame({ kind: 'dandelion', base: 55, calib: { sign: 1, tidalAmp: 1 } });
    let v = 0, outAt = null;
    for (let t = 0; t < 400000 && !g.done; t += 20) {
        if (g.phase === 'in') { v = Math.min(3, v + 0.02); outAt = null; }           // the chest rises ~3 breaths
        else if (g.phase === 'out') { outAt = outAt ?? t; const e = t - outAt; v = e > 300 && e < 6300 ? 3 - (3 * (e - 300)) / 6000 : v; } // falls over 6 s
        else v += (0 - v) * 0.01;
        if (t % 40 === 0) g.chest(t, v + 0.01 * Math.sin(t / 50), true);
        g.feed(t, -62, null);                                                        // the microphone hears nothing
    }
    assert.ok(g.rounds.every((r) => r.by === 'camera' && r.sec >= 5 && r.inRise >= 2), JSON.stringify(g.rounds));
});

test('dandelion: a camera with no stable frames changes nothing', () => {
    const g = makeGame({ kind: 'dandelion', base: 55, calib: { sign: 1, tidalAmp: 1 } });
    for (let t = 0; t < 400000 && !g.done; t += 20) { if (t % 40 === 0) g.chest(t, Math.sin(t / 900), false); g.feed(t, -62, null); }
    assert.ok(g.rounds.every((r) => r.unheard), JSON.stringify(g.rounds));
});

test('dandelion level: two clear heads in a row go up, two misses go down, within bounds', () => {
    let st = {};
    assert.equal(dandelionLevelAfter(st, { unheard: true }).level, DANDELION_START); // old data: no level yet
    assert.equal(dandelionFull(DANDELION_START), 6);
    st = dandelionLevelAfter(st, { sec: 6 }); assert.deepEqual(st, { level: 2, run: 1, change: 0 });
    st = dandelionLevelAfter(st, { sec: 5.5 }); assert.deepEqual(st, { level: 3, run: 0, change: 1 }); // 5.5 >= 90 % of 6
    st = dandelionLevelAfter(st, { sec: 5 }); assert.equal(st.run, 0); // between: neither
    st = dandelionLevelAfter(st, { sec: 3 }); st = dandelionLevelAfter(st, { unheard: true }); assert.equal(st.run, -1); // unheard does not count
    st = dandelionLevelAfter(st, { sec: 2 }); assert.deepEqual(st, { level: 2, run: 0, change: -1 });
    // Bounds.
    let top = { level: DANDELION_LEVELS.length, run: 5 };
    top = dandelionLevelAfter(top, { sec: 20 }); assert.equal(top.level, DANDELION_LEVELS.length);
    let low = { level: 1, run: -3 };
    low = dandelionLevelAfter(low, { sec: 0.5 }); assert.equal(low.level, 1);
    assert.equal(dandelionLevelAfter({ level: 99, run: 'x' }, { unheard: true }).level, DANDELION_START);
});

test('dandelion level: the game asks for more after clear heads, keeps the level in the summary and stars follow the target', () => {
    const seen = [];
    const g = play('dandelion', (g, t) => (g.phase === 'out' && t - g.phaseStart > 500 && t - g.phaseStart < 500 + 1000 * g.full + 200 ? { db: -35, f0: null } : quiet), { onLevel: (s) => seen.push(s.level) });
    // Always blows the whole head: 2 -> 3 after round 2, 3 -> 4 after round 4.
    assert.deepEqual(g.rounds.map((r) => r.full), [6, 6, 7, 7, 8]);
    assert.deepEqual(seen, [2, 3, 3, 4, 4]);
    assert.deepEqual(g.summary().level, { from: 2, to: 4 });
    assert.ok(g.rounds.every((r) => r.stars === 5));
    // Seeds: the whole head flies only at the level's target.
    assert.equal(roundStars('dandelion', { sec: 6, full: 8 }), 3);
    assert.equal(roundStars('dandelion', { sec: 6 }), 5); // old rounds without a target: 6 s
});

test('a sound under 1 s is a false start: the round is not used up, the next real blow counts', () => {
    for (const kind of ['sail', 'dandelion']) {
        const g = play(kind, (g, t) => {
            if (g.phase !== 'hiss' && g.phase !== 'out') return quiet;
            const el = t - g.phaseStart;
            const click = g.round === 1 && el > 800 && el < 1200, blow = el > 2500 && el < (kind === 'sail' ? 9000 : 8000);
            return click || (blow && g.round === 1) || (g.round !== 1 && el > 600 && el < 7000) ? { db: -32, f0: null } : quiet;
        });
        assert.equal(g.rounds.length, kind === 'sail' ? 3 : 5);
        assert.ok(g.rounds.every((r) => r.sec >= 1 && !r.unheard), `${kind} ${JSON.stringify(g.rounds)}`);
    }
});

test('dandelion: a full sniff, a short top-up, and a rest of normal breaths after each blow, longer after a longer blow', () => {
    const phases = [];
    const g = play('dandelion', (g, t) => {
        if (phases.at(-1)?.ph !== g.phase) phases.push({ ph: g.phase, t, sniff2: g.sniff2 });
        return g.phase === 'out' && t - g.phaseStart > 500 && t - g.phaseStart < (g.round === 0 ? 2500 : 8500) ? { db: -35, f0: null } : quiet;
    });
    const rests = [];
    for (let i = 0; i < phases.length - 1; i++) if (phases[i].ph === 'rest') rests.push(phases[i + 1].t - phases[i].t);
    assert.ok(rests[0] >= 6000 && rests[0] < 6200, `after a 2 s blow: ${rests[0]}`);   // at least two normal breaths' time
    assert.ok(rests[1] >= 8300 && rests[1] < 8800, `after an 8 s blow: ${rests[1]}`);
    const ins = [];
    for (let i = 0; i < phases.length - 1; i++) if (phases[i].ph === 'in') ins.push(phases[i + 1].t - phases[i].t);
    assert.ok(ins.every((d) => d >= 3500 && d < 3600), String(ins));
    assert.equal(g.rounds.length, 5);
});
