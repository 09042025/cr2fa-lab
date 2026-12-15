import { percentile } from "./ecci-calc";
import type { Obs } from "./fred";
import type { Cot } from "./cftc";

export interface ExtScore { score: number | null; note: string; value: string }
const br = (d: string) => d.split("-").reverse().join("/");
const pct = (v: number, d = 1) => `${v.toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d })}%`;

/** Liquidez macro: percentil da variação em 13 semanas da liquidez líquida do Fed (WALCL − TGA − RRP), no histórico do FRED. Liquidez subindo = estágio mais avançado do ciclo (hipótese, não validada). */
export function macroLiquidity(netLiq: Obs[] | null | undefined): ExtScore | null {
  if (!netLiq || netLiq.length < 13 + 20) return null;
  const ch: number[] = [];
  for (let k = 13; k < netLiq.length; k++) if (netLiq[k - 13].v > 0) ch.push(netLiq[k].v / netLiq[k - 13].v - 1);
  const cur = ch[ch.length - 1], p = percentile(ch, cur);
  if (p === null) return null;
  const lvl = netLiq[netLiq.length - 1].v / 1e6;
  return { score: p, value: `${cur >= 0 ? "+" : "−"}${pct(Math.abs(cur) * 100)} em 13 semanas; nível US$ ${lvl.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} tri`, note: `Liquidez líquida do Fed (FRED, semana de ${br(netLiq[netLiq.length - 1].date)}): ${cur >= 0 ? "+" : ""}${pct(cur * 100)} em 13 semanas, no percentil ${Math.round(p)} do histórico. Liquidez em alta = estágio mais avançado.` };
}

/** Derivativos CME: percentil da posição vendida líquida dos fundos alavancados como % do interesse em aberto (a operação de basis: compra ETF/spot, vende futuro). Hipótese, não validada. */
export function cmeHedge(cot: Cot | null | undefined): ExtScore | null {
  if (!cot || cot.rows.length < 20) return null;
  const sh = cot.rows.map((r) => ((r.levShort - r.levLong) / r.oi) * 100);
  const cur = sh[sh.length - 1], last = cot.rows[cot.rows.length - 1];
  const p = percentile(sh, cur);
  if (p === null) return null;
  const am = ((last.amLong - last.amShort) / last.oi) * 100;
  return { score: p, value: `Alavancados ${cur >= 0 ? "vendidos" : "comprados"} ${pct(Math.abs(cur))} do interesse em aberto; gestores ${am >= 0 ? "comprados" : "vendidos"} ${pct(Math.abs(am))}`, note: `CFTC, semana de ${br(last.date)}: fundos alavancados ${cur >= 0 ? "vendidos" : "comprados"} em ${pct(Math.abs(cur))} do interesse em aberto (percentil ${Math.round(p)}); gestores de ativos ${am >= 0 ? "comprados" : "vendidos"} em ${pct(Math.abs(am))}. Posição vendida alta indica operação de basis (hedge dos ETFs), não aposta de baixa.` };
}
