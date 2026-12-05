import type { Hono } from "hono";

const APPS = [
  { id: "risu", env: "RISU_URL", fallback: "http://risu.hana-server" },
  { id: "tanuki", env: "TANUKI_URL", fallback: "http://tanuki.hana-server" },
  { id: "kame", env: "KAME_URL", fallback: "http://kame.hana-server" },
] as const;

async function probe(base: string, timeoutMs: number): Promise<boolean> {
  try {
    const res = await fetch(`${base}/api/health`, {
      signal: AbortSignal.timeout(timeoutMs),
      redirect: "manual",
    });
    return res.ok;
  } catch {
    return false;
  }
}

export function registerEcosystemRoutes(app: Hono, opts: { timeoutMs?: number } = {}) {
  const timeoutMs = opts.timeoutMs ?? 1500;
  app.get("/api/ecosystem-status", async (c) => {
    const apps = await Promise.all(
      APPS.map(async ({ id, env, fallback }) => {
        const url = (process.env[env] || fallback).replace(/\/+$/, "");
        const up = id === "tanuki" ? true : await probe(url, timeoutMs);
        return { id, name: id, url, up };
      }),
    );
    c.header("cache-control", "no-store");
    return c.json({ apps });
  });
}
