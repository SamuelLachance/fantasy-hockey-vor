/**
 * Salary-cap fit (`capFit`, cap-fit.ts): the rules on hand-made rosters, then
 * a guard on the committed Slapshot snapshot — on every team the advice is
 * at least as good over the rest of the season as the roster as it is and
 * as the rule by hand, legal whenever the rule by hand is, and never calls
 * up a prospect projected for no NHL game (unless the roster is under the
 * floor: then his cap hit is the point). The full measure is
 * scripts/backtest-cap-fit.ts (off CI).
 */
import { readFileSync } from "fs";
import { capFit, capFitByHand, countedValue, type CapFitPlayer } from "../src/lib/fantrax/cap-fit";
import { buildDailyPlan, planCapFit, type DailyPlan, type PlanKit } from "../src/lib/fantrax/daily-plan";
import { PLAN_KIT, planWithCapFit } from "../src/lib/fantrax/plan-kit";
import { eligibleSlots, SLAPSHOT, type SlotCounts, type SlotId } from "../src/lib/fantrax/config";
const eligibleSlotsOf = (e: string) => eligibleSlots(e, SLAPSHOT);
import { seasonFp } from "../src/lib/fantrax/draft-inputs";
import type { LineupCandidate } from "../src/lib/fantrax/lineup";
import { capFitLine } from "../src/lib/fantrax/salary-copy";
import { slapshotContracts } from "../src/lib/dynasty/slapshot-client";
import { reserveExcess, seatedCount } from "../src/lib/fantrax/reserve-fit";
import { decisionBrief } from "../src/lib/fantrax/decision-brief";

/** Lineup solves the fit may run on a committed Slapshot team (median / worst): see the snapshot block. */
const MAX_MEDIAN_SOLVES = 1200;
const MAX_SOLVES = 5000;

let failed = 0;
function assert(cond: unknown, msg: string) {
  if (!cond) {
    console.error(`FAIL: ${msg}`);
    failed++;
  }
}
const W1G1: SlotCounts = { C: 0, W: 1, F: 0, D: 0, Skt: 0, G: 1 };
const ORDER: SlotId[] = ["W", "G"];
const w = (id: string, v: number): LineupCandidate => ({ id, eligible: ["W"], status: "RESERVE", values: { W: v }, games: 1 });
const g = (id: string, v: number): LineupCandidate => ({ id, eligible: ["G"], status: "RESERVE", values: { G: v }, games: 1 });
const rules = { cap: 10, floor: 0, spots: 2, maxMinors: 5 };
const W2: SlotCounts = { C: 0, W: 2, F: 0, D: 0, Skt: 0, G: 0 };

// ---- over the cap: the star (9 M$) and a 2 M$ winger make 11 > 10. Two
// cheap wingers (5.5 a day) beat the star alone (5): send the star down.
{
  const players: CapFitPlayer[] = [
    { id: "star", status: "ACTIVE", hit: 9 },
    { id: "b", status: "ACTIVE", hit: 2 },
    { id: "c", status: "MINORS", hit: 2 },
  ];
  const day = [w("star", 5), w("b", 3), w("c", 2.5)];
  const res = capFit(players, rules, [day, day], [1, 1], W2, ["W"]);
  const moves = res.moves.map((m) => `${m.id}>${m.to}`).sort().join();
  assert(moves === "c>RESERVE,star>MINORS", `star down, c up (${moves})`);
  assert(res.legal && Math.abs(res.usedAfter - 4) < 1e-9, `legal at 4 M$ (${res.usedAfter})`);
  assert(Math.abs(res.after - 11) < 1e-9, `2 days x 5.5 (${res.after})`);
}

