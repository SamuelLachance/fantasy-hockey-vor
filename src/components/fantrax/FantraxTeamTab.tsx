"use client";

import { ShieldCheck, Users } from "lucide-react";
import dynamic from "next/dynamic";
import { legalitySummary } from "@/lib/fantrax/league-copy";
import { FantraxPlanGate } from "./FantraxPlanGate";
import { useFantraxLeague } from "./fantrax-league-context";
import { FantraxPlayerTable } from "./fantrax-table";
import { LeagueCard } from "./LeagueCard";

// The 2027 cutdown card reads dynasty.json (fetched after the page loads):
// its own chunk, with the same frame (and `#ecremage` anchor) until then.
const DynastyTeamCard = dynamic(() => import("./DynastyTeamCard").then((m) => m.DynastyTeamCard), {
  ssr: false,
  loading: () => (
    <LeagueCard id="ecremage" icon={<ShieldCheck className="h-5 w-5" />} title={"Écrémage 2027 : 10 protégés"}>
      <p role="status" className="text-sm text-slate-400">
        Chargement des valeurs dynastie…
      </p>
    </LeagueCard>
  ),
});

const PortfolioOutlook = dynamic(() => import("./PortfolioOutlook").then((m) => m.PortfolioOutlook));
const ManagerNotebook = dynamic(() => import("./ManagerNotebook").then((m) => m.ManagerNotebook));


/**
 * Mon équipe: roster counts against the league limits, then — only in a league
 * whose config has the keeper model — the 2027 cutdown outlook against the
 * team's 10 keeper slots (with the dynasty mode switch) and the team's players
 * ranked by dynasty value with phase, cutdown outlook and keep / trade hint.
 * The whole roster comes from the league state until the pool is in. Another
 * team picked in the header is named as such.
 *
 * The tiles follow the league: a league with no Minors slot, whose IR and
 * Minors caps fxea does not publish, would otherwise be shown against a
 * maximum nobody ever read.
 */
export function FantraxTeamTab({ slug }: { slug: string }) {
  const { config, pack, limits, teamName, teamId, defaultTeamId, hasDynasty, bundle } = useFantraxLeague();
  const parts = pack?.parts;
  // The tile counts the INJURED_RESERVE status that fxea's rosters carry, so
  // it is a known IR count even without fxpa; only the injury icons (who is
  // hurt but still Active) are unread there, which the lineup advice says.
  const irLabel = config.features.fxpa ? "Blessés" : "Blessés (IR)";
  const irHint = config.features.fxpa
    ? undefined
    : "Joueurs placés sur la liste des blessés (IR) dans Fantrax. Cette ligue ne publie pas ses détails joueur : un joueur blessé qui n'a pas été placé en IR n'est pas signalé.";
  // Another team picked in the header: say so here too (the tab is « Mon équipe »).
  const heading = teamId === defaultTeamId ? `Effectif de ${teamName(teamId)}` : `Équipe consultée : ${teamName(teamId)}`;
  return (
    <div className="space-y-6">
      <nav aria-label="Gestion de votre équipe" className="flex flex-wrap gap-2 text-sm">
        {[["effectif-joueurs", "Joueurs"], ...(hasDynasty && config.features.keeperCutdown ? [["ecremage", "Protégés"]] : []), ...(hasDynasty ? [["portefeuille", "Vision à long terme"]] : []), ["carnet", "Carnet du DG"]].map(([id, label]) => (
          <a key={id} href={`#${id}`} className="inline-flex min-h-11 items-center rounded-lg border border-white/10 bg-white/5 px-4 text-slate-300 hover:border-cyan-400/40 hover:text-white">{label}</a>
        ))}
      </nav>
      <FantraxPlanGate>
        {(plan) => {
          const c = plan.legality.counts;
          const tiles: Array<{ label: string; n: number; max: number | null; hint?: string }> = [
            // A league that publishes its total (Slapshot: 40, IR apart) shows it first.
            ...(limits.maxTotal !== undefined
              ? [{ label: "Total hors IR", n: c.counted + c.minors, max: limits.maxTotal, hint: "Actifs + Réserve + Mineures" }]
              : []),
            { label: "Actifs", n: c.active, max: limits.maxActive },
            { label: "Réserve", n: c.reserve, max: limits.maxReserve },
            // fxea publishes neither an IR cap nor a Minors cap. Where the
            // league's own rules page has not been read either, the count is
            // shown without a maximum rather than against an invented one.
            ...(config.features.minors
              ? [
                  { label: irLabel, n: c.ir, max: limits.maxIr, hint: irHint },
                  { label: "Mineures", n: c.minors, max: limits.maxMinors },
                ]
              : [{ label: irLabel, n: c.ir, max: null, hint: irHint }]),
          ];
          return (
            <LeagueCard
              id="effectif"
              icon={<Users className="h-5 w-5" />}
              title={heading}
              description={legalitySummary(plan.legality, config.features.minors, limits)}
            >
              <dl className={`grid grid-cols-2 gap-3 ${tiles.length > 4 ? "sm:grid-cols-5" : "sm:grid-cols-4"}`}>
                {tiles.map((t) => (
                  <div
                    key={t.label}
                    className={`flex flex-col-reverse rounded-2xl border px-4 py-3 text-center ${
                      t.max !== null && t.n > t.max ? "border-rose-500/40 bg-rose-500/10" : "border-white/10 bg-white/5"
                    }`}
                  >
                    <dt className="text-xs uppercase tracking-wider text-slate-400" title={t.hint}>
                      {t.label}
                    </dt>
                    <dd className="text-xl font-semibold tabular-nums text-white">
                      {t.n}
                      {t.max !== null ? (
                        <span className="text-base font-medium text-slate-400">
                          {" "}
                          / {t.max}
                          <span className="sr-only"> au maximum</span>
                        </span>
                      ) : null}
                    </dd>
                  </div>
                ))}
              </dl>
              <details className="mt-3">
                <summary>Postes et règles de l’effectif</summary>
                <div className="flex flex-wrap gap-3 py-2 tabular-nums">
                  {Object.entries(plan.legality.slots).map(([slot, fill]) => fill && <span key={slot} className={fill.filled > fill.max ? "text-rose-300" : "text-slate-100"}>
                    {slot === "Skt" ? "Capitaine" : slot} {fill.filled}/{fill.max}
                  </span>)}
                </div>
                {config.features.captainSlot && <p>Multiplicateur offensif du capitaine · {bundle?.league.sktMultiplier?.toLocaleString("fr-CA") ?? "à confirmer"}. Les bonus défensifs s’appliquent au poste D.</p>}
                {config.features.minors && <p>Maximum de {limits.healthyIrGracePeriods} périodes d’alignement en santé sur la liste des blessés.</p>}
              </details>
            </LeagueCard>
          );
        }}
      </FantraxPlanGate>
      <FantraxPlayerTable
        id="effectif-joueurs"
        title={`Joueurs de ${teamName(teamId)}`}
        description="Ouvre un joueur pour consulter sa projection, sa valeur et les avis de Snake."
        compactFilters
        base="equipe"
        presets={[]}
        perPage={50}
        fallback="team"
        modeSwitch={false}
        key={slug}
      />
      {hasDynasty && config.features.keeperCutdown ? <DynastyTeamCard /> : null}
      {hasDynasty ? <PortfolioOutlook /> : null}
      <ManagerNotebook />
      {/* A salary-cap league's cap card and method note come with its league pack. */}
      {parts ? <parts.TeamCap /> : null}
      {parts ? <parts.MethodNote /> : null}
    </div>
  );
}
