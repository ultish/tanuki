import type { Hono } from "hono";

export type SiblingStatus = "up" | "down";
export type EcosystemStatus = {
  risu: SiblingStatus;
  kame: SiblingStatus;
  links: { risu: string; tanuki: string; kame: string };
};

// Probe URLs are hana's local addresses: containers run with Network=host and
// cannot resolve the *.hana-server LAN names. Link URLs are what a browser opens.
const SIBLINGS = [
  { id: "risu", probeEnv: "RISU_PROBE_URL", probe: "http://127.0.0.1:8788" },
  { id: "kame", probeEnv: "KAME_PROBE_URL", probe: "http://127.0.0.1:8791" },
] as const;

const LINKS = [
  { id: "risu", env: "RISU_LINK_URL", fallback: "http://risu.hana-server" },
  { id: "tanuki", env: "TANUKI_LINK_URL", fallback: "http://tanuki.hana-server" },
  { id: "kame", env: "KAME_LINK_URL", fallback: "http://kame.hana-server" },
] as const;

const trim = (u: string) => u.replace(/\/+$/, "");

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
    const [risu, kame] = await Promise.all(
      SIBLINGS.map(async ({ probeEnv, probe: fallback }) =>
        (await probe(trim(process.env[probeEnv] || fallback), timeoutMs)) ? "up" : "down",
      ),
    );
    const links = Object.fromEntries(
      LINKS.map(({ id, env, fallback }) => [id, trim(process.env[env] || fallback)]),
    ) as EcosystemStatus["links"];
    c.header("cache-control", "no-store");
    return c.json({ risu, kame, links } satisfies EcosystemStatus);
  });
}
