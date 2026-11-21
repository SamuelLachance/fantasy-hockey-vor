/**
 * « Mes ligues » cards (pure): what each league needs today, built from
 * the data baked at the last sync. Every baked line is dated by the card
 * (« À la synchro du … »), so a stale « dans 3 choix » never reads as live.
 */
import type { DailyPlan } from "@/lib/fantrax/daily-plan";
import type { TeamDynastySummary } from "@/lib/fantrax/dynasty-hints";
import { salaryLine } from "@/lib/fantrax/salary-copy";
import { CAP_LEAGUE_COPY } from "@/lib/fantrax/cap-league-copy";
import type { RosterLimits } from "@/lib/fantrax/config";
import {
  alertText,
  fmtCalendarDay,
  fmtDateTime,
  fmtDay,
  fmtTime,
  fmtZone,
  legalitySummary,
  ordinal,
  pickLabel,
  plural,
} from "@/lib/fantrax/league-copy";
import { formatDraftStartFr } from "@/lib/draft/draft-copy";
import { DRAFT_DONE_AFTER_MS } from "@/lib/draft/draft-done";
import { formatCountFr, formatSnakeDate } from "@/lib/snake/copy";
import { SCORING_TITLE, TAB_META, leagueChips, type LeagueEntry, type LeagueTab } from "./registry";

export interface HomeAlert {
  level: "error" | "warn" | "info";
  text: string;
  /** The tab that deals with it (and a section of it). */
  tab: LeagueTab;
  hash?: string;
}

/** One line of the card that is neither urgent nor a date (the dynasty outlook), with its tab. */
export interface HomeNote {
  text: string;
  tab: LeagueTab;
  hash?: string;
}

export interface HomeDate {
  label: string;
  iso: string;
  /** Static French wording (the countdown is added in the browser). */
  text: string;
  /** Countdown word once the moment has passed. */
  pastLabel: string;
  /** After this instant (ISO), `endLabel` replaces `pastLabel` (a draft that is over). */
  endIso?: string;
  endLabel?: string;
}

export interface HomeCardData {
  slug: string;
  title: string;
  chips: string[];
  /** Full meaning of the scoring chip. */
  scoringTitle: string;
  myTeam: string | null;
  /** When the baked lines were read (ISO), null when the card has none. */
  syncedAt: string | null;
  syncedText: string | null;
  alerts: HomeAlert[];
  dates: HomeDate[];
  /** The dynasty line (Fantrax dynasty league), null elsewhere. */
  note: HomeNote | null;
  /**
   * « Quoi faire aujourd'hui » : the day's plan in one dated line (moves,
   * captain, best add) and its link; null for a league without a daily plan.
   */
  todo: HomeNote | null;
  tabs: Array<{ tab: LeagueTab; label: string }>;
  defaultTab: LeagueTab;
  /**
   * Query every link of the card carries (`?team=<my team>` for Fantrax:
   * the alerts are about the user's team, whatever team was last looked at
   * on this device).
   */
  search: string;
  externalUrl: string | null;
  platform: LeagueEntry["platform"];
  accent: LeagueEntry["accent"];
}

function baseCard(entry: LeagueEntry): Omit<HomeCardData, "myTeam" | "syncedAt" | "syncedText" | "alerts" | "dates" | "search" | "note" | "todo"> {
  return {
    slug: entry.slug,
    title: entry.name,
    chips: leagueChips(entry),
    scoringTitle: SCORING_TITLE[entry.scoring],
    tabs: entry.tabs.map((tab) => ({ tab, label: TAB_META[tab].label })),
    defaultTab: entry.defaultTab,
    externalUrl: entry.externalUrl,
    platform: entry.platform,
    accent: entry.accent,
  };
}

/** « mar. 29 sept., 17 h 00 (HAE) » */
function lockText(iso: string): string {
  return `${fmtDay(iso)}, ${fmtTime(iso)} (${fmtZone(iso)})`;
}

type FantraxHomePlan = Pick<DailyPlan, "teamName" | "dataAsOf" | "legality" | "alerts" | "draft" | "target" | "locks" | "players" | "salary"> &
  Partial<Pick<DailyPlan, "lineup" | "capFit" | "waivers">>;

/**
 * The day's plan in one line, as baked at the sync (« Pour sam. 21 nov. :
 * 8 mouvements · capitaine Matthew Tkachuk · meilleur ajout Patrick Kane
 * (+6,2) »): the same plan the Aujourd'hui tab opens with.
 */
