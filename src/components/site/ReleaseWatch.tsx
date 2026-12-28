"use client";

import { useEffect, useState } from "react";
import { withBasePath } from "@/lib/site";

const built = process.env.NEXT_PUBLIC_RELEASE;

export function ReleaseWatch() {
  const [notice, setNotice] = useState(false);
  useEffect(() => {
    if (!built) return;
    let edited = false, disposed = false, pending = false;
    let last = 0;
    const mark = () => { edited = true; };
    const check = async () => {
      const now = Date.now();
      if (document.visibilityState !== "visible" || pending || now - last < 60000) return;
      pending = true;
      last = now;
      try {
        const res = await fetch(withBasePath("/release.json") + "?at=" + Math.floor(now / 60000), {
          cache: "no-store", signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) return;
        const { release } = await res.json();
        if (disposed || document.visibilityState !== "visible" || typeof release !== "string" ||
          !/^\d+-\d+$/.test(release) || release === built) return;
        setNotice(true);
        // Reload only idle, unedited pages. Never discard a simulation, search or draft pick.
        if (edited || document.activeElement !== document.body || document.querySelector("dialog[open], [role=dialog]")) return;
        const key = "vor:reloaded";
        if (sessionStorage.getItem(key) === release) return;
        sessionStorage.setItem(key, release);
        window.location.reload();
      } catch {
        // Offline, storage disabled or deploy switching. Keep the working copy.
      } finally { pending = false; }
    };
    const events = ["input","change","pointerdown","keydown"] as const;
    events.forEach(event => document.addEventListener(event, mark, true));
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    window.addEventListener("online", check);
    const id = window.setInterval(check, 10 * 60 * 1000);
    void check();
    return () => {
      disposed = true;
      window.clearInterval(id);
      events.forEach(event => document.removeEventListener(event, mark, true));
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
      window.removeEventListener("online", check);
    };
  }, []);
  return notice ? <div role="status" className="sticky top-0 z-50 bg-cyan-950 px-4 text-center text-sm text-white">
    Nouvelle version disponible. Enregistre tes changements avant de continuer.{" "}
    <button type="button" className="min-h-11 font-bold underline" onClick={() => window.location.reload()}>Recharger</button>
  </div> : null;
}
