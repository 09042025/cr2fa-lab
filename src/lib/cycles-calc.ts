/**
 * Fases de bull e bear do Bitcoin desde o início dos dados, e uma projeção SÓ POR TEMPO para o próximo ciclo.
 * - Fases passadas: visão em retrospecto (o topo é o maior preço da janela do ciclo entre halvings e o fundo é o menor preço depois dele).
 * - Ciclo atual: provisório. Só vira bear se o preço já caiu pelo menos 30% do topo.
 * - Projeção: repete o tempo mediano dos 3 ciclos completos desde 2012 (pico depois do halving e duração do bear). É hipótese, não previsão.
 */
export type Obs = number | null;
export const HALVINGS = ["2012-11-28", "2016-07-09", "2020-05-11", "2024-04-20"] as const;
/** Próximo halving estimado: 210.000 blocos ≈ 1.458 dias; os três últimos intervalos foram 1.319, 1.402 e 1.440. */
export const HALVING_GAP_DAYS = 1450;
export const BEAR_CONFIRM = 0.3;
export const MIN_BEAR_AGE_DAYS = 60;

export interface Phase { kind: "bull" | "bear"; from: string; to: string; projected: boolean; provisional: boolean }
export interface CycleRow {
  n: number; halving: string | null; peak: string; peakPrice: number; trough: string | null; troughPrice: number | null;
  daysHalvingToPeak: number | null; daysPeakToTrough: number | null; rise: number | null; drawdown: number; open: boolean;
}
export interface Spread { median: number; min: number; max: number }
export interface Projection {
  halving5: string; offset: Spread; bear: Spread; basis: number;
  peak4: { date: string; confirmed: boolean; min: string | null; max: string | null };
  trough4: { date: string; min: string; max: string };
  peak5: { date: string; min: string; max: string };
  trough5: { date: string; min: string; max: string };
}
export interface CyclesOut {
  asOf: string; status: "bull" | "bear" | "indefinido"; drawdown: number | null;
  phases: Phase[]; rows: CycleRow[]; projection: Projection | null;
}

const DAY = 86400000;
export const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const diffDays = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);
const med = (a: number[]) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const spread = (a: number[]): Spread => ({ median: Math.round(med(a)), min: Math.min(...a), max: Math.max(...a) });

function argExt(price: Obs[], from: number, to: number, kind: "max" | "min"): number {
  let best = -1;
  for (let i = from; i <= to && i < price.length; i++) {
    const v = price[i]; if (v === null || v <= 0) continue;
    if (best < 0 || (kind === "max" ? v > (price[best] as number) : v < (price[best] as number))) best = i;
  }
  return best;
}
const idxOnOrAfter = (dates: string[], d: string) => { const k = dates.findIndex((x) => x >= d); return k < 0 ? dates.length : k; };

