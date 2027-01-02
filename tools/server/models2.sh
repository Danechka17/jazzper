#!/bin/bash
# Second part of the model comparison: Gemma 3 4B (text tools + models/gemma-tools.jinja; its own template
# rejects tool messages), then Phi-4-mini (native tools, or text tools if the native probe fails).
cd ~/jazzper/sentry || exit 1
export PATH=$HOME/jazzper/sentry/node/bin:$PATH
export VOCAL_LAB_COACH_DETAIL=1
[ -f .env ] && export SENTRY_DSN="$(sed -n 's/^SENTRY_DSN=//p' .env)"
O=out/eval; S=llama.cpp/build/bin/llama-server
stop() { ps -eo pid,args | grep "[l]lama-server -m" | awk '{print $1}' | xargs -r kill; sleep 5; }
serve() { setsid $S -m "$1" $2 --host 127.0.0.1 --port 8081 --jinja -ngl 99 -c 16384 -t 8 > logs/llama-$3.log 2>&1 < /dev/null &
  for i in $(seq 90); do curl -s 127.0.0.1:8081/health | grep -q ok && return 0; sleep 2; done; return 1; }
run() { (cd app && VOCAL_LAB_SENTRY_ENV=eval-models nice -n 10 node tools/coach-run.cjs ../cases-test.json --profile v5 --repeat 2 --tag eval-$1 --out ../$O/model-$1.jsonl --power ../$O/model-$1.power.csv); }

G=models/google_gemma-3-4b-it-Q4_K_M.gguf
stop; serve $G "--chat-template-file models/gemma-tools.jinja" gemma3-4b && VOCAL_LAB_LLM_TEXT_TOOLS=1 run gemma3-4b
stop; rm -f $G; echo "done gemma3-4b"

P=models/microsoft_Phi-4-mini-instruct-Q4_K_M.gguf
[ -f $P ] || { curl -sL -o $P.part "https://huggingface.co/bartowski/microsoft_Phi-4-mini-instruct-GGUF/resolve/main/microsoft_Phi-4-mini-instruct-Q4_K_M.gguf" && mv $P.part $P; }
if [ "$(head -c 4 $P)" = "GGUF" ]; then
  serve $P "" phi4-mini
  (cd app && node tools/coach-run.cjs ../cases-test.json --profile v5 --only test:19-wobble-improving --tag phi-probe --out /tmp/phi-probe.jsonl > /dev/null 2>&1)
  if grep -q '"where":"model"' /tmp/phi-probe.jsonl; then
    echo "phi native tools failed, using text tools"; stop; serve $P "" phi4-mini; export VOCAL_LAB_LLM_TEXT_TOOLS=1
  fi
  run phi4-mini; unset VOCAL_LAB_LLM_TEXT_TOOLS
  stop; rm -f $P; echo "done phi4-mini"
else echo "bad download phi4-mini"; rm -f $P; fi
unset SENTRY_DSN; rm -f .env app/.env; echo DONE
