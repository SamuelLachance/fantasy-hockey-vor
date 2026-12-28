"use client";

import { useState } from "react";
import { fmtShortCalendarDate, fmtDateTime } from "@/lib/fantrax/league-copy";
import { sundayBudget, weekUsage } from "@/lib/fantrax/sunday";
import { useFantraxLeague } from "./fantrax-league-context";

type Week = NonNullable<ReturnType<typeof weekUsage>>;
type Fields = Partial<Record<"gp" | "gs" | "gpPlan" | "gsPlan", string>>;

export function LeagueReadings() {
  const { config, bundle, state, nowMs, live } = useFantraxLeague();
  return <>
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
  </>;
}

function SundayBudget() {
  const { bundle, state, nowMs, teamId, live } = useFantraxLeague();
  if (!bundle || !state || !nowMs) return <p role="status">Compteurs indisponibles. Vérifie les plafonds dans Fantrax.</p>;
  const w = weekUsage(bundle.league, state, bundle.values, bundle.schedule, teamId, nowMs);
  if (!w) return null;
  const rosterMs = Date.parse(live?.fetchedAt ?? state.fetchedAt);
  const stale = !Number.isFinite(rosterMs) || rosterMs > nowMs || nowMs - rosterMs > 24 * 3600000 ||
    !(nowMs - Date.parse(bundle.schedule.updatedAt) <= 48 * 3600000);
  return <Panel key={[teamId,w.number,w.today,w.locked,state.capsReadAt ?? state.fetchedAt].join("/")} week={w} stamp={state.capsReadAt ?? state.fetchedAt} stale={stale} />;
}

function Panel({ week: w, stamp, stale }: { week: Week; stamp: string; stale: boolean }) {
  const [inputs, setInputs] = useState<Fields>({});
  const number = (x: string | undefined, fallback: number | null) =>
    x == null ? fallback : /^\d{1,3}$/.test(x) ? Number(x) : null;
  const rows = (["gp","gs"] as const).map(key => {
    const plannedKey = key === "gp" ? "gpPlan" as const : "gsPlan" as const;
    const max = key === "gp" ? w.gpMax : w.gsMax;
    const used = number(inputs[key], w[key]);
    const planned = number(inputs[plannedKey], w.usable && !stale && !w.locked ? w.remaining.reduce((n,d) => n + d[key], 0) : null);
    return { key, plannedKey, max, used, planned, b: sundayBudget(max, used, planned),
      label: key === "gp" ? "Matchs de patineurs" : "Départs de gardiens" };
  });
  const blocked = rows.some(r => r.b?.blocked);
  const risk = rows.some(r => r.b?.cut);
  const unknown = rows.some(r => !r.b || r.b.cut == null);
  const title = w.lastDay ? "Dimanche · vérifie les totaux de samedi"
    : blocked ? "Plafond atteint · dimanche à risque" : w.locked ? "Alignement verrouillé · vérifie les matchs en cours" : risk ? "Réduis les matchs avant dimanche"
    : unknown ? "Vérifie tes compteurs" : "Marge avant dimanche";
  const urgent = !w.lastDay && (blocked || risk);
  return <section className="week-watch" data-risk={urgent ? "high" : unknown || w.locked || w.lastDay ? "check" : "ok"} aria-label="Plafonds de la période">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <strong role="status">{title}</strong>
      <span className="text-sm">P{w.number} · {fmtShortCalendarDate(w.first)} au {fmtShortCalendarDate(w.finalDate)}</span>
    </div>
    <div className="week-cols" aria-live="polite">{rows.map(({ key, max, label, b, used, planned }) =>
      <div key={key}>
        <span>{label} · {used ?? "?"} / {max ?? "?"}</span>
        <div className="mt-1 font-semibold tabular-nums text-white">
          {w.lastDay || (w.locked && (inputs[key] == null || planned == null)) ? "Maximum samedi soir " + (max == null ? "?" : max - 1)
            : !b ? (max == null ? "Plafond à confirmer" : "Maximum samedi soir · " + (max - 1)) : b.blocked ? "Plafond atteint"
            : <>{b.safe} utilisables avant dimanche · {b.left} avant le plafond</>}
        </div>
        {!w.lastDay && planned != null && <p>{planned} prévus jusqu’à samedi{b?.cut ? " · " + b.cut + " à retirer" : ""}</p>}
      </div>)}</div>
    <p className="text-sm">{w.fresh ? "Lecture des compteurs le " + fmtDateTime(stamp) : "Compteurs à confirmer dans Fantrax."}
      {Object.keys(inputs).length > 0 && " Simulation manuelle en cours."}
      {w.locked ? " Les matchs en cours peuvent manquer." : !w.lastDay && w.priorLock ? " Dernière limite avant dimanche le " + fmtDateTime(w.priorLock) + "." : ""}
    </p>
    <details><summary>{w.fresh ? "Simuler mon alignement" : "Entrer mes compteurs Fantrax"}</summary>
      <p>Reste sous les deux plafonds samedi soir. Une fois un plafond atteint, la journée en cours compte, puis les suivantes sont à risque. Seuls les actifs comptent. Vérifie les cinq places en réserve.</p>
      {!w.lastDay && <p className="mt-2">{stale || !w.usable ? "Effectif ou calendrier à confirmer." : "Estimation prudente à effectif actif constant, y compris les départs incertains."} Compte aussi les matchs en cours qui manquent aux compteurs. Saisis les matchs à venir jusqu’au samedi inclus, sans recompter ceux déjà inscrits.</p>}
      <div className="week-cols">{rows.map(r => <fieldset key={r.key}><legend>{r.label}</legend>
        {([r.key, r.plannedKey] as const).map((k,i) => w.lastDay && i ? null : <label className="flex items-center justify-between gap-2 py-1" key={k}>
          {i ? "À venir" : w.lastDay ? "Samedi soir" : "Déjà comptés"}
          <input type="number" min="0" step="1" max="999" inputMode="numeric" className="w-24 rounded-lg bg-slate-950 p-2 text-white" placeholder="?"
            value={inputs[k] ?? (w.lastDay ? "" : i ? r.planned : r.used) ?? ""} onChange={e => setInputs({ ...inputs, [k]: e.target.value })} />
        </label>)}
        {w.lastDay && inputs[r.key] != null && r.b && <p>{r.b.blocked ? "Plafond atteint avant dimanche." : "Sous le plafond samedi soir."}</p>}
      </fieldset>)}</div>
      <button type="button" className="min-h-11 underline" onClick={() => setInputs({})}>Annuler la simulation</button>
    </details>
  </section>;
}
