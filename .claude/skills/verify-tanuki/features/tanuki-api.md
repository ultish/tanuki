# tanuki-api: read-only /api/v1 endpoints

## Sub-features

- `GET /api/v1/finances`: `{version:1, loan:{balance, annualRate, offsetBalance, remainingYears, interestOnly}, people:[{id, label, salary, taxableIncome, sgRatePercent, payCycle:"fortnightly", payPeriodsPerYear:26, payEvents}]}` from the stored household, or defaults.
- `GET /api/v1/strategies`: `{version:1, strategies:[...]}`, one per tracker: `id, label, scenarioLabel, startDate, horizonYears, allocation, debtRecycledAmount, investmentLoanRate, risuPortfolios, targets:{months, final, yearEnds}`. No month arrays.
- `GET /api/v1/strategies/:id`: `{version:1, strategy:{...same entry}}`, or 404 `{error}`.
- `POST|PUT|PATCH|DELETE /api/v1/*`: 405 `{error}` with `Allow: GET, HEAD, OPTIONS`; stored data unchanged.
- Optional auth: when `TANUKI_API_TOKEN` is set, `/api/v1/*` needs `Authorization: Bearer <token>`, else 401. Unset means open.

- `docs/kame-integration.md`: every example response in it must equal the live response (ids, timestamps, db path normalised). Checked by `scripts/drive-kame-doc.sh`.

## How to get to it (user POV)

kame (or curl) calls the API over the LAN or Tailscale. No UI.

## Driving it with curl

`.claude/skills/verify-tanuki/scripts/drive-api.sh`. It starts on an empty DB and checks the defaults and an empty strategies list, then seeds a household (`PUT /api/household`) and a tracker (`POST /api/trackers`), checks values, the by-id route, the 404, 405s for each write method, and that `/api/household` and `/api/trackers` are byte-identical before and after.

`.claude/skills/verify-tanuki/scripts/drive-kame-doc.sh` starts three servers (seeded, empty, with `TANUKI_API_TOKEN`) and diffs each doc example against curl output; also checks that a closed port makes curl exit 7.

## Gotchas

- Needs Node 22 with the prebuilt better-sqlite3 binary (see SKILL.md Launch).
- Pay cycle is not stored by tanuki; `payCycle` is the engine's fixed fortnightly assumption.
- On a base without the change, `/api/v1/finances` is 404 and the script fails.
