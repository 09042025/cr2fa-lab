import { clamp, map1, nf, nulls, pillarFrom, v, vs, type Pillar, type VarDef } from "./tendencia";
import { interp } from "./derivativos-calc";
import { alignAsOf } from "./macro-calc";
import type { Obs } from "./fred";
import type { Series } from "./onchain-calc";

/**
 * 8º pilar: Termômetro de crises e bolhas. Mede FRAGILIDADE do sistema financeiro (valuation esticado, crédito e dívida acima do normal,
 * imóveis em boom ou em queda, estresse de mercado e recessão nos EUA, e o canal de contágio dos EUA para o Brasil).
 * Nota alta = sistema folgado (favorável ao Bitcoin); nota baixa = fragilidade alta (risco de crise ou estouro de bolha).
 * Mede fragilidade, NÃO prevê a data de uma crise: bolhas podem durar anos. Fontes gratuitas (FRED/BIS, Banco Central do Brasil, Shiller via multpl).
 * Cada série entra com defasagem de publicação (sem olhar o futuro). Limiares por julgamento, sem calibração e sem backtest.
 */
const DAY = 86400000;
const dayOf = (date: string) => Math.floor(Date.parse(`${date}T00:00:00Z`) / DAY);

/* ---------- leitores de fonte ---------- */
/** SGS do Banco Central: [{ data: "dd/mm/aaaa", valor: "12.3" }]. */
export function parseBcb(json: unknown): Obs[] {
  if (!Array.isArray(json)) throw new Error("formato inesperado do Banco Central");
  const out: Obs[] = [];
  for (const r of json as { data?: string; valor?: string }[]) {
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(r?.data ?? "");
    const x = Number(String(r?.valor ?? "").replace(",", "."));
    if (m && String(r?.valor ?? "").trim() !== "" && Number.isFinite(x)) out.push({ date: `${m[3]}-${m[2]}-${m[1]}`, v: x });
  }
  if (out.length < 5) throw new Error("poucas observações do Banco Central");
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

const MON: Record<string, number> = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
/**
 * Tabela mensal do CAPE de Shiller (multpl.com/shiller-pe/table/by-month). Linhas do dia 1º são a média do mês: só valem ao fim do mês,
 * então vão para o último dia do mês (sem olhar o futuro). A linha "ao vivo" (data que não é dia 1º) mantém a própria data e prevalece.
 */
export function parseMultpl(html: string): Obs[] {
  const live = new Map<string, number>(), monthly = new Map<string, number>();
  for (const row of html.split(/<tr[^>]*>/i)) {
    const t = row.replace(/<[^>]+>/g, " ").replace(/&[#a-z0-9]+;/gi, " ").replace(/\s+/g, " ");
    const m = /([A-Z][a-z]{2}) (\d{1,2}), (\d{4}) ([\d.]+)/.exec(t);
    if (!m || !MON[m[1]]) continue;
    const day = Number(m[2]), year = Number(m[3]), mon = MON[m[1]], x = Number(m[4]);
    if (!(x > 3 && x < 100)) continue;
    if (day === 1) { const end = new Date(Date.UTC(year, mon, 0)).toISOString().slice(0, 10); monthly.set(end, x); }
    else live.set(`${year}-${String(mon).padStart(2, "0")}-${String(day).padStart(2, "0")}`, x);
  }
  const all = new Map([...monthly, ...live]);
  const out = [...all].map(([date, x]) => ({ date, v: x })).sort((a, b) => a.date.localeCompare(b.date));
  if (out.length < 100) throw new Error("tabela do CAPE sem linhas suficientes");
  return out;
}

/* ---------- filtro HP unilateral (método do BIS para o hiato de crédito) ---------- */
/** Tendência de Hodrick-Prescott no último ponto de `y`, resolvendo (I + λD'D)τ = y por Cholesky de banda 2 (O(n)). */
export function hpTrendLast(y: number[], lambda = 400000): number {
  const n = y.length;
  if (n < 3) return y[n - 1];
  const A = Array.from({ length: n }, () => [0, 0, 0]); // A[i][k] = elemento (i, i−k) da parte inferior
  for (let i = 0; i < n; i++) A[i][0] = 1;
  for (let r = 0; r < n - 2; r++) {
    const idx = [r, r + 1, r + 2], c = [1, -2, 1];
    for (let a = 0; a < 3; a++) for (let b = 0; b <= a; b++) A[idx[a]][idx[a] - idx[b]] += lambda * c[a] * c[b];
  }
  const L = Array.from({ length: n }, () => [0, 0, 0]);
  for (let i = 0; i < n; i++) {
    for (let k = Math.min(2, i); k >= 0; k--) {
      const j = i - k;
      let s = A[i][k];
      for (let m = Math.max(0, j - 2); m < j; m++) if (i - m <= 2) s -= L[i][i - m] * L[j][j - m];
      L[i][k] = k === 0 ? Math.sqrt(s) : s / L[j][0];
    }
  }
  const z = new Array<number>(n).fill(0), t = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) { let s = y[i]; for (let k = 1; k <= Math.min(2, i); k++) s -= L[i][k] * z[i - k]; z[i] = s / L[i][0]; }
  for (let i = n - 1; i >= 0; i--) { let s = z[i]; for (let k = 1; k <= 2 && i + k < n; k++) s -= L[i + k][k] * t[i + k]; t[i] = s / L[i][0]; }
  return t[n - 1];
}
/** Hiato de crédito (pontos percentuais do PIB): crédito/PIB menos a tendência HP unilateral (λ = 400.000), usando só dados até cada data. */
export function creditGap(obs: Obs[], minObs = 40, lambda = 400000): Obs[] {
  const out: Obs[] = [], y = obs.map((o) => o.v);
  for (let i = minObs - 1; i < obs.length; i++) out.push({ date: obs[i].date, v: y[i] - hpTrendLast(y.slice(0, i + 1), lambda) });
  return out;
}

/* ---------- transformações por observação ---------- */
/** Posição (0 a 1) de cada valor frente a todos os anteriores da própria série (sem olhar o futuro); exige `min` observações antes. */
export function pctObs(obs: Obs[], min: number): Obs[] {
  const out: Obs[] = [], seen: number[] = [];
  for (const o of obs) {
    if (seen.length >= min) { let c = 0, eq = 0; for (const x of seen) { if (x < o.v) c++; else if (x === o.v) eq++; } out.push({ date: o.date, v: (c + eq / 2) / seen.length }); }
    seen.push(o.v);
  }
  return out;
}
const ratioObs = (a: Obs[] | undefined, b: Obs[] | undefined, k: number): Obs[] => {
  if (!a || !b) return [];
  const m = new Map(b.map((o) => [o.date, o.v]));
  return a.filter((o) => (m.get(o.date) ?? 0) > 0).map((o) => ({ date: o.date, v: (o.v / (m.get(o.date) as number)) * k }));
};
const changeObs = (obs: Obs[] | undefined, lag: number): Obs[] => (obs ?? []).flatMap((o, i) => (i >= lag && obs![i - lag].v > 0 ? [{ date: o.date, v: o.v / obs![i - lag].v - 1 }] : []));
const rel = (s: Series, lag: number): Series => s.map((x, i) => { const p = i >= lag ? s[i - lag] : null; return x === null || p === null || p === 0 ? null : x / p - 1; });

/* ---------- regras de sinal (−1 = fragilidade máxima; +1 = folga) ---------- */
export const SIGC = {
  cape: (x: number) => interp([[12, 1], [17, 0.5], [25, -0.2], [32, -0.7], [40, -1]], x),
  gap: (x: number) => interp([[-10, 0.6], [0, 0.3], [2, 0], [6, -0.5], [10, -0.8], [20, -1]], x),
  dbgg: (x: number) => interp([[55, 0.5], [65, 0.1], [75, -0.3], [85, -0.7], [95, -1]], x),
  /** Preço real dos imóveis em 12 meses (%): boom e queda forte são sinais de fragilidade. */
  house: (x: number) => interp([[-12, -0.9], [-6, -0.4], [0, 0.3], [3, 0.4], [7, -0.2], [12, -0.8], [20, -1]], x),
  curve: (x: number) => interp([[-1, -0.8], [0, -0.4], [0.5, 0], [1.5, 0.4], [2.5, 0.6]], x),
  sahm: (x: number) => interp([[0, 0.5], [0.3, 0.1], [0.5, -0.8], [1, -1]], x),
  nfci: (x: number) => interp([[-0.6, 0.6], [-0.3, 0.3], [0, -0.1], [0.5, -0.7], [1, -1]], x),
  stl: (x: number) => interp([[-1.2, 0.5], [0, 0], [1, -0.5], [3, -1]], x),
  emOas: (x: number) => interp([[2, 0.5], [3, 0.2], [4, -0.3], [6, -0.8], [9, -1]], x),
  brl: (chg: number) => clamp(-chg / 0.15),
  /** Base monetária em 12 meses (%): expansão muito rápida ("impressão de dinheiro") e contração forte são fragilidade. */
  baseUs: (x: number) => interp([[-15, -0.3], [-5, 0.1], [0, 0.3], [6, 0.3], [15, -0.4], [30, -0.9], [40, -1]], x),
  baseBr: (x: number) => interp([[0, -0.2], [5, 0.3], [12, 0.3], [18, -0.3], [25, -0.8], [35, -1]], x),
  reserves: (chg: number) => interp([[-0.15, -0.8], [-0.05, -0.2], [0, 0.2], [0.1, 0.5]], chg),
  pct: (q: number) => 1 - 2 * q,
};

export interface CrisesInput { start: number; n: number; dates: string[]; s: Record<string, Obs[]> }
const pt = (d: number) => (x: number) => `${x >= 0 ? "+" : "−"}${nf(d)(Math.abs(x))}`;
const fPp = (x: number) => `${pt(1)(x)} p.p.`;
const fPctN = (x: number) => `${nf(1)(x)}%`;
const fChg = (x: number) => `${pt(1)(x * 100)}%`;

export function crisesPillar(inp: CrisesInput): Pillar {
  const { start, n, dates, s } = inp;
  const al = (obs: Obs[] | undefined, lag: number, maxAge: number): Series | null => (obs?.length ? alignAsOf(obs, start, n, lag, maxAge) : null);
  const defs: VarDef[] = [];
  const G1 = "Bolhas de valuation (EUA)", G2 = "Crédito e dívida", G3 = "Imóveis (preço real em 12 meses)", G4 = "Estresse e recessão (EUA)", G5 = "Brasil e contágio";
  // CAPE (média do mês só vale no fim do mês: já tratado no leitor)
  defs.push(v("cape", "CAPE de Shiller (preço ÷ lucro de 10 anos, S&P 500)", G1, 1.5, "≤12 = +1; 17 (média histórica) = +0,5; 25 = −0,2; 32 (pico de 1929) = −0,7; ≥40 (pico de 1999: 44) = −1", al(s.CAPE, 0, 90), SIGC.cape, nf(1)));
  const buf = ratioObs(s.NCBEILQ027S, s.GDP, 0.1); // ações de empresas não financeiras (US$ mi) ÷ PIB (US$ bi): ×1000⁻¹ ×100
  const bufP = pctObs(buf, 40);
  defs.push(vs("buffett", "Valor de mercado das ações ÷ PIB dos EUA (percentil histórico)", G1, 1, "percentil baixo frente ao próprio histórico = +1; alto = −1 (ações de empresas não financeiras, Fed Z.1)", al(buf, 130, 400), map1(al(bufP, 130, 400) ?? nulls(n), SIGC.pct), (x) => `${nf(0)(x)}% do PIB`));
  // crédito
  const gapDef = (id: string, label: string, code: string, w: number) => {
    const lvl = s[code], g = lvl?.length ? creditGap(lvl) : [];
    defs.push(v(id, label, G2, w, "BIS: abaixo de 2 p.p. = sem alerta (0); 6 = −0,5; 10 ou mais = alerta (−0,8); 20 = −1. Calculado aqui pelo método do BIS (filtro HP unilateral, λ = 400.000)", al(g, 180, 400), SIGC.gap, fPp));
  };
  gapDef("gap_us", "Hiato de crédito privado ÷ PIB: EUA", "QUSPAM770A", 1);
  gapDef("gap_br", "Hiato de crédito privado ÷ PIB: Brasil", "QBRPAM770A", 1);
  gapDef("gap_cn", "Hiato de crédito privado ÷ PIB: China", "QCNPAM770A", 1.25);
  const dsrP = pctObs(s.DSR_BR ?? [], 24), tdspP = pctObs(s.TDSP ?? [], 40);
  defs.push(vs("dsr_br", "Comprometimento da renda das famílias com dívidas: Brasil (percentil)", G2, 0.75, "percentil alto frente ao próprio histórico = fragilidade; baixo = folga (Banco Central, com ajuste sazonal)", al(s.DSR_BR, 90, 150), map1(al(dsrP, 90, 150) ?? nulls(n), SIGC.pct), fPctN));
  defs.push(vs("tdsp_us", "Serviço da dívida das famílias ÷ renda: EUA (percentil)", G2, 0.75, "percentil alto frente ao próprio histórico = fragilidade; baixo = folga (Fed, TDSP)", al(s.TDSP, 150, 400), map1(al(tdspP, 150, 400) ?? nulls(n), SIGC.pct), fPctN));
  defs.push(v("dbgg_br", "Dívida bruta do governo geral: Brasil (% do PIB)", G2, 1, "55% = +0,5; 65% = +0,1; 75% = −0,3; 85% = −0,7; 95% ou mais = −1 (faixas por julgamento)", al(s.DBGG_BR, 60, 120), SIGC.dbgg, fPctN));
  for (const [id, label, ccode] of [["lvl_us", "Crédito privado ÷ PIB: EUA", "QUSPAM770A"], ["lvl_br", "Crédito privado ÷ PIB: Brasil", "QBRPAM770A"], ["lvl_cn", "Crédito privado ÷ PIB: China", "QCNPAM770A"]] as const) { defs.push(v(id, label, G2, 0, "informativo (nível, sem sinal próprio; o sinal está no hiato)", al(s[ccode], 180, 400), null, fPctN)); }
  // imóveis
  const house = (id: string, label: string, code: string, w: number) => defs.push(v(id, label, G3, w, "−12% = −0,9; −6% = −0,4; 0 a +3% = +0,3 a +0,4 (normal); +7% = −0,2; +12% = −0,8; +20% = −1 (boom e queda forte são fragilidade)", al(s[code], 180, 400), SIGC.house, (x) => `${pt(1)(x)}%`));
  house("house_us", "Preço real dos imóveis: EUA", "QUSR368BIS", 1);
  house("house_cn", "Preço real dos imóveis: China", "QCNR368BIS", 0.75);
  house("house_br", "Preço real dos imóveis: Brasil", "QBRR368BIS", 0.75);
  house("house_xm", "Preço real dos imóveis: zona do euro", "QXMR368BIS", 0.5);
  // estresse e recessão
  defs.push(v("curve", "Curva de juros dos EUA (10 anos menos 3 meses)", G4, 1, "invertida (negativa) = −0,4 a −0,8 (historicamente antecede recessões); 0,5 = 0; 2,5 ou mais = +0,6", al(s.T10Y3M, 1, 10), SIGC.curve, (x) => `${pt(2)(x)} p.p.`));
  defs.push(v("sahm", "Regra de Sahm (desemprego dos EUA)", G4, 1, "0 = +0,5; 0,5 ou mais = sinal de recessão (−0,8); 1 = −1", al(s.SAHMREALTIME, 40, 90), SIGC.sahm, (x) => `${nf(2)(x)} p.p.`));
  defs.push(v("nfci", "Condições financeiras dos EUA (NFCI, Fed de Chicago)", G4, 1, "−0,6 (folgadas) = +0,6; 0 (média) = −0,1; 0,5 = −0,7; 1 ou mais = −1", al(s.NFCI, 5, 21), SIGC.nfci, nf(2)));
  defs.push(v("stlfsi", "Índice de estresse financeiro (Fed de St. Louis)", G4, 0.5, "−1,2 = +0,5; 0 = 0; 1 = −0,5; 3 ou mais = −1", al(s.STLFSI4, 7, 21), SIGC.stl, nf(2)));
  // emissão de moeda
  const G6 = "Emissão de moeda (base monetária)";
  const baseUs = changeObs(s.BOGMBASE, 12).map((o) => ({ ...o, v: o.v * 100 })), baseBr = changeObs(s.BASE_BR, 12).map((o) => ({ ...o, v: o.v * 100 })), m2Us = changeObs(s.M2SL, 12).map((o) => ({ ...o, v: o.v * 100 }));
  defs.push(v("base_us", "Base monetária dos EUA (Fed): variação em 12 meses", G6, 0.75, "estável a +6% = +0,3; +15% = −0,4; +30% = −0,9; +40% ou mais = −1 (impressão de dinheiro); contração de 15% = −0,3", al(baseUs, 35, 120), SIGC.baseUs, (x) => `${pt(1)(x)}%`));
  defs.push(v("base_br", "Base monetária ampliada do Brasil: variação em 12 meses", G6, 0.75, "+5% a +12% = +0,3 (normal em moeda com inflação); +18% = −0,3; +25% = −0,8; +35% ou mais = −1", al(baseBr, 45, 120), SIGC.baseBr, (x) => `${pt(1)(x)}%`));
  defs.push(v("m2_us", "Oferta de moeda M2 dos EUA: variação em 12 meses", G6, 0, "informativo (o pilar de liquidez/macro já pontua o M2)", al(m2Us, 45, 120), null, (x) => `${pt(1)(x)}%`));
  // Brasil e contágio
  const brl = al(s.DEXBZUS, 1, 10);
  defs.push(v("brl", "Real frente ao dólar: variação em 90 dias", G5, 0.75, "real perdendo 15% = −1; ganhando 15% = +1 (fuga para o dólar)", brl ? rel(brl, 90) : null, SIGC.brl, fChg));
  defs.push(v("em_oas", "Spread de crédito de empresas emergentes (ICE BofA)", G5, 1, "2 = +0,5; 4 = −0,3; 6 = −0,8; 9 ou mais = −1 (crédito externo caro)", al(s.BAMLEMCBPIOAS, 1, 10), SIGC.emOas, (x) => `${nf(2)(x)} p.p.`));
  const resChg = changeObs(s.TRESEGBRM052N, 12);
  defs.push(v("res_br", "Reservas internacionais do Brasil: variação em 12 meses", G5, 0.5, "queda de 15% = −0,8; estável = +0,2; alta de 10% = +0,5", al(resChg, 75, 150), SIGC.reserves, fChg));
  const notEv = [
    { label: "Inadimplência e dívida em dólar sem proteção (Brasil)", why: "não há série pública gratuita já integrada e verificada; ficam de fora até haver fonte" },
    { label: "Peso da dívida por país (BIS)", why: "o BIS publica a razão serviço da dívida ÷ renda por país, mas a coleta automática não foi integrada; usamos só o Brasil (Banco Central) e os EUA (Fed)" },
    { label: "Margem (alavancagem) de investidores em ações", why: "não há série gratuita com histórico automático" },
    { label: "CAPE de outros países e lucros do S&P 500", why: "só o CAPE dos EUA tem fonte gratuita estável" },
    { label: "Data da crise", why: "o termômetro mede fragilidade, não quando a crise acontece: bolhas podem durar anos" },
  ];
  return pillarFrom("crises", "Termômetro de crises e bolhas", defs, dates, notEv);
}

/* ---------- painel complementar (valores mais recentes, sem nota) ---------- */
export interface CrisesExtra {
  cape: { now: number; date: string; mean: number; peak1929: { v: number; date: string } | null; peak1999: { v: number; date: string } | null } | null;
  gaps: { label: string; value: number; date: string }[];
  houses: { label: string; value: number; date: string }[];
  money: { label: string; value: number; date: string }[];
  /** Evolução do nível das bases monetárias desde 2000: EUA em bilhões de dólares, Brasil em bilhões de reais. */
  moneyCharts: { id: string; title: string; color: string; points: { d: string; usd: number | null; brl: number | null }[] }[];
  shock: { title: string; text: string; value: string | null }[];
  risk: string | null;
  sources: string[]; diag: string[];
}
const last = (o: Obs[] | undefined) => (o?.length ? o[o.length - 1] : null);
const peakIn = (o: Obs[], from: string, to: string) => { let b: Obs | null = null; for (const x of o) if (x.date >= from && x.date <= to && (!b || x.v > b.v)) b = x; return b ? { v: b.v, date: b.date } : null; };
export const riskLabel = (score: number | null) => (score === null ? null : score < 20 ? "fragilidade muito alta" : score < 40 ? "fragilidade alta" : score < 60 ? "fragilidade moderada" : score < 80 ? "fragilidade baixa" : "fragilidade muito baixa");

export function crisesExtra(s: Record<string, Obs[]>, failed: string[], score: number | null): CrisesExtra {
  const cp = s.CAPE, cl = last(cp);
  const cape = cp?.length && cl ? { now: cl.v, date: cl.date, mean: cp.reduce((a, o) => a + o.v, 0) / cp.length, peak1929: peakIn(cp, "1928-01-01", "1930-12-31"), peak1999: peakIn(cp, "1999-01-01", "2000-12-31") } : null;
  const gaps: CrisesExtra["gaps"] = [], houses: CrisesExtra["houses"] = [];
  for (const [label, code] of [["EUA", "QUSPAM770A"], ["Brasil", "QBRPAM770A"], ["China", "QCNPAM770A"]] as const) { const g = last(s[code]?.length ? creditGap(s[code]) : []); if (g) gaps.push({ label, value: g.v, date: g.date }); }
  for (const [label, code] of [["Brasil", "QBRR368BIS"], ["Zona do euro", "QXMR368BIS"], ["EUA", "QUSR368BIS"], ["China", "QCNR368BIS"]] as const) { const h = last(s[code]); if (h) houses.push({ label, value: h.v, date: h.date }); }
  const money: CrisesExtra["money"] = [];
  for (const [label, code] of [["Base monetária dos EUA", "BOGMBASE"], ["Base monetária ampliada do Brasil", "BASE_BR"], ["M2 dos EUA", "M2SL"]] as const) { const m = last(changeObs(s[code], 12)); if (m) money.push({ label, value: m.v * 100, date: m.date }); }
  // FRED BOGMBASE vem em bilhões ou milhões de dólares conforme a versão da série: acima de 100.000 só pode ser milhões. SGS 1833 vem em R$ mil.
  const usLast = last(s.BOGMBASE)?.v ?? 0, usDiv = usLast > 100000 ? 1000 : 1;
  // câmbio (R$ por US$, FRED DEXBZUS) vigente em cada data, para mostrar as duas bases na mesma moeda
  const fxObs = s.DEXBZUS ?? [];
  const fxAt = (date: string): number | null => { let lo = 0, hi = fxObs.length; while (lo < hi) { const m = (lo + hi) >> 1; if (fxObs[m].date <= date) lo = m + 1; else hi = m; } return lo ? fxObs[lo - 1].v : null; };
  const pts = (o: Obs[] | undefined, native: "usd" | "brl", div: number) => (o ?? []).filter((x) => x.date >= "2000-01-01").map((x) => { const v = x.v / div, fx = fxAt(x.date); return { d: x.date, usd: native === "usd" ? v : fx ? v / fx : null, brl: native === "brl" ? v : fx ? v * fx : null }; });
  const moneyCharts: CrisesExtra["moneyCharts"] = [
    { id: "base_us", title: "Base monetária dos EUA", color: "#60a5fa", points: pts(s.BOGMBASE, "usd", usDiv) },
    { id: "base_br_restrita", title: "Base monetária (restrita) do Brasil: papel-moeda e reservas dos bancos", color: "#facc15", points: pts(s.BASE_RESTR_BR, "brl", 1e6) },
    { id: "base_br", title: "Base monetária ampliada do Brasil", color: "#4ade80", points: pts(s.BASE_BR, "brl", 1e6) },
  ].filter((c) => c.points.length > 1);
  const fx = s.DEXBZUS, fxLast = last(fx);
  let fxText: string | null = null;
  if (fx && fxLast) { const t = dayOf(fxLast.date) - 90; let ref: Obs | null = null; for (const o of fx) { if (dayOf(o.date) <= t) ref = o; else break; } if (ref) fxText = `real ${fxLast.v > ref.v ? "perdeu" : "ganhou"} ${nf(1)(Math.abs(fxLast.v / ref.v - 1) * 100)}% em 90 dias (R$ ${nf(2)(fxLast.v)} por dólar)`; }
  const oas = last(s.BAMLEMCBPIOAS), res = last(changeObs(s.TRESEGBRM052N, 12)), debt = last(s.DBGG_BR);
  const shock: CrisesExtra["shock"] = [
    { title: "Fuga para o dólar", text: "o real cai e a inflação sobe.", value: fxText },
    { title: "Crédito externo", text: "empresas e bancos pagam mais caro ou não conseguem rolar dívidas.", value: oas ? `spread de empresas emergentes em ${nf(2)(oas.v)} p.p.` : null },
    { title: "Reservas internacionais", text: "são o colchão do país contra a fuga de capital.", value: res ? `${res.v >= 0 ? "alta" : "queda"} de ${nf(1)(Math.abs(res.v) * 100)}% em 12 meses` : null },
    { title: "Dívida pública", text: "dívida alta deixa o país mais exposto a juros e câmbio.", value: debt ? `dívida bruta em ${nf(1)(debt.v)}% do PIB` : null },
    { title: "Bolsa e juros; comércio", text: "investidores vendem ativos de emergentes e a demanda mundial e o preço das commodities caem.", value: null },
  ];
  const diag: string[] = [];
  if (failed.length) diag.push(`Sem resposta agora: ${failed.join(", ")}. As variáveis que dependem delas saem da conta e reduzem a confiança.`);
  const src = ["FRED/BIS", ...(s.DSR_BR || s.DBGG_BR ? ["Banco Central do Brasil"] : []), ...(s.CAPE ? ["Shiller (multpl)"] : [])];
  return { cape, gaps, houses, money, moneyCharts, shock, risk: riskLabel(score), sources: src, diag };
}
