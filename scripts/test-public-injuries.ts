/**
 * The public injury report over a Fantrax snapshot (public-injuries.ts):
 * it takes over only where the league's own icons are older or never
 * published, replaces only the injury-type icons, and reads as healthy a
 * player it no longer lists. Then the plan on it: an injured player is no
 * captain, an injured IR player is not « healthy on IR », an injured active
 * player is a dead seat. Run: npx tsx scripts/test-public-injuries.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CAPTAINS_DYNASTY, FANTRAX_DEFAULT_TEAM_ID, FANTRAX_ICON, NHL_SEASON_ID } from "../src/lib/fantrax/config";
import { buildDailyPlan } from "../src/lib/fantrax/daily-plan";
import { injuryIcon, publicInjuriesApply, withPublicInjuries, type PublicInjuries } from "../src/lib/fantrax/public-injuries";
import { buildPublicInjuries } from "../src/lib/fantrax/public-injuries-build";
import type { LeagueSnapshot, ScheduleSnapshot, StateSnapshot, ValuesSnapshot } from "../src/lib/fantrax/snapshot-types";

const load = <T>(f: string): T => JSON.parse(readFileSync(f, "utf8")) as T;

assert.equal(injuryIcon("Out"), FANTRAX_ICON.injured);
assert.equal(injuryIcon("Injured Reserve"), FANTRAX_ICON.nhlInjuredReserve);
assert.equal(injuryIcon("Day-To-Day"), FANTRAX_ICON.dayToDay);
assert.equal(injuryIcon("Suspension"), FANTRAX_ICON.suspended);

// ---- built from players.json through every league's id map
const built = buildPublicInjuries(
  {
    inSeasonAt: "2026-11-20T12:00:00Z",
    players: [
      { id: 1, inSeason: { injury: { status: "Out", returnDate: "2026-12-15", since: "2026-11-14" } } },
      { id: 2, inSeason: { injury: null } },
      { id: 3, inSeason: { injury: { status: "Day-To-Day", returnDate: null, since: null } } },
      { id: 4 },
    ],
  },
  [{ fa: 1, fb: 2 }, { fa: 1, fc: 3 }],
);
assert.deepEqual(built, { at: "2026-11-20T12:00:00Z", source: "espn", players: { fa: { s: "Out", ret: "2026-12-15", since: "2026-11-14" }, fc: { s: "Day-To-Day" } } });

// ---- when it takes over
const report: PublicInjuries = { at: "2026-11-20T12:00:00Z", source: "espn", players: { hurt: { s: "Out" }, dtd: { s: "Day-To-Day" } } };
const base = {
  fetchedAt: "2026-11-20T06:00:00Z",
  fxpaOk: true,
  icons: { hurt: ["31"], healed: [FANTRAX_ICON.injured, FANTRAX_ICON.minorsEligible], minors: [FANTRAX_ICON.minorLeagues] },
} as unknown as StateSnapshot;
assert(!publicInjuriesApply(base, report), "fresh league icons stand");
assert.equal(withPublicInjuries(base, report), base, "and the snapshot is unchanged");
assert(!publicInjuriesApply(base, null), "no report, no change");
assert(!publicInjuriesApply(base, { ...report, at: "garbage" }), "an undated report never takes over");
const old = { ...base, fetchedAt: "2026-10-03T05:15:00Z" } as StateSnapshot;
assert(publicInjuriesApply(old, report), "a 48-day-old snapshot yields to the report");
assert(publicInjuriesApply({ ...base, fxpaOk: false }, report), "a league without fxpa icons always reads the report");
const over = withPublicInjuries(old, report);
assert.equal(over.injuriesAt, report.at, "the icons are dated by the report");
assert.deepEqual(over.icons.hurt, ["31", FANTRAX_ICON.injured], "listed: the injury icon, other icons kept");
assert.deepEqual(over.icons.healed, [FANTRAX_ICON.minorsEligible], "no longer listed: healthy (his old injury icon goes)");
assert.deepEqual(over.icons.minors, [FANTRAX_ICON.minorLeagues], "a minor-league assignment is not the report's to clear");
assert.deepEqual(over.icons.dtd, [FANTRAX_ICON.dayToDay]);

// ---- the plan on the committed Captains snapshot, 48 days on
const state = load<StateSnapshot>("public/fantrax/state.json");
const values = load<ValuesSnapshot>("public/fantrax/values.json");
const league = load<LeagueSnapshot>("src/data/fantrax/league.json");
const schedule = load<ScheduleSnapshot>(`public/fantrax/schedule-${NHL_SEASON_ID}.json`);
const roster = state.rosters[FANTRAX_DEFAULT_TEAM_ID] ?? [];
const onIr = roster.find((r) => r.status === "INJURED_RESERVE");
const active = roster.filter((r) => r.status === "ACTIVE" && values.players[r.id] && !values.players[r.id]!.e.split(",").includes("G"));
const nowMs = Date.parse(state.fetchedAt) + 48 * 86_400_000;
const at = new Date(nowMs - 3_600_000).toISOString();
if (onIr && active.length >= 2) {
  // Everyone healthy but one IR player and one active skater, both out.
  const hurt = active[0]!.id;
  const rep: PublicInjuries = { at, source: "espn", players: { [onIr.id]: { s: "Out" }, [hurt]: { s: "Injured Reserve" } } };
  const st = withPublicInjuries(state, rep);
  const plan = buildDailyPlan({ league, state: st, values, schedule, teamId: FANTRAX_DEFAULT_TEAM_ID, nowMs, config: CAPTAINS_DYNASTY });
  assert.equal(plan.injuriesAt, at, "the plan carries the report's date");
  assert(!plan.legality.healthyOnIr.includes(onIr.id), "an injured IR player is not « healthy on IR »");
  assert(!plan.captains.some((c) => c.id === hurt), "an injured player is never a captain");
  assert(plan.legality.dead.some((d) => d.id === hurt), "an injured active player is a dead seat");
  assert(!(plan.lineup?.slots ?? []).some((x) => x.id === hurt && x.value > 0), "and scores nothing tonight");
}
console.log("OK: public injury report (build, takeover rule, icons, plan on it)");
