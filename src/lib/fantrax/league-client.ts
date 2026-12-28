/**
 * Browser data layer of a Fantrax points league. The pages first paint the
 * default team's plan baked into that league's `today.json`; this module then
 * brings in everything the browser needs to re-run `buildDailyPlan` for any
 * team at the current time:
 *
 * - the baked snapshot (`<public>/{values,state,schedule}.json`, fetched with
 *   the build-time cache buster, 8 s timeout, one retry: see
 *   `snapshot-fetch.ts`) plus that league's league.json as a lazy JS chunk;
 * - dated roster and draft updates from our own published state file.
 *
 * EVERYTHING here is keyed by the league's config: the module-level promise
 * caches, the sessionStorage overlay and the remembered team. Two Fantrax
 * leagues live in one single-page session, so a cache shared between them
 * would show one league's rosters under the other league's name.
 *
 * Storage access is wrapped: private windows and blocked site data throw.
 */
import { withBasePath } from "../site";
import {
  CAPTAINS_DYNASTY,
  fantraxPublicFile,
  fantraxScheduleFile,
  type FantraxLeagueConfig,
} from "./config";
import { carryLiveDraft, type LiveOverlay } from "./live";
import type { ContractsFile } from "./salary-cap";
import type { PublicInjuries } from "./public-injuries";
import { fetchSnapshotFile } from "./snapshot-fetch";
import type {
  DynastySnapshot,
  LeagueSnapshot,
  ScheduleSnapshot,
  StateSnapshot,
  ValuesSnapshot,
} from "./snapshot-types";

export interface LeagueSnapshotBundle {
  league: LeagueSnapshot;
  state: StateSnapshot;
  values: ValuesSnapshot;
  schedule: ScheduleSnapshot;
  /**
   * A salary-cap league's contracts (`<public>/contracts.json`, derived from
   * its dynasty.json at build time), read apart by that league's shell
   * (`loadContracts` in contracts-client.ts: the plan
   * and the live picks never wait for it); null until then, elsewhere, or
   * when unreadable (the plan then has no cap line rather than failing).
   */
  contracts: ContractsFile | null;
}

/**
 * `league.json` of each league as a lazy chunk. The import specifiers must be
 * literals for the bundler to find the files at all, so a new league adds a
 * line here (`check:league` fails when its files are missing).
 */
const LEAGUE_JSON: Record<string, () => Promise<{ default?: unknown }>> = {
  "captains-dynasty": () => import("@/data/fantrax/league.json"),
  slapshot: () => import("@/data/fantrax/slapshot/league.json"),
};

async function loadBundleOnce(cfg: FantraxLeagueConfig): Promise<LeagueSnapshotBundle> {
  const loadLeagueJson = LEAGUE_JSON[cfg.slug];
  if (!loadLeagueJson) throw new Error(`no league.json chunk for ${cfg.slug}`);
  const file = (name: string) => fantraxPublicFile(cfg, name);
  const [leagueModule, values, rawState, schedule, injuries] = await Promise.all([
    loadLeagueJson(),
    fetchSnapshotFile<ValuesSnapshot>(file("values.json")),
    fetchSnapshotFile<StateSnapshot>(file("state.json")),
    fetchSnapshotFile<ScheduleSnapshot>(file(fantraxScheduleFile(cfg))),
    // The public injury report (shared by the Fantrax leagues): optional, a
    // failed read keeps the league's own icons.
    fetchSnapshotFile<PublicInjuries>("injuries.json").catch(() => null),
  ]);
  // Over a snapshot whose icons are older (or never published): every tab
  // reads the same statuses (public-injuries.ts, its own small chunk).
  const state =
    rawState?.rosters && injuries?.players
      ? (await import("./public-injuries")).withPublicInjuries(rawState, injuries)
      : rawState;
  const league = (leagueModule.default ?? leagueModule) as unknown as LeagueSnapshot;
  if (!values?.players || !state?.rosters || !Array.isArray(schedule?.games)) {
    throw new Error("Fantrax snapshot is malformed");
  }
  if (league.leagueId !== cfg.leagueId) {
    // A wrong chunk would show another league's settings under this name.
    throw new Error(`league.json is league ${league.leagueId}, expected ${cfg.leagueId}`);
  }
  return { league, state, values, schedule, contracts: null };
}

const bundlePromises = new Map<string, Promise<LeagueSnapshotBundle>>();

/** Baked snapshot of one league, fetched once per page view; retryable. */
export function loadLeagueSnapshot(cfg: FantraxLeagueConfig = CAPTAINS_DYNASTY): Promise<LeagueSnapshotBundle> {
  const cached = bundlePromises.get(cfg.slug);
  if (cached) return cached;
  const p = loadBundleOnce(cfg).catch((err) => {
    if (bundlePromises.get(cfg.slug) === p) bundlePromises.delete(cfg.slug);
    throw err;
  });
  bundlePromises.set(cfg.slug, p);
  return p;
}

// ------------------------------------------------------------ dynasty

let dynastyPromise: Promise<DynastySnapshot | null> | null = null;

/**
 * public/fantrax/dynasty.json (npm run dynasty:build), fetched once per page
 * view. Optional: a missing or malformed file gives null and the page keeps
 * its season-only behaviour. Only the Captains league has one: a league
 * without the keeper model must never publish it (`check:league` fails on
 * that), so this stays on the Captains path.
 */
