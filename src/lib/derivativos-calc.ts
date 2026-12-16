import { percentile } from "./ecci-calc";
import { clamp, nf, nulls, pillarFrom, v, vs, type Pillar, type VarDef } from "./tendencia";
import type { Series } from "./onchain-calc";

/**
 * 5º pilar: derivativos (futuros alavancados e opções). Fonte: Deribit (API pública, sem custo). A Deribit é só PARTE do mercado
 * (a maior parte dos futuros está na Binance, Bybit, OKX e CME), então os números descrevem o posicionamento nela, não o mercado todo.
 * Regras por faixas fixas, sem otimização e sem backtest: é leitura descritiva, não recomendação.
 */

export interface RawFut { name: string; oi: number | null; mark: number | null; funding8h: number | null }
export interface RawOpt { name: string; oi: number; iv: number | null }
export interface Book { bids: [number, number][]; asks: [number, number][]; mark: number | null }

export interface DerivMetrics {
  at: number; spot: number | null;
  funding8h: number | null;
  oiUsd: number | null;
  basisAnn: number | null; basisDays: number | null; basisName: string | null;
  bidUsd1: number | null; askUsd1: number | null; depthRatio: number | null;
  callOi: number | null; putOi: number | null; pcr: number | null;
  skew: number | null; skewExpiry: string | null;
  termFront: number | null; termBack: number | null; term: number | null;
  gexUsd: number | null;
  maxPain: number | null; maxPainExpiry: string | null;
  gammaFlip?: number | null;
  /** Profundidade do livro do perpétuo (US$) até 0,5%, 1%, 2% e 5% do preço. */
  depthTable?: { pct: number; bid: number | null; ask: number | null }[];
  spreadBp?: number | null;
  /** Derrapagem (fração) de uma ordem a mercado de US$ 10 mi e US$ 100 mi, de venda e de compra. */
  slip?: { usd: number; sell: number | null; buy: number | null }[];
  /** Fração da profundidade de compra até 2% que uma venda de US$ 100 mi consumiria (teórico). */
  absorb100?: number | null;
}

const MONTHS: Record<string, number> = { JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11 };
const expiryMs = (d: string, m: string, y: string): number | null => (m in MONTHS ? Date.UTC(2000 + Number(y), MONTHS[m], Number(d), 8, 0, 0) : null); // vencem às 08:00 UTC

export interface Opt { name: string; expiry: number; strike: number; type: "C" | "P"; oi: number; iv: number | null }
export function parseOption(o: RawOpt): Opt | null {
  const m = /^BTC-(\d{1,2})([A-Z]{3})(\d{2})-(\d+)-([CP])$/.exec(o.name);
  if (!m) return null;
  const e = expiryMs(m[1], m[2], m[3]);
  if (e === null || !Number.isFinite(o.oi)) return null;
  return { name: o.name, expiry: e, strike: Number(m[4]), type: m[5] as "C" | "P", oi: o.oi, iv: o.iv !== null && Number.isFinite(o.iv) && o.iv > 0 ? o.iv : null };
}
export function parseFuture(f: RawFut): { name: string; expiry: number | null; oi: number | null; mark: number | null; funding8h: number | null } | null {
  if (f.name === "BTC-PERPETUAL") return { ...f, expiry: null };
  const m = /^BTC-(\d{1,2})([A-Z]{3})(\d{2})$/.exec(f.name);
  if (!m) return null;
  const e = expiryMs(m[1], m[2], m[3]);
  return e === null ? null : { ...f, expiry: e };
}
const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const DAY = 86400000;

/** Gamma de Black-Scholes (juros zero): φ(d1) / (S·σ·√T). σ em fração, T em anos. */
export function bsGamma(S: number, K: number, sigma: number, T: number): number | null {
  if (!(S > 0 && K > 0 && sigma > 0 && T > 0)) return null;
  const sd = sigma * Math.sqrt(T), d1 = (Math.log(S / K) + 0.5 * sd * sd) / sd;
  return Math.exp(-0.5 * d1 * d1) / Math.sqrt(2 * Math.PI) / (S * sd);
}

