import { impliedShotsAgainst } from "../goalie-impact";
import type {
  GoalieProjection,
  PlayerProjection,
  Position,
  SkaterCategory,
  SkaterProjection,
} from "../types";
import { softCapCategoryZ } from "../vor";
import { shrinkGoalieSavePct, type GoalieSavePctShrink } from "./goalie-shrink";
import { startingSlotsInFillOrder } from "./profile";
import { fillSlots, type SlotSpec } from "./slot-fill";
import type {
  CategoryLeagueProfile,
  LeagueCategory,
  LeagueGoalieCategory,
  StartingSlot,
} from "./types";

/**
 * Category VOR for an arbitrary H2H-categories profile (the main board's
 * `applyVor` stays hard-wired to `DEFAULT_LEAGUE`; this is the parameterised
 * path, and it never touches `players.json`).
 *
 * Same building blocks as the main engine — z-scores against the draftable
 * pool, equal weight per category (each is one matchup point), the tanh soft
 * cap on hits/blocks, volume-weighted goalie ratio stats — plus what this
 * kind of league needs:
 * - only the profile's categories are scored (e.g. no PIM/FOW),
 * - GAA as goals-against prevented,
 * - replacement from an optimal seat-by-seat fill of every team's lineup
 *   including F/Util flex and multi-eligibility, then bench depth,
 * - a goalie weight derived from matchup leverage instead of a hand anchor,
 * - goalie SV% shrunk to the spread real goalie skill supports before
 *   anything is valued (`goalie-shrink.ts`).
 */

export type SkaterGroup = "F" | "D";
export type BenchSlot = "BN";
export type ModelSlot = StartingSlot | BenchSlot;

export type LeaguePoolPlayer = Pick<
  PlayerProjection,
  | "id"
  | "name"
  | "team"
  | "position"
  | "positions"
  | "isGoalie"
  | "gamesPlayed"
  | "projection"
> & { primaryPosition?: Position };

export interface SkaterScale {
  /** Common centre (mean over the reference skaters, F and D together). */
  mean: number;
  groupMeans: Record<SkaterGroup, number>;
  /** Pooled within-group SD — the category's z unit. */
  sd: number;
}

export interface GoalieScale {
  mean: number;
  sd: number;
}

export interface GoalieBaseline {
  savePct: number;
  goalsAgainstPerGame: number;
  /**
   * Shutouts per "quality game" of the reference goalies:
   * ΣSO ÷ Σ(GP × e^(−GA/GP)). Scales the structural shutout estimate
   * (see `smoothedShutouts`) to the pool's actual shutout total.
   */
  shutoutsPerQualityGame: number;
}

export interface CategoryScales {
  skater: Partial<Record<SkaterCategory, SkaterScale>>;
  goalie: Partial<Record<LeagueGoalieCategory, GoalieScale>>;
  /** Shots-weighted SV% and GA per game of the reference goalies. */
  goalieBaseline: GoalieBaseline;
}

export interface GoalieWeightBreakdown {
  /** Multiplier applied to a goalie's summed category z: leverage × predictability × calibration. */
  weight: number;
  /** The backtest-validated factor of the weight (`GOALIE_WEIGHT_CALIBRATION`). */
  calibration: number;
  /** Mean goalie-category leverage ÷ mean skater-category leverage. */
  leverageRatio: number;
  /**
   * Mean goalie predictability ÷ mean skater predictability, with the
   * per-category factor 0.75 + 0.25·R² taken *unshrunk* (a modelling choice,
   * see `deriveGoalieWeight`).
   */
  predictabilityRatio: number;
  /**
   * The same ratio after the main board's half-shrink toward 1
   * (`stat-difficulty.ts`, SCARCITY_TILT = 0.5) applied across all the
   * league's categories — the softer alternative, reported for sensitivity.
   */
  predictabilityRatioShrunk: number;
  /** Per-category leverage: z unit ÷ weekly-noise SD of a team's total. */
  leverage: Partial<Record<LeagueCategory, number>>;
  /** Average team's goalie appearances per week used for goalie noise. */
  goalieAppearancesPerWeek: number;
}

export interface ScoredLeaguePlayer {
  id: number;
  name: string;
  team: string;
  positions: Position[];
  isGoalie: boolean;
  group: SkaterGroup | "G";
  gamesPlayed: number;
  /** Projected stat per category in display units (GAA, SV% as rates). */
  stats: Partial<Record<LeagueCategory, number>>;
  /** Goalie raw volumes needed to aggregate team GAA / SV%. */
  goalieRaw?: { saves: number; goalsAgainst: number };
  /** Per-category z in value units (soft-capped, before goalie weight). */
  z: Partial<Record<LeagueCategory, number>>;
  /** Σ z (skaters) or goalieWeight × Σ z (goalies). */
  value: number;
  vor: number;
  vorPosition: Position;
  vorByPosition: Partial<Record<Position, number>>;
  rank: number;
  /** Rank among players eligible at each position (by that position's VOR); F = forwards. */
  positionRanks: Partial<Record<Position | "F", number>>;
  /** Where the model's league-wide fill seats him (null = undrafted). */
  modelSlot: ModelSlot | null;
}

export interface AverageTeam {
  /**
   * Per-category z of the average starter a seat holds. Skater seats take the
   * forward / defenseman mixture of their occupants rather than the mean of
   * the players the fill happened to seat there — see `averageTeam`.
   */
  slotZ: Partial<Record<StartingSlot, Partial<Record<LeagueCategory, number>>>>;
  /**
   * Mean projected line per seat: skater categories for skater slots; goalie
   * volumes (wins, shutouts, saves, goalsAgainst, gamesPlayed) for G.
   */
  slotStats: Partial<Record<StartingSlot, Record<string, number>>>;
  /** League-average team's summed z per category (starters only). */
  zTotals: Partial<Record<LeagueCategory, number>>;
  /** League-average team's projected category line (display units). */
  totals: Partial<Record<LeagueCategory, number>>;
}

export interface CategoryVorResult {
  players: ScoredLeaguePlayer[];
  scales: CategoryScales;
  goalieWeight: GoalieWeightBreakdown;
  /** Value of the best undrafted player eligible at each slot. */
  replacementLevels: Partial<Record<Position | "F" | "Util", number>>;
  averageTeam: AverageTeam;
  /** Ids the model drafts (starters + bench), in value order. */
  draftedIds: number[];
  /** SV% over-dispersion removed before scoring (`goalie-shrink.ts`). */
  goalieSavePctShrink: GoalieSavePctShrink;
}

