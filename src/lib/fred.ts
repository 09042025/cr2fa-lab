import { cached } from "./market";

export interface Obs { date: string; v: number }
export interface Macro { spx: Obs[]; netLiq: Obs[] }

/** CSV público do FRED (fredgraph.csv). Cabeçalho "observation_date,ID" (atual) ou "DATE,ID" (antigo); "." = sem valor. */
export function parseFredCsv(csv: string): Obs[] {
  const lines = csv.trim().split(/\r?\n/);
  if (lines.length < 2 || !/^(observation_date|date)\s*,/i.test(lines[0])) throw new Error("formato inesperado do FRED");
  const out: Obs[] = [];
  for (const l of lines.slice(1)) {
    const [d, raw] = l.split(",");
    const v = Number(raw);
    if (/^\d{4}-\d{2}-\d{2}$/.test(d) && raw && raw.trim() !== "." && Number.isFinite(v)) out.push({ date: d, v });
  }
  if (out.length < 5) throw new Error("poucas observações do FRED");
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** Última observação divulgada até `date`, supondo `lagDays` dias entre a data da observação e a publicação (sem look-ahead). */
export function asOf(s: Obs[], date: string, lagDays = 0): Obs | null {
  const lim = Date.parse(`${date}T00:00:00Z`) - lagDays * 86400000;
  let lo = 0, hi = s.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (Date.parse(`${s[m].date}T00:00:00Z`) <= lim) lo = m + 1; else hi = m; }
  return lo ? s[lo - 1] : null;
}

/** Liquidez líquida do Fed = ativos do Fed (WALCL, US$ mi) − conta do Tesouro (WTREGEN, US$ mi) − reverse repo (RRPONTSYD, US$ bi × 1000). Em US$ milhões, por data de WALCL. */
export function netLiquidity(walcl: Obs[], tga: Obs[], rrp: Obs[]): Obs[] {
  const out: Obs[] = [];
  for (const w of walcl) {
    const t = asOf(tga, w.date), r = asOf(rrp, w.date);
    if (t && r) out.push({ date: w.date, v: w.v - t.v - r.v * 1000 });
  }
  return out;
}

export const fredSeries = async (id: string) => {
  const res = await fetch(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}`, { headers: { "user-agent": "Mozilla/5.0 (compatible; NizaInvest/1.0)" }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} no FRED (${id})`);
  return parseFredCsv(await res.text());
};

/** S&P 500 (SP500) e liquidez líquida do Fed (WALCL, WTREGEN, RRPONTSYD), fonte FRED. Cache de 6 horas. */
export function getMacro() {
  return cached<Macro>("fred:macro:v1", 6 * 60 * 60, async () => {
    const [spx, walcl, tga, rrp] = await Promise.all([fredSeries("SP500"), fredSeries("WALCL"), fredSeries("WTREGEN"), fredSeries("RRPONTSYD")]);
    return { spx, netLiq: netLiquidity(walcl, tga, rrp) };
  });
}
