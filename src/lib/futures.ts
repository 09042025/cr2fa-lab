import { getSetting } from "./settings";
import { cached, fetchJson } from "./market";

export interface LiqPoint { t: number; longUsd: number; shortUsd: number }
export type LiqInterval = "daily" | "1hour";

const BASE = "https://api.coinalyze.net/v1";

/** Chave da Coinalyze: variável de ambiente ou, se ela não chegar ao servidor, a cadastrada pelo admin no banco. */
const coinalyzeKey = () => process.env.COINALYZE_API_KEY?.trim() || getSetting("coinalyze_api_key") || "";
export const futuresEnabled = () => Boolean(coinalyzeKey());

const authHeaders = (): Record<string, string> => ({ api_key: coinalyzeKey() });

interface Market { symbol: string; exchange?: string; base_asset?: string; quote_asset?: string; is_perpetual?: boolean }

/** Contratos perpétuos do ativo nas principais corretoras (até 12), pela lista da Coinalyze. */
function perpSymbols(markets: Market[], base: string): string[] {
  return markets
    .filter((m) => m.is_perpetual !== false && m.base_asset === base && ["USDT", "USDC", "USD"].includes(m.quote_asset ?? ""))
    .map((m) => m.symbol)
    .filter((s) => typeof s === "string" && /^[A-Za-z0-9_.-]+$/.test(s))
    .slice(0, 12);
}

/** Soma por data (varias corretoras) e ordena. */
export function sumLiquidations(histories: { history?: { t: number; l?: number; s?: number }[] }[]): LiqPoint[] {
  const by = new Map<number, LiqPoint>();
  for (const h of histories) {
    for (const p of h.history ?? []) {
      if (!Number.isFinite(p.t)) continue;
      const cur = by.get(p.t) ?? { t: p.t, longUsd: 0, shortUsd: 0 };
      cur.longUsd += Number.isFinite(p.l) ? (p.l as number) : 0;
      cur.shortUsd += Number.isFinite(p.s) ? (p.s as number) : 0;
      by.set(p.t, cur);
    }
  }
  return [...by.values()].sort((a, b) => a.t - b.t);
}

/** Liquidações de futuros (longs e shorts, em US$) somadas nas principais corretoras. Exige COINALYZE_API_KEY (gratuita). */
export function getLiquidations(base: "BTC" | "ETH", interval: LiqInterval) {
  const days = interval === "daily" ? 90 : 2;
  return cached<LiqPoint[]>(`coinalyze:liq:${base}:${interval}:v1`, interval === "daily" ? 30 * 60 : 5 * 60, async () => {
    if (!futuresEnabled()) throw new Error("falta a chave COINALYZE_API_KEY");
    const markets = await cached<Market[]>("coinalyze:markets:v1", 24 * 3600, () => fetchJson<Market[]>(`${BASE}/future-markets`, { headers: authHeaders() }, 25000));
    if (!markets.data) throw new Error(markets.error || "lista de mercados indisponível");
    const symbols = perpSymbols(markets.data, base);
    if (symbols.length === 0) throw new Error("nenhum contrato encontrado");
    const to = Math.floor(Date.now() / 1000);
    const from = to - days * 86400;
    const url = `${BASE}/liquidation-history?symbols=${encodeURIComponent(symbols.join(","))}&interval=${interval}&from=${from}&to=${to}&convert_to_usd=true`;
    const res = await fetchJson<{ history?: { t: number; l?: number; s?: number }[] }[]>(url, { headers: authHeaders() }, 30000);
    const out = sumLiquidations(res);
    if (out.length < 2) throw new Error("sem dados de liquidação");
    return out;
  });
}

// ---------- Painel de liquidações e posições abertas (24 h / 7 d / 30 d / 1 ano) ----------
export type PeriodKey = "24h" | "7d" | "30d" | "1y";
export interface OiPoint { t: number; total: number; long: number | null; short: number | null; coverage: number }
export interface LiqPeriod {
  key: PeriodKey; label: string; days: number;
  liqLong: number | null; liqShort: number | null; liqDays: number;
  oiStart: { long: number | null; short: number | null; total: number } | null;
}
export interface LiqPanel {
  periods: LiqPeriod[];
  oiNow: { total: number; long: number | null; short: number | null; coverage: number; at: number } | null;
  notes: string[];
}
type Hist<T> = { symbol?: string; history?: T[] }[];

