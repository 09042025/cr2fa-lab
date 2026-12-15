"use client";
import { Stat } from "./EcciParts";
import { useLiveBtc } from "./useLiveBtc";

const pt = (v: number, d: number) => v.toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d });
const bigUsd = (v: number) => (Math.abs(v) >= 1e12 ? `US$ ${pt(v / 1e12, 2)} tri` : `US$ ${pt(v / 1e9, 1)} bi`);
const pc = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${pt(Math.abs(v), 2)}%`;

/** Market cap = preço × oferta circulante (Coin Metrics, último dia fechado). Com preço ao vivo, atualiza a cada 5 s. */
export function LiveMarketCapStat({ supply, supplyDate, fallbackPrice }: { supply: number | null; supplyDate: string | null; fallbackPrice: number | null }) {
  const live = useLiveBtc();
  const price = live?.usd ?? fallbackPrice;
  if (!supply || !price) return <Stat label="Market cap do Bitcoin" value="indisponível" sub="Falta preço ou oferta circulante" tone="muted" />;
  return <Stat label="Market cap do Bitcoin" value={bigUsd(price * supply)} sub={`${live ? "ao vivo" : "fechamento diário"} · ${pt(supply / 1e6, 3)} mi de BTC em circulação${supplyDate ? ` (${supplyDate.split("-").reverse().join("/")})` : ""}`} tone="gold" />;
}

/** Fluxo líquido dos ETFs como % do market cap atual. Mede o tamanho do fluxo frente ao valor total do Bitcoin; não é o total detido pelos ETFs. */
export function EtfVsCapStat({ supply, fallbackPrice, cumulativeMi, sum21Mi, sum63Mi }: { supply: number | null; fallbackPrice: number | null; cumulativeMi: number; sum21Mi: number | null; sum63Mi: number | null }) {
  const live = useLiveBtc();
  const price = live?.usd ?? fallbackPrice;
  if (!supply || !price) return <Stat label="Fluxo dos ETFs ÷ market cap" value="indisponível" tone="muted" />;
  const cap = price * supply, r = (mi: number) => ((mi * 1e6) / cap) * 100;
  return (
    <Stat
      label="Fluxo dos ETFs ÷ market cap"
      value={pc(r(cumulativeMi))}
      sub={`Acumulado desde 11/01/2024${sum21Mi !== null ? ` · 21 pregões: ${pc(r(sum21Mi))}` : ""}${sum63Mi !== null ? ` · 63 pregões: ${pc(r(sum63Mi))}` : ""}. É o fluxo líquido, não o total detido.`}
      tone={cumulativeMi > 0 ? "up" : cumulativeMi < 0 ? "down" : "muted"}
    />
  );
}
