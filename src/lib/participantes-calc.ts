import { rollingPercentile } from "./derivativos-calc";
import type { Series } from "./onchain-calc";
import { alignSeries } from "./onchain-calc";
import { usdMi } from "./fmt-usd";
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
  supply: Series | null; exchange: Series | null; stable: Map<number, number> | null; price?: Series | null;
  bgBands?: Record<string, Series> | null;
}
const pct = (x: number) => `${x > 0 ? "+" : ""}${nf(1)(x * 100)}%`;

export function flowPillar(inp: FlowInput): { pillar: Pillar; trava: boolean; cohortsRaw: Cohort[]; cohorts: CohortRow[]; exchangeBtc: number | null; stableUsd: number | null } {
  const { n } = inp;
  const cohorts = inp.bgBands && Object.keys(inp.bgBands).length ? buildCohortsFromBands(inp.bgBands) : buildCohorts(inp.bands, inp.thresholds, inp.supply);
  const by = (id: Cohort["id"]) => cohorts.find((c) => c.id === id)?.series ?? null;
  const defs: VarDef[] = [];
  const G1 = "Quem compra e vende (faixas de saldo)", G2 = "Corretoras", G3 = "Rotação de capital";
  const chg = (s: Series | null, lag: number) => (s ? change(s, lag) : null);
  const whale = by("whale"), shark = by("shark"), mid = by("mid"), retail = by("retail");
  // Trava: variação do saldo das corretoras acima de 5% em 30 dias não é movimento de mercado normal; costuma ser carteiras
  // reclassificadas ou transferências internas (ex.: Binance, 06/12/2026). Nessas datas o sinal das corretoras e das baleias sai da conta.
  const exch30 = chg(inp.exchange, 30);
  const flagged = (i: number) => { const x = exch30?.[i]; return x !== null && x !== undefined && Math.abs(x) > 0.05; };
  const sigVar = (id: string, label: string, group: string, w: number, rule: string, base: Series | null, lag: number, scale: number, sign = 1, guarded = false) => {
    const raw = chg(base, lag);
    defs.push(raw ? vs(id, label, group, w, rule, raw, raw.map((x, i) => (x === null || !Number.isFinite(x) || (guarded && flagged(i)) ? null : clamp((sign * x) / scale))), pct) : { id, label, group, weight: w, rule: "dado de origem indisponível agora", raw: null, sig: null, fmt: pct });
  };
  sigVar("whales30", "Baleias: variação do saldo em 30 dias", G1, 1, "+2% ou mais = +1 (acumulando); −2% ou menos = −1 (distribuindo)", whale, 30, 0.02, 1, true);
  sigVar("sharks30", "Tubarões: variação do saldo em 30 dias", G1, 1, "+3% ou mais = +1; −3% ou menos = −1", shark, 30, 0.03, 1, false);
  sigVar("mid30", "Médios: variação do saldo em 30 dias", G1, 0.5, "+3% ou mais = +1; −3% ou menos = −1", mid, 30, 0.03);
  const rr = chg(retail, 30);
  defs.push({ id: "retail30", label: "Varejo: variação do saldo em 30 dias", group: G1, weight: 0, rule: "informativo (varejo comprando forte costuma ser fim de ciclo; não pontua)", raw: rr, sig: null, fmt: pct });
  const wr = whale && retail ? map2(chg(whale, 30) ?? [], rr ?? [], (a, b) => a - b) : null;
  defs.push(wr && wr.some((x) => x !== null) ? vs("whale_vs_retail", "Baleias menos varejo (30 dias, pontos %)", G1, 0.5, "baleias comprando mais que o varejo = favorável; 3 p.p. de diferença = ±1", wr, wr.map((x, i) => (x === null || flagged(i) ? null : clamp(x / 0.03))), pct) : { id: "whale_vs_retail", label: "Baleias menos varejo (30 dias, pontos %)", group: G1, weight: 0.5, rule: "dado de origem indisponível agora", raw: null, sig: null, fmt: pct });
  sigVar("exch30", "Saldo nas corretoras: variação em 30 dias", G2, 1, "saída de moedas das corretoras (−3% ou menos) = +1; entrada (+3%) = −1", inp.exchange, 30, 0.03, -1, true);
  sigVar("exch90", "Saldo nas corretoras: variação em 90 dias", G2, 0.5, "saída de 6% ou mais = +1; entrada de 6% = −1", inp.exchange, 90, 0.06, -1, true);
  const stable = inp.stable ? alignSeries(inp.stable, inp.start, n) : null;
  sigVar("stable30", "Oferta de stablecoins: variação em 30 dias", G3, 1, "+4% ou mais = +1 (capital novo esperando para comprar); −4% = −1", stable, 30, 0.04);
  sigVar("stable90", "Oferta de stablecoins: variação em 90 dias", G3, 0.5, "+8% ou mais = +1; −8% = −1", stable, 90, 0.08);
  // SSR (stablecoin supply ratio): valor de mercado do BTC ÷ oferta de stablecoins. SSR baixo = muito "pólvora seca" frente ao tamanho do Bitcoin.
  if (stable && inp.supply && inp.price) {
    const ssr: Series = inp.price.map((p, i) => { const sp = inp.supply?.[i], st = stable[i]; return p !== null && p !== undefined && sp !== null && sp !== undefined && st !== null && st > 0 ? (p * sp) / st : null; });
    const sig = rollingPercentile(ssr, 1825).map((q) => (q === null ? null : (50 - q) / 50));
    defs.push(vs("ssr", "SSR: valor de mercado do Bitcoin ÷ oferta de stablecoins (percentil em 5 anos)", G3, 0.5, "SSR baixo frente ao próprio histórico = muito capital esperando (favorável); alto = pouco (desfavorável)", ssr, sig, (x) => nf(1)(x)));
  }
  const notEv = [
    { label: "Nomes de corretoras, baleias e fundos on-chain", why: "identificar carteiras por nome exige base de endereços rotulados paga (Glassnode, Arkham, CryptoQuant); as faixas de saldo mostram o comportamento por tamanho, não a identidade" },
    { label: "Faixa de baleias inclui corretoras, custodiantes de ETFs e tesourarias", why: "carteiras com 1.000 BTC ou mais misturam todos esses grupos; por isso a leitura vem acompanhada do saldo nas corretoras e do fluxo dos ETFs (pilar ETFs)" },
    { label: "Fluxo líquido diário entrando/saindo das corretoras", why: "métrica de fluxo não está no plano gratuito da Coin Metrics; usamos a variação do saldo total nas corretoras" },
    { label: "Tesourarias corporativas na nota", why: "a lista é mostrada, mas não pontua: a fonte pública não traz histórico diário" },
  ];
  const pillarBase = pillarFrom("flow", "Participantes e rotação de capital", defs, inp.dates, notEv, 0.3);
  const lastI = pillarBase.lastDate ? inp.dates.indexOf(pillarBase.lastDate) : -1;
  const trava = lastI >= 0 && flagged(lastI);
  const pillar: Pillar = trava ? { ...pillarBase, vars: pillarBase.vars.map((r) => (["whales30", "whale_vs_retail", "exch30", "exch90"].includes(r.id) ? { ...r, note: "ignorado agora: o saldo das corretoras variou mais de 5% em 30 dias, o que sugere carteiras reclassificadas ou transferências internas, não compra ou venda" } : r)) } : pillarBase;
  const lastOf = (s: Series | null) => { if (!s) return null; const i = lastIdx(s); return i >= 0 ? s[i] : null; };
  return { pillar, trava, cohortsRaw: cohorts, cohorts: cohortTable(cohorts, inp.supply), exchangeBtc: lastOf(inp.exchange), stableUsd: lastOf(stable) };
}

