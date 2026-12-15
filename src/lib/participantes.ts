import { cached, fetchJson, type Cached } from "./market";
import { fetchMetric, sleep } from "./onchain";
import { epochDay } from "./onchain-defs";
import { parseHolderRows } from "./onchain-calc";

/**
 * Fontes do 4º pilar (participantes e rotação de capital). Todas gratuitas e públicas; nada é inventado:
 * se uma fonte não responder, a variável correspondente fica "indisponível" e reduz a confiança.
 *  - Coin Metrics (comunitária): supply por faixa de saldo e supply nas corretoras. As métricas existentes são
 *    descobertas pelo catálogo da própria API, porque o plano gratuito pode não ter todas.
 *  - DefiLlama: oferta total de stablecoins (combustível de compra do mercado).
 *  - CoinGecko: tesourarias de empresas públicas com Bitcoin e dominância do BTC.
 */

const CM = "https://community-api.coinmetrics.io/v4";
/** O cache grava JSON: Map não sobrevive, então guardamos pares [dia, valor]. */
export type Pairs = [number, number][];
export type DayMap = Record<string, Pairs>;
const pairs = (m: Map<number, number>): Pairs => [...m.entries()];

export interface CmFlowRaw { bands: DayMap; exchange: Pairs | null; thresholds: { name: string; btc: number }[]; missing: string[]; failed: string[]; catalogOk: boolean }

/** "SplyAdrBalNtv1K" → 1000 BTC. */
export const APPROX_SUPPLY = 20e6;
export function bandThreshold(metric: string): number | null {
  // "SplyAdrBal1in100K": saldo ≥ 1/100.000 do supply (≈ 200 BTC); existe na API gratuita, ao contrário das faixas em BTC
  const r = /^SplyAdrBal1in(\d+)(K|M|B)?$/.exec(metric);
  if (r) return APPROX_SUPPLY / (Number(r[1]) * (r[2] === "K" ? 1e3 : r[2] === "M" ? 1e6 : r[2] === "B" ? 1e9 : 1));
  const m = /^SplyAdrBalNtv(\d+(?:\.\d+)?)(K|M)?$/.exec(metric);
  if (!m) return null;
  return Number(m[1]) * (m[2] === "K" ? 1e3 : m[2] === "M" ? 1e6 : 1);
}

async function discover(): Promise<{ bands: string[]; exchange: boolean } | null> {
  try {
    const res = await fetchJson<{ data?: { metric?: string }[] }>(`${CM}/catalog/asset-metrics?assets=btc`, {}, 30000);
    const names = (res.data || []).map((x) => x.metric || "");
    if (!names.length) return null;
    return { bands: names.filter((n) => bandThreshold(n) !== null), exchange: names.includes("SplyExNtv") };
  } catch { return null; }
}

async function loadCm(): Promise<CmFlowRaw> {
  const found = await discover();
  // o plano gratuito devolve 403 para faixas de saldo; sem catálogo não vale gastar pedidos tentando adivinhar
  const bandNames = found ? found.bands : [];
  const wantExchange = found ? found.exchange : true;
  const bands: DayMap = {}, missing: string[] = [], failed: string[] = [];
  const list = [...bandNames, ...(wantExchange ? ["SplyExNtv"] : [])];
  if (found && !found.exchange) missing.push("SplyExNtv");
  let exchange: Pairs | null = null;
  let first = true;
  for (const m of list) {
    if (!first) await sleep(900);
    first = false;
    try {
      const map = await fetchMetric(m);
      if (map.size === 0) { missing.push(m); continue; }
      if (m === "SplyExNtv") exchange = pairs(map); else bands[m] = pairs(map);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "erro";
      if (/HTTP 40[034]/.test(msg)) missing.push(m); else failed.push(`${m} (${msg})`);
    }
  }
  const thresholds = Object.keys(bands).map((name) => ({ name, btc: bandThreshold(name) as number })).sort((a, b) => a.btc - b.btc);
  return { bands, exchange, thresholds, missing, failed, catalogOk: !!found };
}
export const getCmFlow = (): Promise<Cached<CmFlowRaw>> => cached<CmFlowRaw>("participantes:cm:v2", 6 * 3600, loadCm);

/** Oferta total de stablecoins em dólar (DefiLlama), por dia. */
async function loadStable(): Promise<Pairs> {
  const rows = await fetchJson<{ date?: string | number; totalCirculatingUSD?: { peggedUSD?: number } }[]>("https://stablecoins.llama.fi/stablecoincharts/all", {}, 30000);
  const out = new Map<number, number>();
  for (const r of rows) {
    const t = Number(r.date), v = r.totalCirculatingUSD?.peggedUSD;
    if (Number.isFinite(t) && typeof v === "number" && Number.isFinite(v) && v > 0) out.set(epochDay(new Date(t * 1000).toISOString().slice(0, 10)), v);
  }
  if (out.size < 30) throw new Error("DefiLlama sem histórico de stablecoins");
  return pairs(out);
}
export const getStable = (): Promise<Cached<Pairs>> => cached<Pairs>("participantes:stable:v2", 6 * 3600, loadStable);

