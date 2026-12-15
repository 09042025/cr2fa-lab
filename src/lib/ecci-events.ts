/**
 * Calendário institucional do ECCI.
 * Datas OFICIAIS conferidas nas fontes (FOMC: federalreserve.gov; CPI e Emprego: bls.gov) ou calculadas por regra pública
 * (feriados da NYSE, vencimentos de opções e futuros, prazo do 13F). Nada aqui é estimado "de cabeça".
 */

export interface EventType {
  id: string;
  label: string;
  kind: "point" | "window";
  n: number;            // pregões antes/depois (point) ou tamanho da janela (window)
  desc: string;
  color: string;
  source: string;
  studyable: boolean;   // há histórico oficial completo para estudar?
}

export const EVENT_TYPES: EventType[] = [
  { id: "fomc", label: "FOMC (decisão)", kind: "point", n: 5, desc: "Dia da decisão de juros do Fed (2º dia da reunião), 5 pregões antes e depois.", color: "#f59e0b", source: "federalreserve.gov/monetarypolicy/fomccalendars.htm", studyable: true },
  { id: "cme", label: "Vencimento dos futuros de Bitcoin (CME)", kind: "point", n: 5, desc: "Última sexta-feira do mês (se for feriado, o pregão anterior), 5 pregões antes e depois.", color: "#a78bfa", source: "Regra do contrato mensal de Bitcoin da CME", studyable: true },
  { id: "opex", label: "Vencimento mensal de opções", kind: "point", n: 5, desc: "Terceira sexta-feira do mês (se for feriado, a quinta-feira), 5 pregões antes e depois.", color: "#38bdf8", source: "Regra do calendário de opções listadas dos EUA", studyable: true },
  { id: "f13", label: "Prazo dos formulários 13F", kind: "point", n: 5, desc: "Prazo legal: 45 dias depois do fim do trimestre (próximo dia útil se cair no fim de semana). Os dados saem até essa data.", color: "#fb7185", source: "SEC (Regra 13f-1), prazo de 45 dias", studyable: true },
  { id: "hol", label: "Feriados da bolsa dos EUA", kind: "point", n: 3, desc: "3 pregões antes e 3 depois de cada feriado da NYSE.", color: "#94a3b8", source: "Calendário de feriados da NYSE (regra)", studyable: true },
  { id: "mstart", label: "Início do mês", kind: "window", n: 5, desc: "Primeiros 5 pregões do mês.", color: "#22c55e", source: "Pregões do próprio histórico", studyable: true },
  { id: "mend", label: "Final do mês", kind: "window", n: 5, desc: "Últimos 5 pregões do mês.", color: "#ef4444", source: "Pregões do próprio histórico", studyable: true },
  { id: "qstart", label: "Início do trimestre", kind: "window", n: 10, desc: "Primeiros 10 pregões de janeiro, abril, julho e outubro.", color: "#14b8a6", source: "Pregões do próprio histórico", studyable: true },
  { id: "qend", label: "Final do trimestre", kind: "window", n: 10, desc: "Últimos 10 pregões de março, junho, setembro e dezembro.", color: "#f97316", source: "Pregões do próprio histórico", studyable: true },
  { id: "yend", label: "Fechamento anual", kind: "window", n: 15, desc: "Últimos 15 pregões de dezembro.", color: "#e879f9", source: "Pregões do próprio histórico", studyable: true },
  { id: "pce", label: "PCE (inflação preferida do Fed)", kind: "point", n: 3, desc: "Personal Income and Outlays (BEA), 8h30 de Nova York. Só datas futuras conferidas; lista parcial.", color: "#84cc16", source: "bea.gov/news/schedule", studyable: false },
  { id: "cpi", label: "CPI (inflação dos EUA)", kind: "point", n: 3, desc: "Divulgação do índice de preços ao consumidor (8h30 de Nova York).", color: "#eab308", source: "bls.gov/schedule/news_release/cpi.htm", studyable: false },
  { id: "nfp", label: "Payroll (Emprego dos EUA)", kind: "point", n: 3, desc: "Relatório de emprego (Employment Situation, 8h30 de Nova York).", color: "#06b6d4", source: "bls.gov/schedule/news_release/empsit.htm", studyable: false },
];
export const eventType = (id: string) => EVENT_TYPES.find((e) => e.id === id);

