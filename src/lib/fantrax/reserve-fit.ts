/**
 * Who of a counted roster (Active + Reserve) can sit in an Active seat: a
 * maximum fill of the league's seats by position (augmenting paths: a player
 * seated earlier moves to another of his positions when that seats one
 * more). Everyone else sits in Reserve, so a counted roster is legal only
 * when that rest fits the Reserve limit. Slapshot (C4 LW4 RW4 D6 G2, Reserve
 * 3): with one counted goalie the second G seat stays empty, and 23 counted
 * players leave 4 in Reserve (audit 2026-11-20, Vegas: the cap fit called
 * that roster legal and the brief said « conforme »).
 *
 * Small on purpose: the salary-cap fit runs it on every roster it tries, and
 * the decision brief on each add it proposes.
 */

/** How many of `players` (each his eligible slot ids) the seats can hold at once. */
export function seatedCount(players: ReadonlyArray<readonly string[]>, slots: Readonly<Partial<Record<string, number>>>): number {
  const holders: Record<string, number[]> = {};
  const place = (i: number, seen: Set<string>): boolean => {
    for (const s of players[i]!) {
      if (seen.has(s) || !(slots[s]! > 0)) continue;
      seen.add(s);
      const hs = (holders[s] ??= []);
      if (hs.length < slots[s]!) {
        hs.push(i);
        return true;
      }
      for (let k = 0; k < hs.length; k++) {
        if (place(hs[k]!, seen)) {
          hs[k] = i;
          return true;
        }
      }
    }
    return false;
  };
  let n = 0;
  for (let i = 0; i < players.length; i++) if (place(i, new Set())) n++;
  return n;
}

/** Counted players the seats leave over the Reserve limit (0: the roster can be set legally). */
export function reserveExcess(
  players: ReadonlyArray<readonly string[]>,
  slots: Readonly<Partial<Record<string, number>>>,
  maxReserve: number,
): number {
  return Math.max(0, players.length - seatedCount(players, slots) - maxReserve);
}
