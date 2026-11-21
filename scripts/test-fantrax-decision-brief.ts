import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CAPTAINS_DYNASTY, SLAPSHOT } from "../src/lib/fantrax/config";
import type { DailyPlan } from "../src/lib/fantrax/daily-plan";
import { briefSource, decisionBrief, BRIEF_REFRESH_MS } from "../src/lib/fantrax/decision-brief";
import type { LeagueSnapshotBundle } from "../src/lib/fantrax/league-client";
import type { LiveOverlay } from "../src/lib/fantrax/live";

const load = <T>(file: string): T => JSON.parse(readFileSync(file, "utf8")) as T;
const base = load<DailyPlan>("src/data/fantrax/today.json");
// The committed snapshot, dated as the one this test was written on
// (2026-10-03, before `now`): a daily sync moves its dates past `now`, and a
// future date is "unknown", never "stale".
const SNAPSHOT_AT = "2026-10-03T05:15:32.846Z";
const bundle: LeagueSnapshotBundle = {
  league: load("src/data/fantrax/league.json"),
  state: { ...load<LeagueSnapshotBundle["state"]>("public/fantrax/state.json"), fetchedAt: SNAPSHOT_AT },
  values: { ...load<LeagueSnapshotBundle["values"]>("public/fantrax/values.json"), projectionsAt: SNAPSHOT_AT },
  schedule: load("public/fantrax/schedule-20262027.json"),
  contracts: null,
};
const now = Date.parse("2026-10-29T16:00:00Z");
const recent = new Date(now - 60_000).toISOString();
assert.equal(briefSource("rosters", "garbage", now).status, "unknown", "invalid dates cannot look fresh");
assert.equal(briefSource("rosters", new Date(now + 60_000).toISOString(), now).status, "unknown", "future dates cannot look fresh");
assert.equal(briefSource("rosters", recent, null).status, "unknown", "SSR has no clock for freshness");
assert.equal(briefSource("rosters", recent, now, false).status, "unknown", "a successful timestamp cannot validate missing data");
assert.equal(briefSource("rosters", new Date(now - BRIEF_REFRESH_MS.rosters).toISOString(), now).status, "fresh", "refresh boundary is inclusive");
assert.equal(briefSource("rosters", new Date(now - BRIEF_REFRESH_MS.rosters - 1).toISOString(), now).status, "stale", "refresh boundary expires");

const plan = structuredClone(base);
plan.target = { rosterPeriod: 99, start: "2026-10-29T23:00:00Z", end: "2026-10-30T16:00:00Z", date: "2026-10-29" };
plan.lineup = { total: 12.5, captain: null, moves: [{ id: "projected", from: "RESERVE", to: "C" }], slots: [
  { slot: "C", id: "projected", value: 9, game: { startUTC: "2026-10-29T23:00:00Z", opp: "MTL", home: true } },
  { slot: "D", id: "fallback", value: 3.5, game: null },
  { slot: "G", id: null, value: 0, game: null },
] };
plan.alerts = [];
plan.goalies = [];
plan.salary = null;
plan.capFit = null;
plan.cap = null;
plan.waivers.targets = [];
const live: LiveOverlay = {
  fetchedAt: recent,
  rosterPeriod: 99,
  rosters: { [plan.teamId]: [
    { id: "projected", slot: "C", status: "ACTIVE" },
    { id: "fallback", slot: "D", status: "ACTIVE" },
    { id: "unknown", slot: "", status: "MINORS" },
  ] },
  draft: null,
  draftAt: null,
  recent: [],
};
plan.players = {
  projected: { n: "Modèle", t: "MTL", e: "C", st: "ACTIVE", fpg: 9, src: "proj" },
  fallback: { n: "Repli", t: "MTL", e: "D", st: "ACTIVE", fpg: 3.5, src: "prior" },
  fa: { n: "Autonome", t: "MTL", e: "C", st: "FA", fpg: 5, src: "proj" },
};
const args = { plan, config: CAPTAINS_DYNASTY, bundle, live, nowMs: now };
const brief = decisionBrief(args);
assert.equal(brief.sources.find((s) => s.id === "rosters")?.status, "fresh", "live roster has its own clock even after snapshot rosterPeriod");
assert.equal(brief.sources.find((s) => s.id === "rosters")?.live, true);
assert.equal(brief.sources.find((s) => s.id === "projections")?.status, "stale", "live rosters cannot refresh projection timestamp");
assert.equal(brief.sources.find((s) => s.id === "injuries")?.at, bundle.state.fetchedAt, "injury timestamp remains the snapshot date");
assert.deepEqual(brief.coverage, { projected: 1, prior: 1, unknown: 1, total: 3 }, "coverage counts the roster, including unknown ids, not free-agent targets");
assert.equal(brief.lineupPoints, 12.5);
assert.equal(brief.playing, 1, "occupied no-game slots do not count as games");
assert.equal(brief.occupied, 2);
assert.equal(brief.seats, 3);
assert.equal(brief.moves, 1);
assert.equal(brief.nextLock, plan.target.start, "period-lock leagues use period start");

