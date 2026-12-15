/**
 * Benchmarks e validação walk-forward do ECCI.
 * Convenção sem look-ahead: o sinal do pregão t é conhecido após o fechamento; a posição é aberta no fechamento de t+1 e rende o retorno de t+2.
 * Custos: taxa + slippage cobrados a cada troca de posição.
 */
import { type Day, mean, sd, sumWin } from "./ecci-calc";

export const COST = { fee: 0.001, slippage: 0.0005 } as const; // 0,10% + 0,05% por troca
export const TRADING_DAYS = 252;

export interface Perf { name: string; total: number | null; annual: number | null; vol: number | null; sharpe: number | null; maxDD: number | null; exposure: number | null; trades: number | null; note?: string }

function perfOf(name: string, rets: number[], pos: number[] | null): Perf {
  if (rets.length < 20) return { name, total: null, annual: null, vol: null, sharpe: null, maxDD: null, exposure: null, trades: null };
  let eq = 1, peak = 1, dd = 0;
  for (const r of rets) { eq *= 1 + r; peak = Math.max(peak, eq); dd = Math.min(dd, eq / peak - 1); }
  const m = mean(rets), s = sd(rets), years = rets.length / TRADING_DAYS;
  return {
    name, total: (eq - 1) * 100, annual: (Math.pow(eq, 1 / years) - 1) * 100, vol: s * Math.sqrt(TRADING_DAYS) * 100,
    sharpe: s > 0 ? (m / s) * Math.sqrt(TRADING_DAYS) : null, maxDD: dd * 100,
    exposure: pos ? (pos.filter((p) => p > 0).length / pos.length) * 100 : 100,
    trades: pos ? pos.reduce((n, p, i) => n + (i > 0 && p !== pos[i - 1] ? 1 : 0), 0) : 0,
  };
}

/** Retornos da estratégia a partir de posições (0/1) por pregão de sinal, de `start` até o fim. */
export function stratReturns(days: Day[], pos: number[], start: number): { rets: number[]; pos: number[]; idx: number[] } {
  const rets: number[] = [], used: number[] = [], idx: number[] = [];
  for (let t = Math.max(start, 3); t < days.length; t++) {
    const r = days[t].ret; if (r === null) continue;
    const p = pos[t - 2], prev = pos[t - 3];
    let x = p * r;
    if (p !== prev) x -= COST.fee + COST.slippage;
    rets.push(x); used.push(p); idx.push(t);
  }
  return { rets, pos: used, idx };
}

export const flowRule = (days: Day[], n: number): number[] => {
  const nets = days.map((d) => d.net);
  return days.map((_, i) => { const s = sumWin(nets, i, n); return s !== null && s > 0 ? 1 : 0; });
};
export const maRule = (days: Day[], n = 200): number[] => days.map((d, i) => {
  if (i + 1 < n || d.price === null) return 0;
  let s = 0; for (let k = i - n + 1; k <= i; k++) { const p = days[k].price; if (p === null) return 0; s += p; }
  return d.price > s / n ? 1 : 0;
});

/** DCA: um aporte igual a cada 21 pregões; retorno sobre o capital aportado (não comparável diretamente com os demais). */
export function dca(days: Day[], start: number): Perf {
  let units = 0, invested = 0;
  for (let t = start; t < days.length; t += 21) { const p = days[t].price; if (p) { units += 1 / p; invested += 1; } }
  const last = days[days.length - 1].price;
  if (!last || invested < 3) return { name: "DCA (aporte a cada 21 pregões)", total: null, annual: null, vol: null, sharpe: null, maxDD: null, exposure: null, trades: null };
  return { name: "DCA (aporte a cada 21 pregões)", total: (units * last / invested - 1) * 100, annual: null, vol: null, sharpe: null, maxDD: null, exposure: null, trades: null, note: "Retorno sobre o capital aportado; sem custos." };
}

export const START = 200; // todas as regras têm dados a partir daqui

