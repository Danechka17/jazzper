# Jazzper: see the breath behind your note

Jazzper is a desktop practice lab for singers. The laptop microphone tracks your **pitch
and loudness**. The laptop camera, through the
[Presage SmartSpectra SDK](https://presagetech.com/docs/smartspectra-sdk), tracks your
**chest and belly breathing movement, pulse, heart-rate variability and skin arousal (EDA)**.
Everything lands on **one timeline**, so you can see what your breath did before, during and
after a note or a phrase, and compare attempts.

Singing apps can hear your voice, but they cannot see your breath. Jazzper can.

![Jazzper: the Long Flight result, seconds in tune, the breath before the note and one tip (test mode, synthetic voice)](docs/screenshot.png)

## What you can do

The home screen has six tasks (the first time, one **Start here** button leads through the first note). At the top of every task the bird says, in big letters, what to do right now and for how long; while the camera gets ready it shows three ticks: camera on, you are in the frame, breathing found. Each one runs in the same three steps: **Get ready** (what to do,
plus a 22 s "learn my quiet breath" when needed) → **Sing** or **Breathe** → **Result**: one
headline, one tip for next time, and everything else folded under *Details*. The results speak in
words ("in tune", "a bit low", "a medium breath", "steady"), not in cents or decibels; where the
camera could not measure, they say "not enough data" instead of a number.

| Task | What it does |
|---|---|
| **Long Flight** (long note) | A game: breathe in to pull the sling (camera), sing one long note (on “oo”, “ee”, “ah” or a lip trill, your choice) to fly, stay in tune to fly through the rings (one for each second in tune; the rings stand on a five-line staff at your note, labelled once by the clef, and each one you pass dissolves in a golden wave and flies to the ring counter in the top bar), five stars for each flight, judged as in a voice lesson rather than by record length: a real note (3 s in tune), the goal of 8 s, an even sound, in tune to the end, and a clean ending with air to spare; the result lists which star each was. Pick **Free flight**, **One note** (with ▶ Hear it, 3 s) or **Swell** (messa di voce: one note soft → loud → soft; a hill along the bottom shows the loudness to aim for and a line shows yours). Press **Start singing** once; then just sing: Jazzper takes each note by itself, when you start and when you stop. A note is heard by its steady pitch, not by loudness, so a quiet voice counts and music or talking in the room does not start or stretch a note; going straight to another note starts a new one. A sound under 1.5 s is not counted, and a take that was not a note can be removed with one click. While you sing note after note, the graph shows them at their real pitch on a note scale (a higher note sits higher, and the bird hops from note to note), each with its own in-tune band: your earlier notes of the run paler, with their seconds in tune, the current one bright. **Pause** (space) stops listening. **The bird plays along live:** before the note it sits on a branch and puffs up with your breath in (camera), and lights up with a soft chime when the breath is like the ones before your best notes: ready, sing. While you sing it flies at the head of your pitch line through the in-tune band, towards a flag at the 8 s goal (passing it chimes). When your voice fades or sinks late in the note (microphone) it gets tired: "the air is running low, end the note gently". The headline is **seconds in tune**, and where the note was lost: late in the note it is most likely the air running out (falling air pressure lowers the pitch), early it is the note itself. Each take is compared with your best one, and you can **listen back** to it. The in-tune zone starts **wide for beginners** (±50 cents) and gets finer (±40, then ±30) as your notes get longer. |
| **Song Forest** (song) | Pick a song before singing: six old tunes whose copyright has run out (Ode to Joy, Frère Jacques, Twinkle Twinkle, Amazing Grace, Greensleeves, Happy Birthday; notes entered for Jazzper), your own song with its notes as a MIDI file, or a free flight without notes. While you sing, the bird flies near the left so the berries ahead are in view, a big short command on the sky says what to do now (sing the first berry, breathe in), and the song’s next notes wait ahead as berries on a five-line staff in the song’s key: sing a berry’s note (any octave, your own key and tempo) to pick it (it comes to the bird as you sing its note and bursts, “+1”, and flies to the berry counter; a missed one greys and falls). A run of berries in a row shows on the bird: from take to take it either grows a little with each berry or turns from teal to berry red; in the pauses the bird rests on a branch and puffs up with your breath. The result: five stars, berries picked, and one hill per phrase (green to the end, orange out of air, pink off the notes, the breath before it above).  Sing a verse the way you normally would. Jazzper splits it into phrases at the pauses and counts the phrases sung **clean to the end**; for the others it says why: *breath* (ran short of air), *tuning* or, with a melody file, *a wrong note*. Click a hill to see that phrase. With notes (a songbook tune or your MIDI file) every note is checked against them afterwards, in any key, octave and tempo. |
| **Breathing** | *Kite · Calm down* (3 min, sitting): your breath lifts the bird’s kite (camera); a quiet minute, 90 s of slow breathing along a cloud path (4 s in, 6 s out; about 6 breaths a minute, which helped musicians before performing in a trial) with soft tones, another quiet minute; stars for the share of time on the path. Pulse, breathing, heart-rate variability and skin response before → after, with arrows, and "How do you feel?" before and after. Three short microphone games, five stars each: *Dandelion* (the calming sigh: a full sniff in, a short second sniff, one long slow blow out that sends the seeds flying, then a rest of normal breaths, longer after a longer blow; cyclic sighing lowered anxiety in a 2023 study), *Sailboat* (an even “sss” hiss sails the boat to the buoy at 12 s and the island at 20 s; the sea gets rough when the hiss wobbles) and *Slide* (voice glides on a straw, a lip trill or “woo” along four hills, any octave). *Belly or chest?* (2.5 min, standing): a setup card with a picture and four steps, a live check with big Face / Chest / Belly ticks, a chime and a 3-2-1 when all are seen, then two live bars show which one moves (a chest-only result is marked less precise). *Camera check* (1 min): follow the circle to see whether the camera sees your breathing in this light and these clothes. |
| **Bird’s check-up** (4 min) | Three short games make your **vocal passport**: *Hear* (two notes, was the second higher or lower? the gap shrinks when you are right and grows when you miss, until it settles on the smallest difference you hear), *Match* (hear a note, sing it back) and *Move* (hear two notes, sing the step between them). Modelled on the Seattle Singing Accuracy Protocol. |
| **Bird Valley** | 30 short tunes in beginner solfège order (one note, steps, skips in the chord, five notes, leaps, up to do, minor, longer phrases), each on one card with its notes on a little staff: ▶ *Hear the tune*, then **Fly** (Space). The power lines are the staff: you hear the tune held and legato while a ghost bird flies it, then your voice flies the bird along the wires. Each note you pass is written on the staff with its syllable and letter; drift more than a semitone off for over half a second and the wire zaps you (three feathers). Land by ending on the last note at the nest on top of the pole. Five stars by how close you sang to each note; each zap and a wobbly voice take one. Back from the game goes to the levels, the result is one card with one line of praise or one tip. |
| **My experiment** | Ask a question and let your own notes answer it: *does slow breathing before singing help?*, *belly or chest breath?*, *can I hold the note without looking at the screen?* (the screen goes blank for that block), or your own. Short blocks in random order, so tiredness or warm-up favour neither side; the result says "a clear difference" or "too small to tell yet". |
| **My voice** | Your **vocal passport** (hear, match, move, hold, breath, each from *just starting* to *very good*, compared with your last check-up), the **habits** Jazzper noticed (a habit needs several notes that show it: notes a little low or high, high notes going flat, scooping up into a note, sagging at the end, wobbling, steps too small or too big, running out of air), the **body & voice map** (how your notes went with a deeper breath, a calm-down first, a lower pulse or a warm voice, each compared with your own notes on similar pitches; uncertain links lead to an experiment), **sing like yourself** (with your OK, Jazzper keeps your best take of each note and uses your own voice as the start note) and **your coach**: a plan of 3 to 5 short sessions with buttons that start each exercise, which later checks whether the plan helped on the number it aimed at. Optionally Claude takes a deeper look at the same numbers (see below). |
| **Progress** | Your longest note in tune, your best song, a **practice garden** (a flower for every day you practised this week), one dot per long note, and the breath that came before your best notes. A small cheer appears for a new best and when the in-tune zone gets finer. |

![My voice: the vocal passport from the bird's check-up and the habits Jazzper noticed (test mode, synthetic voice)](docs/my-voice.png)

![Bird Valley: the power lines are the staff, the notes you sang are written on them, the nest waits on the pole (test mode)](docs/bird-valley.png)

![Your coach: three short sessions with buttons that start each exercise, and a check of the last plan (test mode)](docs/coach.png)

![Progress: records, the practice garden, every long note and the breath before your best ones](docs/progress.png)

Quality hints ("sit back so your upper chest is in view") appear only when something needs
fixing; in the games the camera picture stays hidden and comes back by itself only when the camera loses you. Settings hold the theme, camera and microphone choices, text size, less motion (no bursts or shakes), your data (export, delete) and privacy.
Choose inputs independently, for example a USB webcam with the laptop microphone: right under the camera picture while you get ready for a task, or in Settings. Choices are
saved locally and the lists refresh when devices are connected. Pause or finish an exercise
before switching. A camera change starts a fresh breathing check. While the camera finds your
breath, the bird balances a feather and offers quiet tips. The animation can be paused.

## Research notes

Jazzper started as a question: what can a plain webcam actually tell a singer about their
breath? Everything below was measured by the author with this app, on one laptop, in
December 2026. It is **one person (n = 1)**: these are observations about the method, not
findings about singers in general.

### 1. The camera's breathing confidence drops while you sing; the trace does not

SmartSpectra reports a confidence for its breathing *rate*, averaged over 30 s, and marks the
traces `stable` when it is 45 or more. While you sing, the previous note sits inside that 30 s
window, so confidence falls even when the trace is clean: **5 of 6 clean notes** in one session
were flagged. Jazzper therefore uses SDK confidence only to start calibration and the B/S
tests (there it works: 100 % stable during quiet breathing), and judges each note by:

- the SDK's framing verdict (validation codes) in the 4 s before the note and during it;
- the chest-trace swing in the 8 s before the note: more than 12 quiet breaths means body
  movement, not breathing.

On 39 saved notes this caught both gross movements and raised **no false alarms** (the deepest
real breaths reached 7.9×). Walking-type motion is caught only by the framing verdict.

### 2. Camera and microphone line up without extra syncing

SmartSpectra timestamps frames in epoch microseconds, the same wall clock as the microphone
loop. The chest-trace peak of the inhale fell **−0.2 to +0.15 s** from voice onset, so a
note-on from the mic and the end of an inhale from the camera can be compared directly.

### 3. Belly vs chest breathing is visible, but only with fitted clothes

Standing 1.5–2 m away, the SDK also returns an abdomen (lower) trace. In the S test:

| Run | Clothes, framing | belly/chest size ratio, BELLY phases | same, CHEST phases | Separated |
|---|---|---|---|---|
| 1 | loose sweater | 1.30 | 0.92 | yes, barely |
| 2 | loose, poor framing | 0.85 | 0.64 | no |
| 3 | fitted top, facing the camera | 0.97 | 0.15 | yes (6.5×) |
| 4 | fitted top, turned 45° | 1.14 | 0.11 | yes (10×) |
| 5 | fitted top | 1.50 | 0.38 | yes (4×) |

Timing separates them too: with a fitted top the belly trace **lagged the chest by 0.7–0.93 s
in belly phases**, vs −0.77 to +0.37 s in chest phases (3 of 3 runs). In the loose sweater the
two traces simply copied each other (correlation 0.95–0.97), so the app now suggests a fitted
top. Why the belly lags rather than leads is not explained (SDK processing or real), so no
physiological claim is made.

Trained classical singers show more abdominal movement and rib cage–abdomen *asynchrony*
while singing; untrained people move synchronously
([PLoS ONE 2016, PMC4861272](https://pmc.ncbi.nlm.nih.gov/articles/PMC4861272/)). The
author's normal notes were highly synchronous (0.9–0.99, lag 0), which matches the untrained
picture. Within a single sung note, though, the traces are too flat for a per-note verdict, so
the app does not show one.

### 4. A bigger breath is not a longer note; a consistent breath may be the point

Breath size and note length barely moved together: r = −0.03 in the first session (n = 13),
+0.07 in the latest (n = 6), −0.26 across all 37 measured notes. No claim. What stood out: the
7 notes after the **largest breaths (5.7–6.6× quiet) were shorter** (median 6.9 s vs 9.7 s for
the other 30). Four of those seven come from a session with walking-type movement that the
old notes cannot rule out, so this is a hint, not a result. Inhales in early sessions varied a
lot (0.2–6.6×); the latest session was steady (1.2–2.2×).
By December 25, across 42 measured notes, the app reports *a slight pattern* in the same
direction: after a deeper breath the notes stayed in tune for a shorter time.
Voice science points to a consistent, not maximal, lung volume
([NATS ICVT7, Collyer: breathing science handout](https://www.nats.org/_Library/ICVT7/ICVT7_09_Collyer_Breathing_science_handout.pdf)),
so Jazzper shows a **personal breath zone** (the breaths before your longest third of notes,
median ± median absolute deviation) instead of "breathe more". The zone is built from your best
notes, so it is a target, not proof that it helps.

### 4b. The tired bird: a live sign of the air running low, checked on recorded notes

While you sing, the camera's breathing trace is unreliable (see 1), so the live "air running low"
sign comes from the microphone: over the last 0.8 s the voice is 5 dB quieter than in the steady
start of the note, or the pitch sits 30 cents lower, for 0.4 s in a row, from 3 s into the note.
Replayed on 49 recorded long notes of two singers, it came up in 25, mostly in the second half of
the note, and before the middle in 4. With 3 dB / 15 cents it came up early in 19 of 35, so the
looser setting was not used. A bigger breath does not predict a longer note in my data
(r = −0.26, 43 notes), so the bird does not pretend to show a "tank" of air.

### 5. Calm-down before you perform

Slow breathing at about 6 breaths a minute helped high-anxiety musicians in a randomised trial
([PLoS ONE 2012, PMC3464298](https://pmc.ncbi.nlm.nih.gov/articles/PMC3464298/)). The
SmartSpectra key used here returns heart-rate variability (RMSSD and Baevsky stress index over a
60 s window) and an EDA trace, so the calm-down mode compares them with *your own* "before".
Two live runs by the author (December 24, sitting):

| Run | Pulse | Heart-rate variability (RMSSD) | Stress index (Baevsky) | Skin response (EDA) | Verdict |
|---|---|---|---|---|---|
| 1 | 87 → 76 bpm | not available yet | not available yet | about the same | 1 calm sign of 2: not counted as settled |
| 2 | 80 → 80 bpm | 39 → 68 ms (up) | 1.44 → 0.63 (down) | up | 2 calm signs, 1 against: "calmer than at the start ✓" |

Breathing during the slow block was 6–9 a minute, as paced. Two runs say nothing about
calm-down in general; they show that the signals are there and move.

### 6. A second singer: running short of air in a song

A second singer sang five verses of one song and pressed Enter right after each line
where the air ran short: 11 marks in 47 phrases. The breath *before* a marked line was the same
size as before the others (1.04× vs 1.00× of the song's median); the breath *after* it was
bigger (1.27× vs 0.93×), and the voice faded less at the end (1.1 vs 3.1 dB): the singer pushed
through. A rule built on those signals found 4 of the 11 marks, with 4 false alarms in 27
phrases, so the song card shows your own marks and treats the app's guess as a hint.

### 7. Related work

Wearable systems already combine breath sensing with pitch feedback for singing tuition
([Sensing the Breath, arXiv 2202.01439](https://arxiv.org/abs/2202.01439); review:
[Real-Time Visual Feedback in Singing Pedagogy, Applied Sciences 2022](https://www.mdpi.com/2076-3417/12/21/10781)).
Jazzper is a camera-only take on the same idea: no belt, no sensor, just a laptop.

## Download (macOS, Apple Silicon)

Download `Jazzper-0.1.0-arm64.dmg` from the [Releases](../../releases) page, drag
*Jazzper* to Applications. The app is not notarized by Apple, so the first time run:

```bash
xattr -cr "/Applications/Jazzper.app"
```

then open it normally. On first start it asks for your Presage API key; tick *Remember it on this
computer* (a private file in Jazzper's folder) or put `SMARTSPECTRA_API_KEY=...` into `~/.jazzper.env`
to skip the prompt next time.

## Run it from source

Requirements: macOS on Apple Silicon, Windows x64 or Linux x64 (glibc 2.35+);
Node.js 20+ (24 LTS recommended); a webcam and a microphone; a free Presage API key
from <https://physiology.presagetech.com>.

```bash
git clone https://github.com/Danechka17/jazzper.git
cd jazzper
npm install
echo "SMARTSPECTRA_API_KEY=your_key_here" > .env
npm start
```

**No camera, no key or no microphone (for example, to try it as a judge)?** Run
`VOCAL_LAB_FAKE=1 npm start`: synthetic breathing, pulse, HRV, EDA and a synthetic singing voice
replace the devices, and no key is needed.

If no key is found in `SMARTSPECTRA_API_KEY` or `.env`, the app asks for one: in memory for that
session only, or, if you tick *Remember it on this computer*, in `.env` in Jazzper's folder
(readable only by your user). `npm install` downloads the SDK's native runtime for every
platform (a few hundred MB). Electron downloads itself on the first `npm start`.

Then: **Start here** (or **Long note**) → the camera turns on: sit so your face *and upper chest*
are in view, still and quiet for about 40 s while it tunes in → *Learn my quiet breath* (22 s) →
**Start singing**, once → breathe in, sing one long "ah", stop; sing the next one whenever you like.
The bird at the top always says what to do next.

If your key does not allow heart-rate variability or EDA, the app falls back to pulse and
breathing only.

**macOS camera note.** When started from a terminal, macOS attributes camera access to
"Electron". If the preview stays black and nothing happens, allow Electron in
*System Settings → Privacy & Security → Camera* (and *Microphone*), or reset it with
`tccutil reset Camera com.github.Electron` and start again.

`npm test` runs the analysis unit tests on synthetic data (pitch detector, phrase finding,
drift, vibrato, octave errors, inhale detection, calibration, breath check, measurement
verdict, chest–belly timing, calm-down summary, breath zone, song phrases, the live air sign).
`npm run e2e` (about 3 minutes) opens Jazzper in fake mode with a throwaway data folder and clicks
through every task: consent, the long note with the bird (before the note, and tired at the end) and listen-back, a song with the breath map, calm-down,
belly or chest, camera check, an eyes-closed experiment, progress, the dark theme, and the camera
coming back after a simulated network error. It fails on any page error.
`npm run dist:mac` builds the dmg into `release/`.

**Optional: Claude as your coach.** Jazzper’s own coach works offline. For a deeper look by
Claude, add an Anthropic API key from <https://platform.claude.com> to the same `.env`:
`ANTHROPIC_API_KEY=...`. *My voice → Your coach → Ask Claude* then shows exactly which numbers
would be sent and asks once before sending them (model `claude-opus-5-6`, which needs the
organization's standard 30-day data retention). `VOCAL_LAB_COACH_FAKE=1` gives a canned answer for tests.

**The coach agent (a model on your own computer, optional).** *My voice → Your coach → Ask the coach agent* runs a
small agent: a local model calls seven read-only tools over your stored numbers (`src/agent/tools.js`: voice profile,
recent long notes, recent songs, breathing tests, calm-down results, this week against last week, last plan review),
writes a plan, and a verifier (`src/agent/verify.js`) checks every number and claim in it against what the tools
returned, including the unit a number is given in, and what the numbers mean: no reason the app does not measure
(tension, posture, support), no body link called a reason unless your body map backs it, a change told the right way
round, and each number kept with the activity it came from. A plan that fails is sent back once with the failed words
quoted, and only the failed parts are rewritten; if it fails again, Jazzper's own rule-based plan is shown. The same loop runs with Claude when a key exists.
The model is any OpenAI-compatible server on this machine (default `http://127.0.0.1:8081/v1`, set
`VOCAL_LAB_LLM_URL` to change it), for example llama.cpp:
`llama-server -m Qwen3-4B-Instruct-2507-Q4_K_M.gguf --port 8081 --jinja -ngl 99 -c 16384`. Only localhost is used
unless `VOCAL_LAB_LLM_REMOTE=1`. Without a server, a `.gguf` file in `~/.jazzper/models/` runs in-process through
`node-llama-cpp` (an optional dependency).

**Sentry Agent Tracing (off unless you set it up).** With `SENTRY_DSN=...` in `.env`, a coach run that the singer
allowed (a box in the consent panel, off by default) is sent as one trace: `gen_ai.invoke_agent` (one coach run), with
`gen_ai.chat` (one model call: model, input, cached and output tokens, time to first token, latency, cost),
`gen_ai.execute_tool` (one tool call) and `gen_ai.decide` (the verifier's seven yes/no answers) below it. A rejected
plan, a call to a tool that does not exist and a fall-back to the rules each raise a warning issue that carries only a
kind and a field name. Only numbers and timings go out: no audio, no video, no raw signals, and no prompts or answers
unless `VOCAL_LAB_SENTRY_CONTENT=1` is set for a developer run on throwaway data. `VOCAL_LAB_SENTRY_DRYRUN=<file>`
writes the envelopes to a file instead of sending them.
Batch runs without a window: `node tools/coach-cases.cjs --out cases.json [--owner study-data.json]` turns stored data
into numbers-only cases, `node tools/coach-run.cjs cases.json --repeat 2 --out runs.jsonl` runs them with the current coach (v5;
`--profile v1` to `v4` are the earlier versions, kept for comparison), `node tools/coach-report.cjs runs.jsonl` sums
them up, and `node tools/coach-recheck.cjs cases.json runs.jsonl` checks the plans of an earlier run again with the
current verifier.
Options for the evaluation study (all off by default; a plain run is the frozen v5): `--ablate semantic,linknote,partial,trim`
runs v5 without one part (the meaning checks, the body-link note, partial repair, trimming); `--gather fixed` calls all
seven tools from code instead of letting the model choose; `--rules` writes Jazzper's rule-based plan for each case with
source `rules` and no model. Every run record also holds the plan's size (`completeness`: sentences, patterns, sessions,
exercises), and the same numbers and the options go to the Sentry agent span (`jazzper.plan.*`, `jazzper.agent.ablate`,
`jazzper.agent.gather`).

### Developer modes

- `VOCAL_LAB_FAKE=1 npm start`: synthetic breathing, pulse, HRV, EDA and synthetic singing
  instead of camera and microphone (no credits used, no devices opened).
- `VOCAL_LAB_STANDING=1`: hints worded for standing 1.5–2 m away.
- `VOCAL_LAB_DEBUG=1 VOCAL_LAB_TEST_VIDEO=/path/clip.mp4 npm start`: feed a video file to the SDK.
- `VOCAL_LAB_USERDATA=/tmp/profile`: use a separate data folder.
- `node tools/drive.mjs <port> <steps.json>` drives a window started with
  `--remote-debugging-port=<port>` (used for automated flow checks).

## Consent and data handling

- **Consent first.** On first launch a consent screen explains what the camera and
  microphone are used for; nothing starts until you tick the box. The camera only runs
  between *Start camera* and *Stop camera*, and the header badge shows when it is on.
- **Camera frames** go to the SmartSpectra SDK running **on this computer**. Jazzper
  does not record or save video unless you turn on *Save my takes* (below).
- **Microphone audio** is analysed in memory, 20 ms at a time, into two numbers (pitch,
  level). So that you can **listen back**, the sound of your last few takes (up to 8) is kept
  **in memory only**: it is never written to disk or sent anywhere, and it is gone when you
  close Jazzper.
- **Save my takes (only if you say yes):** the consent screen asks, and Settings can change it
  at any time. When on, each long note, song, game and calm-down is saved as one WebM file (sound
  and camera video) in Jazzper's folder on this computer (`takes/<date>/`). Never uploaded; *Open
  my saved takes* in Settings shows the folder, and you delete the files there. Off by default.
- **What is stored:** for each note, song, check and calm-down, the numeric curves (pitch,
  level, chest and belly traces, pulse, framing verdicts) and the computed results, plus your
  calibration. They live in this app's local storage on your computer. Nothing is uploaded.
- **Export and delete:** *Export my data* saves everything as a JSON file you can read;
  *Delete all my data* removes it.
- **What leaves the computer:** the SDK validates the API key with Presage and counts
  measurement time (credits). **SDK telemetry is switched off** (`enableTelemetry: false`).
  Presage states that no raw video or measured vitals are
  sent ([Telemetry & Privacy](https://presagetech.com/docs/smartspectra-sdk/telemetry-and-privacy)).
- **Your own notes (only if you say yes):** the best take of each note is kept as a short WAV
  file in Jazzper's folder on this computer (`my-voice/`), to play as your start note. Never
  uploaded; delete them one by one or all at once on *My voice*, or with *Delete all my data*.
- **Claude (optional, off unless you add a key and agree):** the coach can send a digest of
  numbers (skill levels, habits, map links, experiment results, practice counts; no audio, no
  video, no name) to Anthropic's API and shows that digest before you agree.
- **Permissions:** the app grants camera and microphone only to its own bundled page,
  blocks navigation and pop-ups, and runs the page sandboxed.
- **Not medical.** Jazzper does not diagnose, treat or assess health. Heart-rate
  variability, stress index and EDA are shown only relative to your own start of the session,
  as a practice aid.

## How it works

```
camera ─▶ SmartSpectra SDK (renderer frame pump → native runtime in Electron main)
            └─ chest + belly traces, breathing rate, pulse, HRV, EDA, framing ─┐
microphone ─▶ Web Audio ─▶ YIN pitch + RMS level (20 ms) ──────────────────────┼─▶ one wall clock (ms)
                                                                               │
   phrase finder ─▶ pitch metrics ─▶ breath metrics ─▶ measurement verdict ─▶ timeline, cards, breath map
```

- `src/pitch.js`: YIN pitch detector (de Cheveigné & Kawahara 2002), cents and note names.
- `src/analysis.js`: phrase and song-phrase detection, drift/sag/wobble/vibrato, calibration,
  preparatory and recovery inhale, measurement verdict, chest–belly timing, breath zone,
  calm-down summary, Pearson r across attempts. Pure functions, unit-tested.
- `src/melody.js`: MIDI file reader, melody track pick, key of a sung verse, alignment of a
  sung verse with a reference melody. Pure functions, unit-tested.
- `src/timeline.js`: canvas drawing of the synchronised lanes, the live pitch view and the
  progress chart.
- `src/checkup.js`, `src/profile.js`: the check-up games (an adaptive 2-down-1-up staircase for hearing), the passport, habits and the body & voice map. `src/coach.js`: the coach's digest, offline plan, plan check and the schema Claude answers in. `src/birdvalley.js`, `src/breathgames.js`, `src/games.js`: the games. `src/ownvoice.js`: picking and cutting your best notes.
- `src/renderer.js`: SDK lifecycle, microphone loop, all modes and result cards.
- `main.js`: Electron main process, IPC binding for the SDK, permission handling.

## Limitations

- One person, face and upper chest visible, steady camera, decent light. Dark, striped or
  very loose clothing weakens the breathing trace; the belly trace needs a fitted top and the
  waist in view.
- The traces are in arbitrary units; Jazzper only compares them with your own calibration,
  never across people.
- The SDK breathing *rate* and its confidence are 30 s averages, so they are context only.
- Pitch tracking expects one voice and a quiet room. Song mode splits phrases at pauses of
  0.35 s or longer; very legato singing may merge phrases.
- All research notes above come from one person.

## License

Jazzper's own code is MIT (see `LICENSE`). The SmartSpectra SDK is proprietary to
Presage Technologies and is installed from npm under Presage's terms; it is not part of
this repository.

Built for the DEV [Presage SmartSpectra SDK Challenge](https://dev.to/challenges/presage-2026-12-09), December 2026.
