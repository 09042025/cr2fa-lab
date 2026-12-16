import { clamp, nf, nulls, pillarFrom, v, vs, type Pillar, type VarDef } from "./tendencia";
import { interp, rollingPercentile } from "./derivativos-calc";
import type { Series } from "./onchain-calc";
import type { Obs } from "./fred";

/**
 * 6º pilar: liquidez, macro e estabilidade. Fonte: FRED (histórico diário, sem custo) e DefiLlama.
 * Cada série entra com defasagem de publicação (sem olhar o futuro). Regras por faixas fixas, sem otimização e sem backtest.
 */
const DAY = 86400000;
const dayOf = (date: string) => Math.floor(Date.parse(`${date}T00:00:00Z`) / DAY);

/** Leva observações para a grade diária: em cada dia vale a última observação já divulgada (data + lag), até `maxAge` dias depois dela. */
export function alignAsOf(obs: Obs[] | undefined, start: number, n: number, lag: number, maxAge: number): Series {
  const out = nulls(n);
  if (!obs?.length) return out;
  let k = -1;
  for (let i = 0; i < n; i++) {
    while (k + 1 < obs.length && dayOf(obs[k + 1].date) + lag <= start + i) k++;
    out[i] = k >= 0 && start + i - dayOf(obs[k].date) <= maxAge ? obs[k].v : null;
  }
  return out;
}
const rel = (s: Series, lag: number): Series => s.map((x, i) => { const p = i >= lag ? s[i - lag] : null; return x === null || p === null || p === 0 ? null : x / p - 1; });
const diff = (s: Series, lag: number): Series => s.map((x, i) => { const p = i >= lag ? s[i - lag] : null; return x === null || p === null ? null : x - p; });
const pctSigma = (s: Series, win: number): Series => rollingPercentile(s, win).map((p) => (p === null ? null : p / 50 - 1));

/** Correlação de Pearson dos retornos entre observações consecutivas da série `other` (dias úteis), nos últimos `win` dias corridos. */
export function rollingCorr(btc: Series, other: Series, win: number): Series {
  const n = btc.length, out = nulls(n);
  const pairs: { i: number; a: number; b: number }[] = [];
  let prev = -1;
  for (let i = 0; i < n; i++) {
    const o = other[i], b = btc[i];
    if (o === null || b === null) continue;
    if (prev < 0) { prev = i; continue; }
    if (o !== other[prev]) {
      const ob = other[prev], bb = btc[prev];
      if (ob !== null && bb !== null && ob > 0 && bb > 0) pairs.push({ i, a: b / bb - 1, b: o / ob - 1 });
      prev = i;
    }
    const lo = i - win; let j = pairs.length - 1; const w: typeof pairs = [];
    while (j >= 0 && pairs[j].i > lo) { w.push(pairs[j]); j--; }
    if (w.length >= 15) {
      const ma = w.reduce((s, p) => s + p.a, 0) / w.length, mb = w.reduce((s, p) => s + p.b, 0) / w.length;
      let sab = 0, saa = 0, sbb = 0;
      for (const p of w) { sab += (p.a - ma) * (p.b - mb); saa += (p.a - ma) ** 2; sbb += (p.b - mb) ** 2; }
      out[i] = saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : null;
    }
  }
  return out;
}

export interface MacroInput { start: number; n: number; dates: string[]; price: Series; fred: Record<string, Obs[]>; peg: { maxDev: number; coin: string } | null }
export interface CorrRow { label: string; c30: number | null; c90: number | null; c180: number | null }
const lastVal = (s: Series) => { for (let i = s.length - 1; i >= 0; i--) if (s[i] !== null) return s[i]; return null; };

export const SIGM = {
  m2: (x: number) => interp([[-0.02, -1], [0, -0.4], [0.04, 0.3], [0.08, 0.8]], x),
  hy: (x: number) => interp([[2.5, 0.5], [3.5, 0.3], [4.5, -0.2], [6, -0.8], [8, -1]], x),
  vix: (x: number) => interp([[12, 0.3], [18, 0.1], [25, -0.4], [35, -1]], x),
  peg: (x: number) => interp([[0.002, 0.1], [0.005, -0.3], [0.01, -1]], x),
  dollar: (chg: number) => clamp(-chg / 0.05),
  realYield: (dpp: number) => clamp(-dpp / 0.5),
};

