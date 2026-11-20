import { CircleCheck, Gauge, TriangleAlert } from "lucide-react";
import type { DailyPlan } from "@/lib/fantrax/daily-plan";
import { fmtNum, fmtPct, fmtShortCalendarDate, fmtSigned, plural } from "@/lib/fantrax/league-copy";
import { LeagueCard } from "./LeagueCard";

interface MeterProps {
  label: string;
  used: number;
  max: number | null;
  projected: number;
  /** Reached at the start of a remaining day (crossing it on the last day is free). */
  binds: boolean;
}

/**
 * One cap as a meter: solid fill = used so far, lighter fill = projected by
 * period end (same ramp), turning amber when the projection reaches the cap
 * before the period's last day. The numbers are always printed; the bar
 * only repeats them.
 */
function Meter({ label, used, max, projected, binds, known }: MeterProps & { known: boolean }) {
  const pct = (x: number) => (max && max > 0 ? Math.min(100, (x / max) * 100) : 0);
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span className="text-slate-300">{label}</span>
        <span className="font-semibold tabular-nums text-white">
          {known ? used : "?"} / {max ?? "?"}
        </span>
      </div>
      <div className="relative mt-1.5 h-2.5 overflow-hidden rounded-full bg-cyan-950/70" aria-hidden="true">
        <div
          className={`absolute inset-y-0 left-0 rounded-full ${binds ? "bg-amber-400/45" : "bg-cyan-400/35"}`}
          style={{ width: `${pct(projected)}%` }}
        />
        <div
          className={`absolute inset-y-0 left-0 rounded-full ${binds ? "bg-amber-400" : "bg-cyan-400"}`}
          style={{ width: `${known ? pct(used) : 0}%` }}
        />
      </div>
      <p className="mt-1 text-xs text-slate-400">
        {known ? "Projection fin de période : " : "Estimation sur toute la période (compteur non lu) : "}
        <span className={`tabular-nums ${binds ? "text-amber-200" : "text-slate-200"}`}>
          {fmtNum(projected, 1)}
        </span>
        {max ? <span className="tabular-nums"> ({fmtPct(projected / max)})</span> : null}
      </p>
    </div>
  );
}

/**
 * Games-cap monitor for the current scoring period, with tonight's bench
 * plan when the cap planner (cap-planner.ts) finds one.
 */
export function CapMeter({ plan }: { plan: DailyPlan }) {
  const sp = plan.scoringPeriod;
  const cap = plan.cap;
  return (
    <LeagueCard
      id="plafonds"
      icon={<Gauge className="h-5 w-5" />}
      title="Plafonds de matchs"
      description={
        sp
          ? `Période de pointage ${sp.number} : ${fmtShortCalendarDate(sp.firstDay)} → ${fmtShortCalendarDate(sp.lastDay)} · ${sp.daysLeft} ${plural(sp.daysLeft, "jour", "jours")} d'alignement ${plural(sp.daysLeft, "restant", "restants")}`
          : undefined
      }
    >
      {cap ? (
        <div className="space-y-4">
          <Meter
            label="Patineurs (PJ)"
            used={cap.gp}
            max={cap.gpMax}
            projected={cap.projectedGp}
            binds={cap.gpBinds}
            known={cap.known}
          />
          <Meter
            label="Gardiens (départs)"
            used={cap.gs}
            max={cap.gsMax}
            projected={cap.projectedGs}
            binds={cap.gsBinds}
            known={cap.known}
          />
          {cap.gpBinds || cap.gsBinds ? (
            <p className="flex gap-2 rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-100">
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
              <span>
                {
                  "Un plafond sera atteint avant le dernier jour à ce rythme. Dès qu'il l'est au début d'une journée, toute l'équipe cesse de marquer jusqu'à la fin de la période : gardez des joueurs sur le banc les derniers jours."
                }
              </span>
            </p>
          ) : (
            <p className="flex gap-2 text-sm text-emerald-200">
              <CircleCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                {(cap.gpMax !== null && cap.projectedGp >= cap.gpMax) ||
                (cap.gsMax !== null && cap.projectedGs >= cap.gsMax)
                  ? "Un plafond ne serait franchi que le dernier jour : sans conséquence, cette journée compte au complet."
                  : "Les plafonds ne seront pas atteints à ce rythme."}
              </span>
            </p>
          )}
          {cap.bench ? (
            <p className="rounded-lg bg-cyan-500/10 px-3 py-2 text-sm text-cyan-50">
              {`Plan de banc pour ce soir : laissez sur le banc ${[
                cap.bench.skater !== null ? `les patineurs sous ${fmtNum(cap.bench.skater)} pts par match` : null,
                cap.bench.goalie !== null ? `les gardiens sous ${fmtNum(cap.bench.goalie)} pts par départ` : null,
              ]
                .filter(Boolean)
                .join(" et ")}. Le plan choisit, jour par jour jusqu'à la fin de la période, quels matchs utiliser et quel soir franchir le plafond (cette journée compte au complet) : environ ${fmtSigned(cap.bench.gain, 1)} pts sur la période. Il est refait chaque jour; l'alignement de ce soir en tient compte.`}
            </p>
          ) : null}
          {!cap.known ? (
            <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-100">
              {`Compteurs de la période ${sp?.number ?? ""} non lus : vérifiez-les dans Fantrax. L’estimation suppose l’alignement optimal chaque jour depuis le début de la période.`}
            </p>
          ) : null}
          <p className="text-xs text-slate-400">
            {`Plafonds de cette période selon Fantrax : ${cap.gpMax ?? "?"} matchs de patineurs et ${cap.gsMax ?? "?"} départs de gardiens (ils varient avec la longueur de la période).`}
          </p>
          <p className="text-xs text-slate-400">
            {
              "Si un plafond est atteint au début d'une journée, toute l'équipe cesse de marquer pour le reste de la période; la journée où on le franchit compte au complet."
            }
          </p>
        </div>
      ) : (
        <p className="text-sm text-slate-400">Aucune période de pointage à venir.</p>
      )}
    </LeagueCard>
  );
}
