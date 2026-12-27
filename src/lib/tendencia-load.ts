import { validate, type ValidationOut } from "./validation-calc";
import { detectCycles, type CyclesOut } from "./cycles-calc";
import { cached, type Cached } from "./market";
import { getBtcOnchain, getHolderPrices } from "./onchain";
import { alignSeries, buildBase, type Series } from "./onchain-calc";
import { loadEcci } from "./ecci";
import { issuerOf } from "./ecci-calc";
import { getBgBands, getCmFlow, getStable, getTreasuries, getDominance, type TreasuryData } from "./participantes";
import { flowPillar, whoSold, type CohortRow, type WhoSold } from "./participantes-calc";
import { getDerivNow, getFundingDaily, getDvolDaily, saveDerivDay, loadDerivHist } from "./derivativos";
import { derivPillar, type DerivMetrics } from "./derivativos-calc";
import { futuresEnabled, getLiquidations, getLiqPanel, type LiqPanel } from "./futures";
import { getCot } from "./cftc";
import { cmeHedge } from "./ecci-ext";
import { getMacroSet, getPegStress, getKimchi, getHourly } from "./macro";
import { getQuantumNow, saveQuantumDay, loadQuantumHist } from "./quantico";
import { quantumPillar } from "./quantico-calc";
import { getCrisisSet } from "./crises";
import { crisesExtra, crisesPillar, type CrisesExtra } from "./crises-calc";
import type { QuantumNow } from "./quantico-calc";
import { macroPillar, sessionStats, type CorrRow, type LagRow, type SessionStats } from "./macro-calc";
import { chainPillar, taPillar, etfPillar, consolidate, unavailablePillar, TENDENCIA_VERSION, type Pillar, type Consolidated, type PillarId } from "./tendencia";

export interface ChartData { dates: string[]; score: (number | null)[]; price: (number | null)[] }
export interface PillarOut extends Omit<Pillar, "history"> { chart: ChartData }
export interface FlowExtra { cohorts: CohortRow[]; exchangeBtc: number | null; stableUsd: number | null; treasuries: TreasuryData | null; dominance: number | null; sources: string[]; missing: string[]; diag: string[]; sold: WhoSold | null; trava: boolean }
export interface DerivExtra { liqPanel?: LiqPanel | null; liqOff?: boolean; now: DerivMetrics | null; sources: string[]; diag: string[]; histDays: number }
export interface MacroExtra { corr: CorrRow[]; lag: LagRow[]; sessions: SessionStats | null; kimchi: { premium: number; krw: number; usd: number; fx: number } | null; sources: string[]; diag: string[] }
export interface QuantumExtra { now: QuantumNow | null; sources: string[]; diag: string[]; histDays: number }
export interface CrisesOut extends CrisesExtra { histNote: string | null }
export interface TendenciaOut {
  version: string; builtAt: number;
  pillars: Record<PillarId, PillarOut>;
  final: Consolidated;
  flowExtra: FlowExtra | null;
  derivExtra: DerivExtra | null;
  macroExtra: MacroExtra | null;
  quantumExtra: QuantumExtra | null;
  crisesExtra: CrisesOut | null;
  validation: ValidationOut | null;
  cycles: CyclesOut | null;
  sources: { chain: string | null; holders: string | null; etf: string | null };
}

const r1 = (v: number | null) => (v === null ? null : Math.round(v * 10) / 10);
const dateOf = (day: number) => new Date(day * 86400000).toISOString().slice(0, 10);

/** Reduz o histórico para o gráfico: a partir de `from`, um ponto a cada `step` dias (sempre inclui o último). */
function downsample(p: Pillar, price: Series, start: number, from: string, step: number): ChartData {
  const dates: string[] = [], score: (number | null)[] = [], px: (number | null)[] = [];
  const n = p.history.dates.length;
  for (let i = 0; i < n; i++) {
    const d = p.history.dates[i];
    if (d < from) continue;
    if ((i % step !== 0) && i !== n - 1) continue;
    const idx = Math.floor(Date.parse(`${d}T00:00:00Z`) / 86400000) - start;
    dates.push(d); score.push(r1(p.history.score[i])); px.push(idx >= 0 && idx < price.length ? price[idx] : null);
  }
  return { dates, score, price: px };
}
const out = (p: Pillar, chart: ChartData): PillarOut => { const { history, ...rest } = p; void history; return { ...rest, chart }; };

