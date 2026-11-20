/**
 * Public injury report (ESPN's, which `season:update` reads into
 * players.json every run) laid over a Fantrax snapshot's status icons.
 *
 * Fantrax's own icons come from fxpa: Slapshot never publishes them, and a
 * Captains snapshot restored after a failed check kept those of 3 October
 * for seven weeks (audit 2026-11-20: an injured MacKinnon advised as
 * captain, Montembeault and Geekie « healthy on IR »). The public report is
 * read by its own step, so it is fresh whenever a league's snapshot is not.
 *
 * Rule: the league's icons stand while they are fresh (fxpa answered within
 * `PUBLIC_INJURY_TAKEOVER_MS` of the report). Otherwise the report replaces
 * every injury-type icon (day-to-day, NHL IR, out, suspended) — a player it
 * no longer lists is healthy — and the other icons (minor leagues, NHL free
 * agent, inactive, minors-eligible) are kept.
 */
import { FANTRAX_ICON } from "./config";
import type { StateSnapshot } from "./snapshot-types";

export interface PublicInjury {
  /** ESPN status: "Out", "Injured Reserve", "Day-To-Day", "Suspension"… */
  s: string;
  /** Expected return (YYYY-MM-DD) when ESPN gives one. */
  ret?: string;
  /** Since (YYYY-MM-DD). */
  since?: string;
}

/** public/fantrax/injuries.json — by Fantrax id (shared by every Fantrax league). */
export interface PublicInjuries {
  /** When the report was read (players.json `inSeasonAt`). */
  at: string;
  source: "espn";
  players: Record<string, PublicInjury>;
}

/** Fantrax icons are no longer trusted once the report is this much newer. */
export const PUBLIC_INJURY_TAKEOVER_MS = 24 * 3_600_000;

/** The injury-type icons the report owns when it takes over. */
const INJURY_ICONS: readonly string[] = [
  FANTRAX_ICON.dayToDay,
  FANTRAX_ICON.nhlInjuredReserve,
  FANTRAX_ICON.injured,
  FANTRAX_ICON.suspended,
];

/** The Fantrax icon an ESPN status stands for. */
export function injuryIcon(status: string): string {
  const s = status.toLowerCase();
  if (s.startsWith("susp")) return FANTRAX_ICON.suspended;
  if (s.includes("injured reserve") || s === "ir" || s === "ltir") return FANTRAX_ICON.nhlInjuredReserve;
  if (s.startsWith("out")) return FANTRAX_ICON.injured;
  return FANTRAX_ICON.dayToDay;
}

/** The report takes over this snapshot's injury icons (see the module note). */
export function publicInjuriesApply(state: Pick<StateSnapshot, "fetchedAt" | "fxpaOk">, inj: PublicInjuries | null | undefined): boolean {
  if (!inj) return false;
  const at = Date.parse(inj.at);
  if (!Number.isFinite(at)) return false;
  if (!state.fxpaOk) return true;
  const fetched = Date.parse(state.fetchedAt);
  return !Number.isFinite(fetched) || at - fetched > PUBLIC_INJURY_TAKEOVER_MS;
}

/**
 * The snapshot with the report's icons when it takes over (else unchanged).
 * `injuriesAt` then dates the injury icons.
 */
export function withPublicInjuries(state: StateSnapshot, inj: PublicInjuries | null | undefined): StateSnapshot {
  if (!inj || !publicInjuriesApply(state, inj)) return state;
  const icons: Record<string, string[]> = {};
  for (const [id, list] of Object.entries(state.icons)) {
    const kept = list.filter((i) => !INJURY_ICONS.includes(i));
    if (kept.length) icons[id] = kept;
  }
  for (const [id, p] of Object.entries(inj.players)) {
    const icon = injuryIcon(p.s);
    icons[id] = [...(icons[id] ?? []).filter((i) => i !== icon), icon];
  }
  return { ...state, icons, injuriesAt: inj.at };
}