export function homeTodo(plan: FantraxHomePlan, nowMs: number | null = null): HomeNote {
  // A snapshot too old to act on (decision-brief.ts's 36 h) says only that.
  const at = Date.parse(plan.dataAsOf);
  if (nowMs !== null && Number.isFinite(at) && nowMs - at > 36 * 3_600_000) {
    return { text: `Fantrax lu le ${fmtDay(plan.dataAsOf)} : vérifiez le plan avant d’agir.`, tab: "aujourdhui", hash: "bureau-du-dg" };
  }
  const name = (id: string) => plan.players[id]?.n ?? "un joueur";
  const parts: string[] = [];
  const fit = plan.capFit?.moves.length ?? 0;
  if (fit) parts.push(`${fit} ${plural(fit, "mouvement", "mouvements")} actifs / mineures`);
  const moves = plan.lineup?.moves.length ?? 0;
  parts.push(moves ? `${moves} ${plural(moves, "mouvement", "mouvements")} d’alignement` : "alignement déjà optimal");
  if (plan.lineup?.captain) parts.push(`capitaine ${name(plan.lineup.captain.id)}`);
  const add = plan.waivers?.targets.find((t) => Number.isFinite(t.delta) && t.delta > 0);
  if (add) parts.push(`meilleur ajout ${name(add.id)} (${add.delta >= 0 ? "+" : "−"}${Math.abs(add.delta).toFixed(1).replace(".", ",")})`);
  const day = plan.target ? `Pour ${fmtCalendarDay(plan.target.date)}` : "À la synchro";
  return { text: `${day} : ${parts.join(" · ")}.`, tab: "aujourdhui", hash: "bureau-du-dg" };
}

/**
 * Lines a Fantrax card lists at most (the draft line included). Past that,
 * the last one says how many more wait in Aujourd'hui: an illegal, over-cap
 * roster in the middle of a draft raises eight or nine alerts, and every line
 * costs the home page about 2 KB (its HTML plus its share of the page data).
 */
export const HOME_MAX_ALERTS = 4;
const LEVEL_ORDER: Record<HomeAlert["level"], number> = { error: 0, warn: 1, info: 2 };

/** Keeper slots per team at the offseason cutdown, and the first cutdown. */
const KEEPER_SLOTS = 10;
const FIRST_CUTDOWN = 2027;

/**
 * The dynasty line of the card: what the 2027 cutdown asks of my roster
 * (« Écrémage 2027 : 6 à décider pour 5 places · 3 joueurs en location à
 * échanger avant »), else its summary.
 */
export function dynastyHomeNote(s: Pick<TeamDynastySummary, "core" | "bubble" | "tradeBefore" | "text">): HomeNote {
  const left = Math.max(0, KEEPER_SLOTS - s.core);
  const parts: string[] = [];
  if (s.bubble > 0) parts.push(`${s.bubble} à décider pour ${left} ${plural(left, "place", "places")}`);
  if (s.tradeBefore > 0) {
    parts.push(`${s.tradeBefore} ${plural(s.tradeBefore, "joueur", "joueurs")} en location à échanger avant l’écrémage`);
  }
  return {
    text: `Écrémage ${FIRST_CUTDOWN} : ${parts.length ? parts.join(" · ") : s.text}.`,
    tab: "mon-equipe",
    hash: "ecremage",
  };
}

/**
 * The Fantrax points league: roster legality, empty slots, the live draft,
 * the next lock, and (with dynasty values) the 2027 cutdown line.
 */
