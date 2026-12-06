import { Hono } from "hono";
import { serve } from "@hono/node-server";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { registerEcosystemRoutes } from "./ecosystem.js";

const ENV = [
  "RISU_PROBE_URL",
  "KAME_PROBE_URL",
  "RISU_LINK_URL",
  "KAME_LINK_URL",
  "TANUKI_LINK_URL",
  "RISU_URL",
  "KAME_URL",
  "TANUKI_URL",
];
const servers: { close: () => void }[] = [];
const clearEnv = () => ENV.forEach((k) => delete process.env[k]);
beforeEach(clearEnv);
afterEach(() => {
  while (servers.length) servers.pop()!.close();
  clearEnv();
});

async function listen(handler: (c: any) => Response | Promise<Response>) {
  const s = new Hono();
  s.get("/api/health", handler);
  const server = serve({ fetch: s.fetch, port: 0, hostname: "127.0.0.1" });
  servers.push(server);
  await new Promise((r) => server.once("listening", r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function freeDeadUrl() {
  const url = await listen((c) => c.json({ ok: true }));
  servers.pop()!.close();
  await new Promise((r) => setTimeout(r, 50));
  return url;
}

const status = async () => {
  const app = new Hono();
  registerEcosystemRoutes(app, { timeoutMs: 300 });
  const res = await app.request("/api/ecosystem-status");
  return { res, body: (await res.json()) as any };
};

describe("GET /api/ecosystem-status", () => {
  it("reports a live sibling up and a stopped sibling down, in the shared shape", async () => {
    process.env.RISU_PROBE_URL = await listen((c) => c.json({ ok: true }));
    process.env.KAME_PROBE_URL = await freeDeadUrl();
    const { res, body } = await status();
    expect(res.status).toBe(200);
    expect(body.risu).toBe("up");
    expect(body.kame).toBe("down");
    expect(Object.keys(body).filter((k) => k !== "links").sort()).toEqual(["kame", "risu"]);
  });

  it("reports a sibling answering 500 as down while the other stays up", async () => {
    process.env.RISU_PROBE_URL = await listen((c) => c.json({ error: "x" }, 500));
    process.env.KAME_PROBE_URL = await listen((c) => c.json({ ok: true }));
    const { res, body } = await status();
    expect(res.status).toBe(200);
    expect([body.risu, body.kame]).toEqual(["down", "up"]);
  });

  it("reports a hung sibling as down within the timeout, still answering 200", async () => {
    process.env.RISU_PROBE_URL = await listen(() => new Promise<Response>(() => {}));
    process.env.KAME_PROBE_URL = await listen((c) => c.json({ ok: true }));
    const t = Date.now();
    const { res, body } = await status();
    expect(Date.now() - t).toBeLessThan(2000);
    expect(res.status).toBe(200);
    expect([body.risu, body.kame]).toEqual(["down", "up"]);
  });

  it("probes the siblings, not the link names, so links never affect status", async () => {
    process.env.RISU_PROBE_URL = await listen((c) => c.json({ ok: true }));
    process.env.KAME_PROBE_URL = await listen((c) => c.json({ ok: true }));
    process.env.RISU_LINK_URL = "http://nonexistent.invalid";
    process.env.KAME_LINK_URL = "http://nonexistent.invalid";
    const { body } = await status();
    expect([body.risu, body.kame]).toEqual(["up", "up"]);
  });

  it("links default to the *.hana-server names, overridable with trailing slash stripped", async () => {
    process.env.TANUKI_LINK_URL = "http://t.example/";
    const { body } = await status();
    expect(body.links).toEqual({
      risu: "http://risu.hana-server",
      tanuki: "http://t.example",
      kame: "http://kame.hana-server",
    });
  });

  it("probes hana's local addresses by default", async () => {
    const seen: string[] = [];
    const orig = globalThis.fetch;
    globalThis.fetch = (async (u: any) => {
      seen.push(String(u));
      return new Response("{}");
    }) as typeof fetch;
    try {
      await status();
    } finally {
      globalThis.fetch = orig;
    }
    expect(seen.sort()).toEqual([
      "http://127.0.0.1:8788/api/health",
      "http://127.0.0.1:8791/api/health",
    ]);
  });
});