const mismatched = decisionBrief({ ...args, live: { ...live, rosterPeriod: 98 } });
assert.equal(mismatched.sources.find((s) => s.id === "rosters")?.live, false, "a live roster from the wrong period cannot be labelled current");
const noTarget = decisionBrief({ ...args, plan: { ...plan, target: null } });
assert.equal(noTarget.lineupPoints, null, "without target, do not show the old lineup as today's points");
assert.equal(noTarget.moves, null);
assert.equal(noTarget.nextLock, null);
assert(!noTarget.actions.some((a) => a.id === "lineup"), "without target, no stale lineup movement instruction");
const expired = decisionBrief({ ...args, nowMs: Date.parse(plan.target.end) });
assert.equal(expired.lineupPoints, null, "the target end is exclusive");
assert.equal(expired.nextLock, null);
const periodLocked = decisionBrief({ ...args, nowMs: Date.parse(plan.target.start) });
assert.equal(periodLocked.lineupPoints, null, "a period-lock lineup expires at puck drop, not tomorrow's period end");
assert.equal(periodLocked.moves, null);
assert(!periodLocked.actions.some((a) => a.id === "lineup"));
const noBundle = decisionBrief({ ...args, bundle: null, live: null });
assert.equal(noBundle.sources.find((s) => s.id === "projections")?.status, "unknown");
assert.equal(noBundle.coverage.total, 2, "fallback plan coverage excludes FA players");
const noClock = decisionBrief({ ...args, nowMs: null });
assert(noClock.sources.every((s) => s.status === "unknown"));
assert.equal(noClock.lineupPoints, null);

const gameLock = "2026-10-29T22:55:00Z";
const perGame = decisionBrief({ ...args, config: SLAPSHOT, plan: { ...plan, locks: { minutesBefore: 5, next: gameLock, last: gameLock, locked: [] } } });
assert.equal(perGame.nextLock, gameLock, "per-game locks use the actual next player lock");
assert(!perGame.sources.some((s) => s.id === "caps"), "no counter tile for a league with no games cap");
assert.equal(perGame.sources.find((s) => s.id === "injuries")?.available, false, "closed fxpa does not acquire injury knowledge from a live roster");
assert.equal(perGame.sources.find((s) => s.id === "injuries")?.availability, "not-published", "an unsupported source is distinguished from a temporary read failure");
const failedFxpa = decisionBrief({ ...args, bundle: { ...bundle, state: { ...bundle.state, fxpaOk: false } } });
assert.equal(failedFxpa.sources.find((s) => s.id === "injuries")?.availability, "unavailable", "a failed fxpa read does not claim the league never publishes injuries");
const passedLock = decisionBrief({ ...args, config: SLAPSHOT, plan: { ...plan, locks: { minutesBefore: 5, next: recent, last: recent, locked: [] } } });
assert.equal(passedLock.nextLock, null, "do not advertise a passed game lock as upcoming");
assert.equal(passedLock.lineupPoints, null, "a per-game lineup expires at its last lock");
const lastGameLock = "2026-10-30T02:55:00Z";
const betweenGames = decisionBrief({ ...args, config: SLAPSHOT, nowMs: Date.parse("2026-10-30T00:00:00Z"), plan: { ...plan, locks: { minutesBefore: 5, next: lastGameLock, last: lastGameLock, locked: ["projected"] } } });
assert.equal(betweenGames.lineupPoints, 12.5, "per-game leagues keep the period actionable between first and last games");
assert.equal(betweenGames.nextLock, lastGameLock);
const malformedLock = decisionBrief({ ...args, config: SLAPSHOT, plan: { ...plan, locks: { minutesBefore: 5, next: "2027-10-29T22:55:00Z", last: gameLock, locked: [] } } });
assert.equal(malformedLock.nextLock, null, "a lock outside the targeted period cannot appear as the next lock");

