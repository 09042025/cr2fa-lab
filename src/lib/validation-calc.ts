/**
 * Validação histórica das notas: o que o Bitcoin fez DEPOIS de cada faixa de nota.
 * Só usa a nota de cada dia e o preço dos dias seguintes (sem reajustar nada com o futuro).
 * Funções puras: recebem as séries diárias já alinhadas e devolvem estatísticas.
 */
export type Obs = number | null;
export const HORIZONS = [30, 90, 180, 365] as const;
export const BUCKETS = [
  { id: "bf", label: "Baixa forte (abaixo de 30)", lo: 0, hi: 30 },
  { id: "b", label: "Baixa (30 a 45)", lo: 30, hi: 45 },
  { id: "n", label: "Neutra (45 a 55)", lo: 45, hi: 55 },
  { id: "a", label: "Alta (55 a 70)", lo: 55, hi: 70 },
  { id: "af", label: "Alta forte (70 ou mais)", lo: 70, hi: 1e9 },
] as const;
/** Ciclos delimitados pelos halvings (28/11/2012, 09/07/2016, 11/05/2020, 20/04/2024). */
export const CYCLES = [
  { id: "c0", label: "até o halving de 2012", from: "0000-00-00", to: "2012-11-28" },
  { id: "c1", label: "2012 a 2016", from: "2012-11-28", to: "2016-07-09" },
  { id: "c2", label: "2016 a 2020", from: "2016-07-09", to: "2020-05-11" },
  { id: "c3", label: "2020 a 2024", from: "2020-05-11", to: "2024-04-20" },
  { id: "c4", label: "desde 2024", from: "2024-04-20", to: "9999-99-99" },
] as const;
export const SPLIT = "2020-01-01";
/** Um ciclo só entra na contagem se tiver pelo menos este tanto de observações. */
export const MIN_CYCLE_N = 120;

export interface Dist { n: number; mean: number | null; median: number | null; pos: number | null }
export interface BucketStat extends Dist { id: string; label: string }
export type Verdict = "util" | "inconclusivo" | "inverso" | "sem-dados";
export interface HorizonStat {
  h: number; n: number; neff: number;
  base: Dist; buckets: BucketStat[];
  ic: number | null; icBand: number | null;
  cycles: { id: string; label: string; n: number; ic: number | null }[];
  halves: { before: { n: number; ic: number | null }; after: { n: number; ic: number | null } };
  verdict: Verdict; why: string;
}
export interface SignalStat { id: string; label: string; from: string | null; days: number; horizons: HorizonStat[] }
export interface BenchHorizon { h: number; n: number; neff: number; ic: number | null; icBand: number | null; above: Dist; below: Dist }
export interface ValidationOut {
  from: string | null; to: string | null; horizons: number[]; tests: number;
  signals: SignalStat[]; bench: { label: string; horizons: BenchHorizon[] };
}

