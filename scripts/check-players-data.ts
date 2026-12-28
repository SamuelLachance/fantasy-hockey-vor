/**
 * CI guard: validates the committed players.json before the site is built.
 * Run: npx tsx scripts/check-players-data.ts
 */
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import {
  findOverloadedGoalieTeams,
  findUnderloadedGoalieTeams,
  topGoalieGpTooLow,
} from "../src/lib/goalie-tandem-guards";
import {
  loadInactivePlayerIds,
  inactiveFileIssues,
  loadInactivePlayersFile,
} from "../src/lib/inactive-players";
import { COVERAGE_FLOOR, inSeasonCoverage, type CoveragePlayer } from "../src/lib/inseason/coverage";
import { PROJECTION_SEASON } from "../src/lib/nhl-api";
import { DEFAULT_PROJECTION_ENGINE } from "../src/lib/projection-engine-label";
import type { PlayerDetailRecord } from "../src/lib/publish-players";
import { segmentLevelIssues } from "../src/lib/rate-calibration";
import type { ProjectionsDataset } from "../src/lib/types";

const PLAYERS_PATH = join(process.cwd(), "src", "data", "players.json");
const DETAILS_PATH = join(process.cwd(), "public", "player-details.json");
const MIN_PLAYERS = 1200;
const STALE_WARN_DAYS = 30;
const STALE_FAIL_DAYS = 60;

const errors: string[] = [];
const warnings: string[] = [];

if (!existsSync(PLAYERS_PATH)) {
  console.error("FAIL: src/data/players.json is missing");
  process.exit(1);
}

let data: ProjectionsDataset;
try {
  data = JSON.parse(readFileSync(PLAYERS_PATH, "utf8")) as ProjectionsDataset;
} catch (e) {
  console.error(`FAIL: players.json is not valid JSON: ${e}`);
  process.exit(1);
}

if (!Array.isArray(data.players) || data.players.length < MIN_PLAYERS) {
  errors.push(
    `players array has ${data.players?.length ?? 0} entries (expected >= ${MIN_PLAYERS})`,
  );
}

// The committed baseline ages even if every scheduled refresh succeeds.
const inSeasonAt = (data as { inSeasonAt?: string }).inSeasonAt;
const preflight = process.env.REFRESH_PREFLIGHT === "1";
const generatedAt = Date.parse(inSeasonAt ?? data.generatedAt);
if (!Number.isFinite(Date.parse(data.generatedAt))) errors.push("Invalid projection generation time");
if (process.env.REQUIRE_TODAY === "1" && (!inSeasonAt || Math.abs(Date.now() - generatedAt) > 3600000)) {
  errors.push("No new in-season data in this run");
}
if (!Number.isFinite(generatedAt)) {
  errors.push(`generatedAt is not a valid date: ${data.generatedAt}`);
} else {
  const ageDays = (Date.now() - generatedAt) / (24 * 60 * 60 * 1000);
  if (ageDays > STALE_FAIL_DAYS && !preflight) {
    errors.push(
      `projections are ${ageDays.toFixed(0)} days old (fail after ${STALE_FAIL_DAYS}d) — regenerate before deploy`,
    );
  } else if (ageDays > STALE_WARN_DAYS) {
    warnings.push(`projections are ${ageDays.toFixed(0)} days old`);
  }
}

if (!data.season) errors.push("season is missing");
else if (data.season !== PROJECTION_SEASON) {
  errors.push(
    `season is "${data.season}" (expected ${PROJECTION_SEASON})`,
  );
}

if (!data.projectionEngine) {
  errors.push("projectionEngine is missing");
} else if (data.projectionEngine !== DEFAULT_PROJECTION_ENGINE) {
  errors.push(
    `projectionEngine is "${data.projectionEngine}" (expected ${DEFAULT_PROJECTION_ENGINE} for published ranks)`,
  );
}

