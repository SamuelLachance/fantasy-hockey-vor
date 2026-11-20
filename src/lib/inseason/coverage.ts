/**
 * Did the in-season update read this season's stats of (nearly) every NHL
 * regular? On 2026-11-19 the NHL stats REST started capping pages at 100
 * rows: the update read 100 of 784 skaters, gave the other ~680 zero games
 * played (Heiskanen, healthy, 17 GP: 0 GP and 27 rest-of-season games
 * instead of 47), and `check:data` passed the file.
 *
 * Regulars: skaters with a pre-season projection of at least half a season
 * (41 GP) whose club has played 5 games or more, not first-season newcomers.
 * Each must have dressed this season or be on the injury report.
 *
 * Measured on 2026-11-20 (611 regulars, clubs at 17-23 games played):
 * a complete read covers 95.1% (581; the rest sent down or scratched for
 * good), the 100-row read 23.1% (141). The floor of 80% sits between the
 * two with room on both sides; before any club reaches 5 games (opening
 * week) there is nothing to measure.
 */
export const COVERAGE_MIN_PRESEASON_GP = 41;
export const COVERAGE_MIN_TEAM_GAMES = 5;
export const COVERAGE_FLOOR = 0.8;
/** Fewer regulars than this to measure: no verdict (opening days). */
export const COVERAGE_MIN_SAMPLE = 200;
const SEASON_GAMES = 82;

export interface CoveragePlayer {
  id: number;
  isGoalie: boolean;
  inSeason?: { gp: number; teamLeft: number; injury: unknown; newcomer?: true } | null;
}

export interface Coverage {
  regulars: number;
  covered: number;
  share: number;
  /** Null when the sample is too small to judge. */
  ok: boolean | null;
}

export function inSeasonCoverage(players: readonly CoveragePlayer[], preseasonGames: ReadonlyMap<number, number>): Coverage {
  const regulars = players.filter(
    (p) =>
      !p.isGoalie &&
      p.inSeason &&
      !p.inSeason.newcomer &&
      (preseasonGames.get(p.id) ?? 0) >= COVERAGE_MIN_PRESEASON_GP &&
      SEASON_GAMES - p.inSeason.teamLeft >= COVERAGE_MIN_TEAM_GAMES,
  );
  const covered = regulars.filter((p) => (p.inSeason!.gp ?? 0) > 0 || p.inSeason!.injury != null).length;
  const share = regulars.length ? covered / regulars.length : 0;
  return {
    regulars: regulars.length,
    covered,
    share,
    ok: regulars.length < COVERAGE_MIN_SAMPLE ? null : share >= COVERAGE_FLOOR,
  };
}
