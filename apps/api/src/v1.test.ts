import { defaultHousehold } from "@tanuki/core";
import { Hono } from "hono";
import { afterEach, describe, expect, it } from "vitest";
import { loadHousehold, saveHousehold } from "./household.js";
import { memoryDb } from "./testdb.js";
import { registerTrackingRoutes } from "./tracking.js";
import { registerV1Routes } from "./v1.js";

function setup() {
  const { db, snapshot } = memoryDb();
  const app = new Hono();
  const deps = { db: () => db, loadHousehold: () => loadHousehold(db) };
  registerTrackingRoutes(app, deps);
  registerV1Routes(app, deps);
  return { app, db, snapshot };
}

type App = ReturnType<typeof setup>["app"];

async function createTracker(app: App, body: object) {
  const res = await app.request("/api/trackers", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  expect(res.status).toBe(201);
  return (await res.json()) as { tracker: { id: string } };
}

const getJson = async (app: App, path: string, init?: RequestInit) => {
  const res = await app.request(path, init);
  return { res, body: (await res.json()) as any };
};

afterEach(() => {
  delete process.env.TANUKI_API_TOKEN;
});

describe("GET /api/v1/finances", () => {
  it("returns defaults on an empty database", async () => {
    const { app } = setup();
    const { res, body } = await getJson(app, "/api/v1/finances");
    const d = defaultHousehold();
    expect(res.status).toBe(200);
    expect(body.version).toBe(1);
    expect(body.loan).toEqual({
      balance: d.loan.balance,
      annualRate: d.loan.annualRate,
      offsetBalance: d.loan.offset,
      remainingYears: d.loan.remainingYears,
      interestOnly: d.loan.interestOnly,
    });
    expect(body.people.map((p: any) => p.id)).toEqual(["you", "spouse"]);
  });

  it("reflects the stored household: loan, income and pay cycle per person", async () => {
    const { app, db } = setup();
    const d = defaultHousehold();
    saveHousehold(db, {
      ...d,
      loan: { ...d.loan, balance: 612_345, offset: 48_000, annualRate: 0.0615 },
      you: {
        ...d.you,
        salary: 150_000,
        taxableIncome: 140_000,
        payEvents: [{ from: "2027-03-01", taxableIncome: 150_000 }],
      },
    });
    const { body } = await getJson(app, "/api/v1/finances");
    expect(body.loan.balance).toBe(612_345);
    expect(body.loan.offsetBalance).toBe(48_000);
    expect(body.loan.annualRate).toBe(0.0615);
    const you = body.people.find((p: any) => p.id === "you");
    expect(you.salary).toBe(150_000);
    expect(you.taxableIncome).toBe(140_000);
    expect(you.payCycle).toBe("fortnightly");
    expect(you.payPeriodsPerYear).toBe(26);
    expect(you.payEvents).toEqual([{ from: "2027-03-01", taxableIncome: 150_000 }]);
  });
});

describe("GET /api/v1/strategies", () => {
  it("is empty before anything is tracked", async () => {
    const { app } = setup();
    const { res, body } = await getJson(app, "/api/v1/strategies");
    expect(res.status).toBe(200);
    expect(body).toEqual({ version: 1, strategies: [] });
  });

  it("lists each tracker with allocation, parameters and frozen targets, no month arrays", async () => {
    const { app, db } = setup();
    const d = defaultHousehold();
    saveHousehold(db, { ...d, lumpSum: 100_000, assumptions: { ...d.assumptions, investmentLoanRate: 0.071 } });
    const recycle = await createTracker(app, {
      label: "Recycle",
      scenarioLabel: "Debt recycle",
      startDate: "2027-01-15",
      allocation: { debt_recycle_you_growth: 60_000, offset: 40_000 },
    });
    await createTracker(app, { startDate: "2027-02", allocation: { offset: 100_000 } });

    const { res, body } = await getJson(app, "/api/v1/strategies");
    expect(res.status).toBe(200);
    expect(body.version).toBe(1);
    expect(body.strategies).toHaveLength(2);
    const r = body.strategies.find((s: any) => s.id === recycle.tracker.id);
    expect(r.label).toBe("Recycle");
    expect(r.startDate).toBe("2027-01-01");
    expect(r.allocation).toEqual({ debt_recycle_you_growth: 60_000, offset: 40_000 });
    expect(r.debtRecycledAmount).toBe(60_000);
    expect(r.investmentLoanRate).toBe(0.071);
    expect(r.targets.months).toBeGreaterThan(12);
    expect(typeof r.targets.final.netWealth).toBe("number");
    expect(r.targets.yearEnds.length).toBeGreaterThan(0);
    expect(JSON.stringify(body)).not.toContain('"months":[');
    expect(r.baseline).toBeUndefined();
    const other = body.strategies.find((s: any) => s.id !== recycle.tracker.id);
    expect(other.debtRecycledAmount).toBe(0);
  });

  it("returns one entry by id, identical to the list entry, and 404 JSON for unknown ids", async () => {
    const { app } = setup();
    const t = await createTracker(app, { startDate: "2027-01", allocation: { offset: 1000 } });
    const list = (await getJson(app, "/api/v1/strategies")).body;
    const one = await getJson(app, `/api/v1/strategies/${t.tracker.id}`);
    expect(one.res.status).toBe(200);
    expect(one.body).toEqual({ version: 1, strategy: list.strategies[0] });
    const missing = await getJson(app, "/api/v1/strategies/nope");
    expect(missing.res.status).toBe(404);
    expect(typeof missing.body.error).toBe("string");
  });
});

describe("read-only guarantee", () => {
  it("rejects POST, PUT, PATCH and DELETE with 405 and leaves stored data identical", async () => {
    const { app, db, snapshot } = setup();
    const t = await createTracker(app, { startDate: "2027-01", allocation: { offset: 1000 } });
    const snap = async () => ({
      household: loadHousehold(db),
      trackers: (await getJson(app, "/api/trackers")).body,
      raw: snapshot(),
    });
    const before = await snap();
    for (const path of ["/api/v1/finances", "/api/v1/strategies", `/api/v1/strategies/${t.tracker.id}`, "/api/v1/other"]) {
      for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
        const res = await app.request(path, {
          method,
          headers: { "content-type": "application/json" },
          body: method === "DELETE" ? undefined : JSON.stringify({ loan: { balance: 1 } }),
        });
        expect(res.status, `${method} ${path}`).toBe(405);
        expect(res.headers.get("allow")).toContain("GET");
      }
    }
    expect(await snap()).toEqual(before);
  });
});