if (data.positionSource !== "yahoo-fantasy") {
  errors.push(
    `positionSource is "${data.positionSource ?? "missing"}" (expected yahoo-fantasy)`,
  );
}

const yahooFetched = Date.parse(data.yahooPositionsFetchedAt ?? "");
if (!Number.isFinite(yahooFetched)) {
  errors.push("yahooPositionsFetchedAt missing/invalid");
} else {
  const yahooAgeDays = (Date.now() - yahooFetched) / (24 * 60 * 60 * 1000);
  if (yahooAgeDays > 180) {
    // Old eligibility is a draft issue. Keep the NHL and Fantrax updates running.
    (inSeasonAt ? warnings : errors).push(`yahoo positions are ${yahooAgeDays.toFixed(0)} days old — refresh eligibility`);
  } else if (yahooAgeDays > 90) {
    warnings.push(
      `yahoo positions are ${yahooAgeDays.toFixed(0)} days old — refresh before draft`,
    );
  }
}

if (!data.league) {
  errors.push("league settings missing");
} else {
  if (data.league.teams !== 12) {
    errors.push(`league.teams is ${data.league.teams} (expected 12)`);
  }
  const r = data.league.roster;
  if (!r || r.C !== 2 || r.LW !== 2 || r.RW !== 2 || r.D !== 4 || r.G !== 2) {
    errors.push(
      `league.roster is ${JSON.stringify(r)} (expected 2C/2LW/2RW/4D/2G)`,
    );
  }
  if (data.league.goalieVorFactor !== 0.2) {
    warnings.push(
      `league.goalieVorFactor is ${data.league.goalieVorFactor} (default 0.2)`,
    );
  }
  if (data.league.season && data.league.season !== data.season) {
    errors.push(
      `league.season "${data.league.season}" != dataset season "${data.season}"`,
    );
  }
}

const players = data.players ?? [];
const badVor = players.filter((p) => !Number.isFinite(p.vor)).length;
if (badVor > 0) errors.push(`${badVor} players with non-finite VOR`);

// A team's games in the season: the published schedule's (the 2026-27 one has
// 84 per team, and a full-season player is actual + rest of season), 82 before.
let seasonGames = 82;
const SCHEDULE_PATH = join(process.cwd(), "public", "fantrax", "schedule-20262027.json");
if (existsSync(SCHEDULE_PATH)) {
  try {
    const perTeam = new Map<string, number>();
    for (const g of (JSON.parse(readFileSync(SCHEDULE_PATH, "utf8")) as { games: Array<[string, string, string]> }).games) {
      for (const t of [g[1], g[2]]) perTeam.set(t, (perTeam.get(t) ?? 0) + 1);
    }
    seasonGames = Math.max(seasonGames, ...perTeam.values());
  } catch {
    /* unreadable schedule: 82 */
  }
}
const badGp = players.filter(
  (p) => !Number.isFinite(p.gamesPlayed) || p.gamesPlayed < 0 || p.gamesPlayed > seasonGames,
).length;
if (badGp > 0) errors.push(`${badGp} players with GP outside 0-${seasonGames}`);

const noPos = players.filter((p) => !Array.isArray(p.positions) || p.positions.length === 0)
  .length;
if (noPos > 0) errors.push(`${noPos} players missing positions[]`);

const noTeam = players.filter((p) => !p.team?.trim()).length;
if (noTeam > 0) errors.push(`${noTeam} players missing team`);

const noName = players.filter((p) => !p.name?.trim()).length;
if (noName > 0) errors.push(`${noName} players missing name`);

const goalieFlagMismatch = players.filter(
  (p) => Boolean(p.isGoalie) !== p.positions.includes("G"),
).length;
if (goalieFlagMismatch > 0) {
  errors.push(
    `${goalieFlagMismatch} players with isGoalie vs positions[] G mismatch`,
  );
}

