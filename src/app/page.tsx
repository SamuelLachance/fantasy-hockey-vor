import type { Metadata } from "next";
import { BoardLinkNotice } from "@/components/home/BoardLinkNotice";
import { CategoryDraftLocal } from "@/components/home/CategoryDraftLocal";
import { LeagueHomeCard } from "@/components/home/LeagueHomeCard";
import { DataFreshness } from "@/components/site/DataFreshness";
import { leagueDataStamps } from "@/lib/leagues/freshness-data";
import { SnakeHomeCard } from "@/components/home/SnakeHomeCard";
import { homeLeagues, homeProjectionLine, homeSnake } from "@/lib/leagues/home-data";
import { SITE_BRAND } from "@/lib/site";
import { siteDefaultDescription, siteHomeTitle } from "@/lib/site-meta";

const description = siteDefaultDescription();

// The root layout's title template only applies to child segments.
export const metadata: Metadata = {
  title: { absolute: siteHomeTitle() },
  description,
  alternates: { canonical: "/" },
  openGraph: {
    title: siteHomeTitle(),
    description,
    url: "/",
    siteName: SITE_BRAND,
    type: "website",
    locale: "fr_CA",
  },
};

/** « Mes ligues »: one card per league of the registry, then Snake. */
export default function HomePage() {
  const leagues = homeLeagues();
  const projections = homeProjectionLine();
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6 lg:px-8">
      <header className="flex flex-wrap items-baseline justify-between gap-3">
        <h1 className="text-3xl font-semibold tracking-tight text-white">Mes ligues</h1>
        {projections ? <span className="text-sm text-slate-300">{projections}</span> : null}
      </header>
      <BoardLinkNotice />
      {/* Three leagues in a two-column grid left the third one alone on a
          second row, below the fold on a laptop, with the right half of its row
          empty. A third column from xl up keeps every league on one screen. */}
      <div className="grid gap-6 lg:grid-cols-2 xl:grid-cols-3">
        {leagues.map(({ entry, card, local }) => (
          <LeagueHomeCard key={entry.slug} card={card}>
            <DataFreshness stamps={leagueDataStamps(entry)} platform={entry.platform} />
            {local ? <CategoryDraftLocal {...local} /> : null}
          </LeagueHomeCard>
        ))}
      </div>
      <SnakeHomeCard data={homeSnake()} />
    </div>
  );
}
