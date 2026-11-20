/**
 * Every row of an api.nhle.com/stats/rest report, page by page.
 *
 * Until about 2026-11-19 `limit=-1` returned a whole report in one page.
 * Since then the server caps every page at 100 rows whatever `limit` says
 * (skater/summary 20262027: `data.length` 100, `total` 784; limit=-1, 200
 * and 1000 alike), and nothing failed: the in-season update read 100 of 784
 * skaters, gave the other ~680 zero games played, and the Captains dynasty
 * gates caught it two steps later. So:
 *
 * - the report is read in pages of 100 (`limit=100&start=N`) until `total`;
 * - every page carries a STABLE sort (playerId, plus gameId for a
 *   game-by-game report): unsorted pages overlap (784 rows read, only 773
 *   distinct players, 11 duplicated and 11 missing);
 * - rows are de-duplicated on that key, and the read FAILS when fewer
 *   distinct rows than `total` came back, instead of handing a short report
 *   to the caller.
 *
 * The caller's `getPage` does the HTTP (its own throttle ≥ 1.1 s, User-Agent,
 * retries); a page without `total` (an offline replay) is the whole report.
 */
export const STATS_REST_PAGE = 100;

/** Above this many rows one query is unreliable (`total` itself caps at 10,000): split the window. */
export const STATS_REST_MAX_TOTAL = 10_000;

export interface StatsRestPage<R> {
  data: R[];
  total?: number;
}

/** Thrown when a query counts 10,000 rows or more: the caller splits its window. */
export class StatsRestOverflow extends Error {}

/** The sort keys of a report: playerId, plus gameId when it is game by game (not summed over the games). */
export function statsRestKeys(url: string): string[] {
  return /[?&]isGame=true/.test(url) && !/[?&]isAggregate=true/.test(url) ? ["playerId", "gameId"] : ["playerId"];
}

/** The URL of one page: any limit / start / sort of the caller's URL replaced. */
export function statsRestPageUrl(url: string, start: number, keys = statsRestKeys(url), size = STATS_REST_PAGE): string {
  const [base, query = ""] = url.split("?");
  const kept = query.split("&").filter((p) => p && !/^(limit|start|sort)=/.test(p));
  const sort = encodeURIComponent(JSON.stringify(keys.map((property) => ({ property, direction: "ASC" }))));
  return `${base}?${[...kept, `limit=${size}`, `start=${start}`, `sort=${sort}`].join("&")}`;
}

export async function fetchAllStatsRest<R extends Record<string, unknown>>(
  url: string,
  getPage: (pageUrl: string) => Promise<StatsRestPage<R>>,
  opts: { keys?: string[]; pageSize?: number } = {},
): Promise<{ data: R[]; total: number }> {
  const keys = opts.keys ?? statsRestKeys(url);
  const size = opts.pageSize ?? STATS_REST_PAGE;
  const seen = new Set<string>();
  const data: R[] = [];
  let total = Number.POSITIVE_INFINITY;
  let start = 0;
  // Each page either moves `start` on by its rows or ends the read: no endless loop.
  while (start < total) {
    const j = await getPage(statsRestPageUrl(url, start, keys, size));
    if (!Array.isArray(j?.data)) throw new Error(`${url}: no data array`);
    total = typeof j.total === "number" && Number.isFinite(j.total) ? j.total : start + j.data.length;
    for (const r of j.data) {
      const k = keys.map((key) => String(r[key])).join(":");
      if (seen.has(k)) continue;
      seen.add(k);
      data.push(r);
    }
    if (j.data.length === 0) break;
    start += j.data.length;
  }
  if (total >= STATS_REST_MAX_TOTAL) throw new StatsRestOverflow(`${url}: ${total} rows, over the ${STATS_REST_MAX_TOTAL} a query can return (split the window)`);
  if (data.length < total) throw new Error(`${url}: only ${data.length} distinct rows of ${total} (short or overlapping pages)`);
  return { data, total };
}