export function detectCycles(dates: string[], price: Obs[]): CyclesOut | null {
  const n = dates.length; if (n < 400) return null;
  const first = price.findIndex((v) => v !== null && v > 0); if (first < 0) return null;
  const asOf = (() => { for (let i = n - 1; i >= 0; i--) if (price[i] !== null) return dates[i]; return dates[n - 1]; })();
  const lastIdx = dates.indexOf(asOf);
  const hIdx = HALVINGS.map((h) => idxOnOrAfter(dates, h));
  const rows: CycleRow[] = [], phases: Phase[] = [];
  let prevTrough: number | null = null, cursor = first;
  for (let k = 0; k < 4; k++) {
    const s = k === 0 ? first : hIdx[k - 1], e = hIdx[k] - 1 < 0 ? 0 : Math.min(hIdx[k], n - 1);
    if (hIdx[k] >= n && k > 0) break;
    const pk = argExt(price, s, e, "max"); if (pk < 0) continue;
    const tr = argExt(price, pk + 1, e, "min"); if (tr < 0) continue;
    const base = prevTrough ?? first, basePrice = price[base] as number;
    phases.push({ kind: "bull", from: dates[cursor], to: dates[pk], projected: false, provisional: false });
    phases.push({ kind: "bear", from: dates[pk], to: dates[tr], projected: false, provisional: false });
    rows.push({
      n: k, halving: k === 0 ? null : HALVINGS[k - 1], peak: dates[pk], peakPrice: price[pk] as number, trough: dates[tr], troughPrice: price[tr] as number,
      daysHalvingToPeak: k === 0 ? null : diffDays(HALVINGS[k - 1], dates[pk]), daysPeakToTrough: diffDays(dates[pk], dates[tr]),
      rise: k === 0 ? null : (price[pk] as number) / basePrice - 1, drawdown: (price[tr] as number) / (price[pk] as number) - 1, open: false,
    });
    prevTrough = tr; cursor = tr;
  }
  if (rows.length < 4 || hIdx[3] >= n) return rows.length ? { asOf, status: "indefinido", drawdown: null, phases, rows, projection: null } : null;
  // ciclo atual (desde o último halving): provisório, usa só dados até hoje
  const pk = argExt(price, hIdx[3], lastIdx, "max"); if (pk < 0) return { asOf, status: "indefinido", drawdown: null, phases, rows, projection: null };
  const lastPx = price[lastIdx] as number, dd = lastPx / (price[pk] as number) - 1;
  const confirmed = dd <= -BEAR_CONFIRM && diffDays(dates[pk], asOf) >= MIN_BEAR_AGE_DAYS;
  const status: CyclesOut["status"] = confirmed ? "bear" : "bull";
  phases.push({ kind: "bull", from: dates[cursor], to: confirmed ? dates[pk] : asOf, projected: false, provisional: !confirmed });
  if (confirmed) phases.push({ kind: "bear", from: dates[pk], to: asOf, projected: false, provisional: true });
  const prevT = prevTrough as number;
  rows.push({ n: 4, halving: HALVINGS[3], peak: dates[pk], peakPrice: price[pk] as number, trough: null, troughPrice: null, daysHalvingToPeak: diffDays(HALVINGS[3], dates[pk]), daysPeakToTrough: null, rise: (price[pk] as number) / (price[prevT] as number) - 1, drawdown: dd, open: true });

  // projeção só por tempo, com base nos ciclos completos que seguem um halving (n = 1, 2, 3)
  const done = rows.filter((r) => r.n >= 1 && !r.open);
  if (done.length < 2) return { asOf, status, drawdown: dd, phases, rows, projection: null };
  const offset = spread(done.map((r) => r.daysHalvingToPeak as number)), bear = spread(done.map((r) => r.daysPeakToTrough as number));
  const halving5 = addDays(HALVINGS[3], HALVING_GAP_DAYS);
  const clip = (d: string) => (d > asOf ? d : addDays(asOf, 1));
  const peak4 = confirmed ? dates[pk] : addDays(HALVINGS[3], offset.median);
  const trough4 = addDays(peak4, bear.median);
  const peak5 = addDays(halving5, offset.median), trough5 = addDays(peak5, bear.median);
  // fases projetadas só depois de hoje; trechos de menos de uma semana (tempo típico já esgotado) não são desenhados
  const push = (kind: "bull" | "bear", from: string, to: string) => { if (diffDays(from, to) >= 7) phases.push({ kind, from, to, projected: true, provisional: false }); };
  if (!confirmed) { push("bull", asOf, clip(peak4)); push("bear", clip(peak4), clip(trough4)); } else push("bear", asOf, clip(trough4));
  push("bull", clip(trough4), peak5); push("bear", peak5, trough5);
  const rng = (base: string, sp: Spread) => ({ min: addDays(base, sp.min), max: addDays(base, sp.max) });
  const projection: Projection = {
    halving5, offset, bear, basis: done.length,
    peak4: { date: peak4, confirmed, ...(confirmed ? { min: null, max: null } : { min: addDays(HALVINGS[3], offset.min), max: addDays(HALVINGS[3], offset.max) }) },
    trough4: { date: trough4, ...rng(peak4, bear) },
    peak5: { date: peak5, ...rng(halving5, offset) },
    trough5: { date: trough5, min: addDays(peak5, bear.min), max: addDays(peak5, bear.max) },
  };
  return { asOf, status, drawdown: dd, phases, rows, projection };
}
