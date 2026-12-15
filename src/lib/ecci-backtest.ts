/**
 * Motor de backtesting do ECCI (fase 4).
 * Regras: só usa dados disponíveis até a data do sinal; entrada no fechamento do pregão SEGUINTE ao sinal (o fluxo só é publicado depois do fechamento);
 * eventos sobrepostos são filtrados; p-valores corrigidos por múltiplos testes (Holm). Resultado é descrição histórica, não garantia nem previsão.
 */
import { type Day, mean, median, sd, zScore, divergence, realizedProxy } from "./ecci-calc";
import { pointDates } from "./ecci-events";
import { windowGroups } from "./ecci-study";
import { asOf, type Macro } from "./fred";

export const HORIZONS = [1, 5, 10, 21, 63] as const;
export const MIN_N = 8;
export const PERIODS = { calib: "2024–2025 (pesquisa e calibração)", eval: "2026 (avaliação retrospectiva)", prosp: "2027 em diante (validação prospectiva)" } as const;

/* ---------- estatística ---------- */
function lgamma(x: number): number {
  const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let y = x, t = x + 5.5; t -= (x + 0.5) * Math.log(t);
  let s = 1.000000000190015; for (const k of c) s += k / ++y;
  return -t + Math.log((2.5066282746310005 * s) / x);
}
function betacf(a: number, b: number, x: number): number {
  const tiny = 1e-30; let c = 1, d = 1 - ((a + b) * x) / (a + 1); if (Math.abs(d) < tiny) d = tiny; d = 1 / d; let h = d;
  for (let m = 1; m <= 200; m++) {
    const m2 = 2 * m; let aa = (m * (b - m) * x) / ((a + m2 - 1) * (a + m2));
    d = 1 + aa * d; if (Math.abs(d) < tiny) d = tiny; c = 1 + aa / c; if (Math.abs(c) < tiny) c = tiny; d = 1 / d; h *= d * c;
    aa = (-(a + m) * (a + b + m) * x) / ((a + m2) * (a + m2 + 1));
    d = 1 + aa * d; if (Math.abs(d) < tiny) d = tiny; c = 1 + aa / c; if (Math.abs(c) < tiny) c = tiny; d = 1 / d;
    const del = d * c; h *= del; if (Math.abs(del - 1) < 3e-12) break;
  }
  return h;
}
function ibeta(a: number, b: number, x: number): number {
  if (x <= 0) return 0; if (x >= 1) return 1;
  const bt = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? (bt * betacf(a, b, x)) / a : 1 - (bt * betacf(b, a, 1 - x)) / b;
}
/** p-valor bicaudal da distribuição t de Student. */
export function tPValue(t: number, df: number): number {
  if (!Number.isFinite(t) || !(df > 0)) return NaN;
  return ibeta(df / 2, 0.5, df / (df + t * t));
}
export interface Welch { diff: number; t: number; df: number; p: number; d: number; lo: number; hi: number }
export function welch(a: number[], b: number[]): Welch | null {
  if (a.length < 2 || b.length < 2) return null;
  const ma = mean(a), mb = mean(b), va = sd(a) ** 2, vb = sd(b) ** 2;
  const se2 = va / a.length + vb / b.length;
  if (!(se2 > 0)) return null;
  const t = (ma - mb) / Math.sqrt(se2);
  const df = se2 ** 2 / ((va / a.length) ** 2 / (a.length - 1) + (vb / b.length) ** 2 / (b.length - 1));
  const sp = Math.sqrt(((a.length - 1) * va + (b.length - 1) * vb) / (a.length + b.length - 2));
  const h = 1.96 * Math.sqrt(se2);
  return { diff: ma - mb, t, df, p: tPValue(t, df), d: sp > 0 ? (ma - mb) / sp : NaN, lo: ma - mb - h, hi: ma - mb + h };
}
export function pearson(x: number[], y: number[]): number | null {
  const n = Math.min(x.length, y.length); if (n < 3) return null;
  const mx = mean(x), my = mean(y); let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2; }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : null;
}
export function ranks(a: number[]): number[] {
  const idx = a.map((v, i) => [v, i] as const).sort((p, q) => p[0] - q[0]); const r = new Array(a.length);
  for (let i = 0; i < idx.length;) { let j = i; while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++; for (let k = i; k <= j; k++) r[idx[k][1]] = (i + j) / 2 + 1; i = j + 1; }
  return r;
}
export const spearman = (x: number[], y: number[]) => pearson(ranks(x), ranks(y));
/** Correção de Holm: p ajustados na ordem original. */
export function holm(ps: number[]): number[] {
  const o = ps.map((p, i) => [p, i] as const).filter(([p]) => Number.isFinite(p)).sort((a, b) => a[0] - b[0]);
  const out = ps.map(() => NaN); let run = 0;
  o.forEach(([p, i], k) => { run = Math.max(run, Math.min(1, p * (o.length - k))); out[i] = run; });
  return out;
}

