#!/usr/bin/env bash
# Prove the drive scripts' preflight: in a copy of the checkout with no deps, and in one
# with deps but no core dist, drive-kame-doc.sh and drive-api.sh must name the command to run.
# A ready checkout (this one) is proven by running drive-api.sh / drive-kame-doc.sh directly.
set -uo pipefail
ROOT=$(cd "$(dirname "$0")/../../../.." && pwd)
OUT=${YAGURA_EVIDENCE:-$(mktemp -d)}
mkdir -p "$OUT"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
fail() { echo "FAIL: $*" >&2; exit 1; }

[ -d "$ROOT/node_modules" ] || fail "run this from an installed checkout (pnpm install --frozen-lockfile --ignore-scripts) so case 2 has deps to copy"

copy() { # dest: the checkout minus .git, with deps (clonefile copy is cheap on APFS)
  mkdir -p "$1"
  (cd "$ROOT" && tar --exclude=.git -cf - .) | (cd "$1" && tar -xf -)
}

expect_stop() { # case script wanted
  local case=$1 script=$2 wanted=$3 dir=$TMP/$1
  local log=$OUT/preflight-$case-$script.log
  (cd "$dir" && bash ".claude/skills/verify-tanuki/scripts/$script" >"$log" 2>&1); local rc=$?
  [ $rc -ne 0 ] || fail "$case/$script: exit 0, expected non-zero"
  grep -qF -- "$wanted" "$log" || { cat "$log"; fail "$case/$script: output does not name '$wanted'"; }
  grep -qE 'Cannot find module|ERR_MODULE_NOT_FOUND|    at ' "$log" && { cat "$log"; fail "$case/$script: raw module-not-found stack trace"; }
  [ "$(grep -c . "$log")" -le 3 ] || { cat "$log"; fail "$case/$script: expected a short message (<=3 lines)"; }
  echo "ok: $case/$script stops naming '$wanted'"
}

# Case 1: no node_modules anywhere
copy "$TMP/no-deps"
find "$TMP/no-deps" -name node_modules -prune -exec rm -rf {} +
for s in drive-kame-doc.sh drive-api.sh; do expect_stop no-deps "$s" "pnpm install"; done

# Case 2: deps present, core dist missing, and the build cannot succeed (tsc removed),
# so the message must name the build command instead of a module-not-found trace.
copy "$TMP/no-dist"
rm -rf "$TMP/no-dist/packages/core/dist"
rm -rf "$TMP/no-dist/packages/core/node_modules/.bin/tsc" "$TMP/no-dist/packages/core/node_modules/typescript"
for s in drive-kame-doc.sh drive-api.sh; do expect_stop no-dist "$s" "pnpm --filter @tanuki/core build"; done

# Case 2b: deps present, core dist missing, build works: the script builds it and proceeds to pass.
copy "$TMP/rebuild"
rm -rf "$TMP/rebuild/packages/core/dist"
(cd "$TMP/rebuild" && YAGURA_EVIDENCE="$OUT/rebuild" bash .claude/skills/verify-tanuki/scripts/drive-kame-doc.sh >"$OUT/preflight-rebuild.log" 2>&1) \
  || { tail -20 "$OUT/preflight-rebuild.log"; fail "rebuild: drive-kame-doc.sh did not pass after auto-build"; }
grep -qF 'pnpm --filter @tanuki/core build' "$OUT/preflight-rebuild.log" || fail "rebuild: build command not printed"
[ -f "$TMP/rebuild/packages/core/dist/index.js" ] || fail "rebuild: dist not produced"
echo "ok: rebuild/drive-kame-doc.sh built core and passed"
echo "OK: preflight verified (evidence in $OUT)"
