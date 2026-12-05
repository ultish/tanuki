import { useEffect, useState } from "react";

type EcoApp = { id: string; name: string; url: string; up: boolean };

const POLL_MS = 30_000;

export function EcosystemBar() {
  const [apps, setApps] = useState<EcoApp[] | null>(null);

  useEffect(() => {
    const ctl = new AbortController();
    const load = () =>
      fetch("/api/ecosystem-status", { signal: ctl.signal })
        .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
        .then((d: { apps: EcoApp[] }) => setApps(d.apps))
        .catch(() => {});
    load();
    const t = setInterval(load, POLL_MS);
    return () => {
      ctl.abort();
      clearInterval(t);
    };
  }, []);

  return (
    <nav className="eco-bar" aria-label="hana apps">
      <a className="eco-brand" href="/">
        hana
      </a>
      <ul className="eco-links">
        {(apps ?? []).map((a) => (
          <li key={a.id}>
            <a href={a.url}>
              <span
                className="eco-dot"
                data-up={a.up}
                role="img"
                aria-label={a.up ? "up" : "down"}
              />
              {a.name}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
