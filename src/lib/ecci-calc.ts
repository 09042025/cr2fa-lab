/**
 * ECCI — ETF Capital Cycle Index (NIZA INVEST RESEARCH).
 * Motor de cálculo puro (sem rede e sem banco), versão da metodologia em ECCI_VERSION.
 * Entrada: fluxos diários por fundo (US$ milhões, Farside) e preço diário do BTC (US$).
 * Tudo que depende de dado que não temos (AUM, BTC mantido, 13F, CME, macro) fica "indisponível", nunca simulado.
 */
import type { EtfFlows } from "./etf";

export const ECCI_VERSION = "0.1.0-parcial";
export const ECCI_START = "2024-01-11"; // início dos ETFs spot de Bitcoin dos EUA

export const ISSUER: Record<string, string> = {
  IBIT: "BlackRock", FBTC: "Fidelity", BITB: "Bitwise", ARKB: "ARK/21Shares", BTCO: "Invesco Galaxy", EZBC: "Franklin",
  BRRR: "CoinShares", HODL: "VanEck", BTCW: "WisdomTree", GBTC: "Grayscale", BTC: "Grayscale (Mini)",
};
export const issuerOf = (t: string) => ISSUER[t] ?? "Outro";

export interface Day {
  date: string;            // YYYY-MM-DD (pregão em Nova York)
  net: number;             // fluxo líquido consolidado, US$ milhões
  byFund: (number | null)[];
  price: number | null;    // fechamento diário do BTC (UTC), US$
  ret: number | null;      // retorno desde o pregão anterior
  btcEq: number | null;    // fluxo equivalente em BTC
  issuance: number;        // BTC emitidos nos dias corridos desde o pregão anterior
}

/** Emissão diária de BTC: 900 até o halving de 20/04/2024, 450 depois, 225 depois do próximo (estimado para abril de 2028). */
export const HALVINGS = ["2024-04-20", "2028-04-17"] as const;
export function dailyIssuance(date: string): number {
  if (date < HALVINGS[0]) return 900;
  if (date < HALVINGS[1]) return 450;
  return 225;
}
const DAY = 86400000;
const toMs = (d: string) => Date.parse(`${d}T00:00:00Z`);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/** Soma da emissão nos dias corridos depois de `prev` até `end` (inclusive). Segunda-feira cobre o fim de semana. */
export function issuanceBetween(prev: string | null, end: string): number {
  const e = toMs(end);
  const s = prev ? toMs(prev) + DAY : e;
  let tot = 0;
  for (let t = s; t <= e; t += DAY) tot += dailyIssuance(iso(t));
  return tot;
}

/** Monta a série diária. Linhas sem total (feriado/sem dado) ficam de fora: não se inventa fluxo. */
export function buildDaily(flows: EtfFlows, priceOf: (date: string) => number | null): Day[] {
  // Linhas em que nenhum fundo informou valor (feriados e dias sem pregão, que a fonte mostra com total 0,0) ficam de fora: não se inventa fluxo.
  const rows = flows.rows.filter((r) => r.total !== null && r.date >= ECCI_START && r.flows.some((f) => f !== null)).sort((a, b) => a.date.localeCompare(b.date));
  const out: Day[] = [];
  let prevPrice: number | null = null;
  let prevDate: string | null = null;
  for (const r of rows) {
    const price = priceOf(r.date);
    out.push({
      date: r.date, net: r.total as number, byFund: r.flows, price,
      ret: price !== null && prevPrice !== null && prevPrice > 0 ? price / prevPrice - 1 : null,
      btcEq: price !== null && price > 0 ? ((r.total as number) * 1e6) / price : null,
      issuance: issuanceBetween(prevDate, r.date),
    });
    if (price !== null) prevPrice = price;
    prevDate = r.date;
  }
  return out;
}

/* ---------- estatística básica ---------- */
export const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
export function sd(a: number[]): number {
  if (a.length < 2) return NaN;
  const m = mean(a);
  return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1));
}
export function median(a: number[]): number {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y);
  const h = s.length >> 1;
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
}
/** Posição percentual (0–100) de x entre os valores de `hist` (inclui empates pela metade). */
export function percentile(hist: number[], x: number): number | null {
  if (hist.length < 20 || !Number.isFinite(x)) return null;
  let lo = 0, eq = 0;
  for (const v of hist) { if (v < x) lo++; else if (v === x) eq++; }
  return ((lo + eq / 2) / hist.length) * 100;
}
export const clamp = (x: number, a = 0, b = 100) => Math.min(b, Math.max(a, x));

