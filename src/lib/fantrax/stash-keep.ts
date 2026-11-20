/**
 * Players « Libérer de la masse » never lists: the ones a G / D seat needs.
 * The page once advised sending down Vegas's only healthy counted goalie
 * (audit 2026-11-20). Its own module: only Mon équipe's cap card reads it.
 */
import { NON_PLAYING_ICONS } from "./config";
import type { FantraxRow } from "./table";

/**
 * Counted players whose group would have fewer counted players able to play
 * than its seats (`seats`, e.g. { G: 2, D: 6 }) without them. A player who
 * cannot play (no club, injured, in the minors) never fills a seat anyway,
 * so he is never kept.
 */
export function seatKeepers(
  rows: readonly FantraxRow[],
  counted: ReadonlyArray<{ id: string }>,
  seats: Partial<Record<string, number>>,
): Set<string> {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const playable = (id: string) => {
    const r = byId.get(id);
    return !!r && !!r.team && !r.icons.some((i) => NON_PLAYING_ICONS.includes(i));
  };
  const inGroup = new Map<string, number>();
  for (const e of counted) {
    if (!playable(e.id)) continue;
    for (const g of byId.get(e.id)!.groups) inGroup.set(g, (inGroup.get(g) ?? 0) + 1);
  }
  return new Set(
    counted
      .filter((e) => playable(e.id) && byId.get(e.id)!.groups.some((g) => seats[g] !== undefined && (inGroup.get(g) ?? 0) <= seats[g]!))
      .map((e) => e.id),
  );
}