// ---- the Reserve limit (Vegas 2026-11-20: 23 counted, one goalie, Reserve
// 3 for 20 Active seats): the seats cannot hold a fourth winger, the second G
// seat stays empty, so 2 sit in a 1-seat Reserve. The Minors goalie with no
// game (no points to add) comes up anyway, for a bench winger.
{
  assert(seatedCount([["W"], ["W"], ["W", "G"], ["G"]], { W: 2, G: 1 }) === 3, "a W/G player moves to W so the G seats");
  assert(seatedCount([["LW", "RW"], ["LW"], ["RW"]], { LW: 1, RW: 1 }) === 2, "augmenting path across the wings");
  const W2G2: SlotCounts = { C: 0, W: 2, F: 0, D: 0, Skt: 0, G: 2 };
  const res3 = { cap: 100, floor: 0, spots: 5, maxMinors: 5, maxReserve: 1 };
  const players: CapFitPlayer[] = [
    ...["w1", "w2", "w3", "w4"].map((id) => ({ id, status: "ACTIVE", hit: 1, eligible: ["W"] })),
    { id: "g1", status: "ACTIVE", hit: 1, eligible: ["G"] },
    { id: "g2", status: "MINORS", hit: 1, eligible: ["G"] },
  ];
  const day = [w("w1", 3), w("w2", 2.5), w("w3", 2), w("w4", 1.5), g("g1", 2), g("g2", 0)];
  assert(reserveExcess(players.filter((p) => p.status !== "MINORS").map((p) => p.eligible!), W2G2, 1) === 1, "5 counted, 3 seated, Reserve 1: one over");
  const blind = capFit(players, { ...res3, maxReserve: undefined }, [day], [1], W2G2, ["W", "G"]);
  assert(blind.moves.length === 0 && blind.legal, "without the Reserve limit nothing moves (the old « conforme »)");
  const fit = capFit(players, res3, [day], [1], W2G2, ["W", "G"]);
  const moves = fit.moves.map((m) => `${m.id}>${m.to}`).sort().join();
  assert(fit.legal, `legal once the Reserve limit is a constraint (${moves})`);
  assert(fit.moves.some((m) => m.to === "MINORS" && (m.id === "w3" || m.id === "w4")), `a bench winger goes down (${moves})`);
  assert(Math.abs(fit.after - blind.after) < 1e-9, "at no lineup cost");
  // The same roster where the Minors goalie starts: calling him up is the fix.
  const fit2 = capFit(players, res3, [[...day.slice(0, 5), g("g2", 1)]], [1], W2G2, ["W", "G"]);
  const moves2 = fit2.moves.map((m) => `${m.id}>${m.to}`).sort().join();
  assert(fit2.legal && /^g2>RESERVE,w[34]>MINORS$/.test(moves2), `the goalie up, a bench winger down (${moves2})`);
}

// ---- the floor: 3 M$ counted under a 6 M$ floor; the call-up that reaches it.
{
  const players: CapFitPlayer[] = [
    { id: "a", status: "ACTIVE", hit: 3 },
    { id: "cheap", status: "MINORS", hit: 1 },
    { id: "vet", status: "MINORS", hit: 4 },
  ];
  const day = [w("a", 3), w("cheap", 2), w("vet", 1)];
  const res = capFit(players, { ...rules, floor: 6 }, [day], [1], W2, ["W"]);
  assert(res.legal && res.moves.some((m) => m.id === "vet" && m.to === "RESERVE"), `the floor calls up the veteran, not the better cheap one (${JSON.stringify(res.moves)})`);
}

// ---- lineup-aware: one goalie seat, already filled by a 4-point goalie. The
// rule by hand calls up the second-best season total (a 3.9 goalie); the fit
// calls up the winger who has a seat (2).
{
  const players: CapFitPlayer[] = [
    { id: "g1", status: "ACTIVE", hit: 1 },
    { id: "g2", status: "MINORS", hit: 1 },
    { id: "w1", status: "MINORS", hit: 1 },
  ];
  const day = [g("g1", 4), g("g2", 3.9), w("w1", 2)];
  const res = capFit(players, rules, [day], [1], W1G1, ORDER);
  assert(res.moves.map((m) => m.id).join() === "w1", `the winger, not a second goalie (${JSON.stringify(res.moves)})`);
  const hand = capFitByHand(players, rules, (id) => ({ g1: 4, g2: 3.9, w1: 2 })[id] ?? 0);
  assert(hand.has("g2") && !hand.has("w1"), "the rule by hand takes the goalie");
  assert(countedValue(new Set(["g1", "w1"]), [day], [1], W1G1, ORDER) > countedValue(hand, [day], [1], W1G1, ORDER), "and scores less");
}

