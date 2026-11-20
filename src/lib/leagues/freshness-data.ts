/**
 * Server-only: the dated inputs of a league as baked at build time, for the
 * late-data notice (src/lib/leagues/freshness.ts). A Fantrax league: its
 * last sync (rosters, plan, dynasty values). In season, every league also
 * its NHL projections, updated daily: the Light the Lamp board's
 * projections date, a Fantrax league's values.json `projectionsAt` (the
 * projections it was valued on). Before the season the projections are not
 * daily and are left out.
 */
import { readFileSync } from "fs";
import { join } from "path";
import { fantraxBaked } from "@/lib/fantrax/baked";
import { fmtDay } from "@/lib/fantrax/league-copy";
import type { DataStamp } from "./freshness";
import type { LeagueEntry } from "./registry";

const readJson = <T>(...parts: string[]): T | null => {
  try {
    return JSON.parse(readFileSync(join(process.cwd(), ...parts), "utf8")) as T;
  } catch {
    return null;
  }
};

let inSeasonMemo: boolean | null = null;
/** players.json carries `inSeasonAt` once the in-season update has run. */
function inSeason(): boolean {
  if (inSeasonMemo === null) inSeasonMemo = !!readJson<{ inSeasonAt?: string }>("src", "data", "players.json")?.inSeasonAt;
  return inSeasonMemo;
}

/** Public values.json of a Fantrax league (Captains at the root, every other league in its own folder). */
const VALUES_DIR: Record<string, string[]> = {
  "captains-dynasty": ["public", "fantrax"],
  slapshot: ["public", "fantrax", "slapshot"],
};

export function leagueDataStamps(entry: LeagueEntry): DataStamp[] {
  const out: DataStamp[] = [];
  if (entry.kind === "fantrax-points") {
    const at = fantraxBaked(entry.slug).today.dataAsOf;
    if (at) out.push({ what: "synchro Fantrax", iso: at, day: fmtDay(at) });
    const dir = VALUES_DIR[entry.slug];
    const proj = dir && inSeason() ? readJson<{ projectionsAt?: string }>(...dir, "values.json")?.projectionsAt : null;
    if (proj) out.push({ what: "projections LNH", iso: proj, day: fmtDay(proj) });
    return out;
  }
  if (inSeason()) {
    const board = readJson<{ source?: { projectionsGeneratedAt?: string } }>("public", "leagues", entry.profileSlug ?? entry.slug, "board.json");
    const at = board?.source?.projectionsGeneratedAt;
    if (at) out.push({ what: "projections LNH", iso: at, day: fmtDay(at) });
  }
  return out;
}