/* ---------- retornos e eventos ---------- */
/** Retorno (%) do fechamento i+1 ao fechamento i+1+h: entrada só depois de o fluxo do dia i ser público. */
export function fwdRet(days: Day[], i: number, h: number): number | null {
  const a = days[i + 1]?.price, b = days[i + 1 + h]?.price;
  return a && b ? (b / a - 1) * 100 : null;
}
/** Mantém só eventos separados por pelo menos `gap` pregões (controle de sobreposição). */
export function thin(idx: number[], gap: number): number[] { const out: number[] = []; for (const i of idx) if (!out.length || i - out[out.length - 1] >= gap) out.push(i); return out; }
/** Primeiro cruzamento de cada queda de X% a partir da máxima já conhecida; só rearma com nova máxima. */
export function drawdownEvents(days: Day[], pct: number): number[] {
  const out: number[] = []; let peak = 0, armed = true;
  days.forEach((d, i) => {
    if (d.price === null) return;
    if (d.price >= peak) { peak = d.price; armed = true; return; }
    if (armed && d.price / peak - 1 <= -pct / 100) { out.push(i); armed = false; }
  });
  return out;
}
const period = (date: string) => (date <= "2025-12-31" ? "calib" : date <= "2026-12-31" ? "eval" : "prosp") as keyof typeof PERIODS;

export interface PeriodCell { n: number; diff: number | null }
export interface TestResult {
  key: string; label: string; metric: string; expected: "up" | "down" | "none";
  n: number; nBase: number; meanEvent: number | null; meanBase: number | null; diff: number | null; ci: [number, number] | null;
  d: number | null; p: number | null; pAdj: number | null; insufficient: boolean;
  periods: Record<keyof typeof PERIODS, PeriodCell>;
  verdict: string;
}
export interface CorrRow { label: string; n: number; pearson: number | null; spearman: number | null; p: number | null; insufficient: boolean }
export interface Hypothesis { id: string; title: string; status: "testada" | "parcial" | "indisponível"; note: string; tests: TestResult[]; lags?: LagRow[]; corrs?: CorrRow[] }
export interface LagRow { k: number; pearson: number | null; spearman: number | null; sig: boolean }

interface Sample { dates: string[]; vals: number[] }
function mkTest(key: string, label: string, metric: string, expected: "up" | "down" | "none", ev: Sample, base: Sample): TestResult {
  const w = welch(ev.vals, base.vals);
  const periods = {} as Record<keyof typeof PERIODS, PeriodCell>;
  for (const k of Object.keys(PERIODS) as (keyof typeof PERIODS)[]) {
    const e = ev.vals.filter((_, j) => period(ev.dates[j]) === k), b = base.vals.filter((_, j) => period(base.dates[j]) === k);
    periods[k] = { n: e.length, diff: e.length && b.length ? mean(e) - mean(b) : null };
  }
  return { key, label, metric, expected, n: ev.vals.length, nBase: base.vals.length, meanEvent: ev.vals.length ? mean(ev.vals) : null, meanBase: base.vals.length ? mean(base.vals) : null, diff: w?.diff ?? null, ci: w ? [w.lo, w.hi] : null, d: w && Number.isFinite(w.d) ? w.d : null, p: w && Number.isFinite(w.p) ? w.p : null, pAdj: null, insufficient: ev.vals.length < MIN_N, periods, verdict: "" };
}

