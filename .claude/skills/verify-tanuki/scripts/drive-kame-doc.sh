#!/usr/bin/env bash
# Run the real API on a free port, then check every example in docs/kame-integration.md
# against what it returns. Examples are the json block right after `<!-- example: NAME -->`.
set -uo pipefail
ROOT=$(cd "$(dirname "$0")/../../../.." && pwd)
DOC=$ROOT/docs/kame-integration.md
OUT=${YAGURA_EVIDENCE:-$(mktemp -d)}
mkdir -p "$OUT"
TMP=$(mktemp -d)
N22=$(ls -d "$HOME"/.nvm/versions/node/v22*/bin 2>/dev/null | tail -1)
[ -n "$N22" ] && export PATH="$N22:$PATH"
freeport() { node -e 'const s=require("net").createServer().listen(0,()=>{console.log(s.address().port);s.close()})'; }
fail() { echo "FAIL: $*" >&2; exit 1; }
PORTS=()
cleanup() { for p in "${PORTS[@]:-}"; do [ -n "$p" ] && lsof -ti "tcp:$p" -sTCP:LISTEN | xargs kill 2>/dev/null; done; rm -rf "$TMP"; }
trap cleanup EXIT

[ -f "$DOC" ] || fail "docs/kame-integration.md missing"
. "$(dirname "$0")/preflight.sh"
preflight
(cd "$ROOT" && pnpm --filter @tanuki/core build >/dev/null) || fail "core build"

start() { # port db [token]
  (cd "$ROOT/apps/api" && PORT=$1 HOST=127.0.0.1 SERVE_WEB=0 TANUKI_DB_PATH="$2" TANUKI_API_TOKEN="${3:-}" \
    pnpm exec tsx src/index.ts >"$TMP/server-$1.log" 2>&1) &
  PORTS+=("$1")
  for _ in $(seq 60); do curl -sf "http://127.0.0.1:$1/api/health" >/dev/null && return 0; sleep 0.5; done
  cat "$TMP/server-$1.log"; fail "server on $1 not ready"
}
PORT=$(freeport); BASE=http://127.0.0.1:$PORT
start "$PORT" "$TMP/t.db"

# Seed through the app's own routes, same figures the doc shows.
curl -sf -X PUT -H 'content-type: application/json' "$BASE/api/household" \
  -d '{"loan":{"balance":600000,"offset":50000,"annualRate":0.06,"remainingYears":25,"interestOnly":false},"you":{"salary":150000,"taxableIncome":150000},"assumptions":{"horizonYears":2}}' >/dev/null || fail "seed household"
T=$(curl -sf -X POST -H 'content-type: application/json' "$BASE/api/trackers" \
  -d '{"label":"Recycle 60k","startDate":"2027-01","allocation":{"debt_recycle_you_growth":60000,"offset":40000}}') || fail "seed tracker"
ID=$(jq -r '.tracker.id' <<<"$T")

NORM='walk(if type=="object" then (if has("id") then .id="<id>" else . end | if has("createdAt") then .createdAt="<ts>" else . end | if has("dbPath") then .dbPath="<path>" else . end | if has("parentId") and .parentId!=null then .parentId="<id>" else . end) else . end)'
example() { awk -v n="$1" '$0=="<!-- example: "n" -->"{f=1;next} f&&/^```json/{g=1;next} f&&g&&/^```/{exit} f&&g{print}' "$DOC"; }
compare() { # name actualfile
  local want; want=$(example "$1" | jq -S "$NORM" 2>/dev/null) || fail "doc example '$1' missing or not JSON"
  [ -n "$want" ] || fail "doc example '$1' missing"
  jq -S "$NORM" "$2" >"$OUT/doc-$1.actual.json" || fail "$1 response not JSON"
  [ "$want" = "$(cat "$OUT/doc-$1.actual.json")" ] || { diff <(echo "$want") "$OUT/doc-$1.actual.json"; fail "doc example '$1' differs from live response"; }
  grep -q "^<!-- example: $1 -->" "$DOC" && echo "ok: $1"
}

curl -sf "$BASE/api/health" -o "$OUT/h.json" && compare health "$OUT/h.json" || fail health
curl -sf "$BASE/api/v1/finances" -o "$OUT/f.json" && compare finances "$OUT/f.json" || fail finances
curl -sf "$BASE/api/v1/strategies" -o "$OUT/s.json" && compare strategies "$OUT/s.json" || fail strategies
curl -sf "$BASE/api/v1/strategies/$ID" -o "$OUT/s1.json" && compare strategy "$OUT/s1.json" || fail strategy
c=$(curl -s -o "$OUT/nf.json" -w '%{http_code}' "$BASE/api/v1/strategies/nope"); [ "$c" = 404 ] || fail "404 got $c"
compare strategy-404 "$OUT/nf.json"
c=$(curl -s -o "$OUT/w.json" -w '%{http_code}' -X POST "$BASE/api/v1/finances"); [ "$c" = 405 ] || fail "405 got $c"
compare write-405 "$OUT/w.json"

# Empty DB
P2=$(freeport); start "$P2" "$TMP/empty.db"
curl -sf "http://127.0.0.1:$P2/api/v1/strategies" -o "$OUT/se.json" && compare strategies-empty "$OUT/se.json" || fail strategies-empty
curl -sf "http://127.0.0.1:$P2/api/v1/finances" -o "$OUT/fe.json" || fail finances-empty
[ -n "$(example finances-defaults | head -1)" ] && compare finances-defaults "$OUT/fe.json"

# Token set
P3=$(freeport); start "$P3" "$TMP/tok.db" s3cret-token
c=$(curl -s -o "$OUT/u.json" -w '%{http_code}' "http://127.0.0.1:$P3/api/v1/finances"); [ "$c" = 401 ] || fail "no token got $c"
compare unauthorized "$OUT/u.json"
curl -sf -H 'Authorization: Bearer s3cret-token' "http://127.0.0.1:$P3/api/v1/strategies" | jq -e '.version==1' >/dev/null || fail "valid token rejected"
curl -sf "http://127.0.0.1:$P3/api/health" | jq -e '.ok' >/dev/null || fail "health must stay open with token set"

# Unreachable
DEAD=$(freeport); curl -s --max-time 3 "http://127.0.0.1:$DEAD/api/health" >/dev/null; [ $? = 7 ] || fail "curl to closed port should exit 7"

# Doc statements
for s in "read-only" "optional" "8790" "TANUKI_API_TOKEN" "tanuki unavailable"; do grep -qi -- "$s" "$DOC" || fail "doc lacks '$s'"; done
for h in '`GET /api/health`' '`GET /api/v1/finances`' '`GET /api/v1/strategies`' '`GET /api/v1/strategies/:id`'; do grep -q "^## $h" "$DOC" || fail "doc lacks section $h"; done
echo "OK: kame doc matches live API ($BASE, evidence in $OUT)"