/** Posição aberta por dia: soma o interesse em aberto (US$) das corretoras e reparte entre compradores e vendedores
 *  pela proporção de contas compradas/vendidas (só onde a Coinalyze informa esse dado). É uma ESTIMATIVA, não valor nocional exato. */
export function oiSeries(oi: Hist<{ t: number; c?: number }>, ls: Hist<{ t: number; r?: number; l?: number; s?: number }>): OiPoint[] {
  const share = new Map<string, Map<number, number>>();
  for (const h of ls) {
    if (!h.symbol) continue;
    const m = new Map<number, number>();
    for (const p of h.history ?? []) {
      let sh: number | null = null;
      if (Number.isFinite(p.l) && Number.isFinite(p.s) && (p.l as number) + (p.s as number) > 0) sh = (p.l as number) / ((p.l as number) + (p.s as number));
      else if (Number.isFinite(p.r) && (p.r as number) > 0) sh = (p.r as number) / (1 + (p.r as number));
      if (sh !== null && Number.isFinite(p.t)) m.set(p.t, sh);
    }
    share.set(h.symbol, m);
  }
  const days = new Map<number, { total: number; covered: number; coveredLong: number }>();
  for (const h of oi) {
    for (const p of h.history ?? []) {
      if (!Number.isFinite(p.t) || !Number.isFinite(p.c) || (p.c as number) < 0) continue;
      const d = days.get(p.t) ?? { total: 0, covered: 0, coveredLong: 0 };
      d.total += p.c as number;
      const sh = h.symbol ? share.get(h.symbol)?.get(p.t) : undefined;
      if (sh !== undefined) { d.covered += p.c as number; d.coveredLong += (p.c as number) * sh; }
      days.set(p.t, d);
    }
  }
  return [...days.entries()].sort((a, b) => a[0] - b[0]).map(([t, d]) => {
    const cov = d.total > 0 ? d.covered / d.total : 0;
    // a proporção medida na parte coberta é aplicada ao total; sem cobertura mínima (30%) não se estima
    const lg = d.covered > 0 && cov >= 0.3 ? d.total * (d.coveredLong / d.covered) : null;
    return { t, total: d.total, long: lg, short: lg === null ? null : d.total - lg, coverage: cov };
  });
}

const PERIODS: { key: PeriodKey; label: string; days: number }[] = [
  { key: "24h", label: "24 horas", days: 1 }, { key: "7d", label: "7 dias", days: 7 }, { key: "30d", label: "30 dias", days: 30 }, { key: "1y", label: "1 ano", days: 365 },
];

/** Monta o painel: liquidações somadas por período e posição aberta agora × no começo do período. */
export function buildLiqPanel(hourly: LiqPoint[], daily: LiqPoint[], oi: OiPoint[]): LiqPanel {
  const notes: string[] = [];
  const periods: LiqPeriod[] = PERIODS.map((p) => {
    let pts: LiqPoint[];
    if (p.key === "24h") pts = hourly.slice(-24);
    else if (daily.length) { const lastT = daily[daily.length - 1].t; pts = daily.filter((x) => x.t > lastT - p.days * 86400); } else pts = [];
    const sum = pts.length ? { l: pts.reduce((a, x) => a + x.longUsd, 0), s: pts.reduce((a, x) => a + x.shortUsd, 0) } : null;
    let oiStart: LiqPeriod["oiStart"] = null;
    if (oi.length) {
      const target = oi[oi.length - 1].t - p.days * 86400;
      const c = oi.reduce((b, x) => (Math.abs(x.t - target) < Math.abs(b.t - target) ? x : b), oi[0]);
      if (Math.abs(c.t - target) <= 2 * 86400 && c !== oi[oi.length - 1]) oiStart = { long: c.long, short: c.short, total: c.total };
    }
    return { key: p.key, label: p.label, days: p.days, liqLong: sum ? sum.l : null, liqShort: sum ? sum.s : null, liqDays: pts.length, oiStart };
  });
  const last = oi.length ? oi[oi.length - 1] : null;
  const oiNow = last ? { total: last.total, long: last.long, short: last.short, coverage: last.coverage, at: last.t } : null;
  if (oiNow && oiNow.long === null) notes.push("A divisão entre posições compradas e vendidas em aberto não está disponível agora (a Coinalyze não informou a proporção de contas).");
  return { periods, oiNow, notes };
}