export interface CategoryVorOptions {
  /**
   * Holdout R² per category from the projection models (the main dataset's
   * `categoryWeights[*][cat].r2`). Feeds the goalie predictability ratio.
   */
  r2?: Partial<Record<string, number | null>>;
  /** Pin the goalie weight instead of deriving it (tests / what-ifs). */
  goalieWeight?: number;
  /**
   * Bench goalies per team. The 4-appearance weekly minimum is roughly two
   * starters' output (~2 starts each), so a third goalie is standard to cover
   * light weeks; a fourth rarely sees a G slot. Default 1.
   *
   * This is the single biggest lever on where goalies rank and it is a
   * modelling choice, not something derived from the settings: on Light the
   * Lamp, 0/1/2/3 bench goalies give goalie weights 0.39/0.62/0.71/0.76 and
   * put the first goalie at overall 57/28/10/5, because the count sets both
   * how deep the drafted goalie pool runs (`replacement.G`) and how much bench
   * skater depth the league absorbs. It deserves a wider band than the
   * published `goalieWeight.alt` sensitivity covers. `minGoalieAppearances-
   * PerWeek` only reaches the engine through the leverage floor below, which
   * moves the *other* way (a higher minimum ⇒ noisier goalie totals ⇒ smaller
   * weight: 4/5/6 give 0.62/0.55/0.51), so raising one without the other is
   * not a neutral change.
   */
  benchGoaliesPerTeam?: number;
  /**
   * Weekly over-dispersion φ_c of each category (SD ÷ the Poisson / binomial
   * SD) in the leverage noise model; `CATEGORY_OVERDISPERSION` by default,
   * {} = pure Poisson (the model before it was measured).
   */
  overdispersion?: Partial<Record<LeagueCategory, number>>;
  /**
   * SV% skill-spread ceiling of the goalie shrink (`goalie-shrink.ts`); null
   * = no shrink. Backtests and what-ifs only.
   */
  savePctSkillSd?: number | null;
  /** The tanh soft cap on hits / blocks z (default on). Backtests only. */
  softCap?: boolean;
  /**
   * Read the goalie leverage off the SHRUNK SV% / GAA spread, as the engine
   * did before the shrink and the exchange rate were decoupled. Backtests only.
   */
  goalieLeverageOnShrunk?: boolean;
  /** Override `GOALIE_WEIGHT_CALIBRATION` (backtests: 1 = the uncalibrated weight). */
  goalieWeightCalibration?: number;
}

/**
 * The explicit, validated channel of the goalie weight: the structural
 * exchange rate (leverage with measured over-dispersion, on the projections'
 * own goalie spread, × the predictability discount) times this factor.
 *
 * Why a factor at all. Every structural piece of the rate is measured, and
 * each one alone raises it: the over-dispersion of shots / hits / blocks
 * (`CATEGORY_OVERDISPERSION`) and reading the goalie spread before the SV%
 * shrink (which used to set the weight through the back door: 0.51 to 0.81
 * on the same board depending on the shrink constant alone). Uncalibrated,
 * the 2026-27 board would put the first goalie 5th overall (weight 0.94).
 * The decision-level backtest disagrees (`scripts/backtest-category-vor.ts`:
 * 5 seasons of real weeks, goalie appearances streamed up to the weekly
 * minimum, one team drafting by the method against 11 drafting by a field).
 * Category points per week against the field, by pinned weight, in three
 * fields (the engine before these fixes; the uncalibrated structural engine;
 * last season's actual lines through that engine):
 *   weight     old engine    uncalibrated   last season
 *   0.50       +0.035        +0.098         +0.718
 *   0.55       +0.062        +0.094         +0.727
 *   0.60       +0.017        +0.107         +0.732
 *   0.70       −0.013        +0.096         +0.757
 *   0.75       −0.017        +0.116         +0.768
 *   0.80       −0.098        +0.127         +0.665
 *   0.90       −0.149        +0.007         +0.652
 * a plateau from 0.5 to 0.75 and a loss beyond it, where the uncalibrated
 * weight lands (0.81 to 0.96 on the backtest's projections, mean 0.87;
 * −0.148 ± 0.061 against the old engine's field). 0.69 brings that mean to
 * 0.60. Checked after the fact, the calibrated engine against the old one:
 * +0.053 ± 0.051 in the old engine's field, +0.112 ± 0.063 in its own, and
 * 0.877 vs 0.868 against last season's actuals, with the same ranking
 * quality (Spearman 0.780 vs 0.779). On the 2026-27 board: weight 0.59 →
 * 0.65, first goalie 30th → 22nd, goalies in the top 100 9 → 12.
 * Re-fit it with the backtest whenever the projections, the noise model or
 * the replacement model change.
 *
 * Re-checked 2026-10-02 once the pre-season board shrinks save% toward the
 * league (spread 0.0022, so the structural weight on the 2026-27 board
 * falls to 0.43 and the first goalie to #71): the same backtest with the
 * proxy's SV% shrunk the same way (`--sv-f 0.3`) derives 0.46-0.56 (mean
 * 0.505) and its best pinned weights are 0.3-0.4 (+0.151 / +0.121 ± 0.057
 * in the old engine's field, +0.141 / +0.145 ± 0.048 in this engine's own,
 * 0.817 / 0.813 vs last season's actuals) against 0.6 (−0.055, −0.057) and
 * 0.7 (−0.117, −0.173). The board's 0.43 sits in that band, so 0.69 stays.
 */
export const GOALIE_WEIGHT_CALIBRATION = 0.69;

/**
 * Weekly over-dispersion of a team's category total, φ = SD ÷ √(Poisson
 * variance) (binomial at the managed appearance count for wins), measured on
 * five seasons of real NHL weeks (2021-22 → 2025-26, Monday-Sunday) for
 * 12 snake-balanced Light-the-Lamp teams, AFTER removing both the week effect
 * and the team effect: what is left is the noise that survives into A − B in
 * a matchup. (The plain within-team SD is roughly twice as over-dispersed for
 * shots / hits / blocks, but half of that is league-wide schedule shocks —
 * every team plays more games some weeks — which cancel inside a matchup.)
 * Shots, hits and blocks are clearly over-dispersed (player usage swings,
 * scorer bias); scoring categories and shutouts are near Poisson.
 *
 * Wins: 1.0 because the engine treats the goalie appearance count as managed
 * (teams stream to the weekly minimum, see `deriveGoalieWeight`); measured
 * with the count left random (no streaming) it is 1.25. SV% and GAA were not
 * measured and stay at their binomial / Poisson models.
 *
 * `scripts/test-category-vor.ts` recomputes every value from the committed
 * weekly team totals (`scripts/fixtures/category-weekly-totals.json`, built
 * by `scripts/backtest-category-vor.ts --fixture`).
 */
