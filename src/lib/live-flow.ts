import { PILLAR_WEIGHTS, bandOf, clamp } from "./tendencia";

/**
 * Parte "ao vivo" do 4º pilar (roda no navegador). O tamanho da ordem é só um indicador (proxy) de quem negocia:
 * a bolsa não informa a identidade. Faixas: varejo < US$ 10 mil · intermediário US$ 10–100 mil · grande US$ 100 mil–1 mi · mega ≥ US$ 1 mi.
 */
export type BucketId = "retail" | "mid" | "large" | "mega";
export const BUCKETS: { id: BucketId; label: string; range: string; min: number }[] = [
  { id: "retail", label: "Varejo", range: "< US$ 10 mil", min: 0 },
  { id: "mid", label: "Intermediário", range: "US$ 10–100 mil", min: 1e4 },
  { id: "large", label: "Institucional / baleias", range: "US$ 100 mil–1 mi", min: 1e5 },
  { id: "mega", label: "Mega ordens", range: "≥ US$ 1 mi", min: 1e6 },
];
export const bucketOf = (usd: number): BucketId => (usd >= 1e6 ? "mega" : usd >= 1e5 ? "large" : usd >= 1e4 ? "mid" : "retail");

export interface Agg { buy: number; sell: number }
export type Buckets = Record<BucketId, Agg>;
export const emptyBuckets = (): Buckets => ({ retail: { buy: 0, sell: 0 }, mid: { buy: 0, sell: 0 }, large: { buy: 0, sell: 0 }, mega: { buy: 0, sell: 0 } });

/** aggTrade da Binance: m=true significa que o comprador era o "maker", ou seja, quem agrediu foi o VENDEDOR. */
export function classifyTrade(p: number, q: number, buyerIsMaker: boolean): { bucket: BucketId; usd: number; side: "buy" | "sell" } | null {
  const usd = p * q;
  if (!Number.isFinite(usd) || usd <= 0) return null;
  return { bucket: bucketOf(usd), usd, side: buyerIsMaker ? "sell" : "buy" };
}

/** Janela móvel por minuto. */
export class Rolling {
  private bins = new Map<number, Buckets>();
  constructor(private minutes = 60) {}
  add(tsMs: number, b: BucketId, side: "buy" | "sell", usd: number) {
    const k = Math.floor(tsMs / 60000);
    let bin = this.bins.get(k);
    if (!bin) { bin = emptyBuckets(); this.bins.set(k, bin); }
    bin[b][side] += usd;
    for (const key of this.bins.keys()) if (key < k - this.minutes) this.bins.delete(key);
  }
  sum(nowMs: number, minutes: number): Buckets {
    const k = Math.floor(nowMs / 60000), out = emptyBuckets();
    for (const [key, bin] of this.bins) if (key > k - minutes) for (const id of Object.keys(out) as BucketId[]) { out[id].buy += bin[id].buy; out[id].sell += bin[id].sell; }
    return out;
  }
  get span(): number { return this.bins.size; }
}

export const imbalance = (a: Agg): number | null => { const t = a.buy + a.sell; return t > 0 ? (a.buy - a.sell) / t : null; };

export interface LiveInputs {
  buckets: Buckets | null;       // janela de 1 h
  tradedUsd: number;             // volume na janela
  topLongShort: number | null;   // posições dos maiores traders (futuros Binance)
  globalLongShort: number | null; // contas em geral (varejo)
  takerRatio: number | null;     // compras ÷ vendas a mercado (futuros)
  fundingRate: number | null;    // taxa de financiamento (por 8 h, fração)
  premiumPct: number | null;     // Coinbase vs Binance, em %
}
export interface LiveRow { id: string; label: string; value: string | null; signal: number | null; weight: number; rule: string }
const f = (d: number) => (x: number) => x.toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d });
const sgn = (d: number) => (x: number) => `${x > 0 ? "+" : ""}${f(d)(x)}`;