export interface LagRow { lag: number; all: number | null; first: number | null; second: number | null; n: number; verdict: "consistente" | "instável" | "fraca" | "indisponível" }
const corr2 = (a: number[], b: number[]): number | null => {
  if (a.length < 12) return null;
  const ma = a.reduce((s, x) => s + x, 0) / a.length, mb = b.reduce((s, x) => s + x, 0) / b.length;
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < a.length; i++) { sab += (a[i] - ma) * (b[i] - mb); saa += (a[i] - ma) ** 2; sbb += (b[i] - mb) ** 2; }
  return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : null;
};
/**
 * Teste de defasagem (o PDF pede testar 0 a 180 dias em vez de supor 90): correlação entre a variação de 30 dias da liquidez líquida do Fed
 * `lag` dias antes e o retorno de 30 dias do Bitcoin, em pontos mensais sem sobreposição, no período todo e em cada metade (validação fora da amostra).
 * Descritivo: não prova causalidade e não controla tendências comuns.
 */
export function lagScan(liq: Series, price: Series, lags = [0, 30, 60, 90, 120, 150, 180]): LagRow[] {
  const n = price.length, ch = rel(liq, 30);
  return lags.map((lag) => {
    const xs: number[] = [], ys: number[] = [];
    for (let t = n - 1; t - lag - 30 >= 0; t -= 30) {
      const x = ch[t - lag], p1 = price[t], p0 = price[t - 30];
      if (x === null || p1 === null || p0 === null || p0 <= 0 || p1 <= 0) continue;
      xs.unshift(x); ys.unshift(Math.log(p1 / p0));
    }
    const h = xs.length >> 1;
    const all = corr2(xs, ys), first = corr2(xs.slice(0, h), ys.slice(0, h)), second = corr2(xs.slice(h), ys.slice(h));
    const verdict: LagRow["verdict"] = all === null || first === null || second === null ? "indisponível" : Math.abs(all) < 0.15 ? "fraca" : Math.sign(first) === Math.sign(second) && Math.abs(first) >= 0.1 && Math.abs(second) >= 0.1 ? "consistente" : "instável";
    return { lag, all, first, second, n: xs.length, verdict };
  });
}