export const CATEGORY_OVERDISPERSION: Readonly<Partial<Record<LeagueCategory, number>>> = {
  goals: 1.03,
  assists: 1.05,
  powerplayPoints: 1.01,
  shots: 1.35,
  hits: 1.37,
  blocks: 1.23,
  wins: 1.0,
  shutouts: 0.98,
};

/** Only for the "F" position *rank* (a board column), never for eligibility. */
const FORWARDS: readonly Position[] = ["C", "LW", "RW"];
const ALL_POSITIONS: readonly Position[] = ["C", "LW", "RW", "D", "G"];

/**
 * Per-category predictability factor, the same formula the main board starts
 * from (`stat-difficulty.ts` skillFactor): a category whose projections
 * explain holdout variance well is trusted more, floored at 0.75 so a model
 * miss can't zero a category. (The main board then shrinks it halfway toward
 * 1 *within* the skater and goalie groups; it never compares the groups —
 * see `deriveGoalieWeight` for how this path uses it.)
 */
export function predictability(r2: number | null | undefined): number {
  if (r2 == null || !Number.isFinite(r2)) return 1;
  return 0.75 + 0.25 * Math.max(0, Math.min(1, r2));
}

/** The main board's shrink toward 1 (`stat-difficulty.ts` SCARCITY_TILT). */
export const PREDICTABILITY_SHRINK = 0.5;

function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function sampleSd(values: number[]): number {
  if (values.length < 2) return 1;
  const m = mean(values);
  const v = values.reduce((s, x) => s + (x - m) ** 2, 0) / (values.length - 1);
  return Math.sqrt(v) || 1;
}

export function skaterGroup(p: Pick<LeaguePoolPlayer, "primaryPosition" | "position" | "positions">): SkaterGroup {
  const primary = p.primaryPosition ?? p.position ?? p.positions[0];
  return primary === "D" ? "D" : "F";
}

function eligiblePositions(p: Pick<LeaguePoolPlayer, "positions" | "position">): Position[] {
  const list = p.positions.length > 0 ? p.positions : [p.position];
  return [...new Set(list)];
}

interface GoalieVolumes {
  gp: number;
  saves: number;
  shots: number;
  goalsAgainst: number;
  wins: number;
  shutouts: number;
}

/**
 * Weight of the projection's own (integer-rounded) shutout count in the
 * smoothed value; the rest is the structural estimate. players.json rounds
 * shutouts to 1–4, and rounding alone (SD ≈ 0.29) is ~0.36 z — larger than
 * the real gaps inside the dense goalie tier — while the shutout model's
 * holdout R² is below zero, so the rounded count carries little signal of
 * its own.
 */
export const SHUTOUT_PROJECTION_SHARE = 0.5;

/**
 * Shutouts as a smooth function of workload and quality: half the projected
 * count, half GP × P(no goal in a game) with P = e^(−GA/GP) (Poisson), scaled
 * to the reference pool's shutout total.
 */
export function smoothedShutouts(
  raw: { gp: number; goalsAgainst: number; shutouts: number },
  base: Pick<GoalieBaseline, "shutoutsPerQualityGame">,
): number {
  if (!(raw.gp > 0) || !(base.shutoutsPerQualityGame > 0)) return raw.shutouts;
  const structural = base.shutoutsPerQualityGame * raw.gp * Math.exp(-raw.goalsAgainst / raw.gp);
  return SHUTOUT_PROJECTION_SHARE * raw.shutouts + (1 - SHUTOUT_PROJECTION_SHARE) * structural;
}

/**
 * Goalie volumes. With `base`, `shutouts` is the smoothed value every
 * consumer (z, display, team totals, leverage) uses; without it (only while
 * computing the baseline itself) the raw projection.
 */
function goalieVolumes(p: LeaguePoolPlayer, base?: GoalieBaseline): GoalieVolumes {
  const proj = p.projection as GoalieProjection;
  const shots = impliedShotsAgainst(proj);
  const raw = {
    gp: p.gamesPlayed,
    saves: proj.saves,
    shots,
    goalsAgainst: Math.max(0, shots - proj.saves),
    wins: proj.wins,
    shutouts: proj.shutouts,
  };
  return base ? { ...raw, shutouts: smoothedShutouts(raw, base) } : raw;
}

function goalieBaseline(reference: LeaguePoolPlayer[]): GoalieBaseline {
  let saves = 0;
  let shots = 0;
  let ga = 0;
  let gp = 0;
  let so = 0;
  let qualityGames = 0;
  for (const p of reference) {
    if (!p.isGoalie) continue;
    const v = goalieVolumes(p);
    saves += v.saves;
    shots += v.shots;
    ga += v.goalsAgainst;
    gp += v.gp;
    so += v.shutouts;
    if (v.gp > 0) qualityGames += v.gp * Math.exp(-v.goalsAgainst / v.gp);
  }
  return {
    savePct: shots > 0 ? saves / shots : 0,
    goalsAgainstPerGame: gp > 0 ? ga / gp : 0,
    shutoutsPerQualityGame: qualityGames > 0 ? so / qualityGames : 0,
  };
}

/**
 * Goalie category value in *team-contribution* units.
 * - SV%: saves above what a league-average goalie stops on the same shots —
 *   team SV% is Σsaves ÷ Σshots, so impact scales with workload.
 * - GAA: goals against prevented vs the league-average rate over the same
 *   games. Team GAA is ΣGA × 60 ÷ Σminutes; with minutes ≈ 60 × GP the
 *   goalie's pull on it is (lg GA/GP × GP − GA). GA = shots − saves, shots =
 *   saves ÷ SV%, so it rewards both stopping pucks and facing fewer of them.
 */
function goalieScoringValue(
  v: GoalieVolumes,
  cat: LeagueGoalieCategory,
  base: GoalieBaseline,
): number {
  switch (cat) {
    case "wins":
      return v.wins;
    case "shutouts":
      return v.shutouts;
    case "savePct":
      return v.saves - base.savePct * v.shots;
    case "goalsAgainstAverage":
      return base.goalsAgainstPerGame * v.gp - v.goalsAgainst;
  }
}

