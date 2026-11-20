/**
 * `npm run build:pages` step: public/fantrax/injuries.json, the public
 * (ESPN) injury report that `season:update` read into players.json, keyed by
 * Fantrax id through every Fantrax league's nhl-ids.json. The browser lays it
 * over a league snapshot whose own injury icons are older or never published
 * (src/lib/fantrax/public-injuries.ts). Built after the league syncs, so a
 * league whose snapshot fell back to the committed one still gets today's
 * report.
 */
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { writeFileAtomic } from "../src/lib/atomic-write";
import { FANTRAX_LEAGUES } from "../src/lib/fantrax/config";
import { buildPublicInjuries } from "../src/lib/fantrax/public-injuries-build";
import type { NhlIdsSnapshot } from "../src/lib/fantrax/snapshot-types";
import { fantraxPaths } from "./fantrax-paths";

const players = JSON.parse(readFileSync(join(process.cwd(), "src", "data", "players.json"), "utf8"));
const maps = Object.values(FANTRAX_LEAGUES)
  .map((cfg) => fantraxPaths(cfg).nhlIds)
  .filter((f) => existsSync(f))
  .map((f) => (JSON.parse(readFileSync(f, "utf8")) as NhlIdsSnapshot).ids);
const report = buildPublicInjuries(players, maps);
const out = join(process.cwd(), "public", "fantrax", "injuries.json");
writeFileAtomic(out, `${JSON.stringify(report)}\n`);
console.log(`OK: public/fantrax/injuries.json — ${Object.keys(report.players).length} injured players, report of ${report.at}`);
