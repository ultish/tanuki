# kame integration: what tanuki exposes

Tanuki offers kame a small, read-only HTTP API. This page lists every endpoint kame can use, each with a request and a response captured from the running app.

## Ground rules

- **Read-only.** Everything kame should call is a `GET`. Any `POST`, `PUT`, `PATCH` or `DELETE` under `/api/v1` returns 405 and changes nothing. Tanuki also has write routes (`PUT /api/household`, `/api/trackers`, `/api/actuals`); they are for the tanuki UI and kame must not call them.
- **Optional.** Tanuki is the user's own planning tool. kame must work without it and treat its data as a bonus, never a requirement.
- **Base URL.** `http://<host>:8790`, the default `PORT`. On the home server (hana) that is `http://127.0.0.1:8790` from another app on the same machine, or `http://hana-server.taile9bee4.ts.net:8790` over Tailscale. Examples below use `http://127.0.0.1:8790`.
- **Authentication.** As implemented, `/api/v1/*` is open unless the tanuki process has `TANUKI_API_TOKEN` set. When it is set, every `/api/v1` request needs `Authorization: Bearer <token>`, otherwise it gets 401 (see the 401 example). `/api/health` never needs a token. There are no other credentials and no per-user auth.
- **Versioning.** Every `/api/v1` body has `"version": 1`. Fields may be added within version 1. A removal or rename would come as a new path, not a change here.
- **Money and rates.** Dollars are plain numbers. Rates are decimals (`0.06` is 6%).
- **Browser CORS** only allows the tanuki web dev origins. kame should call server to server, not from a browser page.

## When tanuki is unavailable

Tanuki may be stopped, redeployed, or off the network. kame must treat any of these as **tanuki unavailable** and carry on without tanuki data:

- connection refused, DNS failure, or timeout (`curl` exits 7, 6 or 28);
- any non-2xx status, including 401 (token missing or wrong), 404, 405 and 5xx.

Suggested handling: use a short timeout (a few seconds), do not retry in a tight loop, keep whatever the user entered in kame, and try again on the next normal refresh. Do not show an error to the user for this. Treat a 200 whose `version` is not `1` as unavailable too.

## `GET /api/health`

Liveness check. Use it to tell whether tanuki is up before asking for data. Needs no token.

```bash
curl -sf http://127.0.0.1:8790/api/health
```

<!-- example: health -->
```json
{
  "ok": true,
  "service": "tanuki",
  "dbPath": "/var/folders/rc/p2tkn3r150s1bd16kk61f13h0000gn/T/tmp.yv2fjQED1m/t.db",
  "serveWeb": false
}
```

`dbPath` is the SQLite file tanuki is using and `serveWeb` says whether this process also serves the UI. Both are informational.

## `GET /api/v1/finances`

The household's loan and income, as the user last saved them. If nothing was saved, tanuki returns generic starter figures (see the defaults example).

```bash
curl -sf http://127.0.0.1:8790/api/v1/finances
```

<!-- example: finances -->
```json
{
  "version": 1,
  "loan": {
    "balance": 600000,
    "annualRate": 0.06,
    "offsetBalance": 50000,
    "remainingYears": 25,
    "interestOnly": false
  },
  "people": [
    {
      "id": "you",
      "label": "You",
      "salary": 150000,
      "taxableIncome": 150000,
      "sgRatePercent": 12,
      "payCycle": "fortnightly",
      "payPeriodsPerYear": 26,
      "payEvents": []
    },
    {
      "id": "spouse",
      "label": "Spouse",
      "salary": 0,
      "taxableIncome": 100000,
      "sgRatePercent": 12,
      "payCycle": "fortnightly",
      "payPeriodsPerYear": 26,
      "payEvents": []
    }
  ]
}
```