export interface Treasury { name: string; symbol: string | null; country: string | null; btc: number; valueUsd: number | null; pctSupply: number | null; entryUsd: number | null; avgPrice: number | null; pnlPct: number | null }
export interface TreasuryData { totalBtc: number | null; totalUsd: number | null; companies: Treasury[] }
const cgHeaders = (): Record<string, string> => (process.env.COINGECKO_API_KEY ? { "x-cg-demo-api-key": process.env.COINGECKO_API_KEY } : {});

async function loadTreasuries(): Promise<TreasuryData> {
  const r = await fetchJson<{ total_holdings?: number; total_value_usd?: number; companies?: Record<string, unknown>[] }>("https://api.coingecko.com/api/v3/companies/public_treasury/bitcoin", { headers: cgHeaders() }, 20000);
  const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : null);
  const companies = (r.companies || []).map((c) => {
      const btc = num(c.total_holdings) ?? 0, entry = num(c.total_entry_value_usd), value = num(c.total_current_value_usd);
      return { entryUsd: entry && entry > 0 ? entry : null, avgPrice: entry && entry > 0 && btc > 0 ? entry / btc : null, pnlPct: entry && entry > 0 && value !== null ? value / entry - 1 : null, name: String(c.name ?? ""), symbol: c.symbol ? String(c.symbol) : null, country: c.country ? String(c.country) : null, btc, valueUsd: value, pctSupply: num(c.percentage_of_total_supply) }; })
    .filter((c) => c.name && c.btc > 0).sort((a, b) => b.btc - a.btc);
  if (!companies.length) throw new Error("CoinGecko sem tesourarias");
  return { totalBtc: num(r.total_holdings), totalUsd: num(r.total_value_usd), companies };
}
export const getTreasuries = (): Promise<Cached<TreasuryData>> => cached<TreasuryData>("participantes:treasury:v2", 6 * 3600, loadTreasuries);

async function loadDominance(): Promise<{ btc: number }> {
  const r = await fetchJson<{ data?: { market_cap_percentage?: { btc?: number } } }>("https://api.coingecko.com/api/v3/global", { headers: cgHeaders() }, 15000);
  const v = r.data?.market_cap_percentage?.btc;
  if (typeof v !== "number" || !Number.isFinite(v)) throw new Error("CoinGecko sem dominância");
  return { btc: v };
}
export const getDominance = (): Promise<Cached<{ btc: number }>> => cached<{ btc: number }>("participantes:dominance:v1", 30 * 60, loadDominance);

/**
 * Faixas de saldo (BTC mantido por carteiras de cada tamanho) pela BGeometrics, plano gratuito:
 * sem chave, últimos 4 anos, 10 pedidos por hora e 15 por dia. Por isso: 6 pedidos por dia, espaçados,
 * e depois de uma falha esperamos 3 horas antes de tentar de novo.
 */
// ordem de prioridade: baleias primeiro, porque o limite por hora pode cortar a sequência
export const BG_BANDS: [string, string][] = [["b1k_10k", "coins-addr-10K-1K-BTC"], ["o10k", "coins-addr-10K-BTC"], ["b100_1k", "coins-addr-1K-100-BTC"], ["b10_100", "coins-addr-100-10-BTC"], ["b1_10", "coins-addr-10-1-BTC"], ["u1", "coins-addr-1-BTC"]];
let bgCooldown = 0;

/** Cada faixa tem seu próprio cache de 24 h: se o limite do plano cortar a sequência (HTTP 429), o que já veio fica guardado e o resto é buscado depois. */
export async function getBgBands(): Promise<{ data: DayMap | null; error?: string; have: number }> {
  const out: DayMap = {};
  let error: string | undefined, called = false;
  for (const [k, path] of BG_BANDS) {
    const loader = async (): Promise<Pairs> => {
      if (Date.now() < bgCooldown) throw new Error("fonte em espera depois de uma falha");
      if (called) await sleep(1500);
      called = true;
      try {
        const rows = parseHolderRows(await fetchJson<unknown>(`https://bitcoin-data.com/v1/${path}`, {}, 30000));
        if (rows.length < 30) throw new Error(`${path} sem dados`);
        return rows;
      } catch (e) {
        const msg = e instanceof Error ? e.message : "erro";
        bgCooldown = Date.now() + (/429/.test(msg) ? 65 : 30) * 60 * 1000; // 429 = limite de 10 pedidos por hora
        throw e;
      }
    };
    const r = await cached<Pairs>(`participantes:bg:${k}:v1`, 24 * 3600, loader);
    if (r.data) out[k] = r.data; else { error = r.error; break; }
  }
  const have = Object.keys(out).length;
  return { data: have ? out : null, error: have < BG_BANDS.length ? error ?? "faixas incompletas" : undefined, have };
}