// ---- the words: titled by what the moves fix, no doubled parenthesis.
{
  const line = capFitLine({ moves: [{ id: "a", to: "MINORS" }, { id: "b", to: "MINORS" }, { id: "c", to: "RESERVE" }], usedBefore: 70.9, usedAfter: 73.6, gain: 26.2, legal: true, fix: null }, (id) => id.toUpperCase());
  assert(line.startsWith("Mineures et réserve : ") && !line.includes("plafond"), `a legal roster's moves are not a cap fix: ${line}`);
  assert(line.includes("envoyer A et B aux mineures") && line.includes("rappeler C à la réserve") && line.includes("+26 points"), line);
  assert(!line.includes(") ("), `one parenthesis: ${line}`);
  const fix = capFitLine({ moves: [{ id: "a", to: "MINORS" }], usedBefore: 108, usedAfter: 99, gain: null, legal: true, fix: "cap" }, (id) => id);
  assert(fix.startsWith("Ajustement au plafond : ") && fix.includes("conforme") && !fix.includes("non conforme"), fix);
  assert(capFitLine({ moves: [{ id: "a", to: "RESERVE" }], usedBefore: 65, usedAfter: 71, gain: null, legal: true, fix: "floor" }, (id) => id).startsWith("Ajustement au plancher"), "the floor");
  const spots = capFitLine({ moves: [{ id: "a", to: "MINORS" }], usedBefore: 95, usedAfter: 94, gain: null, legal: false, fix: "spots" }, (id) => id);
  assert(spots.startsWith("Trop de joueurs comptés") && spots.endsWith("M$). L’effectif reste non conforme : il faudra aussi libérer ou ajouter un joueur.") && !spots.includes("))"), spots);
}

/**
 * One legal plan (audit 2026-11-20: the fit sent Bear and Hinds down while
 * the lineup played them, and Vegas stayed at 25 counted for 23 spots): the
 * lineup, legality and alerts are the roster's after the fit's moves.
 */
function singlePlan(tag: string, plan: DailyPlan, roster: ReadonlyArray<{ id: string; status: string }>) {
  const fit = plan.capFit!;
  assert(plan.capFitApplied === true, `${tag}: the plan is built after the fit`);
  const down = new Set(fit.moves.filter((m) => m.to === "MINORS").map((m) => m.id));
  const up = new Set(fit.moves.filter((m) => m.to === "RESERVE").map((m) => m.id));
  for (const l of [plan.lineup, plan.baseLineup]) {
    if (!l) continue;
    assert(!l.slots.some((x) => x.id && down.has(x.id)), `${tag}: nobody sent down is in the lineup`);
    for (const m of l.moves) if (up.has(m.id)) assert(m.from === "MINORS", `${tag}: a called-up player's lineup move starts in the Minors`);
  }
  const counted = roster.filter((r) => (down.has(r.id) ? false : up.has(r.id) || r.status === "ACTIVE" || r.status === "RESERVE")).length;
  if (fit.legal) {
    assert(counted <= SLAPSHOT.salaryCap!.countedSpots, `${tag}: ${counted} counted after the fit`);
    assert(!plan.alerts.some((a) => a.code === "over-max-after-moves"), `${tag}: no « portent à 25 » after a legal fit`);
    // Legal means the whole end state (Vegas 2026-11-20: « conforme » with 4
    // in a 3-seat Reserve): no Reserve / Active excess the lineup leaves.
    const left = plan.alerts.filter((a) => a.code === "roster-limit" && (a.detail === "too-many-reserve" || a.detail === "too-many-active") && !a.resolved);
    assert(left.length === 0, `${tag}: a legal fit leaves no Reserve excess after tonight's lineup (${left.map((a) => `${a.count}/${a.limit}`).join()})`);
  }
  for (const m of fit.moves) {
    const before = roster.find((r) => r.id === m.id)?.status;
    assert(!plan.players[m.id] || plan.players[m.id]!.st === before, `${tag}: ${m.id} keeps his current status in the plan (the move starts there)`);
  }
}

