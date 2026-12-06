import { monthKey, runHousehold, simulate } from "./engine.js";
import type { RisuLink } from "./risu.js";
import { addMonthsIso, estimateHybridCgt } from "./tax.js";
import type {
  IdleOffsetUse,
  ActualMonth,
  Allocation,
  HoldingKey,
  Household,
  MonthRow,
  PersonId,
  OpeningPosition,
  RunReport,
  ScenarioDef,
  ScenarioResult,
  SleeveKind,
} from "./types.js";
import { HOLDING_KEYS } from "./types.js";

/**
 * A frozen target: the scenario you accepted, as it was projected on the day
 * you accepted it. What actually happened lives once, in the household log,
 * and is joined to whichever tracker you look at.
 */
export type Tracker = {
  id: string;
  label: string;
  createdAt: string;
  /** Display only. Stack ids are generated; the frozen allocation is the plan. */
  scenarioLabel: string;
  /** First of a month. */
  startDate: string;
  baseline: {
    /** Full snapshot, with `assumptions.startDate` set to the tracker's. */
    household: Household;
    /** After caps — exactly what month one places. */
    allocation: Allocation;
    months: MonthRow[];
  };
  /** Set on a re-plan: the tracker it succeeds. */
  parentId?: string;
  /** Set on a re-plan: the immutable position it started from. */
  opening?: OpeningPosition;
  /**
   * Start of the original plan in this succession. Risu parcels bought
   * before it are not the plan's money.
   */
  planSince: string;
  /**
   * Risu portfolios whose parcels stand in for this plan's shares. Empty:
   * this plan ignores risu and uses typed or projected share figures.
   */
  risuPortfolios: number[];
};

export type TrackerMonth = {
  /** "yyyy-mm" */
  date: string;
  /** The frozen target. */
  plan: MonthRow;
  /** Replayed from the log through `lastLogged`, projected after. */
  reforecast: MonthRow;
  /** The original plan re-run with the rate and pay changes recorded since. */
  todaysRates: MonthRow;
  actual?: ActualMonth;
};

export type TrackerOutcome = {
  netWealth: number;
  netIfLiquidated: number;
};

export type TrackerView = {
  tracker: Omit<Tracker, "baseline"> & {
    allocation: Allocation;
    horizonYears: number;
  };
  months: TrackerMonth[];
  /** Last month in range with anything logged, or null. */
  lastLogged: string | null;
  end: {
    plan: TrackerOutcome;
    reforecast: TrackerOutcome;
    todaysRates: TrackerOutcome;
  };
};

/** "2029-03" or "2029-03-17" → "2029-03-01". */
export function firstOfMonth(iso: string): string {
  const m = /^(\d{4})-(\d{2})/.exec(iso);
  if (!m) throw new Error(`Not a date: ${iso}`);
  return `${m[1]}-${m[2]}-01`;
}

/** Whole months from one first-of-month to another. */
export function monthsBetween(from: string, to: string): number {
  const f = Number(from.slice(0, 4)) * 12 + Number(from.slice(5, 7));
  const t = Number(to.slice(0, 4)) * 12 + Number(to.slice(5, 7));
  return t - f;
}

function withStart(h: Household, startDate: string): Household {
  return { ...h, assumptions: { ...h.assumptions, startDate } };
}

/**
 * Recorded pay changes, new leases and rate changes are facts, so they
 * apply to every tracker.
 * Everything else in the frozen household stays as accepted.
 */
function withRecordedEvents(frozen: Household, current: Household): Household {
  return {
    ...frozen,
    you: {
      ...frozen.you,
      payEvents: current.you.payEvents,
      laterLeases: current.you.laterLeases,
    },
    spouse: {
      ...frozen.spouse,
      payEvents: current.spouse.payEvents,
      laterLeases: current.spouse.laterLeases,
    },
    loan: { ...frozen.loan, rateEvents: current.loan.rateEvents },
  };
}

function planDef(t: Tracker): ScenarioDef {
  return {
    id: t.id,
    label: t.scenarioLabel,
    summary: "",
    group: "custom",
    allocation: t.baseline.allocation,
  };
}

const NO_LINK: RisuLink = { portfolios: [], tickers: {} };

/**
 * The log as this plan sees it: risu data narrowed to the portfolios it
 * tracks, covering only the people who own them. A plan tracking none
 * doesn't see risu at all.
 */
