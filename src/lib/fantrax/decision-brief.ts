/** Facts for the Fantrax daily briefing. Dates remain attached to each source:
 * a live roster read never refreshes injuries, claims, caps or projections. */
import type { FantraxLeagueConfig } from "./config";
import type { DailyPlan } from "./daily-plan";
import type { LeagueSnapshotBundle } from "./league-client";
import type { LiveOverlay } from "./live";
import type { LeagueTab } from "../leagues/registry";
import { FANTRAX_NO_TEAM, NON_PLAYING_ICONS } from "./config";
import { deadReasonLabel, fmtDay, fmtNum, fmtTime, moveEndLabel } from "./league-copy";

export type SourceStatus = "fresh" | "stale" | "unknown";
export type SourceId = "rosters" | "injuries" | "waivers" | "caps" | "projections" | "schedule";
export interface BriefSource {
  id: SourceId;
  status: SourceStatus;
  at: string | null;
  ageMs: number | null;
  maxAgeMs: number;
  live: boolean;
  available: boolean;
  availability: "available" | "unavailable" | "not-published";
}

const HOUR = 3_600_000;
/** Operational refresh limits, not probabilities of accuracy. */
export const BRIEF_REFRESH_MS = {
  rosters: HOUR / 4,
  injuries: 24 * HOUR,
  waivers: 24 * HOUR,
  caps: 24 * HOUR,
  projections: 36 * HOUR,
  schedule: 48 * HOUR,
} as const;

export function briefSource(
  id: SourceId,
  at: string | null | undefined,
  nowMs: number | null,
  available = true,
  live = false,
  published = true,
): BriefSource {
  const then = at ? Date.parse(at) : NaN;
  const dated = Number.isFinite(then);
  const clockKnown = nowMs !== null && Number.isFinite(nowMs);
  const ageMs = dated && clockKnown ? nowMs - then : null;
  const valid = available && dated && ageMs !== null && ageMs >= 0;
  return {
    id,
    at: dated ? at! : null,
    ageMs: ageMs !== null && ageMs >= 0 ? ageMs : null,
    maxAgeMs: BRIEF_REFRESH_MS[id],
    status: valid ? (ageMs! > BRIEF_REFRESH_MS[id] ? "stale" : "fresh") : "unknown",
    live: valid && live,
    available,
    availability: !published ? "not-published" : available ? "available" : "unavailable",
  };
}

export interface BriefAction {
  id:
    | "stale"
    | "data"
    | "roster"
    | "lineup"
    | "captain"
    | "salary"
    | "cap-fit"
    | "goalie-need"
    | "games-cap"
    | "waiver"
    | "goalies";
  tone: "rose" | "amber" | "cyan";
  title: string;
  detail: string;
  /** The concrete moves, one per line (« Logan Mailloux : D → Blessés (IR) »). */
  steps?: string[];
  tab?: LeagueTab;
  hash?: string;
}

export interface DecisionBriefModel {
  sources: BriefSource[];
  coverage: { projected: number; prior: number; unknown: number; total: number };
  targetCurrent: boolean;
  nextLock: string | null;
  lineupPoints: number | null;
  moves: number | null;
  occupied: number;
  playing: number;
  seats: number;
  actions: BriefAction[];
  stale: number;
  unknown: number;
  /**
   * The league snapshot is older than `STALE_SNAPSHOT_MS`: its injury icons,
   * games counters and claims are not a reading of today.
   */
  staleSnapshot: boolean;
  /** Injury statuses can be acted on (a recent snapshot, or the public report over an old one). */
  injuriesTrusted: boolean;
}

/** Past this age a league snapshot's statuses, counters and claims are not acted on. */
export const STALE_SNAPSHOT_MS = 36 * HOUR;
/** Moves listed in the brief itself (the lineup card lists them all). */
export const BRIEF_MAX_STEPS = 8;

/** The snapshot is too old for its statuses, counters and claims to be acted on. */
export function snapshotIsStale(fetchedAt: string, nowMs: number | null): boolean {
  const at = Date.parse(fetchedAt);
  return nowMs !== null && Number.isFinite(nowMs) && Number.isFinite(at) && nowMs - at > STALE_SNAPSHOT_MS;
}

