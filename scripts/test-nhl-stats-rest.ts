/**
 * api.nhle.com/stats/rest pages by 100 rows whatever `limit` says (since
 * about 2026-11-19): every report is read page by page with a stable sort,
 * de-duplicated, and a short read throws instead of handing 100 of 784
 * skaters to the in-season update (src/lib/nhl-stats-rest.ts).
 * Run: npx tsx scripts/test-nhl-stats-rest.ts
 */
import { fetchAllStatsRest, statsRestKeys, statsRestPageUrl, type StatsRestPage } from "../src/lib/nhl-stats-rest";

let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (!ok) {
    failed++;
    console.error(`FAIL: ${name}${detail ? ` (${detail})` : ""}`);
  }
}

type R = { playerId: number; gameId?: number };
const players = (n: number): R[] => Array.from({ length: n }, (_, i) => ({ playerId: 8470000 + i }));

/** A server that caps pages at 100 and honours start / sort, as api.nhle.com does now. */
function server(rows: R[], opts: { cap?: number; unstable?: boolean } = {}) {
  const urls: string[] = [];
  const get = async (url: string): Promise<StatsRestPage<R>> => {
    urls.push(url);
    const u = new URL(url);
    const limit = Number(u.searchParams.get("limit"));
    const start = Number(u.searchParams.get("start") ?? 0);
    const n = Math.min(opts.cap ?? 100, limit < 0 ? Infinity : limit);
    // Unsorted pages of the real server shift: some rows come twice, others never.
    const from = opts.unstable && start > 0 ? start + 1 : start;
    return { data: rows.slice(from, from + n), total: rows.length };
  };
  return { get, urls };
}

async function main() {
  // The page URL: the caller's limit / start / sort replaced, the rest kept.
  const page = statsRestPageUrl("https://api.nhle.com/stats/rest/en/skater/summary?limit=-1&start=0&cayenneExp=seasonId=20262027%20and%20gameTypeId=2", 200);
  check("page url keeps the filter", page.includes("cayenneExp=seasonId=20262027%20and%20gameTypeId=2"), page);
  check("page url pages by 100 from start", page.includes("limit=100&start=200") && !page.includes("limit=-1"), page);
  check("page url sorts on playerId", decodeURIComponent(page).includes('sort=[{"property":"playerId","direction":"ASC"}]'), page);
  check("game-by-game report sorts on playerId and gameId", statsRestKeys("x?isAggregate=false&isGame=true").join() === "playerId,gameId");
  check("season report sorts on playerId", statsRestKeys("x?cayenneExp=seasonId=20262027").join() === "playerId");

  // 784 skaters through pages of 100: every one, in 8 requests.
  const s = server(players(784));
  const all = await fetchAllStatsRest("https://api.nhle.com/stats/rest/en/skater/summary?cayenneExp=seasonId=20262027", s.get);
  check("reads every row past the 100 cap", all.data.length === 784 && all.total === 784, `${all.data.length}/${all.total}`);
  check("one request per page", s.urls.length === 8, String(s.urls.length));
  check("distinct players", new Set(all.data.map((r) => r.playerId)).size === 784);

  // Shifting pages (no stable order): rows go missing and the read fails, never short.
  const bad = server(players(784), { unstable: true });
  let threw = "";
  try {
    await fetchAllStatsRest("https://api.nhle.com/stats/rest/en/skater/summary?cayenneExp=x", bad.get);
  } catch (e) {
    threw = (e as Error).message;
  }
  check("overlapping pages throw", /distinct rows of 784/.test(threw), threw);

  // A server that stops answering rows before `total`: throws.
  let threw2 = "";
  try {
    await fetchAllStatsRest("https://api.nhle.com/stats/rest/en/skater/summary?cayenneExp=x", async (url) => {
      const start = Number(new URL(url).searchParams.get("start"));
      return { data: start >= 300 ? [] : players(784).slice(start, start + 100), total: 784 };
    });
  } catch (e) {
    threw2 = (e as Error).message;
  }
  check("an empty page before total throws", /300 distinct rows of 784/.test(threw2), threw2);

  // Game-by-game rows: a player appears once per game.
  const games: R[] = [];
  for (let g = 0; g < 30; g++) for (let p = 0; p < 12; p++) games.push({ playerId: 8470000 + p, gameId: 2026020000 + g });
  const gr = await fetchAllStatsRest("https://x/skater/timeonice?isAggregate=false&isGame=true&cayenneExp=y", server(games).get);
  check("game rows keyed on player and game", gr.data.length === 360, String(gr.data.length));

  // An offline replay answers every URL with one body and no total: that body is the report.
  const replay = await fetchAllStatsRest("https://x/goalie/summary?cayenneExp=y", async () => ({ data: players(77) }));
  check("a page without total is the whole report", replay.data.length === 77 && replay.total === 77);

  // A window over 10,000 rows cannot be trusted (total itself caps there).
  let threw3 = "";
  try {
    await fetchAllStatsRest("https://x/skater/timeonice?isGame=true&cayenneExp=y", async () => ({ data: [], total: 10000 }));
  } catch (e) {
    threw3 = (e as Error).message;
  }
  check("10,000 rows or more throws", /over the 10000/.test(threw3), threw3);

  if (failed) {
    console.error(`${failed} check(s) failed`);
    process.exit(1);
  }
  console.log("OK: stats REST pagination");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
