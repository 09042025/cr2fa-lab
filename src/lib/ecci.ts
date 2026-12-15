import { getEtfFlowsAll } from "./etf";
import { getBtcOnchain } from "./onchain";
import { epochDay } from "./onchain-defs";
import { buildDaily, realizedProxy, summarize, fundRanking, intelligence, weekdayByMonth, weekOfMonthByWeekday, yearByMonth, type Day } from "./ecci-calc";
import { getMacro } from "./fred";
import { getCot } from "./cftc";
import { macroLiquidity, cmeHedge } from "./ecci-ext";
import { studyAll } from "./ecci-study";
import type { Cached } from "./market";

export interface ChartPoint { d: string; price: number | null; net: number; cum: number; cost: number | null; /** oferta circulante de BTC no dia (Coin Metrics) */ sply: number | null }

export async function loadEcci() {
  const [etf, chain, macro, cot] = await Promise.all([getEtfFlowsAll(), getBtcOnchain(), getMacro().catch(() => null), getCot().catch(() => null)]);
  let priceOf: (date: string) => number | null = () => null;
  if (chain.data) {
    const s = chain.data.series.PriceUSD, start = chain.data.start;
    priceOf = (date) => { const v = s?.[epochDay(date) - start]; return typeof v === "number" && v > 0 ? v : null; };
  }
  let splyOf: (date: string) => number | null = () => null;
  if (chain.data) {
    const sp = chain.data.series.SplyCur, st = chain.data.start;
    splyOf = (date) => { const v = sp?.[epochDay(date) - st]; return typeof v === "number" && v > 0 ? v : null; };
  }
  if (!etf.data) return { etf, chain, ready: false as const, diag: null };
  const days: Day[] = buildDaily(etf.data, priceOf);
  const funds = etf.data.funds;
  const summary = summarize(days, funds, { macro: macroLiquidity(macro?.data?.netLiq), deriv: cmeHedge(cot?.data) });
  if (!summary) {
    const rows = etf.data.rows, dates = rows.map((r) => r.date).sort();
    return { etf, chain, ready: false as const, diag: { rows: rows.length, withTotal: rows.filter((r) => r.total !== null).length, first: dates[0] ?? null, last: dates[dates.length - 1] ?? null, days: days.length, funds: funds.length, chainOk: !!chain.data } };
  }
  const gbtc = funds.indexOf("GBTC");
  const rp = realizedProxy(days, { fundIdx: funds.map((_, k) => k).filter((k) => k !== gbtc) });
  let cum = 0;
  const chart: ChartPoint[] = days.map((d, i) => ({ d: d.date, price: d.price, net: d.net, cum: (cum += d.net), cost: rp.cost[i], sply: splyOf(d.date) }));
  return {
    etf, chain, macro, cot, ready: true as const, summary, chart, funds, days,
    ranking: fundRanking(days, funds),
    intel: intelligence(summary),
    studies: studyAll(days),
    seasonal: { weekdayMonth: weekdayByMonth(days), weekMonth: weekOfMonthByWeekday(days), yearMonth: yearByMonth(days) },
  };
}
export type EcciData = Awaited<ReturnType<typeof loadEcci>>;
export type { Cached };
