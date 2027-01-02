#!/bin/bash
# Gemma 3 4B rerun: text tools (VOCAL_LAB_LLM_TEXT_TOOLS=1) with models/gemma-tools.jinja; server already started.
cd ~/jazzper/sentry || exit 1
export PATH=$HOME/jazzper/sentry/node/bin:$PATH VOCAL_LAB_COACH_DETAIL=1 VOCAL_LAB_LLM_TEXT_TOOLS=1
[ -f .env ] && export SENTRY_DSN="$(sed -n 's/^SENTRY_DSN=//p' .env)"
(cd app && VOCAL_LAB_SENTRY_ENV=eval-models nice -n 10 node tools/coach-run.cjs ../cases-test.json --profile v5 --repeat 2 --tag eval-gemma3-4b --out ../out/eval/model-gemma3-4b.jsonl --power ../out/eval/model-gemma3-4b.power.csv)
ps -eo pid,args | grep "[l]lama-server -m" | awk '{print $1}' | xargs -r kill; sleep 5
rm -f models/google_gemma-3-4b-it-Q4_K_M.gguf
unset SENTRY_DSN; rm -f .env app/.env; echo DONE