export function liveScore(i: LiveInputs): { score: number | null; coverage: number; rows: LiveRow[] } {
  const rows: LiveRow[] = [];
  const row = (id: string, label: string, weight: number, rule: string, val: number | null, sig: ((x: number) => number) | null, fmt: (x: number) => string) =>
    rows.push({ id, label, weight, rule, value: val === null ? null : fmt(val), signal: val === null || !sig ? null : sig(val) });
  const b = i.buckets;
  const big = b ? imbalance({ buy: b.large.buy + b.mega.buy, sell: b.large.sell + b.mega.sell }) : null;
  const mid = b ? imbalance(b.mid) : null, ret = b ? imbalance(b.retail) : null;
  const enough = i.tradedUsd >= 5e6;
  row("big", "Ordens grandes (≥ US$ 100 mil): saldo comprador na última hora", 2, "+15% de desequilíbrio = +1; −15% = −1", enough ? big : null, (x) => clamp(x / 0.15), (x) => sgn(1)(x * 100) + "%");
  row("mid", "Ordens intermediárias: saldo comprador na última hora", 1, "+10% = +1; −10% = −1", enough ? mid : null, (x) => clamp(x / 0.1), (x) => sgn(1)(x * 100) + "%");
  row("retail", "Varejo (< US$ 10 mil): saldo comprador na última hora", 0, "informativo, não pontua", enough ? ret : null, null, (x) => sgn(1)(x * 100) + "%");
  row("top", "Maiores traders: razão comprados ÷ vendidos (posições)", 1, "1,5 = +1 (seguem comprados); 0,5 = −1", i.topLongShort, (x) => clamp((x - 1) / 0.5), f(2));
  row("global", "Contas em geral: razão comprados ÷ vendidos", 0.5, "contrário: ≥ 2,0 = −1 (multidão comprada demais); ≤ 0,5 = +1", i.globalLongShort, (x) => clamp(-(x - 1.25) / 0.75), f(2));
  row("taker", "Agressão compradora nos futuros (compras ÷ vendas a mercado)", 1, "1,15 = +1; 0,85 = −1", i.takerRatio, (x) => clamp((x - 1) / 0.15), f(2));
  row("funding", "Taxa de financiamento (8 h)", 0.5, "contrário: ≥ +0,05% = −1; ≤ −0,03% = +1", i.fundingRate === null ? null : i.fundingRate * 100, (x) => clamp(-(x - 0.01) / 0.04), (x) => sgn(4)(x) + "%");
  row("premium", "Prêmio Coinbase sobre Binance", 1, "+0,10% = +1 (compra americana); −0,10% = −1", i.premiumPct, (x) => clamp(x / 0.1), (x) => sgn(3)(x) + "%");
  let w = 0, s = 0, tot = 0;
  for (const r of rows) if (r.weight > 0) { tot += r.weight; if (r.signal !== null) { w += r.weight; s += r.weight * r.signal; } }
  const coverage = tot > 0 ? w / tot : 0;
  return { score: w > 0 && coverage >= 0.4 ? 50 + 50 * (s / w) : null, coverage, rows };
}

/** Nota do 4º pilar com o ao vivo: 70% estrutural (diário) + 30% ao vivo; se só um existir, usa o que existe. */
export function blendFlow(structural: number | null, live: number | null, liveShare = 0.3): number | null {
  if (structural !== null && live !== null) return (1 - liveShare) * structural + liveShare * live;
  return structural ?? live;
}

export interface ServerScores { chain: number | null; ta: number | null; etf: number | null; flowStructural: number | null; deriv?: number | null; macro?: number | null; quantum?: number | null; crises?: number | null }
export function liveFinal(s: ServerScores, liveScoreValue: number | null) {
  const flow = blendFlow(s.flowStructural, liveScoreValue);
  let w = 0, t = 0;
  for (const [x, wt] of [[s.chain, PILLAR_WEIGHTS.chain], [s.ta, PILLAR_WEIGHTS.ta], [s.etf, PILLAR_WEIGHTS.etf], [flow, PILLAR_WEIGHTS.flow], [s.deriv ?? null, PILLAR_WEIGHTS.deriv], [s.macro ?? null, PILLAR_WEIGHTS.macro], [s.quantum ?? null, PILLAR_WEIGHTS.quantum], [s.crises ?? null, PILLAR_WEIGHTS.crises]] as [number | null, number][]) if (x !== null) { w += wt; t += wt * x; }
  const score = w >= 0.5 - 1e-9 ? t / w : null;
  return { flow, score, band: score === null ? null : bandOf(score) };
}
