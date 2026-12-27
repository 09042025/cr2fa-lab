/**
 * Tendência Consolidada: junta quatro leituras independentes (on-chain, análise técnica, ETFs, participantes e rotação de capital) em notas de 0 a 100.
 * 50 = neutro; acima = inclinação para alta; abaixo = inclinação para baixa. Cada variável vira um sinal de −1 a +1 por regra fixa
 * (versão TENDENCIA_VERSION), sem otimização de parâmetros. É uma síntese descritiva por regras, NÃO validada por backtest e NÃO é recomendação.
 * Só usa dados conhecidos até cada data (sem look-ahead); dado ausente reduz a confiança e nunca vira zero.
 */
import { sma, type Series, type Base, computeIndicators, isAvailable } from "./onchain-calc";
import { usdMi } from "./fmt-usd";
import { type Day, percentile, sumWin, zScore, divergence, supplyPressure, realizedProxy, breadth } from "./ecci-calc";

export const TENDENCIA_VERSION = "0.5.0";
export const PILLAR_WEIGHTS = { chain: 0.18, ta: 0.12, etf: 0.13, flow: 0.17, deriv: 0.13, macro: 0.1, quantum: 0.05, crises: 0.12 } as const;
export type PillarId = "chain" | "ta" | "etf" | "flow" | "deriv" | "macro" | "quantum" | "crises";

export const BANDS: [number, string][] = [[20, "Baixa forte"], [40, "Baixa"], [60, "Neutra"], [80, "Alta"], [101, "Alta forte"]];
export const bandOf = (s: number) => BANDS.find(([m]) => s < m)![1];
export const scoreOf = (sig: number) => 50 + 50 * sig;
export const clamp = (x: number, a = -1, b = 1) => Math.min(b, Math.max(a, x));

/* ---------- séries ---------- */
export const nulls = (n: number): Series => new Array<number | null>(n).fill(null);
export const map1 = (a: Series, f: (x: number) => number | null): Series => a.map((x) => (x === null || !Number.isFinite(x) ? null : f(x)));
export const map2 = (a: Series, b: Series, f: (x: number, y: number) => number | null): Series => a.map((x, i) => { const y = b[i]; return x === null || y === null || !Number.isFinite(x) || !Number.isFinite(y) ? null : f(x, y); });

export function ema(a: Series, n: number): Series {
  const out = nulls(a.length), k = 2 / (n + 1);
  let prev: number | null = null, seed: number[] = [];
  for (let i = 0; i < a.length; i++) {
    const v = a[i];
    if (v === null) continue;
    if (prev === null) { seed.push(v); if (seed.length === n) { prev = seed.reduce((x, y) => x + y, 0) / n; out[i] = prev; } continue; }
    prev = v * k + prev * (1 - k); out[i] = prev;
  }
  return out;
}
/** RSI de Wilder. */
export function rsi(a: Series, n = 14): Series {
  const out = nulls(a.length);
  let g = 0, l = 0, cnt = 0, prev: number | null = null;
  for (let i = 0; i < a.length; i++) {
    const v = a[i]; if (v === null) continue;
    if (prev !== null) {
      const d = v - prev, up = Math.max(d, 0), dn = Math.max(-d, 0);
      if (cnt < n) { g += up; l += dn; cnt++; if (cnt === n) { g /= n; l /= n; out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l); } }
      else { g = (g * (n - 1) + up) / n; l = (l * (n - 1) + dn) / n; out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l); }
    }
    prev = v;
  }
  return out;
}
const rollMax = (a: Series, n: number): Series => a.map((_, i) => { if (i + 1 < n) return null; let m = -Infinity; for (let k = i - n + 1; k <= i; k++) { const v = a[k]; if (v === null) return null; if (v > m) m = v; } return m; });
const rollMin = (a: Series, n: number): Series => a.map((_, i) => { if (i + 1 < n) return null; let m = Infinity; for (let k = i - n + 1; k <= i; k++) { const v = a[k]; if (v === null) return null; if (v < m) m = v; } return m; });
const rollStd = (a: Series, n: number): Series => a.map((_, i) => { if (i + 1 < n) return null; let s = 0; for (let k = i - n + 1; k <= i; k++) { const v = a[k]; if (v === null) return null; s += v; } const m = s / n; let q = 0; for (let k = i - n + 1; k <= i; k++) q += ((a[k] as number) - m) ** 2; return Math.sqrt(q / (n - 1)); });
/** Variação percentual contra `lag` dias antes (fração). */
export const change = (a: Series, lag: number): Series => a.map((v, i) => { const p = i >= lag ? a[i - lag] : null; return v === null || p === null || p <= 0 ? null : v / p - 1; });
/** Posição percentual (0–1) do valor contra todo o histórico anterior, sem olhar o futuro; exige `min` observações. */
export function expandingPct(a: Series, min = 365): Series {
  const sorted: number[] = [], out = nulls(a.length);
  for (let i = 0; i < a.length; i++) {
    const v = a[i]; if (v === null || !Number.isFinite(v)) continue;
    let lo = 0, hi = sorted.length; while (lo < hi) { const m = (lo + hi) >> 1; if (sorted[m] < v) lo = m + 1; else hi = m; }
    let hi2 = lo; while (hi2 < sorted.length && sorted[hi2] === v) hi2++;
    if (sorted.length >= min) out[i] = (lo + (hi2 - lo) / 2) / sorted.length;
    sorted.splice(lo, 0, v);
  }
  return out;
}
/** Reamostra preços diários em semanas (segunda a domingo) ou meses; devolve o fechamento de cada período e o dia (índice) em que o período termina no calendário. */
export function resample(price: Series, start: number, kind: "week" | "month"): { close: Series; calEnd: number[] } {
  const close: Series = [], calEnd: number[] = [];
  let cur = -1;
  for (let i = 0; i < price.length; i++) {
    const day = start + i, d = new Date(day * 86400000);
    const key = kind === "week" ? Math.floor((day + 3) / 7) : d.getUTCFullYear() * 12 + d.getUTCMonth();
    if (key !== cur) { close.push(null); calEnd.push(kind === "week" ? key * 7 + 6 - 3 : Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0) / 86400000); cur = key; }
    if (price[i] !== null) close[close.length - 1] = price[i];
  }
  return { close, calEnd };
}
/** Leva valores por período de volta ao índice diário, usando só períodos já encerrados no calendário (sem look-ahead). */
export function spread(vals: Series, calEnd: number[], start: number, n: number): Series {
  const out = nulls(n); let k = -1;
  for (let i = 0; i < n; i++) { while (k + 1 < vals.length && calEnd[k + 1] <= start + i) k++; out[i] = k >= 0 ? vals[k] : null; }
  return out;
}

