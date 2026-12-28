import Link from "next/link";
import { ArrowRight, ExternalLink } from "lucide-react";
import type { ReactNode } from "react";
import { Countdown } from "@/components/site/Countdown";
import type { HomeAlert, HomeCardData } from "@/lib/leagues/home-summary";
import { leagueTabPath } from "@/lib/leagues/routes";

const ACCENT: Record<HomeCardData["accent"], string> = {
  cyan: "text-cyan-300",
  violet: "text-violet-300",
  amber: "text-amber-300",
};

/**
 * What a screen reader hears before a line. The look (colors, the level icon,
 * the trailing arrow) is `.home-alert-<level>` in globals.css: one rule for
 * every line instead of classes and inline SVG repeated in each.
 */
const LEVEL_SR: Record<HomeAlert["level"], string> = {
  error: "Urgent : ",
  warn: "À voir : ",
  info: "",
};

/** One league on « Mes ligues »: what needs attention today and a link to each tab. */
export function LeagueHomeCard({ card, children }: { card: HomeCardData; children?: ReactNode }) {
  const headingId = `ligue-${card.slug}`;
  return (
    <section
      aria-labelledby={headingId}
      className="flex min-w-0 flex-col gap-4 rounded-2xl border border-white/10 bg-gradient-to-br from-slate-900/80 to-slate-950/80 p-4 sm:p-6"
    >
      <div className="flex flex-col gap-1">
        <p className={`text-xs font-medium uppercase tracking-[0.18em] ${ACCENT[card.accent]}`}>
          {card.chips.map((c, i) => (
            <span key={c}>
              {i === 2 ? (
                <abbr title={card.scoringTitle} className="no-underline">
                  {c}
                </abbr>
              ) : (
                c
              )}
              {i < card.chips.length - 1 ? <span aria-hidden="true"> · </span> : null}
              {i < card.chips.length - 1 ? <span className="sr-only">, </span> : null}
            </span>
          ))}
        </p>
        <h2 id={headingId} className="text-xl font-bold tracking-tight text-white sm:text-2xl">
          <Link
            href={leagueTabPath(card.slug, card.defaultTab, card.search)}
            prefetch={false}
            className="rounded-md hover:text-cyan-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
          >
            {card.title}
          </Link>
        </h2>
        {card.myTeam ? (
          <p className="text-sm text-slate-400">
            Mon équipe : <span className="font-medium text-slate-200">{card.myTeam}</span>
          </p>
        ) : null}
      </div>

      {card.dates.length > 0 ? (
        <dl className="grid gap-1 text-sm">
          {card.dates.map((d) => (
            <div key={d.label} className="flex flex-wrap gap-x-2">
              <dt className="text-slate-400">{d.label} :</dt>
              <dd className="text-slate-100">
                <time dateTime={d.iso}>{d.text}</time>{" "}
                <Countdown iso={d.iso} pastLabel={d.pastLabel} endIso={d.endIso} endLabel={d.endLabel} />
              </dd>
            </div>
          ))}
        </dl>
      ) : null}

      {children}

      {card.todo ? (
        <div className="rounded-xl border border-cyan-400/25 bg-cyan-400/[0.06] p-3">
          <Link href={`${leagueTabPath(card.slug, card.todo.tab, card.search)}#${card.todo.hash}`} prefetch={false} className="home-cta">
            Quoi faire aujourd’hui
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
          <p className="mt-1 text-sm text-slate-300">{card.todo.text}</p>
        </div>
      ) : null}

      {card.note ? (
        <p className="text-sm">
          <Link
            href={`${leagueTabPath(card.slug, card.note.tab, card.search)}${card.note.hash ? `#${card.note.hash}` : ""}`}
            prefetch={false}
            className="inline-flex min-h-11 items-start gap-2 rounded-md text-slate-200 underline-offset-2 hover:text-white hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
          >
            <span className="min-w-0 flex-1">{card.note.text}</span>
            <ArrowRight className="mt-0.5 h-4 w-4 shrink-0 opacity-70" aria-hidden="true" />
          </Link>
        </p>
      ) : null}

      {card.alerts.length > 0 ? (
        <div>
          {card.syncedText ? <p className="mb-2 text-xs text-slate-400">{card.syncedText} :</p> : null}
          <ul className="space-y-2">
            {card.alerts.map((a, i) => (
              <li key={i} className={`home-alert home-alert-${a.level}`}>
                <Link href={`${leagueTabPath(card.slug, a.tab, card.search)}${a.hash ? `#${a.hash}` : ""}`} prefetch={false}>
                  <span>
                    {LEVEL_SR[a.level] ? <span className="sr-only">{LEVEL_SR[a.level]}</span> : null}
                    {a.text}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : card.syncedText ? (
        <p className="text-sm text-emerald-200">{card.syncedText}</p>
      ) : null}

      <nav aria-label={`Onglets de ${card.title}`} className="mt-auto">
        <ul className="flex flex-wrap gap-2">
          {card.tabs.filter(t => card.tabs.length <= 3 || [card.defaultTab, "mon-equipe", "joueurs"].includes(t.tab)).map((t) => (
            <li key={t.tab}>
              <Link href={leagueTabPath(card.slug, t.tab, card.search)} prefetch={false} className="home-tab">
                {t.label}
              </Link>
            </li>
          ))}
          {card.externalUrl ? (
            <li>
              <a
                href={card.externalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-sm text-cyan-300 underline-offset-2 hover:text-cyan-200 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
              >
                {card.platform}
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="sr-only"> (nouvel onglet)</span>
              </a>
            </li>
          ) : null}
        </ul>
        {card.tabs.length > 3 && <details className="mt-2">
          <summary>Autres outils</summary>
          <div className="flex flex-wrap gap-2">
            {card.tabs.filter(t => ![card.defaultTab, "mon-equipe", "joueurs"].includes(t.tab)).map(t =>
              <Link key={t.tab} prefetch={false} className="home-tab" href={leagueTabPath(card.slug, t.tab, card.search)}>{t.label}</Link>)}
          </div>
        </details>}
      </nav>
    </section>
  );
}