async function build(): Promise<TendenciaOut> {
  const [chainRaw, holders, ecci] = await Promise.all([getBtcOnchain(), getHolderPrices(), loadEcci()]);
  let chain: Pillar | null = null, ta: Pillar | null = null, start = 0, price: Series = [];
  const b0 = { start: 0, n: 0 };
  if (chainRaw.data) {
    const b = buildBase(chainRaw.data, { sth: holders.sth.data, lth: holders.lth.data });
    start = b.start; price = b.price; b0.start = b.start; b0.n = b.n;
    const dates = Array.from({ length: b.n }, (_, i) => dateOf(b.start + i));
    chain = chainPillar(b, dates);
    ta = taPillar(b.price, b.start, dates);
  }
  // 4º pilar: cada fonte pode falhar sozinha sem derrubar o resto
  let flow: Pillar | null = null, flowExtra: FlowExtra | null = null;
  if (chain && chainRaw.data) try {
    const [cm, stable, treas, dom, bg] = await Promise.all([getCmFlow(), getStable(), getTreasuries(), getDominance(), getBgBands()]);
    const sup = chainRaw.data.series["SplyCur"] ?? null;
    const dates = chain.history.dates;
    const toSeries = (m: [number, number][]) => alignSeries(new Map(m), b0.start, b0.n);
    const bands: Record<string, Series> = {};
    if (cm.data) for (const [k, m] of Object.entries(cm.data.bands)) bands[k] = toSeries(m);
    const bgBands: Record<string, Series> | null = bg.data ? Object.fromEntries(Object.entries(bg.data).map(([k, m]) => [k, toSeries(m)])) : null;
    const res = flowPillar({ start: b0.start, n: b0.n, dates, bands, thresholds: cm.data?.thresholds ?? [], supply: sup, price, exchange: cm.data?.exchange ? toSeries(cm.data.exchange) : null, stable: stable.data ? new Map(stable.data) : null, bgBands });
    flow = res.pillar;
    const srcs: string[] = [];
    if (cm.data && (Object.keys(bands).length || cm.data.exchange)) srcs.push("Coin Metrics");
    if (bg.data) srcs.push("BGeometrics");
    if (stable.data) srcs.push("DefiLlama");
    if (treas.data || dom.data) srcs.push("CoinGecko");
    const diag: string[] = [];
    if (!cm.data) diag.push(`Coin Metrics (faixas de saldo e corretoras): sem resposta${cm.error ? ` — ${cm.error}` : ""}.`);
    else {
      if (!cm.data.catalogOk) diag.push("Coin Metrics: o catálogo de métricas não respondeu; tentei os nomes padrão.");
      if (!Object.keys(cm.data.bands).length && !bg.data) diag.push("Coin Metrics: faixas de saldo não existem no plano gratuito (HTTP 403).");
      if (!cm.data.exchange) diag.push("Coin Metrics: saldo nas corretoras (SplyExNtv) indisponível.");
      for (const f of cm.data.failed) diag.push(`Coin Metrics falhou em ${f}.`);
    }
    if (bg.error) diag.push(`BGeometrics (faixas de saldo): ${bg.have} de 6 faixas carregadas — ${bg.error}. O plano gratuito limita a 10 pedidos por hora; as faixas que faltam são buscadas automaticamente na próxima hora.`);
    if (!stable.data) diag.push(`DefiLlama (stablecoins): sem resposta${stable.error ? ` — ${stable.error}` : ""}.`);
    if (!treas.data) diag.push(`CoinGecko (tesourarias): sem resposta${treas.error ? ` — ${treas.error}` : ""}.`);
    let sold: WhoSold | null = null;
    try { sold = whoSold({ dates, price, cohorts: res.cohortsRaw, exchange: cm.data?.exchange ? toSeries(cm.data.exchange) : null, cohortSource: bgBands && Object.keys(bgBands).length ? "BGeometrics" : "Coin Metrics", etf: ecci.ready ? { days: ecci.days, funds: ecci.funds, issuerOf } : null }); } catch { sold = null; }
    flowExtra = { sold, trava: res.trava, diag, cohorts: res.cohorts, exchangeBtc: res.exchangeBtc, stableUsd: res.stableUsd, treasuries: treas.data, dominance: dom.data?.btc ?? null, sources: srcs, missing: cm.data?.missing ?? [] };
  } catch (e) {
    // o 4º pilar nunca derruba a página: sem ele, a síntese usa os outros pilares
    console.error("[tendencia] pilar 4 falhou", e instanceof Error ? e.message : e);
    flow = null; flowExtra = { cohorts: [], exchangeBtc: null, stableUsd: null, treasuries: null, dominance: null, sources: [], missing: [], sold: null, trava: false, diag: [`Erro ao montar o pilar: ${e instanceof Error ? e.message : "desconhecido"}`] };
  }
  // 5º pilar: derivativos (Deribit). Também isolado: se falhar, a síntese segue com os outros.
  let deriv: Pillar | null = null, derivExtra: DerivExtra | null = null;
  if (chain) try {
    const [nowR, fundR, dvolR] = await Promise.all([getDerivNow(), getFundingDaily(), getDvolDaily()]);
    const diag: string[] = [];
    if (!nowR.data) diag.push(`Deribit (futuros e opções): sem resposta${nowR.error ? ` — ${nowR.error}` : ""}.`);
    if (!fundR.data) diag.push(`Deribit (histórico de financiamento): sem resposta${fundR.error ? ` — ${fundR.error}` : ""}.`);
    if (!dvolR.data) diag.push(`Deribit (DVOL): sem resposta${dvolR.error ? ` — ${dvolR.error}` : ""}.`);
    if (nowR.data) { try { saveDerivDay(Math.floor(nowR.data.at / 86400000), nowR.data); } catch (e) { console.error("[deriv] não guardei o dia", e instanceof Error ? e.message : e); } }
    const hist = loadDerivHist();
    let liq: { longUsd: number; shortUsd: number } | null = null;
    if (futuresEnabled()) try { const l = await getLiquidations("BTC", "1hour"); const pts = (l.data ?? []).slice(-24); if (pts.length) liq = { longUsd: pts.reduce((a, p) => a + p.longUsd, 0), shortUsd: pts.reduce((a, p) => a + p.shortUsd, 0) }; } catch { /* informativo */ }
    let cme: { score: number | null; value: string } | null = null;
    try { const c = cmeHedge((await getCot()).data); if (c) cme = { score: c.score, value: c.value }; } catch { /* informativo */ }
    if (nowR.data || hist.size) {
      deriv = derivPillar({ start: b0.start, n: b0.n, dates: chain.history.dates, hist, fundingDaily: fundR.data ?? [], dvolDaily: dvolR.data ?? [], price, liq, cme });
    }
    let liqPanel: LiqPanel | null = null;
    if (futuresEnabled()) try { liqPanel = (await getLiqPanel("BTC")).data; if (!liqPanel) diag.push("Coinalyze (liquidações e posições abertas): sem resposta."); } catch { /* informativo */ }
    derivExtra = { liqPanel, liqOff: !futuresEnabled(), now: nowR.data, sources: nowR.data || dvolR.data ? ["Deribit", ...(liq ? ["Coinalyze"] : []), ...(cme ? ["CFTC"] : [])] : [], diag, histDays: hist.size };
  } catch (e) {
    console.error("[tendencia] pilar 5 falhou", e instanceof Error ? e.message : e);
    deriv = null; derivExtra = { now: null, sources: [], histDays: 0, diag: [`Erro ao montar o pilar: ${e instanceof Error ? e.message : "desconhecido"}`] };
  }
  // 6º pilar: liquidez, macro e estabilidade (FRED + DefiLlama). Também isolado.
  let macro: Pillar | null = null, macroExtra: MacroExtra | null = null;
  if (chain) try {
    const [setR, pegR] = await Promise.all([getMacroSet(), getPegStress()]);
    const diag: string[] = [];
    if (!setR.data) diag.push(`FRED: sem resposta${setR.error ? ` — ${setR.error}` : ""}.`);
    else if (setR.data.failed.length) diag.push(`FRED: não responderam ${setR.data.failed.join(", ")}; as variáveis que dependem delas saem da conta.`);
    if (!pegR.data) diag.push(`DefiLlama (preço das stablecoins): sem resposta${pegR.error ? ` — ${pegR.error}` : ""}.`);
    let kimchi: MacroExtra["kimchi"] = null;
    const fx = setR.data?.series.DEXKOUS; const fxLast = fx?.length ? fx[fx.length - 1].v : null;
    try { kimchi = (await getKimchi(fxLast)).data; } catch { /* informativo */ }
    let sessions: SessionStats | null = null;
    try { const h = await getHourly(); sessions = h.data ? sessionStats(h.data) : null; if (!sessions) diag.push(`Sessões de negociação: Kraken sem resposta${h.error ? ` — ${h.error}` : ""}.`); } catch { diag.push("Sessões de negociação: Kraken sem resposta."); }
    if (!kimchi) diag.push("Prêmio coreano: sem resposta da Upbit, da Coinbase ou do câmbio dólar/won.");
    if (setR.data) {
      const r = macroPillar({ start: b0.start, n: b0.n, dates: chain.history.dates, price, fred: setR.data.series, peg: pegR.data });
      macro = r.pillar;
      macroExtra = { corr: r.corr, lag: r.lag, sessions, kimchi, diag, sources: ["FRED", ...(pegR.data ? ["DefiLlama"] : []), ...(kimchi ? ["Upbit"] : []), ...(sessions ? ["Kraken"] : [])] };
    } else macroExtra = { corr: [], lag: [], sessions, kimchi, diag, sources: [] };
  } catch (e) {
    console.error("[tendencia] pilar 6 falhou", e instanceof Error ? e.message : e);
    macro = null; macroExtra = { corr: [], lag: [], sessions: null, kimchi: null, sources: [], diag: [`Erro ao montar o pilar: ${e instanceof Error ? e.message : "desconhecido"}`] };
  }
  // 7º pilar: pós-quântico (GitHub, Delving Bitcoin e manchetes). Também isolado.
  let quantum: Pillar | null = null, quantumExtra: QuantumExtra | null = null;
  if (chain) try {
    const q = await getQuantumNow();
    const diag: string[] = [];
    if (!q.data) diag.push(`Pós-quântico: GitHub e Delving Bitcoin sem resposta${q.error ? ` — ${q.error}` : ""}.`);
    else {
      try { saveQuantumDay(Math.floor(q.data.at / 86400000), q.data); } catch (e) { console.error("[quantum] não guardei o dia", e instanceof Error ? e.message : e); }
      if (q.data.prsActive === null) diag.push("GitHub (bitcoin/bips): sem resposta agora; as variáveis de PRs ficam indisponíveis.");
      else if (q.data.prWindowDays < 30) diag.push(`GitHub (bitcoin/bips): a API devolveu só os ${q.data.prWindowDays} dias mais recentes; a contagem de 30 dias pode estar subestimada.`);
      if (q.data.topics30 === null) diag.push("Delving Bitcoin: sem resposta agora; as variáveis do fórum ficam indisponíveis.");
      if (q.data.news7 === null) diag.push("Manchetes (Google Notícias): sem resposta agora.");
      if (q.data.bip360 === null) diag.push("Status do BIP-360 não pôde ser lido agora.");
    }
    const hist = loadQuantumHist();
    if (hist.size) quantum = quantumPillar({ start: b0.start, n: b0.n, dates: chain.history.dates, hist });
    quantumExtra = { now: q.data, sources: q.data ? ["GitHub", "Delving Bitcoin", "Google Notícias"] : [], diag, histDays: hist.size };
  } catch (e) {
    console.error("[tendencia] pilar 7 falhou", e instanceof Error ? e.message : e);
    quantum = null; quantumExtra = { now: null, sources: [], histDays: 0, diag: [`Erro ao montar o pilar: ${e instanceof Error ? e.message : "desconhecido"}`] };
  }
  // 8º pilar: Termômetro de crises e bolhas (FRED/BIS, Banco Central do Brasil, Shiller). Também isolado.
  let crises: Pillar | null = null, crisesOut: CrisesOut | null = null, crisesChart: ChartData | null = null;
  if (chain) try {
    const c = await getCrisisSet();
    if (!c.data) crisesOut = { ...crisesExtra({}, [], null), histNote: null, diag: [`Termômetro de crises: fontes sem resposta${c.error ? ` — ${c.error}` : ""}.`], sources: [] };
    else {
      // grade própria desde 2000 (o Bitcoin só tem preço a partir de 2009/2010): dá para ver 2008 e outras crises; a síntese usa só o trecho em que há on-chain
      const c0 = Math.min(Math.floor(Date.parse("2000-01-01T00:00:00Z") / 86400000), b0.start), cn = b0.start + b0.n - c0;
      const full = crisesPillar({ start: c0, n: cn, dates: Array.from({ length: cn }, (_, i) => dateOf(c0 + i)), s: c.data.series });
      crises = { ...full, history: { dates: chain.history.dates, score: full.history.score.slice(b0.start - c0) } };
      const keep = (i: number) => i % 3 === 0 || i === cn - 1;
      crisesChart = { dates: full.history.dates.filter((_, i) => keep(i)), score: full.history.score.filter((_, i) => keep(i)).map(r1), price: full.history.dates.map((_, i) => { const idx = c0 + i - b0.start; return idx >= 0 && idx < price.length ? price[idx] : null; }).filter((_, i) => keep(i)) };
      crisesOut = { ...crisesExtra(c.data.series, c.data.failed, crises.available ? crises.score : null), histNote: null };
    }
  } catch (e) {
    console.error("[tendencia] pilar 8 falhou", e instanceof Error ? e.message : e);
    crises = null; crisesOut = { ...crisesExtra({}, [], null), histNote: null, sources: [], diag: [`Erro ao montar o pilar: ${e instanceof Error ? e.message : "desconhecido"}`] };
  }
  const etf = ecci.ready ? etfPillar(ecci.days, ecci.funds) : null;
  if (!chain && !etf) throw new Error("sem dados on-chain nem de ETFs");
  const final = consolidate(chain, ta, etf, start, price, flow, deriv, macro, quantum, crises);
  // validação histórica: usa o histórico diário completo (antes de reduzir para o gráfico) e só olha preços dos dias seguintes
  let validation: ValidationOut | null = null;
  try {
    const L: [string, string][] = [["total", "Nota consolidada"], ["chain", "On-chain"], ["ta", "Análise técnica"], ["etf", "ETFs"], ["flow", "Rotação de capital"], ["deriv", "Derivativos"], ["macro", "Macro"], ["quantum", "Pós-quântico"], ["crises", "Crises e bolhas"]];
    validation = validate({ dates: final.dates, price: final.price, signals: L.map(([id, label]) => ({ id, label, values: (final.series as Record<string, (number | null)[]>)[id] })) });
  } catch { validation = null; }
  let cycles: CyclesOut | null = null;
  try { cycles = detectCycles(final.dates, final.price); } catch { cycles = null; }
  const noChain = (id: PillarId, t: string) => out(unavailablePillar(id, t, "Fonte de dados indisponível agora."), { dates: [], score: [], price: [] });
  const dailyFrom = "2018-01-01";
  const mk = (p: Pillar | null, id: PillarId, t: string): PillarOut => (p ? out(p, downsample(p, price, start, dailyFrom, 3)) : noChain(id, t));
  const etfOut: PillarOut = etf ? out(etf, { dates: etf.history.dates, score: etf.history.score.map(r1), price: etf.history.dates.map((d) => { const idx = Math.floor(Date.parse(`${d}T00:00:00Z`) / 86400000) - start; return idx >= 0 && idx < price.length ? price[idx] : null; }) }) : noChain("etf", "ETFs");
  // gráfico: dia a dia desde 2018 e a cada 3 dias antes disso (mantém o último ponto), para a página não ficar pesada
  {
    const keep = final.dates.map((d, i) => d >= dailyFrom || i % 3 === 0 || i === final.dates.length - 1);
    const pick = <T,>(a: T[]) => a.filter((_, i) => keep[i]);
    final.dates = pick(final.dates); final.price = pick(final.price);
    final.series = { chain: pick(final.series.chain), ta: pick(final.series.ta), etf: pick(final.series.etf), flow: pick(final.series.flow), deriv: pick(final.series.deriv), macro: pick(final.series.macro), quantum: pick(final.series.quantum), crises: pick(final.series.crises), total: pick(final.series.total) };
  }
  final.series = { chain: final.series.chain.map(r1), ta: final.series.ta.map(r1), etf: final.series.etf.map(r1), flow: final.series.flow.map(r1), deriv: final.series.deriv.map(r1), macro: final.series.macro.map(r1), quantum: final.series.quantum.map(r1), crises: final.series.crises.map(r1), total: final.series.total.map(r1) };
  return {
    version: TENDENCIA_VERSION, builtAt: Math.floor(Date.now() / 1000),
    pillars: { chain: mk(chain, "chain", "On-chain"), ta: mk(ta, "ta", "Análise técnica"), etf: etfOut, flow: mk(flow, "flow", "Rotação de capital"), deriv: mk(deriv, "deriv", "Derivativos: futuros e opções"), macro: mk(macro, "macro", "Liquidez, macro e estabilidade"), quantum: mk(quantum, "quantum", "Pós-quântico: preparação e atenção"), crises: crises && crisesChart ? out(crises, crisesChart) : mk(crises, "crises", "Termômetro de crises e bolhas") },
    final, flowExtra, derivExtra, macroExtra, quantumExtra, crisesExtra: crisesOut, validation, cycles,
    sources: { chain: chainRaw.data ? "Coin Metrics" : null, holders: holders.sth.data && holders.lth.data ? "BGeometrics" : null, etf: ecci.ready ? "Farside Investors" : null },
  };
}

/** Cache de 30 minutos: o cálculo percorre todo o histórico on-chain e dos ETFs. */
export function loadTendencia(): Promise<Cached<TendenciaOut>> {
  return cached<TendenciaOut>("tendencia:v21", 30 * 60, build);
}