/* ---------- estrutura de variáveis ---------- */
export interface VarDef {
  id: string; label: string; group: string; weight: number; rule: string;
  raw: Series | null; sig: Series | null; fmt: (v: number) => string; note?: string;
}
export interface VarRow { id: string; label: string; group: string; weight: number; rule: string; value: string | null; prev1?: string | null; prev7?: string | null; prev30?: string | null; num?: number | null; num1?: number | null; sig1?: number | null; signal: number | null; available: boolean; note?: string }
export interface Pillar {
  id: PillarId; title: string; available: boolean; reason?: string;
  score: number | null; band: string | null; confidence: number | null; lastDate: string | null;
  vars: VarRow[]; notEvaluated: { label: string; why: string }[];
  history: { dates: string[]; score: (number | null)[] };
}

export const nf = (d: number) => (v: number) => v.toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d });
export const fRatio = nf(2), fPct = (v: number) => `${nf(1)(v * 100)}%`, fInt = nf(0), fUsd = (v: number) => `US$ ${nf(0)(v)}`;
export const v = (id: string, label: string, group: string, weight: number, rule: string, raw: Series | null, sigFn: ((x: number) => number | null) | null, fmt: (x: number) => string, note?: string): VarDef =>
  ({ id, label, group, weight, rule, raw, sig: raw && sigFn ? map1(raw, sigFn) : null, fmt, note });
export const vs = (id: string, label: string, group: string, weight: number, rule: string, raw: Series | null, sig: Series | null, fmt: (x: number) => string): VarDef => ({ id, label, group, weight, rule, raw, sig, fmt });

/** Combina variáveis em uma nota por data: média ponderada dos sinais disponíveis, renormalizada. */
export function combine(defs: VarDef[], n: number): { sig: Series; coverage: Series } {
  const sig = nulls(n), coverage = nulls(n);
  const tot = defs.filter((d) => d.weight > 0).reduce((s, d) => s + d.weight, 0);
  for (let i = 0; i < n; i++) {
    let w = 0, s = 0;
    for (const d of defs) { const x = d.sig?.[i]; if (d.weight > 0 && x !== null && x !== undefined && Number.isFinite(x)) { w += d.weight; s += d.weight * x; } }
    if (w > 0) { sig[i] = s / w; coverage[i] = w / tot; }
  }
  return { sig, coverage };
}