export function macroPillar(inp: MacroInput): { pillar: Pillar; corr: CorrRow[]; lag: LagRow[] } {
  const { start, n } = inp;
  const al = (id: string, lag: number, maxAge: number) => alignAsOf(inp.fred[id], start, n, lag, maxAge);
  const GL = "Liquidez", GE = "Estabilidade e risco", GC = "Correlações";
  const defs: VarDef[] = [];
  const netliq = al("NETLIQ", 1, 21);
  const nl13 = rel(netliq, 91);
  defs.push(vs("netliq", "Liquidez líquida do Fed: variação em 13 semanas (percentil em 5 anos)", GL, 1, "variação alta frente ao próprio histórico = favorável; baixa = desfavorável (percentil 0 a 100 vira −1 a +1)", nl13, pctSigma(nl13, 1825), (x) => `${x >= 0 ? "+" : "−"}${nf(1)(Math.abs(x) * 100)}%`));
  const m2 = al("M2SL", 45, 120);
  defs.push(v("m2", "Oferta de moeda M2 dos EUA: variação em 12 meses", GL, 0.5, "acima de 4% ao ano = favorável; negativa = desfavorável (−1 em −2%)", rel(m2, 365), SIGM.m2, (x) => `${x >= 0 ? "+" : "−"}${nf(1)(Math.abs(x) * 100)}%`));
  const wres = al("WRESBAL", 2, 21);
  defs.push(v("reserves", "Reservas bancárias nos EUA: variação em 13 semanas", GL, 0.5, "alta de 5% = +1 (mais liquidez no sistema); queda de 5% = −1", rel(wres, 91), (x) => clamp(x / 0.05), (x) => `${x >= 0 ? "+" : "−"}${nf(1)(Math.abs(x) * 100)}%`));
  defs.push(v("sofr", "SOFR (custo de financiamento de curto prazo)", GL, 0, "informativo", al("SOFR", 1, 10), null, (x) => `${nf(2)(x)}% ao ano`));
  const usd = al("DTWEXBGS", 7, 21);
  defs.push(v("dollar", "Dólar amplo (índice do Fed): variação em 90 dias", GL, 1, "dólar caindo 5% = +1 (favorável ao Bitcoin); subindo 5% = −1", rel(usd, 90), SIGM.dollar, (x) => `${x >= 0 ? "+" : "−"}${nf(1)(Math.abs(x) * 100)}%`));
  const ry = al("DFII10", 1, 10);
  defs.push(v("realyield", "Juro real de 10 anos dos EUA: variação em 90 dias (pontos)", GL, 1, "queda de 0,5 ponto = +1; alta de 0,5 ponto = −1", diff(ry, 90), SIGM.realYield, (x) => `${x >= 0 ? "+" : "−"}${nf(2)(Math.abs(x))} pp`));
  const hy = al("BAMLH0A0HYM2", 1, 10);
  defs.push(v("hy", "Spread de crédito High Yield (ICE BofA)", GE, 1, "abaixo de 3,5 = favorável; acima de 6 = estresse (−0,8); 8 = −1", hy, SIGM.hy, (x) => `${nf(2)(x)} pontos`));
  const vix = al("VIXCLS", 1, 10);
  defs.push(v("vix", "VIX (volatilidade das ações dos EUA)", GE, 0.5, "abaixo de 18 = calmaria (+); 25 = −0,4; 35 ou mais = −1", vix, SIGM.vix, (x) => nf(1)(x)));
  if (inp.peg) {
    const o = nulls(n); o[n - 1] = inp.peg.maxDev;
    defs.push(v("peg", `Estresse das stablecoins: maior desvio do US$ 1 entre as 10 maiores (${inp.peg.coin})`, GE, 0.5, "até 0,2% = normal; 0,5% = −0,3; 1% ou mais = −1. Só o valor atual", o, SIGM.peg, (x) => `${nf(2)(x * 100)}%`));
  }
  // Correlações do Bitcoin com outros mercados (retornos entre pregões consecutivos)
  const others: [string, string, number][] = [["Nasdaq", "NASDAQCOM", 1], ["S&P 500", "SP500", 1], ["Dólar amplo", "DTWEXBGS", 7], ["Juro de 10 anos", "DGS10", 1], ["VIX", "VIXCLS", 1], ["Spread High Yield", "BAMLH0A0HYM2", 1], ["Juro real de 10 anos", "DFII10", 1], ["Petróleo (WTI)", "DCOILWTICO", 1], ["Ouro", "GOLD", 1]];
  const corr: CorrRow[] = [];
  let nasCorr90: Series | null = null, nasSeries: Series | null = null;
  for (const [label, id, lag] of others) {
    const s = al(id, lag, 10);
    if (!inp.fred[id]?.length) { corr.push({ label, c30: null, c90: null, c180: null }); continue; }
    const c90 = rollingCorr(inp.price, s, 90);
    corr.push({ label, c30: lastVal(rollingCorr(inp.price, s, 30)), c90: lastVal(c90), c180: lastVal(rollingCorr(inp.price, s, 180)) });
    if (id === "NASDAQCOM") { nasCorr90 = c90; nasSeries = s; }
  }
  if (nasCorr90 && nasSeries) {
    const nr = rel(nasSeries, 90);
    const sig = nasCorr90.map((c, i) => (c === null || nr[i] === null ? null : c >= 0.4 ? clamp((nr[i] as number) / 0.1) : 0));
    defs.push(vs("regime", "Regime de risco: correlação 90 dias com o Nasdaq × tendência do Nasdaq", GC, 0.5, "se a correlação é 0,4 ou mais, o sinal segue o Nasdaq em 90 dias (10% = ±1); abaixo disso o Bitcoin está descolado e o sinal é 0", nasCorr90, sig, (x) => `corr. ${nf(2)(x)}`));
  }
  const notEv = [
    { label: "Liquidez global (M2 mundial) e impulso de crédito da China", why: "somar bancos centrais e obter o impulso chinês exigem séries sem fonte gratuita consolidada (BIS, Bloomberg); aqui só EUA (Fed, M2, reservas, SOFR, dólar, juros)" },
    { label: "MOVE (estresse no mercado de títulos) e ouro", why: "o MOVE e o preço do ouro não estão mais no FRED; sem outra fonte gratuita confiável. A linha do ouro na tabela fica indisponível" },
    { label: "Dólar DXY exato", why: "o DXY é proprietário; usamos o índice amplo do dólar do Fed (DTWEXBGS), parecido mas não igual" },
    { label: "Mercado de crédito cripto e colateral DeFi como um todo", why: "sem fonte gratuita agregada; a página DeFi mostra as posições do usuário" },
    { label: "Risco quântico", why: "não há série de dados; é tema qualitativo (evolução das BIPs e dos computadores quânticos), por isso não pontua" },
    { label: "Dívida e mNAV das tesourarias", why: "dados de balanço de empresas exigem fonte paga ou leitura manual de balanços" },
  ];
  return { pillar: pillarFrom("macro", "Liquidez, macro e estabilidade", defs, inp.dates, notEv, 0.4), corr, lag: netliq.some((x) => x !== null) ? lagScan(netliq, inp.price) : [] };
}