/** Teste de retornos futuros: dias com a condição contra todos os dias, ambos filtrados contra sobreposição. */
function returnTests(days: Day[], key: string, label: string, cond: number[], expected: "up" | "down" | "none"): TestResult[] {
  return HORIZONS.map((h) => {
    const val = (i: number) => fwdRet(days, i, h);
    const ev: Sample = { dates: [], vals: [] }, base: Sample = { dates: [], vals: [] };
    for (const i of thin(cond, h)) { const v = val(i); if (v !== null) { ev.dates.push(days[i].date); ev.vals.push(v); } }
    for (let i = 0; i < days.length; i += h) { const v = val(i); if (v !== null) { base.dates.push(days[i].date); base.vals.push(v); } }
    return mkTest(`${key}-r${h}`, label, `Retorno do BTC em ${h} pregão(ões), %`, expected, ev, base);
  });
}
/** Teste de fluxo em janelas: média diária da janela contra blocos consecutivos de mesmo tamanho em toda a série. */
function flowWindowTest(days: Day[], key: string, label: string, wins: [number, number][], expected: "up" | "down" | "none"): TestResult {
  const net = days.map((d) => d.net);
  const avg = (a: number, b: number) => mean(net.slice(a, b + 1));
  const len = wins.length ? Math.max(1, Math.round(mean(wins.map(([a, b]) => b - a + 1)))) : 5;
  const ev: Sample = { dates: [], vals: [] }, base: Sample = { dates: [], vals: [] };
  for (const [a, b] of wins) if (a >= 0 && b < days.length && a <= b) { ev.dates.push(days[a].date); ev.vals.push(avg(a, b)); }
  for (let a = 0; a + len <= days.length; a += len) { base.dates.push(days[a].date); base.vals.push(avg(a, a + len - 1)); }
  return mkTest(key, label, "Fluxo médio diário na janela, US$ mi", expected, ev, base);
}

function verdictOf(t: TestResult): string {
  if (t.insufficient) return "Amostra insuficiente";
  if (t.pAdj === null || t.diff === null) return "Sem teste possível";
  if (t.pAdj >= 0.05) return t.p !== null && t.p < 0.05 ? "Sinal fraco: não resiste à correção de múltiplos testes" : "Sem evidência estatística";
  if (t.expected === "none") return "Diferença significativa (sem direção prévia)";
  return (t.expected === "up") === t.diff > 0 ? "Evidência a favor (corrigida)" : "Evidência CONTRÁRIA à direção esperada";
}

export function lagCorrelations(days: Day[], maxLag = 5): LagRow[] {
  const rows: LagRow[] = [];
  for (let k = -maxLag; k <= maxLag; k++) {
    const x: number[] = [], y: number[] = [];
    for (let t = 0; t < days.length; t++) { const r = days[t + k]?.ret; if (r !== null && r !== undefined && Number.isFinite(days[t].net)) { x.push(days[t].net); y.push(r); } }
    const pr = pearson(x, y);
    rows.push({ k, pearson: pr, spearman: spearman(x, y), sig: pr !== null && Math.abs(pr) > 1.96 / Math.sqrt(x.length) });
  }
  return rows;
}

const UNAVAILABLE = (id: string, title: string, note: string): Hypothesis => ({ id, title, status: "indisponível", note, tests: [] });