// ---- 25 counted for 23 spots: the fit and the lineup agree, end state legal.
{
  const J = (p: string) => JSON.parse(readFileSync(p, "utf8"));
  const league = J("src/data/fantrax/slapshot/league.json");
  const state = J("public/fantrax/slapshot/state.json");
  const values = J("public/fantrax/slapshot/values.json");
  const schedule = J("public/fantrax/slapshot/schedule-20262027.json");
  const dyn = J("public/fantrax/slapshot/dynasty.json");
  const contracts = slapshotContracts(dyn, Number(String(dyn.season).slice(0, 4)), dyn.params.cap.announced ?? []);
  const team = SLAPSHOT.defaultTeamId;
  const roster = (state.rosters[team] ?? []) as Array<{ id: string; status: string; slot: string }>;
  // Two Minors players with a projection called up to Reserve: 25 counted.
  const extra = roster
    .filter((r) => r.status === "MINORS" && values.players[r.id])
    .sort((a, b) => (values.players[b.id]?.gp ?? 0) - (values.players[a.id]?.gp ?? 0))
    .slice(0, 2)
    .map((r) => r.id);
  assert(extra.length === 2, "two Vegas Minors players to call up");
  if (extra.length === 2) {
    const over = roster.map((r) => (extra.includes(r.id) ? { ...r, status: "RESERVE", slot: "RESERVE" } : r));
    const st = { ...state, rosters: { ...state.rosters, [team]: over } };
    const nowMs = Date.parse(J("src/data/fantrax/slapshot/today.json").generatedAt);
    const plan = buildDailyPlan({ league, state: st, values, schedule, teamId: team, nowMs, config: SLAPSHOT, kit: PLAN_KIT, contracts });
    assert(!!plan.capFit?.moves.length && plan.capFit.fix === "spots", `25 counted: the fit fixes the spots (${plan.capFit?.fix})`);
    if (plan.capFit) singlePlan("Vegas at 25", plan, over);
    // The browser's deferred path gives the same plan.
    const deferred = buildDailyPlan({ league, state: st, values, schedule, teamId: team, nowMs, config: SLAPSHOT, kit: PLAN_KIT, contracts, deferCapFit: true });
    const fit = deferred.target ? planCapFit({ league, state: st, values, schedule, teamId: team, nowMs: 0, config: SLAPSHOT, kit: PLAN_KIT, contracts }, deferred.target.rosterPeriod) : null;
    const merged = planWithCapFit({ league, state: st, values, schedule, teamId: team, nowMs, config: SLAPSHOT, kit: PLAN_KIT, contracts }, deferred, fit);
    assert(JSON.stringify(merged.lineup) === JSON.stringify(plan.lineup) && JSON.stringify(merged.alerts) === JSON.stringify(plan.alerts), "deferred fit + planWithCapFit = the full plan");
  }
}

