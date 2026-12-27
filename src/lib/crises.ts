import { cached, fetchJson, type Cached } from "./market";
import { fredSeries, type Obs } from "./fred";
import { parseBcb, parseMultpl } from "./crises-calc";

/**
 * Fontes do Termômetro de crises, todas públicas e sem custo. Cada série pode falhar sozinha (fica "indisponível", nunca vira zero).
 * FRED (inclui séries do BIS: crédito ÷ PIB e preço real dos imóveis), Banco Central do Brasil (SGS) e a tabela mensal do CAPE de Shiller (multpl.com).
 */
export const CRISIS_FRED = ["T10Y3M", "SAHMREALTIME", "NFCI", "STLFSI4", "DEXBZUS", "BAMLEMCBPIOAS", "NCBEILQ027S", "GDP", "TDSP", "QUSPAM770A", "QBRPAM770A", "QCNPAM770A", "QUSR368BIS", "QCNR368BIS", "QBRR368BIS", "QXMR368BIS", "TRESEGBRM052N", "BOGMBASE", "M2SL"] as const;
/** SGS 29034: comprometimento de renda das famílias com o serviço da dívida (com ajuste sazonal). SGS 13762: dívida bruta do governo geral (% do PIB). SGS 1833: base monetária ampliada (saldo, fim de período). */
export const CRISIS_BCB = { DSR_BR: 29034, DBGG_BR: 13762, BASE_BR: 1833, BASE_RESTR_BR: 1788 } as const;
export interface CrisisSet { series: Record<string, Obs[]>; failed: string[] }

export function getCrisisSet(): Promise<Cached<CrisisSet>> {
  return cached<CrisisSet>("crises:set:v3", 6 * 3600, async () => {
    const jobs: [string, Promise<Obs[]>][] = [
      ...CRISIS_FRED.map((id): [string, Promise<Obs[]>] => [id, fredSeries(id)]),
      ...Object.entries(CRISIS_BCB).map(([k, id]): [string, Promise<Obs[]>] => [k, fetchJson<unknown>(`https://api.bcb.gov.br/dados/serie/bcdata.sgs.${id}/dados?formato=json&dataInicial=01/01/1995`, {}, 25000).then(parseBcb)]),
      ["CAPE", fetch("https://www.multpl.com/shiller-pe/table/by-month", { signal: AbortSignal.timeout(20000), headers: { "user-agent": "Mozilla/5.0 (compatible; NizaInvest/1.0)" } }).then((r) => (r.ok ? r.text() : Promise.reject(new Error(`HTTP ${r.status} no multpl`)))).then(parseMultpl)],
    ];
    const res = await Promise.allSettled(jobs.map(([, p]) => p));
    const series: Record<string, Obs[]> = {}, failed: string[] = [];
    res.forEach((r, i) => { if (r.status === "fulfilled") series[jobs[i][0]] = r.value; else failed.push(jobs[i][0]); });
    if (Object.keys(series).length < 4) throw new Error("fontes do termômetro de crises sem resposta");
    return { series, failed };
  });
}
