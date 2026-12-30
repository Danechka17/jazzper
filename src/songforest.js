// Song Forest's live scene: the song's berries on a staff in its key, the bird (your voice) that picks
// them, rests on a branch between phrases and grows or changes colour with a streak, and one big
// command on the sky. The app's state comes in through app (read each frame: it is replaced).
'use strict';
const { FOLLOW_TOL, HOLD_MS, airCurls, berryMissed, berryPicked, drawBerry, keyName, drawSky } = require('./flight');
const { drawBird, feetBelow } = require('./bird');
const { drawLivePitch } = require('./timeline');
const { fitKey } = require('./staff');
const { midiName, hzToMidi, foldOctaves } = require('./pitch');
const { streakScale, streakColors } = require('./streak');

module.exports = function songForest(app) {
    const { $, live, since, medianOf, birdY, gaugeValue, zoneFor, suggestedNote, lessMotion, counterAt, bumpCounter } = app;
    const SONG_BACK_MS = 2500, SONG_AHEAD_MS = 8000; // the bird near the left: little empty sky behind it, the berries ahead in view
    function songScene(now) {
        const mi = app.modeInfo(), data = app.data(), sdkRunning = app.sdkRunning(), f = mi.follow;
        // Only this take's voice: the last take's trail must not linger (the bird would drop in from it).
        // Without a song nothing waits ahead, so most of the view is what you just sang.
        const back = f ? SONG_BACK_MS : 8500, ahead = f ? SONG_AHEAD_MS : 2000;
        // Quiet singing too (fq: a clear pitch under the loudness line), so soft passages are not holes in the curve.
        // The tracker's octave slips are folded back, or the curve leaps off the scale and back.
        const pts = foldOctaves(since(live.audio, Math.max(now - back, mi.start)).filter((p) => (p.f0 || p.fq)).map((p) => ({ t: p.t, v: hzToMidi(p.f0 || p.fq) })));
        // The scale goes by sung sound only: runs of 0.15 s or more (a click or a breath gives a lone point).
        const sung = [];
        for (let i = 0, j = 0; i < pts.length; i = j) {
            j = i + 1; while (j < pts.length && pts[j].t - pts[j - 1].t <= 60 && Math.abs(pts[j].v - pts[j - 1].v) <= 2) j++;
            if (pts[j - 1].t - pts[i].t >= 150) sung.push(...pts.slice(i, j));
        }
        const recent = sung.slice(-60).map((p) => p.v);
        const near = recent.length ? medianOf(recent) : (mi.songMid ?? (mi.voiceMid ??= suggestedNote())); // before you sing: where your voice usually is
        // With a song: the scale is the melody's, in its current key and in the octave of your voice, and
        // wide enough for all of it. Without one: it follows your voice. Either way it moves smoothly.
        let want = near;
        if (f) { // the octave changes only when your voice is clearly in another one (no flipping back and forth)
            // (before your voice leaves the view: the scale is only ±span semitones high)
            const c0 = f.centre(null), edge = Math.max(5, Math.max(7, Math.ceil(f.span / 2) + 2) - 1.5);
            const nowV = sung.length ? medianOf(sung.slice(-15).map((p) => p.v)) : near;
            const out = sung.length && now - sung.at(-1).t < 300 && mi.oct != null && Math.abs(c0 - 12 * mi.oct - nowV) > edge;
            mi.outSince = out ? (mi.outSince ?? now) : null; // out of view for a moment (a slip, a laugh) does not flip the scale
            if (mi.oct == null || Math.abs(c0 - 12 * mi.oct - near) > 8 || (out && now - mi.outSince > 700)) { mi.oct = Math.round((c0 - nowV) / 12); mi.outSince = null; }
            want = c0 - 12 * mi.oct;
        }
        // Free singing: the scale holds all you sang in view (the lowest and highest tenth set aside),
        // stays put while that fits, and moves or widens only when the voice nears an edge (a scale that
        // follows every phrase slides the curve already drawn up and down).
        if (!f) {
            const vs = sung.map((p) => p.v).sort((a, b) => a - b);
            const lo = vs.length ? vs[Math.floor(vs.length * 0.1)] : near - 3, hi = vs.length ? vs[Math.floor(vs.length * 0.9)] : near + 3;
            const need = Math.min(12, Math.max(7, Math.ceil((hi - lo) / 2) + 2));
            mi.freeSpan = Math.max(need, (mi.freeSpan ?? need) - (need < (mi.freeSpan ?? need) - 1 ? 0.01 : 0)); // widens at once, narrows slowly
            // What you sing now always stays in view: when all of it does not fit, the older notes give way.
            const room = mi.freeSpan - 1.5, aim = mi.freeAim, nowV = sung.length ? medianOf(sung.slice(-15).map((p) => p.v)) : near;
            if (aim == null || lo < aim - room || hi > aim + room || Math.abs(nowV - aim) > room - 1)
                mi.freeAim = Math.max(nowV - (room - 2), Math.min(nowV + (room - 2), (lo + hi) / 2));
            want = mi.freeAim;
        }
        mi.songMid = (mi.songMid ?? want) + (want - (mi.songMid ?? want)) * (f ? 0.12 : 0.05);
        const mid = Math.round(mi.songMid), span = f ? Math.max(7, Math.ceil(f.span / 2) + 2) : Math.round(mi.freeSpan);
        // The background staff in the song's key as you sing it (C major in free singing); kept while
        // the key and the octave stay, so the clef does not flip.
        const tonic = f && mi.wkey ? (((mi.wkey.tonic + (f.key() ?? 0)) % 12) + 12) % 12 : 0, minor = !!(f && mi.wkey?.mode === 'minor');
        const doM = mid - ((((mid - tonic) % 12) + 12) % 12);
        // The clef is chosen again when the song has moved off the staff (the start guesses your voice;
        // a low voice then sang under the lines in the treble clef).
        const fit = fitKey(doM, [mid - doM], minor);
        if (!mi.staffKey || mi.staffKey.doMidi !== doM || mi.staffKey.minor !== minor || (fit.clef !== mi.staffKey.clef && Math.abs(mi.staffKey.pos(mid - doM) - 4) > 4.5)) mi.staffKey = fit;
        // No pitch line here (owner: the broken purple line looked bad): the bird is your voice, with soft air curls behind it.
        // At the start the view begins where the song starts, so the bird sets off from the left (owner:
        // it started in the middle with an empty sky behind it); it then moves right until there is
        // `back` of song behind it, and stays there.
        const t0 = Math.max(now - back, mi.start - 600), t1 = t0 + back + ahead;
        const g = drawLivePitch($('live-pitch'), pts, { t0, t1, kind: 'notes', name: midiName, mid, span, staffKey: mi.staffKey, curve: false,
            backdrop: (c, w, h) => drawSky(c, w, h, now) });
        if (!g) return;
        const { ctx, X, Y } = g;
        let got = 0;
        if (!f) $('live-rings').parentNode.hidden = true;
        if (f) {
            // The owner's chosen effects (the demo): a picked berry bursts with "+1" and flies to the
            // counter, which jumps; a missed one jiggles, greys and falls. The streak grows the bird or
            // colours it (the two modes take turns from take to take).
            mi.pickAt ??= new Map(); mi.missAt ??= new Map(); mi.bumped ??= new Set();
            for (const x of f.got) if (!mi.pickAt.has(x)) { mi.pickAt.set(x, now); mi.streak = (mi.streak || 0) + 1; mi.gulpAt = now; } // no sound for a pick (owner: beeps while holding a note are hard)
            for (const x of f.missed) if (!mi.missAt.has(x)) { mi.missAt.set(x, now); mi.streak = 0; }
            const cAt = counterAt(g), still = lessMotion();
            for (const x of f.missed) {
                if (x.t < now - SONG_BACK_MS) continue;
                const age = (now - mi.missAt.get(x)) / 1000, bx = X(x.t), by = Y(f.at(x.i, mid));
                if (still) { drawBerry(ctx, bx, by, 'missed'); continue; }
                berryMissed(ctx, bx, by, age);
            }
            for (const x of f.got) {
                const age = (now - mi.pickAt.get(x)) / 1000, bx = X(x.t), by = Y(f.at(x.i, mid));
                if (still) { if (x.t >= now - SONG_BACK_MS) drawBerry(ctx, bx, by, 'got'); continue; }
                if (age >= 0.6 && !mi.bumped.has(x)) { mi.bumped.add(x); bumpCounter(); }
                berryPicked(ctx, bx, by, age, cAt);
            }
            got = f.got.length;
            const kn = keyName(mi.wkey, f.key() ?? 0);
            $('live-key').textContent = kn ? `Your key: ${kn}` : '';
            $('live-key').title = f.shift == null ? (mi.keyFrom === 'checkup' ? 'Chosen from your check-up notes; your first note sets it' : mi.keyFrom === 'recent' ? 'Chosen from your recent singing; your first note sets it' : 'A middle key to start; your first note sets it') : 'Set by your first note';
            // The next ones wait ahead, spaced as in the song; they glide up when you pick one.
            const p0 = f.notes[Math.min(f.ptr, f.notes.length - 1)].t;
            mi.berryOff = mi.berryOff == null ? p0 : mi.berryOff + (p0 - mi.berryOff) * 0.15;
            mi.tempo = (mi.tempo ?? 1) + (f.tempo() - (mi.tempo ?? 1)) * 0.05; // the berries' spacing follows your tempo
            // While you sing the next berry's note, it comes to the bird and is picked there (owner: berries
            // seemed to pop late: the next one waited 0.65 s ahead and jumped back to the bird when picked).
            const hd = f.hold && !f.hold.used && f.ptr < f.notes.length ? f.hold.m - f.at(f.ptr, mid) : null;
            const onNext = hd != null && Math.abs(hd - 12 * Math.round(hd / 12)) <= FOLLOW_TOL;
            mi.magnet = (mi.magnet ?? 0) + ((onNext ? 1 : 0) - (mi.magnet ?? 0)) * (onNext ? 0.35 : 0.15);
            const lead = 450 * (1 - mi.magnet);
            for (let j = f.notes.length - 1; j >= f.ptr; j--) {
                const tt = now + lead + (f.notes[j].t - mi.berryOff) * 1000 * mi.tempo;
                if (tt > t1 + 500) continue;
                drawBerry(ctx, X(tt), Y(f.at(j, mid)), j === f.ptr ? 'next' : 'ahead', now);
            }
            $('live-rings').parentNode.hidden = false;
            $('live-rings-k').textContent = 'Berries';
            $('live-rings').textContent = `${got} / ${f.notes.length}`;
        }
        // The bird: at the head of your voice while you sing; on a branch in the pauses, puffing up with your breath.
        const head = pts.at(-1), size = Math.min(54, g.h * 0.2), resting = !head || now - head.t > 350;
        const y = birdY(now, Math.max(size * 0.6, Math.min(g.h - size * 0.6, head && !resting ? Y(head.v) : f && f.ptr < f.notes.length ? Y(f.at(f.ptr, mid)) : head ? Y(head.v) : Y(mid)))), x = X(now); // resting: at the next berry's height // never off the bottom or the top
        if (resting) {
            const bx = sdkRunning && data.calib?.tidalAmp ? gaugeValue(now) : null, z = zoneFor(data.calib?.at);
            const puff = bx == null ? 0 : Math.min(1, bx / (z.ready ? z.hi : 3));
            mi.puff = (mi.puff ?? 0) + (puff - (mi.puff ?? 0)) * 0.12;
            ctx.save(); ctx.strokeStyle = '#8B6B4A'; ctx.lineWidth = 6; ctx.lineCap = 'round';
            const fy = y + feetBelow(size, mi.puff) + 3;
            ctx.beginPath(); ctx.moveTo(x - 58, fy + 4); ctx.lineTo(x + 40, fy - 2); ctx.stroke();
            ctx.strokeStyle = '#7FCFB8'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(x - 30, fy + 2); ctx.quadraticCurveTo(x - 24, fy - 10, x - 12, fy - 12); ctx.stroke();
            ctx.restore();
            drawBird(ctx, x, y, size, { puff: mi.puff, t: now });
        } else {
            if (!lessMotion() && (!mi.trail?.length || now - mi.trail.at(-1).t >= 110)) { (mi.trail ??= []).push({ t: now, y, i: (mi.trailN = (mi.trailN || 0) + 1) }); if (mi.trail.length > 9) mi.trail.shift(); }
            if (mi.trail) airCurls(ctx, mi.trail, now, X, size);
            drawBird(ctx, x, y, size * streakScale(mi, f ? f.notes.length : 0, now, lessMotion()), { flying: true, t: now, colors: streakColors(mi, f ? f.notes.length : 0, now) });
        }
        // One short, big command on the sky (owner: too much small text, unclear what to do now). Only
        // when there is something to do other than sing on: start, or breathe on the branch.
        const cue = !mi.voicedAny ? (f ? 'Sing the first berry' : 'Sing!') : resting && now - (head?.t ?? 0) > 900 ? 'Breathe in' : '';
        if (cue !== mi.cueText) { mi.cueText = cue; mi.cueAt = now; }
        if (cue) bigSkyCue(ctx, g, cue, Math.min(1, (now - mi.cueAt) / 250));
        $('live-legend').textContent = f ? (resting && mi.voicedAny ? 'rest on the branch and breathe in · the next berry is waiting'
            : `A berry counts when you hold its note for ${(HOLD_MS / 1000).toFixed(2)} s, within ${FOLLOW_TOL} of a semitone (any octave) · your tempo`) : 'your voice, note by note · breathe where you normally would';
    }
    // A big command on the game's sky: bold, centred near the top, on a soft white pill.
    function bigSkyCue(ctx, g, text, a) {
        const w = g.w, y = Math.max(56, g.h * 0.16);
        ctx.save(); ctx.globalAlpha = a;
        ctx.font = '800 40px "Nunito Sans", system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        const tw = ctx.measureText(text).width, ph = 66;
        ctx.fillStyle = 'rgba(255,255,255,.82)';
        ctx.beginPath(); ctx.roundRect(w / 2 - tw / 2 - 30, y - ph / 2, tw + 60, ph, ph / 2); ctx.fill();
        ctx.fillStyle = '#1F5F4E'; ctx.fillText(text, w / 2, y + 2);
        ctx.restore();
    }
    return { songScene, SONG_BACK_MS, SONG_AHEAD_MS };
};
