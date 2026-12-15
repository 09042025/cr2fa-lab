"use client";
import { useEffect, useState } from "react";

export interface LiveBtc { usd: number; source: string }

/** Preço do Bitcoin ao vivo (consulta a cada 5 s, só com a aba visível). Sem resposta, devolve null e a tela mantém o fechamento diário. */
export function useLiveBtc(): LiveBtc | null {
  const [live, setLive] = useState<LiveBtc | null>(null);
  useEffect(() => {
    let dead = false;
    const tick = () => {
      if (document.hidden) return;
      fetch("/api/onchain/spot", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((d: LiveBtc | null) => { if (!dead && d?.usd) setLive(d); }).catch(() => {});
    };
    tick();
    const t = setInterval(tick, 5000);
    document.addEventListener("visibilitychange", tick);
    return () => { dead = true; clearInterval(t); document.removeEventListener("visibilitychange", tick); };
  }, []);
  return live;
}