/** Postos com média nos empates. */
export function ranks(a: number[]): number[] {
  const idx = a.map((_, i) => i).sort((x, y) => a[x] - a[y]);
  const r = new Array<number>(a.length);
  for (let i = 0; i < idx.length;) {
    let j = i; while (j + 1 < idx.length && a[idx[j + 1]] === a[idx[i]]) j++;
    const avg = (i + j) / 2 + 1; for (let k = i; k <= j; k++) r[idx[k]] = avg; i = j + 1;
  }
  return r;
}
/** Correlação de postos (Spearman). Devolve null com menos de 30 pares ou sem variação. */
export function spearman(x: number[], y: number[]): number | null {
  const n = x.length; if (n < 30 || y.length !== n) return null;
  const rx = ranks(x), ry = ranks(y);
  const mx = rx.reduce((s, v) => s + v, 0) / n, my = ry.reduce((s, v) => s + v, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { const a = rx[i] - mx, b = ry[i] - my; sxy += a * b; sxx += a * a; syy += b * b; }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : null;
}
const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
export function dist(r: number[]): Dist {
  if (!r.length) return { n: 0, mean: null, median: null, pos: null };
  return { n: r.length, mean: r.reduce((s, v) => s + v, 0) / r.length, median: median(r), pos: r.filter((v) => v > 0).length / r.length };
}
/** Retorno de h dias à frente a partir de cada dia (null se faltar preço). */
export function forward(price: Obs[], h: number): Obs[] {
  return price.map((p, i) => { const q = price[i + h]; return p !== null && q !== undefined && q !== null && p > 0 ? q / p - 1 : null; });
}
/** Preço sobre a média de 200 dias, menos 1 (usa só dias passados; exige 200 preços válidos). */
export function ma200Signal(price: Obs[]): Obs[] {
  const out: Obs[] = []; let sum = 0, cnt = 0;
  for (let i = 0; i < price.length; i++) {
    const p = price[i]; if (p !== null) { sum += p; cnt++; }
    if (i >= 200) { const o = price[i - 200]; if (o !== null) { sum -= o; cnt--; } }
    out.push(p !== null && i >= 199 && cnt >= 190 ? p / (sum / cnt) - 1 : null);
  }
  return out;
}

interface Pair { d: string; s: number; r: number }
function pairs(dates: string[], sig: Obs[], fwd: Obs[]): Pair[] {
  const out: Pair[] = [];
  for (let i = 0; i < dates.length; i++) { const s = sig[i], r = fwd[i]; if (s !== null && r !== null) out.push({ d: dates[i], s, r }); }
  return out;
}
const icOf = (p: Pair[]) => spearman(p.map((q) => q.s), p.map((q) => q.r));
const band = (neff: number) => (neff >= 4 ? 2 / Math.sqrt(neff) : null);

function judge(ic: number | null, icBand: number | null, cyc: { n: number; ic: number | null }[], hv: { before: number | null; after: number | null }): { verdict: Verdict; why: string } {
  if (ic === null || icBand === null) return { verdict: "sem-dados", why: "dados insuficientes" };
  const ok = cyc.filter((c) => c.n >= MIN_CYCLE_N && c.ic !== null), pos = ok.filter((c) => (c.ic as number) > 0).length;
  if (ic < -icBand) return { verdict: "inverso", why: "correlação negativa significativa: nota alta antecedeu retorno pior" };
  if (ic > icBand) {
    const stable = hv.before !== null && hv.after !== null && hv.before > 0 && hv.after > 0, cycOk = ok.length >= 2 && pos / ok.length >= 0.6;
    if (stable && cycOk) return { verdict: "util", why: `correlação positiva acima do ruído, mesmo sinal nas duas metades e em ${pos} de ${ok.length} ciclos` };
    return { verdict: "inconclusivo", why: stable ? `positiva, mas só em ${pos} de ${ok.length} ciclos` : "positiva, mas não se repete nas duas metades do histórico" };
  }
  return { verdict: "inconclusivo", why: "correlação dentro do ruído estatístico" };
}

export function signalStat(id: string, label: string, dates: string[], price: Obs[], sig: Obs[]): SignalStat {
  const first = sig.findIndex((v) => v !== null);
  const horizons: HorizonStat[] = HORIZONS.map((h) => {
    const ps = pairs(dates, sig, forward(price, h)), neff = ps.length / h, ic = icOf(ps), b = band(neff);
    const cycles = CYCLES.map((c) => { const q = ps.filter((p) => p.d > c.from && p.d <= c.to); return { id: c.id, label: c.label, n: q.length, ic: icOf(q) }; });
    const before = ps.filter((p) => p.d < SPLIT), after = ps.filter((p) => p.d >= SPLIT);
    const halves = { before: { n: before.length, ic: icOf(before) }, after: { n: after.length, ic: icOf(after) } };
    const j = judge(ic, b, cycles, { before: halves.before.ic, after: halves.after.ic });
    return {
      h, n: ps.length, neff: Math.round(neff * 10) / 10, base: dist(ps.map((p) => p.r)),
      buckets: BUCKETS.map((k) => ({ id: k.id, label: k.label, ...dist(ps.filter((p) => p.s >= k.lo && p.s < k.hi).map((p) => p.r)) })),
      ic, icBand: b, cycles, halves, verdict: j.verdict, why: j.why,
    };
  });
  return { id, label, from: first >= 0 ? dates[first] : null, days: sig.filter((v) => v !== null).length, horizons };
}

export function validate(inp: { dates: string[]; price: Obs[]; signals: { id: string; label: string; values: Obs[] }[] }): ValidationOut {
  const { dates, price } = inp;
  const signals = inp.signals.map((s) => signalStat(s.id, s.label, dates, price, s.values));
  const ma = ma200Signal(price);
  const bench: BenchHorizon[] = HORIZONS.map((h) => {
    const ps = pairs(dates, ma, forward(price, h)), neff = ps.length / h;
    return { h, n: ps.length, neff: Math.round(neff * 10) / 10, ic: icOf(ps), icBand: band(neff), above: dist(ps.filter((p) => p.s >= 0).map((p) => p.r)), below: dist(ps.filter((p) => p.s < 0).map((p) => p.r)) };
  });
  const lastPrice = (() => { for (let i = price.length - 1; i >= 0; i--) if (price[i] !== null) return dates[i]; return null; })();
  const firstSig = signals.map((s) => s.from).filter((x): x is string => !!x).sort()[0] ?? null;
  return { from: firstSig, to: lastPrice, horizons: [...HORIZONS], tests: signals.length * HORIZONS.length, signals, bench: { label: "Preço acima ou abaixo da média de 200 dias", horizons: bench } };
}