export function fantraxHomeCard(
  entry: LeagueEntry,
  plan: FantraxHomePlan,
  dynasty: Pick<TeamDynastySummary, "core" | "bubble" | "tradeBefore" | "text"> | null = null,
  /** The league HAS Minors slots (`features.minors`): the legality line only names them then. */
  minors = true,
  /** The league's limits, when it publishes its total / IR / Minors caps (the legality line then names them). */
  limits?: Pick<RosterLimits, "maxActive" | "maxReserve" | "maxIr" | "maxMinors" | "maxTotal">,
  /** The build's clock: a plan baked from a too-old snapshot is not summarized as today's. */
  nowMs: number | null = null,
): HomeCardData {
  const name = (id: string | null | undefined) => (id ? plan.players[id]?.n : undefined) ?? "Un joueur";
  const alerts: HomeAlert[] = [];
  if (plan.legality.illegal || plan.legality.need > 0) {
    alerts.push({ level: plan.legality.resolved && plan.legality.need <= 0 ? "warn" : "error", text: legalitySummary(plan.legality, minors, limits), tab: "aujourdhui", hash: "alertes" });
  }
  const empty: string[] = [];
  // One line for every roster limit passed (a drafting team can pass three at once).
  const limitsOver: string[] = [];
  for (const a of plan.alerts) {
    if (a.code === "illegal-roster") continue;
    // A salary-cap league's own alerts are worded by its pack (server side: imported directly).
    const text = alertText(a, name) ?? CAP_LEAGUE_COPY.alertText(a, name);
    if (!text) continue;
    if (a.code === "empty-slot") {
      if (!a.resolved) empty.push(text.replace(/\.$/, ""));
      continue;
    }
    if (a.code === "roster-limit" && !a.resolved) {
      limitsOver.push(text.replace(/\.$/, ""));
      continue;
    }
    alerts.push({ level: a.level, text, tab: "aujourdhui", hash: "alertes" });
  }
  if (limitsOver.length > 0) {
    alerts.push({ level: "error", text: `${limitsOver.join(" · ")}.`, tab: "aujourdhui", hash: "alertes" });
  }
  if (empty.length > 0) {
    alerts.push({ level: "warn", text: `${empty.join(" · ")}.`, tab: "aujourdhui", hash: "alignement" });
  }
  // Most urgent first (stable within a level); the draft line goes on top below.
  alerts.sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]);
  const d = plan.draft;
  if (d && d.state === "running") {
    // Baked at the sync: the time sits in the line itself (picks move fast),
    // and the draft comes first while it runs.
    const myTurn = !!d.current && !!d.next && d.current.pick === d.next.pick;
    const at = `À ${fmtTime(plan.dataAsOf)}`;
    const text = !d.next
      ? "Repêchage en cours : vous n’avez plus de choix."
      : myTurn
        ? `Repêchage en cours. ${at}, c’était votre tour (choix ${pickLabel(d.next.pick)}, ${ordinal(d.next.round)} ronde) : suivez-le en direct.`
        : `Repêchage en cours. ${at}, votre choix ${pickLabel(d.next.pick)} était dans ${d.picksBefore} choix : suivez-le en direct.`;
    alerts.unshift({ level: myTurn ? "warn" : "info", text, tab: "repechage" });
  } else if (d && d.state === "not-started") {
    alerts.push({ level: "info", text: "Le repêchage de la ligue n’a pas encore commencé.", tab: "repechage" });
  }
  if (alerts.length > HOME_MAX_ALERTS) {
    const rest = alerts.splice(HOME_MAX_ALERTS - 1);
    const worst = rest.reduce((w, a) => (LEVEL_ORDER[a.level] < LEVEL_ORDER[w] ? a.level : w), "info" as HomeAlert["level"]);
    alerts.push({
      level: worst,
      text: `Et ${rest.length} ${plural(rest.length, "autre alerte", "autres alertes")} dans l’onglet Aujourd’hui.`,
      tab: "aujourdhui",
      hash: "alertes",
    });
  }
  // Each player locks on his own game in some leagues: the next lock is then
  // the first of my players' games still ahead, not the day's first puck drop.
  const lockIso = plan.locks ? plan.locks.next : (plan.target?.start ?? null);
  const dates: HomeDate[] = lockIso
    ? [{ label: "Prochain verrouillage", iso: lockIso, text: lockText(lockIso), pastLabel: "verrouillé" }]
    : [];
  return {
    ...baseCard(entry),
    search: `?team=${encodeURIComponent(entry.myTeamId)}`,
    myTeam: plan.teamName,
    syncedAt: plan.dataAsOf,
    syncedText: `À la synchro du ${fmtDateTime(plan.dataAsOf)}`,
    alerts,
    dates,
    todo: plan.lineup !== undefined ? homeTodo(plan, nowMs) : null,
    // A salary-cap league: the cap line (Active + Reserve only) at the sync.
    note: dynasty
      ? dynastyHomeNote(dynasty)
      : plan.salary
        ? { text: salaryLine(plan.salary), tab: "mon-equipe", hash: "masse-salariale" }
        : null,
  };
}

interface CategoryHomeProfile {
  draft: { startsAt: string; rounds: number; pickSeconds: number };
}

/**
 * A Yahoo categories league: its draft date (the draft state itself lives
 * on this device), « terminé » once the draft is over by the clock.
 */
export function categoryHomeCard(entry: LeagueEntry, profile: CategoryHomeProfile): HomeCardData {
  const start = Date.parse(profile.draft.startsAt);
  const endIso = Number.isFinite(start) ? new Date(start + DRAFT_DONE_AFTER_MS).toISOString() : undefined;
  return {
    ...baseCard(entry),
    search: "",
    myTeam: null,
    syncedAt: null,
    syncedText: null,
    note: null,
    todo: null,
    alerts: [],
    dates: [
      {
        label: "Repêchage",
        iso: profile.draft.startsAt,
        text: formatDraftStartFr(profile.draft.startsAt),
        pastLabel: "commencé",
        endIso,
        endLabel: "terminé",
      },
    ],
  };
}

export interface SnakeHomeData {
  players: string;
  opinions: string;
  lastDate: string;
  text: string;
}

/** « 1 272 joueurs · 9 255 opinions · dernier épisode 24 sept. 2026 » */
export function snakeHomeCard(summary: { stats: { players: number; opinions: number; lastDate: string } }): SnakeHomeData {
  const s = summary.stats;
  const players = `${formatCountFr(s.players)} joueurs`;
  const opinions = `${formatCountFr(s.opinions)} opinions`;
  const lastDate = formatSnakeDate(s.lastDate);
  return { players, opinions, lastDate, text: `${players} · ${opinions} · dernier épisode le ${lastDate}` };
}