const erf = (x: number) => { const t = 1 / (1 + 0.3275911 * Math.abs(x)), y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x); return x >= 0 ? y : -y; };
const cdf = (x: number) => 0.5 * (1 + erf(x / Math.SQRT2));
/** Delta de Black-Scholes (juros zero). Call entre 0 e 1; put entre −1 e 0. */
export function bsDelta(S: number, K: number, sigma: number, T: number, type: "C" | "P"): number | null {
  if (!(S > 0 && K > 0 && sigma > 0 && T > 0)) return null;
  const sd = sigma * Math.sqrt(T), d1 = (Math.log(S / K) + 0.5 * sd * sd) / sd;
  return type === "C" ? cdf(d1) : cdf(d1) - 1;
}

/** Exposição líquida de gamma, em US$ por 1% de variação do preço. Convenção do mercado: operadores comprados em calls e vendidos em puts (SUPOSIÇÃO, não observável). */
export function netGex(opts: Opt[], S: number, nowMs: number): number | null {
  let tot = 0, used = 0;
  for (const o of opts) {
    const T = (o.expiry - nowMs) / (365 * DAY);
    if (o.iv === null || T <= 0 || o.oi <= 0) continue;
    const g = bsGamma(S, o.strike, o.iv / 100, T);
    if (g === null) continue;
    tot += (o.type === "C" ? 1 : -1) * g * o.oi * S * S * 0.01; used++;
  }
  return used >= 10 ? tot : null;
}

/** Strike em que a soma do que as opções pagariam no vencimento é mínima ("max pain"), no vencimento com mais interesse em aberto entre os próximos 45 dias. */
export function maxPain(opts: Opt[], nowMs: number): { price: number; expiry: string } | null {
  const by = new Map<number, Opt[]>();
  for (const o of opts) if (o.expiry > nowMs && o.expiry - nowMs <= 45 * DAY) by.set(o.expiry, [...(by.get(o.expiry) ?? []), o]);
  let best: { e: number; oi: number } | null = null;
  for (const [e, list] of by) { const oi = list.reduce((s, o) => s + o.oi, 0); if (!best || oi > best.oi) best = { e, oi }; }
  if (!best) return null;
  const list = by.get(best.e)!, strikes = [...new Set(list.map((o) => o.strike))].sort((a, b) => a - b);
  if (strikes.length < 5) return null;
  let min = Infinity, at = strikes[0];
  for (const P of strikes) {
    let pay = 0;
    for (const o of list) pay += o.oi * (o.type === "C" ? Math.max(0, P - o.strike) : Math.max(0, o.strike - P));
    if (pay < min) { min = pay; at = P; }
  }
  return { price: at, expiry: ymd(best.e) };
}

const nearest = <T,>(xs: T[], f: (x: T) => number, target: number): T | null => (xs.length ? xs.reduce((a, b) => (Math.abs(f(b) - target) < Math.abs(f(a) - target) ? b : a)) : null);
const daysTo = (e: number, nowMs: number) => (e - nowMs) / DAY;

/** Vencimento (entre `min` e `max` dias) mais próximo de `target` dias, entre os que têm opções com IV. */
function pickExpiry(opts: Opt[], nowMs: number, target: number, min: number, max: number): number | null {
  const es = [...new Set(opts.filter((o) => o.iv !== null).map((o) => o.expiry))].filter((e) => daysTo(e, nowMs) >= min && daysTo(e, nowMs) <= max);
  return nearest(es, (e) => daysTo(e, nowMs), target);
}
const ivAtm = (list: Opt[], S: number): number | null => {
  const a = nearest(list.filter((o) => o.iv !== null), (o) => Math.abs(o.strike - S), 0);
  return a?.iv ?? null;
};