function goalieDisplayValue(v: GoalieVolumes, cat: LeagueGoalieCategory): number {
  switch (cat) {
    case "wins":
      return v.wins;
    case "shutouts":
      return v.shutouts;
    case "savePct":
      return v.shots > 0 ? v.saves / v.shots : 0;
    case "goalsAgainstAverage":
      return v.gp > 0 ? v.goalsAgainst / v.gp : 0;
  }
}

/**
 * Z scales over a reference pool (the draftable pool after pass 1).
 *
 * Skaters: z = (x − common mean) / pooled within-group SD, with F and D as the
 * groups. The *unit* is within-group because every team starts a fixed
 * 7F/4D core, so what separates teams is which forward / which defenseman
 * they start (the main engine's argument, `vor.ts` withinPositionStats). The
 * *centre* is common rather than per-group because Util (any skater) makes D
 * and F compete for the same seat: a D's blocks and an F's goals must land on
 * one value scale for the flex fill to compare them. C/LW/RW are one group —
 * without faceoffs their category profiles barely differ, and F/Util make
 * them interchangeable anyway.
 */
export function computeCategoryScales(
  profile: Pick<CategoryLeagueProfile, "categories">,
  reference: LeaguePoolPlayer[],
): CategoryScales {
  const skaters = reference.filter((p) => !p.isGoalie);
  const goalies = reference.filter((p) => p.isGoalie);
  const scales: CategoryScales = {
    skater: {},
    goalie: {},
    goalieBaseline: goalieBaseline(goalies),
  };

  for (const cat of profile.categories.skater) {
    const byGroup: Record<SkaterGroup, number[]> = { F: [], D: [] };
    for (const p of skaters) {
      const x = (p.projection as SkaterProjection)[cat] ?? 0;
      if (Number.isFinite(x)) byGroup[skaterGroup(p)].push(x);
    }
    const groupMeans = { F: mean(byGroup.F), D: mean(byGroup.D) };
    let ssq = 0;
    let n = 0;
    for (const g of ["F", "D"] as const) {
      for (const x of byGroup[g]) ssq += (x - groupMeans[g]) ** 2;
      n += byGroup[g].length;
    }
    const groupsUsed = (byGroup.F.length > 0 ? 1 : 0) + (byGroup.D.length > 0 ? 1 : 0);
    const sd = n > groupsUsed ? Math.sqrt(ssq / (n - groupsUsed)) || 1 : 1;
    scales.skater[cat] = {
      mean: mean([...byGroup.F, ...byGroup.D]),
      groupMeans,
      sd,
    };
  }

  for (const cat of profile.categories.goalie) {
    const values = goalies.map((p) =>
      goalieScoringValue(goalieVolumes(p, scales.goalieBaseline), cat, scales.goalieBaseline),
    );
    scales.goalie[cat] = { mean: mean(values), sd: sampleSd(values) };
  }

  return scales;
}

/**
 * Per-category z for one player.
 *
 * Skaters: group offset + soft-capped deviation from the group mean. The
 * tanh cap (same 2.75 cap as the main board, hits/blocks only) must see the
 * deviation from *position peers*: measured from the common centre, an
 * ordinary defenseman's blocks already sit ~+2 and the cap would flatten
 * every D instead of only the 200-block outliers it exists for.
 */
export function categoryZ(
  profile: Pick<CategoryLeagueProfile, "categories">,
  player: LeaguePoolPlayer,
  scales: CategoryScales,
  softCap = true,
): Partial<Record<LeagueCategory, number>> {
  const z: Partial<Record<LeagueCategory, number>> = {};
  if (player.isGoalie) {
    const v = goalieVolumes(player, scales.goalieBaseline);
    for (const cat of profile.categories.goalie) {
      const s = scales.goalie[cat];
      if (!s) continue;
      z[cat] = (goalieScoringValue(v, cat, scales.goalieBaseline) - s.mean) / s.sd;
    }
    return z;
  }
  const group = skaterGroup(player);
  for (const cat of profile.categories.skater) {
    const s = scales.skater[cat];
    if (!s) continue;
    const x = (player.projection as SkaterProjection)[cat] ?? 0;
    const offset = (s.groupMeans[group] - s.mean) / s.sd;
    const deviation = (x - s.groupMeans[group]) / s.sd;
    z[cat] = offset + (softCap ? softCapCategoryZ(cat, deviation) : deviation);
  }
  return z;
}

function displayStats(
  profile: Pick<CategoryLeagueProfile, "categories">,
  player: LeaguePoolPlayer,
  base: GoalieBaseline,
): Partial<Record<LeagueCategory, number>> {
  const stats: Partial<Record<LeagueCategory, number>> = {};
  if (player.isGoalie) {
    const v = goalieVolumes(player, base);
    for (const cat of profile.categories.goalie) stats[cat] = goalieDisplayValue(v, cat);
  } else {
    for (const cat of profile.categories.skater) {
      stats[cat] = (player.projection as SkaterProjection)[cat] ?? 0;
    }
  }
  return stats;
}

function sumZ(z: Partial<Record<LeagueCategory, number>>): number {
  let s = 0;
  for (const v of Object.values(z)) if (Number.isFinite(v)) s += v as number;
  return s;
}

export interface Valued {
  player: LeaguePoolPlayer;
  id: number;
  positions: Position[];
  z: Partial<Record<LeagueCategory, number>>;
  zSum: number;
  value: number;
}

function valuePool(
  profile: Pick<CategoryLeagueProfile, "categories">,
  players: LeaguePoolPlayer[],
  scales: CategoryScales,
  goalieWeight: number,
  softCap = true,
): Valued[] {
  return players.map((player) => {
    const z = categoryZ(profile, player, scales, softCap);
    const zSum = sumZ(z);
    return {
      player,
      id: player.id,
      positions: eligiblePositions(player),
      z,
      zSum,
      value: player.isGoalie ? zSum * goalieWeight : zSum,
    };
  });
}

function byValueDesc(a: Valued, b: Valued): number {
  return b.value - a.value || a.id - b.id;
}

export interface LeagueFill {
  starters: Map<StartingSlot, Valued[]>;
  bench: Valued[];
  slotOf: Map<number, ModelSlot>;
  drafted: Valued[];
  undrafted: Valued[];
}

/**
 * Seat all teams' starters optimally (see `fillSlots`), then bench depth:
 * `benchGoaliesPerTeam` goalies per team plus the best remaining skaters for
 * the other BN seats. Everyone left is the waiver pool.
 */