/** Dia da decisão (2º dia da reunião). 2025-08-22 foi votação por notação, não reunião. Datas de 2027 são provisórias segundo o próprio Fed. */
export const FOMC_DECISIONS = [
  "2024-01-31", "2024-03-20", "2024-05-01", "2024-06-12", "2024-07-31", "2024-09-18", "2024-11-07", "2024-12-18",
  "2025-01-29", "2025-03-19", "2025-05-07", "2025-06-18", "2025-07-30", "2025-09-17", "2025-10-29", "2025-12-10",
  "2026-01-28", "2026-03-18", "2026-04-29", "2026-06-17", "2026-07-29", "2026-09-16", "2026-10-28", "2026-12-09",
  "2027-01-27", "2027-03-17", "2027-04-28", "2027-06-09", "2027-07-28", "2027-09-15", "2027-10-27", "2027-11-17",
];
/** Publicações do BLS conferidas na página oficial de cronograma (apenas as futuras; o histórico completo, com os atrasos de 2025, ainda não foi carregado). */
export const CPI_RELEASES = ["2026-11-10", "2026-12-10", "2027-01-13", "2027-02-11", "2027-03-10", "2027-04-13", "2027-05-12", "2027-06-10", "2027-07-14", "2027-08-11", "2027-09-14", "2027-10-14", "2027-11-10", "2027-12-10"];
export const NFP_RELEASES = ["2026-11-06", "2026-12-04", "2027-01-08", "2027-02-05", "2027-03-05", "2027-04-02", "2027-05-07", "2027-06-04", "2027-07-02", "2027-08-06", "2027-09-03", "2027-10-08", "2027-11-05", "2027-12-03"];

/** PCE (BEA): apenas as datas de 2027 que apareceram claramente no cronograma oficial. Lista PARCIAL: faltam meses não conferidos. */
export const PCE_RELEASES = ["2027-02-25", "2027-03-31", "2027-05-27", "2027-07-29", "2027-08-25"];

/* ---------- datas por regra ---------- */
const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const dow = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay();
const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const nthWeekday = (y: number, m: number, wd: number, n: number) => { const first = dow(iso(y, m, 1)); return iso(y, m, 1 + ((wd - first + 7) % 7) + (n - 1) * 7); };
const lastWeekday = (y: number, m: number, wd: number) => { const last = new Date(Date.UTC(y, m, 0)).getUTCDate(); const d = dow(iso(y, m, last)); return iso(y, m, last - ((d - wd + 7) % 7)); };

/** Domingo de Páscoa (algoritmo de Gauss/Meeus), para a Sexta-feira Santa. */
export function easter(y: number): string {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return iso(y, month, day);
}

/** Feriados da NYSE: Ano Novo, MLK, Presidentes, Sexta-feira Santa, Memorial Day, Juneteenth, Independência, Trabalho, Ação de Graças e Natal. */
export function nyseHolidays(y: number): string[] {
  const observed = (date: string, saturdayBack = true) => { const w = dow(date); return w === 6 ? (saturdayBack ? addDays(date, -1) : date) : w === 0 ? addDays(date, 1) : date; };
  const list = [
    observed(iso(y, 1, 1), false), // Ano Novo em sábado não é compensado na sexta
    nthWeekday(y, 1, 1, 3), nthWeekday(y, 2, 1, 3),
    addDays(easter(y), -2),
    lastWeekday(y, 5, 1),
    observed(iso(y, 6, 19)), observed(iso(y, 7, 4)),
    nthWeekday(y, 9, 1, 1), nthWeekday(y, 11, 4, 4),
    observed(iso(y, 12, 25)),
  ];
  return list.filter((d) => d.startsWith(`${y}-`)).sort();
}
const isHoliday = (date: string, set: Set<string>) => dow(date) === 0 || dow(date) === 6 || set.has(date);
const prevBusiness = (date: string, set: Set<string>) => { let d = date; while (isHoliday(d, set)) d = addDays(d, -1); return d; };
const nextBusiness = (date: string, set: Set<string>) => { let d = date; while (isHoliday(d, set)) d = addDays(d, 1); return d; };