describe("optional bearer token", () => {
  it("is open when TANUKI_API_TOKEN is unset", async () => {
    const { app } = setup();
    expect((await app.request("/api/v1/finances")).status).toBe(200);
  });

  it("requires the token on /api/v1 when set, and leaves other routes alone", async () => {
    process.env.TANUKI_API_TOKEN = "s3cret";
    const { app } = setup();
    expect((await app.request("/api/v1/finances")).status).toBe(401);
    expect(
      (await app.request("/api/v1/finances", { headers: { authorization: "Bearer wrong" } })).status,
    ).toBe(401);
    expect(
      (await app.request("/api/v1/finances", { headers: { authorization: "Bearer s3cret" } })).status,
    ).toBe(200);
    expect((await app.request("/api/trackers")).status).toBe(200);
  });

  it("rejects every non-matching credential with the same 401 body", async () => {
    process.env.TANUKI_API_TOKEN = "s3cret";
    const { app } = setup();
    const headers: Array<Record<string, string>> = [
      {},
      { authorization: "Bearer wrong!" },
      { authorization: "Bearer s3cre" },
      { authorization: "Bearer s3cret-and-much-longer-than-the-real-token" },
      { authorization: "Bearer " },
      { authorization: "Basic s3cret" },
      { authorization: "s3cret" },
      { authorization: "bearer s3cret" },
    ];
    for (const h of headers) {
      const res = await app.request("/api/v1/finances", { headers: h });
      expect(res.status, JSON.stringify(h)).toBe(401);
      expect(await res.json()).toEqual({ error: "Missing or invalid bearer token." });
    }
  });

  it("still answers 401 before 405 on unauthenticated writes", async () => {
    process.env.TANUKI_API_TOKEN = "s3cret";
    const { app } = setup();
    expect((await app.request("/api/v1/finances", { method: "POST" })).status).toBe(401);
    const authed = await app.request("/api/v1/finances", {
      method: "POST",
      headers: { authorization: "Bearer s3cret" },
    });
    expect(authed.status).toBe(405);
  });

  it("keeps /api/health open when the token is set", async () => {
    process.env.TANUKI_API_TOKEN = "s3cret";
    const { app } = setup();
    expect((await app.request("/api/health")).status).toBe(200);
  });
});