function fillLeague(
  profile: CategoryLeagueProfile,
  valued: Valued[],
  benchGoaliesPerTeam: number,
): LeagueFill {
  const ordered = [...valued].sort(byValueDesc);
  const slots: SlotSpec<StartingSlot>[] = startingSlotsInFillOrder(profile).map(
    (slot) => ({
      slot,
      capacity: profile.teams * profile.roster[slot],
      accepts: profile.slotEligibility[slot],
    }),
  );
  const fill = fillSlots<number, Valued, StartingSlot>(ordered, slots);
  const slotOf = new Map<number, ModelSlot>(fill.slotOf);

  const benchPerTeam = profile.roster.BN ?? 0;
  const benchGoalies = Math.min(benchPerTeam, benchGoaliesPerTeam) * profile.teams;
  const benchSkaters = benchPerTeam * profile.teams - benchGoalies;
  const bench: Valued[] = [];
  let g = 0;
  let s = 0;
  for (const v of fill.unassigned) {
    if (v.player.isGoalie ? g >= benchGoalies : s >= benchSkaters) continue;
    if (v.player.isGoalie) g++;
    else s++;
    bench.push(v);
    slotOf.set(v.id, "BN");
  }

  const drafted = ordered.filter((v) => slotOf.has(v.id));
  const undrafted = ordered.filter((v) => !slotOf.has(v.id));
  return { starters: fill.bySlot, bench, slotOf, drafted, undrafted };
}

/**
 * Exchange rate between goalie and skater z units.
 *
 * In H2H a category is won week by week, so a stat's worth is how far it
 * moves P(win) of that week's category: ∂P/∂x ∝ 1 / SD(weekly team total).
 * One z unit is `sd_c` season units, so its leverage is
 *   λ_c = sd_c / √Var(average team's season total_c)
 * (weeks cancel between categories). Noise model: the per-game counting stats
 * (goals … blocks, shutouts, goals against) Poisson; SV% binomial per shot
 * faced, in saves units; wins binomial per goalie appearance, because there
 * the per-trial outcome is a coin flip and the trial count is managed. Each
 * variance is then multiplied by φ_c², the over-dispersion measured on real
 * weeks (`CATEGORY_OVERDISPERSION`): shots, hits and blocks swing more than
 * Poisson even after the league-wide weekly shocks are removed.
 * The average team's goalie volume is floored at the league's weekly
 * appearance minimum — teams stream to reach it.
 *
 * Two goalies carry a team's whole goalie line while twelve skaters share the
 * skater line, and that is what λ captures: each goalie z unit is a bigger
 * slice of a smaller weekly total. Within a group the categories stay
 * equally weighted (one matchup point each, like the main board); only the
 * *mean* leverage crosses groups. The mean is arithmetic on purpose: a
 * player's value is an unweighted sum of his category z, so the leverage of
 * "one z unit, spread over the group's categories" is the arithmetic mean
 * (HIT, the most volatile-relative-to-noise skater category, does pull it up
 * — that is real: a hitter moves weekly HIT more reliably than a scorer
 * moves G).
 *
 * The goalie z units here are those of the projections BEFORE the SV% shrink:
 * the shrink composes SV% and GAA, and the weak goalie projections it exists
 * for are already discounted by the predictability ratio below — one channel,
 * not two (it used to be both, so the shrink constant alone moved the weight
 * from 0.51 to 0.81).
 *
 * The result is then scaled by a predictability ratio: goalie projections
 * barely beat a flat mean out of sample while skater ones explain ~75–85 %.
 * This cross-group discount is a *modelling choice*, not a rule the main
 * board applies (it discounts goalies with its own hand-set factor): it uses
 * the per-category factor 0.75 + 0.25·R² unshrunk. The main board's
 * half-shrink applied across all ten categories would give a softer ratio;
 * it is reported as `predictabilityRatioShrunk` for sensitivity. Finally the
 * backtest-validated `GOALIE_WEIGHT_CALIBRATION`.
 */
