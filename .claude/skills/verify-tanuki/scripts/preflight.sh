# Sourced by the drive scripts after ROOT is set. Stops with a one-line message naming the
# command to run when deps are missing; builds core (and names the command) otherwise.
preflight() {
  command -v pnpm >/dev/null || { echo "FAIL: pnpm not found; run: corepack enable" >&2; exit 1; }
  if [ ! -d "$ROOT/node_modules" ] || [ ! -e "$ROOT/apps/api/node_modules/.bin/tsx" ]; then
    echo "FAIL: dependencies not installed; run: pnpm install --frozen-lockfile --ignore-scripts" >&2
    exit 1
  fi
  [ -f "$ROOT/packages/core/dist/index.js" ] && return 0
  echo "preflight: building core: pnpm --filter @tanuki/core build"
  (cd "$ROOT" && pnpm --filter @tanuki/core build >/dev/null 2>&1) || {
    echo "FAIL: core build failed; run: pnpm --filter @tanuki/core build" >&2
    exit 1
  }
}
