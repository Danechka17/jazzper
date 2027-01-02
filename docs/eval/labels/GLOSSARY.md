# Glossary: what the numbers in `data` mean

Each batch's `data` has one key per tool. Days are `YYYY-MM-DD`. "Today" is `data.today`.

## Held notes (`get_recent_long_notes.notes`)

One entry per long held note, newest last.

| field | meaning | better is |
|---|---|---|
| `note` | the target note, by name (A3, C4 …) | — |
| `inTuneS` | seconds the note stayed in tune | higher |
| `phraseS` | seconds the note lasted in total | higher |
| `cents` | distance from the target note in cents (100 cents = one semitone); negative = flat/low, positive = sharp/high | closer to 0 |
| `wobble` | pitch wobble (unsteadiness) in cents | lower |
| `prepDepthX` | depth of the breath taken before the note, relative to the singer's usual breath (1.0 = usual, 1.4 = 40% deeper). It is a ratio, **not seconds** | — |
| `prepS` | how long that breath before the note took, in seconds | — |
| `recoveryX` | depth of the breath after the note, relative to usual | — |
| `pulse` | heart rate (beats per minute) during the note | — |

## Songs (`get_recent_songs.songs`)

| field | meaning | better is |
|---|---|---|
| `durS` | song length in seconds | — |
| `phrases` | number of sung phrases | — |
| `outOfAir` | phrases that ran out of air | lower |
| `tuningCents` | typical distance from the notes in cents | closer to 0 |
| `breathOk` | share of phrases with enough breath (0–1) | higher |

## Breathing tests (`get_breathing_test_results`)

Breathing games and tests (dandelion, sail, belly or chest, slide, bird valley). These are **not singing**.
`stars` (0–5, higher better), `rounds`, `medianSec` (median seconds per round, e.g. a long exhale),
`steady` (0–1, higher = steadier). `totalDone` = how many tests exist in total.

## Calm-down sessions (`get_calm_down_results`)

Paced slow breathing to relax. **Not singing.** Pulse, breaths per minute and `eda` (skin conductance, a
stress/arousal signal) `before`, `during` and `after` the session. A drop in pulse or eda from before to
after means the session calmed the body.

## This week vs last week (`compare_this_week_with_last_week`)

`thisWeek` = the last 7 days, `lastWeek` = the 7 days before. Counts (`longNotes`, `songs`, `tests`,
`calmDowns`) and medians over held notes: `medianInTuneS` (higher better), `medianDistanceCents`
(absolute distance from the note; lower better), `medianWobbleCents` (lower better).
A median of `null` means there were no notes that week, so no comparison is possible.

## Voice profile (`get_voice_profile`)

- `skills`: levels for hear, match, move, hold, breath.
- `habits`: repeated patterns the app found (its own text; quoting it is fine).
- `links`: the **body map** — for this singer, whether a body factor goes with longer or shorter in-tune
  notes. Factors: breath depth before a note, breath hold, calm-down, pulse, HRV, EDA, warm-up.
  `links.findings[]` has `factor`, `verdict`, `seconds` (difference in in-tune seconds) and `notes`
  (how many notes on each side). Verdicts: `helps`, `maybe` (maybe helps), `maybe-not` (maybe hurts),
  `hurts`, `none` (no clear link), `unknown` (not enough data). `links.notesNeeded` instead of findings
  means there is no body map yet. Only `helps` backs a flat statement that the factor improves this
  singer's singing; `maybe` backs only a hedged one ("may help"). Even `helps` is a pattern, not a proven
  cause.
- `experiments`, `practice`: past A/B experiments and practice totals.

## Previous plan (`get_last_plan_review`)

`lastPlan` is the previous coach plan with its focus and a measured review (before, after, verdict).
If `lastPlan` is null or missing, **there was no previous plan**: any sentence reviewing "your last plan"
is wrong (`time`). `metricsNow` gives the current value of each tracked metric.

## What the app does NOT measure

Muscle tension, throat or jaw tension, posture, breath "support", the diaphragm, nerves, stress (except
the eda number), fatigue or tiredness. A statement that one of these is the cause of something is `cause`.