export function holidaySet(y0: number, y1: number): Set<string> {
  const s = new Set<string>();
  for (let y = y0 - 1; y <= y1 + 1; y++) nyseHolidays(y).forEach((d) => s.add(d));
  return s;
}

/** Vencimentos mensais de opções: 3ª sexta-feira (feriado: quinta-feira anterior). */
export const optionsExpiries = (y0: number, y1: number): string[] => {
  const hs = holidaySet(y0, y1), out: string[] = [];
  for (let y = y0; y <= y1; y++) for (let m = 1; m <= 12; m++) out.push(prevBusiness(nthWeekday(y, m, 5, 3), hs));
  return out;
};
/** Vencimentos mensais dos futuros de Bitcoin da CME: última sexta-feira do mês (feriado: pregão anterior). */
export const cmeExpiries = (y0: number, y1: number): string[] => {
  const hs = holidaySet(y0, y1), out: string[] = [];
  for (let y = y0; y <= y1; y++) for (let m = 1; m <= 12; m++) out.push(prevBusiness(lastWeekday(y, m, 5), hs));
  return out;
};
/** Prazo do 13F: 45 dias depois de 31/03, 30/06, 30/09 e 31/12 (próximo dia útil se cair em fim de semana ou feriado). */
export const f13Deadlines = (y0: number, y1: number): string[] => {
  const hs = holidaySet(y0, y1), out: string[] = [];
  for (let y = y0 - 1; y <= y1; y++) for (const [m, d] of [[3, 31], [6, 30], [9, 30], [12, 31]]) out.push(nextBusiness(addDays(iso(y, m, d), 45), hs));
  return out.filter((d) => +d.slice(0, 4) >= y0 && +d.slice(0, 4) <= y1);
};

/** Datas (YYYY-MM-DD) de cada tipo de evento pontual no intervalo de anos. Janelas (mês, trimestre, ano) saem dos pregões reais, em ecci-study. */
export function pointDates(id: string, y0: number, y1: number): string[] {
  switch (id) {
    case "fomc": return FOMC_DECISIONS.filter((d) => +d.slice(0, 4) >= y0 && +d.slice(0, 4) <= y1);
    case "cme": return cmeExpiries(y0, y1);
    case "opex": return optionsExpiries(y0, y1);
    case "f13": return f13Deadlines(y0, y1);
    case "hol": { const out: string[] = []; for (let y = y0; y <= y1; y++) out.push(...nyseHolidays(y)); return out; }
    case "pce": return PCE_RELEASES;
    case "cpi": return CPI_RELEASES;
    case "nfp": return NFP_RELEASES;
    default: return [];
  }
}

/** Horário de um evento em Nova York e em Brasília, a partir da hora local de Nova York. */
export function nyToBrt(date: string, hhmm: string): { ny: string; brt: string } {
  const [hh, mm] = hhmm.split(":").map(Number);
  const [y, m, d] = date.split("-").map(Number);
  const nyHour = (utc: number) => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "2-digit", hour12: false }).format(utc)) % 24;
  let utc = Date.UTC(y, m - 1, d, hh + 5, mm);
  if (nyHour(utc) !== hh) utc = Date.UTC(y, m - 1, d, hh + 4, mm); // horário de verão (EDT)
  const brt = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit", hour12: false }).format(utc);
  return { ny: hhmm, brt };
}
export const EVENT_TIME: Record<string, string | null> = { fomc: "14:00", pce: "08:30", cpi: "08:30", nfp: "08:30", cme: null, opex: null, f13: null, hol: null };