const badVorPos = players.filter(
  (p) =>
    p.vorPosition != null &&
    Array.isArray(p.positions) &&
    !p.positions.includes(p.vorPosition),
).length;
if (badVorPos > 0) {
  errors.push(
    `${badVorPos} players with vorPosition outside Yahoo positions[]`,
  );
}

const goalies = players.filter((p) => p.isGoalie).length;
const skaters = players.length - goalies;
if (goalies < 80) errors.push(`only ${goalies} goalies (expected >= 80)`);
if (skaters < 900) errors.push(`only ${skaters} skaters (expected >= 900)`);

const ranks = new Set(players.map((p) => p.rank));
if (ranks.size !== players.length) {
  errors.push("duplicate or missing ranks detected");
} else {
  for (let i = 1; i <= players.length; i++) {
    if (!ranks.has(i)) {
      errors.push(`rank sequence gap: missing rank ${i}`);
      break;
    }
  }
}

const ids = new Set(players.map((p) => p.id));
if (ids.size !== players.length) {
  errors.push("duplicate player ids detected");
}

const overallOne = players.find((p) => p.rank === 1);
if (overallOne?.isGoalie) {
  errors.push(
    `rank #1 is goalie ${overallOne.name} — skater scarcity should lead overall VOR`,
  );
}

const topFiveNames = players
  .filter((p) => p.rank <= 5)
  .map((p) => p.name)
  .join(" | ");
if (
  players.length > 500 &&
  !/Celebrini|MacKinnon|McDavid|Draisaitl|Matthews|Hughes|Rantanen|Kucherov|Seider/i.test(
    topFiveNames,
  )
) {
  warnings.push(
    `top-5 looks unusual (${topFiveNames}) — verify soft-cap / regenerate`,
  );
}

const inactiveIds = loadInactivePlayerIds();
for (const issue of inactiveFileIssues()) {
  errors.push(`inactive denylist: ${issue}`);
}
const inactiveOnBoard = players.filter((p) => inactiveIds.has(p.id));
if (inactiveOnBoard.length > 0) {
  errors.push(
    `${inactiveOnBoard.length} curated inactive player(s) still on board (e.g. ${inactiveOnBoard
      .slice(0, 3)
      .map((p) => p.name)
      .join(", ")}) — run drop-inactive-players or regenerate`,
  );
}
const inactiveNames = new Set(
  (loadInactivePlayersFile().names ?? []).map((n) => n.trim().toLowerCase()),
);
const inactiveNameHits = players.filter((p) =>
  inactiveNames.has(p.name.trim().toLowerCase()),
);
if (inactiveNameHits.length > 0) {
  errors.push(
    `${inactiveNameHits.length} board name(s) match inactive denylist (e.g. ${inactiveNameHits
      .slice(0, 3)
      .map((p) => p.name)
      .join(", ")}) — id drift or missed drop`,
  );
}

const dWithFow = players.filter((p) => {
  if (p.position !== "D" || p.isGoalie) return false;
  const fow = (p.projection as { faceoffWins?: number }).faceoffWins ?? 0;
  const actual = (p as { inSeason?: { stats?: { faceoffWins?: number } } }).inSeason?.stats?.faceoffWins ?? 0;
  return !Number.isInteger(actual) || actual < 0 || fow !== actual;
}).length;
if (dWithFow > 0) {
  errors.push(`${dWithFow} defensemen have projected FOW different from their actual wins`);
}

// Top-3 goalies per team should fit a season; depth chart fillers may add ~4 GP each.
const goaliesByTeam = new Map<string, number[]>();
for (const p of players) {
  if (!p.isGoalie) continue;
  const list = goaliesByTeam.get(p.team) ?? [];
  list.push(p.gamesPlayed);
  goaliesByTeam.set(p.team, list);
}
const overloadedTeams = findOverloadedGoalieTeams(goaliesByTeam);
const underloadedTeams = findUnderloadedGoalieTeams(goaliesByTeam);
if (overloadedTeams.length > 0) {
  errors.push(
    `top-3 goalie GP sum >100 on ${overloadedTeams.length} team(s): ${overloadedTeams
      .slice(0, 5)
      .join(", ")}`,
  );
}
if (underloadedTeams.length > 0) {
  errors.push(
    `top-3 goalie GP sum <60 on ${underloadedTeams.length} team(s): ${underloadedTeams
      .slice(0, 5)
      .join(", ")}`,
  );
}

