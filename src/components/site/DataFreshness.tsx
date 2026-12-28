"use client";

import { useEffect, useState } from "react";
import { lateStamps, lateText, type DataStamp } from "@/lib/leagues/freshness";

/** Recheck source timestamps even if a scheduled publication is missed. */
export function DataFreshness({ stamps, platform, className = "" }: { stamps: DataStamp[]; platform: string; className?: string }) {
  const [builtMs, setClock] = useState(() => Date.parse(process.env.NEXT_PUBLIC_BUILD_TIME ?? ""));
  useEffect(() => {
    const tick = () => setClock(Date.now());
    const start = window.setTimeout(tick, 0);
    const interval = window.setInterval(tick, 15 * 60_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearTimeout(start);
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);
  if (!Number.isFinite(builtMs)) return null;
  const text = lateText(lateStamps(stamps, builtMs), platform);
  if (!text) return null;
  return (
    <p role="status" className={`rounded-xl border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-100 ${className}`}>
      {text}
    </p>
  );
}
