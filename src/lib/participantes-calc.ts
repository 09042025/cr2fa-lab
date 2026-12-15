import type { Series } from "./onchain-calc";
import { alignSeries } from "./onchain-calc";
import { change, clamp, map1, map2, nf, pillarFrom, vs, type Pillar, type VarDef } from "./tendencia";

/** Cálculo (puro, testável) do 4º pilar: quem está comprando/vendendo por faixa de saldo, corretoras e rotação para/de stablecoins. */

export interface Cohort { id: "whale" | "shark" | "mid" | "retail"; label: string; range: string; series: Series }
export interface CohortRow { id: Cohort["id"]; label: string; range: string; btc: number | null; pctSupply: number | null; ch30: number | null; ch90: number | null }

const sub = (a: Series, b: Series): Series => map2(a, b, (x, y) => x - y);

/** Monta as 4 faixas a partir dos "supply com saldo ≥ X BTC" (acumulados) e do supply total. */
export function buildCohorts(bands: Record<string, Series>, thresholds: { name: string; btc: number }[], supply: Series | null): Cohort[] {
  const ge = (min: number): { btc: number; s: Series; name: string } | null => {
    const c = thresholds.filter((t) => t.btc >= min).sort((a, b) => a.btc - b.btc)[0];
    return c && bands[c.name] ? { btc: c.btc, s: bands[c.name], name: c.name } : null;
  };
  const w = ge(1000), sh = ge(100), md = ge(10);
  const out: Cohort[] = [];
  const approx = (name: string) => (name.includes("1in") ? "≈ " : "");
  const fmtN = (n: number) => n.toLocaleString("pt-BR", { maximumFractionDigits: 0 });
  if (w) out.push({ id: "whale", label: "Baleias", range: `saldo ≥ ${approx(w.name)}${fmtN(w.btc)} BTC`, series: w.s });
  if (w && sh && sh.btc < w.btc) out.push({ id: "shark", label: "Tubarões", range: `${approx(sh.name)}${fmtN(sh.btc)} a ${approx(w.name)}${fmtN(w.btc)} BTC`, series: sub(sh.s, w.s) });
  if (sh && md && md.btc < sh.btc) out.push({ id: "mid", label: "Médios", range: `${approx(md.name)}${fmtN(md.btc)} a ${approx(sh.name)}${fmtN(sh.btc)} BTC`, series: sub(md.s, sh.s) });
  if (md && supply) out.push({ id: "retail", label: "Varejo", range: `saldo < ${approx(md.name)}${fmtN(md.btc)} BTC`, series: sub(supply, md.s) });
  return out;
}

/** Faixas prontas (BTC por faixa de saldo) da BGeometrics: baleias = 1.000–10.000 + acima de 10.000, etc. */
export function buildCohortsFromBands(b: Record<string, Series>): Cohort[] {
  const add = (x: Series | undefined, y: Series | undefined): Series | null => (x && y ? map2(x, y, (p, q) => p + q) : null);
  const whale = add(b.b1k_10k, b.o10k) ?? b.b1k_10k ?? null;
  const out: Cohort[] = [];
  if (whale) out.push({ id: "whale", label: "Baleias", range: "saldo ≥ 1.000 BTC", series: whale });
  if (b.b100_1k) out.push({ id: "shark", label: "Tubarões", range: "100 a 1.000 BTC", series: b.b100_1k });
  if (b.b10_100) out.push({ id: "mid", label: "Médios", range: "10 a 100 BTC", series: b.b10_100 });
  const retail = add(b.u1, b.b1_10);
  if (retail) out.push({ id: "retail", label: "Varejo", range: "saldo < 10 BTC", series: retail });
  return out;
}

const lastIdx = (s: Series) => { for (let i = s.length - 1; i >= 0; i--) if (s[i] !== null) return i; return -1; };
const relChange = (s: Series, i: number, lag: number) => { const p = i >= lag ? s[i - lag] : null, c = s[i]; return c === null || p === null || p <= 0 ? null : c / p - 1; };

export function cohortTable(cohorts: Cohort[], supply: Series | null): CohortRow[] {
  return cohorts.map((c) => {
    const i = lastIdx(c.series), sp = supply && i >= 0 ? supply[i] : null;
    const btc = i >= 0 ? c.series[i] : null;
    return { id: c.id, label: c.label, range: c.range, btc, pctSupply: btc !== null && sp ? btc / sp : null, ch30: i >= 0 ? relChange(c.series, i, 30) : null, ch90: i >= 0 ? relChange(c.series, i, 90) : null };
  });
}

export interface FlowInput {
  start: number; n: number; dates: string[];
  bands: Record<string, Series>; thresholds: { name: string; btc: number }[];
  supply: Series | null; exchange: Series | null; stable: Map<number, number> | null;
  bgBands?: Record<string, Series> | null;
}
const pct = (x: number) => `${x > 0 ? "+" : ""}${nf(1)(x * 100)}%`;

