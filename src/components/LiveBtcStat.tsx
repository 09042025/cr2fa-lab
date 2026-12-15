"use client";
import { Stat } from "./EcciParts";
import { useLiveBtc } from "./useLiveBtc";

/** Card do Bitcoin com preço ao vivo; enquanto não chega (ou se falhar), mostra o fechamento diário informado. */
export function LiveBtcStat({ fallback, dailyNote }: { fallback: number | null; dailyNote: string }) {
  const live = useLiveBtc();
  const fmt = (v: number) => `US$ ${v.toLocaleString("pt-BR", { maximumFractionDigits: 0 })}`;
  return <Stat label="Bitcoin" value={live ? fmt(live.usd) : fallback ? fmt(fallback) : "indisponível"} sub={live ? `ao vivo (${live.source}) · ${dailyNote}` : dailyNote} tone="gold" />;
}
