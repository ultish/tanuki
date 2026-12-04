# kame integration: what tanuki exposes

kame can read tanuki's household and tracked-strategy data over HTTP. Tanuki is optional for kame, so treat every call as best effort. All routes are read-only `GET`s, JSON in and out, no auth. The examples below were captured from the running app (`PORT=8791 SERVE_WEB=0`, empty temp DB, after a `PUT /api/household` and one tracker created, API default port is 8790).

## Summary

| Data kame wants | Where it lives | Read-only HTTP API |
|---|---|---|
| Loan balance | `Household.loan.balance` | `GET /api/household` |
| Loan rate | `Household.loan.annualRate` (decimal), plus dated `loan.rateEvents` | `GET /api/household` |
| Loan term | `Household.loan.remainingYears` (also `interestOnly`, optional `monthlyRepayment`) | `GET /api/household` |
| Offset balance | `Household.loan.offset` (`restrictedOffset` is the part never invested) | `GET /api/household` |
| Income | `Household.you` / `Household.spouse`: `salary`, `taxableIncome`, `sgRatePercent`, `payEvents` | `GET /api/household` |
| Pay cycle | **Missing as data.** Tanuki models pay as annual figures and fixed fortnightly (26 a year) deductions. There is no pay-frequency field. | none |
| Tracked debt-recycling strategies and parameters | Trackers in the SQLite `kv` table, key `trackers` | `GET /api/v1/strategies` (new), `GET /api/trackers/:id` (full view) |

Storage: one JSON blob per key in the `kv` table of the SQLite file at `TANUKI_DB_PATH` (default `data/tanuki.db`). Household is key `household`; if nothing is saved, `GET /api/household` returns the generic defaults from `defaultHousehold()`. Tanuki is the source of truth only for what the user typed in.

## `GET /api/household`

Existing. Returns the whole `Household` (types in `packages/core/src/types.ts`). Relevant parts, after saving a loan of 600k at 6% over 25 years with 50k in offset and a 150k salary:

```
curl http://127.0.0.1:8791/api/household
```

`.loan`:

```json
{"balance": 600000, "offset": 50000, "annualRate": 0.06, "remainingYears": 25, "interestOnly": false}
```

`.you` (same shape for `.spouse`), relevant fields only:

```json
{"salary": 150000, "taxableIncome": 150000, "sgRatePercent": 12, "extraConcessionalFortnightly": 0, "novatedLeaseFortnightly": 0, "novatedLeaseEndDate": ""}
```

Notes:

- Rates are decimals (`0.06` is 6%). `monthlyRepayment` is absent unless the user set it; the engine computes it from balance, rate and term (`pmt` in `packages/core/src/loan.ts`).
- `taxableIncome` is annual and already net of salary sacrifice and any current novated lease. `payEvents` (optional) lists dated pay changes (`from`, `taxableIncome`, optional `salary`).
- `assumptions.investmentLoanRate` is the debt-recycling loan rate; `null` means "same as the home loan rate".
- `PUT /api/household` writes and is not for kame. `GET /api/meta` is only caps and copy.

## Pay cycle: not exposed

Nothing in the data model stores how often someone is paid. Fortnightly amounts (`extraConcessionalFortnightly`, `novatedLeaseFortnightly`, `laterLeases[].fortnightly`) are multiplied by 26 to annual figures, and the engine simulates monthly. kame should not infer a pay cycle from tanuki. A pay-frequency field would be a model change, so it is deliberately not added here.

## `GET /api/v1/strategies` (new)

A tracker is a saved plan: a frozen allocation of the lump sum, started at a month, that the user tracks against real life. The existing `GET /api/trackers` list drops the allocation, so a client has to fetch every tracker's full view (`GET /api/trackers/:id`, which includes `allocation` but also a month-by-month series) to learn the parameters. This endpoint returns one small row per tracker instead. It does not simulate, so it is cheap, and it never writes.

```
curl http://127.0.0.1:8791/api/v1/strategies
```

```json
{
    "version": 1,
    "strategies": [
        {
            "id": "d5b1e44e-878b-4774-921e-a67282f990a0",
            "label": "Recycle 60k",
            "scenarioLabel": "Debt recycle (growth)",
            "createdAt": "2026-12-04T23:58:15.611Z",
            "startDate": "2027-01-01",
            "horizonYears": 10,
            "allocation": {
                "offset": 40000,
                "debt_recycle_you_growth": 60000
            },
            "debtRecycledAmount": 60000,
            "investmentLoanRate": 0.065,
            "risuPortfolios": []
        }
    ]
}
```

Fields:

- `allocation` is the frozen allocation after super caps are applied, keyed by bucket (`offset`, `extra_repay`, `taxable_*`, `debt_recycle_you_growth`, `debt_recycle_you_income`, `super_cc_*`, `super_ncc_*`, `savings`). Dollar amounts. Omitted buckets are zero.
- `debtRecycledAmount` is the sum of the two `debt_recycle_*` buckets. A strategy is a debt-recycling one when it is above zero. The endpoint returns all trackers; filter on this client side.
- `investmentLoanRate` is the rate frozen into the plan; `null` means it follows the home loan rate.
- `startDate` is always the first of a month. `parentId` appears only on a re-plan and names the tracker it succeeds. `risuPortfolios` are the risu portfolio ids feeding the plan.
- `version` is the response schema version. Fields may be added within version 1; anything removed or renamed means version 2 at a new path.

Empty case: `{"version":1,"strategies":[]}`.

### Related existing routes

- `GET /api/trackers/:id` returns the full `TrackerView` (plan, reforecast and actuals per month). Heavy; use only for detail.
- `GET /api/actuals` is the user's monthly log of real balances and flows, if kame ever wants actuals.

## Tests

`apps/api/src/strategies.test.ts` covers the empty case, a debt-recycle plus an offset-only plan, and that the route changes nothing and rejects `POST`. Run `pnpm --filter @tanuki/api test`.
