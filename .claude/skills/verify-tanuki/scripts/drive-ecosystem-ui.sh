#!/usr/bin/env bash
# Render the served web build in headless Chrome and check the nav bar on both views.
set -uo pipefail
ROOT=$(cd "$(dirname "$0")/../../../.." && pwd)
. "$(dirname "$0")/preflight.sh"
OUT=${YAGURA_EVIDENCE:-$(mktemp -d)}; mkdir -p "$OUT"
TMP=$(mktemp -d)
N22=$(ls -d "$HOME"/.nvm/versions/node/v22*/bin 2>/dev/null | tail -1)
[ -n "$N22" ] && export PATH="$N22:$PATH"
CHROME=${CHROME:-"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"}
fail() { echo "FAIL: $*" >&2; exit 1; }
[ -x "$CHROME" ] || fail "no Chrome at $CHROME (set CHROME)"
PIDS=(); cleanup() { for p in "${PIDS[@]:-}"; do [ -n "$p" ] && kill "$p" 2>/dev/null; done; rm -rf "$TMP"; }
trap cleanup EXIT
freeport() { node -e 'const s=require("net").createServer().listen(0,()=>{console.log(s.address().port);s.close()})'; }
(cd "$ROOT" && pnpm --filter @tanuki/web build >/dev/null) || fail "web build"
FAKE=$(freeport); DEAD=$(freeport); API=$(freeport)
node -e 'require("http").createServer((q,r)=>{r.setHeader("content-type","application/json");r.end("{\"ok\":true}")}).listen(+process.argv[1],"127.0.0.1")' "$FAKE" &
PIDS+=($!)
cd "$ROOT/apps/api"
RISU_PROBE_URL=http://127.0.0.1:$FAKE KAME_PROBE_URL=http://127.0.0.1:$DEAD RISU_LINK_URL=http://risu.example KAME_LINK_URL=http://kame.example TANUKI_LINK_URL=http://127.0.0.1:$API \
  WEB_DIST_PATH="$ROOT/apps/web/dist" PORT=$API HOST=127.0.0.1 SERVE_WEB=1 TANUKI_DB_PATH="$TMP/t.db" pnpm exec tsx src/index.ts >"$TMP/api.log" 2>&1 &
PIDS+=($!)
for _ in $(seq 60); do curl -sf "http://127.0.0.1:$API/api/health" >/dev/null && break; sleep 0.5; done
curl -sf "http://127.0.0.1:$API/api/health" >/dev/null || { cat "$TMP/api.log"; fail "api not ready"; }
for view in "" "#tracking"; do
  f="$OUT/dom${view#\#}.html"
  "$CHROME" --headless=new --disable-gpu --user-data-dir="$TMP/chrome" --virtual-time-budget=8000 --dump-dom "http://127.0.0.1:$API/$view" >"$f" 2>/dev/null
  grep -q 'class="eco-bar"' "$f" || fail "[$view] no nav bar"
  grep -q 'class="eco-brand" href="/">hana<' "$f" || fail "[$view] no branding"
  grep -Eq 'href="http://risu.example"><span class="eco-dot" data-up="true"' "$f" || fail "[$view] risu not up/linked"
  grep -Eq 'href="http://kame.example"><span class="eco-dot" data-up="false"' "$f" || fail "[$view] stopped kame not down/linked"
  grep -Eq "class=\"eco-self\" href=\"http://127.0.0.1:$API\"[^>]*>tanuki<" "$f" || fail "[$view] tanuki not a plain highlighted link"
  [ "$(grep -o 'class="eco-dot"' "$f" | wc -l)" -eq 2 ] || fail "[$view] expected exactly two dots"
done
echo "OK: nav bar on both views (evidence in $OUT)"
