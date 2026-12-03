/** Transferências grandes ("baleias"). Funções puras, sem rede, para dar para testar. */
export interface Whale {
  chain: "bitcoin" | "ethereum" | string;
  symbol: string;
  hash: string;
  time: number; // unix, segundos
  amount: number | null;
  usd: number;
  from: string | null;
  to: string | null;
  note?: string;
  /** Moedas paradas há muito tempo que voltaram a se mexer (anos desde que foram recebidas). */
  dormantYears?: number;
  /** Recebidas até 2011: era Satoshi. */
  satoshiEra?: boolean;
}

const num = (v: unknown): number | null => { const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN; return Number.isFinite(n) ? n : null; };
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/** Resposta da API da Whale Alert (v1): { transactions: [...] }. */
export function parseWhaleAlert(raw: unknown): Whale[] {
  const list = (raw as { transactions?: unknown[] } | null)?.transactions;
  if (!Array.isArray(list)) return [];
  const out: Whale[] = [];
  for (const t of list as Record<string, unknown>[]) {
    const usd = num(t.amount_usd), time = num(t.timestamp), hash = str(t.hash);
    if (usd === null || time === null || !hash) continue;
    const label = (side: unknown) => {
      const s = side as { owner?: unknown; owner_type?: unknown; address?: unknown } | null;
      const owner = str(s?.owner);
      return owner && owner !== "unknown" ? owner : str(s?.owner_type) === "exchange" ? "Corretora" : str(s?.address);
    };
    out.push({ chain: String(t.blockchain ?? ""), symbol: String(t.symbol ?? "").toUpperCase(), hash, time, amount: num(t.amount), usd, from: label(t.from), to: label(t.to), note: str(t.transaction_type) ?? undefined });
  }
  return out;
}

const SATS = 1e8;
const WEI = 1e18;

/** Blockchair /transactions. Bitcoin: output_total (satoshis); Ethereum: value (wei). O dólar vem de price (preço atual da moeda). */
export function parseBlockchair(raw: unknown, chain: "bitcoin" | "ethereum", price: number): Whale[] {
  const list = (raw as { data?: unknown[] } | null)?.data;
  if (!Array.isArray(list) || !(price > 0)) return [];
  const out: Whale[] = [];
  for (const t of list as Record<string, unknown>[]) {
    const hash = str(t.hash);
    const iso = str(t.time);
    const time = iso ? Math.floor(Date.parse(iso.replace(" ", "T") + "Z") / 1000) : NaN;
    if (!hash || !Number.isFinite(time)) continue;
    if (chain === "bitcoin") {
      const sats = num(t.output_total);
      if (sats === null) continue;
      const amount = sats / SATS;
      out.push({ chain, symbol: "BTC", hash, time, amount, usd: amount * price, from: null, to: null, note: `${num(t.input_count) ?? "?"} entradas → ${num(t.output_count) ?? "?"} saídas` });
    } else {
      const wei = num(t.value);
      if (wei === null) continue;
      const amount = wei / WEI;
      out.push({ chain, symbol: "ETH", hash, time, amount, usd: amount * price, from: str(t.sender), to: str(t.recipient) });
    }
  }
  return out;
}

const SATOSHI_END = Date.UTC(2012, 0, 1) / 1000; // moedas recebidas antes de 2012

/** Blockchair /bitcoin/outputs gastos há pouco, com a data em que foram recebidos: junta por transação de gasto. */
export function parseDormant(raw: unknown, price: number): Whale[] {
  const list = (raw as { data?: unknown[] } | null)?.data;
  if (!Array.isArray(list) || !(price > 0)) return [];
  const by = new Map<string, Whale>();
  for (const o of list as Record<string, unknown>[]) {
    const hash = str(o.spending_transaction_hash);
    const siso = str(o.spending_time), riso = str(o.time);
    const sats = num(o.value);
    if (!hash || !siso || !riso || sats === null) continue;
    const spent = Math.floor(Date.parse(siso.replace(" ", "T") + "Z") / 1000);
    const recv = Math.floor(Date.parse(riso.replace(" ", "T") + "Z") / 1000);
    if (!Number.isFinite(spent) || !Number.isFinite(recv)) continue;
    const years = Math.max(0, (spent - recv) / (365.25 * 86400));
    const cur = by.get(hash);
    const amount = sats / SATS;
    if (cur) {
      cur.amount = (cur.amount ?? 0) + amount;
      cur.usd = (cur.amount ?? 0) * price;
      cur.dormantYears = Math.max(cur.dormantYears ?? 0, years);
      cur.satoshiEra = cur.satoshiEra || recv < SATOSHI_END;
      cur.from = str(o.recipient) ?? cur.from;
    } else {
      by.set(hash, { chain: "bitcoin", symbol: "BTC", hash, time: spent, amount, usd: amount * price, from: str(o.recipient), to: null, dormantYears: years, satoshiEra: recv < SATOSHI_END, note: "moedas paradas voltaram a se mexer" });
    }
  }
  return [...by.values()];
}

export const short = (a: string | null) => (!a ? "—" : a.length > 16 && /^(0x|bc1|[13])/i.test(a) ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);

export function explorerUrl(w: Pick<Whale, "chain" | "hash">): string {
  return w.chain === "bitcoin" || w.chain === "ethereum" ? `https://whale-alert.io/transaction/${w.chain}/${w.hash}` : `https://whale-alert.io/`;
}

/** Une listas, tira repetidas (mesmo hash) e ordena da mais nova para a mais antiga. */
export function mergeWhales(...lists: Whale[][]): Whale[] {
  const map = new Map<string, Whale>();
  for (const w of lists.flat()) {
    const k = `${w.chain}:${w.hash}`;
    const cur = map.get(k);
    // se a mesma transação aparece como "dormente", mantém essa marca (e os dados dela)
    if (!cur || (w.dormantYears !== undefined && cur.dormantYears === undefined)) map.set(k, cur ? { ...cur, ...w, from: w.from ?? cur.from, to: w.to ?? cur.to } : w);
  }
  return [...map.values()].sort((a, b) => b.time - a.time);
}