export function narrowLog(
  log: readonly ActualMonth[],
  portfolios: readonly number[],
  link: RisuLink,
): ActualMonth[] {
  // A portfolio unlinked since the plan chose it no longer counts.
  const chosen = link.portfolios.filter((p) => portfolios.includes(p.id));
  const ids = chosen.map((p) => p.id);
  const covers = [...new Set(chosen.map((p) => p.personId))] as PersonId[];
  const out: ActualMonth[] = [];
  for (const a of log) {
    if (!a.risu) {
      out.push(a);
    } else if (covers.length) {
      out.push({
        ...a,
        risu: {
          ...a.risu,
          covers,
          lots: a.risu.lots.filter((l) => ids.includes(l.portfolioId)),
          trades: a.risu.trades.filter((t) => ids.includes(t.portfolioId)),
        },
      });
    } else {
      const { risu: _risu, ...rest } = a;
      const blank =
        !rest.confirmed &&
        !rest.note &&
        !Object.keys(rest.flows ?? {}).length &&
        !Object.keys(rest.balances ?? {}).length;
      if (!blank) out.push(rest);
    }
  }
  return out;
}

function logMap(log: readonly ActualMonth[]): Map<string, ActualMonth> {
  return new Map(log.map((a) => [a.date, a]));
}

function outcome(r: ScenarioResult): TrackerOutcome {
  return { netWealth: r.netWealth, netIfLiquidated: r.netIfLiquidated };
}

export function createTracker(input: {
  id: string;
  createdAt: string;
  label: string;
  scenarioLabel: string;
  allocation: Allocation;
  startDate: string;
  household: Household;
  risuPortfolios?: number[];
}): Tracker {
  const startDate = firstOfMonth(input.startDate);
  // The tracker's start overrides the household's, or the engine would
  // project from the household's date and ignore the one you picked.
  const household = withStart(input.household, startDate);
  const { result } = simulate(household, {
    id: input.id,
    label: input.scenarioLabel,
    summary: "",
    group: "custom",
    allocation: input.allocation,
  });
  return {
    id: input.id,
    label: input.label,
    createdAt: input.createdAt,
    scenarioLabel: input.scenarioLabel,
    startDate,
    baseline: {
      household,
      allocation: result.appliedAllocation,
      months: result.months,
    },
    planSince: startDate,
    risuPortfolios: input.risuPortfolios ?? [],
  };
}

export function viewTracker(
  t: Tracker,
  current: Household,
  fullLog: readonly ActualMonth[],
  link: RisuLink = NO_LINK,
): TrackerView {
  const log = narrowLog(fullLog, t.risuPortfolios ?? [], link);
  const recorded = withRecordedEvents(t.baseline.household, current);
  const def = planDef(t);
  const actuals = logMap(log);
  const reforecast = simulate(recorded, def, {
    opening: t.opening,
    actuals,
    planSince: t.planSince,
  }).result;
  const todaysRates = simulate(recorded, def, {
    opening: t.opening,
    planSince: t.planSince,
  }).result;

  const first = monthKey(t.startDate);
  const lastRow = t.baseline.months.at(-1);
  const last = lastRow ? monthKey(lastRow.date) : first;
  let lastLogged: string | null = null;
  for (const a of log) {
    if (a.date >= first && a.date <= last && (!lastLogged || a.date > lastLogged)) {
      lastLogged = a.date;
    }
  }

  const planEnd = simulate(t.baseline.household, def, {
    opening: t.opening,
    planSince: t.planSince,
  }).result;
  const { baseline, ...rest } = t;
  return {
    tracker: {
      ...rest,
      risuPortfolios: t.risuPortfolios ?? [],
      allocation: baseline.allocation,
      horizonYears: baseline.household.assumptions.horizonYears,
    },
    months: t.baseline.months.map((plan, i) => ({
      date: monthKey(plan.date),
      plan,
      reforecast: reforecast.months[i]!,
      todaysRates: todaysRates.months[i]!,
      actual: actuals.get(monthKey(plan.date)),
    })),
    lastLogged,
    end: {
      plan: outcome(planEnd),
      reforecast: outcome(reforecast),
      todaysRates: outcome(todaysRates),
    },
  };
}

