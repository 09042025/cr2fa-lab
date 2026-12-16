import { cached, type Cached } from "./market";
import { getBtcOnchain, getHolderPrices } from "./onchain";
import { alignSeries, buildBase, type Series } from "./onchain-calc";
import { loadEcci } from "./ecci";
import { issuerOf } from "./ecci-calc";
import { getBgBands, getCmFlow, getStable, getTreasuries, getDominance, type TreasuryData } from "./participantes";
import { flowPillar, whoSold, type CohortRow, type WhoSold } from "./participantes-calc";
import { chainPillar, taPillar, etfPillar, consolidate, unavailablePillar, TENDENCIA_VERSION, type Pillar, type Consolidated, type PillarId } from "./tendencia";

export interface ChartData { dates: string[]; score: (number | null)[]; price: (number | null)[] }
export interface PillarOut extends Omit<Pillar, "history"> { chart: ChartData }
export interface FlowExtra { cohorts: CohortRow[]; exchangeBtc: number | null; stableUsd: number | null; treasuries: TreasuryData | null; dominance: number | null; sources: string[]; missing: string[]; diag: string[]; sold: WhoSold | null; trava: boolean }
export interface TendenciaOut {
  version: string; builtAt: number;
  pillars: Record<PillarId, PillarOut>;
  final: Consolidated;
  flowExtra: FlowExtra | null;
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
    const res = flowPillar({ start: b0.start, n: b0.n, dates, bands, thresholds: cm.data?.thresholds ?? [], supply: sup, exchange: cm.data?.exchange ? toSeries(cm.data.exchange) : null, stable: stable.data ? new Map(stable.data) : null, bgBands });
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
  const etf = ecci.ready ? etfPillar(ecci.days, ecci.funds) : null;
  if (!chain && !etf) throw new Error("sem dados on-chain nem de ETFs");
  const final = consolidate(chain, ta, etf, start, price, flow);
  const noChain = (id: PillarId, t: string) => out(unavailablePillar(id, t, "Fonte de dados indisponível agora."), { dates: [], score: [], price: [] });
  const dailyFrom = "2018-01-01";
  const mk = (p: Pillar | null, id: PillarId, t: string): PillarOut => (p ? out(p, downsample(p, price, start, dailyFrom, 3)) : noChain(id, t));
  const etfOut: PillarOut = etf ? out(etf, { dates: etf.history.dates, score: etf.history.score.map(r1), price: etf.history.dates.map((d) => { const idx = Math.floor(Date.parse(`${d}T00:00:00Z`) / 86400000) - start; return idx >= 0 && idx < price.length ? price[idx] : null; }) }) : noChain("etf", "ETFs");
  final.series = { chain: final.series.chain.map(r1), ta: final.series.ta.map(r1), etf: final.series.etf.map(r1), flow: final.series.flow.map(r1), total: final.series.total.map(r1) };
  return {
    version: TENDENCIA_VERSION, builtAt: Math.floor(Date.now() / 1000),
    pillars: { chain: mk(chain, "chain", "On-chain"), ta: mk(ta, "ta", "Análise técnica"), etf: etfOut, flow: mk(flow, "flow", "Participantes e rotação de capital") },
    final, flowExtra,
    sources: { chain: chainRaw.data ? "Coin Metrics" : null, holders: holders.sth.data && holders.lth.data ? "BGeometrics" : null, etf: ecci.ready ? "Farside Investors" : null },
  };
}

/** Cache de 30 minutos: o cálculo percorre todo o histórico on-chain e dos ETFs. */
export function loadTendencia(): Promise<Cached<TendenciaOut>> {
  return cached<TendenciaOut>("tendencia:v7", 30 * 60, build);
}
