"use client";

import Link from "next/link";
import { ArrowDown, ArrowUpRight, Crosshair, Database, ShieldCheck } from "lucide-react";
import { useTabSearch } from "@/components/league-shell/tab-search";
import { decisionBrief, type BriefSource } from "@/lib/fantrax/decision-brief";
import type { DailyPlan } from "@/lib/fantrax/daily-plan";
import { fmtAgo, fmtCalendarDay, fmtCountdown, fmtDateTime, fmtNum, fmtTime, fmtZone } from "@/lib/fantrax/league-copy";
import { leagueTabPath } from "@/lib/leagues/routes";
import { useFantraxLeague } from "./fantrax-league-context";

const SOURCE_LABEL: Record<BriefSource["id"], string> = {
  rosters: "Effectifs",
  injuries: "Blessures et statuts",
  waivers: "Ballottage et réclamations",
  caps: "Compteurs de matchs",
  projections: "Projections",
  schedule: "Calendrier LNH",
};
const STATUS = {
  fresh: { text: "Lecture récente", cls: "text-emerald-300", dot: "bg-emerald-400" },
  stale: { text: "À actualiser", cls: "text-amber-200", dot: "bg-amber-400" },
  unknown: { text: "À vérifier", cls: "text-slate-300", dot: "bg-slate-500" },
};