/** Painel de liquidações (e posições abertas) do BTC. Exige a chave gratuita da Coinalyze. */
export function getLiqPanel(base: "BTC" | "ETH" = "BTC") {
  return cached<LiqPanel>(`coinalyze:panel:${base}:v1`, 15 * 60, async () => {
    if (!futuresEnabled()) throw new Error("falta a chave COINALYZE_API_KEY");
    const [h, d] = await Promise.all([getLiquidations(base, "1hour"), fetchLiqDays(base, 365)]);
    if (!h.data && !d.data) throw new Error(h.error || d.error || "sem dados de liquidação");
    const markets = await cached<Market[]>("coinalyze:markets:v1", 24 * 3600, () => fetchJson<Market[]>(`${BASE}/future-markets`, { headers: authHeaders() }, 25000));
    let oi: OiPoint[] = [];
    const notes: string[] = [];
    if (markets.data) {
      const symbols = perpSymbols(markets.data, base);
      const to = Math.floor(Date.now() / 1000), from = to - 372 * 86400;
      const q = `symbols=${encodeURIComponent(symbols.join(","))}&interval=daily&from=${from}&to=${to}`;
      try {
        const oiH = await fetchJson<Hist<{ t: number; c?: number }>>(`${BASE}/open-interest-history?${q}&convert_to_usd=true`, { headers: authHeaders() }, 30000);
        let lsH: Hist<{ t: number; r?: number; l?: number; s?: number }> = [];
        try { lsH = await fetchJson<typeof lsH>(`${BASE}/long-short-ratio-history?${q}`, { headers: authHeaders() }, 30000); } catch (e) { notes.push(`Proporção de compradores e vendedores indisponível (${e instanceof Error ? e.message : "erro"}).`); }
        oi = oiSeries(oiH, lsH);
      } catch (e) { notes.push(`Interesse em aberto indisponível (${e instanceof Error ? e.message : "erro"}).`); }
    } else notes.push("Lista de contratos da Coinalyze indisponível.");
    const panel = buildLiqPanel(h.data ?? [], d.data ?? [], oi);
    if (!h.data) notes.push("Liquidações por hora indisponíveis: o período de 24 horas não é exibido.");
    if (!d.data) notes.push("Liquidações diárias indisponíveis: 7 dias, 30 dias e 1 ano não são exibidos.");
    panel.notes.push(...notes);
    return panel;
  });
}

function fetchLiqDays(base: "BTC" | "ETH", days: number) {
  return cached<LiqPoint[]>(`coinalyze:liq:${base}:daily${days}:v1`, 30 * 60, async () => {
    if (!futuresEnabled()) throw new Error("falta a chave COINALYZE_API_KEY");
    const markets = await cached<Market[]>("coinalyze:markets:v1", 24 * 3600, () => fetchJson<Market[]>(`${BASE}/future-markets`, { headers: authHeaders() }, 25000));
    if (!markets.data) throw new Error(markets.error || "lista de mercados indisponível");
    const symbols = perpSymbols(markets.data, base);
    if (symbols.length === 0) throw new Error("nenhum contrato encontrado");
    const to = Math.floor(Date.now() / 1000);
    const url = `${BASE}/liquidation-history?symbols=${encodeURIComponent(symbols.join(","))}&interval=daily&from=${to - (days + 2) * 86400}&to=${to}&convert_to_usd=true`;
    const out = sumLiquidations(await fetchJson<{ history?: { t: number; l?: number; s?: number }[] }[]>(url, { headers: authHeaders() }, 30000));
    if (out.length < 2) throw new Error("sem dados de liquidação");
    return out;
  });
}