/* ---------- Quem vendeu na queda? ---------- */
export interface WhoMember { name: string; usdMi: number }
export interface WhoRow { id: string; label: string; btc: number | null; usdMi: number | null; detail: string; identified: boolean; source: { name: string; url: string; how: string }; who: string; members?: WhoMember[] }
export interface WhoSold { from: string; to: string; priceFrom: number | null; priceTo: number | null; dropPct: number | null; rows: WhoRow[]; verdict: string; caveats: string[]; avgPrice: number | null }

const valAt = (s: Series | null, i: number): number | null => { if (!s) return null; for (let k = i; k >= Math.max(0, i - 3); k--) if (s[k] !== null && s[k] !== undefined) return s[k] as number; return null; };
const nbr = (v: number) => Math.round(v).toLocaleString("pt-BR");

/** Estimativa por grupos (não por nomes): quanto cada grupo reduziu ou aumentou entre o topo recente e hoje. */
export function whoSold(inp: { dates: string[]; price: Series; cohorts: Cohort[]; exchange: Series | null; cohortSource?: "BGeometrics" | "Coin Metrics"; etf: { days: { date: string; net?: number; btcEq: number | null; byFund: (number | null)[] }[]; funds: string[]; issuerOf: (t: string) => string } | null }): WhoSold | null {
  const { dates, price } = inp;
  let last = price.length - 1; while (last >= 0 && (price[last] === null || price[last] === undefined)) last--;
  if (last < 40) return null;
  let peak = Math.max(0, last - 90);
  for (let i = peak; i <= last; i++) if ((price[i] as number) > (price[peak] as number)) peak = i;
  const pFrom = (price[peak] as number) ?? null, pTo = price[last] as number;
  const drop = pFrom ? pTo / pFrom - 1 : null;
  const from = drop !== null && drop <= -0.05 && last - peak >= 3 ? peak : last - 30;
  const priceFrom = price[from] ?? null;
  const win = price.slice(from, last + 1).filter((x): x is number => x !== null && x !== undefined && x > 0);
  const avgPx = win.length ? win.reduce((a, b) => a + b, 0) / win.length : null; // preço médio da janela, para converter BTC em dólares
  const toUsd = (btc: number | null) => (btc !== null && avgPx !== null ? (btc * avgPx) / 1e6 : null);
  const dropPct = priceFrom ? pTo / priceFrom - 1 : null;
  const rows: WhoRow[] = [];
  if (inp.etf) {
    const win = inp.etf.days.filter((d) => d.date >= dates[from]);
    const btc = win.reduce((s, d) => s + (d.btcEq ?? 0), 0);
    const netUsd = win.every((d) => typeof d.net === "number") ? win.reduce((s, d) => s + (d.net as number), 0) : null; // US$ mi realmente movimentados pelos fundos
    const by = new Map<string, number>();
    inp.etf.funds.forEach((t, k) => { const v = win.reduce((s, d) => s + (d.byFund[k] ?? 0), 0); by.set(inp.etf!.issuerOf(t), (by.get(inp.etf!.issuerOf(t)) ?? 0) + v); });
    const perFund = inp.etf.funds.map((t, k) => ({ name: `${t} (${inp.etf!.issuerOf(t)})`, usdMi: win.reduce((s, d) => s + (d.byFund[k] ?? 0), 0) })).filter((m) => m.usdMi !== 0).sort((a, b) => a.usdMi - b.usdMi);
    const top = [...by.entries()].sort((a, b) => a[1] - b[1]).filter((e) => e[1] < 0).slice(0, 3).map(([n, v]) => `${n} −US$ ${nbr(Math.abs(v))} mi`).join(" · ");
    rows.push({ id: "etf", label: "ETFs (emissores identificados)", btc, usdMi: netUsd ?? toUsd(btc), detail: top ? `fluxo dos pregões do período, em BTC equivalente. Maiores saídas: ${top}` : "fluxo dos pregões do período, em BTC equivalente", identified: true, source: { name: "Farside Investors (fluxo diário dos ETFs spot dos EUA)", url: "https://farside.co.uk/btc/", how: "Cada fundo divulga entradas e saídas por pregão; somamos os pregões do período." }, who: "Fundos identificados por ticker e emissor. Vendedores e compradores aqui são os investidores de cada ETF, que não são identificados individualmente.", members: perFund });
  }
  for (const c of inp.cohorts) {
    const a = valAt(c.series, from), b = valAt(c.series, last);
    const bgPath: Record<string, string> = { whale: "coins-addr-10K-1K-BTC + coins-addr-10K-BTC", shark: "coins-addr-1K-100-BTC", mid: "coins-addr-100-10-BTC", retail: "coins-addr-10-1-BTC + coins-addr-1-BTC" };
    const who: Record<string, string> = { whale: "Carteiras sem nome. Inclui corretoras, custodiantes de ETFs (ex.: Coinbase Custody), tesourarias de empresas, fundos e investidores individuais grandes; o dado gratuito não separa esses grupos.", shark: "Carteiras sem nome: investidores grandes, mesas, empresas pequenas e parte das corretoras.", mid: "Carteiras sem nome: investidores médios e carteiras de serviços.", retail: "Carteiras sem nome: milhões de pequenos investidores e carteiras de serviços." };
    const viaBg = (inp.cohortSource ?? "BGeometrics") === "BGeometrics";
    rows.push({ source: { name: viaBg ? "BGeometrics (bitcoin-data.com), plano gratuito" : "Coin Metrics, API comunitária", url: viaBg ? "https://bitcoin-data.com" : "https://docs.coinmetrics.io", how: viaBg ? `BTC mantido por carteiras da faixa, por dia (${bgPath[c.id] ?? ""}); variação entre o início e o fim do período.` : "Supply por faixa de saldo, por dia; variação entre o início e o fim do período." }, who: who[c.id] ?? "Carteiras sem nome.", id: c.id, label: `${c.label} (${c.range})`, btc: a !== null && b !== null ? b - a : null, usdMi: a !== null && b !== null ? toUsd(b - a) : null, detail: "variação do saldo da faixa (endereços, não identidade)", identified: false });
  }
  const ea = valAt(inp.exchange, from), eb = valAt(inp.exchange, last);
  const exDelta = ea !== null && eb !== null ? eb - ea : null;
  const exPct = ea && exDelta !== null ? exDelta / ea : null;
  rows.push({ source: { name: "Coin Metrics, API comunitária (SplyExNtv)", url: "https://docs.coinmetrics.io", how: "Soma do BTC em carteiras que a Coin Metrics identifica como corretoras, por dia; variação entre o início e o fim do período." }, who: "Conjunto das corretoras que a Coin Metrics rotula, sem divisão por corretora no plano gratuito. Queda do saldo = saques (moedas saindo para carteiras próprias ou custódia), o que reduz a oferta pronta para venda e é lido como positivo; alta do saldo = depósitos, normalmente para vender, lido como negativo. Atenção: carteiras reclassificadas ou transferências internas (ex.: Binance em 06/12/2026) fazem o saldo variar sem haver saque ou depósito real; quando a variação passa de 5% em 30 dias o cálculo da nota ignora essa variável.", id: "exch", label: "Saldo nas corretoras", btc: exDelta, usdMi: toUsd(exDelta), detail: "aqui o sinal é invertido: saída das corretoras (negativo, verde) = saques para carteira própria, menos BTC à venda, leitura positiva; entrada (positivo, vermelho) = depósitos, em geral para vender, pressão de venda. Não conta como \"quem vendeu\"", identified: false });
  const caveats: string[] = ["Valores em dólar: os ETFs são o dinheiro realmente movimentado pelos fundos; os demais grupos são BTC × preço médio do período (estimativa).", "É uma estimativa por grupos de tamanho: nenhum dado gratuito identifica quem vendeu, e quem vende no prejuízo ou no lucro só aparece com dados de custo por carteira (pago).", "Cada BTC vendido tem um comprador do outro lado: uma faixa reduzir não significa que o mercado vendeu mais do que comprou."];
  const suspect = exPct !== null && Math.abs(exPct) > 0.05;
  if (suspect) caveats.unshift("O saldo das corretoras mudou mais de 5% no período, o que sugere carteiras reclassificadas ou transferências internas (ex.: Binance em 06/12/2026). As linhas de corretoras e de baleias provavelmente não refletem compra ou venda.");
  const reducers = rows.filter((r) => r.id !== "exch" && r.btc !== null && r.btc < 0 && !(suspect && r.id === "whale")).sort((a, b) => (a.btc as number) - (b.btc as number));
  const verdict = reducers.length
    ? `De ${dates[from].split("-").reverse().join("/")} a ${dates[last].split("-").reverse().join("/")} (preço ${dropPct === null ? "—" : `${(dropPct * 100).toFixed(1).replace(".", ",")}%`}), quem mais reduziu posição entre os grupos medidos: ${reducers.slice(0, 2).map((r) => `${r.label.split(" (")[0]} (${nbr(r.btc as number)} BTC${r.usdMi !== null ? `, ${usdMi(r.usdMi, true)}` : ""})`).join(" e ")}.`
    : "Nenhum grupo medido reduziu posição no período.";
  return { from: dates[from], to: dates[last], priceFrom, priceTo: pTo, dropPct, rows, verdict, caveats, avgPrice: avgPx };
}