export function runBacktests(days: Day[], macro: Macro | null = null): { hypotheses: Hypothesis[]; n: number; first: string; last: string } | null {
  if (days.length < 120) return null;
  const nets = days.map((d) => d.net);
  const y0 = +days[0].date.slice(0, 4), y1 = +days[days.length - 1].date.slice(0, 4);
  const H: Hypothesis[] = [];

  // H01 — correções
  const t1: TestResult[] = [];
  for (const pct of [10, 15, 20, 30]) {
    const ev = drawdownEvents(days, pct).filter((i) => i + 5 < days.length).map((i) => [i + 1, i + 5] as [number, number]);
    t1.push(flowWindowTest(days, `h01-${pct}`, `Após queda de ${pct}% desde a máxima`, ev, "up"));
  }
  H.push({ id: "H01", title: "ETFs têm maior demanda após correções de 10%, 15%, 20% e 30%", status: "testada", note: "Evento = primeiro cruzamento do limite desde a última máxima conhecida (rearma só com nova máxima). Janela: 5 pregões seguintes, contra blocos de 5 pregões de toda a série.", tests: t1 });

  const wins = (id: string, n: number) => windowGroups(id, days, n).filter(([, b]) => b < days.length - 1);
  H.push({ id: "H02", title: "Fluxos positivos aumentam no início dos trimestres", status: "testada", note: "Primeiros 10 pregões de jan/abr/jul/out.", tests: [flowWindowTest(days, "h02", "Início do trimestre", wins("qstart", 10), "up")] });
  H.push({ id: "H03", title: "Fluxos negativos aumentam no fechamento dos trimestres", status: "testada", note: "Últimos 10 pregões de mar/jun/set/dez.", tests: [flowWindowTest(days, "h03", "Fechamento do trimestre", wins("qend", 10), "down")] });

  const fomc = pointDates("fomc", y0, y1).map((d) => days.findIndex((x) => x.date >= d)).filter((i) => i >= 5).map((i) => [i - 5, i - 1] as [number, number]);
  H.push({ id: "H04", title: "Há redução de exposição antes das reuniões do FOMC", status: "testada", note: "5 pregões anteriores à decisão (datas oficiais do Fed).", tests: [flowWindowTest(days, "h04", "5 pregões antes do FOMC", fomc, "down")] });
  H.push(UNAVAILABLE("H05", "Há redução de exposição antes do CPI", "Indisponível: o histórico oficial de datas do CPI (2024–2026, com atrasos do shutdown de 2025) ainda não foi conferido. Nada foi estimado."));

  // divergências (janela 21)
  const regimeIdx = (r: string) => days.map((_, i) => i).filter((i) => divergence(days, i, 21)?.regime === r);
  H.push({ id: "H06", title: "Divergências positivas (preço cai, fluxo sobe) antecedem recuperações", status: "testada", note: "Regime “absorção” na janela de 21 pregões. Retorno medido a partir do fechamento seguinte.", tests: returnTests(days, "h06", "Divergência positiva", regimeIdx("absorption"), "up") });
  H.push({ id: "H07", title: "Divergências negativas (preço sobe, fluxo cai) antecedem correções", status: "testada", note: "Regime “distribuição” na janela de 21 pregões.", tests: returnTests(days, "h07", "Divergência negativa", regimeIdx("distribution"), "down") });

  const z63 = nets.map((_, i) => zScore(nets, i, 63));
  const zIdx = (f: (z: number) => boolean) => z63.map((z, i) => (z !== null && f(z) ? i : -1)).filter((i) => i >= 0);
  H.push({ id: "H08", title: "Fluxos extremos negativos são associados a possíveis capitulações", status: "testada", note: "Z-score de 63 pregões ≤ −2 (só dados até a data). Capitulação = retornos futuros melhores que o normal.", tests: returnTests(days, "h08", "Fluxo extremamente negativo", zIdx((z) => z <= -2), "up") });
  H.push({ id: "H09", title: "Fluxos extremos positivos são associados a euforia ou continuação", status: "testada", note: "Z-score de 63 pregões ≥ +2. Direção prévia neutra: o teste só informa se há diferença.", tests: returnTests(days, "h09", "Fluxo extremamente positivo", zIdx((z) => z >= 2), "none") });

  const rp = realizedProxy(days);
  const mv = rp.mvrv;
  H.push({ id: "H10", title: "ETF MVRV Proxy abaixo de 1 está associado a melhores retornos futuros", status: "parcial", note: "Usa o proxy parcial (custo médio dos fluxos líquidos, sem a base inicial do GBTC). Não é o custo real dos cotistas.", tests: returnTests(days, "h10", "MVRV Proxy < 1", mv.map((v, i) => (v !== null && v < 1 ? i : -1)).filter((i) => i >= 0), "up") });

  H.push(UNAVAILABLE("H11", "Dados on-chain + fluxos melhoram a identificação de regimes", "Indisponível: exige a série de regimes on-chain integrada ao ECCI (fase de integrações avançadas) e definição objetiva de “mudança de regime”."));
  H.push(UNAVAILABLE("H12", "O ECCI supera indicadores individuais", "Indisponível: o ECCI atual é parcial (macro, calendário e CME ausentes) e os pesos ainda não foram calibrados; testar agora seria avaliar um índice incompleto."));
  H.push(h13(days, macro));
  H.push(h14(days, macro));
  H.push(UNAVAILABLE("H15", "Parte dos fluxos positivos é explicada por arbitragem com futuros", "Indisponível: faltam open interest e basis da CME e dados da CFTC."));

  const lags = lagCorrelations(days);
  H.push({ id: "H16", title: "Os fluxos antecipam o preço ou apenas reagem a ele?", status: "testada", note: "Correlação entre o fluxo do dia t e o retorno do BTC em t+k. k>0: fluxo vem antes do retorno; k<0: fluxo vem depois. Limite de significância ≈ 1,96/√n, sem correção de autocorrelação. O fluxo de t é publicado depois do fechamento: k=0 e k<0 não são operáveis.", tests: [], lags });

  // Holm entre todos os testes com p
  const all = H.flatMap((h) => h.tests);
  const adj = holm(all.map((t) => t.p ?? NaN));
  all.forEach((t, i) => { t.pAdj = Number.isFinite(adj[i]) ? adj[i] : null; t.verdict = verdictOf(t); });
  return { hypotheses: H, n: all.length, first: days[0].date, last: days[days.length - 1].date };
}