export function benchmarks(days: Day[]): { perfs: Perf[]; from: string; to: string } | null {
  if (days.length < START + 60) return null;
  const hold = days.map(() => 1);
  const rules: [string, number[]][] = [
    ["Comprar e manter Bitcoin", hold],
    ["Média móvel de 200 dias (preço acima)", maRule(days)],
    ["Fluxo dos ETFs: soma de 21 pregões positiva", flowRule(days, 21)],
    ["Fluxo dos ETFs: soma de 63 pregões positiva", flowRule(days, 63)],
  ];
  const perfs = rules.map(([name, pos], k) => { const s = stratReturns(days, pos, START); const raw = k === 0 ? perfOf(name, s.rets.map((r, j) => r + (j === 0 ? COST.fee + COST.slippage : 0)), null) : perfOf(name, s.rets, s.pos); return raw; });
  perfs.push(dca(days, START));
  return { perfs, from: days[START].date, to: days[days.length - 1].date };
}

/* ---------- bootstrap em blocos ---------- */
function rng(seed: number) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
/** IC 95% da diferença de média diária (A − B) por bootstrap em blocos móveis, e probabilidade de A > B. Determinístico. */
export function blockBootstrapDiff(a: number[], b: number[], block = 21, reps = 1000, seed = 42): { diff: number; lo: number; hi: number; pPos: number } | null {
  const n = Math.min(a.length, b.length);
  if (n < block * 3) return null;
  const d = a.slice(0, n).map((x, i) => x - b[i]);
  const rand = rng(seed), means: number[] = [];
  for (let r = 0; r < reps; r++) {
    let sum = 0, cnt = 0;
    while (cnt < n) { const st = Math.floor(rand() * (n - block + 1)); for (let k = 0; k < block && cnt < n; k++, cnt++) sum += d[st + k]; }
    means.push(sum / n);
  }
  means.sort((x, y) => x - y);
  return { diff: mean(d), lo: means[Math.floor(reps * 0.025)], hi: means[Math.floor(reps * 0.975)], pPos: means.filter((x) => x > 0).length / reps };
}

/* ---------- walk-forward ---------- */
export interface Fold { from: string; to: string; chosen: number; trainSharpe: number | null }
export interface WalkForward { folds: Fold[]; oos: Perf; hold: Perf; boot: ReturnType<typeof blockBootstrapDiff>; windows: number[] }
const sharpe = (r: number[]) => { const s = sd(r); return s > 0 ? mean(r) / s : -Infinity; };

/**
 * Treino expansivo (mínimo de 252 pregões) escolhe a janela da regra de fluxo com melhor Sharpe; a escolha vale só para os 63 pregões seguintes.
 * Nenhum parâmetro é escolhido com dados do período de teste.
 */
export function walkForward(days: Day[], windows = [5, 10, 21, 63], minTrain = 252, step = 63): WalkForward | null {
  if (days.length < minTrain + step * 2) return null;
  const rules = windows.map((n) => flowRule(days, n));
  const oosRets: number[] = [], holdRets: number[] = [], oosPos: number[] = [], folds: Fold[] = [];
  for (let a = minTrain; a < days.length - 3; a += step) {
    const b = Math.min(a + step, days.length);
    let best = 0, bestS = -Infinity;
    rules.forEach((pos, k) => {
      const tr: number[] = [];
      for (let t = START; t < a; t++) { const r = days[t].ret; if (r === null) continue; tr.push(pos[t - 2] * r - (pos[t - 2] !== pos[t - 3] ? COST.fee + COST.slippage : 0)); }
      const s = sharpe(tr); if (s > bestS) { bestS = s; best = k; }
    });
    const pos = rules[best];
    for (let t = a; t < b; t++) {
      const r = days[t].ret; if (r === null) continue;
      oosRets.push(pos[t - 2] * r - (pos[t - 2] !== pos[t - 3] ? COST.fee + COST.slippage : 0)); holdRets.push(r); oosPos.push(pos[t - 2]);
    }
    folds.push({ from: days[a].date, to: days[b - 1].date, chosen: windows[best], trainSharpe: Number.isFinite(bestS) ? bestS * Math.sqrt(TRADING_DAYS) : null });
  }
  return { folds, oos: perfOf("Fluxo dos ETFs (janela escolhida no treino)", oosRets, oosPos), hold: perfOf("Comprar e manter, mesmo período", holdRets, null), boot: blockBootstrapDiff(oosRets, holdRets), windows };
}