// ---- Vegas as synced 2026-11-20 (fixture): 25 counted for 23 spots, one
// healthy counted goalie, Minors full once two go down. The fit told the
// user « conforme » with 4 in a 3-seat Reserve, and the brief's goalie add
// and best add both released Niederreiter.
{
  const J = (p: string) => JSON.parse(readFileSync(p, "utf8"));
  const league = J("src/data/fantrax/slapshot/league.json");
  const state0 = J("public/fantrax/slapshot/state.json");
  const values = J("public/fantrax/slapshot/values.json");
  const schedule = J("public/fantrax/slapshot/schedule-20262027.json");
  const dyn = J("public/fantrax/slapshot/dynasty.json");
  const contracts = slapshotContracts(dyn, Number(String(dyn.season).slice(0, 4)), dyn.params.cap.announced ?? []);
  const fx = J("scripts/fixtures/slapshot-vegas-roster-20261120.json") as { fetchedAt: string; roster: Array<{ id: string; status: string; slot: string }> };
  const team = SLAPSHOT.defaultTeamId;
  const state = { ...state0, fetchedAt: fx.fetchedAt, rosters: { ...state0.rosters, [team]: fx.roster } };
  const nowMs = Date.parse(fx.fetchedAt) + 3_600_000;
  const plan = buildDailyPlan({ league, state, values, schedule, teamId: team, nowMs, config: SLAPSHOT, kit: PLAN_KIT, contracts });
  const fit = plan.capFit;
  assert(!!fit?.moves.length, "Vegas fixture: the fit advises moves");
  if (fit) {
    singlePlan("Vegas fixture", plan, fx.roster);
    assert(fit.legal, "Vegas fixture: a legal end state exists (a goalie call-up or a third skater down) and the fit finds it");
    // Its end state, counted by the seats: within the Reserve limit.
    const to = new Map(fit.moves.map((m) => [m.id, m.to]));
    const after = fx.roster.filter((r) => (to.get(r.id) ?? r.status) === "ACTIVE" || (to.get(r.id) ?? r.status) === "RESERVE");
    const seats = after.map((r) => (values.players[r.id] ? eligibleSlotsOf(values.players[r.id].e) : [r.slot]));
    assert(reserveExcess(seats, league.slotCounts, league.limits.maxReserve) === 0, "Vegas fixture: the counted roster after the fit fits 20 Active + 3 Reserve");
    const brief = decisionBrief({ plan, config: SLAPSHOT, bundle: { league, state, values: { ...values, projectionsAt: fx.fetchedAt }, schedule: { ...schedule, updatedAt: fx.fetchedAt }, contracts }, live: null, nowMs });
    const upG = fit.moves.some((m) => m.to === "RESERVE" && values.players[m.id]?.e === "G");
    assert(!upG || !brief.actions.some((a) => a.id === "goalie-need"), "Vegas fixture: a goalie the fit calls up counts as a counted goalie");
    assert(!brief.actions.some((a) => a.id === "roster"), `Vegas fixture: no « rendre l'effectif légal » left once the fit and the lineup are made (${brief.actions.find((a) => a.id === "roster")?.steps?.join(" / ")})`);
    assert(!brief.actions.some((a) => a.id === "data"), "Vegas fixture: an hour-old sync is not « vérifier les données »");
    const drops = brief.actions.flatMap((a) => (a.steps ?? []).concat(a.detail).join(" ").match(/(?:libérer|Libérer) ([^:·.]+)/g) ?? []);
    assert(new Set(drops).size === drops.length, `Vegas fixture: two adds never release the same player (${drops.join(" / ")})`);
    // Each add the plan keeps leaves the Reserve within its limit.
    for (const t of plan.waivers.targets) {
      const ids = after.map((r) => r.id).filter((id) => id !== t.drop?.id).concat(t.id);
      const s = ids.map((id) => (values.players[id] ? eligibleSlotsOf(values.players[id].e) : [fx.roster.find((r) => r.id === id)?.slot ?? ""]));
      assert(reserveExcess(s, league.slotCounts, league.limits.maxReserve) === 0, `Vegas fixture: add ${values.players[t.id]?.n} (drop ${t.drop ? values.players[t.drop.id]?.n : "-"}) keeps the Reserve legal`);
    }
  }
}

