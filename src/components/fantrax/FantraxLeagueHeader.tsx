"use client";

import dynamic from "next/dynamic";
import { RefreshCw } from "lucide-react";
import { SnakeDisclaimerShort } from "@/components/snake/SnakeDisclaimer";
import { fmtDateTime, fmtTime } from "@/lib/fantrax/league-copy";
import { useFantraxLeague } from "./fantrax-league-context";

const SundayBudget = dynamic(() => import("./SundayBudget").then(m => m.SundayBudget), { ssr: false });

/**
 * The Captains Dynasty block of the league header, on every tab: the team
 * picker, « Actualiser », the data status (one polite live region with the
 * status words only), the read-only notice and the Snake disclaimer. The
 * user's own team is marked in the picker, with a way back to it while
 * another team is shown. On phones the picker and the button share a row
 * and the notices shrink to one short line each (still before the first
 * « Snake : … » chip), so each tab starts near the top.
 */
export function FantraxLeagueHeader() {
  const { config, bundle, nowMs, teams, teamId, defaultTeamId, chooseTeam, plan, bundleState, state, live, liveState, draftLive, busy, refresh, teamName } =
    useFantraxLeague();
  const mine = teamId === defaultTeamId;
  // Rosters read fine but the draft half failed (or never came): say which
  // picks are shown instead of calling them live.
  const draftBehind = !!state?.draft && liveState === "ready" && !!live && !draftLive.current;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex w-full items-end gap-2">
          <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs font-medium uppercase tracking-wider text-slate-400 sm:flex-none">
            Équipe
            <select
              value={teamId}
              onChange={(e) => chooseTeam(e.target.value)}
              className="min-h-11 w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-sm normal-case tracking-normal text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 sm:w-64"
            >
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.id === defaultTeamId ? `${t.name} (mon équipe)` : t.name}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            onClick={refresh}
            aria-busy={busy}
            className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-4 text-sm font-semibold text-cyan-200 transition motion-reduce:transition-none hover:border-cyan-400/60 hover:bg-cyan-500/20 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
          >
            <RefreshCw
              className={`h-4 w-4 ${busy ? "animate-spin motion-reduce:animate-none" : ""}`}
              aria-hidden="true"
            />
            Relire l’effectif
          </button>
        </div>
      </div>
      {mine ? null : (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-amber-400/30 bg-amber-500/10 px-3 py-1 text-sm text-amber-50">
          <span>
            Vous consultez <span className="font-semibold">{teamName(teamId)}</span>, pas votre équipe.
          </span>
          <button
            type="button"
            onClick={() => chooseTeam(defaultTeamId)}
            className="inline-flex min-h-11 items-center rounded-md font-semibold text-amber-200 underline underline-offset-2 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
          >
            Revenir à mon équipe ({teamName(defaultTeamId)})
          </button>
        </p>
      )}

      {bundle && state && nowMs ? (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-300">
          {([["Effectif", live?.fetchedAt ?? state.fetchedAt, 24], ["Projections", bundle.values.projectionsAt, 36],
            ["Calendrier", bundle.schedule.updatedAt, 48]] as const).map(([name, at, hours]) => {
            const age = nowMs - Date.parse(at);
            const late = !(age >= 0 && age <= hours * 3600000);
            return <span key={name} className={late ? "font-medium text-amber-200" : undefined}>
              {name} · {Number.isFinite(age) ? fmtDateTime(at) : "date inconnue"}{late ? " · à vérifier" : ""}
            </span>;
          })}
        </div>
      ) : null}
      {config.features.gamesCaps ? <SundayBudget /> : null}
      <details className="text-sm">
        <summary>Sources, état des lectures et limites de l’outil</summary>
      {/* Only the status words are live: the read times sit outside the
          region, so the 90 s draft polling never re-announces them. */}
      <p className="text-sm text-slate-400">
        {plan ? (
          <>
            Données synchronisées : <time dateTime={plan.dataAsOf}>{fmtDateTime(plan.dataAsOf)}</time>
            <span className="mx-2 text-slate-600" aria-hidden="true">
              ·
            </span>
          </>
        ) : null}
        <span aria-live="polite">
          {bundleState === "error" ? (
            <span className="text-amber-200">
              {"Données détaillées indisponibles : plan de la dernière synchronisation (Actualiser pour réessayer)."}
            </span>
          ) : liveState === "ready" && live ? (
            <span className="text-cyan-300">{draftBehind ? "Effectifs publiés" : "Effectifs et repêchage publiés"}</span>
          ) : liveState === "error" ? (
            <span className="text-amber-200">
              {live
                ? "Dernier effectif publié"
                : "Effectif à confirmer dans Fantrax."}
            </span>
          ) : (
            <span>Vérification de la dernière publication…</span>
          )}
        </span>
        {bundleState !== "error" && live && (liveState === "ready" || liveState === "error") ? (
          <span className={liveState === "ready" ? "text-cyan-300" : "text-amber-200"}>
            {liveState === "ready" ? " : " : ", "}
            <time dateTime={live.fetchedAt}>{fmtTime(live.fetchedAt)}</time>
            {liveState === "error" ? "." : null}
          </span>
        ) : null}
        {bundleState !== "error" && draftBehind ? (
          <span className="text-amber-200">
            {" · repêchage : "}
            {draftLive.at ? (
              <>
                lecture impossible, données du dernier succès à <time dateTime={draftLive.at}>{fmtTime(draftLive.at)}</time>
              </>
            ) : (
              "lecture impossible, choix de la dernière synchronisation"
            )}
          </span>
        ) : null}
      </p>
      </details>
      <SnakeDisclaimerShort className="max-w-3xl" foldOnPhones />
    </div>
  );
}