export function decisionBrief({
  plan,
  config,
  bundle,
  live,
  nowMs,
}: {
  plan: DailyPlan;
  config: FantraxLeagueConfig;
  bundle: LeagueSnapshotBundle | null;
  live: LiveOverlay | null;
  nowMs: number | null;
}): DecisionBriefModel {
  const snapshotAt = bundle?.state.fetchedAt ?? plan.dataAsOf;
  const rosterReadLive = !!live?.rosters[plan.teamId];
  const liveApplies = !!live && live.rosterPeriod === (plan.target?.rosterPeriod ?? bundle?.state.rosterPeriod) && !!live.rosters[plan.teamId];
  const detailsAvailable = config.features.fxpa && (bundle?.state.fxpaOk ?? plan.fxpaOk);
  // The public injury report over this snapshot (public-injuries.ts): the
  // injury source is then that report, dated by its own read.
  const injuriesAt = bundle ? (bundle.state.injuriesAt ?? null) : (plan.injuriesAt ?? null);
  const sources: BriefSource[] = [
    briefSource("rosters", liveApplies ? live.fetchedAt : snapshotAt, nowMs, true, liveApplies),
    injuriesAt
      ? briefSource("injuries", injuriesAt, nowMs, true)
      : briefSource("injuries", snapshotAt, nowMs, detailsAvailable, false, config.features.fxpa),
    briefSource("waivers", snapshotAt, nowMs, detailsAvailable, false, config.features.fxpa),
    ...(config.features.gamesCaps ? [briefSource("caps", snapshotAt, nowMs, detailsAvailable && !!plan.cap?.known)] : []),
    briefSource("projections", bundle?.values.projectionsAt, nowMs, !!bundle),
    briefSource("schedule", bundle?.schedule.updatedAt ?? bundle?.schedule.fetchedAt, nowMs, !!bundle),
  ];
  const roster = liveApplies ? live.rosters[plan.teamId] : bundle?.state.rosters[plan.teamId];
  // The plan contains waiver targets as well as this team's players; never
  // count every plan player as roster coverage.
  const ids = new Set(roster ? roster.map((r) => r.id) : Object.entries(plan.players).filter(([, p]) => ["ACTIVE", "RESERVE", "MINORS", "INJURED_RESERVE"].includes(p.st)).map(([id]) => id));
  const coverage = { projected: 0, prior: 0, unknown: 0, total: ids.size };
  for (const id of ids) {
    const src = bundle?.values.players[id]?.src ?? plan.players[id]?.src;
    if (src === "proj") coverage.projected++;
    else if (src === "prior") coverage.prior++;
    else coverage.unknown++;
  }
  const clockKnown = nowMs !== null && Number.isFinite(nowMs);
  const targetStart = plan.target ? Date.parse(plan.target.start) : NaN;
  const targetEnd = plan.target ? Date.parse(plan.target.end) : NaN;
  // A period-lock lineup stops being actionable at its FIRST game, even if
  // the lineup period ends tomorrow. A per-game lineup remains actionable
  // only until its LAST player lock, including between that night's games.
  const perGame = config.cadence.lock?.kind === "game";
  const lastLock = perGame && plan.locks?.last ? Date.parse(plan.locks.last) : targetStart;
  const targetCurrent = clockKnown && Number.isFinite(targetStart) && Number.isFinite(targetEnd) && targetEnd > targetStart && targetEnd > nowMs && lastLock > nowMs;
  const candidateLock = perGame ? plan.locks?.next : plan.target?.start;
  const candidateMs = candidateLock ? Date.parse(candidateLock) : NaN;
  const nextLock = targetCurrent && candidateLock && candidateMs > nowMs! && candidateMs <= targetEnd ? candidateLock : null;
  const lineup = targetCurrent ? plan.lineup : null;
  const actions: BriefAction[] = [];
  const stale = sources.filter((s) => s.status === "stale").length;
  const unknown = sources.filter((s) => s.status === "unknown").length;
  const source = (id: SourceId) => sources.find((s) => s.id === id);
  const name = (id: string | null | undefined) => (id ? (plan.players[id]?.n ?? "Nouveau joueur") : "—");
  const staleSnapshot = snapshotIsStale(snapshotAt, nowMs);
  // Each player's status once the salary-cap fit's moves are made: the plan
  // after them keeps everyone's current status (the moves start there), and
  // a goalie the fit calls up is a counted goalie.
  const fitTo = new Map(plan.capFitApplied ? (plan.capFit?.moves ?? []).map((m) => [m.id, m.to] as const) : []);
  const statusOf = (id: string) => fitTo.get(id) ?? plan.players[id]?.st ?? "";
  const counted = (id: string) => statusOf(id) === "ACTIVE" || statusOf(id) === "RESERVE";
  const injuriesTrusted = !staleSnapshot || (!!injuriesAt && source("injuries")?.status === "fresh");

  // ---- the data first, only when it changes what can be acted on
  if (staleSnapshot) {
    actions.push({
      id: "stale",
      tone: "rose",
      title: `Fantrax lu le ${fmtDay(snapshotAt)} : vérifiez avant d’agir`,
      detail: `${injuriesTrusted ? `Les blessures viennent du rapport public du ${fmtDay(injuriesAt!)}. Les ` : "Les blessures, les "}compteurs de matchs et les réclamations de cette lecture ne sont pas fiables : ils sont mis de côté ci-dessous.`,
      hash: "fiabilite",
    });
  } else if (
    !targetCurrent ||
    // A source this league never publishes (Slapshot's waivers) is not a
    // reason to stop: only one that failed to read or aged. The rosters'
    // quarter-hour clock is the live read's: a day-old sync, or a live read
    // that succeeded, is not a reason either (Slapshot opened with
    // « Vérifier les données » an hour after its sync).
    sources.some(
      (s) =>
        s.availability !== "not-published" &&
        (s.status === "unknown" ||
          (s.status === "stale" && !(s.id === "rosters" && (rosterReadLive || (s.ageMs ?? Infinity) <= BRIEF_REFRESH_MS.injuries)))),
    )
  ) {
    actions.push({ id: "data", tone: "amber", title: "Vérifier les données avant d’agir", detail: "Une source est ancienne ou n’a pas pu être lue. Vérifiez les sources ci-dessous et confirmez la situation dans Fantrax.", hash: "fiabilite" });
  }

  // ---- legality: the named fix of each blocking alert
  const legalSteps: string[] = [];
  const L = plan.legality;
  for (const a of plan.alerts) {
    if (a.level !== "error") continue;
    if (a.code === "illegal-roster") {
      for (const id of L.fixes) legalSteps.push(`${name(id)} : ${moveEndLabel(plan.players[id]?.st ?? "MINORS")} → ${moveEndLabel(L.fixTo[id] ?? "ACTIVE")}`);
      for (const id of L.reserveFills) legalSteps.push(`${name(id)} : ${moveEndLabel(plan.players[id]?.st ?? "MINORS")} → Réserve (compte sans jouer)`);
      if (L.shortBy > 0) legalSteps.push(`Encore ${L.shortBy} joueur${L.shortBy > 1 ? "s" : ""} à ajouter pour atteindre le minimum`);
    } else if (a.code === "dead-active") {
      if (!injuriesTrusted && (a.detail === "injured" || a.detail === "suspended")) continue;
      legalSteps.push(`${name(a.ids?.[0])} : ${a.slot ?? "actif"} → ${a.to ? moveEndLabel(a.to) : "à remplacer"} (${deadReasonLabel(a.detail)})`);
    } else if (a.code === "healthy-ir") {
      if (!injuriesTrusted) continue;
      for (const id of a.ids ?? []) legalSteps.push(`${name(id)} : Blessés (IR) → Réserve (en santé selon ${injuriesAt ? "le rapport public" : "Fantrax"})`);
    } else if (a.code === "roster-limit" && !a.resolved) {
      // Too many in Reserve (or Active) NOW, but tonight's lineup moves end
      // within the limit: the lineup action is the fix, not a second order.
      if (lineup && (a.detail === "too-many-reserve" || a.detail === "too-many-active") && a.limit !== undefined) {
        const up = new Set(plan.capFitApplied ? (plan.capFit?.moves ?? []).filter((m) => m.to === "RESERVE").map((m) => m.id) : []);
        const active = lineup.slots.filter((x) => !!x.id).length;
        const promoted = lineup.moves.filter((m) => (m.from === "MINORS" || m.from === "INJURED_RESERVE") && !up.has(m.id)).length;
        const after = a.detail === "too-many-active" ? active : L.counts.counted + promoted - active;
        if (after <= a.limit) continue;
      }
      const over = (a.count ?? 0) - (a.limit ?? 0);
      legalSteps.push(
        a.detail === "too-many-reserve" && over > 0
          ? `Trop de joueurs en réserve : ${a.count}/${a.limit} · envoyez-en ${over} aux mineures, libérez-en ou ajoutez un joueur pour un poste actif vide`
          : `Limite dépassée${a.slot ? ` au poste ${a.slot}` : ""} : ${a.count ?? "?"}/${a.limit ?? "?"}`,
      );
    }
  }
  if (legalSteps.length) {
    actions.push({ id: "roster", tone: L.illegal ? "rose" : "amber", title: L.illegal ? "Rendre l’effectif légal" : "Remplacer les joueurs indisponibles", detail: L.illegal ? "Un effectif illégal ne marque aucun point pour la période d’alignement." : "Un joueur absent ne marque pas de points. Vérifie les remplaçants admissibles.", steps: legalSteps.slice(0, BRIEF_MAX_STEPS), hash: "alertes" });
  }

  // ---- salary cap: the fit's moves (the lineup below is planned after them)
  if (plan.capFit?.moves.length) {
    const fit = plan.capFit;
    const why =
      fit.fix === "cap"
        ? "pour passer sous le plafond"
        : fit.fix === "floor"
          ? "pour atteindre le plancher"
          : fit.fix === "spots"
            ? `pour revenir à ${config.salaryCap?.countedSpots ?? ""} joueurs comptés`
            : fit.fix === "reserve"
              ? `pour ne laisser que ${config.limits.maxReserve} joueurs en réserve`
              : fit.gain !== null
              ? `: ${signed(fit.gain)} pts projetés d’ici la fin de la saison`
              : "pour un meilleur alignement";
    actions.push({
      id: "cap-fit",
      tone: fit.fix ? "rose" : "cyan",
      title: `${fit.moves.length} mouvement${fit.moves.length > 1 ? "s" : ""} actifs / mineures ${why}`,
      detail: `Masse comptée : ${money(fit.usedBefore)} → ${money(fit.usedAfter)}.${fit.legal ? "" : " L’effectif reste à corriger après ces mouvements."} L’alignement proposé en tient déjà compte.`,
      steps: fit.moves.slice(0, BRIEF_MAX_STEPS).map((m) => `${name(m.id)} : ${moveEndLabel(plan.players[m.id]?.st ?? "ACTIVE")} → ${moveEndLabel(m.to)}`),
      tab: "mon-equipe",
      hash: "masse-salariale",
    });
  } else if (plan.salary?.over) {
    actions.push({ id: "salary", tone: "rose", title: "Réduire la masse salariale", detail: "La masse calculée dépasse le plafond. Les salaires inconnus et les contrats projetés doivent aussi être vérifiés.", tab: "plafond" });
  }

  // ---- goalies: fewer playable counted goalies than G seats
  const gSeats = config.slots.counts.G ?? 0;
  const goalieAdd = plan.waivers.targets.find((t) => isGoalie(plan.players[t.id]) && t.delta > 0 && fitsCap(plan, bundle, t));
  if (gSeats > 0 && injuriesTrusted) {
    const healthy = plan.goalies.filter((g) => counted(g.id) && !ruledOut(plan.players[g.id]));
    if (healthy.length < gSeats) {
      actions.push({
        id: "goalie-need",
        tone: "rose",
        title:
          healthy.length === 0
            ? "Aucun gardien compté en santé : ajoutez-en un"
            : `${healthy.length} gardien${healthy.length > 1 ? "s" : ""} compté${healthy.length > 1 ? "s" : ""} en santé pour ${gSeats} postes : ajoutez un partant`,
        detail: `${healthy.length ? `${healthy.map((g) => `${name(g.id)} : ${pct(g.pStart)} de départ ce soir`).join(", ")}. ` : ""}Un poste G vide ne marque rien.`,
        ...(goalieAdd
          ? { steps: [`Meilleur gardien libre : ${name(goalieAdd.id)} · ${signed(goalieAdd.delta)} pts sur la période${goalieAdd.drop ? ` · ${goalieAdd.drop.action === "minors" ? `${name(goalieAdd.drop.id)} → Mineures` : `libérer ${name(goalieAdd.drop.id)}`}` : ""}`] }
          : {}),
        tab: config.features.fxpa ? "ballottage" : "joueurs",
      });
    }
  }

  // ---- tonight's lineup: the moves themselves
  if (lineup?.moves.length) {
    const gameOf = new Map(lineup.slots.filter((x) => x.id).map((x) => [x.id!, x.game]));
    const steps = lineup.moves.map((m) => {
      const game = perGame ? gameOf.get(m.id) : null;
      return `${name(m.id)} : ${moveEndLabel(m.from)} → ${moveEndLabel(m.to)}${game ? ` · match à ${fmtTime(game.startUTC)}` : ""}`;
    });
    actions.push({
      id: "lineup",
      tone: "cyan",
      title: `${lineup.moves.length} mouvement${lineup.moves.length > 1 ? "s" : ""} d’alignement${nextLock ? ` avant ${fmtTime(nextLock)}` : ""}`,
      detail: `${Number.isFinite(lineup.total) ? `Alignement prévu : ${fmtNum(lineup.total, 1)} pts. ` : ""}${perGame ? "Chaque joueur se verrouille avant son propre match." : "Tout l’alignement se verrouille au premier match."}`,
      steps: steps.length > BRIEF_MAX_STEPS ? [...steps.slice(0, BRIEF_MAX_STEPS - 1), `et ${steps.length - BRIEF_MAX_STEPS + 1} autres dans l’alignement`] : steps,
      hash: "alignement",
    });
  }
  // The captain of TONIGHT's lineup (its Skt): the one answer.
  if (config.features.captainSlot && lineup?.captain) {
    const c = lineup.captain;
    const game = lineup.slots.find((x) => x.slot === "Skt" && x.id === c.id)?.game;
    actions.push({
      id: "captain",
      tone: "amber",
      title: `Capitaine ce soir : ${name(c.id)}`,
      detail: `${game ? `${game.home ? "vs" : "@"} ${game.opp} à ${fmtTime(game.startUTC)} · ` : ""}${signed(c.gain)} pt par rapport à son meilleur autre poste.`,
      hash: "alignement",
    });
  }

  if (plan.cap && (plan.cap.gpBinds || plan.cap.gsBinds) && !staleSnapshot) {
    actions.push({ id: "games-cap", tone: "amber", title: "Réserver les matchs aux meilleurs départs", detail: source("caps")?.status === "fresh" ? "Un plafond de matchs peut limiter la période. Consultez les joueurs à laisser sur le banc et les compteurs." : "Un plafond apparaît contraignant dans le scénario; les compteurs doivent être confirmés dans Fantrax.", hash: "plafonds" });
  }

  // ---- the best add (Ballottage where the league publishes it, else the free agents)
  // Never two adds that release the same player: with the goalie add shown,
  // the best add is another one, with another drop.
  const goalieShown = actions.some((a) => a.id === "goalie-need" && a.steps) ? goalieAdd : undefined;
  const target = targetCurrent
    ? plan.waivers.targets.find(
        (t) =>
          Number.isFinite(t.delta) &&
          t.delta > 0 &&
          fitsCap(plan, bundle, t) &&
          t.id !== goalieShown?.id &&
          !(goalieShown?.drop && t.drop?.id === goalieShown.drop.id),
      )
    : null;
  if (target && plan.waivers.claimsLeft !== 0) {
    const cost = target.drop
      ? target.drop.action === "minors"
        ? `${name(target.drop.id)} passe aux mineures.`
        : `Libérer ${name(target.drop.id)} : vérifiez sa valeur dynastie avant de le perdre.`
      : "Aucun joueur à libérer dans le scénario.";
    const status = plan.players[target.id]?.st;
    actions.push({
      id: "waiver",
      tone: "cyan",
      title: `${status === "WW" ? "Réclamer" : "Ajouter"} ${name(target.id)} (${signed(target.delta)} pts)`,
      detail: `${signed(target.delta)} points projetés sur le reste de la période${target.rental ? "; gain temporaire, coût projeté ensuite" : ""}. ${cost}${config.features.fxpa && plan.waivers.claimsLeft === null ? " Réclamations restantes inconnues." : ""}${!config.features.fxpa || source("waivers")?.status !== "fresh" ? " Disponibilité à confirmer." : ""}${plan.salary && bundle?.contracts ? " Son salaire tient sous le plafond." : ""}`,
      tab: config.features.fxpa ? "ballottage" : "joueurs",
    });
  }
  const tonightGoalies = targetCurrent ? plan.goalies.filter((g) => !!g.game && g.pStart > 0 && (!plan.players[g.id] || counted(g.id))) : [];
  if (tonightGoalies.length) {
    actions.push({
      id: "goalies",
      tone: "amber",
      title: "Confirmer les gardiens partants",
      detail: "Probabilités du modèle de tandem : elles ne remplacent pas l’annonce d’un partant.",
      steps: [...tonightGoalies].sort((a, b) => b.pStart - a.pStart).map((g) => `${name(g.id)} : ${pct(g.pStart)} de départ · ${g.game!.home ? "vs" : "@"} ${g.game!.opp} à ${fmtTime(g.game!.startUTC)}`),
      hash: "gardiens",
    });
  }
  return {
    sources,
    coverage,
    targetCurrent,
    nextLock,
    lineupPoints: lineup && Number.isFinite(lineup.total) ? lineup.total : null,
    moves: lineup ? lineup.moves.length : null,
    occupied: lineup?.slots.filter((s) => !!s.id).length ?? 0,
    playing: lineup?.slots.filter((s) => !!s.id && !!s.game).length ?? 0,
    seats: lineup?.slots.length ?? Object.values(config.slots.counts).reduce((n, v) => n + (v ?? 0), 0),
    actions,
    stale,
    unknown,
    staleSnapshot,
    injuriesTrusted,
  };
}