// ---- the committed Slapshot snapshot: every team.
{
  const J = (p: string) => JSON.parse(readFileSync(p, "utf8"));
  const league = J("src/data/fantrax/slapshot/league.json");
  const state = J("public/fantrax/slapshot/state.json");
  const values = J("public/fantrax/slapshot/values.json");
  const schedule = J("public/fantrax/slapshot/schedule-20262027.json");
  // contracts.json is a build copy (not committed): derive it from the committed dynasty.json
  const dyn = J("public/fantrax/slapshot/dynasty.json");
  const contracts = slapshotContracts(dyn, Number(String(dyn.season).slice(0, 4)), dyn.params.cap.announced ?? []);
  const nowMs = Date.parse(J("src/data/fantrax/slapshot/today.json").generatedAt);
  let advised = 0;
  const cost: Array<{ team: string; solves: number; ms: number }> = [];
  for (const team of league.teams as Array<{ id: string; name: string }>) {
    type Fit = ReturnType<NonNullable<PlanKit["capFit"]>> & { input: Parameters<NonNullable<PlanKit["capFit"]>>[0] };
    let fit: Fit | null = null;
    const kit: PlanKit = {
      ...PLAN_KIT,
      capFit: (input) => {
        const t0 = performance.now();
        const out = PLAN_KIT.capFit!(input);
        cost.push({ team: team.name, solves: out.result.solves, ms: performance.now() - t0 });
        fit = { ...out, input };
        return out;
      },
    };
    const plan = buildDailyPlan({ league, state, values, schedule, teamId: team.id, nowMs, config: SLAPSHOT, kit, contracts });
    if (!fit) continue;
    const { players, days, result: res, rules, input } = fit as Fit;
    const { slots, order } = input;
    const weights = days.map(() => 1);
    const hand = capFitByHand(players, rules, (id) => (values.players[id] ? seasonFp(values.players[id], SLAPSHOT) : 0));
    const handUsed = [...hand].reduce((a, id) => a + (players.find((p) => p.id === id)?.hit ?? 0), 0);
    const minorsNow = players.filter((p) => p.status === "MINORS");
    const handMinors = minorsNow.filter((p) => !hand.has(p.id)).length + players.filter((p) => p.status !== "MINORS" && !hand.has(p.id)).length;
    const seatsOf = new Map(players.map((p) => [p.id, p.eligible ?? []]));
    const overReserve = (ids: Iterable<string>) => reserveExcess([...ids].map((id) => seatsOf.get(id)!), slots, rules.maxReserve ?? Infinity);
    const handLegal =
      handUsed <= rules.cap + 1e-9 && handUsed >= rules.floor - 1e-9 && hand.size <= rules.spots && handMinors <= rules.maxMinors && overReserve(hand) === 0;
    const handValue = countedValue(hand, days, weights, slots, order);
    // Legal = within the cap, the floor, the 23 counted spots AND the Minors
    // limit. In season rosters go over the spots (2026-11-20: Vegas 25,
    // Columbus 25, Boston 28, St Louis 33 in Active + Reserve): getting back
    // to 23 costs the points of the players sent down, rightly.
    const countedBefore = players.filter((p) => p.status === "ACTIVE" || p.status === "RESERVE").length;
    const legalBefore =
      res.usedBefore <= rules.cap + 1e-9 &&
      res.usedBefore >= rules.floor - 1e-9 &&
      countedBefore <= rules.spots &&
      minorsNow.length <= rules.maxMinors &&
      overReserve(players.filter((p) => p.status === "ACTIVE" || p.status === "RESERVE").map((p) => p.id)) === 0;
    assert(res.after >= res.before - 1e-6 || !legalBefore, `${team.name}: the fit never loses points on a legal roster (${res.after} < ${res.before})`);
    assert(!handLegal || res.legal, `${team.name}: legal whenever the rule by hand is`);
    assert(!handLegal || !res.legal || res.after >= handValue - 1e-6, `${team.name}: at least the rule by hand (${res.after.toFixed(1)} < ${handValue.toFixed(1)})`);
    for (const m of res.moves) {
      // Under the floor, a cheap prospect's cap hit is what is wanted. A
      // roster no Minors / Reserve move can make legal (New Jersey
      // 2026-11-20: 41 players for a 40 total, a release is needed first)
      // only gets its excess reduced, and a body that fills an Active seat
      // is part of that.
      if (m.to !== "RESERVE" || res.usedBefore < rules.floor || !res.legal) continue;
      assert((values.players[m.id]?.gp ?? 0) > 0, `${team.name}: ${values.players[m.id]?.n} is projected for no NHL game and is called up`);
    }
    // The browser's split (FantraxLeagueProvider): the plan without the fit,
    // then the fit alone for the plan's lineup period, gives the same advice.
    const deferred = buildDailyPlan({ league, state, values, schedule, teamId: team.id, nowMs, config: SLAPSHOT, kit: PLAN_KIT, contracts, deferCapFit: true });
    assert(deferred.capFit === undefined, `${team.name}: deferCapFit leaves the fit out`);
    const apart = deferred.target ? planCapFit({ league, state, values, schedule, teamId: team.id, nowMs: 0, config: SLAPSHOT, kit: PLAN_KIT, contracts }, deferred.target.rosterPeriod) : null;
    assert(JSON.stringify(apart) === JSON.stringify(plan.capFit), `${team.name}: planCapFit = the plan's capFit`);
    if (plan.capFit) {
      advised++;
      // One card, one payroll: the fit's « before » is the salary line's.
      assert(Math.abs(plan.capFit.usedBefore - (plan.salary?.used[0] ?? NaN)) < 0.011, `${team.name}: fit payroll ${plan.capFit.usedBefore} = salary line ${plan.salary?.used[0]}`);
      assert((plan.capFit.fix === "cap") === !!plan.salary?.over, `${team.name}: « plafond » exactly when the salary line is over`);
      assert(plan.capFit.gain === null || plan.capFit.gain >= 5, `${team.name}: a move is advised for a gain worth it (${plan.capFit.gain})`);
      singlePlan(team.name, plan, state.rosters[team.id] ?? []);
    }
  }
  assert(advised > 0, "some Slapshot team gets cap-fit advice");
  // Its cost: the browser runs it on the main thread (once per roster and
  // lineup period). Lineup solves are machine-independent: on 2026-10-03 the
  // per-day memo and the search's bound (cap-fit.ts) took it from a median of
  // 4,764 solves / 251 ms (max 41,194 / 2,045 ms, St Louis's 35 counted) to
  // 683 / 39 ms (max 3,098 / 194 ms), the same advice on all 32 teams. The
  // wall-clock bound is loose (CI machines vary).
  const med = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1]!;
  const solves = cost.map((c) => c.solves);
  const ms = cost.map((c) => c.ms);
  console.log(`  cap fit: median ${med(solves)} solves / ${med(ms).toFixed(0)} ms, max ${Math.max(...solves)} solves / ${Math.max(...ms).toFixed(0)} ms (${cost.length} teams)`);
  assert(med(solves) <= MAX_MEDIAN_SOLVES, `cap fit median solves ${med(solves)} > ${MAX_MEDIAN_SOLVES}`);
  assert(Math.max(...solves) <= MAX_SOLVES, `cap fit max solves ${Math.max(...solves)} > ${MAX_SOLVES}`);
  assert(med(ms) <= 200, `cap fit median ${med(ms).toFixed(0)} ms > 200 ms`);
}

// ---- a league without a salary cap carries no cap-fit field.
{
  const J = (p: string) => JSON.parse(readFileSync(p, "utf8"));
  const league = J("src/data/fantrax/league.json");
  const plan = buildDailyPlan({
    league,
    state: J("public/fantrax/state.json"),
    values: J("public/fantrax/values.json"),
    schedule: J("public/fantrax/schedule-20262027.json"),
    teamId: league.teams[0].id,
    nowMs: Date.parse(J("public/fantrax/state.json").fetchedAt),
  });
  assert(!("capFit" in plan), "Captains: no capFit");
}

if (failed) {
  console.error(`test-cap-fit: ${failed} failure(s)`);
  process.exit(1);
}
console.log("test-cap-fit: ok");