export function pillarFrom(id: PillarId, title: string, defs: VarDef[], dates: string[], notEvaluated: { label: string; why: string }[], minCoverage = 0.4): Pillar {
  const n = dates.length;
  const { sig, coverage } = combine(defs, n);
  // última data com cobertura mínima
  let last = n - 1; while (last >= 0 && (sig[last] === null || (coverage[last] ?? 0) < minCoverage)) last--;
  const score: Series = sig.map((s, i) => (s === null || (coverage[i] ?? 0) < minCoverage ? null : scoreOf(s)));
  /** Posição da variável N dias antes da última data (pela data, não pela posição; aceita até 5 posições antes se faltar dado). */
  const idxBack = (d: VarDef, days: number): number | null => {
    if (last < 0 || !d.raw) return null;
    const target = new Date(dates[last] + "T00:00:00Z").getTime() - days * 86400000;
    if (!Number.isFinite(target)) return null;
    let i = last; while (i > 0 && new Date(dates[i] + "T00:00:00Z").getTime() > target) i--;
    for (let k = 0; k < 6 && i - k >= 0; k++) { const x = d.raw[i - k]; if (x !== null && x !== undefined && Number.isFinite(x)) { const t = new Date(dates[i - k] + "T00:00:00Z").getTime(); return t <= target && target - t <= 6 * 86400000 ? i - k : null; } }
    return null;
  };
  const prevAt = (d: VarDef, days: number): string | null => { const i = idxBack(d, days); return i === null || !d.raw ? null : d.fmt(d.raw[i] as number); };
  const vars: VarRow[] = defs.map((d) => {
    const raw = last >= 0 ? d.raw?.[last] ?? null : null, sg = last >= 0 ? d.sig?.[last] ?? null : null;
    return { id: d.id, label: d.label, group: d.group, weight: d.weight, rule: d.rule, value: raw === null ? null : d.fmt(raw), prev1: raw === null ? null : prevAt(d, 1), prev7: raw === null ? null : prevAt(d, 7), num: raw, num1: raw === null ? null : (() => { const i = idxBack(d, 1); return i === null ? null : (d.raw?.[i] ?? null); })(), sig1: raw === null ? null : (() => { const i = idxBack(d, 1); return i === null ? null : (d.sig?.[i] ?? null); })(), prev30: raw === null ? null : prevAt(d, 30), signal: sg, available: d.weight === 0 ? raw !== null : sg !== null, note: d.note };
  });
  return {
    id, title, available: last >= 0, reason: last >= 0 ? undefined : "Dados insuficientes para calcular.",
    score: last >= 0 ? (score[last] as number) : null, band: last >= 0 ? bandOf(score[last] as number) : null,
    confidence: last >= 0 ? Math.round((coverage[last] as number) * 100) : null, lastDate: last >= 0 ? dates[last] : null,
    vars, notEvaluated, history: { dates, score },
  };
}
export const unavailablePillar = (id: PillarId, title: string, reason: string): Pillar => ({ id, title, available: false, reason, score: null, band: null, confidence: null, lastDate: null, vars: [], notEvaluated: [], history: { dates: [], score: [] } });