/** Preço de referência do S&P 500 na data (último fechamento até o dia; o fechamento do dia já é público após o pregão). */
const spxAt = (m: Macro, date: string) => asOf(m.spx, date)?.v ?? null;

function h13(days: Day[], m: Macro | null): Hypothesis {
  const title = "Rebalanceamentos trimestrais dependem do desempenho relativo BTC × S&P 500";
  if (!m) return UNAVAILABLE("H13", title, "Indisponível: série do S&P 500 (FRED) não carregou agora. Nada foi estimado.");
  const xs: number[] = [], ys: number[] = [];
  for (const [a, b] of windowGroups("qend", days, 10)) {
    if (b >= days.length - 1 || a < 64) continue;
    const s0 = a - 64, s1 = a - 1; // trimestre anterior à janela: só dados já conhecidos no início dela
    const p0 = days[s0].price, p1 = days[s1].price, q0 = spxAt(m, days[s0].date), q1 = spxAt(m, days[s1].date);
    if (!p0 || !p1 || !q0 || !q1) continue;
    xs.push((p1 / p0 - q1 / q0) * 100);
    ys.push(mean(days.slice(a, b + 1).map((d) => d.net)));
  }
  const pr = pearson(xs, ys), sp = spearman(xs, ys);
  const t = pr !== null && xs.length > 2 ? pr * Math.sqrt((xs.length - 2) / Math.max(1e-12, 1 - pr * pr)) : null;
  return { id: "H13", title, status: "testada", note: "Cada ponto = um fechamento de trimestre. X: retorno do BTC menos o do S&P 500 nos 63 pregões anteriores à janela; Y: fluxo médio diário dos 10 últimos pregões do trimestre. Poucos trimestres: leitura exploratória.", tests: [],
    corrs: [{ label: "Desempenho relativo × fluxo no fechamento do trimestre", n: xs.length, pearson: pr, spearman: sp, p: t === null ? null : tPValue(t, xs.length - 2), insufficient: xs.length < MIN_N }] };
}

function h14(days: Day[], m: Macro | null): Hypothesis {
  const title = "O comportamento dos fluxos muda conforme o regime de liquidez macroeconômica";
  if (!m || m.netLiq.length < 30) return UNAVAILABLE("H14", title, "Indisponível: série de liquidez do Fed (FRED) não carregou agora. Nada foi estimado.");
  const exp: Sample = { dates: [], vals: [] }, con: Sample = { dates: [], vals: [] };
  for (let a = 0; a + 21 <= days.length; a += 21) {
    const now = asOf(m.netLiq, days[a].date, 2), ago = asOf(m.netLiq, days[a].date, 2 + 91); // publicação com defasagem; variação de ~13 semanas
    if (!now || !ago || now.date === ago.date) continue;
    const v = mean(days.slice(a, a + 21).map((d) => d.net));
    const tgt = now.v - ago.v > 0 ? exp : con;
    tgt.dates.push(days[a].date); tgt.vals.push(v);
  }
  return { id: "H14", title, status: "testada", note: "Regime no início de cada bloco de 21 pregões: liquidez líquida do Fed (ativos − Tesouro − reverse repo) subiu ou caiu nas últimas ~13 semanas, com 2 dias de defasagem de publicação. Compara o fluxo médio diário dos blocos. Direção prévia neutra.", tests: [mkTest("h14", "Liquidez em expansão × contração", "Fluxo médio diário no bloco, US$ mi", "none", exp, con)] };
}
