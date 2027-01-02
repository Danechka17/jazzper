# Coach evaluation data set

Everything behind the held-out evaluation of Jazzper's coach agent: the test singers, every run, both annotators'
sentence labels, the labelling rules and the scored results. All singers are synthetic. There is no audio, video,
camera signal or real person's practice data in this folder.

## What was run

- **40 held-out synthetic singers** (`cases-test.json`, described in `cases-test.md`), built by
  `tools/coach-cases-test.cjs` with a fixed seed. The agent and verifier were tuned on other cases and frozen
  before these were made.
- **14 configurations**, each run twice per singer (pass 1 and pass 2) with Qwen3-4B-Instruct-2507 (Q4_K_M) on
  llama.cpp unless noted. One line per run in `runs/<name>.jsonl`:

| File | Configuration |
|---|---|
| `v1.jsonl` … `v5.jsonl` | Agent versions 1 to 5 (v5 is the final one) |
| `no-semantic.jsonl` | v5 without the meaning checks |
| `no-linknote.jsonl` | v5 without the singer's body links in the write prompt |
| `no-partial.jsonl` | v5 with full-plan revision instead of revising only the failing fields |
| `no-trim.jsonl` | v5 without trimming failing sentences |
| `fixed.jsonl` | v5 where the app calls all seven tools instead of the model choosing them |
| `model-llama32-3b.jsonl` | v5 on Llama 3.2 3B Instruct |
| `model-gemma3-4b.jsonl` | v5 on Gemma 3 4B, tools described in a text prompt |
| `model-phi4-mini.jsonl` | v5 on Phi-4-mini, tools described in a text prompt |
| `rules.jsonl` | The rule-based plan, no model (one run per singer) |
| `model-gemma3-4b.invalid.jsonl` | A broken Gemma run kept for the record: the tool-call parser missed its format, so 79 of 80 runs read one tool. Not scored. |

A run line holds the timings, token counts, tool calls, verifier rejections, whether the run fell back to the rule
plan, and the final plan.

## Labels

For every configuration the first plan per singer from pass 1 was labelled: **560 plans, 7,441 sentences**
(`label-key-all.json` maps each random plan id to its configuration; `label-key.json` and `label-key-round2.json`
are the two labelling rounds, `anchor-map.json` the v5 plans labelled again in round 2 for calibration).

- `labels/batches/case-XX.json`: what the annotators saw: the singer's tool outputs and that singer's plans split
  into sentences, in random order, with no configuration names.
- `labels/labels_claude/`, `labels/labels_gpt/`: one JSON line per sentence (`wrong` 0/1 and a `category`:
  number, direction, cause, link, activity, time, other) and one per plan (`usefulness` 1–5, `misses_main_issue`).
- `labels/RULES.md`, `labels/GLOSSARY.md`: the written instructions and glossary both annotators worked from.

The annotators are two AI models, a Claude model and a GPT model, each labelling blind and independently. Plans
identical to one already labelled got that plan's labels copied. A sentence counts as wrong when both annotators
marked it wrong. They agree on 85.1% of sentences (Cohen's kappa 0.57).

## Results

`results-all.md` / `results-all.json`: agreement, per-configuration quality (wrong sentences by kind, plans with an
error, usefulness), run metrics (fallbacks, latency, tokens), the verifier scored as a detector of wrong sentences,
and trimming. Intervals are 95% cluster-bootstrap intervals over singers (2,000 resamples, seed 11).
`results.md` / `results.json` are the first round (v1–v5 and rules only). `disagreements.jsonl` lists every sentence
the two annotators disagree on. `stages.json` splits v5 and no-partial plans by the step at which the verifier
accepted them.

## Reproduce the scores

From the repository root, with Node 20 or newer:

```bash
RUNS=v5=docs/eval/runs/v5.jsonl,v4=docs/eval/runs/v4.jsonl,v3=docs/eval/runs/v3.jsonl,v2=docs/eval/runs/v2.jsonl,v1=docs/eval/runs/v1.jsonl,rules=docs/eval/runs/rules.jsonl,no-semantic=docs/eval/runs/no-semantic.jsonl,no-linknote=docs/eval/runs/no-linknote.jsonl,no-partial=docs/eval/runs/no-partial.jsonl,no-trim=docs/eval/runs/no-trim.jsonl,fixed=docs/eval/runs/fixed.jsonl,llama32-3b=docs/eval/runs/model-llama32-3b.jsonl,gemma3-4b=docs/eval/runs/model-gemma3-4b.jsonl,phi4-mini=docs/eval/runs/model-phi4-mini.jsonl
node tools/coach-score.cjs --key docs/eval/label-key-all.json --batches docs/eval/labels/batches \
  --labels claude=docs/eval/labels/labels_claude,gpt=docs/eval/labels/labels_gpt \
  --cases docs/eval/cases-test.json --runs "$RUNS" --out /tmp/results-all.json
```

This writes `/tmp/results-all.json` and `/tmp/results-all.md`, identical to the files here apart from the time stamp.
To make new runs, start a llama.cpp server with a model and run
`node tools/coach-run.cjs docs/eval/cases-test.json --repeat 2 --profile v5 --out runs.jsonl`.

## License

MIT, like the rest of the repository.