const waiverPlan = structuredClone(plan);
waiverPlan.waivers.claimsLeft = null;
waiverPlan.waivers.targets = [{ id: "fa", status: "FA", delta: 3.25, ros: -1, rental: true, days: 2, fpg: 5, drop: { id: "fallback", action: "drop", fpg: 3.5 } }];
const waiver = decisionBrief({ ...args, plan: waiverPlan }).actions.find((a) => a.id === "waiver");
assert(waiver?.detail.includes("valeur dynastie"), "a release warning accompanies the projected pickup gain");
assert(waiver?.detail.includes("inconnues"), "unknown claims do not mean unlimited claims");
assert(waiver?.detail.includes("temporaire"), "a rental says its later cost");
waiverPlan.waivers.claimsLeft = 0;
assert(!decisionBrief({ ...args, plan: waiverPlan }).actions.some((a) => a.id === "waiver"), "no pickup priority after claims run out");
assert(!decisionBrief({ ...args, config: SLAPSHOT, plan: waiverPlan }).actions.some((a) => a.id === "waiver"), "closed-fxpa league gets no unsupported ballottage tab");

// ---- a fresh snapshot: the brief names each move (audit 2026-11-20)
const freshBundle: LeagueSnapshotBundle = {
  ...bundle,
  state: { ...bundle.state, fetchedAt: recent, fxpaOk: true },
  values: { ...bundle.values, projectionsAt: recent },
  schedule: { ...bundle.schedule, updatedAt: recent },
};
const concrete = structuredClone(plan);
concrete.cap = null;
concrete.lineup!.captain = { id: "projected", value: 13.5, gain: 4.5 };
concrete.lineup!.slots[0] = { ...concrete.lineup!.slots[0]!, slot: "Skt" };
concrete.alerts = [{ level: "error", code: "dead-active", ids: ["fallback"], slot: "D", detail: "injured", to: "INJURED_RESERVE" }];
const fresh = decisionBrief({ ...args, plan: concrete, bundle: freshBundle });
assert(!fresh.staleSnapshot && fresh.injuriesTrusted);
const lineupAction = fresh.actions.find((a) => a.id === "lineup");
assert.deepEqual(lineupAction?.steps, ["Modèle : Réserve → C"], "the lineup action carries the move itself");
assert(lineupAction?.title.includes("avant"), "and the lock it must beat");
assert.equal(fresh.actions.find((a) => a.id === "captain")?.title, "Capitaine ce soir : Modèle", "one captain: tonight's Skt");
assert(fresh.actions.find((a) => a.id === "roster")?.steps?.[0]?.startsWith("Repli : D → Blessés (IR)"), "a dead player's fix is named");
assert(!fresh.actions.some((a) => a.id === "stale"), "no stale banner on a fresh snapshot");