- `loan.offsetBalance` is the whole offset account balance.
- `people` has two entries, `you` and `spouse`. `salary` and `taxableIncome` are annual; `taxableIncome` is net of salary sacrifice and novated lease. `sgRatePercent` is a percentage (12 is 12%).
- `payCycle` and `payPeriodsPerYear` are fixed at fortnightly and 26. Tanuki does not store how often someone is actually paid, so this is the engine's assumption, not user data. Do not infer a real pay cycle from it.
- `payEvents` lists dated pay changes (`from`, `taxableIncome`, optional `salary`), empty if none.

With nothing saved (fresh database), the same request returns:

<!-- example: finances-defaults -->
```json
{
  "version": 1,
  "loan": {
    "balance": 500000,
    "annualRate": 0.06,
    "offsetBalance": 20000,
    "remainingYears": 25,
    "interestOnly": false
  },
  "people": [
    {
      "id": "you",
      "label": "You",
      "salary": 0,
      "taxableIncome": 100000,
      "sgRatePercent": 12,
      "payCycle": "fortnightly",
      "payPeriodsPerYear": 26,
      "payEvents": []
    },
    {
      "id": "spouse",
      "label": "Spouse",
      "salary": 0,
      "taxableIncome": 100000,
      "sgRatePercent": 12,
      "payCycle": "fortnightly",
      "payPeriodsPerYear": 26,
      "payEvents": []
    }
  ]
}
```

## `GET /api/v1/strategies`

One entry per tracker, the plans the user has saved and follows. A tracker freezes an allocation of a lump sum at a start month. This route reads the frozen plan and its projected targets, and does not return the month-by-month series.

```bash
curl -sf http://127.0.0.1:8790/api/v1/strategies
```

<!-- example: strategies -->
```json
{
  "version": 1,
  "strategies": [
    {
      "id": "ea08983d-ca76-4875-ac34-2a8901a4608b",
      "label": "Recycle 60k",
      "scenarioLabel": "Custom",
      "createdAt": "2026-12-05T00:14:16.455Z",
      "startDate": "2027-01-01",
      "horizonYears": 2,
      "allocation": {
        "offset": 40000,
        "debt_recycle_you_growth": 60000
      },
      "debtRecycledAmount": 60000,
      "investmentLoanRate": null,
      "risuPortfolios": [],
      "targets": {
        "months": 24,
        "final": {
          "date": "2028-12-01",
          "netWealth": 43041.27,
          "superTotal": 145566.64,
          "taxableTotal": 71853.38,
          "homeLoan": 491642.78,
          "investmentLoan": 60000,
          "offset": 377264.03,
          "savings": 0
        },
        "yearEnds": [
          {
            "year": 1,
            "date": "2027-12-01",
            "netWealth": -159984.33,
            "superTotal": 122082.95,
            "taxableTotal": 65659.75,
            "homeLoan": 520833.7,
            "investmentLoan": 60000,
            "offset": 233106.67,
            "savings": 0
          },
          {
            "year": 2,
            "date": "2028-12-01",
            "netWealth": 43041.27,
            "superTotal": 145566.64,
            "taxableTotal": 71853.38,
            "homeLoan": 491642.78,
            "investmentLoan": 60000,
            "offset": 377264.03,
            "savings": 0
          }
        ]
      }
    }
  ]
}
```

- `allocation` is dollars per bucket after super caps. Buckets are `offset`, `extra_repay`, `taxable_*`, `debt_recycle_you_growth`, `debt_recycle_you_income`, `super_cc_*`, `super_ncc_*`. Omitted buckets are zero.
- `debtRecycledAmount` is the sum of the two `debt_recycle_*` buckets. Above zero means a debt-recycling strategy. All trackers are returned, so filter on this client side.
- `investmentLoanRate` is the rate frozen into the plan, or `null` when it follows the home loan rate.
- `parentId` appears only on a re-planned tracker and names the tracker it replaces. `risuPortfolios` are the risu portfolio ids feeding the plan.
- `targets.final` is the last projected month. `targets.yearEnds` is one row per plan year (`year` counts from 1). `targets.months` is the number of projected months.
- `scenarioLabel` is `Custom` when the user supplied their own allocation, otherwise the name of the preset scenario.