export interface SessionRow { label: string; hours: string; retPct: number | null; volPct: number | null; days: number }
export interface SessionStats { sessions: SessionRow[]; weekendVolRatio: number | null; weekendAbsRet: number | null; weekdayAbsRet: number | null; days: number }
const SESSIONS: [string, string, number, number][] = [["Ásia", "00h–08h UTC", 0, 8], ["Europa", "08h–14h UTC", 8, 14], ["EUA", "14h–21h UTC", 14, 21], ["Noite", "21h–24h UTC", 21, 24]];
/** Retorno médio por sessão (soma dos retornos horários da sessão em cada dia, média dos dias), parte do volume e fim de semana × dia útil. Horário não comprova a origem do investidor. */
export function sessionStats(candles: number[][]): SessionStats | null {
  if (candles.length < 200) return null;
  const sess = SESSIONS.map(([label, hours, a, b]) => ({ label, hours, a, b, rets: new Map<number, number>(), vol: 0 }));
  let totVol = 0, wkVol = 0, wkDays = new Set<number>(), wdDays = new Set<number>(), wkAbs: number[] = [], wdAbs: number[] = [];
  for (const [t, o, , , c, , vol] of candles) {
    const d = new Date(t * 1000), h = d.getUTCHours(), day = Math.floor(t / 86400), r = o > 0 ? Math.log(c / o) : 0, dow = d.getUTCDay();
    for (const s of sess) if (h >= s.a && h < s.b) { s.rets.set(day, (s.rets.get(day) ?? 0) + r); s.vol += vol; }
    totVol += vol;
    if (dow === 0 || dow === 6) { wkVol += vol; wkDays.add(day); wkAbs.push(Math.abs(r)); } else { wdDays.add(day); wdAbs.push(Math.abs(r)); }
  }
  const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  const wdVolPerDay = wdDays.size ? (totVol - wkVol) / wdDays.size : null, wkVolPerDay = wkDays.size ? wkVol / wkDays.size : null;
  return {
    sessions: sess.map((s) => ({ label: s.label, hours: s.hours, retPct: s.rets.size >= 5 ? ((mean([...s.rets.values()]) as number) * 100) : null, volPct: totVol > 0 ? (s.vol / totVol) * 100 : null, days: s.rets.size })),
    weekendVolRatio: wdVolPerDay && wkVolPerDay ? wkVolPerDay / wdVolPerDay : null,
    weekendAbsRet: mean(wkAbs), weekdayAbsRet: mean(wdAbs), days: new Set([...wkDays, ...wdDays]).size,
  };
}