const goalieSavePcts = players
  .filter((p) => p.isGoalie)
  .map((p) => (p.projection as { savePct?: number }).savePct ?? 0);
const uniqueSv = new Set(goalieSavePcts.map((v) => Math.round(v * 1000)));
if (goalieSavePcts.length >= 20 && uniqueSv.size < 5) {
  errors.push(
    `goalie SV% collapsed (${uniqueSv.size} distinct thousandths) — check projection path`,
  );
}

const topGoalie = [...players]
  .filter((p) => p.isGoalie)
  .sort((a, b) => b.vor - a.vor)[0];
if (topGoalie && topGoalieGpTooLow(topGoalie.gamesPlayed)) {
  errors.push(
    `top goalie ${topGoalie.name} has only ${topGoalie.gamesPlayed} GP (expected ≥40) — check tandem allocation`,
  );
}

const eligibleBoard = players.filter(p => !(p as { inSeason?: { newcomer?: boolean } }).inSeason?.newcomer);
const yahooPos = eligibleBoard.filter((p) => p.positionSource === "yahoo").length;
if (eligibleBoard.length > 500 && yahooPos < eligibleBoard.length * 0.9) {
  errors.push(
    `Yahoo position coverage ${yahooPos}/${eligibleBoard.length} (${((100 * yahooPos) / eligibleBoard.length).toFixed(0)}%) below 90%`,
  );
} else if (eligibleBoard.length > 500 && yahooPos < eligibleBoard.length * 0.95) {
  warnings.push(
    `only ${yahooPos}/${eligibleBoard.length} players have Yahoo positions (${((100 * yahooPos) / eligibleBoard.length).toFixed(0)}%)`,
  );
}

const top100 = [...eligibleBoard].sort((a,b) => a.rank - b.rank).slice(0,100);
const yahooTop100 = top100.filter((p) => p.positionSource === "yahoo").length;
if (top100.length >= 100 && yahooTop100 < 98) {
  errors.push(
    `only ${yahooTop100}/100 top-ranked players have Yahoo positions — eligibility drift`,
  );
}

const mlWithUnc = players.filter((p) => p.projectionMethod === "ml" && p.uncertainty)
  .length;
const mlSkaters = players.filter((p) => p.projectionMethod === "ml" && !p.isGoalie)
  .length;
if (mlSkaters > 100 && mlWithUnc < mlSkaters * 0.4) {
  errors.push(
    `only ${mlWithUnc}/${mlSkaters} ML skaters carry uncertainty — regenerate after train-v2`,
  );
} else if (mlSkaters > 100 && mlWithUnc < mlSkaters * 0.8) {
  warnings.push(
    `only ${mlWithUnc}/${mlSkaters} ML skaters carry uncertainty — regenerate after train-v2`,
  );
}