/**
 * Where the log says you are at the start of month `at` ("yyyy-mm"):
 * replay this tracker through the month before it.
 */
export function openingAt(
  t: Tracker,
  current: Household,
  fullLog: readonly ActualMonth[],
  at: string,
  link: RisuLink = NO_LINK,
): OpeningPosition {
  const log = narrowLog(fullLog, t.risuPortfolios ?? [], link);
  const n = monthsBetween(t.startDate, firstOfMonth(at));
  if (n < 1 || n > t.baseline.months.length) {
    throw new Error(
      `${at} is outside this plan. Pick a month after ${monthKey(t.startDate)} and no later than its end.`,
    );
  }
  const recorded = withRecordedEvents(t.baseline.household, current);
  const h = { ...recorded, assumptions: { ...recorded.assumptions, horizonYears: n / 12 } };
  return simulate(h, planDef(t), {
    opening: t.opening,
    actuals: logMap(log),
    planSince: t.planSince,
    midStream: true,
  }).closing;
}

/**
 * Offset you could still move: everything above what has to stay liquid —
 * the slice left uninvested, the minimum cash buffer, and what's saved so
 * far toward the next holiday (the same floor the idle sweep respects).
 */
export function deployable(opening: OpeningPosition, h: Household): number {
  const a = h.assumptions;
  const holidayMonth = Math.min(12, Math.max(1, Math.round(a.holidayMonth)));
  const monthsSaving = (Number(opening.date.slice(5, 7)) - holidayMonth + 12) % 12;
  const holidayReserve = a.annualHolidaySpend > 0 ? a.annualHolidaySpend * (monthsSaving / 12) : 0;
  const floor =
    Math.max(0, h.loan.restrictedOffset ?? 0) + Math.max(0, a.minimumCash) + holidayReserve;
  return Math.max(0, opening.offset - floor);
}

/** One owner's shares in one sleeve, and the tax a sale on the day would cost. */
export type OpeningHolding = {
  key: HoldingKey;
  value: number;
  cost: number;
  cgtIfSold: number;
};

/**
 * A re-plan's starting point, split by how hard each part is to change.
 * Super and the investment loan carry into every strategy; shares can be
 * sold, at a CGT cost; only `deployable` is placed by the strategy picked.
 */
export type OpeningSummary = {
  date: string;
  offset: number;
  deployable: number;
  homeLoan: number;
  superYou: number;
  superSpouse: number;
  /** One-off concessional contributions already made this plan year. */
  ccThisYear: Record<PersonId, number>;
  investmentLoan: number;
  investmentLoanRate: number;
  holdings: OpeningHolding[];
  /** The ongoing settings the new plan runs on. */
  ongoing: {
    sacrificeFortnightly: Record<PersonId, number>;
    sweepIdleOffset: boolean;
    idleOffsetUse: IdleOffsetUse;
  };
};

export function openingSummary(o: OpeningPosition, h: Household): OpeningSummary {
  const a = h.assumptions;
  let homeRate = h.loan.annualRate;
  for (const e of [...(h.loan.rateEvents ?? [])].sort((x, y) => x.from.localeCompare(y.from))) {
    if (e.from <= o.date) homeRate = e.annualRate;
  }
  const holdings: OpeningHolding[] = HOLDING_KEYS.flatMap((key) => {
    const [personId, sleeve] = key.split("_") as [PersonId, SleeveKind];
    const lots = o.lots.filter((l) => l.personId === personId && l.sleeve === sleeve);
    if (!lots.length) return [];
    const person = personId === "you" ? h.you : h.spouse;
    let cgtIfSold = 0;
    for (const l of lots) {
      cgtIfSold += estimateHybridCgt({
        proceeds: l.value,
        cost: l.cost,
        acquiredDate: l.acquiredDate,
        disposedDate: o.date,
        valueAtCutover: l.valueAtCutover ?? undefined,
        inflationRate: a.inflationRate,
        person,
      }).tax;
    }
    return [
      {
        key,
        value: lots.reduce((s, l) => s + l.value, 0),
        cost: lots.reduce((s, l) => s + l.cost, 0),
        cgtIfSold,
      },
    ];
  });
  return {
    date: o.date,
    offset: o.offset,
    deployable: deployable(o, h),
    homeLoan: o.homeLoan,
    superYou: o.superYou,
    superSpouse: o.superSpouse,
    ccThisYear: o.ccThisYear,
    investmentLoan: o.invLoan,
    investmentLoanRate: a.investmentLoanRate ?? homeRate,
    holdings,
    ongoing: {
      sacrificeFortnightly: {
        you: h.you.extraConcessionalFortnightly,
        spouse: h.spouse.extraConcessionalFortnightly,
      },
      sweepIdleOffset: a.sweepIdleOffset,
      idleOffsetUse: a.idleOffsetUse,
    },
  };
}

