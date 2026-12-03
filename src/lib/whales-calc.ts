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

/** Resposta da API pública do Blockchair: { data: [...] }. Bitcoin usa output_total*, Ethereum usa value*. */
export function parseBlockchair(raw: unknown, chain: "bitcoin" | "ethereum"): Whale[] {
  const list = (raw as { data?: unknown[] } | null)?.data;
  if (!Array.isArray(list)) return [];
  const out: Whale[] = [];
  for (const t of list as Record<string, unknown>[]) {
    const hash = str(t.hash);
    const iso = str(t.time);
    const time = iso ? Math.floor(Date.parse(iso.replace(" ", "T") + "Z") / 1000) : NaN;
    if (!hash || !Number.isFinite(time)) continue;
    if (chain === "bitcoin") {
      const usd = num(t.output_total_usd), sats = num(t.output_total);
      if (usd === null) continue;
      out.push({ chain, symbol: "BTC", hash, time, amount: sats === null ? null : sats / 1e8, usd, from: null, to: null, note: `${num(t.input_count) ?? "?"} entradas → ${num(t.output_count) ?? "?"} saídas` });
    } else {
      const usd = num(t.value_usd), wei = num(t.value);
      if (usd === null) continue;
      out.push({ chain, symbol: "ETH", hash, time, amount: wei === null ? null : wei / 1e18, usd, from: str(t.sender), to: str(t.recipient) });
    }
  }
  return out;
}

export const short = (a: string | null) => (!a ? "—" : a.length > 16 && /^(0x|bc1|[13])/i.test(a) ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);

export function explorerUrl(w: Pick<Whale, "chain" | "hash">): string {
  return w.chain === "bitcoin" || w.chain === "ethereum" ? `https://whale-alert.io/transaction/${w.chain}/${w.hash}` : `https://whale-alert.io/`;
}

/** Une listas, tira repetidas (mesmo hash) e ordena da mais nova para a mais antiga. */
export function mergeWhales(...lists: Whale[][]): Whale[] {
  const seen = new Set<string>();
  const all: Whale[] = [];
  for (const w of lists.flat()) { const k = `${w.chain}:${w.hash}`; if (!seen.has(k)) { seen.add(k); all.push(w); } }
  return all.sort((a, b) => b.time - a.time);
}
