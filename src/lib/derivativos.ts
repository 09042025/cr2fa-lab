import { cached, fetchJson, type Cached } from "./market";
import { db } from "./db";
import { computeMetrics, type Book, type DerivMetrics, type RawFut, type RawOpt } from "./derivativos-calc";

/** Deribit: API pública e gratuita, sem chave. Só BTC. */
const D = "https://www.deribit.com/api/v2/public";
async function dj<T>(path: string, ms = 25000): Promise<T> {
  const r = await fetchJson<{ result?: T }>(`${D}/${path}`, {}, ms);
  if (r.result === undefined) throw new Error("resposta sem resultado");
  return r.result;
}
const num = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);
const day = (ms: number) => Math.floor(ms / 86400000);

interface SummaryRow { instrument_name?: string; open_interest?: number; mark_iv?: number; mark_price?: number; funding_8h?: number; current_funding?: number }

/** Retrato do momento (cache de 10 min). Cada parte pode falhar sozinha; só falha tudo se nada respondeu. */
export function getDerivNow(): Promise<Cached<DerivMetrics>> {
  return cached<DerivMetrics>("deriv:now:v1", 10 * 60, async () => {
    const [fu, op, ix, bk] = await Promise.allSettled([
      dj<SummaryRow[]>("get_book_summary_by_currency?currency=BTC&kind=future"),
      dj<SummaryRow[]>("get_book_summary_by_currency?currency=BTC&kind=option", 40000),
      dj<{ index_price?: number }>("get_index_price?index_name=btc_usd"),
      dj<{ bids?: [number, number][]; asks?: [number, number][]; mark_price?: number }>("get_order_book?instrument_name=BTC-PERPETUAL&depth=10000", 40000),
    ]);
    const futures: RawFut[] = fu.status === "fulfilled" ? fu.value.filter((r) => r.instrument_name).map((r) => ({ name: r.instrument_name as string, oi: num(r.open_interest), mark: num(r.mark_price), funding8h: num(r.funding_8h) ?? num(r.current_funding) })) : [];
    const options: RawOpt[] = op.status === "fulfilled" ? op.value.filter((r) => r.instrument_name && num(r.open_interest) !== null).map((r) => ({ name: r.instrument_name as string, oi: r.open_interest as number, iv: num(r.mark_iv) })) : [];
    const spot = ix.status === "fulfilled" ? num(ix.value.index_price) : null;
    const book: Book | null = bk.status === "fulfilled" && bk.value.bids && bk.value.asks ? { bids: bk.value.bids, asks: bk.value.asks, mark: num(bk.value.mark_price) } : null;
    if (!futures.length && !options.length) throw new Error(fu.status === "rejected" ? String(fu.reason?.message ?? fu.reason) : "sem dados da Deribit");
    return computeMetrics({ futures, options, spot, book, nowMs: Date.now() });
  });
}

/** Média diária da taxa de financiamento (por 8 h) dos últimos 30 dias: pares [dia, valor]. */
export function getFundingDaily(): Promise<Cached<[number, number][]>> {
  return cached<[number, number][]>("deriv:funding:v1", 6 * 3600, async () => {
    const end = Date.now(), start = end - 30 * 86400000;
    const rows = await dj<{ timestamp?: number; interest_8h?: number }[]>(`get_funding_rate_history?instrument_name=BTC-PERPETUAL&start_timestamp=${start}&end_timestamp=${end}`);
    const by = new Map<number, { s: number; n: number }>();
    for (const r of rows) { const t = num(r.timestamp), x = num(r.interest_8h); if (t === null || x === null) continue; const d = day(t), c = by.get(d) ?? { s: 0, n: 0 }; c.s += x; c.n++; by.set(d, c); }
    const out = [...by].map(([d, c]) => [d, c.s / c.n] as [number, number]).sort((a, b) => a[0] - b[0]);
    if (out.length < 3) throw new Error("histórico de financiamento curto demais");
    return out;
  });
}

/** DVOL (índice de volatilidade implícita da Deribit), fechamento diário, ~1 ano: pares [dia, valor]. */
export function getDvolDaily(): Promise<Cached<[number, number][]>> {
  return cached<[number, number][]>("deriv:dvol:v1", 6 * 3600, async () => {
    const end = Date.now(), start = end - 400 * 86400000;
    const r = await dj<{ data?: number[][] }>(`get_volatility_index_data?currency=BTC&start_timestamp=${start}&end_timestamp=${end}&resolution=1D`, 40000);
    const out = (r.data ?? []).filter((x) => Array.isArray(x) && Number.isFinite(x[0]) && Number.isFinite(x[4])).map((x) => [day(x[0]), x[4]] as [number, number]).sort((a, b) => a[0] - b[0]);
    if (out.length < 30) throw new Error("histórico do DVOL curto demais");
    return out;
  });
}

/* ---------- histórico próprio: uma linha por dia, guardada no banco (a Deribit não entrega série de OI, basis, skew etc.) ---------- */
const PREFIX = "deriv:hist:";
export function saveDerivDay(d: number, m: DerivMetrics) {
  db().prepare("INSERT INTO cache (key, value, fetched_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, fetched_at = excluded.fetched_at").run(`${PREFIX}${d}`, JSON.stringify(m), Math.floor(Date.now() / 1000));
}
export function loadDerivHist(): Map<number, DerivMetrics> {
  const rows = db().prepare("SELECT key, value FROM cache WHERE key LIKE ?").all(`${PREFIX}%`) as { key: string; value: string }[];
  const out = new Map<number, DerivMetrics>();
  for (const r of rows) { try { out.set(Number(r.key.slice(PREFIX.length)), JSON.parse(r.value) as DerivMetrics); } catch { /* linha corrompida: ignora */ } }
  return out;
}
