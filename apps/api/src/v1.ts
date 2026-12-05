import type { Household, MonthRow, Person, Tracker } from "@tanuki/core";
import type Database from "better-sqlite3";
import { createHash, timingSafeEqual } from "node:crypto";
import type { Hono } from "hono";
import { getJson } from "./db.js";

/**
 * The /api/v1 contract for outside readers (kame). Every response is built
 * field by field from the internal types, so internal changes cannot leak
 * into it unnoticed. GET only, and nothing here writes.
 */

/** The engine takes pay deductions fortnightly (26 a year); no other cycle is modelled. */
const PAY_PERIODS_PER_YEAR = 26;

function person(p: Person) {
  return {
    id: p.id,
    label: p.label,
    salary: p.salary,
    taxableIncome: p.taxableIncome,
    sgRatePercent: p.sgRatePercent,
    payCycle: "fortnightly" as const,
    payPeriodsPerYear: PAY_PERIODS_PER_YEAR,
    payEvents: p.payEvents ?? [],
  };
}

function finances(h: Household) {
  return {
    version: 1 as const,
    loan: {
      balance: h.loan.balance,
      annualRate: h.loan.annualRate,
      offsetBalance: h.loan.offset,
      remainingYears: h.loan.remainingYears,
      interestOnly: h.loan.interestOnly,
    },
    people: [person(h.you), person(h.spouse)],
  };
}

function snapshot(m: MonthRow) {
  return {
    date: m.date,
    netWealth: m.netWealth,
    superTotal: m.superTotal,
    taxableTotal: m.taxableTotal,
    homeLoan: m.homeLoan,
    investmentLoan: m.investmentLoan,
    offset: m.offset,
    savings: m.savings,
  };
}

function strategy(t: Tracker) {
  const a = t.baseline.allocation;
  const months = t.baseline.months;
  const assumptions = t.baseline.household.assumptions;
  const yearEnds = months
    .filter((m, i) => i === months.length - 1 || months[i + 1].year !== m.year)
    .map((m) => ({ year: m.year, ...snapshot(m) }));
  return {
    id: t.id,
    label: t.label,
    scenarioLabel: t.scenarioLabel,
    createdAt: t.createdAt,
    startDate: t.startDate,
    parentId: t.parentId,
    horizonYears: assumptions.horizonYears,
    allocation: a,
    debtRecycledAmount: (a.debt_recycle_you_growth ?? 0) + (a.debt_recycle_you_income ?? 0),
    investmentLoanRate: assumptions.investmentLoanRate,
    risuPortfolios: t.risuPortfolios,
    targets: {
      months: months.length,
      final: months.length ? snapshot(months[months.length - 1]) : null,
      yearEnds,
    },
  };
}

/** Compares SHA-256 digests so the check is constant time whatever the lengths. */
function sameSecret(presented: string, expected: string): boolean {
  const digest = (v: string) => createHash("sha256").update(v).digest();
  return timingSafeEqual(digest(presented), digest(expected));
}

export function registerV1Routes(
  app: Hono,
  deps: { db: () => Database.Database; loadHousehold: () => Household },
): void {
  const trackers = () => getJson<Tracker[]>(deps.db(), "trackers") ?? [];

  app.use("/api/v1/*", async (c, next) => {
    const token = process.env.TANUKI_API_TOKEN?.trim();
    if (token && c.req.method !== "OPTIONS") {
      if (!sameSecret(c.req.header("authorization") ?? "", `Bearer ${token}`)) {
        return c.json({ error: "Missing or invalid bearer token." }, 401);
      }
    }
    return next();
  });

  app.on(["POST", "PUT", "PATCH", "DELETE"], "/api/v1/*", (c) =>
    c.json({ error: "The /api/v1 endpoints are read-only." }, 405, { Allow: "GET, HEAD, OPTIONS" }),
  );

  app.get("/api/v1/finances", (c) => c.json(finances(deps.loadHousehold())));

  app.get("/api/v1/strategies", (c) =>
    c.json({ version: 1, strategies: trackers().map(strategy) }),
  );

  app.get("/api/v1/strategies/:id", (c) => {
    const t = trackers().find((x) => x.id === c.req.param("id"));
    if (!t) return c.json({ error: "No such strategy." }, 404);
    return c.json({ version: 1, strategy: strategy(t) });
  });
}
