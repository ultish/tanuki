---
name: verify-tanuki
description: Drive the real tanuki API (Hono + SQLite, port 8790 by default) with curl to prove HTTP behaviour, especially the read-only /api/v1 endpoints kame reads. Use when a change touches apps/api or needs proof against the running server.
---

# Verify tanuki

Surface: an HTTP API (`apps/api`) with a React UI (`apps/web`) on top. The API is what other apps (kame) read, so the guide drives it with `curl` and `jq`. Feature pages are in `features/`.

## Launch

`scripts/drive-api.sh` launches, drives and tears down by itself on a free port with a temp DB, so side-by-side runs do not collide. To launch by hand:

```bash
pnpm install --frozen-lockfile --ignore-scripts
pnpm --filter @tanuki/core build            # api imports core's dist
cd apps/api
PORT=18790 SERVE_WEB=0 TANUKI_DB_PATH=$(mktemp -d)/t.db pnpm exec tsx src/index.ts &
```

Ready: the log line `tanuki api http://127.0.0.1:18790` and `curl -f :18790/api/health` returning `ok:true`. An empty DB is fine; tables are created on open.

Node: `better-sqlite3` is a native addon. With `--ignore-scripts` it is not built, and it fails to load on Node 26. Use Node 22 (the script picks `~/.nvm/versions/node/v22*/bin` if present) and fetch the prebuilt binary once: `cd node_modules/.pnpm/better-sqlite3@*/node_modules/better-sqlite3 && npx prebuild-install`. This is verification scaffolding, not part of the repo.

## Preflight

Both drive scripts source `scripts/preflight.sh` first. With no `node_modules` they exit non-zero with one line naming `pnpm install --frozen-lockfile --ignore-scripts` (they do not install). With deps but no `packages/core/dist` they print and run `pnpm --filter @tanuki/core build`, and if that fails exit naming it. `scripts/drive-preflight.sh` proves this on copies of the checkout: `yagura evidence run --page verify-tanuki -- .claude/skills/verify-tanuki/scripts/drive-preflight.sh` (run from an installed checkout).

## Doctor

`curl -sf $BASE/api/health | jq .` must show `service: "tanuki"` and the `dbPath` you passed. If it shows another db path the port is owned by someone else's instance; pick another port.

## Drive

`scripts/drive-api.sh` exits non-zero on any difference from what the feature page says. Run it recorded: `yagura evidence run --page tanuki-api -- .claude/skills/verify-tanuki/scripts/drive-api.sh`.

## Evidence

The script writes each response body to `$YAGURA_EVIDENCE` (or a temp dir it prints) before comparing. It seeds data only through the app's own routes (`PUT /api/household`, `POST /api/trackers`).

## Cleanup

The script kills only the server PID it started and deletes its temp DB dir. Evidence files stay.