/** Soma dos últimos n pregões terminando em i (inclusive). Exige a janela inteira. */
export function sumWin(v: (number | null)[], i: number, n: number): number | null {
  if (i + 1 < n) return null;
  let s = 0;
  for (let k = i - n + 1; k <= i; k++) { const x = v[k]; if (x === null || x === undefined) return null; s += x; }
  return s;
}

/** Z-score do valor em i contra a janela de n observações que termina em i (só dados até a data). */
export function zScore(v: (number | null)[], i: number, n: number): number | null {
  if (i + 1 < n) return null;
  const w: number[] = [];
  for (let k = i - n + 1; k <= i; k++) { const x = v[k]; if (x === null || x === undefined) return null; w.push(x); }
  const s = sd(w);
  return s > 0 ? ((w[w.length - 1] - mean(w)) / s) : null;
}
/** Versão robusta: mediana e MAD (0,6745 · (x − mediana) / MAD). */
export function robustZ(v: (number | null)[], i: number, n: number): number | null {
  if (i + 1 < n) return null;
  const w: number[] = [];
  for (let k = i - n + 1; k <= i; k++) { const x = v[k]; if (x === null || x === undefined) return null; w.push(x); }
  const m = median(w);
  const mad = median(w.map((x) => Math.abs(x - m)));
  return mad > 0 ? (0.6745 * (w[w.length - 1] - m)) / mad : null;
}

export const WINDOWS = [5, 10, 21, 63, 126, 252] as const;
export const Z_WINDOWS = [21, 63, 126, 252] as const;

/* ---------- indicadores ---------- */

/** Percentual de fundos com fluxo positivo entre os que informaram valor (≠ null). */
export function breadth(d: Day): number | null {
  const v = d.byFund.filter((x): x is number => x !== null && x !== 0);
  return v.length ? (v.filter((x) => x > 0).length / v.length) * 100 : null;
}
/** Concentração (HHI, 0–1) do fluxo absoluto por emissor no dia. */
export function concentration(d: Day, funds: string[]): number | null {
  const by = new Map<string, number>();
  d.byFund.forEach((x, i) => { if (x !== null && x !== 0) by.set(issuerOf(funds[i]), (by.get(issuerOf(funds[i])) ?? 0) + Math.abs(x)); });
  const tot = [...by.values()].reduce((a, b) => a + b, 0);
  if (!tot) return null;
  return [...by.values()].reduce((s, v) => s + (v / tot) ** 2, 0);
}

/** Pressão de oferta: fluxo em BTC ÷ emissão do período (em múltiplos da emissão). */
export function supplyPressure(days: Day[], i: number, n: number): number | null {
  if (i + 1 < n) return null;
  let btc = 0, iss = 0;
  for (let k = i - n + 1; k <= i; k++) { if (days[k].btcEq === null) return null; btc += days[k].btcEq as number; iss += days[k].issuance; }
  return iss > 0 ? btc / iss : null;
}

export type Regime = "confirm_up" | "confirm_down" | "absorption" | "distribution";
export const REGIME_LABEL: Record<Regime, string> = {
  confirm_up: "Preço sobe e fluxo aumenta",
  confirm_down: "Preço cai e fluxo diminui",
  absorption: "Preço cai e fluxo aumenta (possível absorção)",
  distribution: "Preço sobe e fluxo diminui (possível distribuição)",
};
/** Regime de divergência na janela n: retorno do preço × variação do fluxo (soma da janela contra a janela anterior). */
export function divergence(days: Day[], i: number, n: number): { regime: Regime; ret: number; flow: number; prevFlow: number } | null {
  if (i + 1 < 2 * n) return null;
  const a = days[i - n].price, b = days[i].price;
  if (a === null || b === null || a <= 0) return null;
  const flow = sumWin(days.map((d) => d.net), i, n), prevFlow = sumWin(days.map((d) => d.net), i - n, n);
  if (flow === null || prevFlow === null) return null;
  const ret = b / a - 1;
  const up = ret > 0, more = flow > prevFlow;
  return { regime: up ? (more ? "confirm_up" : "distribution") : more ? "absorption" : "confirm_down", ret, flow, prevFlow };
}