// League level of the skater projections: goals and shots per skater-game
// over the ML regulars (40+ GP). Realized 2023-26: ~0.17-0.19 goals and
// ~1.6-1.7 shots. The 2026-07-30 regeneration published 0.27 and 2.1 (a
// residual-model drift, see src/lib/rate-calibration.ts) and nothing caught it.
{
  const regulars = players.filter(
    (p) => !p.isGoalie && p.projectionMethod === "ml" && p.gamesPlayed >= 40,
  );
  const games = regulars.reduce((s, p) => s + p.gamesPlayed, 0);
  if (regulars.length > 300 && games > 0) {
    const perGame = (cat: "goals" | "shots") =>
      regulars.reduce(
        (s, p) => s + ((p.projection as unknown as Record<string, number>)[cat] ?? 0),
        0,
      ) / games;
    const goals = perGame("goals");
    const shots = perGame("shots");
    if (goals < 0.13 || goals > 0.22) {
      errors.push(
        `skater goals per game ${goals.toFixed(3)} outside 0.13-0.22 — projection level drift (npm run rates:recalibrate)`,
      );
    }
    if (shots < 1.3 || shots > 1.9) {
      errors.push(
        `skater shots per game ${shots.toFixed(2)} outside 1.3-1.9 — projection level drift (npm run rates:recalibrate)`,
      );
    }
  }
  if (mlSkaters > 100 && !data.rateCalibration) {
    warnings.push("players.json has no rateCalibration block — run npm run rates:recalibrate");
  } else if (data.rateCalibration && data.rateCalibration.targetSource === "zero") {
    warnings.push(
      "rate calibration has no healthy reference for this bundle (zero-edge target) — npm run rates:reference",
    );
  }

  // Per meta segment (young / veteran × F / D): the league-wide band above
  // cannot see a drift inside one segment (young players are ~20% of the
  // regulars). A pooled F / D calibration left young forwards at 0.80 of
  // their no-growth market on goals and PPP while the league level looked
  // fine; this compares each segment with its market (raw rate − raw edge,
  // from player-details.json).
  if (existsSync(DETAILS_PATH)) {
    try {
      const details = JSON.parse(readFileSync(DETAILS_PATH, "utf8")) as Record<
        string,
        Partial<PlayerDetailRecord>
      >;
      // In season, players.json is actual + rest of season: a defenseman's
      // two goalless games move his segment against a pre-season market. The
      // generation drift this guards against lives in the pre-season board.
      const preseasonPath = join(process.cwd(), "src", "data", "players-preseason.json");
      const levelSource =
        (data as { inSeasonAt?: string }).inSeasonAt && existsSync(preseasonPath)
          ? (JSON.parse(readFileSync(preseasonPath, "utf8")) as ProjectionsDataset).players
          : players;
      const hydrated = levelSource
        .filter((p) => !p.isGoalie && p.projectionMethod === "ml")
        .map((p) => {
          const d = details[String(p.id)];
          return {
            ...p,
            modelRates: d?.modelRates,
            modelMarketEdge: d?.modelMarketEdge,
            modelSegment: d?.modelSegment,
          };
        });
      const withState = hydrated.filter((p) => p.modelRates && p.modelMarketEdge);
      const noSegment = withState.filter((p) => !p.modelSegment).length;
      if (withState.length > 100 && noSegment > withState.length * 0.02) {
        errors.push(
          `${noSegment}/${withState.length} v2 skaters without modelSegment — the rate calibration falls back to F / D (npm run rates:recalibrate)`,
        );
      }
      if (withState.length > 300) {
        for (const issue of segmentLevelIssues(withState)) {
          errors.push(`${issue} — segment level drift (npm run rates:recalibrate)`);
        }
      }
    } catch {
      // Invalid details JSON is reported below.
    }
  }
}

// In season: this season's stats of (nearly) every regular were read. A
// stats REST read capped at 100 rows (2026-11-19) gave ~680 skaters zero
// games played and passed every check above (src/lib/inseason/coverage.ts).
{
  const preseasonPath = join(process.cwd(), "src", "data", "players-preseason.json");
  if ((data as { inSeasonAt?: string }).inSeasonAt && existsSync(preseasonPath)) {
    try {
      const pre = (JSON.parse(readFileSync(preseasonPath, "utf8")) as ProjectionsDataset).players;
      const cov = inSeasonCoverage(
        players as unknown as CoveragePlayer[],
        new Map(pre.map((p) => [p.id, p.gamesPlayed ?? 0])),
      );
      if (cov.ok === false) {
        errors.push(
          `only ${cov.covered}/${cov.regulars} NHL regulars (${(cov.share * 100).toFixed(1)}%) have games this season or an injury (floor ${COVERAGE_FLOOR * 100}%) — the in-season stats read is incomplete`,
        );
      } else if (cov.ok === true) {
        console.log(`in-season coverage: ${cov.covered}/${cov.regulars} regulars (${(cov.share * 100).toFixed(1)}%)`);
      }
    } catch (e) {
      errors.push(`players-preseason.json unreadable for the in-season coverage guard: ${e}`);
    }
  }
}