/* ---------- pilar 1: on-chain ---------- */
export function chainPillar(b: Base, dates: string[]): Pillar {
  const ids = ["mvrv", "mvrv_z", "nupl", "puell", "thermocap", "sth_mvrv", "lth_mvrv", "wma200", "pi_cycle", "power_law", "drawdown", "hash_ribbons", "hashrate", "pow_osc", "active_addr", "tx_count"];
  const c = computeIndicators(b, ids);
  const L = (id: string, k = 0): Series | null => c[id]?.[k] ?? null;
  const p = b.price;
  const logRatio = (r: number) => Math.log(r);
  const defs: VarDef[] = [];
  const add = (d: VarDef) => defs.push(d);
  const pushIf = (id: string, mk: (s: Series) => VarDef) => { const s = L(id); if (s) add(mk(s)); };
  pushIf("mvrv", (s) => v("mvrv", "MVRV", "Valuation do ciclo", 1, "≤1 favorável (+1), 2,25 neutro, ≥3,5 risco (−1)", s, (x) => clamp(1 - (2 * (x - 1)) / 2.5), fRatio));
  pushIf("mvrv_z", (s) => v("mvrv_z", "MVRV Z-Score", "Valuation do ciclo", 1, "0 favorável (+1), 3,5 neutro, 7 risco (−1)", s, (x) => clamp(1 - (2 * x) / 7), fRatio));
  pushIf("nupl", (s) => v("nupl", "NUPL", "Valuation do ciclo", 1, "0 favorável (+1), 0,375 neutro, 0,75 euforia (−1)", s, (x) => clamp(1 - (2 * x) / 0.75), fRatio));
  pushIf("puell", (s) => v("puell", "Puell Multiple", "Valuation do ciclo", 1, "≤0,6 favorável (+1), ≥3,5 risco (−1), linear em log", s, (x) => (x > 0 ? clamp(1 - (2 * (Math.log(x) - Math.log(0.6))) / (Math.log(3.5) - Math.log(0.6))) : null), fRatio));
  pushIf("thermocap", (s) => vs("thermocap", "Thermocap Multiple (percentil histórico)", "Valuation do ciclo", 0.5, "percentil baixo = favorável; alto = risco", s, map1(expandingPct(s), (q) => 1 - 2 * q), s2 => fRatio(s2)));
  pushIf("sth_mvrv", (s) => v("sth_mvrv", "MVRV dos detentores de curto prazo", "Detentores", 1, "preço acima do custo STH = tendência favorável; abaixo = pressão", s, (x) => clamp((x - 1) / 0.2), fRatio));
  pushIf("lth_mvrv", (s) => vs("lth_mvrv", "MVRV dos detentores de longo prazo (percentil)", "Detentores", 1, "percentil baixo = favorável; alto = risco de realização", s, map1(expandingPct(s, 180), (q) => 1 - 2 * q), fRatio));
  const wma = L("wma200");
  if (wma) add(v("wma200", "Preço ÷ média de 200 semanas", "Modelos de preço", 1, "1 favorável (+1), 2 neutro, 4 risco (−1), linear em log", map2(p, wma, (a, m) => (m > 0 ? a / m : null)), (r) => clamp(1 - (2 * logRatio(r)) / logRatio(4)), fRatio));
  const pi = L("pi_cycle", 0), pi2 = L("pi_cycle", 1);
  if (pi && pi2) add(v("pi_cycle", "Pi Cycle (MM111 ÷ 2×MM350)", "Modelos de preço", 1, "≥1 cruzou (topo histórico, −1); 0,75 neutro; ≤0,5 favorável (+1)", map2(pi, pi2, (a, m) => (m > 0 ? a / m : null)), (r) => clamp(1 - (r - 0.5) * 4), fRatio));
  const pl = L("power_law");
  if (pl) add(v("power_law", "Preço ÷ lei de potência", "Modelos de preço", 1, "0,4 favorável (+1), 1 neutro, 2,5 risco (−1), em log", map2(p, pl, (a, m) => (m > 0 ? a / m : null)), (r) => clamp(-logRatio(r) / logRatio(2.5)), fRatio));
  pushIf("drawdown", (s) => v("drawdown", "Queda desde a máxima histórica", "Modelos de preço", 0.5, "−50% ou pior favorável (+1), −30% neutro, −10% ou menos risco (−1)", s, (x) => clamp(-(x + 30) / 20), (x) => `${nf(1)(x)}%`));
  const hr = L("hash_ribbons", 0), hr2 = L("hash_ribbons", 1);
  if (hr && hr2) add(v("hash_ribbons", "Hash Ribbons (média 30 ÷ média 60 dias)", "Rede e mineração", 1, "acima de 1 = mineradores saudáveis (+); abaixo = capitulação (−)", map2(hr, hr2, (a, m) => (m > 0 ? a / m : null)), (r) => clamp((r - 1) / 0.03), nf(3)));
  pushIf("hashrate", (s) => vs("hashrate_trend", "Tendência do hash rate (90 dias)", "Rede e mineração", 0.5, "crescimento de 15% ou mais = +1; queda de 15% = −1", s, map1(change(sma(s, 30), 90), (x) => clamp(x / 0.15)), () => ""));
  pushIf("pow_osc", (s) => vs("pow_osc", "Preço ÷ custo de produção (percentil)", "Rede e mineração", 1, "percentil baixo = favorável; alto = risco", s, map1(expandingPct(s), (q) => 1 - 2 * q), fRatio));
  pushIf("active_addr", (s) => vs("active_addr", "Endereços ativos (variação 90 dias)", "Rede e mineração", 0.5, "crescimento de 20% = +1; queda de 20% = −1", s, map1(change(s, 90), (x) => clamp(x / 0.2)), fInt));
  pushIf("tx_count", (s) => vs("tx_count", "Transações (variação 90 dias)", "Rede e mineração", 0.5, "crescimento de 20% = +1; queda de 20% = −1", s, map1(change(s, 90), (x) => clamp(x / 0.2)), fInt));
  // o "valor" mostrado das variáveis de tendência é a variação, não o nível
  for (const d of defs) { if (d.id === "hashrate_trend" && d.sig) { d.raw = map1(change(sma(L("hashrate") as Series, 30), 90), (x) => x); d.fmt = fPct; } if (d.id === "active_addr" && d.sig) { d.raw = change(L("active_addr") as Series, 90); d.fmt = fPct; } if (d.id === "tx_count" && d.sig) { d.raw = change(L("tx_count") as Series, 90); d.fmt = fPct; } }
  // variáveis esperadas que ficaram sem dado de origem aparecem como indisponíveis e reduzem a confiança (nunca viram zero)
  const EXPECTED: [string, string, string, number][] = [["mvrv", "MVRV", "Valuation do ciclo", 1], ["mvrv_z", "MVRV Z-Score", "Valuation do ciclo", 1], ["nupl", "NUPL", "Valuation do ciclo", 1], ["puell", "Puell Multiple", "Valuation do ciclo", 1], ["thermocap", "Thermocap Multiple (percentil histórico)", "Valuation do ciclo", 0.5], ["sth_mvrv", "MVRV dos detentores de curto prazo", "Detentores", 1], ["lth_mvrv", "MVRV dos detentores de longo prazo (percentil)", "Detentores", 1], ["wma200", "Preço ÷ média de 200 semanas", "Modelos de preço", 1], ["pi_cycle", "Pi Cycle (MM111 ÷ 2×MM350)", "Modelos de preço", 1], ["power_law", "Preço ÷ lei de potência", "Modelos de preço", 1], ["drawdown", "Queda desde a máxima histórica", "Modelos de preço", 0.5], ["hash_ribbons", "Hash Ribbons (média 30 ÷ média 60 dias)", "Rede e mineração", 1], ["hashrate_trend", "Tendência do hash rate (90 dias)", "Rede e mineração", 0.5], ["pow_osc", "Preço ÷ custo de produção (percentil)", "Rede e mineração", 1], ["active_addr", "Endereços ativos (variação 90 dias)", "Rede e mineração", 0.5], ["tx_count", "Transações (variação 90 dias)", "Rede e mineração", 0.5]];
  for (const [id, label, group, w] of EXPECTED) if (!defs.some((d) => d.id === id)) defs.push({ id, label, group, weight: w, rule: "dado de origem indisponível agora", raw: null, sig: null, fmt: fRatio });
  const notEv = [{ label: "Preço ÷ média de 200 dias (Mayer)", why: "já contado na análise técnica" }];
  return pillarFrom("chain", "On-chain", defs, dates, notEv);
}