// ---- too many in Reserve now, within the limit once tonight's moves are made
const busy = structuredClone(concrete);
busy.alerts = [{ level: "error", code: "roster-limit", detail: "too-many-reserve", count: 4, limit: 3 }];
busy.legality = { ...busy.legality, counts: { ...busy.legality.counts, counted: 4, active: 0, reserve: 4 } };
busy.lineup!.slots = [
  { slot: "C", id: "a", value: 1, game: null },
  { slot: "D", id: "b", value: 1, game: null },
];
assert(!decisionBrief({ ...args, plan: busy, bundle: freshBundle }).actions.some((a) => a.id === "roster"), "a Reserve excess the lineup moves fix is not a second order");
busy.legality = { ...busy.legality, counts: { ...busy.legality.counts, counted: 5, reserve: 5 } };
busy.lineup!.slots = [{ slot: "C", id: "a", value: 1, game: null }];
assert(decisionBrief({ ...args, plan: busy, bundle: freshBundle }).actions.some((a) => a.id === "roster"), "one the lineup leaves is still said");

// ---- a 48-day-old snapshot: banner first, its icon-based advice set aside
const old = decisionBrief({ ...args, plan: { ...concrete, cap: { gp: 0, gpMax: 45, gs: 0, gsMax: 7, projectedGp: 50, projectedGs: 6, gpBinds: true, gsBinds: false, known: false } }, bundle: { ...freshBundle, state: { ...freshBundle.state, fetchedAt: new Date(now - 48 * 86_400_000).toISOString() } } });
assert.equal(old.actions[0]?.id, "stale", "an old snapshot says so first");
assert(old.staleSnapshot && !old.injuriesTrusted);
assert(!old.actions.some((a) => a.id === "data"), "one data warning, not two");
assert(!old.actions.some((a) => a.id === "roster"), "no « move the injured player » from 48-day-old icons");
assert(!old.actions.some((a) => a.id === "games-cap"), "no games-cap advice from unread counters");
const reported = decisionBrief({ ...args, plan: concrete, bundle: { ...freshBundle, state: { ...freshBundle.state, fetchedAt: new Date(now - 48 * 86_400_000).toISOString(), injuriesAt: recent } } });
assert(reported.injuriesTrusted && reported.actions.some((a) => a.id === "roster"), "a fresh public injury report restores the injury advice");
assert.equal(reported.sources.find((s) => s.id === "injuries")?.status, "fresh", "the injury source is the report's own read");

// ---- B9: a source the league never publishes is not « vérifier les données »
const slapFresh = decisionBrief({ ...args, config: SLAPSHOT, plan: { ...concrete, locks: { minutesBefore: 5, next: "2026-10-29T22:55:00Z", last: "2026-10-29T22:55:00Z", locked: [] } }, bundle: { ...freshBundle, state: { ...freshBundle.state, fxpaOk: false, injuriesAt: recent } } });
assert(!slapFresh.actions.some((a) => a.id === "data"), "unpublished waivers do not keep a permanent data warning");
// The rosters' quarter-hour clock is the live read's: an hour-old sync with
// no live read is not « vérifier les données » (Slapshot 2026-11-20), a
// day-and-a-half-old one is.
const slapPlan = { ...concrete, locks: { minutesBefore: 5, next: "2026-10-29T22:55:00Z", last: "2026-10-29T22:55:00Z", locked: [] } };
const slapState = (ageMs: number) => ({ ...freshBundle, state: { ...freshBundle.state, fxpaOk: false, injuriesAt: recent, fetchedAt: new Date(now - ageMs).toISOString() } });
const hourOld = decisionBrief({ ...args, live: null, config: SLAPSHOT, plan: slapPlan, bundle: slapState(3_600_000) });
assert.equal(hourOld.sources.find((s) => s.id === "rosters")?.status, "stale", "the roster tile still shows its age");
assert(!hourOld.actions.some((a) => a.id === "data"), "an hour-old sync without a live read is not a data warning");
const dayOld = decisionBrief({ ...args, live: null, config: SLAPSHOT, plan: slapPlan, bundle: slapState(30 * 3_600_000) });
assert(dayOld.actions.some((a) => a.id === "data"), "a 30-hour-old roster read is");