/**
 * The household a re-plan runs on: today's settings, starting where the log
 * says you are, with `deploy` of the offset as the lump to place. It ends
 * when the plan it replaces ends, so the two compare over the same dates.
 */
function replanSetup(
  parent: Tracker,
  current: Household,
  opening: OpeningPosition,
  deploy: number,
): { household: Household; opening: OpeningPosition } {
  const months = parent.baseline.months.length - monthsBetween(parent.startDate, opening.date);
  const room = deployable(opening, current);
  if (!(deploy >= 0) || deploy > room + 0.5) {
    throw new Error(
      `Can only deploy up to $${Math.round(room).toLocaleString("en-AU")}, the offset above what has to stay liquid.`,
    );
  }
  return {
    household: {
      ...current,
      lumpSum: deploy,
      you: { ...current.you, superBalance: opening.superYou },
      spouse: { ...current.spouse, superBalance: opening.superSpouse },
      loan: {
        ...current.loan,
        balance: opening.homeLoan,
        offset: opening.offset - deploy,
      },
      assumptions: { ...current.assumptions, startDate: opening.date, horizonYears: months / 12 },
    },
    opening: { ...opening, offset: opening.offset - deploy },
  };
}

/** Every scenario for a re-plan, ranked the same way as the main view. */
export function replanPreview(
  parent: Tracker,
  current: Household,
  log: readonly ActualMonth[],
  at: string,
  deploy: number,
  link: RisuLink = NO_LINK,
): RunReport {
  const setup = replanSetup(parent, current, openingAt(parent, current, log, at, link), deploy);
  // With nothing to place there's nothing to rank: the only plan is to
  // carry on from here, which is the re-baseline.
  const carryOn: ScenarioDef = {
    id: "carry-on",
    label: "Carry on from here",
    summary: "Nothing new placed. The same ongoing rules, from where the log says you are.",
    group: "custom",
    allocation: {},
  };
  return runHousehold(setup.household, deploy > 0.5 ? [] : [carryOn], {
    opening: setup.opening,
    planSince: parent.planSince,
  });
}

export function createReplan(input: {
  id: string;
  createdAt: string;
  label: string;
  scenarioLabel: string;
  allocation: Allocation;
  parent: Tracker;
  current: Household;
  log: readonly ActualMonth[];
  at: string;
  deploy: number;
  link?: RisuLink;
}): Tracker {
  const opening = openingAt(input.parent, input.current, input.log, input.at, input.link);
  const setup = replanSetup(input.parent, input.current, opening, input.deploy);
  const { result } = simulate(
    setup.household,
    {
      id: input.id,
      label: input.scenarioLabel,
      summary: "",
      group: "custom",
      allocation: input.allocation,
    },
    { opening: setup.opening, planSince: input.parent.planSince },
  );
  return {
    id: input.id,
    label: input.label,
    createdAt: input.createdAt,
    scenarioLabel: input.scenarioLabel,
    startDate: setup.opening.date,
    baseline: {
      household: setup.household,
      allocation: result.appliedAllocation,
      months: result.months,
    },
    parentId: input.parent.id,
    opening: setup.opening,
    planSince: input.parent.planSince,
    risuPortfolios: input.parent.risuPortfolios ?? [],
  };
}

/** Insert or replace one month of the log, kept in date order. */
export function upsertActual(
  log: readonly ActualMonth[],
  entry: ActualMonth,
): ActualMonth[] {
  return [...log.filter((a) => a.date !== entry.date), entry].sort((a, b) =>
    a.date.localeCompare(b.date),
  );
}

/** The first of the month after `iso`'s month — a sensible default tracker start. */
export function nextMonthStart(iso: string): string {
  return addMonthsIso(firstOfMonth(iso), 1);
}