/* ---------- pilar 2: análise técnica (só preço de fechamento diário) ---------- */
export function taPillar(price: Series, start: number, dates: string[]): Pillar {
  const n = price.length;
  const G1 = "Tendência", G2 = "Momentum", G3 = "Sobrecompra e sobrevenda (reversão)", G0 = "Contexto (não pontua)";
  const defs: VarDef[] = [];
  const vsMa = (len: number, k: number, w: number) => { const m = sma(price, len); defs.push(v(`ma${len}`, `Preço ÷ MM${len}`, G1, w, `${k * 100}% acima = +1; ${k * 100}% abaixo = −1`, map2(price, m, (p, a) => (a > 0 ? p / a - 1 : null)), (x) => clamp(x / k), fPct)); return m; };
  vsMa(20, 0.05, 0.5); vsMa(50, 0.08, 0.75); vsMa(100, 0.12, 0.75); const m200 = vsMa(200, 0.2, 1);
  const m20 = sma(price, 20), m50 = sma(price, 50);
  defs.push(v("x50200", "MM50 ÷ MM200 (cruz de ouro / morte)", G1, 1, "15% acima = +1; 15% abaixo = −1", map2(m50, m200, (a, b) => (b > 0 ? a / b - 1 : null)), (x) => clamp(x / 0.15), fPct));
  defs.push(v("x2050", "MM20 ÷ MM50", G1, 0.5, "6% acima = +1; 6% abaixo = −1", map2(m20, m50, (a, b) => (b > 0 ? a / b - 1 : null)), (x) => clamp(x / 0.06), fPct));
  defs.push(v("slope200", "Inclinação da MM200 (30 dias)", G1, 0.75, "alta de 5% em 30 dias = +1; queda de 5% = −1", change(m200, 30), (x) => clamp(x / 0.05), fPct));
  const macdOf = (a: Series, f: number, s: number, g: number) => { const line = map2(ema(a, f), ema(a, s), (x, y) => x - y); const sigL = ema(line, g); return { line, hist: map2(line, sigL, (x, y) => x - y) }; };
  const d = macdOf(price, 12, 26, 9);
  defs.push(v("macd_d", "MACD diário (12, 26)", G1, 1, "linha ÷ preço: +4% = +1; −4% = −1", map2(d.line, price, (m, p) => (p > 0 ? m / p : null)), (x) => clamp(x / 0.04), fPct));
  const wk = resample(price, start, "week"), mo = resample(price, start, "month");
  const wmacd = macdOf(wk.close, 12, 26, 9), mmacd = macdOf(mo.close, 12, 26, 9);
  const wLine = spread(map2(wmacd.line, wk.close, (m, p) => (p > 0 ? m / p : null)), wk.calEnd, start, n);
  const mLine = spread(map2(mmacd.line, mo.close, (m, p) => (p > 0 ? m / p : null)), mo.calEnd, start, n);
  defs.push(v("macd_w", "MACD semanal (12, 26)", G1, 1, "linha ÷ preço: +8% = +1; −8% = −1", wLine, (x) => clamp(x / 0.08), fPct));
  defs.push(v("macd_m", "MACD mensal (12, 26)", G1, 0.5, "linha ÷ preço: +15% = +1; −15% = −1", mLine, (x) => clamp(x / 0.15), fPct));
  const pos = (len: number) => { const hi = rollMax(price, len), lo = rollMin(price, len); return map2(price, hi, (p, h) => p).map((_, i) => { const p = price[i], h = hi[i], l = lo[i]; return p === null || h === null || l === null || h <= l ? null : (p - l) / (h - l); }); };
  defs.push(v("don55", "Posição na faixa de 55 dias (Donchian)", G1, 0.75, "topo da faixa = +1; fundo = −1", pos(55), (x) => 2 * x - 1, fPct));
  defs.push(v("don365", "Posição na faixa de 365 dias", G1, 0.75, "topo da faixa = +1; fundo = −1", pos(365), (x) => 2 * x - 1, fPct));
  defs.push(v("hi365", "Preço ÷ máxima de 365 dias", G1, 0.5, "na máxima = +1; 25% abaixo = 0; 50% abaixo = −1", map2(price, rollMax(price, 365), (p, h) => (h > 0 ? p / h : null)), (r) => clamp(1 - (2 * (1 - r)) / 0.5), fPct));
  const rsiD = rsi(price, 14), rsiW = spread(rsi(wk.close, 14), wk.calEnd, start, n), rsiM = spread(rsi(mo.close, 14), mo.calEnd, start, n);
  const f1 = nf(1);
  defs.push(v("rsi_d", "RSI 14 diário", G2, 1, "70 = +1; 30 = −1 (leitura de momentum)", rsiD, (x) => clamp((x - 50) / 20), f1));
  defs.push(v("rsi_w", "RSI 14 semanal", G2, 1, "70 = +1; 30 = −1", rsiW, (x) => clamp((x - 50) / 20), f1));
  defs.push(v("rsi_m", "RSI 14 mensal", G2, 0.75, "70 = +1; 30 = −1", rsiM, (x) => clamp((x - 50) / 20), f1));
  defs.push(v("roc30", "Variação em 30 dias", G2, 0.75, "+25% = +1; −25% = −1", change(price, 30), (x) => clamp(x / 0.25), fPct));
  defs.push(v("roc90", "Variação em 90 dias", G2, 0.75, "+50% = +1; −50% = −1", change(price, 90), (x) => clamp(x / 0.5), fPct));
  defs.push(v("roc180", "Variação em 180 dias", G2, 0.5, "+80% = +1; −80% = −1", change(price, 180), (x) => clamp(x / 0.8), fPct));
  defs.push(v("macdh", "Histograma do MACD diário (aceleração)", G2, 0.75, "histograma ÷ preço: +1% = +1; −1% = −1", map2(d.hist, price, (h, p) => (p > 0 ? h / p : null)), (x) => clamp(x / 0.01), fPct));
  const sd20 = rollStd(price, 20), m20b = sma(price, 20);
  const pb = price.map((p, i) => { const m = m20b[i], s = sd20[i]; return p === null || m === null || s === null || s === 0 ? null : (p - (m - 2 * s)) / (4 * s); });
  defs.push(v("bb", "Bandas de Bollinger (%B, 20 dias, 2 desvios)", G3, 0.5, "acima da banda superior = −1; abaixo da inferior = +1 (reversão à média)", pb, (x) => clamp(1 - 2 * x), (x) => nf(2)(x)));
  const hiR = rollMax(rsiD, 14), loR = rollMin(rsiD, 14);
  const stoch = rsiD.map((r, i) => { const h = hiR[i], l = loR[i]; return r === null || h === null || l === null || h <= l ? null : (r - l) / (h - l); });
  defs.push(v("stochrsi", "Stochastic RSI (14)", G3, 0.5, "1 = sobrecompra (−1); 0 = sobrevenda (+1)", stoch, (x) => clamp(1 - 2 * x), (x) => nf(2)(x)));
  const logRet = price.map((p, i) => (i > 0 && p !== null && price[i - 1] !== null && (price[i - 1] as number) > 0 ? Math.log(p / (price[i - 1] as number)) : null));
  defs.push(v("vol30", "Volatilidade realizada anualizada (30 dias)", G0, 0, "informativa", rollStd(logRet, 30).map((x) => (x === null ? null : x * Math.sqrt(365))), null, fPct));
  defs.push(v("bw", "Largura das Bandas de Bollinger", G0, 0, "informativa (compressão antecede movimentos, sem direção)", map2(sd20, m20b, (s, m) => (m > 0 ? (4 * s) / m : null)), null, fPct));
  const notEv = [
    { label: "ADX / DMI", why: "exige máxima e mínima diárias; a fonte entrega só o fechamento" },
    { label: "Ichimoku", why: "exige máxima e mínima diárias" },
    { label: "ATR e canais de Keltner", why: "exigem máxima e mínima diárias" },
    { label: "OBV, VWAP e perfil de volume", why: "exigem volume negociado" },
    { label: "Suportes, resistências e Fibonacci", why: "dependem de leitura gráfica de topos e fundos; não foram automatizados" },
    { label: "Padrões de candle e figuras gráficas", why: "exigem OHLC e julgamento visual" },
  ];
  return pillarFrom("ta", "Análise técnica", defs, dates, notEv);
}

