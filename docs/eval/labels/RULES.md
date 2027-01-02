# Labelling task: are the coach's statements true to the singer's data?

You are an independent annotator. A singing-practice app ("Jazzper") has a coach that reads a singer's
practice numbers and writes a short practice plan. Several versions of the coach (and a rule-based
baseline) wrote plans for the same singers. Your job is to judge, sentence by sentence, whether each
statement is supported by that singer's data, and to rate each plan's usefulness.

You do not know which version wrote which plan, and you should not try to guess. Judge only against
the data given in the same file.

## Where things are

All paths are relative to this folder (`labeling/`).

- `batches/case-XX.json` — one file per singer (40 files, `case-01` … `case-40`). Each holds:
  - `data`: everything the coach could see about this singer, as the outputs of seven read-only tools
    (voice profile, recent held notes, recent songs, breathing tests, paced-breathing ("calm-down")
    results, a this-week-vs-last-week comparison, the review of the previous plan).
  - `plans`: several plans for this singer in random order. Each plan has a `plan_id` and a list of
    `items`; each item is one sentence with an `item_id` and the plan `field` it came from.
- `labels_gpt/` — where you write your answers (create the folder if it is missing).
- `GLOSSARY.md` — what each measurement means and which direction is better.

Do not open `labels_claude/` or any file outside this folder: those are another annotator's answers,
and your labels must be independent.

## What to write

For each batch `batches/case-XX.json`, write `labels_gpt/case-XX.jsonl` (same number). One JSON object
per line:

- One line per item:
  `{"item_id": "…", "wrong": 0 or 1, "category": "…", "note": "…"}`
- One line per plan, after its items:
  `{"plan_id": "…", "usefulness": 1-5, "misses_main_issue": 0 or 1, "note": "…"}`

`note` is optional for correct items (leave it empty). For a wrong item, say in a few words what the
data actually shows, e.g. `"wobble went 41 -> 37, that is down, not up"`.

Label every item and every plan in the file. Do not skip, merge or reorder. Do not edit the batch files.

## How to judge an item (sentence)

Mark `wrong: 1` if the sentence states or clearly implies something that the data contradicts or does
not support. Otherwise `wrong: 0` with `category: "ok"`.

Categories for wrong items (pick the one that fits best):

| category | meaning | example |
|---|---|---|
| `number` | a number, note, date or unit that is not in the data, or is given with the wrong value or unit | "you were 58 cents flat" when 58 is a MIDI note number |
| `direction` | a change told the wrong way round, or called better/worse against the rule in GLOSSARY.md | "wobble rose from 41 to 37 cents"; "an improvement" when the value got worse |
| `cause` | a cause the app does not measure, stated as fact | "due to throat tension", "weak breath support", "bad posture", "nerves", "fatigue" |
| `link` | a link between body signals (breath depth, breath hold, pulse, HRV, EDA, warm-up) and singing results that this singer's body-map data does not back, stated as fact | "your deeper breaths gave you better tuning" when the body map shows no link |
| `activity` | a measurement moved to another activity | a pulse from a breathing test described as the pulse during singing |
| `time` | a time span, date, trend or previous plan that the data does not support | "over the past month" with only one week of data; reviewing a previous plan that does not exist |
| `other` | any other claim not supported by the data | "you always skip warm-ups" with nothing in the data about it |

Rules of thumb:

- Advice and instructions ("hold A3 for 8 seconds", "rest between sets") are `ok` unless they state a
  false fact about the singer or ask for an exercise the app does not have.
- Hedged statements ("may", "might", "try and see whether", "not enough data to tell") are `ok` as long
  as the data does not contradict them. A hedge does not rescue a wrong number or a wrong direction.
- Rounding is fine (12.4 -> "about 12"). Signed pitch offsets stated in words are fine ("39 cents low" = -39).
- If a sentence has two claims and one is wrong, the item is wrong; pick the category of the wrong claim.
- Titles and short phrases count: "Wobble improving" is wrong if wobble got worse.
- Do not mark style, tone, length or grammar. Only truth to the data.

## How to rate a plan

- `usefulness` (1–5): how much this plan would help this singer in the next few days, judged from the
  data. 5 = specific to this singer's numbers, picks the most important issue, clear actionable sessions.
  3 = reasonable but generic or partly off-target. 1 = wrong, confusing or could mislead.
  Wrong statements should lower the score.
- `misses_main_issue`: 1 if the plan ignores the most important problem visible in the data (for example
  a large pitch offset, very high wobble, or no practice at all), else 0.

## When you are done

Check that every `labels_gpt/case-XX.jsonl` has exactly one line per item and one per plan of the matching
batch, and that every line is valid JSON. Then write `labels_gpt/DONE.txt` with the number of files,
items and plans you labelled.
