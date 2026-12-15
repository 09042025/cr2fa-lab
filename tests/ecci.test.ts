import test from "node:test";
import assert from "node:assert/strict";
import { buildDaily, dailyIssuance, issuanceBetween, zScore, robustZ, sumWin, percentile, realizedProxy, divergence, breadth, weekdayByMonth, summarize, cycleRisk, supplyPressure, type Day } from "../src/lib/ecci-calc";
import type { EtfFlows } from "../src/lib/etf";

const flows = (rows: [string, (number | null)[]][]): EtfFlows => ({
  funds: ["IBIT", "FBTC", "GBTC"],
  rows: rows.map(([date, f]) => ({ date, flows: f, total: f.every((x) => x === null) ? null : f.reduce((a: number, b) => a + (b ?? 0), 0) })),
});

test("emissão diária respeita o halving e segunda-feira cobre o fim de semana", () => {
  assert.equal(dailyIssuance("2024-03-01"), 900);
  assert.equal(dailyIssuance("2024-06-01"), 450);
  assert.equal(dailyIssuance("2029-01-01"), 225);
  assert.equal(issuanceBetween("2024-06-07", "2024-06-10"), 450 * 3); // sex → seg: sáb, dom, seg
  assert.equal(issuanceBetween("2024-04-18", "2024-04-22"), 900 + 450 * 3); // 19/04 ainda 900; 20, 21 e 22 já 450
});

test("buildDaily ignora linhas sem dado (feriado) e converte fluxo em BTC", () => {
  const d = buildDaily(flows([["2024-06-03", [100, 50, 0]], ["2024-06-04", [null, null, null]], ["2024-06-05", [-60, 0, 0]]]), () => 60000);
  assert.equal(d.length, 2);
  assert.equal(d[0].net, 150);
  assert.ok(Math.abs((d[0].btcEq as number) - 2500) < 1e-9);
  assert.equal(d[1].issuance, 450 * 2); // 04 e 05
  assert.equal(d[1].ret, 0);
});

test("zScore usa só a janela até a data e rejeita janela incompleta", () => {
  const v = [1, 2, 3, 4, 5, 6, 7, 8, 9, 100];
  assert.equal(zScore(v, 3, 5), null);
  const z = zScore(v, 9, 10)!;
  assert.ok(z > 2.5);
  // alterar o futuro não muda o z de ontem
  assert.equal(zScore(v, 8, 5), zScore([...v.slice(0, 9), 99999], 8, 5));
  const r = robustZ(v, 9, 10)!;
  assert.ok(r > z); // o MAD é pouco afetado pelo outlier
  assert.equal(zScore([5, 5, 5, 5, 5], 4, 5), null); // sem variação
});

test("sumWin exige janela completa e percentile exige histórico", () => {
  assert.equal(sumWin([1, 2, 3], 2, 3), 6);
  assert.equal(sumWin([1, null, 3], 2, 3), null);
  assert.equal(sumWin([1, 2], 1, 3), null);
  assert.equal(percentile([1, 2, 3], 2), null);
  const h = Array.from({ length: 100 }, (_, i) => i);
  assert.equal(percentile(h, 50), 50.5);
});

test("custo médio dos fluxos: compra a 100 e a 200 dá 133,33 e saldo zero tira o custo", () => {
  const mk = (net: number, price: number): Day => ({ date: "2024-06-01", net, byFund: [net, 0, 0], price, ret: null, btcEq: null, issuance: 0 });
  const r = realizedProxy([mk(100, 100), mk(100, 200)]);
  assert.ok(Math.abs((r.cost[1] as number) - 133.3333333) < 1e-4);
  assert.ok(Math.abs((r.mvrv[1] as number) - 1.5) < 1e-9);
  const z = realizedProxy([mk(100, 100), mk(-100, 200)]);
  assert.equal(z.cost[1], null); // saldo líquido em BTC negativo: sem custo médio
});

test("divergência classifica os quatro regimes", () => {
  const mk = (n: number, price: number): Day => ({ date: "2024-06-01", net: n, byFund: [n], price, ret: null, btcEq: null, issuance: 0 });
  const base = (prevFlow: number, flow: number, p0: number, p1: number) => [mk(prevFlow, 100), mk(flow, p0), mk(flow, p1)];
  // n = 1: dias [prev, atual]; preço cai e fluxo sobe → absorção
  assert.equal(divergence([mk(10, 100), mk(50, 100), mk(60, 90)], 2, 1)!.regime, "absorption");
  assert.equal(divergence([mk(50, 100), mk(10, 100), mk(5, 90)], 2, 1)!.regime, "confirm_down");
  assert.equal(divergence([mk(10, 100), mk(50, 100), mk(60, 110)], 2, 1)!.regime, "confirm_up");
  assert.equal(divergence([mk(50, 100), mk(10, 100), mk(5, 110)], 2, 1)!.regime, "distribution");
  assert.equal(base(1, 2, 3, 4).length, 3);
  assert.equal(divergence([mk(1, 100)], 0, 1), null);
});