export function deriveGoalieWeight(
  profile: CategoryLeagueProfile,
  scales: CategoryScales,
  starters: Map<StartingSlot, Valued[]>,
  r2: CategoryVorOptions["r2"] = {},
  opts: {
    /** Weekly over-dispersion per category (`CATEGORY_OVERDISPERSION`); absent = Poisson. */
    overdispersion?: Partial<Record<LeagueCategory, number>>;
    /**
     * Goalie z units for the leverage, from the pool BEFORE the SV% shrink.
     * The shrink is for composing SV% and GAA; it must not also set the
     * exchange rate, which the predictability ratio already discounts for
     * the same weak goalie projections (counted once, not twice).
     */
    goalieSd?: Partial<Record<LeagueGoalieCategory, number>>;
    /** `GOALIE_WEIGHT_CALIBRATION` by default. */
    calibration?: number;
  } = {},
): GoalieWeightBreakdown {
  const phi2 = (cat: LeagueCategory) => (opts.overdispersion?.[cat] ?? 1) ** 2;
  const teams = profile.teams;
  const leverage: Partial<Record<LeagueCategory, number>> = {};

  const skaterStarters: Valued[] = [];
  const goalieStarters: Valued[] = [];
  for (const [slot, list] of starters) {
    (slot === "G" ? goalieStarters : skaterStarters).push(...list);
  }

  for (const cat of profile.categories.skater) {
    const total =
      skaterStarters.reduce(
        (s, v) => s + ((v.player.projection as SkaterProjection)[cat] ?? 0),
        0,
      ) / teams;
    // `sd` is the uncapped category SD, i.e. the real units one z unit buys
    // *at the group mean* — where the soft cap's slope is exactly 1, so it is
    // the right linearisation point even for hits and blocks. (Averaging the
    // cap's slope over the whole pool instead would raise hits ~17 % and cut
    // the goalie weight ~7 %; that convention would re-inflate in the exchange
    // rate what the cap deliberately deflates in the tails.)
    const sd = scales.skater[cat]?.sd ?? 1;
    leverage[cat] = total > 0 ? sd / Math.sqrt(total * phi2(cat)) : 0;
  }

  const vol = goalieStarters.map((v) => goalieVolumes(v.player, scales.goalieBaseline));
  const teamGp = vol.reduce((s, v) => s + v.gp, 0) / teams;
  const floorGp = profile.minGoalieAppearancesPerWeek * profile.matchupWeeks;
  const scale = teamGp > 0 ? Math.max(1, floorGp / teamGp) : 1;
  const team = {
    gp: teamGp * scale,
    wins: (vol.reduce((s, v) => s + v.wins, 0) / teams) * scale,
    shutouts: (vol.reduce((s, v) => s + v.shutouts, 0) / teams) * scale,
    shots: (vol.reduce((s, v) => s + v.shots, 0) / teams) * scale,
    ga: (vol.reduce((s, v) => s + v.goalsAgainst, 0) / teams) * scale,
  };
  const sv = scales.goalieBaseline.savePct;
  const winRate = team.gp > 0 ? team.wins / team.gp : 0;
  const variance: Record<LeagueGoalieCategory, number> = {
    // Binomial over the appearances the team gives its goalies, with that
    // count taken as managed rather than random — the same treatment SV%
    // already gets (shots faced carry no variance of their own either).
    // Wins is the one category here whose per-trial outcome is a coin flip
    // (p ≈ 0.49) instead of a rare event, so the trial count matters:
    // Var(W) = N·p(1−p) + p²·Var(N) runs from 26 (managed N) to 51 (Poisson
    // N, i.e. Var = E[W]) for this league. Poisson would mean an SD of two
    // appearances a week around a mean the league *mandates* to be at least
    // four — the floor just above exists precisely because a team's two or
    // three goalies reliably start four to six games a week — so the managed
    // end is the consistent choice, and it roughly doubles wins' leverage.
    wins: team.gp * winRate * (1 - winRate),
    // Rare event (p ≈ 0.05 per appearance): Poisson is a good approximation
    // whatever the trial count.
    shutouts: team.shutouts,
    savePct: team.shots * sv * (1 - sv),
    goalsAgainstAverage: team.ga,
  };
  for (const cat of profile.categories.goalie) {
    const sd = opts.goalieSd?.[cat] ?? scales.goalie[cat]?.sd ?? 1;
    leverage[cat] = variance[cat] > 0 ? sd / Math.sqrt(variance[cat] * phi2(cat)) : 0;
  }

  const skaterLev = mean(profile.categories.skater.map((c) => leverage[c] ?? 0));
  const goalieLev = mean(profile.categories.goalie.map((c) => leverage[c] ?? 0));
  const leverageRatio = skaterLev > 0 ? goalieLev / skaterLev : 1;

  // GAA has no model of its own: it is built from saves and SV%, so it is
  // only as predictable as the weaker of the two.
  const goalieR2 = (cat: LeagueGoalieCategory): number | null | undefined =>
    cat === "goalsAgainstAverage"
      ? Math.min(r2.saves ?? Infinity, r2.savePct ?? Infinity)
      : r2[cat];
  const skaterPred = mean(profile.categories.skater.map((c) => predictability(r2[c])));
  const goaliePred = mean(
    profile.categories.goalie.map((c) => {
      const v = goalieR2(c);
      return predictability(v === Infinity ? null : v);
    }),
  );
  const predictabilityRatio = skaterPred > 0 ? goaliePred / skaterPred : 1;

  // Sensitivity: the main board's half-shrink toward 1, normalised over all
  // of this league's categories (so the two groups become comparable).
  const nSk = profile.categories.skater.length;
  const nG = profile.categories.goalie.length;
  const allMean = (skaterPred * nSk + goaliePred * nG) / Math.max(1, nSk + nG);
  const shrink = (x: number) => 1 + PREDICTABILITY_SHRINK * (allMean > 0 ? x / allMean - 1 : 0);
  const predictabilityRatioShrunk = shrink(skaterPred) > 0 ? shrink(goaliePred) / shrink(skaterPred) : 1;

  const calibration = opts.calibration ?? GOALIE_WEIGHT_CALIBRATION;
  return {
    weight: leverageRatio * predictabilityRatio * calibration,
    calibration,
    leverageRatio,
    predictabilityRatio,
    predictabilityRatioShrunk,
    leverage,
    goalieAppearancesPerWeek: team.gp / profile.matchupWeeks,
  };
}

/**
 * Replacement value per position and flex slot.
 *
 * Raw level = the best undrafted player eligible there (F = best undrafted
 * forward, Util = best undrafted skater). A position's *effective* level
 * also follows flex chains: when a flex slot S that accepts P seats at least
 * one P-eligible player league-wide, losing a P starter is covered by moving
 * that player from S into the P seat and refilling S from waivers — so P is
 * replaced at S's level, not at the best undrafted P. (Here: centres sit in
 * F and Util, so C is replaced at the F level; no D sits in Util, so D keeps
 * its own level.) Player VOR, slot VOR and the published board all use the
 * effective levels.
 *
 * Caveat: "seats at least one" is read off the assignment `fillSlots`
 * produced, and for the forward/flex pairs several maximum assignments exist,
 * so that test is a tie-break rather than a property of the drafted set. It
 * only bites when the raw per-position levels are far apart — here they are
 * within 0.05 (C −4.10, LW −4.06, RW −4.05), and the D answer is determinate
 * (no maximum assignment seats a defenseman at Util), so the effective levels
 * are safe. A thinner pool at one forward position, or a league where one
 * defenseman does reach Util, would need the real marginal instead (refill the
 * league with one starter of that position removed and read what the fill
 * loses).
 */