export function flowPillar(inp: FlowInput): { pillar: Pillar; cohorts: CohortRow[]; exchangeBtc: number | null; stableUsd: number | null } {
  const { n } = inp;
  const cohorts = inp.bgBands && Object.keys(inp.bgBands).length ? buildCohortsFromBands(inp.bgBands) : buildCohorts(inp.bands, inp.thresholds, inp.supply);
  const by = (id: Cohort["id"]) => cohorts.find((c) => c.id === id)?.series ?? null;
  const defs: VarDef[] = [];
  const G1 = "Quem compra e vende (faixas de saldo)", G2 = "Corretoras", G3 = "Rotação de capital";
  const chg = (s: Series | null, lag: number) => (s ? change(s, lag) : null);
  const whale = by("whale"), shark = by("shark"), mid = by("mid"), retail = by("retail");
  const sigVar = (id: string, label: string, group: string, w: number, rule: string, base: Series | null, lag: number, scale: number, sign = 1) => {
    const raw = chg(base, lag);
    defs.push(raw ? vs(id, label, group, w, rule, raw, map1(raw, (x) => clamp((sign * x) / scale)), pct) : { id, label, group, weight: w, rule: "dado de origem indisponível agora", raw: null, sig: null, fmt: pct });
  };
  sigVar("whales30", "Baleias: variação do saldo em 30 dias", G1, 1, "+2% ou mais = +1 (acumulando); −2% ou menos = −1 (distribuindo)", whale, 30, 0.02);
  sigVar("sharks30", "Tubarões: variação do saldo em 30 dias", G1, 1, "+3% ou mais = +1; −3% ou menos = −1", shark, 30, 0.03);
  sigVar("mid30", "Médios: variação do saldo em 30 dias", G1, 0.5, "+3% ou mais = +1; −3% ou menos = −1", mid, 30, 0.03);
  const rr = chg(retail, 30);
  defs.push({ id: "retail30", label: "Varejo: variação do saldo em 30 dias", group: G1, weight: 0, rule: "informativo (varejo comprando forte costuma ser fim de ciclo; não pontua)", raw: rr, sig: null, fmt: pct });
  const wr = whale && retail ? map2(chg(whale, 30) ?? [], rr ?? [], (a, b) => a - b) : null;
  defs.push(wr && wr.some((x) => x !== null) ? vs("whale_vs_retail", "Baleias menos varejo (30 dias, pontos %)", G1, 0.5, "baleias comprando mais que o varejo = favorável; 3 p.p. de diferença = ±1", wr, map1(wr, (x) => clamp(x / 0.03)), pct) : { id: "whale_vs_retail", label: "Baleias menos varejo (30 dias, pontos %)", group: G1, weight: 0.5, rule: "dado de origem indisponível agora", raw: null, sig: null, fmt: pct });
  sigVar("exch30", "Saldo nas corretoras: variação em 30 dias", G2, 1, "saída de moedas das corretoras (−3% ou menos) = +1; entrada (+3%) = −1", inp.exchange, 30, 0.03, -1);
  sigVar("exch90", "Saldo nas corretoras: variação em 90 dias", G2, 0.5, "saída de 6% ou mais = +1; entrada de 6% = −1", inp.exchange, 90, 0.06, -1);
  const stable = inp.stable ? alignSeries(inp.stable, inp.start, n) : null;
  sigVar("stable30", "Oferta de stablecoins: variação em 30 dias", G3, 1, "+4% ou mais = +1 (capital novo esperando para comprar); −4% = −1", stable, 30, 0.04);
  sigVar("stable90", "Oferta de stablecoins: variação em 90 dias", G3, 0.5, "+8% ou mais = +1; −8% = −1", stable, 90, 0.08);
  const notEv = [
    { label: "Nomes de corretoras, baleias e fundos on-chain", why: "identificar carteiras por nome exige base de endereços rotulados paga (Glassnode, Arkham, CryptoQuant); as faixas de saldo mostram o comportamento por tamanho, não a identidade" },
    { label: "Faixa de baleias inclui corretoras, custodiantes de ETFs e tesourarias", why: "carteiras com 1.000 BTC ou mais misturam todos esses grupos; por isso a leitura vem acompanhada do saldo nas corretoras e do fluxo dos ETFs (pilar ETFs)" },
    { label: "Fluxo líquido diário entrando/saindo das corretoras", why: "métrica de fluxo não está no plano gratuito da Coin Metrics; usamos a variação do saldo total nas corretoras" },
    { label: "Tesourarias corporativas na nota", why: "a lista é mostrada, mas não pontua: a fonte pública não traz histórico diário" },
  ];
  const pillar = pillarFrom("flow", "Participantes e rotação de capital", defs, inp.dates, notEv, 0.3);
  const lastOf = (s: Series | null) => { if (!s) return null; const i = lastIdx(s); return i >= 0 ? s[i] : null; };
  return { pillar, cohorts: cohortTable(cohorts, inp.supply), exchangeBtc: lastOf(inp.exchange), stableUsd: lastOf(stable) };
}
