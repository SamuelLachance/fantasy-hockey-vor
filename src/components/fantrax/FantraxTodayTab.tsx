"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useState } from "react";
import { ArrowRight, CalendarDays, Trophy } from "lucide-react";
import { useTabSearch } from "@/components/league-shell/tab-search";
import { ordinal, pickLabel } from "@/lib/fantrax/league-copy";
import { leagueTabPath } from "@/lib/leagues/routes";
import { CapMeter } from "./CapMeter";
import { FantraxPlanGate } from "./FantraxPlanGate";
import type { DailyPlan } from "@/lib/fantrax/daily-plan";
import type { PlayerLookup } from "./LeagueCard";
import { useFantraxLeague } from "./fantrax-league-context";
import { GoalieStarts } from "./GoalieStarts";
import { LineupCard } from "./LineupCard";
import { RosterAlerts } from "./RosterAlerts";
import { DecisionBrief } from "./DecisionBrief";
import { snapshotIsStale } from "@/lib/fantrax/decision-brief";

// The games-left grid (a row per player, every day left) is folded: its own
// chunk, read when opened (the page's first screens are the day's moves).
const WeekGrid = dynamic(() => import("./WeekGrid").then((m) => m.WeekGrid), {
  ssr: false,
  loading: () => <p className="px-4 pb-4 text-sm text-slate-400">Chargement du calendrier…</p>,
});

function FoldedWeek({ plan, player }: { plan: DailyPlan; player: PlayerLookup }) {
  const [open, setOpen] = useState(false);
  const days = plan.week?.days.length ?? 0;
  return (
    <details id="calendrier" onToggle={(e) => setOpen(e.currentTarget.open)} className="scroll-mt-4 rounded-2xl border border-white/10 bg-white/[0.02]">
      <summary className="flex min-h-11 cursor-pointer items-center gap-2 px-4 py-3 text-sm font-semibold text-white hover:text-cyan-100">
        <CalendarDays className="h-4 w-4 text-cyan-300" aria-hidden="true" />
        {`Matchs restants de la période${days ? ` (${days} jour${days > 1 ? "s" : ""})` : ""} : les jours creux pour ajouter`}
      </summary>
      {open ? <WeekGrid plan={plan} player={player} id="calendrier-grille" /> : null}
    </details>
  );
}

/**
 * The sections a league actually has. « Plafonds » only where per-period
 * GP / GS caps exist: a league whose config has none (and whose fxpa is closed,
 * so their very existence is unknown) gets no empty meter and no dead anchor.
 */
function sectionsOf(hasCaps: boolean) {
  return [
    { id: "bureau-du-dg", label: "Quoi faire" },
    { id: "alertes", label: "Légalité" },
    { id: "alignement", label: "Alignement" },
    { id: "gardiens", label: "Gardiens" },
    ...(hasCaps ? [{ id: "plafonds", label: "Plafonds" }] : []),
    { id: "calendrier", label: "Calendrier" },
  ];
}

/**
 * Aujourd'hui: roster legality, the best lineup (and the captain where the
 * league has one), goalie starts, the games caps where they exist, and the
 * matchup's remaining days — 7 to 14 in Captains, 1 or 2 in a league with four
 * matchups a week.
 */
export function FantraxTodayTab({ slug }: { slug: string }) {
  const { config, pack, player, nowMs, limits } = useFantraxLeague();
  const lock = config.cadence.lock;
  const lockNote =
    lock?.kind === "game"
      ? `Verrouillage : chaque joueur se verrouille ${lock.minutesBefore} minutes avant le début de son propre match (pas d’heure unique pour tout l’alignement). Un joueur qui joue tôt doit être placé avant son match; les autres restent modifiables.`
      : null;
  const sections = sectionsOf(config.features.gamesCaps);
  const tabSearch = useTabSearch();
  return (
    <div className="space-y-6">
      <FantraxPlanGate>
        {(plan) => {
          const d = plan.draft;
          const myTurn = !!d?.current && !!d?.next && d.current.pick === d.next.pick;
          return (
            <>
              <DecisionBrief plan={plan} />
              <nav aria-label="Sections de la page">
                <ul className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none] sm:flex-wrap sm:overflow-visible">
                  {sections.map((s) => (
                    <li key={s.id} className="shrink-0">
                      <a
                        href={`#${s.id}`}
                        className="inline-flex min-h-11 shrink-0 items-center rounded-full border border-white/10 bg-white/5 px-3 text-sm text-slate-300 transition motion-reduce:transition-none hover:border-cyan-400/40 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
                      >
                        {s.label}
                      </a>
                    </li>
                  ))}
                </ul>
              </nav>
              {d && d.state === "running" ? (
                <p className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl border border-violet-400/40 bg-violet-500/10 px-4 py-3 text-sm text-violet-50">
                  <Trophy className="h-4 w-4 shrink-0 text-violet-300" aria-hidden="true" />
                  <span>
                    {!d.next
                      ? "Repêchage en cours : vous n’avez plus de choix."
                      : myTurn
                        ? `Repêchage en cours : c’est votre tour (choix ${pickLabel(d.next.pick)}, ${ordinal(d.next.round)} ronde).`
                        : `Repêchage en cours : votre choix ${pickLabel(d.next.pick)} dans ${d.picksBefore} choix.`}
                  </span>
                  <Link
                    href={leagueTabPath(slug, "repechage", tabSearch)}
                    prefetch={false}
                    className="inline-flex min-h-11 items-center gap-1 rounded-md font-semibold text-violet-200 underline-offset-2 hover:text-white hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300"
                  >
                    Ouvrir le repêchage
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                </p>
              ) : null}
              <RosterAlerts
                plan={plan}
                player={player}
                minors={config.features.minors}
                limits={limits}
                lockNote={lockNote}
                extraAlertText={pack?.copy.alertText}
                iconsStale={snapshotIsStale(plan.dataAsOf, nowMs) && !plan.injuriesAt}
              />
              <div className="grid gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
                <LineupCard plan={plan} player={player} nowMs={nowMs} />
                <div className="min-w-0 space-y-6">
                  <GoalieStarts plan={plan} player={player} />
                  {config.features.gamesCaps ? <CapMeter plan={plan} /> : null}
                </div>
              </div>
              <FoldedWeek plan={plan} player={player} />
            </>
          );
        }}
      </FantraxPlanGate>
    </div>
  );
}
