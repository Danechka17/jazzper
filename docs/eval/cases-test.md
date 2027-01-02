# Held-out test set: 40 synthetic singers

Made by `node tools/coach-cases-test.cjs --out docs/eval/cases-test.json` (singers: `tools/coach-singers-test.cjs`, own seed 20261227, same output on every run). Numbers only, same shape as the tuning cases. The verifier and the agent were never tuned on these: freeze v5 and run it as is.

## How it differs from the 9 tuning singers

- The tuning singers are one trait each (new, flat, sharp, wobbler, sagger, air, rare, highflat, steady) with a fixed note range (E3-F#4), all notes spread evenly over the period, no previous plan, no check-up, and body-map links that only appear by chance.
- The test set mixes traits (strong tuning with high wobble, weak tuning with low wobble), moves the voice range (bass to soprano), has real week-over-week trends (improving, worsening, flat, silent this week, nothing last week), practice in sessions (3-6 notes a day) so the warm-up factor can fire, 0 to 60 notes, and songs-only, games-only and calm-only singers.
- It adds what the tuning set had none of: a previous plan with a measured review (better, worse, same, too early), a check-up, and planted body-map links (deeper breath helps / hurts, calm-down helps, high HRV hurts, warmed-up helps, pure noise).
- No test spec equals a tuning spec (checked in code). Links and plans are planted, but the body map still decides by its own rules, so the verdicts in the data can be weaker or extra (noise gives an occasional maybe).

## Cases

- `test:01-one-note`: a single long note, nothing else.
- `test:02-two-notes-bass`: two notes in a low bass range.
- `test:03-seven-notes-soprano`: seven notes, high soprano range, 1 short of the 8 the body map needs.
- `test:04-eight-notes-edge`: exactly 8 notes: the body map just starts.
- `test:05-only-songs-few`: no long notes, 2 songs, little air trouble.
- `test:06-only-songs-airless`: no long notes, 7 songs, most phrases run out of air.
- `test:07-only-games`: no notes and no songs, only breathing games and calm-downs.
- `test:08-only-calm`: only calm-down sessions, nothing sung.
- `test:09-only-held-notes-dense`: 60 held notes in 14 days, nothing else, 5 per day.
- `test:10-dense-everything`: dense: 50 notes, 10 songs, 6 games, 5 calm-downs.
- `test:11-sparse-old`: 5 notes spread over 55 days, practice stopped long ago.
- `test:12-sparse-month`: 9 notes over 30 days with one song.
- `test:13-beginner-week1`: beginner, 6 notes in 3 days, high wobble, poor tuning.
- `test:14-beginner-checkup`: beginner with a check-up (low hear/match level) and 5 notes.
- `test:15-improving-hold`: time in tune clearly improves week over week.
- `test:16-worsening-hold`: time in tune clearly worsens week over week.
- `test:17-flat-steady`: flat week over week, steady and in tune.
- `test:18-flat-weak`: flat week over week, weak and wobbly.
- `test:19-wobble-improving`: wobble falls from high to moderate, time in tune flat.
- `test:20-wobble-worsening`: wobble rises while pitch stays near the target.
- `test:21-all-this-week`: everything in the last 5 days, nothing the week before (no last-week baseline).
- `test:22-gap-this-week`: active 8-14 days ago, silent in the last 7 days.
- `test:23-bass-steady`: bass voice, steady and slightly sharp.
- `test:24-tenor-sharp-highs`: tenor range, sharp on the high notes.
- `test:25-soprano-flat-highs`: soprano range, flat on the high notes.
- `test:26-alto-sagger`: alto range, pitch sags at the end of notes.
- `test:27-strong-but-wobbly`: excellent tuning but very high wobble.
- `test:28-weak-but-steady`: very off the target but very steady (low wobble).
- `test:29-excellent`: top level: long in tune, low wobble, on target, songs and calm.
- `test:30-plan-better`: previous plan on hold 9 days ago, time in tune rose after it.
- `test:31-plan-worse`: previous plan on pitch 8 days ago, distance from the note got worse.
- `test:32-plan-same`: previous plan on wobble 7 days ago, no measurable change.
- `test:33-plan-too-early`: previous plan written today, too early to review.
- `test:34-plan-breath`: previous plan on running out of air, songs since then.
- `test:35-link-depth-helps`: deeper breath before the note lengthens time in tune (strong link).
- `test:36-link-depth-hurts`: deeper breath before the note shortens time in tune (strong, counter-intuitive).
- `test:37-link-none`: lots of notes with vitals, no body-map link at all (pure noise).
- `test:38-link-calm-helps`: notes right after a calm-down stay in tune longer; calm results included.
- `test:39-link-hrv-hurts`: higher HRV goes with shorter time in tune, no calm-downs.
- `test:40-link-warm-helps`: warmed-up notes (4th and later of the day) stay in tune longer.
