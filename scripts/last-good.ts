/**
 * The last snapshot of each daily refresh that passed its check, kept
 * between workflow runs (actions/cache of .last-good, league-daily.yml and
 * deploy-pages.yml), so a failed refresh ships yesterday's data instead of
 * master's committed one. The daily runs never commit: from 2026-11-16 the
 * Captains fallback restored the 2026-10-03 snapshot, and the live page
 * showed seven-week-old rosters.
 *
 *   tsx scripts/last-good.ts save <set>     after the set's refresh and check passed
 *   tsx scripts/last-good.ts restore <set>  exit 2 when nothing was saved
 *
 * Sets: inseason, captains, captains-dynasty, slapshot, rosters. `restore` overlays the saved
 * files on the working tree (the workflow restores the committed files
 * first, so a file the saved set lacks keeps its committed version), then
 * the workflow re-runs the set's check: a saved set the current code no
 * longer accepts falls back to the committed one.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "fs";
import { dirname, join, relative, resolve } from "path";

const ROOT = process.cwd();
const STORE = resolve(ROOT, process.env.LAST_GOOD_DIR ?? ".last-good");

/** Each set's paths (files or directories) and the sub-paths it leaves to another set. */
export const SETS: Record<string, { paths: string[]; exclude?: string[] }> = {
  inseason: { paths: ["src/data/players.json", "public/player-details.json"] },
  // Captains owns src/data/fantrax and public/fantrax except Slapshot's folders.
  captains: { paths: ["src/data/fantrax", "public/fantrax"], exclude: ["src/data/fantrax/slapshot", "public/fantrax/slapshot"] },
  // Captains dynasty values alone: a fresh snapshot whose dynasty build fails
  // its gates keeps the day's rosters and falls back on this file only.
  "captains-dynasty": { paths: ["public/fantrax/dynasty.json"] },
  slapshot: { paths: ["src/data/fantrax/slapshot", "public/fantrax/slapshot", "src/data/dynasty/slapshot/pool.json", "public/slapshot-draft.html"] },
  rosters: { paths: ["src/data/nhl-rosters.json"] },
};

function files(rel: string, exclude: readonly string[]): string[] {
  const abs = join(ROOT, rel);
  if (!existsSync(abs) || exclude.includes(rel)) return [];
  if (!statSync(abs).isDirectory()) return [rel];
  return readdirSync(abs).flatMap((f) => files(`${rel}/${f}`, exclude));
}

function main() {
  const [cmd, name] = process.argv.slice(2);
  const set = name ? SETS[name] : undefined;
  if (!set || (cmd !== "save" && cmd !== "restore")) {
    console.error(`usage: tsx scripts/last-good.ts save|restore ${Object.keys(SETS).join("|")}`);
    process.exit(1);
  }
  const dir = join(STORE, name!);
  if (cmd === "save") {
    const list = set.paths.flatMap((p) => files(p, set.exclude ?? []));
    rmSync(dir, { recursive: true, force: true });
    for (const rel of list) {
      mkdirSync(dirname(join(dir, rel)), { recursive: true });
      cpSync(join(ROOT, rel), join(dir, rel));
    }
    writeFileSync(join(dir, "last-good.json"), JSON.stringify({ savedAt: new Date().toISOString(), commit: process.env.GITHUB_SHA ?? null, files: list.length }));
    console.log(`last-good ${name}: saved ${list.length} files`);
    return;
  }
  const metaPath = join(dir, "last-good.json");
  if (!existsSync(metaPath)) {
    console.warn(`last-good ${name}: nothing saved`);
    process.exit(2);
  }
  const meta = JSON.parse(readFileSync(metaPath, "utf8")) as { savedAt: string; commit: string | null };
  const saved = files(relative(ROOT, dir).replace(/\\/g, "/"), []).filter((f) => !f.endsWith("/last-good.json"));
  for (const f of saved) {
    const rel = relative(dir, join(ROOT, f)).replace(/\\/g, "/");
    mkdirSync(dirname(join(ROOT, rel)), { recursive: true });
    cpSync(join(ROOT, f), join(ROOT, rel));
  }
  console.log(`last-good ${name}: restored ${saved.length} files saved ${meta.savedAt} (commit ${meta.commit ?? "?"})`);
}

main();