/* ---------- pilar 3: ETFs ---------- */
export function etfPillar(days: Day[], funds: string[]): Pillar {
  const n = days.length, dates = days.map((d) => d.date);
  if (n < 60) return unavailablePillar("etf", "ETFs", "Histórico de fluxos curto demais (menos de 60 pregões).");
  const nets = days.map((d) => d.net);
  const G1 = "Momentum dos fluxos", G2 = "Estrutura", G3 = "Preço × fluxo";
  const defs: VarDef[] = [];
  const pctSig = (sums: Series): Series => sums.map((x, i) => { if (x === null) return null; const hist = sums.slice(0, i + 1).filter((y): y is number => y !== null); const q = percentile(hist, x); return q === null ? null : (2 * q) / 100 - 1; });
  for (const [w, wt] of [[5, 0.5], [21, 1], [63, 1]] as const) {
    const sums: Series = nets.map((_, i) => sumWin(nets, i, w));
    defs.push(vs(`flow${w}`, `Fluxo acumulado em ${w} pregões (percentil histórico)`, G1, wt, "percentil alto = favorável; baixo = desfavorável", sums, pctSig(sums), (x) => usdMi(x)));
  }
  defs.push(v("z63", "Z-score do fluxo diário (63 pregões)", G1, 0.75, "+2 = +1; −2 = −1", nets.map((_, i) => zScore(nets, i, 63)), (x) => clamp(x / 2), nf(2)));
  const streak: Series = []; let run = 0;
  for (let i = 0; i < n; i++) { const s = nets[i] >= 0 ? 1 : -1; run = i > 0 && (nets[i - 1] >= 0 ? 1 : -1) === s ? run + s : s; streak.push(run); }
  defs.push(v("streak", "Sequência de pregões de entrada ou saída", G1, 0.5, "5 entradas seguidas = +1; 5 saídas seguidas = −1", streak, (x) => clamp(x / 5), (x) => `${nf(0)(x)}`));
  const freq: Series = nets.map((_, i) => (i + 1 < 21 ? null : nets.slice(i - 20, i + 1).filter((x) => x > 0).length / 21));
  defs.push(v("freq21", "Frequência de entradas em 21 pregões", G1, 0.75, "75% de entradas = +1; 25% = −1", freq, (x) => clamp((x - 0.5) / 0.25), fPct));
  const br: Series = days.map((d) => breadth(d)); const br21 = br.map((_, i) => (i + 1 < 21 ? null : (() => { const w = br.slice(i - 20, i + 1); return w.some((x) => x === null) ? null : (w as number[]).reduce((a, b) => a + b, 0) / 21; })()));
  const brPct: Series = br21.map((x, i) => { if (x === null) return null; const hist = br21.slice(0, i + 1).filter((y): y is number => y !== null); const q = percentile(hist, x); return q === null ? null : (2 * q) / 100 - 1; });
  defs.push(vs("breadth", "Abrangência: % de fundos com entrada (média de 21 pregões)", G2, 0.5, "percentil alto = favorável", br21, brPct, (x) => `${nf(0)(x)}%`));
  const gbtc = funds.indexOf("GBTC");
  const rp = realizedProxy(days, { fundIdx: funds.map((_, k) => k).filter((k) => k !== gbtc) });
  const mv = rp.mvrv as Series;
  defs.push(vs("mvrv_etf", "ETF MVRV Proxy parcial (percentil)", G2, 0.75, "percentil baixo (preço perto do custo dos fluxos) = favorável; alto = risco", mv, map1(expandingPct(mv, 60), (q) => 1 - 2 * q), nf(2)));
  defs.push(v("sp21", "Pressão de oferta (21 pregões)", G2, 0.75, "fluxo em BTC igual à emissão = +1; saída equivalente = −1", days.map((_, i) => supplyPressure(days, i, 21)), (x) => clamp(x), (x) => `${nf(2)(x)}x`));
  const REG: Record<string, number> = { confirm_up: 1, absorption: 0.25, distribution: -0.25, confirm_down: -1 };
  const regRaw = (w: number): Series => days.map((_, i) => { const r = divergence(days, i, w); return r ? REG[r.regime] : null; });
  const regTxt = (x: number) => (x === 1 ? "preço e fluxo em alta" : x === 0.25 ? "preço cai, fluxo sobe" : x === -0.25 ? "preço sobe, fluxo cai" : "preço e fluxo em queda");
  defs.push(v("div21", "Divergência preço × fluxo (21 pregões)", G3, 1, "alta/alta +1; cai/sobe +0,25; sobe/cai −0,25; queda/queda −1 (pesos não validados)", regRaw(21), (x) => x, regTxt));
  defs.push(v("div63", "Divergência preço × fluxo (63 pregões)", G3, 1, "idem", regRaw(63), (x) => x, regTxt));
  return pillarFrom("etf", "ETFs", defs, dates, [
    { label: "AUM e BTC mantido pelos fundos", why: "a fonte de fluxos não informa patrimônio" },
    { label: "Derivativos CME, CFTC e basis", why: "fontes ainda não integradas" },
    { label: "Calendário institucional como nota", why: "falta regra validada para virar nota" },
    { label: "Liquidez macroeconômica", why: "usada só no teste H14 do backtesting" },
  ]);
}

