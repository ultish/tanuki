import { Hono } from "hono";
import { serve } from "@hono/node-server";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { registerEcosystemRoutes } from "./ecosystem.js";

const ENV = ["RISU_URL", "KAME_URL", "TANUKI_URL"];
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
  it("reports a live sibling up and a stopped sibling down", async () => {
    process.env.RISU_URL = await listen((c) => c.json({ ok: true }));
    process.env.KAME_URL = await freeDeadUrl();
    const { res, body } = await status();
    expect(res.status).toBe(200);
    const byId = Object.fromEntries(body.apps.map((a: any) => [a.id, a]));
    expect(byId.risu).toEqual({ id: "risu", name: "risu", url: process.env.RISU_URL, up: true });
    expect(byId.kame.up).toBe(false);
    expect(byId.kame.url).toBe(process.env.KAME_URL);
    expect(byId.tanuki.up).toBe(true);
  });

  it("reports a sibling answering 500 as down while the others stay up", async () => {
    process.env.RISU_URL = await listen((c) => c.json({ error: "x" }, 500));
    process.env.KAME_URL = await listen((c) => c.json({ ok: true }));
    const { res, body } = await status();
    expect(res.status).toBe(200);
    const up = Object.fromEntries(body.apps.map((a: any) => [a.id, a.up]));
    expect(up).toEqual({ risu: false, tanuki: true, kame: true });
  });

  it("reports a hung sibling as down within the timeout, still answering 200", async () => {
    process.env.RISU_URL = await listen(() => new Promise<Response>(() => {}));
    process.env.KAME_URL = await listen((c) => c.json({ ok: true }));
    const t = Date.now();
    const { res, body } = await status();
    expect(Date.now() - t).toBeLessThan(2000);
    expect(res.status).toBe(200);
    const up = Object.fromEntries(body.apps.map((a: any) => [a.id, a.up]));
    expect(up).toEqual({ risu: false, tanuki: true, kame: true });
  });

  it("uses the hana-server defaults, and env URLs override them with trailing slash stripped", async () => {
    process.env.TANUKI_URL = "http://t.example/";
    const { body } = await status();
    const urls = Object.fromEntries(body.apps.map((a: any) => [a.id, a.url]));
    expect(urls).toEqual({
      risu: "http://risu.hana-server",
      tanuki: "http://t.example",
      kame: "http://kame.hana-server",
    });
  });
});