/** Skew de 25 delta: IV da put de delta −0,25 menos IV da call de delta +0,25, no vencimento mais próximo de 30 dias. Positivo = proteção contra queda mais cara. */
export function skew(opts: Opt[], S: number, nowMs: number): { value: number; expiry: string } | null {
  const e = pickExpiry(opts, nowMs, 30, 14, 75);
  if (e === null) return null;
  const T = (e - nowMs) / (365 * DAY);
  const withDelta = (t: "C" | "P") => opts.filter((o) => o.expiry === e && o.type === t && o.iv !== null).map((o) => ({ o, d: bsDelta(S, o.strike, (o.iv as number) / 100, T, t) })).filter((x): x is { o: Opt; d: number } => x.d !== null);
  const p = nearest(withDelta("P"), (x) => x.d, -0.25), c = nearest(withDelta("C"), (x) => x.d, 0.25);
  if (!p || !c || Math.abs(p.d + 0.25) > 0.1 || Math.abs(c.d - 0.25) > 0.1) return null;
  return { value: (p.o.iv as number) - (c.o.iv as number), expiry: ymd(e) };
}

/** Preço em que o gamma líquido estimado troca de sinal ("gamma flip"), procurando entre 60% e 140% do preço atual; o cruzamento mais próximo do preço. */
export function gammaFlip(opts: Opt[], S: number, nowMs: number): number | null {
  let prev: { x: number; g: number } | null = null, best: number | null = null;
  for (let k = 0; k <= 40; k++) {
    const x = S * (0.6 + 0.02 * k), g = netGex(opts, x, nowMs);
    if (g === null) return null;
    if (prev && Math.sign(prev.g) !== Math.sign(g) && g !== 0) {
      const f = prev.x + ((x - prev.x) * Math.abs(prev.g)) / (Math.abs(prev.g) + Math.abs(g));
      if (best === null || Math.abs(f - S) < Math.abs(best - S)) best = f;
    }
    prev = { x, g };
  }
  return best;
}

/** Estrutura a termo da volatilidade: IV no dinheiro do vencimento curto (~10 dias) ÷ IV do longo (~90 dias) − 1. Positivo (backwardation) = estresse de curto prazo. */
export function termStructure(opts: Opt[], S: number, nowMs: number): { front: number; back: number; ratio: number } | null {
  const ef = pickExpiry(opts, nowMs, 10, 3, 21), eb = pickExpiry(opts, nowMs, 90, 60, 150);
  if (ef === null || eb === null) return null;
  const f = ivAtm(opts.filter((o) => o.expiry === ef), S), b = ivAtm(opts.filter((o) => o.expiry === eb), S);
  return f !== null && b !== null && b > 0 ? { front: f, back: b, ratio: f / b - 1 } : null;
}

/** Basis anualizado do futuro datado com vencimento entre 25 e 120 dias mais próximo de 60 dias: (futuro ÷ índice − 1) × 365 ÷ dias. */
export function basis(futs: ReturnType<typeof parseFuture>[], index: number, nowMs: number): { ann: number; days: number; name: string } | null {
  const c = futs.filter((f): f is NonNullable<typeof f> => f !== null && f.expiry !== null && f.mark !== null && daysTo(f.expiry, nowMs) >= 25 && daysTo(f.expiry, nowMs) <= 120);
  const f = nearest(c, (x) => daysTo(x.expiry as number, nowMs), 60);
  if (!f || !(index > 0)) return null;
  const d = daysTo(f.expiry as number, nowMs);
  return { ann: ((f.mark as number) / index - 1) * (365 / d), days: Math.round(d), name: f.name };
}

/** Profundidade do livro do perpétuo: soma em US$ de ofertas de compra e de venda até `pct` do preço. Exige que o livro cubra a faixa. */
export function depth(book: Book, pct: number): { bid: number; ask: number } | null {
  const mid = book.mark;
  if (!mid || !book.bids.length || !book.asks.length) return null;
  const lo = mid * (1 - pct), hi = mid * (1 + pct);
  const bidEdge = Math.min(...book.bids.map((b) => b[0])), askEdge = Math.max(...book.asks.map((a) => a[0]));
  if (bidEdge > lo || askEdge < hi) return null; // o livro baixado não chega até a faixa: melhor "indisponível" que subestimar
  return { bid: book.bids.filter((b) => b[0] >= lo).reduce((s, b) => s + b[1], 0), ask: book.asks.filter((a) => a[0] <= hi).reduce((s, a) => s + a[1], 0) };
}