/** Absorção: fluxo positivo e retorno negativo na janela, com divergência de z-scores acima de 1. */
export function absorption(days: Day[], i: number, n = 5, zWin = 63): { flag: boolean; divergence: number } | null {
  const nets = days.map((d) => d.net);
  const rets = days.map((d) => d.ret);
  // soma de n retornos diários e z-score do fluxo/retorno acumulado na janela contra o histórico de janelas de n dias
  const fSum: (number | null)[] = nets.map((_, k) => sumWin(nets, k, n));
  const rSum: (number | null)[] = rets.map((_, k) => sumWin(rets, k, n));
  const zf = zScore(fSum, i, zWin), zr = zScore(rSum, i, zWin);
  if (zf === null || zr === null || fSum[i] === null || rSum[i] === null) return null;
  const div = zf - zr;
  return { flag: (fSum[i] as number) > 0 && (rSum[i] as number) < 0 && div > 1, divergence: div };
}

/** Custo médio dos fluxos líquidos acumulados (US$ por BTC) e MVRV proxy. Estimativa PARCIAL: ver notas na tela. */
export function realizedProxy(days: Day[], opts: { fundIdx?: number[] } = {}): { cost: (number | null)[]; mvrv: (number | null)[]; usd: number; btc: number } {
  let usd = 0, btc = 0;
  const cost: (number | null)[] = [], mvrv: (number | null)[] = [];
  for (const d of days) {
    if (d.price !== null && d.price > 0) {
      const f = opts.fundIdx ? opts.fundIdx.reduce((s, k) => s + (d.byFund[k] ?? 0), 0) : d.net;
      usd += f * 1e6;
      btc += (f * 1e6) / d.price;
    }
    // Só existe custo médio enquanto o saldo líquido em BTC for positivo.
    const c = btc > 0 && usd > 0 ? usd / btc : null;
    cost.push(c);
    mvrv.push(c !== null && d.price !== null ? d.price / c : null);
  }
  return { cost, mvrv, usd, btc };
}

/* ---------- sazonalidade ---------- */
export interface Cell { n: number; mean: number; median: number; pos: number; sum: number }
const cell = (v: number[]): Cell | null => (v.length ? { n: v.length, mean: mean(v), median: median(v), pos: (v.filter((x) => x > 0).length / v.length) * 100, sum: v.reduce((a, b) => a + b, 0) } : null);
export const WEEKDAYS = ["Seg", "Ter", "Qua", "Qui", "Sex"];
const wd = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay(); // 0 = domingo

/** Dia da semana (linhas) × mês do ano (colunas). */
export function weekdayByMonth(days: Day[]): (Cell | null)[][] {
  const g: number[][][] = Array.from({ length: 5 }, () => Array.from({ length: 12 }, () => []));
  for (const d of days) { const w = wd(d.date) - 1; if (w >= 0 && w < 5) g[w][Number(d.date.slice(5, 7)) - 1].push(d.net); }
  return g.map((r) => r.map(cell));
}
/** Semana do mês (1–5, por dia do mês) × dia da semana. */
export function weekOfMonthByWeekday(days: Day[]): (Cell | null)[][] {
  const g: number[][][] = Array.from({ length: 5 }, () => Array.from({ length: 5 }, () => []));
  for (const d of days) { const w = wd(d.date) - 1; const wm = Math.min(4, Math.floor((Number(d.date.slice(8, 10)) - 1) / 7)); if (w >= 0 && w < 5) g[wm][w].push(d.net); }
  return g.map((r) => r.map(cell));
}
/** Fluxo líquido por ano × mês (soma). */
export function yearByMonth(days: Day[]): { years: string[]; grid: (number | null)[][] } {
  const years = [...new Set(days.map((d) => d.date.slice(0, 4)))].sort();
  const grid = years.map(() => Array<number | null>(12).fill(null));
  for (const d of days) { const y = years.indexOf(d.date.slice(0, 4)); const m = Number(d.date.slice(5, 7)) - 1; grid[y][m] = (grid[y][m] ?? 0) + d.net; }
  return { years, grid };
}

