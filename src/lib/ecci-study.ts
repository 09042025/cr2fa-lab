/** Estudos de eventos do ECCI: como os fluxos dos ETFs e o BTC se comportam em volta de datas institucionais. Sem look-ahead: só usa pregões já ocorridos. */
import { type Day, mean, median, sd } from "./ecci-calc";
import { EVENT_TYPES, eventType, pointDates } from "./ecci-events";

export const MIN_SAMPLE = 8; // abaixo disso a amostra é marcada como insuficiente

export interface Stat { n: number; mean: number | null; median: number | null; pos: number | null; sd: number | null; ci: number | null }
export interface EventRow { date: string; day0: number | null; pre: number | null; post: number | null; ret: number | null }
export interface StudyResult {
  id: string; label: string; n: number; insufficient: boolean;
  baseline: number | null;           // média diária de todos os pregões (US$ mi)
  pre: Stat; day0: Stat; post: Stat; ret: Stat;
  rows: EventRow[];
}

export function stat(a: number[]): Stat {
  const v = a.filter((x) => Number.isFinite(x));
  const n = v.length;
  if (!n) return { n: 0, mean: null, median: null, pos: null, sd: null, ci: null };
  const s = n > 1 ? sd(v) : null;
  return { n, mean: mean(v), median: median(v), pos: (v.filter((x) => x > 0).length / n) * 100, sd: s, ci: s === null ? null : (1.96 * s) / Math.sqrt(n) };
}

/** Índice do primeiro pregão em ou depois da data (null se a data é futura ao último pregão). */
export function indexOnOrAfter(days: Day[], date: string): number | null {
  let lo = 0, hi = days.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (days[m].date < date) lo = m + 1; else hi = m; }
  return lo < days.length ? lo : null;
}
const avg = (days: Day[], a: number, b: number) => (a < 0 || b >= days.length || a > b ? null : mean(days.slice(a, b + 1).map((d) => d.net)));
const pxRet = (days: Day[], a: number, b: number) => {
  if (a < 0 || b >= days.length) return null;
  const p0 = days[a].price, p1 = days[b].price;
  return p0 && p1 ? (p1 / p0 - 1) * 100 : null;
};

/** Grupos de pregões (janelas) para eventos do tipo "window". */
export function windowGroups(id: string, days: Day[], n: number): [number, number][] {
  const out: [number, number][] = [];
  const key = (d: string, k: "m" | "y") => (k === "m" ? d.slice(0, 7) : d.slice(0, 4));
  let i = 0;
  while (i < days.length) {
    let j = i; const m = key(days[i].date, "m");
    while (j + 1 < days.length && key(days[j + 1].date, "m") === m) j++;
    const mm = +m.slice(5), complete = j + 1 < days.length || days[j].date.slice(8) >= "27"; // mês fechado
    if (id === "mstart") out.push([i, Math.min(j, i + n - 1)]);
    if (id === "mend" && complete) out.push([Math.max(i, j - n + 1), j]);
    if (id === "qstart" && [1, 4, 7, 10].includes(mm)) out.push([i, Math.min(j, i + n - 1)]);
    if (id === "qend" && [3, 6, 9, 12].includes(mm) && complete) out.push([Math.max(i, j - n + 1), j]);
    if (id === "yend" && mm === 12 && complete) out.push([Math.max(i, j - n + 1), j]);
    i = j + 1;
  }
  return out;
}

export function studyEvent(id: string, days: Day[]): StudyResult | null {
  const t = eventType(id);
  if (!t || days.length < 30) return null;
  const baseline = mean(days.map((d) => d.net));
  const rows: EventRow[] = [];
  if (t.kind === "point") {
    const y0 = +days[0].date.slice(0, 4), y1 = +days[days.length - 1].date.slice(0, 4);
    const last = days[days.length - 1].date;
    for (const date of pointDates(id, y0, y1)) {
      if (date < days[0].date || date > last) continue;
      const i = indexOnOrAfter(days, date);
      if (i === null || i + t.n >= days.length) continue; // janela depois do evento ainda incompleta
      rows.push({ date, day0: days[i].net, pre: avg(days, i - t.n, i - 1), post: avg(days, i + 1, i + t.n), ret: pxRet(days, i, i + t.n) });
    }
  } else {
    for (const [a, b] of windowGroups(id, days, t.n)) {
      if (b >= days.length - 1) continue; // janela ainda aberta
      rows.push({ date: days[a].date, day0: null, pre: avg(days, a - t.n, a - 1), post: avg(days, a, b), ret: pxRet(days, a - 1, b) });
    }
  }
  const pick = (k: "day0" | "pre" | "post" | "ret") => stat(rows.map((r) => r[k]).filter((x): x is number => x !== null));
  return { id, label: t.label, n: rows.length, insufficient: rows.length < MIN_SAMPLE, baseline: Number.isFinite(baseline) ? baseline : null, pre: pick("pre"), day0: pick("day0"), post: pick("post"), ret: pick("ret"), rows };
}

export const studyAll = (days: Day[]) => EVENT_TYPES.filter((e) => e.studyable).map((e) => studyEvent(e.id, days)).filter((x): x is StudyResult => !!x);
