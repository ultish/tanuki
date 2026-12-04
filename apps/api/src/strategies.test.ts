import { defaultHousehold, mergeHousehold } from "@tanuki/core";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { openDb } from "./db.js";
import { registerTrackingRoutes } from "./tracking.js";

function setup() {
  const db = openDb(":memory:");
  const household = mergeHousehold(defaultHousehold(), {
    lumpSum: 100_000,
    assumptions: { investmentLoanRate: 0.071 },
  } as never);
  const app = new Hono();
  registerTrackingRoutes(app, { db: () => db, loadHousehold: () => household });
  return { app, household };
}

async function createTracker(app: Hono, body: object) {
  const res = await app.request("/api/trackers", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  expect(res.status).toBe(201);
  return (await res.json()) as { tracker: { id: string } };
}

describe("GET /api/v1/strategies", () => {
  it("is empty before anything is tracked", async () => {
    const { app } = setup();
    const res = await app.request("/api/v1/strategies");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ version: 1, strategies: [] });
  });

  it("lists each tracked plan with its frozen allocation and debt-recycling parameters", async () => {
    const { app } = setup();
    const recycle = await createTracker(app, {
      label: "Recycle",
      scenarioLabel: "Debt recycle",
      startDate: "2027-01-15",
      allocation: { debt_recycle_you_growth: 60_000, offset: 40_000 },
    });
    await createTracker(app, {
      label: "Offset only",
      startDate: "2027-02",
      allocation: { offset: 100_000 },
    });

    const res = await app.request("/api/v1/strategies");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      version: number;
      strategies: Array<Record<string, any>>;
    };
    expect(body.version).toBe(1);
    expect(body.strategies).toHaveLength(2);

    const r = body.strategies.find((s) => s.id === recycle.tracker.id)!;
    expect(r.label).toBe("Recycle");
    expect(r.scenarioLabel).toBe("Debt recycle");
    expect(r.startDate).toBe("2027-01-01");
    expect(r.allocation).toEqual({ debt_recycle_you_growth: 60_000, offset: 40_000 });
    expect(r.debtRecycledAmount).toBe(60_000);
    expect(r.investmentLoanRate).toBe(0.071);
    expect(typeof r.horizonYears).toBe("number");
    expect(r.parentId).toBeUndefined();

    const other = body.strategies.find((s) => s.id !== recycle.tracker.id)!;
    expect(other.debtRecycledAmount).toBe(0);
  });

  it("does not change stored trackers and rejects writes", async () => {
    const { app } = setup();
    await createTracker(app, { startDate: "2027-01", allocation: { offset: 1000 } });
    const before = await (await app.request("/api/trackers")).json();
    await app.request("/api/v1/strategies");
    const post = await app.request("/api/v1/strategies", { method: "POST", body: "{}" });
    expect(post.status).toBe(404);
    expect(await (await app.request("/api/trackers")).json()).toEqual(before);
  });
});
