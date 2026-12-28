import { rosterPeriodsIn, torontoDate, torontoDateOfIso } from "./dates";
import type { LeagueSnapshot, StateSnapshot, ValuesSnapshot, ScheduleSnapshot } from "./snapshot-types";

export function sundayBudget(max: number | null, used: number | null, planned: number | null) {
  if (max == null || used == null || !Number.isInteger(max) || max < 1 || !Number.isInteger(used) || used < 0) return null;
  const left = Math.max(0, max - used);
  const safe = Math.max(0, left - 1);
  const cut = planned != null && Number.isInteger(planned) && planned >= 0 ? Math.max(0, planned - safe) : null;
  return { left, safe, cut, blocked: used >= max };
}

/** By lineup date, not UTC date or the planner's next unlocked period.
 *  In particular, Saturday after the lock still belongs to this week. */
export function weekUsage(league: LeagueSnapshot, state: StateSnapshot, values: ValuesSnapshot,
  schedule: ScheduleSnapshot, teamId: string, now: number) {
  const today = torontoDate(now);
  const sp = league.scoringPeriods.find(p => {
    const days = rosterPeriodsIn(league.rosterPeriods, p);
    return days.length && torontoDateOfIso(days[0]!.start) <= today && today <= torontoDateOfIso(days[days.length - 1]!.start);
  });
  if (!sp) return null;
  const days = rosterPeriodsIn(league.rosterPeriods, sp);
  const last = days[days.length - 1]!;
  const finalDate = torontoDateOfIso(last.start);
  const priorLock = days[days.length - 2]?.start;
  const samePeriod = state.scoringPeriod === sp.number;
  const cap = samePeriod && (state.fxpaOk || !!state.capsReadAt) ? state.caps[teamId] : undefined;
  const stamp = Date.parse(state.capsReadAt ?? state.fetchedAt);
  const fresh = !!cap && stamp <= now && now - stamp <= 12 * 3600000 && torontoDate(stamp) === today;
  const active = (state.rosters[teamId] ?? []).filter(r => r.status === "ACTIVE");
  const usable = schedule.games.length > 0 && active.length > 0 && active.every(r => !!values.players[r.id]?.t);
  // Conservative upper bound for the CURRENT starters. Include uncertain goalie starts.
  const dates = days.slice(0, -1).filter(d => Date.parse(d.start) > now);
  const remaining = dates.map(d => {
    const clubs = new Set<string>();
    for (const [t,a,b] of schedule.games) {
      const ms = Date.parse(t);
      if (ms >= Date.parse(d.start) && ms <= Date.parse(d.end)) { clubs.add(a); clubs.add(b); }
    }
    const playing = active.filter(r => clubs.has(values.players[r.id]?.t ?? ""));
    const gs = playing.filter(r => r.slot === "G").length;
    return { day: torontoDateOfIso(d.start), gp: playing.length - gs, gs };
  });
  const locked = days.some(d => torontoDateOfIso(d.start) === today && Date.parse(d.start) <= now);
  return {
    number: sp.number, first: torontoDateOfIso(days[0]!.start), finalDate, today, priorLock, locked,
    gpMax: sp.gpMax ?? cap?.gpMax ?? null, gsMax: sp.gsMax ?? cap?.gsMax ?? null,
    gp: fresh ? cap.gp : null, gs: fresh ? cap.gs : null, fresh, remaining, usable,
    lastDay: today === finalDate,
  };
}
