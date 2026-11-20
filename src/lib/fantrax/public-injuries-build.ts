/**
 * The public injury report by Fantrax id (scripts only: build:pages, the
 * sync's baked plan, league:revalue); the browser reads the file it writes.
 */
import type { PublicInjuries, PublicInjury } from "./public-injuries";

export interface ProjectedPlayer {
  id: number | string;
  inSeason?: { injury?: { status: string; returnDate?: string | null; since?: string | null } | null } | null;
}

/**
 * The report by Fantrax id, from players.json and the leagues' Fantrax → NHL
 * id maps (`nhl-ids.json`).
 */
export function buildPublicInjuries(
  players: { inSeasonAt?: string; generatedAt?: string; players: readonly ProjectedPlayer[] },
  idMaps: ReadonlyArray<Record<string, number>>,
): PublicInjuries {
  const fantraxOf = new Map<number, string[]>();
  for (const ids of idMaps) {
    for (const [fid, nhl] of Object.entries(ids)) {
      const list = fantraxOf.get(nhl) ?? [];
      if (!list.includes(fid)) list.push(fid);
      fantraxOf.set(nhl, list);
    }
  }
  const out: Record<string, PublicInjury> = {};
  for (const p of players.players) {
    const inj = p.inSeason?.injury;
    if (!inj?.status) continue;
    for (const fid of fantraxOf.get(Number(p.id)) ?? []) {
      out[fid] = {
        s: inj.status,
        ...(inj.returnDate ? { ret: inj.returnDate.slice(0, 10) } : {}),
        ...(inj.since ? { since: inj.since.slice(0, 10) } : {}),
      };
    }
  }
  const sorted = Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
  return { at: players.inSeasonAt ?? players.generatedAt ?? "", source: "espn", players: sorted };
}

