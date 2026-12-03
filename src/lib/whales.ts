import { cached, fetchJson, type Cached } from "./market";
import { mergeWhales, parseBlockchair, parseWhaleAlert, type Whale } from "./whales-calc";

/**
 * Transferências grandes de cripto, buscadas online.
 * - Com a chave WHALE_ALERT_API_KEY (plano pago deles), usa a própria API da Whale Alert (várias redes, com nome das corretoras).
 * - Sem chave, usa a API pública do Blockchair (Bitcoin e Ethereum), que não exige cadastro.
 * Os dados são guardados por 3 minutos para não estourar o limite das fontes.
 */
export const MIN_USD = 100_000;
const TTL = 180;

async function viaWhaleAlert(key: string): Promise<Whale[]> {
  const start = Math.floor(Date.now() / 1000) - 3600; // a API grátis/barata só olha a última hora
  const raw = await fetchJson<unknown>(`https://api.whale-alert.io/v1/transactions?api_key=${encodeURIComponent(key)}&min_value=${MIN_USD}&start=${start}&limit=100`);
  return parseWhaleAlert(raw);
}

async function viaBlockchair(): Promise<Whale[]> {
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString().slice(0, 19).replace("T", " ");
  const q = (field: string) => encodeURIComponent(`time(${since}..),${field}(${MIN_USD}..)`);
  const [btc, eth] = await Promise.allSettled([
    fetchJson<unknown>(`https://api.blockchair.com/bitcoin/transactions?q=${q("output_total_usd")}&s=output_total_usd(desc)&limit=40`),
    fetchJson<unknown>(`https://api.blockchair.com/ethereum/transactions?q=${q("value_usd")}&s=value_usd(desc)&limit=40`),
  ]);
  if (btc.status === "rejected" && eth.status === "rejected") throw btc.reason;
  return mergeWhales(btc.status === "fulfilled" ? parseBlockchair(btc.value, "bitcoin") : [], eth.status === "fulfilled" ? parseBlockchair(eth.value, "ethereum") : []);
}

export interface WhaleFeed { whales: Whale[]; source: string }

export async function getWhales(): Promise<Cached<WhaleFeed>> {
  const key = process.env.WHALE_ALERT_API_KEY?.trim();
  return cached<WhaleFeed>(key ? "whales:wa:v1" : "whales:bc:v1", TTL, async () => {
    if (key) return { whales: mergeWhales(await viaWhaleAlert(key)), source: "Whale Alert" };
    return { whales: await viaBlockchair(), source: "Blockchair (Bitcoin e Ethereum)" };
  });
}