/** A salary-cap league: the add's cap hit (net of a released player's) fits this season's room. */
function fitsCap(plan: DailyPlan, bundle: LeagueSnapshotBundle | null, t: DailyPlan["waivers"]["targets"][number]): boolean {
  const room = plan.salary?.room[0];
  const contracts = bundle?.contracts;
  if (room === undefined || !contracts) return true;
  const hit = contracts.players[t.id]?.c[0];
  if (hit === undefined) return false;
  // Released or sent down, the other player's hit leaves the counted payroll.
  const freed = t.drop ? (contracts.players[t.drop.id]?.c[0] ?? 0) : 0;
  return hit - freed <= room + 1e-9;
}

const isGoalie = (p: DailyPlan["players"][string] | undefined) => !!p && p.e.split(",").includes("G");
const ruledOut = (p: DailyPlan["players"][string] | undefined) =>
  !p || !p.t || p.t === FANTRAX_NO_TEAM || (p.icons ?? []).some((i) => NON_PLAYING_ICONS.includes(i));
const NBSP = " ";
const pct = (p: number) => `${Math.round(p * 100)}${NBSP}%`;
const money = (m: number) => `${m.toFixed(1).replace(".", ",")}${NBSP}M$`;

function signed(value: number): string {
  return `${value >= 0 ? "+" : "−"}${Math.abs(value).toFixed(1).replace(".", ",")}`;
}