function replacementLevels(
  profile: CategoryLeagueProfile,
  undrafted: Valued[],
  drafted: Valued[],
  starters: Map<StartingSlot, Valued[]>,
): CategoryVorResult["replacementLevels"] {
  const raw: Partial<Record<Position, number>> = {};
  for (const pos of ALL_POSITIONS) {
    const best = undrafted.find((v) => v.positions.includes(pos));
    if (best) {
      raw[pos] = best.value;
      continue;
    }
    // Pool exhausted (tiny test pools only): the weakest drafted player at
    // the position is the marginal one.
    const eligible = drafted.filter((v) => v.positions.includes(pos));
    raw[pos] = eligible.length > 0 ? Math.min(...eligible.map((v) => v.value)) : 0;
  }
  const bestOf = (list: readonly Position[]) =>
    Math.max(...list.map((p) => raw[p] ?? -Infinity));

  const flexLevel = new Map<StartingSlot, number>();
  for (const slot of Object.keys(profile.slotEligibility) as StartingSlot[]) {
    const accepts = profile.slotEligibility[slot];
    if (accepts.length > 1) flexLevel.set(slot, bestOf(accepts));
  }

  const levels: CategoryVorResult["replacementLevels"] = {};
  for (const pos of ALL_POSITIONS) {
    let level = raw[pos] ?? 0;
    for (const [slot, flex] of flexLevel) {
      if (!profile.slotEligibility[slot].includes(pos)) continue;
      const seatsOne = (starters.get(slot) ?? []).some((v) => v.positions.includes(pos));
      if (seatsOne && flex > level) level = flex;
    }
    levels[pos] = level;
  }
  // The flex seats' own levels come from the profile's eligibility, never from
  // a hard-coded forward / skater list: a league whose Util does not accept D
  // would otherwise be handed the best undrafted defenseman as the value of a
  // seat that cannot hold one.
  for (const slot of ["F", "Util"] as const) {
    const accepts = profile.slotEligibility[slot];
    if (accepts && accepts.length > 0) levels[slot] = bestOf(accepts);
  }
  // A flex seat follows the chains too: when a broader flex seat (Util)
  // holds a player this one accepts (a forward), losing this seat's starter
  // is covered by moving him over and refilling the broader seat, so F is
  // replaced at Util's level when that is higher. Without it F sat BELOW the
  // positions it feeds once the best undrafted defenseman beat every
  // undrafted forward (2026-11-20: F −3.871, C / LW / RW / Util −3.847): a
  // winger was worth 0.024 more at F than at his own seat, and a lineup of
  // one hand-moved winger did not add up to his published VOR.
  for (const slot of ["F", "Util"] as const) {
    const accepts = profile.slotEligibility[slot];
    if (!accepts || accepts.length === 0) continue;
    for (const other of ["F", "Util"] as const) {
      const wider = profile.slotEligibility[other];
      if (other === slot || !wider || !accepts.every((p) => wider.includes(p))) continue;
      const holdsOne = (starters.get(other) ?? []).some((v) => v.positions.some((p) => accepts.includes(p)));
      if (holdsOne && (levels[other] ?? -Infinity) > (levels[slot] ?? -Infinity)) levels[slot] = levels[other];
    }
  }
  return levels;
}

/**
 * League-average team, seat by seat.
 *
 * The *set* of skaters a 12-team league seats is determined, but which of
 * C/LW/RW/F/Util each one occupies is not: `fillSlots` reaches a
 * maximum-value set, and among the many assignments of that set it takes the
 * first one its slot order happens to produce. Averaging z per slot type off
 * that single assignment therefore measures the slot order, not the league —
 * with C tried first, every multi-eligible forward lands at C and the RW line
 * is left holding whoever is pure RW (a ~3.8 z gap between "average C" and
 * "average RW" of the same league).
 *
 * So average forwards and defensemen separately — that split *is* determined
 * (it comes from the primary position, not the seat) — and give each seat the
 * F/D mixture its occupants have. Only Util is ever mixed here. The
 * seats-weighted sum is unchanged, so `zTotals` still equals the
 * league-average team's line exactly.
 */
function averageTeam(
  profile: CategoryLeagueProfile,
  starters: Map<StartingSlot, Valued[]>,
  base: GoalieBaseline,
): AverageTeam {
  const slotZ: AverageTeam["slotZ"] = {};
  const slotStats: AverageTeam["slotStats"] = {};
  const zTotals: AverageTeam["zTotals"] = {};

  const groups: SkaterGroup[] = ["F", "D"];
  const pool: Record<SkaterGroup, Valued[]> = { F: [], D: [] };
  for (const [slot, list] of starters) {
    if (slot === "G") continue;
    for (const v of list) pool[skaterGroup(v.player)].push(v);
  }
  const groupZ: Record<SkaterGroup, Partial<Record<SkaterCategory, number>>> = { F: {}, D: {} };
  const groupLine: Record<SkaterGroup, Partial<Record<SkaterCategory, number>>> = { F: {}, D: {} };
  for (const g of groups) {
    for (const cat of profile.categories.skater) {
      groupZ[g][cat] = mean(pool[g].map((v) => v.z[cat] ?? 0));
      groupLine[g][cat] = mean(
        pool[g].map((v) => (v.player.projection as SkaterProjection)[cat] ?? 0),
      );
    }
  }

  for (const [slot, list] of starters) {
    const perCat: Partial<Record<LeagueCategory, number>> = {};
    if (slot === "G") {
      for (const cat of profile.categories.goalie) {
        const vals = list.map((v) => v.z[cat]).filter((x): x is number => x != null);
        if (vals.length === 0) continue;
        perCat[cat] = mean(vals);
        zTotals[cat] = (zTotals[cat] ?? 0) + perCat[cat]! * (profile.roster[slot] ?? 0);
      }
      const vol = list.map((v) => goalieVolumes(v.player, base));
      slotStats[slot] = {
        wins: mean(vol.map((v) => v.wins)),
        shutouts: mean(vol.map((v) => v.shutouts)),
        saves: mean(vol.map((v) => v.saves)),
        goalsAgainst: mean(vol.map((v) => v.goalsAgainst)),
        gamesPlayed: mean(vol.map((v) => v.gp)),
      };
      slotZ[slot] = perCat;
      continue;
    }
    const seated: Record<SkaterGroup, number> = { F: 0, D: 0 };
    for (const v of list) seated[skaterGroup(v.player)]++;
    const n = seated.F + seated.D;
    const blend = (per: Record<SkaterGroup, Partial<Record<SkaterCategory, number>>>, cat: SkaterCategory) =>
      n > 0 ? groups.reduce((s, g) => s + seated[g] * (per[g][cat] ?? 0), 0) / n : 0;
    const line: Record<string, number> = {};
    for (const cat of profile.categories.skater) {
      perCat[cat] = blend(groupZ, cat);
      zTotals[cat] = (zTotals[cat] ?? 0) + perCat[cat]! * (profile.roster[slot] ?? 0);
      line[cat] = blend(groupLine, cat);
    }
    slotZ[slot] = perCat;
    slotStats[slot] = line;
  }

  const totals: AverageTeam["totals"] = {};
  const teams = profile.teams;
  const skaters = [...starters].filter(([s]) => s !== "G").flatMap(([, l]) => l);
  for (const cat of profile.categories.skater) {
    totals[cat] =
      skaters.reduce(
        (s, v) => s + ((v.player.projection as SkaterProjection)[cat] ?? 0),
        0,
      ) / teams;
  }
  const g = (starters.get("G") ?? []).map((v) => goalieVolumes(v.player, base));
  const sum = (f: (v: GoalieVolumes) => number) => g.reduce((s, v) => s + f(v), 0);
  for (const cat of profile.categories.goalie) {
    if (cat === "wins") totals.wins = sum((v) => v.wins) / teams;
    if (cat === "shutouts") totals.shutouts = sum((v) => v.shutouts) / teams;
    if (cat === "savePct") {
      const shots = sum((v) => v.shots);
      totals.savePct = shots > 0 ? sum((v) => v.saves) / shots : base.savePct;
    }
    if (cat === "goalsAgainstAverage") {
      const gp = sum((v) => v.gp);
      totals.goalsAgainstAverage =
        gp > 0 ? sum((v) => v.goalsAgainst) / gp : base.goalsAgainstPerGame;
    }
  }
  return { slotZ, slotStats, zTotals, totals };
}

