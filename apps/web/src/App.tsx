import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  createTracker,
  fetchHousehold,
  fetchMeta,
  runPlan,
  saveHousehold,
  type LaterLease,
  type PayEvent,
  type RateEvent,
  type Allocation,
  type Explainer,
  type Household,
  type Meta,
  type MonthRow,
  type Person,
  type RunReport,
  type ScenarioResult,
} from "./api";
import {
  REST_BUCKETS,
  annualFromFortnightly,
  annualSg,
  lastDollarPit,
  stackAllocation,
  taxDelta,
  type SuperFill,
} from "@tanuki/core";
import { money, pct } from "./format";
import { Tracking } from "./Tracking";
import { Field, NumInput, Stat, Tip } from "./ui";

const MIX_BUCKETS: { id: string; label: string; tip: string }[] = [
  {
    id: "offset",
    label: "Offset",
    tip: "Park it against the home loan. Interest drops, and you can still spend the cash.",
  },
  {
    id: "extra_repay",
    label: "Pay down home loan",
    tip: "Pay the mortgage down. Same interest save as the offset. Harder to get the cash back.",
  },
  {
    id: "taxable_you_growth",
    label: "Growth shares, your name",
    tip: "Shares that go up in price, in your name. Sell whenever. Tax on a sale is at your rate.",
  },
  {
    id: "taxable_you_income",
    label: "Dividend shares, your name",
    tip: "Shares that pay cash each year, in your name. Each dividend is taxed at your rate.",
  },
  {
    id: "taxable_spouse_growth",
    label: "Growth shares, spouse's name",
    tip: "Same growth shares, in their name. Tax is at their rate. For tax, it's theirs.",
  },
  {
    id: "taxable_spouse_income",
    label: "Dividend shares, spouse's name",
    tip: "Cash-paying shares in their name. Dividends get taxed at 32%, not 47%.",
  },
  {
    id: "debt_recycle_you_growth",
    label: "Debt recycle, growth",
    tip: "Pay it onto the home loan, redraw as an investment split, buy growth shares. Some of the interest comes off your tax. You cannot recycle from an offset.",
  },
  {
    id: "debt_recycle_you_income",
    label: "Debt recycle, income",
    tip: "Same pay-down-then-redraw move, but the shares pay dividends that can help cover the loan.",
  },
  {
    id: "super_cc_you",
    label: "Tax-cut into your super",
    tip: "Put it in your super and cut this year's tax. Super takes 15%. Locked until retirement.",
  },
  {
    id: "super_cc_spouse",
    label: "Tax-cut into spouse super",
    tip: "Same tax cut, their super. Their refund is smaller because their rate is lower.",
  },
  {
    id: "super_ncc_you",
    label: "After-tax into your super",
    tip: "Already-taxed money into your super. No extra refund. Growth inside is taxed at 15%. Locked.",
  },
  {
    id: "super_ncc_spouse",
    label: "After-tax into spouse super",
    tip: "Already-taxed money into their super. Uses their yearly limit. Tax inside is still 15%.",
  },
];