/* ---------- pontuações ---------- */
export interface Component { id: string; label: string; weight: number; score: number | null; note: string; /** valor de hoje, em unidade legível (a nota é só o percentil) */ value?: string | null }

/** Pontuação de aceleração/momentum de capital 0–100 (média dos percentis das somas de 5, 21 e 63 pregões). */
export function capitalMomentum(days: Day[]): number | null {
  const nets = days.map((d) => d.net);
  const parts: number[] = [];
  for (const n of [5, 21, 63]) {
    const hist: number[] = [];
    for (let k = n - 1; k < days.length; k++) { const s = sumWin(nets, k, n); if (s !== null) hist.push(s); }
    const cur = sumWin(nets, days.length - 1, n);
    const p = cur === null ? null : percentile(hist, cur);
    if (p !== null) parts.push(p);
  }
  return parts.length === 3 ? mean(parts) : null;
}

export const BANDS: [number, string][] = [[20, "Possível capitulação"], [40, "Possível acumulação"], [60, "Transição / equilíbrio"], [80, "Expansão"], [101, "Possível euforia"]];
export const bandOf = (s: number) => BANDS.find(([m]) => s < m)![1];

/** ECCI Cycle Risk, parcial: usa só os componentes com dado real; os pesos são os do protocolo (hipótese, não validados) e são renormalizados. */
export interface CycleExt { macro?: { score: number | null; note: string; value?: string | null } | null; deriv?: { score: number | null; note: string; value?: string | null } | null }
const miTxt = (v: number) => `${v < 0 ? "−" : ""}US$ ${Math.abs(v).toLocaleString("pt-BR", { maximumFractionDigits: 0 })} mi`;
const pcTxt = (v: number, d = 1) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d })}%`;
export function cycleRisk(days: Day[], funds: string[], ext: CycleExt = {}): { score: number | null; components: Component[]; confidence: number } {
  const i = days.length - 1;
  const nets = days.map((d) => d.net);
  const comps: Component[] = [];

  // Momentum dos fluxos (25%): percentil da soma de 63 pregões no histórico próprio.
  const hist63: number[] = [];
  for (let k = 62; k < days.length; k++) { const s = sumWin(nets, k, 63); if (s !== null) hist63.push(s); }
  const cur63 = sumWin(nets, i, 63);
  const pMom = cur63 === null ? null : percentile(hist63, cur63);
  comps.push({ id: "momentum", label: "Momentum dos fluxos", weight: 25, score: pMom, value: cur63 === null ? null : `${miTxt(cur63)} em 63 pregões`, note: "Percentil da soma de 63 pregões. Fluxo alto no histórico próprio = estágio mais avançado." });

  // Divergência preço × fluxo (20%): regime de 21 pregões.
  const dv = divergence(days, i, 21);
  const dvScore: Record<Regime, number> = { absorption: 15, confirm_down: 30, confirm_up: 70, distribution: 85 };
  comps.push({ id: "divergence", label: "Divergência preço × fluxo", weight: 20, score: dv ? dvScore[dv.regime] : null, value: dv ? `Preço ${pcTxt(dv.ret * 100)}; fluxo ${miTxt(dv.flow)} (21 pregões) contra ${miTxt(dv.prevFlow)} nos 21 anteriores` : null, note: dv ? REGIME_LABEL[dv.regime] + " (janela de 21 pregões)." : "Sem dados suficientes." });

  // ETF MVRV proxy (15%): percentil do proxy no histórico.
  const gbtc = funds.indexOf("GBTC");
  const rp = realizedProxy(days, { fundIdx: funds.map((_, k) => k).filter((k) => k !== gbtc) });
  const mv = rp.mvrv.filter((x): x is number => x !== null);
  const lastMv = rp.mvrv[i];
  comps.push({ id: "mvrv", label: "ETF MVRV Proxy (parcial)", weight: 15, score: lastMv === null ? null : percentile(mv, lastMv), value: lastMv === null ? null : `MVRV proxy ${lastMv.toLocaleString("pt-BR", { minimumFractionDigits: 3, maximumFractionDigits: 3 })}${rp.cost[i] ? ` (custo médio US$ ${Math.round(rp.cost[i] as number).toLocaleString("pt-BR")})` : ""}`, note: "Percentil do MVRV proxy sobre o custo médio dos fluxos líquidos (sem GBTC)." });

  // Abrangência (5%): percentil da média de 21 pregões da amplitude de fundos com entrada.
  const br = days.map(breadth);
  const b21: (number | null)[] = br.map((_, k) => { if (k < 20) return null; const w = br.slice(k - 20, k + 1); return w.some((x) => x === null) ? null : mean(w as number[]); });
  const bh = b21.filter((x): x is number => x !== null);
  comps.push({ id: "breadth", label: "Abrangência dos fluxos", weight: 5, score: b21[i] === null ? null : percentile(bh, b21[i] as number), value: b21[i] === null ? null : `${Math.round(b21[i] as number)}% dos fundos com entrada (média de 21 pregões)`, note: "Percentil da média de 21 pregões do % de fundos com entrada." });

  // Fontes externas: entram com nota só quando o dado real chegou; senão ficam "indisponível" e derrubam a confiança (nunca viram zero).
  comps.push({ id: "macro", label: "Liquidez macroeconômica", weight: 15, score: ext.macro?.score ?? null, value: ext.macro?.value ?? null, note: ext.macro?.note ?? "Indisponível agora: o FRED (liquidez do Fed) não respondeu." });
  comps.push({ id: "deriv", label: "Derivativos e hedge CME", weight: 10, score: ext.deriv?.score ?? null, value: ext.deriv?.value ?? null, note: ext.deriv?.note ?? "Indisponível agora: a CFTC (posições dos futuros de Bitcoin da CME) não respondeu." });
  // Calendário não é direcional: fica como informação (peso 0), fora da nota e da confiança.
  comps.push({ id: "calendar", label: "Calendário institucional", weight: 0, score: null, note: "Informativo, não pontua: datas de FOMC, CPI, Payroll e vencimentos não têm direção própria. Veja o calendário e os estudos de eventos abaixo." });

  const ok = comps.filter((c) => c.score !== null);
  const w = ok.reduce((s, c) => s + c.weight, 0);
  const total = comps.reduce((s, c) => s + c.weight, 0);
  const score = w >= 40 ? ok.reduce((s, c) => s + (c.score as number) * c.weight, 0) / w : null;
  return { score, components: comps, confidence: Math.round((w / total) * 100) };
}

/** Pontuação de acumulação 0–100 (parcial): persistência, amplitude, momentum e aceleração. */
export function accumulationScore(days: Day[]): { score: number | null; parts: { label: string; value: number | null }[] } {
  const i = days.length - 1;
  const nets = days.map((d) => d.net);
  const last21 = days.slice(-21);
  const persistence = last21.length === 21 ? (last21.filter((d) => d.net > 0).length / 21) * 100 : null;
  const br = days.slice(-21).map(breadth);
  const breadthAvg = br.length === 21 && br.every((x) => x !== null) ? mean(br as number[]) : null;
  const hist21: number[] = [];
  for (let k = 20; k < days.length; k++) { const s = sumWin(nets, k, 21); if (s !== null) hist21.push(s); }
  const c21 = sumWin(nets, i, 21);
  const mom = c21 === null ? null : percentile(hist21, c21);
  // aceleração: ritmo dos últimos 5 pregões contra o ritmo médio de 21 (por pregão), em percentil
  const acc: number[] = [];
  for (let k = 20; k < days.length; k++) { const a = sumWin(nets, k, 5), b = sumWin(nets, k, 21); if (a !== null && b !== null) acc.push(a / 5 - b / 21); }
  const a5 = sumWin(nets, i, 5), b21 = sumWin(nets, i, 21);
  const accel = a5 !== null && b21 !== null ? percentile(acc, a5 / 5 - b21 / 21) : null;
  const parts = [
    { label: "Momentum (21 pregões)", value: mom, w: 0.4 },
    { label: "Persistência das entradas", value: persistence, w: 0.25 },
    { label: "Amplitude (fundos com entrada)", value: breadthAvg, w: 0.2 },
    { label: "Aceleração", value: accel, w: 0.15 },
  ];
  const ok = parts.filter((p) => p.value !== null);
  const wsum = ok.reduce((s, p) => s + p.w, 0);
  return { score: wsum >= 0.75 ? ok.reduce((s, p) => s + (p.value as number) * p.w, 0) / wsum : null, parts: parts.map(({ label, value }) => ({ label, value })) };
}

/* ---------- visão geral consolidada ---------- */
export interface FundRow { ticker: string; issuer: string; day: number | null; week: number; month: number; cumulative: number; share: number | null; lastDate: string | null }

export function fundRanking(days: Day[], funds: string[]): FundRow[] {
  const sumFund = (k: number, n: number) => days.slice(-n).reduce((s, d) => s + (d.byFund[k] ?? 0), 0);
  const tot63 = funds.map((_, k) => Math.abs(sumFund(k, 63)));
  const totAll = tot63.reduce((a, b) => a + b, 0);
  return funds.map((t, k) => {
    let lastDate: string | null = null;
    for (let j = days.length - 1; j >= 0; j--) if (days[j].byFund[k] !== null) { lastDate = days[j].date; break; }
    const last = days[days.length - 1];
    return { ticker: t, issuer: issuerOf(t), day: last?.byFund[k] ?? null, week: sumFund(k, 5), month: sumFund(k, 21), cumulative: days.reduce((s, d) => s + (d.byFund[k] ?? 0), 0), share: totAll > 0 ? (tot63[k] / totAll) * 100 : null, lastDate };
  }).sort((a, b) => Math.abs(b.cumulative) - Math.abs(a.cumulative));
}

export interface EcciSummary {
  version: string;
  lastDate: string;
  nDays: number;
  price: number | null;
  lastNet: number;
  sums: Record<number, number | null>;
  cumulative: number;
  cumulativeBtc: number | null;
  z: Record<number, { z: number | null; robust: number | null }>;
  pressure: Record<number, number | null>;
  breadthNow: number | null;
  hhiNow: number | null;
  proxy: { cost: number | null; mvrv: number | null; note: string };
  regimes: Record<number, { regime: Regime; label: string; ret: number } | null>;
  absorb: { flag: boolean; divergence: number } | null;
  accumulation: ReturnType<typeof accumulationScore>;
  cycle: ReturnType<typeof cycleRisk> & { band: string | null };
  momentumScore: number | null;
  streak: { dir: "entradas" | "saídas"; n: number };
  priceCoverage: number; // % dos pregões com preço
}

export function summarize(days: Day[], funds: string[], ext: CycleExt = {}): EcciSummary | null {
  if (days.length < 30) return null;
  const i = days.length - 1;
  const nets = days.map((d) => d.net);
  const gbtc = funds.indexOf("GBTC");
  const rp = realizedProxy(days, { fundIdx: funds.map((_, k) => k).filter((k) => k !== gbtc) });
  const cycle = cycleRisk(days, funds, ext);
  let n = 0;
  const dir = days[i].net >= 0 ? "entradas" : "saídas";
  for (let k = i; k >= 0 && (days[k].net >= 0) === (dir === "entradas"); k--) n++;
  const btc = days.every((d) => d.btcEq !== null) ? days.reduce((s, d) => s + (d.btcEq as number), 0) : null;
  const dvs: EcciSummary["regimes"] = {};
  for (const w of [5, 21, 63]) { const r = divergence(days, i, w); dvs[w] = r ? { regime: r.regime, label: REGIME_LABEL[r.regime], ret: r.ret } : null; }
  return {
    version: ECCI_VERSION, lastDate: days[i].date, nDays: days.length, price: days[i].price, lastNet: days[i].net,
    sums: Object.fromEntries(WINDOWS.map((w) => [w, sumWin(nets, i, w)])),
    cumulative: nets.reduce((a, b) => a + b, 0), cumulativeBtc: btc,
    z: Object.fromEntries(Z_WINDOWS.map((w) => [w, { z: zScore(nets, i, w), robust: robustZ(nets, i, w) }])),
    pressure: Object.fromEntries([1, 5, 21].map((w) => [w, supplyPressure(days, i, w)])),
    breadthNow: breadth(days[i]), hhiNow: concentration(days[i], funds),
    proxy: { cost: rp.cost[i], mvrv: rp.mvrv[i], note: "Estimativa parcial: custo médio dos fluxos líquidos acumulados desde 11/01/2024, sem GBTC (a posição legada do GBTC tem custo desconhecido)." },
    regimes: dvs, absorb: absorption(days, i), accumulation: accumulationScore(days),
    cycle: { ...cycle, band: cycle.score === null ? null : bandOf(cycle.score) },
    momentumScore: capitalMomentum(days), streak: { dir, n },
    priceCoverage: Math.round((days.filter((d) => d.price !== null).length / days.length) * 100),
  };
}

/* ---------- Market Intelligence: regras determinísticas, cada frase aponta o indicador que a sustenta ---------- */
const usdmi = (v: number) => `${v < 0 ? "−" : ""}US$ ${Math.abs(v).toLocaleString("pt-BR", { maximumFractionDigits: 0 })} mi`;
const nb = (v: number, d = 2) => v.toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d });

export function intelligence(s: EcciSummary): { text: string; ref: string }[] {
  const out: { text: string; ref: string }[] = [];
  const dt = s.lastDate.split("-").reverse().join("/");
  out.push({ text: `No último pregão (${dt}) os ETFs registraram ${s.lastNet >= 0 ? "entrada" : "saída"} líquida de ${usdmi(s.lastNet)}; é o ${s.streak.n}º pregão seguido de ${s.streak.dir}.`, ref: "ETF Net Flow" });
  if (s.sums[21] !== null && s.sums[63] !== null) out.push({ text: `Fluxo acumulado: ${usdmi(s.sums[21] as number)} em 21 pregões e ${usdmi(s.sums[63] as number)} em 63 pregões.`, ref: "ETF Flow Momentum" });
  const z = s.z[63]?.z;
  if (z !== null && z !== undefined) out.push({ text: Math.abs(z) >= 2 ? `O fluxo do dia é estatisticamente atípico (Z-Score de 63 pregões = ${nb(z)}). Atipicidade não é sinal de compra ou venda.` : `O fluxo do dia está dentro do padrão recente (Z-Score de 63 pregões = ${nb(z)}).`, ref: "ETF Flow Z-Score" });
  const r = s.regimes[21];
  if (r) out.push({ text: `Preço e fluxo em 21 pregões: ${r.label.toLowerCase()} (Bitcoin ${r.ret >= 0 ? "+" : ""}${nb(r.ret * 100, 1)}% na janela).`, ref: "ETF Price Divergence" });
  if (s.absorb?.flag) out.push({ text: `Condição de possível absorção ativa: fluxo positivo com preço em queda e divergência de ${nb(s.absorb.divergence)} desvios. É uma condição a observar, não uma comprovação de compra institucional.`, ref: "ETF Absorption Index" });
  const p = s.pressure[21];
  if (p !== null && p !== undefined) out.push({ text: `Em 21 pregões, o fluxo líquido equivale a ${nb(p)}x a emissão de BTC do período. Fluxo financeiro não é, necessariamente, compra imediata no mercado à vista.`, ref: "ETF Supply Pressure" });
  if (s.proxy.mvrv !== null && s.proxy.cost !== null) out.push({ text: `O Bitcoin está ${s.proxy.mvrv >= 1 ? "acima" : "abaixo"} do custo médio estimado dos fluxos líquidos (US$ ${s.proxy.cost.toLocaleString("pt-BR", { maximumFractionDigits: 0 })}; MVRV proxy ${nb(s.proxy.mvrv, 3)}). Estimativa parcial, não é o custo real dos cotistas.`, ref: "ETF MVRV Proxy" });
  if (s.cycle.score !== null) out.push({ text: `ECCI Cycle Risk parcial: ${nb(s.cycle.score, 0)}/100 (${s.cycle.band}), com confiança de dados de ${s.cycle.confidence}%. Faixas ilustrativas, ainda não validadas por backtest.`, ref: "ECCI Cycle Risk" });
  return out;
}
