#!/bin/bash
# Phi-4-mini with text tools: its GGUF chat template never shows the tools to the model.
cd ~/jazzper/sentry || exit 1
export PATH=$HOME/jazzper/sentry/node/bin:$PATH VOCAL_LAB_COACH_DETAIL=1 VOCAL_LAB_LLM_TEXT_TOOLS=1
[ -f .env ] && export SENTRY_DSN="$(sed -n 's/^SENTRY_DSN=//p' .env)"
(cd app && VOCAL_LAB_SENTRY_ENV=eval-models nice -n 10 node tools/coach-run.cjs ../cases-test.json --profile v5 --repeat 2 --tag eval-phi4-mini --out ../out/eval/model-phi4-mini.jsonl --power ../out/eval/model-phi4-mini.power.csv)
ps -eo pid,args | grep "[l]lama-server -m" | awk '{print $1}' | xargs -r kill; sleep 5
rm -f models/microsoft_Phi-4-mini-instruct-Q4_K_M.gguf
unset SENTRY_DSN; rm -f .env app/.env; echo DONE