/** Derrapagem de uma ordem a mercado de `usd` (venda consome compras; compra consome vendas): 1 − preço médio ÷ preço de referência (venda) ou preço médio ÷ referência − 1 (compra). Null se o livro não tem profundidade para a ordem. */
export function slippage(book: Book, usd: number, side: "sell" | "buy"): number | null {
  const mid = book.mark;
  if (!mid) return null;
  const lv = (side === "sell" ? [...book.bids].sort((a, b) => b[0] - a[0]) : [...book.asks].sort((a, b) => a[0] - b[0]));
  let left = usd, cost = 0, filled = 0;
  for (const [px, amt] of lv) { const take = Math.min(left, amt); cost += take * px; filled += take; left -= take; if (left <= 0) break; }
  if (left > 0 || filled <= 0) return null;
  const avg = cost / filled;
  return side === "sell" ? 1 - avg / mid : avg / mid - 1;
}
export function bookStats(book: Book) {
  const table = [0.005, 0.01, 0.02, 0.05].map((pct) => { const d = depth(book, pct); return { pct, bid: d?.bid ?? null, ask: d?.ask ?? null }; });
  const bb = Math.max(...book.bids.map((b) => b[0])), ba = Math.min(...book.asks.map((a) => a[0]));
  const spreadBp = book.mark && Number.isFinite(bb) && Number.isFinite(ba) ? ((ba - bb) / book.mark) * 1e4 : null;
  const slip = [1e7, 1e8].map((usd) => ({ usd, sell: slippage(book, usd, "sell"), buy: slippage(book, usd, "buy") }));
  const d2 = table[2].bid;
  return { table, spreadBp, slip, absorb100: d2 && d2 > 0 ? 1e8 / d2 : null };
}

export function computeMetrics(a: { futures: RawFut[]; options: RawOpt[]; spot: number | null; book: Book | null; nowMs: number }): DerivMetrics {
  const { spot, nowMs } = a;
  const futs = a.futures.map(parseFuture).filter((f) => f !== null);
  const opts = a.options.map(parseOption).filter((o): o is Opt => o !== null && o.expiry > nowMs);
  const perp = futs.find((f) => f?.name === "BTC-PERPETUAL");
  const oiUsd = futs.length ? futs.reduce((s, f) => s + (f?.oi ?? 0), 0) : null;
  const bs = spot ? basis(futs, spot, nowMs) : null;
  const dp = a.book ? depth(a.book, 0.01) : null;
  const bk = a.book && a.book.bids.length && a.book.asks.length ? bookStats(a.book) : null;
  const call = opts.filter((o) => o.type === "C").reduce((s, o) => s + o.oi, 0), put = opts.filter((o) => o.type === "P").reduce((s, o) => s + o.oi, 0);
  const sk = spot ? skew(opts, spot, nowMs) : null, ts = spot ? termStructure(opts, spot, nowMs) : null, mp = maxPain(opts, nowMs);
  return {
    at: nowMs, spot,
    funding8h: perp?.funding8h ?? null,
    oiUsd: oiUsd && oiUsd > 0 ? oiUsd : null,
    basisAnn: bs?.ann ?? null, basisDays: bs?.days ?? null, basisName: bs?.name ?? null,
    bidUsd1: dp?.bid ?? null, askUsd1: dp?.ask ?? null, depthRatio: dp && dp.ask > 0 ? dp.bid / dp.ask : null,
    callOi: opts.length ? call : null, putOi: opts.length ? put : null, pcr: opts.length && call > 0 ? put / call : null,
    skew: sk?.value ?? null, skewExpiry: sk?.expiry ?? null,
    termFront: ts?.front ?? null, termBack: ts?.back ?? null, term: ts?.ratio ?? null,
    gexUsd: spot ? netGex(opts, spot, nowMs) : null,
    maxPain: mp?.price ?? null, maxPainExpiry: mp?.expiry ?? null,
    gammaFlip: spot ? gammaFlip(opts, spot, nowMs) : null,
    depthTable: bk?.table, spreadBp: bk?.spreadBp ?? null, slip: bk?.slip, absorb100: bk?.absorb100 ?? null,
  };
}

