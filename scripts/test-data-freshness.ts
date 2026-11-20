/**
 * The late-data notice (src/lib/leagues/freshness.ts): silent while the
 * twice-daily refresh keeps up, amber once two runs in a row are missed,
 * and the failed Captains refresh of 2026-11-16..20 (rosters of 10-03 on
 * the live page) reads as late.
 * Run: npx tsx scripts/test-data-freshness.ts
 */
import { readFileSync } from "fs";
import { join } from "path";
import { fmtDay } from "../src/lib/fantrax/league-copy";
import { LATE_AFTER_H, lateStamps, lateText, type DataStamp } from "../src/lib/leagues/freshness";

let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (!ok) {
    failed++;
    console.error(`FAIL: ${name}${detail ? ` (${detail})` : ""}`);
  }
}

const now = Date.parse("2026-11-20T22:00:00Z");
const h = (n: number) => new Date(now - n * 3_600_000).toISOString();
const stamp = (what: string, iso: string): DataStamp => ({ what, iso, day: Number.isFinite(Date.parse(iso)) ? fmtDay(iso) : iso });

// The longest gap between two runs (21:10 → 15:40 UTC) is 18.5 h: never late.
check("one gap between runs is not late", lateStamps([stamp("synchro Fantrax", h(18.5))], now).length === 0);
check("threshold covers one missed run", LATE_AFTER_H > 24 && LATE_AFTER_H < 37);
check("two missed runs are late", lateStamps([stamp("synchro Fantrax", h(30))], now).length === 1);
check("a bad date is never late", lateStamps([stamp("synchro Fantrax", "n/a")], now).length === 0);

// 2026-11-20 with the 2026-10-03 snapshot on the live page.
const late = lateStamps(
  [
    stamp("synchro Fantrax", "2026-10-03T05:15:32.846Z"),
    stamp("projections LNH", h(2)),
  ],
  now,
);
const text = lateText(late, "Fantrax") ?? "";
check("only the late stamp is named", late.length === 1 && late[0]!.what === "synchro Fantrax");
check("French wording with the date and the age", /^Données en retard : synchro Fantrax du sam\.\s3\soct\. \(il y a 48\sj\)\./.test(text), text);
check("tells where to check", text.endsWith("vérifiez sur Fantrax avant d’agir."), text);
check("nothing late, no text", lateText([], "Yahoo") === null);

// Both surfaces render it.
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
check("league header shows it", /<DataFreshness stamps=\{leagueDataStamps\(entry\)\}/.test(read("src/components/league-shell/LeagueShellHeader.tsx")));
check("home cards show it", /<DataFreshness stamps=\{leagueDataStamps\(entry\)\}/.test(read("src/app/page.tsx")));

if (failed) {
  console.error(`${failed} check(s) failed`);
  process.exit(1);
}
console.log("OK: late-data notice");
