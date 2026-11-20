/**
 * The in-season coverage guard of check:data (src/lib/inseason/coverage.ts):
 * a read that missed most regulars' games fails, a complete one passes, the
 * opening days are not judged.
 * Run: npx tsx scripts/test-in-season-coverage.ts
 */
import { COVERAGE_FLOOR, inSeasonCoverage, type CoveragePlayer } from "../src/lib/inseason/coverage";

let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (!ok) {
    failed++;
    console.error(`FAIL: ${name}${detail ? ` (${detail})` : ""}`);
  }
}

const pre = new Map<number, number>();
function roster(n: number, played: (i: number) => boolean, teamGames = 18): CoveragePlayer[] {
  return Array.from({ length: n }, (_, i) => {
    pre.set(i, 70);
    return { id: i, isGoalie: false, inSeason: { gp: played(i) ? 12 : 0, teamLeft: 82 - teamGames, injury: null } };
  });
}

// 2026-11-20 as measured: 95% of 611 regulars have dressed with a full read.
const full = inSeasonCoverage(roster(611, (i) => i < 581), pre);
check("complete read passes", full.ok === true, `${full.share}`);

// The 100-row read: ~23% of the regulars have games.
const short = inSeasonCoverage(roster(611, (i) => i < 141), pre);
check("100-row read fails", short.ok === false, `${short.share}`);

// Injured players without games count as covered.
const hurt = roster(300, (i) => i < 200).map((p, i) => (i >= 200 ? { ...p, inSeason: { ...p.inSeason!, injury: { status: "Out" } } } : p));
check("injured regulars without games are covered", inSeasonCoverage(hurt, pre).ok === true);

// Opening week: clubs under 5 games, nothing to judge.
const opening = inSeasonCoverage(roster(611, () => false, 3), pre);
check("opening days are not judged", opening.ok === null && opening.regulars === 0);

// Depth players (pre-season < 41 GP), goalies and newcomers are not regulars.
pre.set(9001, 20);
pre.set(9002, 60);
pre.set(9003, 60);
const extra: CoveragePlayer[] = [
  { id: 9001, isGoalie: false, inSeason: { gp: 0, teamLeft: 60, injury: null } },
  { id: 9002, isGoalie: true, inSeason: { gp: 0, teamLeft: 60, injury: null } },
  { id: 9003, isGoalie: false, inSeason: { gp: 0, teamLeft: 60, injury: null, newcomer: true } },
];
check("depth, goalies, newcomers left out", inSeasonCoverage([...roster(250, () => true), ...extra], pre).regulars === 250);
check("floor between the two reads", COVERAGE_FLOOR > 0.231 && COVERAGE_FLOOR < 0.951);

if (failed) {
  console.error(`${failed} check(s) failed`);
  process.exit(1);
}
console.log("OK: in-season coverage guard");
