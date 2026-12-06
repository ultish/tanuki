import { useEffect, useState } from "react";

type Status = "up" | "down";
type Eco = {
  risu: Status;
  kame: Status;
  links: { risu: string; tanuki: string; kame: string };
};

const POLL_MS = 30_000;

export function EcosystemBar() {
  const [eco, setEco] = useState<Eco | null>(null);

  useEffect(() => {
    const ctl = new AbortController();
    const load = () =>
      fetch("/api/ecosystem-status", { signal: ctl.signal })
        .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
        .then((d: Eco) => setEco(d))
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
      {eco && (
        <ul className="eco-links">
          <li>
            <a className="eco-self" href={eco.links.tanuki} aria-current="page">
              tanuki
            </a>
          </li>
          {(["risu", "kame"] as const).map((id) => (
            <li key={id}>
              <a href={eco.links[id]}>
                <span className="eco-dot" data-up={eco[id] === "up"} role="img" aria-label={eco[id]} />
                {id}
              </a>
            </li>
          ))}
        </ul>
      )}
    </nav>
  );
}