export function loadDynastySnapshot(): Promise<DynastySnapshot | null> {
  if (!dynastyPromise) {
    dynastyPromise = fetchSnapshotFile<DynastySnapshot>(fantraxPublicFile(CAPTAINS_DYNASTY, "dynasty.json"))
      .then((d) => (d && d.version === 1 && d.players && typeof d.players === "object" ? d : null))
      .catch(() => null);
  }
  return dynastyPromise;
}

// ------------------------------------------------------------ live fxea

/** Re-read Fantrax at most this often unless the user asks for a refresh. */
export const LIVE_CACHE_TTL_MS = 2 * 60_000;
/**
 * Draft picks are polled this often while the draft runs (a league may poll
 * faster: `cadence.draftPollMs`), in a background tab too: a hidden tab is
 * the one that must learn it is the user's turn (browsers stretch its timers
 * to about once a minute, which still delivers the cue).
 */
export const LIVE_DRAFT_POLL_MS = 90_000;

/** The live-draft poll of one league. */
export function draftPollMs(cfg: FantraxLeagueConfig): number {
  return cfg.cadence.draftPollMs ?? LIVE_DRAFT_POLL_MS;
}
// v2: overlays carry `draftAt`, and a read whose draft failed is never cached.
const liveCacheKey = (cfg: FantraxLeagueConfig) => `fantrax-live:v2:${cfg.slug}`;

/** Cached overlay if it is for the same lineup period and still fresh. */
export function parseLiveCache(
  raw: string | null,
  nowMs: number,
  rosterPeriod: number,
  ttlMs = LIVE_CACHE_TTL_MS,
): LiveOverlay | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as LiveOverlay;
    const age = nowMs - Date.parse(v.fetchedAt);
    if (!v.rosters || typeof v.rosters !== "object") return null;
    if (v.rosterPeriod !== rosterPeriod) return null;
    if (!Number.isFinite(age) || age < 0 || age > ttlMs) return null;
    const draftAt = typeof v.draftAt === "string" ? v.draftAt : v.draft ? v.fetchedAt : null;
    return { ...v, draftAt, recent: Array.isArray(v.recent) ? v.recent : [] };
  } catch {
    return null;
  }
}

function readSession(key: string): string | null {
  try {
    return globalThis.sessionStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function writeSession(key: string, value: string): void {
  try {
    globalThis.sessionStorage?.setItem(key, value);
  } catch {
    // Quota / privacy mode: the overlay just is not cached.
  }
}

/** Only the build can authenticate with Fantrax. Keep the actual source date. */
export async function fetchLiveOverlay(
  rosterPeriod: number,
  opts: { force?: boolean; config?: FantraxLeagueConfig; prev?: LiveOverlay | null } = {},
): Promise<LiveOverlay> {
  const cfg = opts.config ?? CAPTAINS_DYNASTY;
  const key = liveCacheKey(cfg);
  if (!opts.force) {
    const cached = parseLiveCache(readSession(key), Date.now(), rosterPeriod);
    if (cached) return cached;
  }
  const url = withBasePath("/fantrax/" + fantraxPublicFile(cfg, "state.json"));
  const response = await fetch(url + "?at=" + Math.floor(Date.now() / 60000), {
    credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error("Published roster unavailable");
  const next = await response.json() as StateSnapshot;
  const age = Date.now() - Date.parse(next.fetchedAt);
  if (!(age >= 0 && age < 24 * 3600000) || next.rosterPeriod !== rosterPeriod ||
      !next.rosters?.[cfg.defaultTeamId]?.length) throw new Error("Roster needs confirmation");
  if (opts.prev && Date.parse(opts.prev.fetchedAt) > Date.parse(next.fetchedAt)) return opts.prev;
  const overlay = carryLiveDraft(opts.prev, {
    fetchedAt: next.fetchedAt, rosterPeriod, rosters: next.rosters, draft: next.draft,
    draftAt: next.draft ? next.fetchedAt : null, recent: [], published: next,
  });
  if (overlay.draft) writeSession(key, JSON.stringify(overlay));
  return overlay;
}

// ------------------------------------------------------------ team choice

/**
 * The team last looked at, per league. Captains keeps the historical key so
 * nobody loses the team they had picked; another league gets its own, since a
 * team id of one league means nothing in another.
 */
const teamStorageKey = (cfg: FantraxLeagueConfig) =>
  cfg.slug === CAPTAINS_DYNASTY.slug ? "fantrax-team" : `fantrax-team:${cfg.slug}`;

export function readStoredTeam(cfg: FantraxLeagueConfig = CAPTAINS_DYNASTY): string | null {
  try {
    return globalThis.localStorage?.getItem(teamStorageKey(cfg)) ?? null;
  } catch {
    return null;
  }
}

export function storeTeam(teamId: string, cfg: FantraxLeagueConfig = CAPTAINS_DYNASTY): void {
  try {
    globalThis.localStorage?.setItem(teamStorageKey(cfg), teamId);
  } catch {
    // Not remembered across visits; the URL still carries it.
  }
}

/** First candidate that is a team of this league, else the fallback. */
export function pickTeam(
  candidates: ReadonlyArray<string | null | undefined>,
  teams: ReadonlyArray<{ id: string }>,
  fallback: string,
): string {
  for (const c of candidates) {
    if (c && teams.some((t) => t.id === c)) return c;
  }
  return fallback;
}

/**
 * Query string for a team: none for the default team, `?team=<id>`
 * otherwise (other params are kept). No trailing slash is ever added:
 * `/league/` 404s on Pages.
 */
export function teamSearch(search: string, teamId: string, defaultTeamId: string): string {
  const params = new URLSearchParams(search);
  if (teamId === defaultTeamId) params.delete("team");
  else params.set("team", teamId);
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}
