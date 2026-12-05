#!/usr/bin/env bash
# Drive /api/ecosystem-status: one live fake sibling, one stopped, then stop the live one.
set -uo pipefail
ROOT=$(cd "$(dirname "$0")/../../../.." && pwd)
. "$(dirname "$0")/preflight.sh"
OUT=${YAGURA_EVIDENCE:-$(mktemp -d)}; mkdir -p "$OUT"
TMP=$(mktemp -d)
N22=$(ls -d "$HOME"/.nvm/versions/node/v22*/bin 2>/dev/null | tail -1)
[ -n "$N22" ] && export PATH="$N22:$PATH"
fail() { echo "FAIL: $*" >&2; exit 1; }
PIDS=()
cleanup() { for p in "${PIDS[@]:-}"; do [ -n "$p" ] && kill "$p" 2>/dev/null; done; rm -rf "$TMP"; }
trap cleanup EXIT
freeport() { node -e 'const s=require("net").createServer().listen(0,()=>{console.log(s.address().port);s.close()})'; }

FAKE=$(freeport); DEAD=$(freeport); API=$(freeport)
node -e 'require("http").createServer((q,r)=>{r.setHeader("content-type","application/json");r.end("{\"ok\":true}")}).listen(+process.argv[1],"127.0.0.1")' "$FAKE" &
FAKEPID=$!; PIDS+=($FAKEPID)
cd "$ROOT/apps/api"
RISU_URL=http://127.0.0.1:$FAKE/ KAME_URL=http://127.0.0.1:$DEAD TANUKI_URL=http://127.0.0.1:$API \
  PORT=$API HOST=127.0.0.1 SERVE_WEB=0 TANUKI_DB_PATH="$TMP/t.db" pnpm exec tsx src/index.ts >"$TMP/api.log" 2>&1 &
PIDS+=($!)
B=http://127.0.0.1:$API
for _ in $(seq 60); do curl -sf "$B/api/health" >/dev/null && break; sleep 0.5; done
curl -sf "$B/api/health" >/dev/null || { cat "$TMP/api.log"; fail "api not ready"; }

curl -sf "$B/api/ecosystem-status" -o "$OUT/eco-1.json" || fail "endpoint not 200"
jq -e --arg r "http://127.0.0.1:$FAKE" --arg k "http://127.0.0.1:$DEAD" '
  (.apps|map(.id))==["risu","tanuki","kame"]
  and (.apps[0]=={id:"risu",name:"risu",url:$r,up:true})
  and .apps[1].up==true
  and (.apps[2]=={id:"kame",name:"kame",url:$k,up:false})' "$OUT/eco-1.json" >/dev/null || { cat "$OUT/eco-1.json"; fail "live/dead mismatch"; }

kill $FAKEPID; sleep 0.5
curl -sf "$B/api/ecosystem-status" -o "$OUT/eco-2.json" || fail "endpoint not 200 after stop"
jq -e '.apps[0].up==false and .apps[1].up==true' "$OUT/eco-2.json" >/dev/null || { cat "$OUT/eco-2.json"; fail "stopped sibling not down"; }
[ "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$B/api/ecosystem-status")" != 200 ] || fail "endpoint accepts writes"
echo "OK: ecosystem status verified (evidence in $OUT)"
