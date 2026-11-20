import { lateStamps, lateText, type DataStamp } from "@/lib/leagues/freshness";

/**
 * An amber line when a league's baked data is late at build time: the site
 * is rebuilt by every daily run, and a run whose refresh failed deploys the
 * last good snapshot, so a late stamp at build time is exactly the failed
 * refresh. Nothing while it is fresh. A server component, no client
 * JavaScript: it sits on every league page, whose JS budgets have well
 * under a kilobyte of room (check-export.ts).
 */
export function DataFreshness({ stamps, platform, className = "" }: { stamps: DataStamp[]; platform: string; className?: string }) {
  const builtMs = Date.parse(process.env.NEXT_PUBLIC_BUILD_TIME ?? "");
  if (!Number.isFinite(builtMs)) return null;
  const text = lateText(lateStamps(stamps, builtMs), platform);
  if (!text) return null;
  return (
    <p role="status" className={`rounded-xl border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-100 ${className}`}>
      {text}
    </p>
  );
}