test("amplitude ignora fundos sem dado e zero", () => {
  const d: Day = { date: "2024-06-03", net: 0, byFund: [10, -5, null, 0], price: 1, ret: null, btcEq: null, issuance: 0 };
  assert.equal(breadth(d), 50);
});

test("pressão de oferta: US$ 300 mi a US$ 60 mil = 5.000 BTC contra 450/dia = 11,11x", () => {
  const d = buildDaily(flows([["2024-06-04", [300, 0, 0]]]), () => 60000);
  d[0].issuance = 450;
  assert.ok(Math.abs((supplyPressure(d, 0, 1) as number) - 11.1111) < 1e-3);
});

test("sazonalidade conta só dias úteis e informa n", () => {
  const d = buildDaily(flows([["2024-06-03", [10, 0, 0]], ["2024-06-10", [30, 0, 0]], ["2024-07-01", [-5, 0, 0]]]), () => 60000);
  const g = weekdayByMonth(d);
  assert.equal(g[0][5]!.n, 2); // segundas de junho
  assert.equal(g[0][5]!.mean, 20);
  assert.equal(g[0][6]!.pos, 0);
  assert.equal(g[1][5], null);
});

test("summarize: histórico curto devolve null; ECCI parcial nunca trata ausência como zero", () => {
  assert.equal(summarize([], ["IBIT"]), null);
  const rows: [string, (number | null)[]][] = [];
  let t = Date.parse("2024-02-01T00:00:00Z");
  while (rows.length < 400) {
    const dow = new Date(t).getUTCDay();
    if (dow !== 0 && dow !== 6) rows.push([new Date(t).toISOString().slice(0, 10), [Math.sin(rows.length / 7) * 100 + 20, 10, rows.length % 3 === 0 ? -30 : 0]]);
    t += 86400000;
  }
  const d = buildDaily(flows(rows), (date) => 40000 + Number(date.slice(5, 7)) * 1000);
  const s = summarize(d, ["IBIT", "FBTC", "GBTC"])!;
  assert.ok(s.cycle.score !== null && s.cycle.score >= 0 && s.cycle.score <= 100);
  assert.ok(s.cycle.confidence < 100 && s.cycle.confidence > 0); // macro, calendário e CME indisponíveis
  assert.equal(s.cycle.components.filter((c) => c.score === null).length, 3);
  for (const id of ["momentum", "divergence", "mvrv", "breadth"]) assert.ok(s.cycle.components.find((c) => c.id === id)?.value, `valor de ${id}`);
  const withExt = summarize(d, ["IBIT", "FBTC", "GBTC"], { macro: { score: 50, note: "n", value: "+1,0% em 13 semanas" }, deriv: { score: 20, note: "n", value: "vendidos 5%" } })!;
  assert.equal(withExt.cycle.components.find((c) => c.id === "macro")?.value, "+1,0% em 13 semanas");
  assert.equal(withExt.cycle.components.filter((c) => c.score === null && c.weight > 0).length, 0);
  const cr = cycleRisk(d.slice(0, 40), ["IBIT", "FBTC", "GBTC"]);
  assert.equal(cr.score, null); // pouco histórico: sem nota, não zero
});

import { parseFarside } from "../src/lib/etf";
import { buildDaily as bd } from "../src/lib/ecci-calc";
test("Farside histórico completo: cabeçalho único, feriado com traços não vira fluxo zero", () => {
  const th = (c: string[]) => `<tr>${c.map((x) => `<th>${x}</th>`).join("")}</tr>`, td = (c: string[]) => `<tr>${c.map((x) => `<td>${x}</td>`).join("")}</tr>`;
  const rows = [td(["11 Jan 2024", "111.7", "227.0", "(95.1)", "243.6"]), td(["12 Jan 2024", "386.0", "195.3", "(484.1)", "97.2"]), td(["15 Jan 2024", "-", "-", "-", "0.0"]), td(["16 Jan 2024", "50.0", "-", "(10.0)", "40.0"]), td(["17 Jan 2024", "1.0", "2.0", "3.0", "6.0"]), td(["18 Jan 2024", "1.0", "2.0", "3.0", "6.0"])];
  const f = parseFarside(`<table>${th(["Date", "IBIT", "FBTC", "GBTC", "Total"])}${rows.join("")}</table>`);
  assert.deepEqual(f.funds, ["IBIT", "FBTC", "GBTC"]); assert.equal(f.rows.length, 6);
  const days = bd(f, () => null); assert.equal(days.length, 5); assert.ok(!days.some((d) => d.date === "2024-01-15"));
});