/* ---------- sinais ---------- */
/** Interpolação linear por pontos [x, sinal]; fora da faixa, vale o ponto da ponta. */
export function interp(pts: [number, number][], x: number): number {
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) if (x <= pts[i][0]) { const [x0, y0] = pts[i - 1], [x1, y1] = pts[i]; return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0); }
  return pts[pts.length - 1][1];
}
export const SIG = {
  /** Contrário: taxa de financiamento alta = posições compradas lotadas; negativa = vendidas lotadas. x em fração por 8 h. */
  funding: (x: number) => clamp(-(x * 100 - 0.01) / 0.04),
  /** Basis anualizado: negativo = estresse; 8% a 12% = demanda saudável; acima de 25% = superaquecimento. */
  basis: (x: number) => interp([[-0.05, -1], [0, -0.6], [0.04, -0.2], [0.08, 0.4], [0.12, 0.3], [0.2, -0.1], [0.3, -0.6], [0.45, -1]], x),
  depth: (r: number) => clamp((r - 1) / 0.6),
  pcr: (p: number) => interp([[0.3, -0.4], [0.5, 0.1], [0.7, 0.4], [0.9, 0], [1.1, -0.5], [1.4, -1]], p),
  skew: (s: number) => interp([[-5, 0.5], [0, 0.2], [4, -0.2], [8, -0.7], [14, -1]], s),
  dvolPct: (p: number) => interp([[0, 0.3], [30, 0.2], [60, -0.1], [85, -0.5], [100, -0.8]], p),
  term: (r: number) => interp([[-0.3, 0.4], [-0.05, 0.2], [0.05, -0.2], [0.2, -0.8], [0.4, -1]], r),
  vrp: (pts: number) => interp([[-15, 0.3], [0, 0.1], [8, -0.1], [20, -0.5]], pts),
  gex: (usd: number) => clamp(usd / 1e6 / 400) * 0.6,
  /** Interesse em aberto × preço em 7 dias. */
  oiPrice: (oi: number, px: number): number => {
    const T = 0.03;
    if (oi > T && px > T) return 0.5;   // alavancagem entrando a favor da alta
    if (oi > T && px < -T) return -0.8; // alavancagem entrando contra a queda: pressão vendedora
    if (oi < -T && px < -T) return 0.1; // limpeza de posições alavancadas
    return 0;
  },
};

const pctf = (d: number) => (x: number) => `${x >= 0 ? "+" : "−"}${nf(d)(Math.abs(x))}%`;
const usdMi = (x: number) => `US$ ${nf(0)(x / 1e6)} mi`;
const usdBi = (x: number) => `US$ ${nf(2)(x / 1e9)} bi`;

export interface DerivInput {
  start: number; n: number; dates: string[];
  /** Métricas guardadas por dia (inclui hoje). */
  hist: Map<number, DerivMetrics>;
  fundingDaily: [number, number][]; dvolDaily: [number, number][];
  price: Series;
  liq: { longUsd: number; shortUsd: number } | null;
  cme: { score: number | null; value: string } | null;
}

const fieldSeries = (hist: Map<number, DerivMetrics>, start: number, n: number, f: (m: DerivMetrics) => number | null): Series => {
  const out = nulls(n);
  for (const [d, m] of [...hist].sort((a, b) => a[0] - b[0])) { const i = Math.min(d - start, n - 1); if (i >= 0) out[i] = f(m) ?? null; } // dias depois do último dado on-chain valem no último ponto
  return out;
};
const overlay = (a: [number, number][], start: number, n: number, over: Series): Series => {
  const out = nulls(n);
  for (const [d, x] of [...a].sort((p, q) => p[0] - q[0])) { const i = Math.min(d - start, n - 1); if (i >= 0 && Number.isFinite(x)) out[i] = x; }
  return out.map((x, i) => over[i] ?? x);
};
/** Percentil de cada dia entre os valores dos 365 dias anteriores já conhecidos (sem olhar o futuro). */
export function rollingPercentile(s: Series, win = 365): Series {
  return s.map((x, i) => {
    if (x === null) return null;
    const h: number[] = [];
    for (let k = Math.max(0, i - win); k < i; k++) { const y = s[k]; if (y !== null) h.push(y); }
    return percentile(h, x);
  });
}

