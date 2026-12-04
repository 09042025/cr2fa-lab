import { cached, fetchJson, type Cached } from "./market";
import { mergeWhales, parseBlockchair, parseDormant, parseWhaleAlert, type Whale } from "./whales-calc";

/**
 * Transferências grandes de cripto, buscadas online.
 * - Com a chave WHALE_ALERT_API_KEY da API REST da Whale Alert (plano Enterprise), usa a própria Whale Alert.
 *   (O plano de US$ 29,95 deles é só WebSocket e de uso pessoal: não serve para esta aba.)
 * - Sem chave, usa a API pública do Blockchair (Bitcoin e Ethereum), que não exige cadastro.
 *   Também procura moedas paradas há anos (como as da era Satoshi) que voltaram a se mexer.
 * Os dados ficam guardados por 3 minutos para não estourar o limite das fontes.
 */
const TTL = 300;
const FETCH_MIN = 500_000; // busca uma vez só, a partir de US$ 500 mil; a página filtra o valor mínimo escolhido
const BC = "https://api.blockchair.com";
/** Com a chave do Blockchair (plano pago) o servidor não é mais bloqueado (erro 430) pelo uso gratuito. */
const withKey = (url: string) => {
  const k = process.env.BLOCKCHAIR_API_KEY?.trim();
  return k ? `${url}${url.includes("?") ? "&" : "?"}key=${encodeURIComponent(k)}` : url;
};

export interface WhaleFeed { whales: Whale[]; source: string; errors: string[] }

async function viaWhaleAlert(key: string, minUsd: number): Promise<Whale[]> {
  const start = Math.floor(Date.now() / 1000) - 3600; // esta API só olha a última hora
  const raw = await fetchJson<unknown>(`https://api.whale-alert.io/v1/transactions?api_key=${encodeURIComponent(key)}&min_value=${minUsd}&start=${start}&limit=100`);
  return parseWhaleAlert(raw);
}

const price = async (chain: "bitcoin" | "ethereum") => {
  const r = await cached<number>(`whales:price:${chain}`, 600, async () => {
    const j = await fetchJson<{ data?: { market_price_usd?: number } }>(withKey(`${BC}/${chain}/stats`));
    const p = Number(j.data?.market_price_usd);
    if (!(p > 0)) throw new Error(`sem preço de ${chain}`);
    return p;
  });
  if (r.data === null) throw new Error(r.error || `sem preço de ${chain}`);
  return r.data;
};
const stamp = (hoursAgo: number) => new Date(Date.now() - hoursAgo * 3600 * 1000).toISOString().slice(0, 19).replace("T", " ");

async function viaBlockchair(minUsd: number): Promise<{ whales: Whale[]; errors: string[] }> {
  const errors: string[] = [];
  const run = async (nome: string, job: () => Promise<Whale[]>) => { try { return await job(); } catch (e) { errors.push(`${nome}: ${e instanceof Error ? e.message : "falhou"}`); return []; } };
  const [btc, eth, dormant] = await Promise.all([
    run("Bitcoin", async () => {
      const p = await price("bitcoin");
      const sats = Math.floor((minUsd / p) * 1e8);
      const raw = await fetchJson<unknown>(withKey(`${BC}/bitcoin/transactions?q=${encodeURIComponent(`time(${stamp(48)}..),output_total(${sats}..)`)}&s=time(desc)&limit=100`));
      return parseBlockchair(raw, "bitcoin", p);
    }),
    run("Ethereum", async () => {
      const p = await price("ethereum");
      const wei = BigInt(Math.floor(minUsd / p)) * 10n ** 18n;
      const raw = await fetchJson<unknown>(withKey(`${BC}/ethereum/transactions?q=${encodeURIComponent(`time(${stamp(48)}..),value(${wei.toString()}..)`)}&s=time(desc)&limit=100`));
      return parseBlockchair(raw, "ethereum", p);
    }),
    run("Moedas paradas", async () => {
      const p = await price("bitcoin");
      const sats = Math.floor((minUsd / p) * 1e8);
      const raw = await fetchJson<unknown>(withKey(`${BC}/bitcoin/outputs?q=${encodeURIComponent(`spending_time(${stamp(72)}..),lifespan(157788000..),value(${sats}..)`)}&s=spending_time(desc)&limit=100`));
      return parseDormant(raw, p);
    }),
  ]);
  return { whales: mergeWhales(btc, eth, dormant), errors };
}

export async function getWhales(): Promise<Cached<WhaleFeed>> {
  const minUsd = FETCH_MIN;
  const key = process.env.WHALE_ALERT_API_KEY?.trim();
  return cached<WhaleFeed>(`whales:${key ? "wa" : "bc"}:v4`, TTL, async () => {
    if (key) return { whales: mergeWhales(await viaWhaleAlert(key, minUsd)), source: "Whale Alert", errors: [] };
    const r = await viaBlockchair(minUsd);
    if (r.whales.length === 0 && r.errors.length === 3) {
      const bloqueado = r.errors.some((e) => /HTTP (430|434|503)/.test(e));
      throw new Error(bloqueado ? `${r.errors[0]} — a fonte gratuita bloqueou o servidor; é preciso uma chave do Blockchair (BLOCKCHAIR_API_KEY)` : r.errors[0]);
    }
    return { ...r, source: "Blockchair (Bitcoin e Ethereum)" };
  });
}
