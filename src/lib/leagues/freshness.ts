/**
 * Is a league's baked data late? (pure, no imports; the date words come
 * from `freshness-data.ts`, the notice is rendered at build time by
 * `DataFreshness`, with no client JavaScript).
 *
 * The daily workflow refreshes every league twice a day (15:40 and 21:10
 * UTC, league-daily.yml) and, when a refresh fails, still deploys with the
 * last good snapshot. From 2026-11-16 to 11-20 every Captains refresh failed
 * and the live page showed the 2026-10-03 rosters with nothing but a date in
 * grey: a manager could not tell. A stamp older than LATE_AFTER_H (two runs
 * in a row missed: the longest gap between runs is 18.5 h) shows in amber on
 * the league header and its « Mes ligues » card.
 */
export const LATE_AFTER_H = 26;

const NBSP = " ";

export interface DataStamp {
  /** What was read: « synchro Fantrax », « projections LNH ». */
  what: string;
  iso: string;
  /** The day in French, written on the server (« sam. 3 oct. »). */
  day: string;
}

export interface LateStamp extends DataStamp {
  ageText: string;
}

/** « il y a 30 h » under two days, « il y a 48 j » after. */
function ageText(hours: number): string {
  return hours < 48 ? `il y a ${Math.floor(hours)}${NBSP}h` : `il y a ${Math.floor(hours / 24)}${NBSP}j`;
}

export function lateStamps(stamps: readonly DataStamp[], nowMs: number, lateAfterH = LATE_AFTER_H): LateStamp[] {
  const out: LateStamp[] = [];
  for (const s of stamps) {
    const t = Date.parse(s.iso);
    const h = (nowMs - t) / 3_600_000;
    if (Number.isFinite(h) && h > lateAfterH) out.push({ ...s, ageText: ageText(h) });
  }
  return out;
}

/** « Données en retard : synchro Fantrax du sam. 3 oct. (il y a 48 j). … » or null when nothing is late. */
export function lateText(late: readonly LateStamp[], platform: string): string | null {
  if (late.length === 0) return null;
  const parts = late.map((s) => `${s.what} du ${s.day} (${s.ageText})`);
  return `Données en retard : ${parts.join(" · ")}. La mise à jour automatique a échoué, les conseils peuvent être périmés : vérifiez sur ${platform} avant d’agir.`;
}