/**
 * Two passes, like `applyVor`: pass 1 scores against the whole pool only to
 * find who a 12-team league actually drafts; pass 2 re-centres and re-scales
 * every category on that drafted pool (hundreds of near-zero fringe players
 * would otherwise set the means and SDs), then fills the league again and
 * reads replacement off the waiver pool.
 */
export function applyCategoryVor(
  profile: CategoryLeagueProfile,
  rawPlayers: LeaguePoolPlayer[],
  options: CategoryVorOptions = {},
): CategoryVorResult {
  const benchGoalies = options.benchGoaliesPerTeam ?? 1;
  const softCap = options.softCap ?? true;
  // Before anything is valued: goalie SV% only gets the spread real goalie
  // skill supports, with shots against and GP untouched so GA and GAA follow.
  const { players, shrink } =
    options.savePctSkillSd === null
      ? { players: rawPlayers, shrink: { factor: 1, mean: 0, spread: 0, count: 0 } }
      : shrinkGoalieSavePct(rawPlayers, options.savePctSkillSd);

  // Pass 1. The goalie weight cannot change who is drafted — goalie and
  // skater seats never overlap, bench composition is fixed — so 1 is fine.
  const passOneScales = computeCategoryScales(profile, players);
  const passOne = fillLeague(
    profile,
    valuePool(profile, players, passOneScales, 1, softCap),
    benchGoalies,
  );
  const reference = passOne.drafted.map((v) => v.player);

  // Pass 2.
  const scales = computeCategoryScales(profile, reference);
  const unweighted = fillLeague(
    profile,
    valuePool(profile, players, scales, 1, softCap),
    benchGoalies,
  );
  // The exchange rate reads the goalie z units of the same drafted pool
  // before the SV% shrink (see `deriveGoalieWeight`).
  const drafted = new Set(reference.map((p) => p.id));
  const rawGoalieScales = computeCategoryScales(
    profile,
    rawPlayers.filter((p) => drafted.has(p.id)),
  ).goalie;
  const derived = deriveGoalieWeight(profile, scales, unweighted.starters, options.r2, {
    overdispersion: options.overdispersion ?? CATEGORY_OVERDISPERSION,
    goalieSd: options.goalieLeverageOnShrunk
      ? undefined
      : Object.fromEntries(Object.entries(rawGoalieScales).map(([c, v]) => [c, v.sd])),
    calibration: options.goalieWeightCalibration,
  });
  const goalieWeight: GoalieWeightBreakdown =
    options.goalieWeight != null ? { ...derived, weight: options.goalieWeight } : derived;

  const valued = valuePool(profile, players, scales, goalieWeight.weight, softCap);
  const league = fillLeague(profile, valued, benchGoalies);
  const replacement = replacementLevels(profile, league.undrafted, league.drafted, league.starters);

  const scored = valued.map((v) => {
    const vorByPosition: Partial<Record<Position, number>> = {};
    let vor = -Infinity;
    let vorPosition: Position = v.positions[0] ?? v.player.position;
    for (const pos of v.positions) {
      const x = v.value - (replacement[pos] ?? 0);
      vorByPosition[pos] = x;
      if (x > vor) {
        vor = x;
        vorPosition = pos;
      }
    }
    return {
      v,
      vor: Number.isFinite(vor) ? vor : 0,
      vorPosition,
      vorByPosition,
    };
  });
  scored.sort((a, b) => b.vor - a.vor || b.v.value - a.v.value || a.v.id - b.v.id);

  const positionRanks = new Map<number, Partial<Record<Position | "F", number>>>();
  const rankBy = (
    key: Position | "F",
    eligible: (s: (typeof scored)[number]) => boolean,
    score: (s: (typeof scored)[number]) => number,
  ) => {
    scored
      .filter(eligible)
      .sort((a, b) => score(b) - score(a) || a.v.id - b.v.id)
      .forEach((s, i) => {
        const entry = positionRanks.get(s.v.id) ?? {};
        entry[key] = i + 1;
        positionRanks.set(s.v.id, entry);
      });
  };
  for (const pos of ALL_POSITIONS) {
    rankBy(
      pos,
      (s) => s.v.positions.includes(pos),
      (s) => s.vorByPosition[pos] ?? -Infinity,
    );
  }
  rankBy(
    "F",
    (s) => s.v.positions.some((p) => FORWARDS.includes(p)),
    (s) =>
      Math.max(...FORWARDS.map((p) => s.vorByPosition[p] ?? -Infinity)),
  );

  const players_: ScoredLeaguePlayer[] = scored.map((s, index) => {
    const p = s.v.player;
    const vol = p.isGoalie ? goalieVolumes(p, scales.goalieBaseline) : null;
    return {
      id: p.id,
      name: p.name,
      team: p.team,
      positions: s.v.positions,
      isGoalie: p.isGoalie,
      group: p.isGoalie ? "G" : skaterGroup(p),
      gamesPlayed: p.gamesPlayed,
      stats: displayStats(profile, p, scales.goalieBaseline),
      ...(vol ? { goalieRaw: { saves: vol.saves, goalsAgainst: vol.goalsAgainst } } : {}),
      z: s.v.z,
      value: s.v.value,
      vor: s.vor,
      vorPosition: s.vorPosition,
      vorByPosition: s.vorByPosition,
      rank: index + 1,
      positionRanks: positionRanks.get(p.id) ?? {},
      modelSlot: league.slotOf.get(p.id) ?? null,
    };
  });

  return {
    players: players_,
    scales,
    goalieWeight,
    replacementLevels: replacement,
    averageTeam: averageTeam(profile, league.starters, scales.goalieBaseline),
    draftedIds: league.drafted.map((v) => v.id),
    goalieSavePctShrink: shrink,
  };
}
