import { cached } from "./market";

/** Posições semanais dos futuros de Bitcoin da CME (relatório TFF da CFTC, só futuros). Fonte pública, sem chave. */
export interface CotRow { date: string; oi: number; levLong: number; levShort: number; amLong: number; amShort: number; dealerLong: number | null; dealerShort: number | null }
export interface Cot { rows: CotRow[]; market: string }

const num = (v: unknown): number | null => { const n = Number(v); return v !== undefined && v !== null && v !== "" && Number.isFinite(n) ? n : null; };
const pick = (r: Record<string, unknown>, ...keys: string[]) => { for (const k of keys) { const n = num(r[k]); if (n !== null) return n; } return null; };

/** Converte as linhas do JSON da CFTC. Aceita os nomes de coluna com e sem o sufixo "_all". Linhas incompletas são descartadas. */
export function parseCot(json: unknown): Cot {
  if (!Array.isArray(json)) throw new Error("formato inesperado da CFTC");
  const byCode = new Map<string, { name: string; rows: CotRow[] }>();
  for (const r of json as Record<string, unknown>[]) {
    const date = String(r.report_date_as_yyyy_mm_dd ?? "").slice(0, 10);
    const oi = pick(r, "open_interest_all"), levLong = pick(r, "lev_money_positions_long", "lev_money_positions_long_all"), levShort = pick(r, "lev_money_positions_short", "lev_money_positions_short_all");
    const amLong = pick(r, "asset_mgr_positions_long", "asset_mgr_positions_long_all"), amShort = pick(r, "asset_mgr_positions_short", "asset_mgr_positions_short_all");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || oi === null || oi <= 0 || levLong === null || levShort === null || amLong === null || amShort === null) continue;
    const code = String(r.cftc_contract_market_code ?? r.market_and_exchange_names ?? "?");
    const g = byCode.get(code) ?? { name: String(r.market_and_exchange_names ?? "Bitcoin CME"), rows: [] };
    g.rows.push({ date, oi, levLong, levShort, amLong, amShort, dealerLong: pick(r, "dealer_positions_long_all", "dealer_positions_long"), dealerShort: pick(r, "dealer_positions_short_all", "dealer_positions_short") });
    byCode.set(code, g);
  }
  // se mais de um contrato casar com o filtro, usa o de maior série (o BTC padrão de 5 BTC por contrato)
  const best = [...byCode.values()].sort((a, b) => b.rows.length - a.rows.length)[0];
  if (!best || best.rows.length < 10) throw new Error("poucas semanas de dados da CFTC");
  return { market: best.name, rows: best.rows.sort((a, b) => a.date.localeCompare(b.date)) };
}

const BASE = "https://publicreporting.cftc.gov/resource/gpe5-46if.json";
async function get(where: string): Promise<unknown> {
  const res = await fetch(`${BASE}?$where=${encodeURIComponent(where)}&$order=report_date_as_yyyy_mm_dd&$limit=5000`, { headers: { accept: "application/json", "user-agent": "Mozilla/5.0 (compatible; NizaInvest/1.0)" }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} na CFTC`);
  return res.json();
}

/** Cache de 12 horas (o relatório é semanal, divulgado às sextas com dados de terça). */
export function getCot() {
  return cached<Cot>("cftc:btc-cme:v1", 12 * 60 * 60, async () => {
    try { return parseCot(await get("upper(market_and_exchange_names) like 'BITCOIN - CHICAGO MERCANTILE EXCHANGE%'")); }
    catch { return parseCot(await get("cftc_contract_market_code='133741'")); }
  });
}
