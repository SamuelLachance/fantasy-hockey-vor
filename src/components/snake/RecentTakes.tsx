import notes from "@/data/snake-recent.json";

export function RecentTakes({ playerKey }: { playerKey?: string }) {
  const entries = notes.filter(n => !playerKey || n.keys.includes(playerKey));
  if (!entries.length) return null;
  return <details open={!!playerKey} className="my-3 rounded-xl border border-emerald-300/25 bg-emerald-950/30 p-4">
    <summary className="cursor-pointer font-semibold text-emerald-100">
      Notes récentes de Snake · {entries.length} · {entries[0]!.date}
    </summary>
    <p className="mt-2 text-xs text-slate-300">Résumés non officiels hors des statistiques et des verdicts de l’archive. Les repères correspondent à la source liée.</p>
    <ul className="divide-y divide-white/10">{entries.map(n =>
      <li key={n.date + n.names} className="space-y-1 py-3 text-sm text-slate-200">
        <strong className="text-white">{n.names}</strong>
        <p>{n.summary}</p>
        <a href={n.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-cyan-300 underline underline-offset-4">
          {n.date} · {n.show}{n.time && " · " + n.time}<span className="sr-only"> (nouvel onglet)</span>
        </a>
      </li>
    )}</ul>
  </details>;
}