const atLast = (n: number, x: number): Series => { const o = nulls(n); o[n - 1] = x; return o; };

export function derivPillar(inp: DerivInput): Pillar {
  const { start, n } = inp;
  const defs: VarDef[] = [];
  const GF = "Futuros alavancados", GO = "Opções";
  const f = (g: (m: DerivMetrics) => number | null) => fieldSeries(inp.hist, start, n, g);

  const funding = overlay(inp.fundingDaily, start, n, f((m) => m.funding8h));
  defs.push(v("funding", "Taxa de financiamento do perpétuo (8 h)", GF, 1, "contrário: ≥ +0,05% = −1 (compradores lotados); ≤ −0,03% = +1", funding, SIG.funding, (x) => `${x >= 0 ? "+" : "−"}${nf(4)(Math.abs(x) * 100)}%`));
  defs.push(v("basis", "Basis anualizado do futuro de ~60 dias", GF, 1, "8% a 12% ao ano = saudável (+); negativo = estresse (−1); acima de 25% = superaquecido (−)", f((m) => m.basisAnn), SIG.basis, (x) => pctf(1)(x * 100)));
  const oi = f((m) => m.oiUsd);
  const oiCh = oi.map((x, i) => (x !== null && i >= 7 && oi[i - 7] !== null && (oi[i - 7] as number) > 0 ? x / (oi[i - 7] as number) - 1 : null));
  const pxCh = inp.price.map((x, i) => (x !== null && i >= 7 && inp.price[i - 7] ? x / (inp.price[i - 7] as number) - 1 : null));
  const oiSig = oiCh.map((c, i) => (c === null || pxCh[i] === null ? null : SIG.oiPrice(c, pxCh[i] as number)));
  defs.push(vs("oi_price", "Interesse em aberto × preço (7 dias)", GF, 1, "OI e preço subindo = +0,5; OI subindo com preço caindo = −0,8; limpeza (ambos caindo) = +0,1. Precisa de 7 dias de histórico guardado", oiCh, oiSig, (x) => `OI ${pctf(1)(x * 100)}`));
  const ratio = f((m) => m.depthRatio);
  defs.push(v("depth", "Profundidade do livro do perpétuo: compra ÷ venda (±1%)", GF, 0.5, "mais ofertas de compra que de venda = favorável (1,6 = +1)", ratio, SIG.depth, (x) => nf(2)(x)));
  defs.push(v("oi_usd", "Interesse em aberto nos futuros da Deribit", GF, 0, "informativo (é só uma parte do mercado)", oi, null, usdBi));
  if (inp.liq) defs.push({ id: "liq", label: "Liquidações em 24 h (compradores / vendedores)", group: GF, weight: 0, rule: "informativo; fonte Coinalyze", raw: atLast(n, inp.liq.longUsd), sig: null, fmt: () => `${usdMi(inp.liq!.longUsd)} / ${usdMi(inp.liq!.shortUsd)}` });
  if (inp.cme?.score !== null && inp.cme) defs.push({ id: "cme", label: "CME: fundos alavancados vendidos (percentil)", group: GF, weight: 0, rule: "informativo: costuma ser a operação de basis dos ETFs, não aposta de baixa", raw: atLast(n, inp.cme.score as number), sig: null, fmt: () => inp.cme!.value });

  defs.push(v("pcr", "Put/call (interesse em aberto)", GO, 1, "0,5 a 0,9 = neutro a favorável; acima de 1,1 = proteção pesada (−); abaixo de 0,3 = complacência (−)", f((m) => m.pcr), SIG.pcr, (x) => nf(2)(x)));
  defs.push(v("skew", "Skew de 25 delta: IV da put − IV da call (~30 dias)", GO, 1, "positivo alto = proteção contra queda cara (8 pontos = −0,7)", f((m) => m.skew), SIG.skew, (x) => `${x >= 0 ? "+" : "−"}${nf(1)(Math.abs(x))} pts`));
  const dvol = overlay(inp.dvolDaily, start, n, nulls(n));
  const dvPct = rollingPercentile(dvol);
  defs.push(vs("dvol", "Volatilidade implícita (DVOL) e seu percentil em 1 ano", GO, 1, "percentil alto = estresse (−); percentil baixo = calmaria (+ leve)", dvol, dvPct.map((p) => (p === null ? null : SIG.dvolPct(p))), (x) => nf(1)(x)));
  defs.push(v("term", "Estrutura a termo: IV de ~10 dias ÷ IV de ~90 dias − 1", GO, 0.5, "curto acima do longo = estresse (20% = −0,8); curva normal = + leve", f((m) => m.term), SIG.term, (x) => pctf(1)(x * 100)));
  defs.push(v("gex", "Gamma líquido estimado (US$ por 1% de variação)", GO, 0.5, "estimativa com suposição sobre quem está comprado; positivo = amortece movimentos, negativo = amplifica", f((m) => m.gexUsd), SIG.gex, (x) => `${x >= 0 ? "+" : "−"}${usdMi(Math.abs(x))}`));
  // Prêmio de risco de volatilidade: volatilidade implícita (DVOL) menos a realizada em 30 dias (anualizada, em pontos)
  const rv = inp.price.map((_, i) => { if (i < 30) return null; const r: number[] = []; for (let k = i - 29; k <= i; k++) { const a = inp.price[k], b = inp.price[k - 1]; if (a === null || b === null || a <= 0 || b <= 0) return null; r.push(Math.log(a / b)); } const m = r.reduce((x, y) => x + y, 0) / r.length; return Math.sqrt(r.reduce((x, y) => x + (y - m) ** 2, 0) / (r.length - 1)) * Math.sqrt(365) * 100; });
  const vrpS = dvol.map((x, i) => (x !== null && rv[i] !== null ? x - (rv[i] as number) : null));
  defs.push(vs("vrp", "Prêmio de risco de volatilidade: DVOL − volatilidade realizada de 30 dias", GO, 0.5, "implícita muito acima da realizada = medo precificado (20 pontos = −0,5); abaixo = complacência (+ leve)", vrpS, vrpS.map((x) => (x === null ? null : SIG.vrp(x))), (x) => `${x >= 0 ? "+" : "−"}${nf(1)(Math.abs(x))} pts`));
  defs.push(v("gflip", "Gamma flip estimado (preço em que o gamma líquido troca de sinal)", GO, 0, "informativo: abaixo dele, o gamma negativo tende a amplificar movimentos", f((m) => m.gammaFlip ?? null), null, (x) => `US$ ${nf(0)(x)}`));
  const slipS = f((m) => m.slip?.find((x) => x.usd === 1e8)?.sell ?? null);
  defs.push(v("slip100", "Venda a mercado de US$ 100 mi no perpétuo: derrapagem", GF, 0, "informativo: quanto o preço médio de execução fica abaixo do preço de referência", slipS, null, (x) => `${nf(2)(x * 100)}%`));
  const abs = f((m) => m.absorb100 ?? null);
  defs.push(v("absorb100", "Venda de US$ 100 mi: parte da profundidade de compra até 2% que seria consumida", GF, 0, "informativo, teórico: ordens podem ser canceladas ou repostas", abs, null, (x) => `${nf(0)(x * 100)}%`));
  defs.push(v("maxpain", "Max pain do vencimento mais carregado (próximos 45 dias)", GO, 0, "informativo", f((m) => m.maxPain), null, (x) => `US$ ${nf(0)(x)}`));

  const notEv = [
    { label: "Funding, interesse em aberto e liquidações da Binance, Bybit, OKX e CME", why: "a Binance bloqueia servidores dos EUA e as demais exigem cadastro; a Deribit é só parte do mercado. Funding e long/short da Binance entram ao vivo no 4º pilar" },
    { label: "Mapa de liquidação por faixa de preço", why: "só em serviço pago (Coinglass); a página de futuros tem os links" },
    { label: "Opções de IBIT e opções da CME", why: "sem fonte gratuita consolidada" },
    { label: "Gamma por operador", why: "ninguém publica quem está comprado ou vendido; o gamma mostrado é estimativa com a convenção de mercado" },
  ];
  return pillarFrom("deriv", "Derivativos: futuros e opções", defs, inp.dates, notEv, 0.4);
}