// Board payload contract: heavy fields belong in player-details.json.
const boardBloat = players.filter(
  (p) =>
    p.reasoning != null ||
    p.profileSummary != null ||
    p.marketEdge != null ||
    (p.uncertainty?.perStat != null &&
      Object.keys(p.uncertainty.perStat).length > 0),
).length;
if (boardBloat > 0) {
  errors.push(
    `${boardBloat} players still carry reasoning/profileSummary/marketEdge/perStat on the board — run slim-players-json or regenerate`,
  );
}

const playersBytes = readFileSync(PLAYERS_PATH).length;
const boardBudget = inSeasonAt ? 1.5e6 + (players.length - eligibleBoard.length) * 1400 : 1.5e6;
if (playersBytes > boardBudget) {
  errors.push(
    `players.json is ${(playersBytes / 1e6).toFixed(2)}MB (max ${boardBudget} bytes for this board) — re-run slim/regenerate`,
  );
} else if (playersBytes > 1.1e6) {
  warnings.push(
    `players.json is ${(playersBytes / 1e6).toFixed(2)}MB (target ≤1.0MB slim board)`,
  );
}

const detailsBytes = existsSync(DETAILS_PATH)
  ? readFileSync(DETAILS_PATH).length
  : 0;
if (detailsBytes > 2.5e6) {
  errors.push(
    `player-details.json is ${(detailsBytes / 1e6).toFixed(2)}MB (max 2.5MB)`,
  );
} else if (detailsBytes > 1.8e6) {
  warnings.push(
    `player-details.json is ${(detailsBytes / 1e6).toFixed(2)}MB (target ≤1.5MB)`,
  );
}

if (!existsSync(DETAILS_PATH)) {
  errors.push("public/player-details.json is missing (run npm run generate)");
} else {
  try {
    const details = JSON.parse(readFileSync(DETAILS_PATH, "utf8")) as Record<
      string,
      {
        perStatSigma?: Record<string, unknown>;
        perStatUncertainty?: Record<string, unknown>;
      }
    >;
    const detailIds = new Set(Object.keys(details));
    const missingDetails = players.filter((p) => !detailIds.has(String(p.id)))
      .length;
    if (missingDetails > players.length * 0.05) {
      errors.push(
        `${missingDetails}/${players.length} board players missing player-details.json entries (>5%)`,
      );
    } else if (missingDetails > 0) {
      warnings.push(
        `${missingDetails} board players missing player-details.json entries`,
      );
    }
    const withPerStat = Object.values(details).filter(
      (d) =>
        (d.perStatSigma && Object.keys(d.perStatSigma).length > 0) ||
        (d.perStatUncertainty && Object.keys(d.perStatUncertainty).length > 0),
    ).length;
    if (mlSkaters > 100 && withPerStat < mlSkaters * 0.5) {
      warnings.push(
        `only ${withPerStat}/${mlSkaters} detail records carry per-stat σ`,
      );
    }
  } catch (e) {
    errors.push(`player-details.json is not valid JSON: ${e}`);
  }
}

for (const w of warnings) console.warn(`WARN: ${w}`);
if (errors.length > 0) {
  for (const e of errors) console.error(`FAIL: ${e}`);
  if (process.env.GITHUB_ACTIONS) for (const e of errors) console.error(`::warning title=Projection validation::${encodeURIComponent(e).replaceAll("%20", " ")}`);
  process.exit(1);
}

console.log(
  `OK: ${players.length} players (${skaters} skaters, ${goalies} goalies), generated ${data.generatedAt}`,
);