export default function App() {
  const [household, setHousehold] = useState<Household | null>(null);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [report, setReport] = useState<RunReport | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mix, setMix] = useState<Allocation>({});
  const [status, setStatus] = useState("Loading…");
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<"plans" | "tracking">(() =>
    window.location.hash.startsWith("#tracking") ? "tracking" : "plans",
  );
  const [openTrackerId, setOpenTrackerId] = useState<string | null>(null);
  const clearOpenTracker = useCallback(() => setOpenTrackerId(null), []);
  const go = (next: "plans" | "tracking") => {
    setView(next);
    window.history.replaceState(null, "", next === "tracking" ? "#tracking" : "#");
    window.scrollTo(0, 0);
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [h, m] = await Promise.all([fetchHousehold(), fetchMeta()]);
        if (cancelled) return;
        setHousehold(h);
        setMeta(m);
        setStatus("Ready");
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const run = useCallback(async (h: Household, custom?: Allocation) => {
    setStatus("Calculating…");
    setError(null);
    try {
      const r = await runPlan(h, custom);
      setReport(r);
      setSelectedId((prev) => {
        if (prev && r.results.some((x) => x.id === prev)) return prev;
        return r.results[0]?.id ?? null;
      });
      setStatus("Ready");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStatus("Failed");
    }
  }, []);

  useEffect(() => {
    if (!household) return;
    const t = window.setTimeout(() => {
      const custom = mixWithLeftover(mix, household.lumpSum);
      void run(household, custom);
    }, 400);
    return () => window.clearTimeout(t);
  }, [household, mix, run]);

  const selected = report?.results.find((r) => r.id === selectedId) ?? null;
  const mixSum = Object.values(mix).reduce((s, n) => s + (n || 0), 0);
  const kickerRef = useRef<HTMLParagraphElement>(null);
  const rowRefs = useRef(new Map<string, HTMLTableRowElement>());
  const [pastIds, setPastIds] = useState<string[]>([]);

  const registerRow = useCallback(
    (id: string, el: HTMLTableRowElement | null) => {
      if (el) rowRefs.current.set(id, el);
      else rowRefs.current.delete(id);
    },
    [],
  );

  useEffect(() => {
    if (!report) {
      setPastIds([]);
      return;
    }
    const update = () => {
      const line = kickerRef.current?.getBoundingClientRect().bottom ?? 0;
      const next = report.results
        .filter((r) => {
          const el = rowRefs.current.get(r.id);
          return el != null && el.getBoundingClientRect().bottom < line - 1;
        })
        .map((r) => r.id);
      setPastIds((prev) => (sameIds(prev, next) ? prev : next));
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [report]);

  if (error && !household) {
    return (
      <div className="shell">
        <p className="mast-aside">{error}</p>
      </div>
    );
  }
  if (!household) {
    return (
      <div className="shell">
        <p className="mast-aside">Opening the ledger…</p>
      </div>
    );
  }

  return (
    <div className="shell">
      <header className="mast">
        <div className="mast-brand">
          <img src="/tanuki-icon.png" alt="" width={56} height={56} />
          <div>
            <h1>
              <span>狸</span>Tanuki
            </h1>
            <p>Place the lump. Loan, offset, super, taxable. Side by side.</p>
          </div>
        </div>
        <div className="mast-right">
          <nav className="views" aria-label="View">
            <button
              type="button"
              className={view === "plans" ? "on" : ""}
              aria-pressed={view === "plans"}
              onClick={() => go("plans")}
            >
              Plans
            </button>
            <button
              type="button"
              className={view === "tracking" ? "on" : ""}
              aria-pressed={view === "tracking"}
              onClick={() => go("tracking")}
            >
              Tracking
            </button>
          </nav>
          <p className="mast-aside">
            FY{meta?.fy ?? "2026-27"} caps. This one decides where new money
            goes. Risu tracks what you already own.
          </p>
        </div>
      </header>

      {view === "tracking" ? (
        <Tracking
          household={household}
          openId={openTrackerId}
          onOpened={clearOpenTracker}
        />
      ) : (
        <>

      <div className="spread">
        <aside className="page page-left">
          <p className="kicker">
            <Tip text="Loan, incomes, super as they stand. Change a number and the ranking reruns. Save writes it to the local database.">
              Household
            </Tip>
          </p>
          <HouseholdForm
            household={household}
            onChange={setHousehold}
            onSave={async () => {
              setStatus("Saving…");
              const saved = await saveHousehold(household);
              setHousehold(saved);
              setStatus("Saved");
            }}
            status={status}
          />
        </aside>
        <main className="page page-right">
          <div className="lives-sticky">
            <p className="kicker" ref={kickerRef}>
              <Tip text="Each row is a different way to place the whole lump. Click one for the graph and the numbers. Ranked by If sold, which is net wealth after CGT if you sold the taxable shares at the horizon.">
                Lives the money could live
              </Tip>
            </p>
            {report && pastIds.length > 0 ? (
              <div className="strat-chips" aria-label="Scrolled-past strategies">
                {pastIds.map((id) => {
                  const i = report.results.findIndex((r) => r.id === id);
                  const r = report.results[i];
                  if (!r) return null;
                  return (
                    <button
                      key={id}
                      type="button"
                      className={`${id === selectedId ? "on" : ""} ${i === 0 ? "best" : ""}`}
                      title={r.label}
                      aria-label={`${i + 1}, ${r.label}`}
                      onClick={() => setSelectedId(id)}
                    >
                      {i + 1}
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>
          {error ? <p className="warn-list">{error}</p> : null}
          {report ? (
            <Ledger
              results={report.results}
              selectedId={selectedId}
              onSelect={setSelectedId}
              registerRow={registerRow}
            />
          ) : (
            <p className="status">Waiting on the first run…</p>
          )}
          {selected ? (
            <ChartPanel
              selected={selected}
              baseline={
                report?.results.find((r) => r.id === "offset") ?? null
              }
              savings={
                report?.results.find((r) => r.id === "savings") ?? null
              }
              savingsRate={household.assumptions.savingsRate ?? 0.045}
            />
          ) : null}
          {selected ? (
            <Detail
              selected={selected}
              household={household}
              onTracked={(id) => {
                setOpenTrackerId(id);
                go("tracking");
              }}
            />
          ) : null}
        </main>
      </div>

      <Mixer
        household={household}
        mix={mix}
        mixSum={mixSum}
        onChange={setMix}
      />

      {meta ? <Explainers items={meta.explainers} /> : null}
        </>
      )}
      <p className="foot">
        {report?.disclaimer ??
          "Estimates only. Not financial, tax, or investment advice."}
      </p>
    </div>
  );
}

function sameIds(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

function ccRoom(person: Person, cap: number): number {
  const committed =
    Math.max(0, person.employerSgThisFy) +
    Math.max(0, person.extraConcessionalThisFy);
  const fromCap =
    cap + Math.max(0, person.unusedConcessionalCarryForward) - committed;
  return Math.max(0, Math.min(fromCap, Math.max(0, person.taxableIncome)));
}

function mixWithLeftover(mix: Allocation, lump: number): Allocation | undefined {
  const clean: Allocation = {};
  for (const [k, v] of Object.entries(mix)) {
    if (v && v > 0) clean[k] = v;
  }
  if (!Object.keys(clean).length) return undefined;
  const sum = Object.values(clean).reduce((s, n) => s + n, 0);
  const left = lump - sum;
  if (left > 0.5) clean.offset = (clean.offset ?? 0) + left;
  return clean;
}

function HouseholdForm({
  household,
  onChange,
  onSave,
  status,
}: {
  household: Household;
  onChange: (h: Household) => void;
  onSave: () => void;
  status: string;
}) {
  const h = household;
  const set = (patch: Partial<Household>) => onChange({ ...h, ...patch });
  const setYou = (patch: Partial<Person>) =>
    set({ you: { ...h.you, ...patch } });
  const setSpouse = (patch: Partial<Person>) =>
    set({ spouse: { ...h.spouse, ...patch } });
  const setLoan = (patch: Partial<Household["loan"]>) =>
    set({ loan: { ...h.loan, ...patch } });
  const setA = (patch: Partial<Household["assumptions"]>) =>
    set({ assumptions: { ...h.assumptions, ...patch } });
  const setGrowth = (patch: Partial<Household["assumptions"]["growthAsset"]>) =>
    setA({ growthAsset: { ...h.assumptions.growthAsset, ...patch } });
  const setIncome = (patch: Partial<Household["assumptions"]["incomeAsset"]>) =>
    setA({ incomeAsset: { ...h.assumptions.incomeAsset, ...patch } });

  return (
    <>
      <div className="hero-lump">
        <label htmlFor="lump">
          <Tip text="The cash you are placing. Inheritance, bonus, sale proceeds. Getting it is not extra taxable income.">
            Lump to place
          </Tip>
        </label>
        <NumInput
          id="lump"
          value={h.lumpSum}
          onChange={(n) => set({ lumpSum: n })}
        />
      </div>
      <div className="grid-2">
        <Field
          label="Horizon (years)"
          tip="How far the comparison runs. Every scenario is measured this many years from the start date."
        >
          <NumInput
            value={h.assumptions.horizonYears}
            onChange={(n) => setA({ horizonYears: n })}
          />
        </Field>
        <Field
          label="Start"
          tip="When the lump is placed. If that's before 1 Jul 2027, gain up to that day can still get the old 50% CGT discount."
        >
          <input
            type="date"
            value={h.assumptions.startDate}
            onChange={(e) => setA({ startDate: e.target.value })}
          />
        </Field>
        <Field
          label="Income growth % p.a."
          tip="Grows taxable income each 1 July for the tax scale. Employer SG and extra concessional grow at the same rate and keep going into super, after 15%. A recorded pay change resets the base; growth carries on from it."
        >
          <NumInput
            value={(h.assumptions.incomeGrowthRate ?? 0) * 100}
            digits={1}
            onChange={(n) => setA({ incomeGrowthRate: n / 100 })}
          />
        </Field>
      </div>

      <div className="section">
        <h3>
          <Tip text="Last-dollar rate is PIT on the top slice of taxable income plus Medicare. Extra income and deductions use the FY2026-27 scale, not a flat top rate. Tax-cut room is the concessional cap minus employer SG and extra concessional already going in this year.">
            You, {pct(lastDollarPit(h.you.taxableIncome) + h.you.medicareLevy, 0)}{" "}
            last dollar.{" "}
            {money(ccRoom(h.you, h.assumptions.concessionalCap))} tax-cut room
          </Tip>
        </h3>
        <PersonFields person={h.you} onChange={setYou} />
        <LaterLeasesEditor
          person={h.you}
          onChange={(laterLeases) => setYou({ laterLeases })}
        />
        <PayEventsEditor
          person={h.you}
          onChange={(payEvents) => setYou({ payEvents })}
        />
      </div>
      <div className="section">
        <h3>
          <Tip text="Last-dollar rate is PIT on the top slice of their taxable income plus Medicare. Extra income and deductions use the FY2026-27 scale. Tax-cut room is the concessional cap minus employer SG and extra concessional already going in this year.">
            Spouse,{" "}
            {pct(
              lastDollarPit(h.spouse.taxableIncome) + h.spouse.medicareLevy,
              0,
            )}{" "}
            last dollar.{" "}
            {money(ccRoom(h.spouse, h.assumptions.concessionalCap))} tax-cut
            room
          </Tip>
        </h3>
        <PersonFields person={h.spouse} onChange={setSpouse} />
        <LaterLeasesEditor
          person={h.spouse}
          onChange={(laterLeases) => setSpouse({ laterLeases })}
        />
        <PayEventsEditor
          person={h.spouse}
          onChange={(payEvents) => setSpouse({ payEvents })}
        />
      </div>

      <div className="section">
        <h3>
          <Tip text="The owner-occupier home loan. Interest on this slice is not deductible. Offset cash cuts the interest without paying the loan down.">
            Home loan
          </Tip>
        </h3>
        <div className="grid-2">
          <Field
            label="Balance"
            tip="What you still owe on the home loan today, before placing the lump."
          >
            <NumInput
              value={h.loan.balance}
              onChange={(n) => setLoan({ balance: n })}
            />
          </Field>
          <Field
            label="Offset"
            tip="Cash already in the offset account. It reduces interest as if the loan were smaller, and stays spendable."
          >
            <NumInput
              value={h.loan.offset}
              onChange={(n) => setLoan({ offset: n })}
            />
          </Field>
          <Field
            label="Of which, leave uninvested"
            tip="Cash already in the offset that you want left sitting there. It still cuts home-loan interest, it still counts in your wealth, and the plan never puts it into shares."
          >
            <NumInput
              value={h.loan.restrictedOffset ?? 0}
              onChange={(n) => setLoan({ restrictedOffset: n })}
            />
          </Field>
          <Field
            label="Rate (%)"
            tip="Home-loan interest rate. A dollar in the offset saves this rate, and that saving isn't taxed."
          >
            <NumInput
              value={h.loan.annualRate * 100}
              digits={2}
              onChange={(n) => setLoan({ annualRate: n / 100 })}
            />
          </Field>
          <Field
            label="Years left"
            tip="Years left on the loan. Used to size the principal-and-interest payment from salary each month."
          >
            <NumInput
              value={h.loan.remainingYears}
              onChange={(n) => setLoan({ remainingYears: n })}
            />
          </Field>
        </div>
        <label className="check">
          <input
            type="checkbox"
            checked={h.loan.interestOnly}
            onChange={(e) => setLoan({ interestOnly: e.target.checked })}
          />
          <Tip text="Tick if you are not paying down principal each month. Unticked means a principal-and-interest payment sized from balance and years left.">
            Interest-only home loan
          </Tip>
        </label>
        <RateEventsEditor
          events={h.loan.rateEvents}
          currentRate={h.loan.annualRate}
          onChange={(rateEvents) => setLoan({ rateEvents })}
        />
      </div>

      <div className="section">
        <h3>
          <Tip text="The lump itself is placed by the strategy you pick in the list. These settings only decide what happens to extra cash after that. Offset builds up to whichever is bigger — enough to fully cover the home loan (so you stop paying home-loan interest), or the cash you leave uninvested. Only once it's past that does the excess get invested. The split itself is not offset.">
            After the lump: ongoing cash
          </Tip>
        </h3>
        <label className="check">
          <input
            type="checkbox"
            checked={h.assumptions.sweepIdleOffset !== false}
            onChange={(e) => setA({ sweepIdleOffset: e.target.checked })}
          />
          <Tip text="Each month, offset above the home loan balance (or the cash you leave uninvested, whichever is bigger) buys growth shares in your spouse's name. Unlevered. Turn this off to leave the cash sitting in the offset instead.">
            Put cash above loan parity to work
          </Tip>
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={h.assumptions.offsetCoversInvestmentLoan === true}
            onChange={(e) => setA({ offsetCoversInvestmentLoan: e.target.checked })}
          />
          <Tip text="Your lender links the offset to the investment split too. Offset cash left over after the home loan is fully covered then cuts the investment loan's interest. The interest, and the deduction on it, shrink together, so it's worth about the loan rate times (1 minus your tax rate) after tax. Leave off if your offset only works on the home loan.">
            Offset also covers the investment loan
          </Tip>
        </label>
        <Field
          label="Cash above parity goes to"
          tip="Only covers cash after the lump is placed: your monthly surplus and any offset above the home loan balance (or your cash buffer, if bigger). Your starting offset below that is never touched, and the lump goes wherever the strategy sends it. Shares: buys unlevered shares in your spouse's name. Debt recycle: new surplus above that floor is paid onto the home loan and redrawn as investment loan buying shares in your name, until the home loan is gone. This is leverage, so it only pays if the shares beat your after-tax investment loan rate. Repay investment loan: pays down the investment loan first (a guaranteed saving), then buys shares."
        >
          <select
            value={h.assumptions.idleOffsetUse ?? "shares"}
            disabled={h.assumptions.sweepIdleOffset === false}
            onChange={(e) =>
              setA({ idleOffsetUse: e.target.value as typeof h.assumptions.idleOffsetUse })
            }
          >
            <option value="shares">Shares in spouse's name</option>
            <option value="recycle">Debt-recycled shares in your name (new surplus only)</option>
            <option value="repay_investment">Repay investment loan, then shares</option>
          </select>
        </Field>
        <Field
          label="Living expenses, per month"
          tip="Everything else — food, bills, kids, fun — not otherwise modelled. Comes out of the cash pool every month, along with the loan repayments and the investment-loan interest."
        >
          <NumInput
            value={h.assumptions.monthlyExpenses}
            onChange={(n) => setA({ monthlyExpenses: n })}
          />
        </Field>
        <Field
          label="Expense inflation % p.a."
          tip="How fast living expenses and the holiday fund rise, stepped once a plan year like income growth. At 0 they stay the same dollar amount for the whole horizon — which flatters the result if your pay is growing."
        >
          <NumInput
            value={(h.assumptions.expenseInflationRate ?? 0) * 100}
            digits={1}
            onChange={(n) => setA({ expenseInflationRate: n / 100 })}
          />
        </Field>
        <Field
          label="Holiday fund, per year"
          tip="A lump discretionary cost — a holiday — taken out of the cash pool once a year, on top of monthly living expenses. It's saved for in advance — a twelfth is held back from investing each month — so the trip spends money set aside for it rather than eating into your minimum cash. Anything the pool can't cover on the day comes out of the offset, exactly like spending from your everyday account."
        >
          <NumInput
            value={h.assumptions.annualHolidaySpend}
            onChange={(n) => setA({ annualHolidaySpend: n })}
          />
        </Field>
        <Field
          label="Holiday month"
          tip="Which calendar month the holiday fund comes out, every year, whenever the plan starts. Note the year-by-year rows show each year's last month, so picking December means every year row is a just-spent snapshot with the offset at its lowest."
        >
          <select
            value={h.assumptions.holidayMonth}
            onChange={(e) => setA({ holidayMonth: Number(e.target.value) })}
          >
            {MONTH_NAMES.map((name, i) => (
              <option key={name} value={i + 1}>
                {name}
              </option>
            ))}
          </select>
        </Field>
        <Field
          label="Holiday fund sits"
          tip="On top: the offset carries parity with your loan plus whatever you've saved so far, so the trip spends its own money and investing never pauses. Inside: while a big loan is outstanding your offset already is the holiday fund, so the money stays invested and the trip is made good out of the months after it — a bit better off, but you'll see months with nothing invested."
        >
          <select
            value={h.assumptions.holidayFundOnTop ? "top" : "inside"}
            onChange={(e) =>
              setA({ holidayFundOnTop: e.target.value === "top" })
            }
          >
            <option value="top">On top of the offset</option>
            <option value="inside">Inside the offset</option>
          </select>
        </Field>
        <Field
          label="Minimum cash to keep"
          tip="Cash you always want on hand for sudden things. It stays in the offset — still cutting your loan interest — but the plan won't invest it. Sits on top of the cash you leave uninvested, and on top of whatever is currently saved toward the next holiday, so a holiday doesn't eat into it."
        >
          <NumInput
            value={h.assumptions.minimumCash}
            onChange={(n) => setA({ minimumCash: n })}
          />
        </Field>
        <label className="check">
          <input
            type="checkbox"
            checked={h.assumptions.pooledIncome !== false}
            onChange={(e) => setA({ pooledIncome: e.target.checked })}
          />
          <Tip text="On: spouse's after-tax pay counts toward the shared budget above (loan repayments, living expenses, the offset contribution). Off: only your own pay does — for households pooling this lump but not day-to-day income.">
            Spouse's pay counts toward the shared budget
          </Tip>
        </label>
      </div>

      <details className="assumptions">
        <summary>
          <Tip text="These are not forecasts. They are the return and inflation knobs the ranking uses so you can see which strategy wins if the world looks like this.">
            Return and tax assumptions
          </Tip>
        </summary>
        <div className="grid-2" style={{ marginTop: "0.6rem" }}>
          <Field
            label="Growth, capital % p.a."
            tip="Assumed share-price growth for the growth shares, per year, before fees. Not a forecast."
          >
            <NumInput
              value={h.assumptions.growthAsset.growthRate * 100}
              digits={1}
              onChange={(n) => setGrowth({ growthRate: n / 100 })}
            />
          </Field>
          <Field
            label="Growth, yield % p.a."
            tip="Assumed dividends from the growth shares. Taxed each year even if reinvested."
          >
            <NumInput
              value={h.assumptions.growthAsset.yieldRate * 100}
              digits={1}
              onChange={(n) => setGrowth({ yieldRate: n / 100 })}
            />
          </Field>
          <Field
            label="Income, capital % p.a."
            tip="Assumed share-price growth of the high-yield shares. Usually lower than the growth shares."
          >
            <NumInput
              value={h.assumptions.incomeAsset.growthRate * 100}
              digits={1}
              onChange={(n) => setIncome({ growthRate: n / 100 })}
            />
          </Field>
          <Field
            label="Income, yield % p.a."
            tip="Assumed dividends from the high-yield shares. Taxed at the holder's rate. Franking is applied."
          >
            <NumInput
              value={h.assumptions.incomeAsset.yieldRate * 100}
              digits={1}
              onChange={(n) => setIncome({ yieldRate: n / 100 })}
            />
          </Field>
          <Field
            label="Distributions per year"
            tip="How often the funds actually pay out. Most ETFs are quarterly, so nine months of the year nothing arrives and three months bring a lump. Yield accrues every month either way — this only changes when it lands, which matters for reading a month-by-month plan, not for the horizon numbers."
          >
            <select
              value={h.assumptions.growthAsset.distributionsPerYear}
              onChange={(e) => {
                const n = Number(e.target.value);
                setGrowth({ distributionsPerYear: n });
                setIncome({ distributionsPerYear: n });
              }}
            >
              <option value={12}>Monthly</option>
              <option value={4}>Quarterly</option>
              <option value={2}>Half-yearly</option>
              <option value={1}>Yearly</option>
            </select>
          </Field>
          <Field
            label="Reinvest distributions"
            tip="On: distributions buy more of the same fund (a DRP), so nothing lands in your offset and the parcel is dated when it was bought, for CGT. Off: they arrive as cash. Either way the ATO taxes them as income in the year they're paid — a DRP defers no tax, so the July settlement is the same."
          >
            <select
              value={h.assumptions.growthAsset.reinvestDividends ? "drp" : "cash"}
              onChange={(e) => {
                const drp = e.target.value === "drp";
                setGrowth({ reinvestDividends: drp });
                setIncome({ reinvestDividends: drp });
              }}
            >
              <option value="drp">Reinvest (DRP)</option>
              <option value="cash">Take as cash</option>
            </select>
          </Field>
          <Field
            label="Super return % p.a., before 15%"
            tip="Assumed super return before the fund's 15% earnings tax. The model then takes 15% off this whole return."
          >
            <NumInput
              value={h.assumptions.superReturnRate * 100}
              digits={1}
              onChange={(n) => setA({ superReturnRate: n / 100 })}
            />
          </Field>
          <Field
            label="CPI for CGT indexation %"
            tip="Inflation used to lift the cost base of taxable shares after 1 Jul 2027. You are only taxed on gains above this."
          >
            <NumInput
              value={h.assumptions.inflationRate * 100}
              digits={1}
              onChange={(n) => setA({ inflationRate: n / 100 })}
            />
          </Field>
          <Field
            label="Savings account rate %"
            tip="What the bank pays on the savings-account comparison, before tax. Interest is taxed each year in the lower-rate name. The balance does not reduce the home loan. Change it to match the account. It is not a live rate."
          >
            <NumInput
              value={(h.assumptions.savingsRate ?? 0.045) * 100}
              digits={2}
              onChange={(n) => setA({ savingsRate: n / 100 })}
            />
          </Field>
          <Field
            label="Investment-loan rate %"
            tip="Interest rate on a debt-recycled investment loan. Leave blank to use the home-loan rate."
          >
            <NumInput
              value={
                h.assumptions.investmentLoanRate == null
                  ? undefined
                  : h.assumptions.investmentLoanRate * 100
              }
              digits={2}
              onChange={(n) => setA({ investmentLoanRate: n / 100 })}
              onClear={() => setA({ investmentLoanRate: null })}
            />
          </Field>
        </div>
        <label className="check">
          <input
            type="checkbox"
            checked={h.assumptions.useNccBringForward}
            onChange={(e) => setA({ useNccBringForward: e.target.checked })}
          />
          <Tip text="If total super is under the threshold, you can pull up to three years of after-tax cap into this year.">
            Use NCC bring-forward if total super allows
          </Tip>
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={h.assumptions.refundsToOffset}
            onChange={(e) => setA({ refundsToOffset: e.target.checked })}
          />
          <Tip text="Tax saved from deductible super, and net tax on investments, goes into the offset so it keeps cutting home-loan interest.">
            Park tax refunds and net tax in the offset
          </Tip>
        </label>
      </details>

      <div className="actions">
        <button type="button" onClick={() => void onSave()}>
          Save household
        </button>
      </div>
      <p className="status">{status}</p>
    </>
  );
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function PayEventsEditor({
  person,
  onChange,
}: {
  person: Person;
  onChange: (events: PayEvent[]) => void;
}) {
  const list = person.payEvents ?? [];
  const set = (i: number, patch: Partial<PayEvent>) =>
    onChange(list.map((e, j) => (j === i ? { ...e, ...patch } : e)));
  return (
    <div className="events">
      <p className="events-head">
        <Tip text="Real pay changes, each dated. From that date the new taxable income sets the tax scale and, with salary, employer SG. Income growth keeps compounding from it each 1 July. Leave salary blank to scale SG by the same ratio as taxable income.">
          Pay changes
        </Tip>
      </p>
      {list.length ? (
        <div className="event-grid pay">
          <span>From</span>
          <span>Taxable income</span>
          <span>Salary</span>
          <span />
          {list.map((e, i) => (
            <Fragment key={i}>
              <input
                type="date"
                aria-label="Pay change from"
                value={e.from}
                onChange={(ev) => set(i, { from: ev.target.value })}
              />
              <NumInput value={e.taxableIncome} onChange={(n) => set(i, { taxableIncome: n })} />
              <NumInput
                value={e.salary}
                onChange={(n) => set(i, { salary: n })}
                onClear={() => set(i, { salary: undefined })}
              />
              <button
                type="button"
                className="event-x"
                aria-label="Remove pay change"
                onClick={() => onChange(list.filter((_, j) => j !== i))}
              >
                ×
              </button>
            </Fragment>
          ))}
        </div>
      ) : null}
      <button
        type="button"
        className="event-add"
        onClick={() =>
          onChange([...list, { from: todayIso(), taxableIncome: person.taxableIncome }])
        }
      >
        + Add a pay change
      </button>
    </div>
  );
}

function LaterLeasesEditor({
  person,
  onChange,
}: {
  person: Person;
  onChange: (leases: LaterLease[]) => void;
}) {
  const list = person.laterLeases ?? [];
  const set = (i: number, patch: Partial<LaterLease>) =>
    onChange(list.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const addDefault = (): LaterLease => {
    // Straight after the current lease, same payment, a typical 3-year term.
    const from = person.novatedLeaseEndDate || todayIso();
    const y = Number(from.slice(0, 4)) + 3;
    return {
      from,
      to: `${y}${from.slice(4)}`,
      fortnightly: person.novatedLeaseFortnightly || 0,
    };
  };
  return (
    <div className="events">
      <p className="events-head">
        <Tip text="A novated lease that starts later — the next car, say. While it runs, its payment comes out before tax, so taxable income drops by it (the reverse of the current lease ending). Trackers pick these up in their re-forecast, like pay changes.">
          Next novated leases
        </Tip>
      </p>
      {list.length ? (
        <div className="event-grid lease">
          <span>Starts</span>
          <span>Ends</span>
          {list.map((l, i) => (
            <Fragment key={i}>
              <input
                type="date"
                aria-label="Lease starts"
                value={l.from}
                onChange={(ev) => set(i, { from: ev.target.value })}
              />
              <input
                type="date"
                aria-label="Lease ends"
                value={l.to}
                onChange={(ev) => set(i, { to: ev.target.value })}
              />
              <div className="lease-amount">
                <NumInput value={l.fortnightly} onChange={(n) => set(i, { fortnightly: n })} />
                <span>per fortnight, before tax</span>
                <button
                  type="button"
                  className="event-x"
                  aria-label="Remove lease"
                  onClick={() => onChange(list.filter((_, j) => j !== i))}
                >
                  ×
                </button>
              </div>
            </Fragment>
          ))}
        </div>
      ) : null}
      <button type="button" className="event-add" onClick={() => onChange([...list, addDefault()])}>
        + Add a lease
      </button>
    </div>
  );
}

function RateEventsEditor({
  events,
  currentRate,
  onChange,
}: {
  events: RateEvent[] | undefined;
  currentRate: number;
  onChange: (events: RateEvent[]) => void;
}) {
  const list = events ?? [];
  const set = (i: number, patch: Partial<RateEvent>) =>
    onChange(list.map((e, j) => (j === i ? { ...e, ...patch } : e)));
  return (
    <div className="events">
      <p className="events-head">
        <Tip text="Dated rate changes. Rate (%) above is the rate before the first one. The P&I payment is recalculated over the years left each time, like a bank would. The investment loan follows too unless it has its own rate.">
          Rate changes
        </Tip>
      </p>
      {list.length ? (
        <div className="event-grid rate">
          <span>From</span>
          <span>Rate %</span>
          <span />
          {list.map((e, i) => (
            <Fragment key={i}>
              <input
                type="date"
                aria-label="Rate change from"
                value={e.from}
                onChange={(ev) => set(i, { from: ev.target.value })}
              />
              <NumInput
                value={e.annualRate * 100}
                digits={2}
                onChange={(n) => set(i, { annualRate: n / 100 })}
              />
              <button
                type="button"
                className="event-x"
                aria-label="Remove rate change"
                onClick={() => onChange(list.filter((_, j) => j !== i))}
              >
                ×
              </button>
            </Fragment>
          ))}
        </div>
      ) : null}
      <button
        type="button"
        className="event-add"
        onClick={() =>
          onChange([...list, { from: todayIso(), annualRate: list.at(-1)?.annualRate ?? currentRate }])
        }
      >
        + Add a rate change
      </button>
    </div>
  );
}

function PersonFields({
  person,
  onChange,
}: {
  person: Person;
  onChange: (p: Partial<Person>) => void;
}) {
  const setContribution = (patch: Partial<Person>) => {
    const next = { ...person, ...patch };
    onChange({
      ...patch,
      employerSgThisFy: annualSg(next.salary, next.sgRatePercent),
      extraConcessionalThisFy: annualFromFortnightly(
        next.extraConcessionalFortnightly,
      ),
    });
  };
  const fortnightlySalary = person.salary / 26;
  const extraAsPctOfSalary =
    fortnightlySalary > 0
      ? ` (${pct(person.extraConcessionalFortnightly / fortnightlySalary, 1)} of salary)`
      : "";
  return (
    <div className="grid-2">
      <Field
        label="Taxable income"
        tip="This year's taxable income. Extra income and deductions walk the FY2026-27 brackets from this number. Also caps a deductible super contribution, and Division 293."
      >
        <NumInput
          value={person.taxableIncome}
          onChange={(n) =>
            onChange({ taxableIncome: n, marginalRate: lastDollarPit(n) })
          }
        />
      </Field>
      <Field
        label="Last-dollar PIT %"
        tip="From the FY2026-27 scale on taxable income. Not a flat rate. Medicare is added on top."
      >
        <input
          readOnly
          value={(lastDollarPit(person.taxableIncome) * 100).toFixed(0)}
        />
      </Field>
      <Field
        label="Medicare %"
        tip="Medicare levy, usually 2. Added to the marginal rate for the combined rate used on extra income and CGT."
      >
        <NumInput
          value={person.medicareLevy * 100}
          digits={0}
          onChange={(n) => onChange({ medicareLevy: n / 100 })}
        />
      </Field>
      <Field
        label="Super balance"
        tip="Total super last 30 June. At or above the transfer-balance-linked limit, after-tax contributions are $0."
      >
        <NumInput
          value={person.superBalance}
          onChange={(n) => onChange({ superBalance: n })}
        />
      </Field>
      <Field
        label="Annual salary (OTE)"
        tip="Gross salary before tax and before any salary sacrifice — what Super Guarantee is calculated on. Sole traders usually leave this at 0 and use Employer SG % as 0 too."
      >
        <NumInput
          value={person.salary}
          onChange={(n) => setContribution({ salary: n })}
        />
      </Field>
      <Field
        label="Employer SG %"
        tip="Super Guarantee rate. 12% is the legislated minimum from 1 Jul 2025 — raise it only if your employer pays above the minimum."
      >
        <NumInput
          value={person.sgRatePercent}
          digits={1}
          onChange={(n) => setContribution({ sgRatePercent: n })}
        />
      </Field>
      <Field
        label="= Employer SG this FY"
        tip="Salary × SG %. Full year of Super Guarantee the employer will pay, even if none of the lump goes into super."
      >
        <input readOnly value={money(person.employerSgThisFy)} />
      </Field>
      <Field
        label={`Extra concessional, per fortnight${extraAsPctOfSalary}`}
        tip="Salary sacrifice or personal deductible contribution already coming out each pay, before tax — not the lump. A sole trader puts what they already pay themselves here, divided by 26. The percentage is this amount over your fortnightly salary, set above."
      >
        <NumInput
          value={person.extraConcessionalFortnightly}
          onChange={(n) => setContribution({ extraConcessionalFortnightly: n })}
        />
      </Field>
      <Field
        label="= Extra concessional this FY"
        tip="Fortnightly amount × 26 pay cycles."
      >
        <input readOnly value={money(person.extraConcessionalThisFy)} />
      </Field>
      <Field
        label="Unused CC carry-forward"
        tip="Unused concessional cap from earlier years you can still use. Added to this year's remaining cap."
      >
        <NumInput
          value={person.unusedConcessionalCarryForward}
          onChange={(n) => onChange({ unusedConcessionalCarryForward: n })}
        />
      </Field>
      <Field
        label="Age"
        tip="Used for contribution age limits. After-tax contributions stop at 75 in this model."
      >
        <NumInput
          value={person.age}
          onChange={(n) => onChange({ age: n })}
        />
      </Field>
      <Field
        label="Novated lease, per fortnight"
        tip="Pre-tax novated lease deduction — already reflected in taxable income above, same as salary sacrifice. 0 if you don't have one."
      >
        <NumInput
          value={person.novatedLeaseFortnightly}
          onChange={(n) => onChange({ novatedLeaseFortnightly: n })}
        />
      </Field>
      <Field
        label="Lease ends on"
        tip="The lease's end date. Unlike super salary sacrifice, a lease ends — once it does, this amount stops being deducted and taxable income effectively rises back up. A fixed date, so it doesn't need updating every month."
      >
        <input
          type="date"
          value={person.novatedLeaseEndDate}
          onChange={(e) => onChange({ novatedLeaseEndDate: e.target.value })}
        />
      </Field>
    </div>
  );
}

function Ledger({
  results,
  selectedId,
  onSelect,
  registerRow,
}: {
  results: ScenarioResult[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  registerRow: (id: string, el: HTMLTableRowElement | null) => void;
}) {
  return (
    <div className="ledger-scroll">
    <table className="ledger">
      <thead>
        <tr>
          <th></th>
          <th>
            <Tip text="A full placement of the lump. Click a row to see its graph and the numbers below.">
              Scenario
            </Tip>
          </th>
          <th style={{ textAlign: "right" }}>
            <Tip text="Household net wealth at the horizon without selling the shares. Super, taxable shares, savings, offset, and cash, minus all loans. House value is left out because it is the same in every row.">
              If held
            </Tip>
          </th>
          <th style={{ textAlign: "right" }}>
            <Tip text="Same as If held, but after paying CGT as if you sold the taxable shares on the last day. Super is not sold. This is how the list is ranked.">
              If sold
            </Tip>
          </th>
          <th style={{ textAlign: "right" }}>
            <Tip text="What you could spend without touching super. Shares, savings, offset, and cash, minus loans. Negative means those liquid bits are still less than the debt.">
              Accessible
            </Tip>
          </th>
        </tr>
      </thead>
      <tbody>
        {results.map((r, i) => (
          <tr
            key={r.id}
            ref={(el) => registerRow(r.id, el)}
            className={`${r.id === selectedId ? "selected" : ""} ${i === 0 ? "winner" : ""}`}
            onClick={() => onSelect(r.id)}
          >
            <td className="rank">{i + 1}</td>
            <td>
              <span className="label">
                {r.label}
                {i === 0 ? (
                  <Tip text="Highest If sold figure in this ranking. Not advice. Just the top row under these assumptions.">
                    <span className="hanko">BEST</span>
                  </Tip>
                ) : null}
              </span>
              <span className="put">{putLine(r.appliedAllocation)}</span>
            </td>
            <td className="num">{money(r.netWealth)}</td>
            <td className="num">{money(r.netIfLiquidated)}</td>
            <td className="num">{money(r.accessible)}</td>
          </tr>
        ))}
      </tbody>
    </table>
    </div>
  );
}

type ChartPoint = {
  when: string;
  netWealth: number;
  superBal: number;
  investBal: number;
  offsetBal: number;
  savingsBal: number;
  homeBal: number;
  invBal: number;
  lockedBal: number;
  offsetBaseline: number | null;
  savingsBaseline: number | null;
};

function versusThis(here: number, there: number): string {
  const gap = there - here;
  if (Math.abs(gap) < 1) return "about the same";
  return gap > 0 ? `${money(gap)} more than this` : `${money(-gap)} less than this`;
}

function ChartTip({
  active,
  payload,
  strategy,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: ChartPoint }>;
  strategy: string;
}) {
  const row = payload?.[0]?.payload;
  if (!active || !row) return null;

  const holds: { label: string; color: string; value: number; note?: string }[] = [
    { label: "Super", color: "#243868", value: row.superBal },
    { label: "Investments", color: "#b8892d", value: row.investBal },
    {
      label: "Offset",
      color: "#1f6b4a",
      value: row.offsetBal,
      note: row.lockedBal > 1 ? `${money(row.lockedBal)} of this stays uninvested` : undefined,
    },
    { label: "Savings account", color: "#3d7ec4", value: row.savingsBal },
  ].filter((item) => item.value > 1);

  const owes = [
    { label: "Home loan", color: "#a13d2f", value: row.homeBal },
    { label: "Investment loan", color: "#c2703d", value: row.invBal },
    { label: "Offset overdrawn", color: "#1f6b4a", value: row.offsetBal < -1 ? -row.offsetBal : 0 },
  ].filter((item) => item.value > 1);

  const compared = [
    row.offsetBaseline == null
      ? null
      : { label: "Park in offset", color: "#5c6b66", value: row.offsetBaseline },
    row.savingsBaseline == null
      ? null
      : { label: "Left in savings", color: "#1d4e89", value: row.savingsBaseline },
  ].filter((item) => item != null);

  return (
    <div className="chart-tip">
      <p className="chart-tip-when">{row.when === "Now" ? "Now" : `End of ${row.when}`}</p>
      <p className="chart-tip-strategy">{strategy}</p>
      <div className="chart-tip-net">
        <span>Net wealth</span>
        <b>{money(row.netWealth)}</b>
      </div>
      {holds.length ? (
        <>
          <p className="chart-tip-group">Holds</p>
          <ul>
            {holds.map((item) => (
              <li key={item.label} className={item.note ? "cmp" : undefined}>
                <i className="swatch" style={{ background: item.color }} />
                <span>{item.label}</span>
                <b>{money(item.value)}</b>
                {item.note ? <span className="delta">{item.note}</span> : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {owes.length ? (
        <>
          <p className="chart-tip-group">Owes</p>
          <ul>
            {owes.map((item) => (
              <li key={item.label}>
                <i className="swatch" style={{ background: item.color }} />
                <span>{item.label}</span>
                <b>{money(item.value)}</b>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {compared.length ? (
        <>
          <p className="chart-tip-group">Compared with</p>
          <ul>
            {compared.map((item) => (
              <li key={item.label} className="cmp">
                <i className="swatch" style={{ background: item.color }} />
                <span>{item.label}</span>
                <b>{money(item.value)}</b>
                <span className="delta">{versusThis(row.netWealth, item.value)}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}

/** Same points as the year-by-year table: today, then the last month of each calendar year. */
function chartSnaps(result: ScenarioResult) {
  const restricted = result.years.find((y) => y.year === 0)?.restrictedOffset ?? 0;
  const snaps: {
    key: string;
    label: string;
    netWealth: number;
    superTotal: number;
    taxableTotal: number;
    offset: number;
    cash: number;
    savings: number;
    homeLoan: number;
    investmentLoan: number;
    restrictedOffset: number;
  }[] = [];
  const now = result.years.find((y) => y.year === 0);
  if (now) {
    snaps.push({
      key: "now",
      label: "Now",
      netWealth: now.netWealth,
      superTotal: now.superTotal,
      taxableTotal: now.taxableTotal,
      offset: now.offset,
      cash: now.cash,
      savings: now.savings ?? 0,
      homeLoan: now.homeLoan,
      investmentLoan: now.investmentLoan,
      restrictedOffset: now.restrictedOffset,
    });
  }
  for (const [cy, ms] of groupByCalendarYear(result.months)) {
    const last = ms[ms.length - 1]!;
    snaps.push({
      key: String(cy),
      label: String(cy),
      netWealth: last.netWealth,
      superTotal: last.superTotal,
      taxableTotal: last.taxableTotal,
      offset: last.offset,
      cash: last.cash,
      savings: last.savings ?? 0,
      homeLoan: last.homeLoan,
      investmentLoan: last.investmentLoan,
      restrictedOffset: restricted,
    });
  }
  return snaps;
}

function ChartPanel({
  selected,
  baseline,
  savings,
  savingsRate,
}: {
  selected: ScenarioResult;
  baseline: ScenarioResult | null;
  savings: ScenarioResult | null;
  savingsRate: number;
}) {
  const showOffset = baseline != null && baseline.id !== selected.id;
  const showSavings = savings != null && savings.id !== selected.id;
  const wrapRef = useRef<HTMLDivElement>(null);
  const [angled, setAngled] = useState(false);
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const apply = () => setAngled(el.clientWidth < 560);
    apply();
    const obs = new ResizeObserver(apply);
    obs.observe(el);
    return () => obs.disconnect();
  }, []);
  const chart = useMemo(() => {
    const base = showOffset && baseline ? new Map(chartSnaps(baseline).map((s) => [s.key, s.netWealth])) : null;
    const save = showSavings && savings ? new Map(chartSnaps(savings).map((s) => [s.key, s.netWealth])) : null;
    return chartSnaps(selected).map((s) => ({
      when: s.label,
      super: s.superTotal,
      investments: s.taxableTotal,
      offset: Math.max(0, s.offset + s.cash),
      savings: Math.max(0, s.savings),
      homeLoan: -Math.max(0, s.homeLoan),
      investmentLoan: -Math.max(0, s.investmentLoan),
      netWealth: s.netWealth,
      superBal: s.superTotal,
      investBal: s.taxableTotal,
      offsetBal: s.offset + s.cash,
      savingsBal: s.savings,
      homeBal: s.homeLoan,
      invBal: s.investmentLoan,
      lockedBal: s.restrictedOffset,
      offsetBaseline: base?.get(s.key) ?? null,
      savingsBaseline: save?.get(s.key) ?? null,
    }));
  }, [selected, baseline, savings, showOffset, showSavings]);
  const hasSavings = chart.some((c) => c.savings > 0);
  const note = [
    "Each year is the end of that calendar year, same as the year-by-year table.",
    showOffset ? "Grey dashes: the same life with the lump parked in the offset." : "",
    showSavings
      ? `Blue dashes: the same life with the lump left in a savings account at ${pct(savingsRate, 2)}, interest taxed in the lower-rate name.`
      : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <>
    <div className="chart-wrap" ref={wrapRef}>
      <ResponsiveContainer>
        <AreaChart data={chart} margin={{ top: 8, right: angled ? 12 : 24, left: angled ? 16 : 8, bottom: 0 }}>
          <CartesianGrid stroke="#b7c2bc" strokeDasharray="3 6" />
          <XAxis
            dataKey="when"
            tick={{ fill: "#5c6b66", fontSize: 11 }}
            interval={0}
            angle={angled ? -50 : 0}
            textAnchor={angled ? "end" : "middle"}
            height={angled ? 56 : 30}
          />
          <YAxis
            tickFormatter={(v: number) =>
              v >= 1_000_000
                ? `${(v / 1_000_000).toFixed(1)}m`
                : `${Math.round(v / 1000)}k`
            }
            tick={{ fill: "#5c6b66", fontSize: 12 }}
            width={48}
          />
          <Tooltip
            allowEscapeViewBox={{ x: false, y: true }}
            content={(props) => (
              <ChartTip
                active={props.active}
                payload={props.payload}
                strategy={selected.label}
              />
            )}
            contentStyle={{
              margin: 0,
              padding: 0,
              background: "transparent",
              border: "none",
              whiteSpace: "normal",
            }}
            wrapperStyle={{ zIndex: 20, pointerEvents: "none" }}
          />
          <Legend />
          <Area
            type="linear"
            stackId="assets"
            dataKey="super"
            name="Super"
            stroke="#243868"
            fill="#243868"
            fillOpacity={0.88}
            isAnimationActive={false}
          />
          <Area
            type="linear"
            stackId="assets"
            dataKey="investments"
            name="Investments"
            stroke="#b8892d"
            fill="#b8892d"
            fillOpacity={0.88}
            isAnimationActive={false}
          />
          <Area
            type="linear"
            stackId="assets"
            dataKey="offset"
            name="Offset (home loan)"
            stroke="#1f6b4a"
            fill="#1f6b4a"
            fillOpacity={0.8}
            isAnimationActive={false}
          />
          {hasSavings ? (
            <Area
              type="linear"
              stackId="assets"
              dataKey="savings"
              name="Savings account"
              stroke="#1d4e89"
              fill="#3d7ec4"
              fillOpacity={0.85}
              isAnimationActive={false}
            />
          ) : null}
          <Area
            type="linear"
            stackId="debt"
            dataKey="homeLoan"
            name="Home loan"
            stroke="#a13d2f"
            fill="#a13d2f"
            fillOpacity={0.55}
            isAnimationActive={false}
          />
          <Area
            type="linear"
            stackId="debt"
            dataKey="investmentLoan"
            name="Investment loan"
            stroke="#c2703d"
            fill="#c2703d"
            fillOpacity={0.55}
            isAnimationActive={false}
          />
          <Line
            type="linear"
            dataKey="netWealth"
            name="Net wealth"
            stroke="#141816"
            strokeWidth={2}
            dot={false}
            isAnimationActive={false}
          />
          {showOffset ? (
            <Line
              type="linear"
              dataKey="offsetBaseline"
              name={baseline?.label ?? "Park in offset"}
              stroke="#5c6b66"
              strokeWidth={1.5}
              strokeDasharray="4 4"
              dot={false}
              isAnimationActive={false}
            />
          ) : null}
          {showSavings ? (
            <Line
              type="linear"
              dataKey="savingsBaseline"
              name="Left in savings"
              stroke="#1d4e89"
              strokeWidth={2}
              strokeDasharray="6 4"
              dot={false}
              isAnimationActive={false}
            />
          ) : null}
        </AreaChart>
      </ResponsiveContainer>
    </div>
    {note ? <p className="chart-note">{note}</p> : null}
    </>
  );
}

const LUMP_BUCKETS: Record<
  string,
  { who: string; chip: string; what: string; tip: string }
> = {
  offset: {
    who: "Household",
    chip: "offset",
    what: "into the home-loan offset, still spendable",
    tip: "Cash against the mortgage. Cuts interest. You can still take it out.",
  },
  savings: {
    who: "Household",
    chip: "savings account",
    what: "into a bank savings account, still spendable",
    tip: "Earns the savings rate. Interest is taxed in the lower-rate name. It does not cut the home-loan interest.",
  },
  extra_repay: {
    who: "Household",
    chip: "pay down loan",
    what: "into the home loan, pays it down",
    tip: "The cash is gone. Same interest save as the offset, harder to undo.",
  },
  taxable_you_growth: {
    who: "You",
    chip: "your growth shares",
    what: "into growth shares in your name, outside super",
    tip: "Tax on dividends and a sale is at your high rate.",
  },
  taxable_you_income: {
    who: "You",
    chip: "your dividend shares",
    what: "into dividend shares in your name, outside super",
    tip: "Cash each year, taxed at your high rate.",
  },
  taxable_spouse_growth: {
    who: "Spouse",
    chip: "spouse growth shares",
    what: "into growth shares in your spouse's name, outside super",
    tip: "Tax at their lower rate. For tax, it is their money.",
  },
  taxable_spouse_income: {
    who: "Spouse",
    chip: "spouse dividend shares",
    what: "into dividend shares in your spouse's name, outside super",
    tip: "Cash each year, taxed at their lower rate.",
  },
  debt_recycle_you_growth: {
    who: "You",
    chip: "recycle → your growth shares",
    what: "onto the home loan, then redrawn to buy growth shares in your name",
    tip: "Pays down the home loan, then that amount is redrawn as an investment split in your name and used to buy growth shares. Offset is unchanged.",
  },
  debt_recycle_you_income: {
    who: "You",
    chip: "recycle → your dividend shares",
    what: "onto the home loan, then redrawn to buy dividend shares in your name",
    tip: "Same pay-down-then-redraw, but the shares pay cash each year.",
  },
  super_cc_you: {
    who: "You",
    chip: "your super, tax-cut",
    what: "into your super as a tax-cut contribution",
    tip: "Your account, not your spouse's. Shrinks this year's tax at your high rate. Super takes 15% of this amount. Locked until retirement.",
  },
  super_cc_spouse: {
    who: "Spouse",
    chip: "spouse super, tax-cut",
    what: "into your spouse's super as a tax-cut contribution",
    tip: "Their account. Tax refund is at their lower rate, so it saves less than doing this in your name.",
  },
  super_ncc_you: {
    who: "You",
    chip: "your super, after-tax",
    what: "into your super as after-tax money",
    tip: "Your account. No extra tax refund. Tax was already paid. Growth inside is taxed at 15%. Locked.",
  },
  super_ncc_spouse: {
    who: "Spouse",
    chip: "spouse super, after-tax",
    what: "into your spouse's super as after-tax money",
    tip: "Their account. Uses their yearly limit. Tax inside super is still 15%.",
  },
};

function allocationParts(
  a: Record<string, number>,
): { id: string; amount: number }[] {
  return Object.entries(a)
    .filter(([, n]) => n != null && n > 0.5)
    .map(([id, amount]) => ({ id, amount }))
    .sort((x, y) => y.amount - x.amount);
}

function moneyShort(n: number): string {
  if (n >= 1000) {
    const k = n / 1000;
    return `$${k >= 100 || k % 1 === 0 ? k.toFixed(0) : k.toFixed(1)}k`;
  }
  return money(n);
}

function putLine(a: Record<string, number>): string {
  const parts = allocationParts(a);
  if (!parts.length) return "";
  return parts
    .map((p) => `${moneyShort(p.amount)} ${LUMP_BUCKETS[p.id]?.chip ?? p.id}`)
    .join("  ·  ");
}

const EXECUTION_TIP: Partial<Record<string, string>> = {
  offset:
    "A transfer into your existing offset account — usually lands same-day.",
  savings:
    "Leave it in a savings account in the lower-rate name. It earns interest, and that interest is taxed. It does not cut the home-loan interest the way the offset does.",
  extra_repay:
    "A lump-sum payment straight to the loan. If it's fixed-rate, check for break costs or an annual extra-repayment limit first.",
  debt_recycle_you_growth:
    "Ask your lender to split the loan into a separate sub-account for the redraw — keep it entirely apart from the home portion so the interest is traceable for the ATO. Buy the shares within a few days of the redraw landing, and keep the records.",
  debt_recycle_you_income:
    "Same split-loan approach as the growth version — a separate sub-account, shares bought promptly after the redraw lands.",
  super_cc_you:
    "Transfer to your fund, then lodge a Notice of Intent to Claim a Deduction with them before you lodge your tax return (and before the end of the next FY) — no notice, no deduction.",
  super_cc_spouse:
    "Same as above — transfer to their fund, then they lodge the Notice of Intent with it.",
  super_ncc_you:
    "A plain after-tax transfer to your fund. No notice of intent needed, but double-check your total super balance is still under the non-concessional limit first.",
  super_ncc_spouse:
    "Same as above, into their fund.",
  taxable_you_growth: "Buy through your usual brokerage, in your name.",
  taxable_you_income: "Buy through your usual brokerage, in your name.",
  taxable_spouse_growth:
    "Buy through your usual brokerage, in your spouse's name — the shares are legally theirs from here.",
  taxable_spouse_income:
    "Buy through your usual brokerage, in your spouse's name.",
};

/**
 * Crude "when does this compounding figure first pass a threshold" — same
 * growth-rate math the engine itself uses for ongoing SG/salary-sacrifice,
 * done client-side so the plan doesn't need a new engine export.
 */
function projectedCrossYear(
  amount: number,
  threshold: number,
  growth: number,
  horizon: number,
): number | null {
  if (amount <= 0 || threshold <= 0) return null;
  if (amount >= threshold) return 0;
  if (growth <= 0) return null;
  const years = Math.ceil(Math.log(threshold / amount) / Math.log(1 + growth));
  return years >= 1 && years <= horizon ? years : null;
}

function capWarnings(h: Household): string[] {
  const out: string[] = [];
  const growth = h.assumptions.incomeGrowthRate ?? 0;
  const horizon = h.assumptions.horizonYears;
  const cap = h.assumptions.concessionalCap;
  const div293 = h.assumptions.div293Threshold;
  for (const [label, p] of [
    ["You", h.you],
    ["Spouse", h.spouse],
  ] as const) {
    const committed = p.employerSgThisFy + p.extraConcessionalThisFy;
    const capYear = projectedCrossYear(committed, cap, growth, horizon);
    if (capYear != null) {
      out.push(
        capYear === 0
          ? `${label}: ongoing super guarantee + salary sacrifice is already over the $${Math.round(cap).toLocaleString("en-AU")} concessional cap. The excess still lands in super, just taxed at marginal rate as well as the fund's 15% — worth trimming salary sacrifice.`
          : `${label}: around year ${capYear}, ongoing super guarantee + salary sacrifice is projected to pass the $${Math.round(cap).toLocaleString("en-AU")} concessional cap (income growth compounding it over time). Worth revisiting salary sacrifice before then.`,
      );
    }
    const combined = p.taxableIncome + committed;
    const div293Year = projectedCrossYear(combined, div293, growth, horizon);
    if (div293Year != null) {
      out.push(
        div293Year === 0
          ? `${label}: income plus super contributions is already over the $${Math.round(div293).toLocaleString("en-AU")} Division 293 threshold — an extra 15% applies to contributions above that point.`
          : `${label}: around year ${div293Year}, income plus super contributions is projected to pass the $${Math.round(div293).toLocaleString("en-AU")} Division 293 threshold. An extra 15% applies to contributions above that point from then on.`,
      );
    }
  }
  return out;
}

const MONTH_NAMES = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

function monthLabel(dateIso: string): string {
  return MONTH_NAMES[Number(dateIso.slice(5, 7)) - 1];
}

/** Real calendar years covered by the run, each with its months in date
 * order — not the engine's 12-months-from-start "year" blocks, which don't
 * line up with the wall calendar when the plan starts mid-year. */
function groupByCalendarYear(months: MonthRow[]): [number, MonthRow[]][] {
  const groups = new Map<number, MonthRow[]>();
  for (const m of months) {
    const y = Number(m.date.slice(0, 4));
    const arr = groups.get(y);
    if (arr) arr.push(m);
    else groups.set(y, [m]);
  }
  return Array.from(groups.entries()).sort((a, b) => a[0] - b[0]);
}

/**
 * The month's money, end to end: what landed in the cash pool, what it
 * settled into the offset as, and what the offset then held back versus put
 * to work. Answers "where did this number come from" without another column.
 */
function FlowPopover({
  month,
  household,
  at,
  onClose,
}: {
  month: MonthRow;
  household: Household;
  at: { top: number; left: number };
  onClose: () => void;
}) {
  // Keep the whole popover on screen: measure it, then pull it up so its
  // bottom edge clears the viewport (its own max-height lets it scroll).
  const popRef = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState<number | null>(null);
  useLayoutEffect(() => {
    const h = popRef.current?.offsetHeight ?? 0;
    setTop(Math.max(12, Math.min(at.top, window.innerHeight - h - 12)));
  }, [at.top, month]);

  const a = household.assumptions;
  const restricted = household.loan.restrictedOffset ?? 0;
  const label = `${MONTH_NAMES[Number(month.date.slice(5, 7)) - 1]} ${month.date.slice(0, 4)}`;
  const refundToOffset = a.refundsToOffset && month.taxSettlement !== 0;
  const poolIn =
    month.spareCash + month.dividendCash + (refundToOffset ? 0 : month.taxSettlement);
  // Whatever the floor didn't let through stays put; the rest was invested.
  const working = Math.max(
    0,
    month.offset - restricted - a.minimumCash - month.holidayReserved,
  );

  const Row = ({
    label: l,
    value,
    cls,
  }: {
    label: string;
    value: number | string;
    cls?: string;
  }) => (
    <div className={cls ? `flow-row ${cls}` : "flow-row"}>
      <span>{l}</span>
      <span>{typeof value === "number" ? money(value) : value}</span>
    </div>
  );

  return createPortal(
    <>
      <div className="flow-backdrop" onClick={onClose} />
      <div
        className="flow-pop"
        ref={popRef}
        style={{ top: top ?? at.top, left: at.left, visibility: top == null ? "hidden" : "visible" }}
        role="dialog"
      >
        <h4>{label}</h4>
        <p className="flow-sub">Where this month&rsquo;s money went.</p>

        <h5>Cash pool</h5>
        <Row label="After-tax pay" value={month.afterTaxPay} />
        <Row label="Home loan payment" value={-month.homeLoanPayment} />
        {month.investmentInterest > 0.5 ? (
          <Row label="Investment loan interest" value={-month.investmentInterest} />
        ) : null}
        <Row
          label="Living expenses"
          value={-a.monthlyExpenses * Math.pow(1 + (a.expenseInflationRate ?? 0), month.year - 1)}
        />
        {month.holidaySpend > 0.5 ? (
          <Row label="Holiday" value={-month.holidaySpend} />
        ) : (
          <Row label="Holiday" value="—" cls="flow-muted" />
        )}
        {month.dividendCash > 0.5 ? (
          <Row label="Dividends paid out" value={month.dividendCash} />
        ) : null}
        {month.taxSettlement !== 0 && !refundToOffset ? (
          <Row label="Tax settled (EOFY)" value={month.taxSettlement} />
        ) : null}
        <Row label="Settles into offset" value={poolIn} cls="flow-total" />

        <h5>Offset</h5>
        <Row label="Opening" value={month.offsetOpening} />
        <Row label="From cash pool" value={poolIn} />
        {refundToOffset ? (
          <Row label="Tax refund (EOFY)" value={month.taxSettlement} />
        ) : null}
        <Row
          label={
            month.investedFromOffset > 0.5
              ? "Swept into investments"
              : "Nothing spare to invest"
          }
          value={
            month.investedFromOffset > 0.5 ? -month.investedFromOffset : "—"
          }
          cls={month.investedFromOffset > 0.5 ? undefined : "flow-muted"}
        />
        <Row label="Closing" value={month.offset} cls="flow-total" />
        {month.invested - month.investedFromOffset > 0.5 ? (
          <p className="flow-sub" style={{ marginTop: "0.4rem" }}>
            A further {money(month.invested - month.investedFromOffset)} was
            invested straight from the lump, which never passed through the
            offset.
          </p>
        ) : null}

        <h5>What the offset holds</h5>
        {restricted > 0.5 ? (
          <Row label="Left uninvested" value={restricted} cls="flow-part" />
        ) : null}
        <Row label="Emergency fund" value={a.minimumCash} cls="flow-part" />
        <Row label="Saved toward the holiday" value={month.holidayReserved} cls="flow-part" />
        <Row label="Working against the loan" value={working} cls="flow-part" />

        <button type="button" className="flow-close" onClick={onClose}>
          Close
        </button>
      </div>
    </>,
    document.body,
  );
}

function HowToDoIt({
  selected,
  household,
}: {
  selected: ScenarioResult;
  household: Household;
}) {
  const steps = allocationParts(selected.appliedAllocation);
  const warnings = capWarnings(household);
  const invRate = household.assumptions.investmentLoanRate ?? household.loan.annualRate;
  const monthlyInvInterest = (selected.investmentLoan * invRate) / 12;
  const [openYear, setOpenYear] = useState<number | null>(null);
  const [flow, setFlow] = useState<
    { month: MonthRow; at: { top: number; left: number } } | null
  >(null);

  const openFlow = (month: MonthRow, el: Element) => {
    const r = el.getBoundingClientRect();
    const width = Math.min(368, window.innerWidth - 24);
    setFlow({
      month,
      at: {
        top: r.bottom + 6,
        left: Math.max(12, Math.min(r.left, window.innerWidth - width - 12)),
      },
    });
  };

  return (
    <details className="assumptions plan">
      <summary>
        <Tip text="A concrete, step-by-step version of the split above — what to actually do, this month and every month after, to run this scenario.">
          How to actually do this
        </Tip>
      </summary>

      <h4>Step one — this month</h4>
      <ol className="plan-steps">
        {steps.map((s) => {
          const meta = LUMP_BUCKETS[s.id];
          const tip = EXECUTION_TIP[s.id];
          return (
            <li key={s.id}>
              <span className="lump-amt">{money(s.amount)}</span>{" "}
              {meta ? meta.what : s.id}.
              {tip ? <span className="plan-tip"> {tip}</span> : null}
            </li>
          );
        })}
      </ol>

      <h4>Every pay cycle after that</h4>
      <p className="plan-rhythm">
        Nothing above changes what already comes out of your pay. Employer
        SG ({money(household.you.employerSgThisFy / 26)}/fortnight) and
        salary sacrifice (
        {money(household.you.extraConcessionalFortnightly)}/fortnight)
        keep going as they already do
        {household.spouse.employerSgThisFy > 1 ||
        household.spouse.extraConcessionalFortnightly > 1
          ? " for both of you"
          : ""}
        .
        {selected.investmentLoan > 1
          ? ` The new investment loan accrues about ${money(monthlyInvInterest)}/month in interest at the current rate — deductible against salary, not paid separately by hand.`
          : ""}
        {(selected.appliedAllocation.super_cc_you ?? 0) > 1 ||
        (selected.appliedAllocation.super_cc_spouse ?? 0) > 1
          ? household.assumptions.refundsToOffset
            ? " Any tax refund from this year's super contribution lands in the offset automatically at tax time, not as a lump cheque."
            : " Any tax refund from this year's super contribution shows up as cash at tax time, not swept into the offset (refunds-to-offset is off in your assumptions)."
          : ""}
      </p>

      {warnings.length ? (
        <>
          <h4>Watch for</h4>
          <ul className="warn-list">
            {warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </>
      ) : null}

      <h4>Year by year</h4>
      <p className="plan-tip">
        Click a year to break it down by month, then click any month to see
        where its money went.{" "}
        <Tip text="Money newly moved into shares — the initial lump or redraw, plus whatever the idle-offset sweep reallocates as your home loan shrinks and the offset would otherwise sit above parity. That reallocated part is savings already in your offset from earlier months, not this month's pay, so it is not bounded by 'Spare cash'.">
          "Invested" can include money swept from savings already in your
          offset, not just new pay.
        </Tip>
      </p>
      <p className="plan-tip">
        <Tip text="Pay — your income alone, or combined with your spouse's, per the 'Spouse's pay counts toward the shared budget' setting above — minus the home-loan payment (principal and interest), the investment-loan interest, your living expenses, and the holiday fund in the month it lands. Standard PAYG withholding; accounts for a novated lease ending partway through, if you've set one. Does not include the tax refund the investment-loan deduction earns you; that lands as one lump sum at tax time (around July), not smoothed into each month. It can go negative in a month a big holiday outruns your pay — the offset covers the difference.">
          "Spare cash" is pay in, every cost out, for that period alone.
        </Tip>{" "}
        <Tip text="Your pay and dividends land in a cash pool, every cost comes out of it, and whatever is left empties into the offset that same month — so the pool never carries a balance worth showing. The offset is the household's everyday account, which is why a holiday bigger than one month's pay simply draws it down. Cash you leave uninvested stays in this balance; the plan just won't put it into shares.">
          The offset column is your spendable balance, including cash you
          leave uninvested.
        </Tip>
      </p>
      <div className="plan-table-wrap">
        <table className="plan-table">
          <thead>
            <tr>
              <th>Year</th>
              <th>Invested</th>
              <th>Spare cash</th>
              <th>Home loan</th>
              <th>Offset</th>
              <th>Investment loan</th>
              <th>Super</th>
              <th>Shares outside super</th>
              <th>Net wealth</th>
            </tr>
          </thead>
          <tbody>
            {(() => {
              const year0 = selected.years.find((y) => y.year === 0);
              return year0 ? (
                <tr>
                  <td>Now</td>
                  <td>—</td>
                  <td>—</td>
                  <td>{money(year0.homeLoan)}</td>
                  <td>{money(year0.offset)}</td>
                  <td>{money(year0.investmentLoan)}</td>
                  <td>{money(year0.superTotal)}</td>
                  <td>{money(year0.taxableTotal)}</td>
                  <td>{money(year0.netWealth)}</td>
                </tr>
              ) : null;
            })()}
            {groupByCalendarYear(selected.months).map(([cy, ms]) => {
              const isOpen = openYear === cy;
              const last = ms[ms.length - 1];
              const invested = ms.reduce((s, m) => s + m.invested, 0);
              const spareCash = ms.reduce((s, m) => s + m.spareCash, 0);
              return (
                <Fragment key={cy}>
                  <tr
                    className="plan-year-row"
                    onClick={() => setOpenYear(isOpen ? null : cy)}
                  >
                    <td>
                      {isOpen ? "▾ " : "▸ "}
                      {cy}
                    </td>
                    <td>{money(invested)}</td>
                    <td>{money(spareCash)}</td>
                    <td>{money(last.homeLoan)}</td>
                    <td>{money(last.offset)}</td>
                    <td>{money(last.investmentLoan)}</td>
                    <td>{money(last.superTotal)}</td>
                    <td>{money(last.taxableTotal)}</td>
                    <td>{money(last.netWealth)}</td>
                  </tr>
                  {isOpen
                    ? ms.map((mo) => (
                        <tr
                          key={mo.month}
                          className="plan-month-row"
                          onClick={(e) => openFlow(mo, e.currentTarget)}
                        >
                          <td>{monthLabel(mo.date)}</td>
                          <td>{money(mo.invested)}</td>
                          <td>{money(mo.spareCash)}</td>
                          <td>{money(mo.homeLoan)}</td>
                          <td>{money(mo.offset)}</td>
                          <td>{money(mo.investmentLoan)}</td>
                          <td>{money(mo.superTotal)}</td>
                          <td>{money(mo.taxableTotal)}</td>
                          <td>{money(mo.netWealth)}</td>
                        </tr>
                      ))
                    : null}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {flow ? (
        <FlowPopover
          month={flow.month}
          household={household}
          at={flow.at}
          onClose={() => setFlow(null)}
        />
      ) : null}
    </details>
  );
}

function Detail({
  selected,
  household,
  onTracked,
}: {
  selected: ScenarioResult;
  household: Household;
  onTracked: (trackerId: string) => void;
}) {
  const cgtDelta = selected.exitCgt - selected.exitCgtIfLegacyDiscount;

  return (
    <section className="detail">
      <h2>{selected.label}</h2>
      <LumpSplit selected={selected} household={household} />
      <p className="summary">{selected.summary}</p>
      <dl className="stats">
        <Stat
          label="Net wealth at horizon"
          tip="Everything this scenario owns at the end of the planning years. Super, taxable shares, offset, cash, minus home loan and any investment loan. The house itself is left out, because its value is the same in every row. Shares are still unsold, so CGT has not been paid yet."
        >
          {money(selected.netWealth)}
        </Stat>
        <Stat
          label="If you sold everything"
          tip="Net wealth after paying CGT as if you sold the taxable shares on the last day. Super is not sold. Use this to compare strategies that would otherwise look rich only on paper."
        >
          {money(selected.netIfLiquidated)}
        </Stat>
        <Stat
          label="Accessible, not super"
          tip="Money you could spend without breaking into super. Taxable shares, savings, offset, and cash, minus loans. Negative means those liquid bits are still smaller than the debt, so the lump is sitting in super."
        >
          {money(selected.accessible)}
        </Stat>
        {selected.savings > 1 ? (
          <Stat
            label="Savings account"
            tip="The lump left in the bank, plus interest credited along the way. Tax on that interest is paid out of the offset, so this figure is the account itself."
          >
            {money(selected.savings)}
          </Stat>
        ) : null}
        <Stat
          label="Net debt"
          tip="Home loan plus investment loan minus offset. A negative number means the offset is bigger than the loans, so you are ahead on the mortgage side."
        >
          {money(selected.netDebt)}
        </Stat>
        <Stat
          label="Your super"
          tip="Your super balance at the horizon, including this scenario's contributions and assumed growth after 15% tax in the fund. Preserved until you can access super."
        >
          {money(selected.superYou)}
        </Stat>
        <Stat
          label="Spouse super"
          tip="Their super at the horizon, same rules. Two funds means two preservation clocks and two transfer-balance caps."
        >
          {money(selected.superSpouse)}
        </Stat>
        <Stat
          label="Investments, outside super"
          tip="Shares outside super at the horizon, still unsold. Your name plus spouse's name."
        >
          {money(selected.investmentOutsideSuper)}
          {selected.taxableYou > 1 && selected.taxableSpouse > 1 ? (
            <span className="stat-split">
              <span>
                <span>You</span>
                <b>{money(selected.taxableYou)}</b>
              </span>
              <span>
                <span>Spouse</span>
                <b>{money(selected.taxableSpouse)}</b>
              </span>
            </span>
          ) : selected.taxableSpouse > 1 ? (
            <span className="stat-split">All in spouse's name</span>
          ) : selected.taxableYou > 1 ? (
            <span className="stat-split">All in your name</span>
          ) : null}
        </Stat>
        <Stat
          label="Tax on those if sold"
          tip="Yield tax plus CGT if you sold at the horizon. Does not include the investment-loan deduction against salary."
        >
          {money(selected.investmentTaxIfSold)}
        </Stat>
        <Stat
          label="Yield tax"
          tip="Income tax on dividends over the years. Not CGT."
        >
          {money(selected.investmentIncomeTax)}
        </Stat>
        <Stat
          label="CGT if sold"
          tip="Capital gains tax if you sold the taxable shares on the last day, under the 1 Jul 2027 rules."
        >
          {money(selected.exitCgt)}
        </Stat>
        {cgtDelta > 1 ? (
          <Stat
            label="Extra CGT vs old 50% discount"
            tip="How much more CGT this is than the old 50% discount on the whole nominal gain."
          >
            {money(cgtDelta)}
          </Stat>
        ) : null}
        <Stat
          label="Home loan / offset"
          tip="Remaining home-loan principal and offset balance at the horizon. Offset still cuts interest if it is sitting against the loan."
        >
          {money(selected.homeLoan)} / {money(selected.offset)}
        </Stat>
        <Stat
          label="Investment loan"
          tip="Deductible investment loan from debt recycling. Stays interest-only in this model. Zero if this scenario does not recycle."
        >
          {money(selected.investmentLoan)}
        </Stat>
        <Stat
          label="Net tax, including loan deduction"
          tip="Dividend tax minus the investment-loan interest deduction against salary. Negative means the split saved tax on your wage. Different from tax on the shares if sold."
        >
          {money(selected.totalIncomeTax)}
        </Stat>
      </dl>
      {selected.warnings.length ? (
        <ul className="warn-list">
          {selected.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      ) : null}
      {selected.notes.length ? (
        <ul className="note-list">
          {selected.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      ) : null}
      <HowToDoIt selected={selected} household={household} />
      <TrackThis selected={selected} household={household} onTracked={onTracked} />
    </section>
  );
}

function TrackThis({
  selected,
  household,
  onTracked,
}: {
  selected: ScenarioResult;
  household: Household;
  onTracked: (trackerId: string) => void;
}) {
  const [label, setLabel] = useState(selected.label);
  const [start, setStart] = useState(household.assumptions.startDate.slice(0, 7));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setLabel(selected.label), [selected.label]);

  return (
    <details className="assumptions plan">
      <summary>
        <Tip text="Accept this scenario as your plan. Its projection is frozen from the month you pick, and you log what really happens against it in Tracking.">
          Track this plan
        </Tip>
      </summary>
      <div className="grid-2" style={{ marginTop: "0.6rem" }}>
        <Field label="Name" tip="What to call this plan in Tracking.">
          <input value={label} onChange={(e) => setLabel(e.target.value)} />
        </Field>
        <Field
          label="Starts"
          tip="The month the lump goes in. The plan is projected from the first of this month, whatever start date the household has."
        >
          <input type="month" value={start} onChange={(e) => setStart(e.target.value)} />
        </Field>
      </div>
      <p className="plan-tip">
        Freezes today's household, rates and this split. Editing the household
        later won't move the target; recorded pay and rate changes still show
        up in the re-forecast.
      </p>
      <div className="actions">
        <button
          type="button"
          disabled={busy || !start}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              const v = await createTracker({
                household,
                allocation: selected.appliedAllocation,
                scenarioLabel: selected.label,
                label,
                startDate: start,
              });
              onTracked(v.tracker.id);
            } catch (e) {
              setError(e instanceof Error ? e.message : String(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? "Freezing…" : "Start tracking"}
        </button>
      </div>
      {error ? <p className="warn-list">{error}</p> : null}
    </details>
  );
}

function LumpSplit({
  selected,
  household,
}: {
  selected: ScenarioResult;
  household: Household;
}) {
  const rows = allocationParts(selected.appliedAllocation);
  if (!rows.length) return null;
  const total = rows.reduce((s, r) => s + r.amount, 0);

  return (
    <div className="lump-split">
      <h3>
        <Tip text="Day one. Which account the lump goes into, and whose name is on it. The numbers further down are after years of growth and loan payments.">
          Put the lump here
        </Tip>
      </h3>
      <div className="lump-bar" aria-hidden="true">
        {rows.map((r) => (
          <span
            key={r.id}
            className={`lump-seg who-${(LUMP_BUCKETS[r.id]?.who ?? "Household").toLowerCase()}`}
            style={{ width: `${(r.amount / Math.max(total, 1)) * 100}%` }}
            title={`${money(r.amount)} ${LUMP_BUCKETS[r.id]?.chip ?? r.id}`}
          />
        ))}
      </div>
      <ul>
        {rows.map((r) => {
          const meta = LUMP_BUCKETS[r.id];
          const extra = lumpExtra(r.id, r.amount, household);
          return (
            <li key={r.id}>
              <span className="lump-amt">{money(r.amount)}</span>
              <span className="lump-body">
                <span className="lump-who">{meta?.who ?? r.id}</span>
                {meta ? <Tip text={meta.tip}>goes {meta.what}</Tip> : r.id}
                {extra ? <span className="lump-extra">{extra}</span> : null}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function lumpExtra(
  id: string,
  amount: number,
  household: Household,
): string | null {
  if (id === "super_cc_you" || id === "super_cc_spouse") {
    const person = id === "super_cc_you" ? household.you : household.spouse;
    const intoFund =
      amount * (1 - household.assumptions.concessionalContributionsTax);
    const ccThis =
      Math.max(0, person.employerSgThisFy) +
      Math.max(0, person.extraConcessionalThisFy) +
      amount;
    const over =
      person.taxableIncome +
      ccThis -
      household.assumptions.div293Threshold;
    const div293 =
      over <= 0 || amount <= 0 ? 0 : Math.min(ccThis, over) * 0.15;
    const refund =
      -taxDelta(person.taxableIncome, -amount, person.medicareLevy) - div293;
    const whose = id === "super_cc_you" ? "your" : "their";
    return `Lands in ${whose} super as about ${money(intoFund)} after the fund's 15%. Tax refund about ${money(refund)} goes to the offset.`;
  }
  if (id === "super_ncc_you") {
    return "Lands in your super in full. No extra tax cut.";
  }
  if (id === "super_ncc_spouse") {
    return "Lands in your spouse's super in full. No extra tax cut.";
  }
  if (id.startsWith("debt_recycle_")) {
    return `Home loan down by ${money(amount)}. ${money(amount)} investment split in your name. Offset unchanged.`;
  }
  return null;
}

const SUPER_OPTIONS: { id: SuperFill; label: string }[] = [
  { id: "none", label: "Skip" },
  { id: "you", label: "Your tax-cut, to cap" },
  { id: "spouse", label: "Spouse tax-cut, to cap" },
  { id: "you_then_spouse", label: "Both tax-cuts, you first" },
];

const AFTER_TAX_OPTIONS: { id: SuperFill; label: string }[] = [
  { id: "none", label: "Skip" },
  { id: "you", label: "Your after-tax, to cap" },
  { id: "spouse", label: "Spouse after-tax, to cap" },
  { id: "you_then_spouse", label: "Both after-tax, you first" },
];

function Mixer({
  household,
  mix,
  mixSum,
  onChange,
}: {
  household: Household;
  mix: Allocation;
  mixSum: number;
  onChange: (m: Allocation) => void;
}) {
  const lump = household.lumpSum;
  const leftover = lump - mixSum;
  const [cc, setCc] = useState<SuperFill>("none");
  const [ncc, setNcc] = useState<SuperFill>("none");
  const [rest, setRest] = useState<(typeof REST_BUCKETS)[number] | "">("");
  const fromStack = useRef(false);
  const groups: { title: string; ids: string[] }[] = [
    { title: "Loan", ids: ["offset", "extra_repay"] },
    {
      title: "Shares outside super",
      ids: [
        "taxable_you_growth",
        "taxable_you_income",
        "taxable_spouse_growth",
        "taxable_spouse_income",
      ],
    },
    {
      title: "Debt recycle",
      ids: ["debt_recycle_you_growth", "debt_recycle_you_income"],
    },
    {
      title: "Super",
      ids: [
        "super_cc_you",
        "super_cc_spouse",
        "super_ncc_you",
        "super_ncc_spouse",
      ],
    },
  ];
  const byId = new Map(MIX_BUCKETS.map((b) => [b.id, b]));

  const applyStack = (
    nextCc: SuperFill,
    nextNcc: SuperFill,
    nextRest: (typeof REST_BUCKETS)[number] | "",
  ) => {
    setCc(nextCc);
    setNcc(nextNcc);
    setRest(nextRest);
    fromStack.current = Boolean(nextRest);
    if (!nextRest) onChange({});
  };

  useEffect(() => {
    if (!fromStack.current || !rest) return;
    onChange(stackAllocation(household, cc, ncc, rest));
  }, [household, cc, ncc, rest, onChange]);

  return (
    <section className="mix-sheet">
      <p className="kicker">
        <Tip text="Three steps fill remaining room, then dump leftover in one bucket. That split is the Yours row. The ranking also tries these stacks itself and keeps the winners as extra rows.">
          Your mix
        </Tip>
      </p>
      <p className="summary">
        Super fills to this year's remaining room, not the whole lump. After-tax
        caps are large, so they can swallow leftover before recycle or shares
        get any. Skip after-tax if you want leftover recycled. Set leftover to
        Don't add a Yours row to hide that row.
      </p>
      <div className="stack-grid">
        <label className="field">
          <span>First, tax-cut</span>
          <select
            value={cc}
            onChange={(e) =>
              applyStack(e.target.value as SuperFill, ncc, rest)
            }
          >
            {SUPER_OPTIONS.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Then, after-tax</span>
          <select
            value={ncc}
            onChange={(e) =>
              applyStack(cc, e.target.value as SuperFill, rest)
            }
          >
            {AFTER_TAX_OPTIONS.map((o) => (
              <option key={`ncc-${o.id}`} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Leftover</span>
          <select
            value={rest}
            onChange={(e) => {
              const v = e.target.value as (typeof REST_BUCKETS)[number] | "";
              applyStack(cc, ncc, v);
            }}
          >
            <option value="">Don't add a Yours row</option>
            {REST_BUCKETS.map((id) => (
              <option key={id} value={id}>
                {byId.get(id)?.label ?? id}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className={`mixer-sum ${mixSum > 0 && leftover < -1 ? "bad" : ""}`}>
        {mixSum <= 0
          ? "Pick a leftover bucket to rank your stack, or type exact dollars below."
          : leftover < -1
            ? `Allocated ${money(mixSum)}. ${money(-leftover)} over the lump.`
            : leftover > 1
              ? `Allocated ${money(mixSum)} of ${money(lump)}; ${money(leftover)} will sit in the offset.`
              : `Allocated ${money(mixSum)} of ${money(lump)}.`}
      </p>
      <details className="assumptions">
        <summary>Type exact dollars</summary>
        <div className="mix-groups" style={{ marginTop: "0.8rem" }}>
          {groups.map((g) => (
            <div key={g.title} className="mix-group">
              <h3>{g.title}</h3>
              <div className="mixer-grid">
                {g.ids.map((id) => {
                  const b = byId.get(id);
                  if (!b) return null;
                  return (
                    <MixerRow
                      key={b.id}
                      label={b.label}
                      tip={b.tip}
                      value={mix[b.id] ?? 0}
                      onChange={(n) => {
                        fromStack.current = false;
                        onChange({ ...mix, [b.id]: n });
                      }}
                    />
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </details>
    </section>
  );
}

function MixerRow({
  label,
  tip,
  value,
  onChange,
}: {
  label: string;
  tip: string;
  value: number;
  onChange: (n: number) => void;
}) {
  return (
    <>
      <Tip text={tip}>{label}</Tip>
      <NumInput
        value={value}
        blankZero
        onChange={onChange}
      />
    </>
  );
}

function Explainers({ items }: { items: Explainer[] }) {
  return (
    <section className="explainers">
      <h2>How to read the ranking</h2>
      {items.map((e) => (
        <article key={e.id} className="explainer">
          <h3>{e.title}</h3>
          <p>{e.body}</p>
        </article>
      ))}
    </section>
  );
}
