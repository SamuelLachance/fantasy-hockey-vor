/**
 * The planner's rules that only some leagues have — a salary cap over the
 * counted spots and per-game lineup locks (Slapshot) — apart from
 * daily-plan.ts, so the planner's chunk, which every tab of every Fantrax
 * league loads, carries none of them. The browser imports this module only
 * for a league whose config needs it (`needsPlanKit`); the scripts and tests
 * pass `PLAN_KIT` to `buildDailyPlan` / `lineupTarget` directly, and both
 * throw when a league needs it and it is missing (never a silent plan without
 * its locks or its cap).
 */
import { buildDailyPlan, planCapFit, type DailyPlan, type PlanInputs, type PlanKit, type PlanLineup, type ScheduleIndex } from "./daily-plan";
import type { CapFitMove } from "./cap-fit";
import { targetLineupPeriod, type IsoPeriod } from "./dates";
import type { RosterEntry } from "./roster-rules";
import { capFitAdvice } from "./cap-fit";
import { salaryUsage } from "./salary-cap";
import type { ValuesSnapshot } from "./snapshot-types";

/** Lock of the last game of a lineup period (its start minus the lead), null without a game. */
export function lastLockMs(index: ScheduleIndex, period: number, minutesBefore: number): number | null {
  const games = index.byPeriod.get(period);
  if (!games?.size) return null;
  let last = Number.NEGATIVE_INFINITY;
  for (const g of games.values()) last = Math.max(last, Date.parse(g.startUTC));
  return last - minutesBefore * 60_000;
}

/**
 * Game lock (each player locks `minutesBefore` his own game): the lineup
 * period to set now is the first whose last game has not locked, so today's
 * lineup stays the target all evening.
 */
export function gameLockTarget<P extends IsoPeriod>(
  periods: P[],
  index: ScheduleIndex,
  nowMs: number,
  minutesBefore: number,
): P | null {
  return targetLineupPeriod(periods, nowMs, (p) => lastLockMs(index, p.number, minutesBefore));
}

/**
 * Who is locked in the target period (his game's lock has passed: the
 * optimizer holds him where he is) and the plan's `locks` block: the earliest
 * lock still ahead among this team's players who play in it, else that
 * period's last lock when the plan moves to the next day.
 */
export function gameLocks(a: {
  roster: readonly RosterEntry[];
  values: ValuesSnapshot;
  index: ScheduleIndex;
  target: { number: number } | null;
  nowMs: number;
  minutesBefore: number;
}): { lockedIds: Set<string>; locks: NonNullable<DailyPlan["locks"]> } {
  const lead = a.minutesBefore * 60_000;
  const targetGames = a.target ? a.index.byPeriod.get(a.target.number) : undefined;
  const lockOf = (id: string): number | null => {
    const g = targetGames?.get(a.values.players[id]?.t ?? "");
    return g ? Date.parse(g.startUTC) - lead : null;
  };
  const lockedIds = new Set(a.roster.map((r) => r.id).filter((id) => (lockOf(id) ?? Number.POSITIVE_INFINITY) <= a.nowMs));
  const ahead = a.roster.map((r) => lockOf(r.id)).filter((t): t is number => t !== null && t > a.nowMs);
  const lastMs = a.target ? lastLockMs(a.index, a.target.number, a.minutesBefore) : null;
  const nextMs = ahead.length ? Math.min(...ahead) : lastMs !== null && lastMs > a.nowMs ? lastMs : null;
  return {
    lockedIds,
    locks: {
      minutesBefore: a.minutesBefore,
      next: nextMs === null ? null : new Date(nextMs).toISOString(),
      last: lastMs === null ? null : new Date(lastMs).toISOString(),
      locked: [...lockedIds],
    },
  };
}

export const PLAN_KIT: PlanKit = { salaryUsage, gameLockTarget, gameLocks, capFit: capFitAdvice, planCapFit, withCapFit: planWithCapFit };

/** The roster after the salary-cap fit's moves; a player whose game has locked stays where he is. */
export function rosterAfterCapFit(
  roster: readonly RosterEntry[],
  moves: readonly CapFitMove[],
  locked: ReadonlySet<string> = new Set(),
): RosterEntry[] {
  const to = new Map(moves.filter((m) => !locked.has(m.id)).map((m) => [m.id, m.to]));
  return roster.map((r) => (to.has(r.id) ? { ...r, status: to.get(r.id)!, slot: "" } : r));
}

/**
 * One plan for a salary-cap league (audit 2026-11-20, Vegas at 25 counted for
 * 23 spots: the fit sent Bear and Hinds down while the lineup played them):
 * the fit first, then the whole plan — lineup, legality, alerts, waivers — on
 * the roster after its moves. The fit and the salary line stay those of the
 * roster as it is; each player keeps his current status (the moves start
 * there), and a lineup move of a called-up player starts from the Minors.
 */
export function planWithCapFit(input: PlanInputs, plan: DailyPlan, fit: DailyPlan["capFit"]): DailyPlan {
  if (!fit?.moves.length) return { ...plan, capFit: fit };
  const roster = input.state.rosters[input.teamId] ?? [];
  const fitted = rosterAfterCapFit(roster, fit.moves, new Set(plan.locks?.locked ?? []));
  const after = buildDailyPlan({
    ...input,
    state: { ...input.state, rosters: { ...input.state.rosters, [input.teamId]: fitted } },
    deferCapFit: true,
  });
  const before = new Map(roster.map((r) => [r.id, r.status]));
  const up = new Set(fit.moves.filter((m) => m.to === "RESERVE").map((m) => m.id));
  const fromBefore = (l: PlanLineup): PlanLineup => ({
    ...l,
    moves: l.moves.map((m) => (up.has(m.id) && m.from === "RESERVE" ? { ...m, from: before.get(m.id) ?? m.from } : m)),
  });
  const players = { ...plan.players, ...after.players };
  for (const m of fit.moves) {
    const st = before.get(m.id);
    if (players[m.id] && st) players[m.id] = { ...players[m.id]!, st };
  }
  return {
    ...after,
    lineup: after.lineup ? fromBefore(after.lineup) : null,
    baseLineup: fromBefore(after.baseLineup),
    salary: plan.salary,
    capFit: fit,
    capFitApplied: true,
    players,
  };
}
