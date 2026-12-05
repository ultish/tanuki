#!/usr/bin/env bash
# Launch tanuki api with TANUKI_API_TOKEN on a free port, check the bearer gate, tear down.
set -uo pipefail
ROOT=$(cd "$(dirname "$0")/../../../.." && pwd)
OUT=${YAGURA_EVIDENCE:-$(mktemp -d)}
mkdir -p "$OUT"
TMP=$(mktemp -d)
N22=$(ls -d "$HOME"/.nvm/versions/node/v22*/bin 2>/dev/null | tail -1)
[ -n "$N22" ] && export PATH="$N22:$PATH"
fail() { echo "FAIL: $*" >&2; exit 1; }
PIDS=()
cleanup() { for p in "${PIDS[@]:-}"; do [ -n "$p" ] && kill "$p" 2>/dev/null; done; rm -rf "$TMP"; }
trap cleanup EXIT
(cd "$ROOT" && pnpm --filter @tanuki/core build >/dev/null) || fail "core build"
cd "$ROOT/apps/api"

start() { # sets BASE_URL; $1 name, rest: env assignments
  local name=$1; shift
  local port; port=$(node -e 'const s=require("net").createServer().listen(0,()=>{console.log(s.address().port);s.close()})')
  env "$@" PORT=$port HOST=127.0.0.1 SERVE_WEB=0 TANUKI_DB_PATH="$TMP/$name.db" pnpm exec tsx src/index.ts >"$TMP/$name.log" 2>&1 &
  PIDS+=($!)
  BASE_URL=http://127.0.0.1:$port
  for _ in $(seq 60); do curl -sf "$BASE_URL/api/health" >/dev/null && break; sleep 0.5; done
  curl -sf "$BASE_URL/api/health" >/dev/null || { cat "$TMP/$name.log"; fail "$name not ready"; }
}

code() { curl -s -o "$OUT/last.json" -w '%{http_code}' "$@"; }
EXPECT='{"error":"Missing or invalid bearer token."}'

start secured TANUKI_API_TOKEN=s3cret; SEC=$BASE_URL
U=$SEC/api/v1/finances
[ "$(code -H 'Authorization: Bearer s3cret' "$U")" = 200 ] || fail "correct token not 200"
jq -e '.version==1' "$OUT/last.json" >/dev/null || fail "200 body"
for h in 'Authorization: Bearer wrong!' 'Authorization: Bearer s3cre' 'Authorization: Bearer s3cret-but-much-longer' 'Authorization: Basic s3cret' 'Authorization: s3cret'; do
  [ "$(code -H "$h" "$U")" = 401 ] || fail "[$h] not 401"
  [ "$(jq -c . "$OUT/last.json")" = "$EXPECT" ] || fail "[$h] body: $(cat "$OUT/last.json")"
done
[ "$(code "$U")" = 401 ] || fail "missing header not 401"
[ "$(jq -c . "$OUT/last.json")" = "$EXPECT" ] || fail "missing header body"
[ "$(code -X POST "$U")" = 401 ] || fail "unauthenticated POST not 401"
[ "$(code "$SEC/api/health")" = 200 ] || fail "health not open with token set"

start open; OPEN=$BASE_URL
[ "$(code "$OPEN/api/v1/finances")" = 200 ] || fail "unset token: finances not open"
[ "$(code "$OPEN/api/health")" = 200 ] || fail "unset token: health"
echo "OK: bearer token gate verified (evidence in $OUT)"