/* ---------- consolidação ---------- */
export interface Consolidated {
  score: number | null; band: string | null; confidence: number | null;
  agreement: "alta" | "baixa" | "dividida" | "indefinida"; note: string;
  dates: string[]; series: { chain: Series; ta: Series; etf: Series; flow: Series; deriv: Series; macro: Series; quantum: Series; crises: Series; total: Series }; price: Series;
}
const side = (s: number | null) => (s === null ? 0 : s >= 55 ? 1 : s <= 45 ? -1 : 0);

/** Junta os pilares dia a dia desde o início dos dados on-chain; pilar sem dado na data fica de fora e os pesos são redistribuídos. */
export function consolidate(chain: Pillar | null, ta: Pillar | null, etf: Pillar | null, start: number, priceDaily: Series | null, flow: Pillar | null = null, deriv: Pillar | null = null, macro: Pillar | null = null, quantum: Pillar | null = null, crises: Pillar | null = null): Consolidated {
  // série diária desde o primeiro dia com dados on-chain (início do Bitcoin); sem on-chain, cai para o período dos ETFs
  const dates = chain?.history.dates?.length ? chain.history.dates : etf?.history.dates ?? [];
  // ETFs só existem desde 2024: antes disso o peso é redistribuído entre os pilares com dado. Fim de semana/feriado usa o último pregão (até 5 dias).
  const etfBy = new Map<string, number | null>();
  if (etf?.available) etf.history.dates.forEach((d, i) => etfBy.set(d, etf.history.score[i]));
  const etfAt = (date: string): number | null => {
    if (!etfBy.size) return null;
    const t = Date.parse(`${date}T00:00:00Z`);
    for (let k = 0; k < 6; k++) { const v = etfBy.get(new Date(t - k * 86400000).toISOString().slice(0, 10)); if (v !== undefined) return v; }
    return null;
  };
  const asOf = (p: Pillar | null, date: string): number | null => {
    if (!p || !p.available) return null;
    const idx = Math.floor(Date.parse(`${date}T00:00:00Z`) / 86400000) - start;
    return idx >= 0 && idx < p.history.score.length ? p.history.score[idx] : null;
  };
  const chainS: Series = [], taS: Series = [], etfS: Series = [], flowS: Series = [], derivS: Series = [], macroS: Series = [], quantumS: Series = [], crisesS: Series = [], total: Series = [], price: Series = [];
  dates.forEach((d, i) => {
    const c = asOf(chain, d), t = asOf(ta, d), e = etfAt(d), fl = asOf(flow, d), dv = asOf(deriv, d), mc = asOf(macro, d), qt = asOf(quantum, d), cr = asOf(crises, d);
    chainS.push(c); taS.push(t); etfS.push(e); flowS.push(fl); derivS.push(dv); macroS.push(mc); quantumS.push(qt); crisesS.push(cr);
    let w = 0, s = 0;
    for (const [x, wt] of [[c, PILLAR_WEIGHTS.chain], [t, PILLAR_WEIGHTS.ta], [e, PILLAR_WEIGHTS.etf], [fl, PILLAR_WEIGHTS.flow], [dv, PILLAR_WEIGHTS.deriv], [mc, PILLAR_WEIGHTS.macro], [qt, PILLAR_WEIGHTS.quantum], [cr, PILLAR_WEIGHTS.crises]] as [number | null, number][]) if (x !== null) { w += wt; s += wt * x; }
    total.push(w >= 0.5 - 1e-9 ? s / w : null);
    const idx = Math.floor(Date.parse(`${d}T00:00:00Z`) / 86400000) - start;
    price.push(priceDaily && idx >= 0 ? priceDaily[idx] ?? null : null);
  });
  let last = total.length - 1; while (last >= 0 && total[last] === null) last--;
  const ps = [chain, ta, etf, flow, deriv, macro, quantum, crises].map((p) => (p?.available ? p.score : null));
  const sides = ps.map(side).filter((_, i) => ps[i] !== null);
  const up = sides.filter((x) => x > 0).length, down = sides.filter((x) => x < 0).length, have = ps.filter((x) => x !== null).length;
  const agreement = have < 2 ? "indefinida" : up === have ? "alta" : down === have ? "baixa" : "dividida";
  const confW = [[chain, PILLAR_WEIGHTS.chain], [ta, PILLAR_WEIGHTS.ta], [etf, PILLAR_WEIGHTS.etf], [flow, PILLAR_WEIGHTS.flow], [deriv, PILLAR_WEIGHTS.deriv], [macro, PILLAR_WEIGHTS.macro], [quantum, PILLAR_WEIGHTS.quantum], [crises, PILLAR_WEIGHTS.crises]] as [Pillar | null, number][];
  const confidence = last >= 0 ? Math.round(confW.reduce((s, [p, w]) => s + (p?.available ? w * ((p.confidence ?? 0) / 100) : 0), 0) * 100) : null;
  const note = agreement === "alta" ? "Os pilares disponíveis apontam para alta." : agreement === "baixa" ? "Os pilares disponíveis apontam para baixa." : agreement === "dividida" ? "Os pilares divergem: a nota consolidada esconde sinais opostos, leia cada pilar." : "Menos de dois pilares disponíveis.";
  return { score: last >= 0 ? (total[last] as number) : null, band: last >= 0 ? bandOf(total[last] as number) : null, confidence, agreement, note, dates, series: { chain: chainS, ta: taS, etf: etfS, flow: flowS, deriv: derivS, macro: macroS, quantum: quantumS, crises: crisesS, total }, price };
}