// ---- goalies: fewer healthy counted goalies than seats, and adds that fit the cap
const gPlan = structuredClone(concrete);
gPlan.players.g1 = { n: "Seul", t: "VGK", e: "G", st: "ACTIVE", fpg: 4, src: "proj" };
gPlan.players.g2 = { n: "Blessé", t: "VAN", e: "G", st: "RESERVE", fpg: 4, src: "proj", icons: ["30"] };
gPlan.players.g3 = { n: "Libre", t: "SEA", e: "G", st: "FA", fpg: 4, src: "proj" };
gPlan.goalies = [
  { id: "g1", pStart: 0.12, perStart: 4, value: 0.5, b2b: false, game: null },
  { id: "g2", pStart: 0, perStart: 4, value: 0, b2b: false, game: null },
];
gPlan.waivers.claimsLeft = null;
gPlan.waivers.targets = [{ id: "g3", status: "FA", delta: 6, ros: 10, days: 3, fpg: 4, drop: null }];
const need = decisionBrief({ ...args, config: SLAPSHOT, plan: gPlan, bundle: { ...freshBundle, state: { ...freshBundle.state, fxpaOk: false, injuriesAt: recent } } });
const gNeed = need.actions.find((a) => a.id === "goalie-need");
assert(gNeed?.title.includes("1 gardien compté en santé pour 2"), `the goalie shortage is said (${gNeed?.title})`);
assert(gNeed?.steps?.[0]?.includes("Libre"), "with the best free goalie");
assert.equal(gNeed?.tab, "joueurs", "closed-fxpa league: the free agents, not a ballottage tab");
const capped = { ...gPlan, salary: { room: [1] } as unknown as DailyPlan["salary"] };
const pricey = decisionBrief({ ...args, config: SLAPSHOT, plan: capped, bundle: { ...freshBundle, state: { ...freshBundle.state, fxpaOk: false, injuriesAt: recent }, contracts: { players: { g3: { c: [3] } } } as unknown as LeagueSnapshotBundle["contracts"] } });
assert(!pricey.actions.find((a) => a.id === "goalie-need")?.steps, "an add over the cap room is never proposed");
assert(!pricey.actions.some((a) => a.id === "waiver"), "nor as the best add");
// Two adds never release the same player (Vegas 2026-11-20: Brossoit for
// the goalie seat and Komarov as the best add, both « libérer Niederreiter »).
const dup = structuredClone(gPlan);
dup.waivers.targets = [
  { id: "g3", status: "FA", delta: 6, ros: 10, days: 3, fpg: 4, drop: { id: "fallback", action: "drop", fpg: 3.5 } },
  { id: "fa", status: "FA", delta: 5, ros: 10, days: 3, fpg: 5, drop: { id: "fallback", action: "drop", fpg: 3.5 } },
];
const dupBrief = decisionBrief({ ...args, config: SLAPSHOT, plan: dup, bundle: { ...freshBundle, state: { ...freshBundle.state, fxpaOk: false, injuriesAt: recent } } });
assert(dupBrief.actions.find((a) => a.id === "goalie-need")?.steps?.[0]?.includes("libérer Repli"), "the goalie add names its release");
assert(!dupBrief.actions.some((a) => a.id === "waiver"), "the best add is never a second release of the same player");
// A goalie the salary-cap fit calls up is a counted goalie.
const called = structuredClone(gPlan);
called.players.g4 = { n: "Rappelé", t: "SEA", e: "G", st: "MINORS", fpg: 3, src: "proj" };
called.goalies.push({ id: "g4", pStart: 0.3, perStart: 3, value: 0.9, b2b: false, game: null });
called.capFit = { moves: [{ id: "g4", to: "RESERVE" }], usedBefore: 90, usedAfter: 90, gain: null, legal: true, fix: "reserve" };
called.capFitApplied = true;
const calledBrief = decisionBrief({ ...args, config: SLAPSHOT, plan: called, bundle: { ...freshBundle, state: { ...freshBundle.state, fxpaOk: false, injuriesAt: recent } } });
assert(!calledBrief.actions.some((a) => a.id === "goalie-need"), "the fit's goalie call-up fills the second G seat");
assert(calledBrief.actions.find((a) => a.id === "cap-fit")?.title.includes("3 joueurs en réserve"), "the Reserve fix says why");

console.log("OK: Fantrax decision brief (source clocks, coverage, expiry, locks and pickup tradeoffs)");
