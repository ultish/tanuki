#!/usr/bin/env bash
# Launch tanuki api on a free port with a temp DB, check /api/v1, tear down.
set -uo pipefail
ROOT=$(cd "$(dirname "$0")/../../../.." && pwd)
OUT=${YAGURA_EVIDENCE:-$(mktemp -d)}
mkdir -p "$OUT"
TMP=$(mktemp -d)
N22=$(ls -d "$HOME"/.nvm/versions/node/v22*/bin 2>/dev/null | tail -1)
[ -n "$N22" ] && export PATH="$N22:$PATH"
PORT=$(node -e 'const s=require("net").createServer().listen(0,()=>{console.log(s.address().port);s.close()})')
BASE=http://127.0.0.1:$PORT
fail() { echo "FAIL: $*" >&2; exit 1; }
cleanup() { [ -n "${PID:-}" ] && kill "$PID" 2>/dev/null; rm -rf "$TMP"; }
trap cleanup EXIT

. "$(dirname "$0")/preflight.sh"
preflight
(cd "$ROOT" && pnpm --filter @tanuki/core build >/dev/null) || fail "core build"
cd "$ROOT/apps/api"
PORT=$PORT HOST=127.0.0.1 SERVE_WEB=0 TANUKI_DB_PATH="$TMP/t.db" pnpm exec tsx src/index.ts >"$TMP/server.log" 2>&1 &
PID=$!
for _ in $(seq 60); do curl -sf "$BASE/api/health" >/dev/null && break; sleep 0.5; done
curl -sf "$BASE/api/health" | jq -e '.service=="tanuki"' >/dev/null || { cat "$TMP/server.log"; fail "server not ready"; }

get() { curl -sf "$BASE$1" | tee "$OUT/$2.json"; }
check() { jq -e "$2" >/dev/null <<<"$1" || fail "$3: $2"; }

B=$(get /api/v1/finances finances-empty) || fail "GET finances (empty db)"
check "$B" '.version==1 and (.people|length)==2 and (.loan|has("balance","annualRate","offsetBalance"))' "empty finances"
B=$(get /api/v1/strategies strategies-empty) || fail "GET strategies (empty db)"
check "$B" '.==({version:1,strategies:[]})' "empty strategies"

curl -sf -X PUT -H 'content-type: application/json' "$BASE/api/household" \
  -d '{"loan":{"balance":612345,"offset":48000,"annualRate":0.0615}}' >/dev/null || fail "seed household"
T=$(curl -sf -X POST -H 'content-type: application/json' "$BASE/api/trackers" \
  -d '{"label":"Recycle","startDate":"2027-01","allocation":{"debt_recycle_you_growth":60000,"offset":40000}}') || fail "seed tracker"
ID=$(jq -r '.tracker.id' <<<"$T")

B=$(get /api/v1/finances finances) || fail "GET finances"
check "$B" '.version==1 and .loan.balance==612345 and .loan.offsetBalance==48000 and .loan.annualRate==0.0615' "finances loan"
check "$B" '.people[0].payCycle=="fortnightly" and .people[0].payPeriodsPerYear==26 and (.people[0]|has("taxableIncome","salary"))' "finances people"
B=$(get /api/v1/strategies strategies) || fail "GET strategies"
check "$B" ".version==1 and (.strategies|length)==1 and .strategies[0].id==\"$ID\" and .strategies[0].label==\"Recycle\" and .strategies[0].allocation.debt_recycle_you_growth==60000 and .strategies[0].debtRecycledAmount==60000 and (.strategies[0].targets.final.netWealth|type)==\"number\"" "strategies entry"
check "$B" '[.. | objects | select(has("months")) | .months | type] | all(. == "number")' "no month arrays"
O=$(get "/api/v1/strategies/$ID" strategy) || fail "GET strategy by id"
check "$O" ".version==1 and .strategy.id==\"$ID\"" "by id"
[ "$(jq -S .strategy <<<"$O")" = "$(jq -S '.strategies[0]' <<<"$B")" ] || fail "by-id entry differs from list entry"
[ "$(curl -s -o "$OUT/missing.json" -w '%{http_code}' "$BASE/api/v1/strategies/nope")" = 404 ] || fail "unknown id not 404"
jq -e 'has("error")' "$OUT/missing.json" >/dev/null || fail "404 body lacks error"

H1=$(curl -sf "$BASE/api/household"); T1=$(curl -sf "$BASE/api/trackers")
for m in POST PUT PATCH DELETE; do for p in /api/v1/finances /api/v1/strategies "/api/v1/strategies/$ID"; do
  c=$(curl -s -o /dev/null -w '%{http_code}' -X "$m" -H 'content-type: application/json' -d '{"loan":{"balance":1}}' "$BASE$p")
  [ "$c" = 405 ] || [ "$c" = 404 ] || fail "$m $p returned $c"
done; done
[ "$H1" = "$(curl -sf "$BASE/api/household")" ] || fail "household changed"
[ "$T1" = "$(curl -sf "$BASE/api/trackers")" ] || fail "trackers changed"
echo "OK: /api/v1 verified on $BASE (evidence in $OUT)"
