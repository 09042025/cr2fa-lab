import { cached, fetchJson, type Cached } from "./market";
import { fredSeries, netLiquidity, type Obs } from "./fred";

/** Séries do FRED (St. Louis Fed), públicas e sem custo. Cada uma pode falhar sozinha. */
export const FRED_IDS = ["WALCL", "WTREGEN", "RRPONTSYD", "M2SL", "DTWEXBGS", "DFII10", "DGS10", "BAMLH0A0HYM2", "VIXCLS", "NASDAQCOM", "SP500", "DEXKOUS", "WRESBAL", "SOFR", "DCOILWTICO"] as const;
export interface MacroSet { series: Record<string, Obs[]>; failed: string[] }

export function getMacroSet(): Promise<Cached<MacroSet>> {
  return cached<MacroSet>("macro:fred:v2", 6 * 3600, async () => {
    const res = await Promise.allSettled(FRED_IDS.map((id) => fredSeries(id)));
    const series: Record<string, Obs[]> = {}, failed: string[] = [];
    res.forEach((r, i) => { if (r.status === "fulfilled") series[FRED_IDS[i]] = r.value; else failed.push(FRED_IDS[i]); });
    if (series.WALCL && series.WTREGEN && series.RRPONTSYD) series.NETLIQ = netLiquidity(series.WALCL, series.WTREGEN, series.RRPONTSYD);
    if (Object.keys(series).length < 3) throw new Error("FRED sem resposta");
    return { series, failed };
  });
}

/** Maior desvio do US$ 1 entre as 10 maiores stablecoins (DefiLlama). Em fração (0,002 = 0,2%). */
export function getPegStress(): Promise<Cached<{ maxDev: number; coin: string; n: number }>> {
  return cached("macro:peg:v1", 60 * 60, async () => {
    const r = await fetchJson<{ peggedAssets?: { symbol?: string; price?: number | null; circulating?: { peggedUSD?: number } }[] }>("https://stablecoins.llama.fi/stablecoins?includePrices=true", {}, 30000);
    const top = (r.peggedAssets ?? []).filter((a) => typeof a.circulating?.peggedUSD === "number").sort((a, b) => (b.circulating!.peggedUSD as number) - (a.circulating!.peggedUSD as number)).slice(0, 10)
      .filter((a) => typeof a.price === "number" && Number.isFinite(a.price) && (a.price as number) > 0.5 && (a.price as number) < 1.5);
    if (top.length < 3) throw new Error("DefiLlama sem preços das stablecoins");
    const w = top.reduce((m, a) => (Math.abs((a.price as number) - 1) > m.d ? { d: Math.abs((a.price as number) - 1), s: String(a.symbol ?? "?") } : m), { d: 0, s: "?" });
    return { maxDev: w.d, coin: w.s, n: top.length };
  });
}

/** Prêmio coreano (kimchi): preço do BTC na Upbit (KRW) ÷ (preço em US$ × dólar/won do FRED) − 1. Só o valor atual. */
export function getKimchi(usdkrw: number | null): Promise<Cached<{ premium: number; krw: number; usd: number; fx: number }>> {
  return cached("macro:kimchi:v1", 10 * 60, async () => {
    if (!usdkrw) throw new Error("sem câmbio dólar/won");
    const [up, cb] = await Promise.all([
      fetchJson<{ trade_price?: number }[]>("https://api.upbit.com/v1/ticker?markets=KRW-BTC", {}, 15000),
      fetchJson<{ price?: string }>("https://api.exchange.coinbase.com/products/BTC-USD/ticker", {}, 15000),
    ]);
    const krw = Number(up?.[0]?.trade_price), usd = Number(cb?.price);
    if (!(krw > 0 && usd > 0)) throw new Error("preço inválido");
    return { premium: krw / (usd * usdkrw) - 1, krw, usd, fx: usdkrw };
  });
}

/** Velas horárias da Kraken (BTC/USD, ~30 dias): [tempo(s), abertura, máxima, mínima, fechamento, vwap, volume, negócios]. */
export function getHourly(): Promise<Cached<number[][]>> {
  return cached<number[][]>("macro:kraken1h:v1", 30 * 60, async () => {
    const r = await fetchJson<{ error?: string[]; result?: Record<string, unknown> }>("https://api.kraken.com/0/public/OHLC?pair=XBTUSD&interval=60", {}, 20000);
    if (r.error?.length) throw new Error(r.error.join("; "));
    const key = Object.keys(r.result ?? {}).find((k) => k !== "last");
    const rows = key ? (r.result?.[key] as unknown[][]) : null;
    if (!rows || rows.length < 200) throw new Error("Kraken sem velas horárias suficientes");
    return rows.map((x) => [Number(x[0]), Number(x[1]), Number(x[2]), Number(x[3]), Number(x[4]), Number(x[5]), Number(x[6]), Number(x[7])]).filter((x) => x.every(Number.isFinite));
  });
}
