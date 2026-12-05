# verify-tanuki: drive-script preflight

## Sub-features

- No `node_modules`: `drive-api.sh` and `drive-kame-doc.sh` exit non-zero at once with one line naming `pnpm install --frozen-lockfile --ignore-scripts`. They do not install for you (the install may need network and native-addon steps).
- Deps installed, `packages/core/dist` missing: the scripts print `preflight: building core: pnpm --filter @tanuki/core build` and run it. If the build fails they exit non-zero with one line naming that command. No module-not-found stack trace either way.
- Ready checkout: both scripts behave as before (`OK: ...` last line, exit 0).

## How to get to it (user POV)

A developer or agent runs a drive script in a fresh checkout. Proof: `scripts/drive-preflight.sh` (run from an installed checkout) copies it three ways (no deps, no dist with a broken build, no dist with a working build) and checks each outcome. Ready-checkout proof is the existing `tanuki-api` page drive.