With no trackers:

<!-- example: strategies-empty -->
```json
{
  "version": 1,
  "strategies": []
}
```

## `GET /api/v1/strategies/:id`

One strategy by id, with the same fields as a list entry, wrapped in `strategy`. Take the id from the list.

```bash
curl -sf http://127.0.0.1:8790/api/v1/strategies/<id>
```

<!-- example: strategy -->
```json
{
  "version": 1,
  "strategy": {
    "id": "ea08983d-ca76-4875-ac34-2a8901a4608b",
    "label": "Recycle 60k",
    "scenarioLabel": "Custom",
    "createdAt": "2026-12-05T00:14:16.455Z",
    "startDate": "2027-01-01",
    "horizonYears": 2,
    "allocation": {
      "offset": 40000,
      "debt_recycle_you_growth": 60000
    },
    "debtRecycledAmount": 60000,
    "investmentLoanRate": null,
    "risuPortfolios": [],
    "targets": {
      "months": 24,
      "final": {
        "date": "2028-12-01",
        "netWealth": 43041.27,
        "superTotal": 145566.64,
        "taxableTotal": 71853.38,
        "homeLoan": 491642.78,
        "investmentLoan": 60000,
        "offset": 377264.03,
        "savings": 0
      },
      "yearEnds": [
        {
          "year": 1,
          "date": "2027-12-01",
          "netWealth": -159984.33,
          "superTotal": 122082.95,
          "taxableTotal": 65659.75,
          "homeLoan": 520833.7,
          "investmentLoan": 60000,
          "offset": 233106.67,
          "savings": 0
        },
        {
          "year": 2,
          "date": "2028-12-01",
          "netWealth": 43041.27,
          "superTotal": 145566.64,
          "taxableTotal": 71853.38,
          "homeLoan": 491642.78,
          "investmentLoan": 60000,
          "offset": 377264.03,
          "savings": 0
        }
      ]
    }
  }
}
```

An unknown id returns 404:

```bash
curl -s http://127.0.0.1:8790/api/v1/strategies/nope
```

<!-- example: strategy-404 -->
```json
{
  "error": "No such strategy."
}
```

## Errors kame may see

Writes under `/api/v1` return 405 with `Allow: GET, HEAD, OPTIONS` and change nothing:

```bash
curl -s -X POST http://127.0.0.1:8790/api/v1/finances
```

<!-- example: write-405 -->
```json
{
  "error": "The /api/v1 endpoints are read-only."
}
```

When `TANUKI_API_TOKEN` is set on the tanuki process and the request has no valid bearer token, the status is 401:

```bash
curl -s http://127.0.0.1:8790/api/v1/finances
```

<!-- example: unauthorized -->
```json
{
  "error": "Missing or invalid bearer token."
}
```

With the token, the same call succeeds:

```bash
curl -sf -H "Authorization: Bearer $TANUKI_API_TOKEN" http://127.0.0.1:8790/api/v1/finances
```

## Other existing routes

These exist but are not part of the stable contract for kame. Prefer `/api/v1`.

- `GET /api/household`, `GET /api/trackers`, `GET /api/trackers/:id`, `GET /api/actuals`, `GET /api/meta`: internal shapes used by the tanuki UI. They can change without a version bump and are not behind the token.
- Not covered by any endpoint: how often the user is paid. Tanuki does not store it.

## How these examples were checked

The examples came from the real app on a scratch database (`TANUKI_DB_PATH` pointing at a temp file), seeded through `PUT /api/household` and `POST /api/trackers` with generic starter figures. Ids, `createdAt` and `dbPath` change per run. `.claude/skills/verify-tanuki/scripts/drive-kame-doc.sh` starts the app, seeds it the same way, and fails if any example here differs from the live response (ignoring those three fields).