function SourceLine({ source }: { source: BriefSource }) {
  const s = STATUS[source.status];
  const age = source.ageMs !== null ? fmtAgo(0, source.ageMs) : null;
  return (
    <li className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-white/5 py-2.5 last:border-0">
      <span className="inline-flex items-center gap-2 text-sm text-slate-200">
        <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${s.dot}`} />
        {SOURCE_LABEL[source.id]}
      </span>
      <span className={`text-xs ${s.cls}`}>
        {source.availability === "not-published" ? "Non publié pour cette ligue" : !source.available ? "Lecture indisponible" : source.live && source.status === "fresh" ? "Effectif lu en direct" : s.text}
        {source.available && source.at ? <time dateTime={source.at} title={fmtDateTime(source.at)}>{age ? ` · ${age}` : " · date disponible"}</time> : null}
      </span>
    </li>
  );
}

const TONE = {
  rose: "border-rose-400/25 bg-rose-500/[0.07] text-rose-200",
  amber: "border-amber-400/20 bg-amber-400/[0.04] text-amber-200",
  cyan: "border-white/10 bg-white/[0.03] text-cyan-200",
};

/**
 * « Quoi faire aujourd'hui » : the day's moves, named and ranked, at the top
 * of the tab (on a phone, the first action sits in the first screen). Every
 * line comes from the same plan as the detailed cards below; the sources
 * fold away under the actions.
 */
export function DecisionBrief({ plan }: { plan: DailyPlan }) {
  const { config, bundle, live, nowMs, refresh, busy } = useFantraxLeague();
  const search = useTabSearch();
  const brief = decisionBrief({ plan, config, bundle, live, nowMs });
  const lock = brief.nextLock;
  const sourcesNeedWork = brief.sources.filter((s) => s.availability !== "not-published" && s.status !== "fresh").length;
  const shown = brief.actions.slice(0, 7);
  const metrics = [
    { label: "Points prévus", value: brief.lineupPoints === null ? "—" : fmtNum(brief.lineupPoints, 1), detail: null },
    { label: "Mouvements", value: brief.moves === null ? "—" : String(brief.moves), detail: null },
    { label: "Postes avec un match", value: brief.targetCurrent ? `${brief.playing} / ${brief.seats}` : "—", detail: null },
    { label: "Verrouillage", value: lock ? fmtTime(lock) : "—", detail: lock && nowMs !== null ? `${fmtCountdown(Date.parse(lock), nowMs)} · ${fmtZone(lock)}` : null },
  ];
  return (
    <section id="bureau-du-dg" aria-labelledby="bureau-du-dg-titre" className="relative isolate scroll-mt-4 overflow-hidden rounded-2xl border border-cyan-400/20 bg-slate-950 p-4 shadow-xl shadow-black/10 sm:rounded-3xl sm:p-6">
      <div aria-hidden="true" className="pointer-events-none absolute -right-24 -top-40 -z-10 h-96 w-96 rounded-full bg-cyan-400/[0.07] blur-3xl" />
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.2em] text-cyan-300">
            <Crosshair className="h-3.5 w-3.5" aria-hidden="true" />
            {brief.targetCurrent && plan.target ? `${fmtCalendarDay(plan.target.date)} · ${plan.teamName}` : "Dernière synchronisation"}
          </p>
          <h2 id="bureau-du-dg-titre" className="mt-1 text-xl font-semibold tracking-tight text-white sm:text-2xl">Quoi faire aujourd’hui</h2>
        </div>
        {/* Phones: the sources sit under the actions (and an old snapshot is action 1). */}
        <a
          href="#fiabilite"
          className={`max-sm:hidden inline-flex min-h-11 items-center gap-2 rounded-full border px-3 text-xs font-medium ${brief.staleSnapshot ? "border-rose-400/30 bg-rose-500/10 text-rose-200" : sourcesNeedWork ? "border-amber-400/25 bg-amber-400/5 text-amber-200" : "border-emerald-400/25 bg-emerald-400/5 text-emerald-200"}`}
        >
          <ShieldCheck className="h-4 w-4" aria-hidden="true" />
          {sourcesNeedWork ? `${sourcesNeedWork} source${sourcesNeedWork > 1 ? "s" : ""} à vérifier` : "Sources récentes"}
          <ArrowDown className="h-3 w-3" aria-hidden="true" />
        </a>
      </div>
      {shown.length ? (
        <ol className="mt-4 grid gap-2">
          {shown.map((action, i) => {
            const href = action.tab ? `${leagueTabPath(config.slug, action.tab, search)}${action.hash ? `#${action.hash}` : ""}` : `#${action.hash}`;
            return (
              <li key={action.id} className={`rounded-xl border ${TONE[action.tone]}`}>
                <div className="flex items-start gap-3 p-3">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-current/20 text-[10px] font-semibold">{i + 1}</span>
                  <div className="min-w-0 flex-1">
                    <Link
                      href={href}
                      prefetch={false}
                      className="group inline-flex items-start gap-1.5 rounded text-sm font-semibold text-white hover:text-cyan-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
                    >
                      <span className="min-w-0 break-words">{action.title}</span>
                      <ArrowUpRight className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-60 group-hover:opacity-100" aria-hidden="true" />
                    </Link>
                    {action.steps?.length ? (
                      <ul className="mt-1.5 space-y-1 text-[13px] leading-snug text-slate-200">
                        {action.steps.map((step) => (
                          <li key={step} className="flex gap-2 break-words">
                            <span aria-hidden="true" className="mt-[0.45rem] h-1 w-1 shrink-0 rounded-full bg-current opacity-60" />
                            {step}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    <p className="mt-1 text-xs leading-relaxed text-slate-400">{action.detail}</p>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="mt-4 rounded-xl border border-emerald-400/15 bg-emerald-400/5 p-4 text-sm text-emerald-200">
          Rien à changer selon le plan actuel. Confirmez les nouvelles et les partants avant le verrouillage.
        </p>
      )}
      {brief.actions.length > shown.length ? <p className="mt-2 text-xs text-slate-400">Les autres points sont détaillés dans les sections ci-dessous.</p> : null}
      <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {metrics.map((m) => (
          <div key={m.label} className="min-w-0 rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2.5">
            <dt className="text-[11px] font-medium uppercase tracking-wider text-slate-400">{m.label}</dt>
            <dd className="mt-1 text-xl font-semibold tracking-tight text-white tabular-nums sm:text-2xl">{m.value}</dd>
            {m.detail ? <dd className="text-xs text-slate-400">{m.detail}</dd> : null}
          </div>
        ))}
      </dl>
      <div className="mt-2 flex flex-wrap items-center gap-x-4">
        <Link href={`${leagueTabPath(config.slug, "mon-equipe", search)}#carnet`} prefetch={false} className="inline-flex min-h-11 items-center gap-2 rounded-lg text-xs font-medium text-cyan-300 hover:text-white focus-visible:ring-2 focus-visible:ring-cyan-400">
          Consigner une décision dans mon carnet <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
        <button type="button" onClick={refresh} aria-busy={busy} className="inline-flex min-h-11 items-center rounded-lg text-xs font-semibold text-cyan-300 underline-offset-4 hover:text-white hover:underline focus-visible:ring-2 focus-visible:ring-cyan-400">
          {busy ? "Lecture des effectifs…" : "Relire les effectifs Fantrax"}
        </button>
      </div>
      <details id="fiabilite" className="mt-1 min-w-0 scroll-mt-4 rounded-xl border border-white/10 bg-white/[0.02]">
        <summary className="flex min-h-11 cursor-pointer items-center gap-2 px-4 text-sm font-medium text-slate-200 hover:text-white">
          <Database className="h-4 w-4 text-cyan-300" aria-hidden="true" /> Ce que sait le modèle
        </summary>
        <div className="px-4 pb-4">
          <ul>{brief.sources.map((source) => <SourceLine key={source.id} source={source} />)}</ul>
          <div className="mt-3 border-t border-white/10 pt-3">
            <p className="text-xs font-medium text-slate-200">Couverture de votre effectif</p>
            <p className="mt-1 text-xs leading-relaxed text-slate-400">
              {brief.coverage.projected} avec projection · {brief.coverage.prior} avec valeur de repli · {brief.coverage.unknown} sans valeur connue.
            </p>
            <p className="mt-2 text-xs leading-relaxed text-slate-400">
              « Récent » décrit la date de lecture, pas une garantie d’exactitude. Seuils : effectifs 15 min, statuts et compteurs 24 h, calendrier 48 h, projections 14 j. Au-delà de 36 h, les blessures, compteurs et réclamations de Fantrax sont mis de côté.
            </p>
            {config.features.fxpa && plan.waivers.claimsLeft === null ? <p className="mt-2 text-xs leading-relaxed text-slate-400">Réclamations restantes inconnues : vérifiez la limite et l’utilisation dans Fantrax.</p> : null}
            <p className="mt-2 text-[11px] leading-relaxed text-slate-400">« Relire » relit les effectifs en direct; les autres sources dépendent de la synchronisation du site.</p>
          </div>
        </div>
      </details>
    </section>
  );
}
