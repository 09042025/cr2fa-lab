import test from "node:test";
import assert from "node:assert/strict";
import { tPValue, welch, pearson, spearman, holm, drawdownEvents, fwdRet, thin, runBacktests, lagCorrelations } from "../src/lib/ecci-backtest";
import type { Day } from "../src/lib/ecci-calc";

test("p-valor t conhecido", () => { assert.ok(Math.abs(tPValue(2.228, 10) - 0.05) < 0.002); assert.ok(Math.abs(tPValue(1.96, 1000) - 0.05) < 0.002); });
test("welch separa médias diferentes", () => { const w = welch([10, 11, 12, 13, 10, 12], [1, 2, 1, 3, 2, 1])!; assert.ok(w.diff > 8 && w.p < 0.001 && w.lo < w.diff && w.hi > w.diff); assert.equal(welch([1], [2, 3]), null); });
test("correlações", () => { assert.equal(pearson([1, 2, 3, 4], [2, 4, 6, 8])?.toFixed(3), "1.000"); assert.equal(spearman([1, 2, 3, 4], [1, 8, 27, 64])?.toFixed(3), "1.000"); assert.equal(pearson([1, 1, 1], [1, 2, 3]), null); });
test("Holm", () => { const a = holm([0.01, 0.04, 0.03]); assert.deepEqual(a.map((x) => +x.toFixed(2)), [0.03, 0.06, 0.06]); });
test("queda: um evento por episódio, rearma só com nova máxima", () => {
  const px = [100, 95, 89, 85, 88, 92, 99, 101, 90, 80];
  const d = px.map((p, i) => ({ date: `2024-01-${String(i + 1).padStart(2, "0")}`, net: 0, byFund: [], price: p, ret: null, btcEq: null, issuance: 0 })) as Day[];
  assert.deepEqual(drawdownEvents(d, 10), [2, 8]);
});
test("sem look-ahead: retorno parte do pregão seguinte", () => {
  const px = [100, 200, 220]; const d = px.map((p, i) => ({ date: `2024-01-0${i + 1}`, net: 0, byFund: [], price: p, ret: null, btcEq: null, issuance: 0 })) as Day[];
  assert.equal(fwdRet(d, 0, 1)?.toFixed(1), "10.0"); assert.equal(fwdRet(d, 1, 1), null);
  assert.deepEqual(thin([1, 2, 3, 8, 9, 20], 5), [1, 8, 20]);
});
function mk(n: number): Day[] {
  const out: Day[] = []; let t = Date.UTC(2024, 0, 11), seed = 7, p = 50000;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5;
  while (out.length < n) { const dt = new Date(t); t += 86400000; if ([0, 6].includes(dt.getUTCDay())) continue; const r = rnd() * 0.04; const prev = p; p *= 1 + r; out.push({ date: dt.toISOString().slice(0, 10), net: rnd() * 400, byFund: [rnd() * 200, rnd() * 200], price: p, ret: p / prev - 1, btcEq: null, issuance: 450 }); }
  return out;
}
test("ruído puro: nada sobrevive à correção de múltiplos testes", () => {
  const r = runBacktests(mk(700))!;
  const tested = r.hypotheses.filter((h) => h.status !== "indisponível");
  assert.ok(tested.length >= 10); assert.ok(r.hypotheses.filter((h) => h.status === "indisponível").length === 6);
  for (const t of tested.flatMap((h) => h.tests)) { assert.ok(!t.verdict.startsWith("Evidência")); if (t.pAdj !== null && t.p !== null) assert.ok(t.pAdj >= t.p - 1e-12); }
  assert.equal(r.hypotheses.find((h) => h.id === "H16")!.lags!.length, 11);
});
test("fluxo que antecede o retorno aparece no lag +1", () => {
  const d = mk(500); for (let i = 1; i < d.length; i++) { d[i].ret = d[i - 1].net * 0.0002 + (d[i].ret ?? 0) * 0.2; }
  const l1 = lagCorrelations(d).find((x) => x.k === 1)!; assert.ok(l1.sig && (l1.pearson ?? 0) > 0.3);
});

import { parseFredCsv, asOf, netLiquidity } from "../src/lib/fred";
import { benchmarks, walkForward, blockBootstrapDiff, stratReturns, flowRule } from "../src/lib/ecci-bench";

test("FRED: CSV novo e antigo, valores faltantes", () => {
  const a = parseFredCsv("observation_date,SP500\n2024-01-02,4742.83\n2024-01-03,.\n2024-01-04,4688.68\n2024-01-05,4697.24\n2024-01-08,4763.54\n2024-01-09,4756.50");
  assert.equal(a.length, 5); assert.equal(parseFredCsv("DATE,X\n2024-01-01,1\n2024-01-02,2\n2024-01-03,3\n2024-01-04,4\n2024-01-05,5").length, 5);
  assert.throws(() => parseFredCsv("<html>erro</html>"));
});
test("asOf respeita a defasagem e netLiquidity converte unidades", () => {
  const s = [{ date: "2024-01-03", v: 1 }, { date: "2024-01-10", v: 2 }];
  assert.equal(asOf(s, "2024-01-10", 0)?.v, 2); assert.equal(asOf(s, "2024-01-10", 2)?.v, 1); assert.equal(asOf(s, "2024-01-02"), null);
  assert.equal(netLiquidity([{ date: "2024-01-10", v: 7_000_000 }], [{ date: "2024-01-03", v: 700_000 }], [{ date: "2024-01-09", v: 500 }])[0].v, 7_000_000 - 700_000 - 500_000);
});
test("custos e atraso na estratégia", () => {
  const d = mk(300); const pos = d.map(() => 1); const s = stratReturns(d, pos, 10);
  assert.equal(s.rets.length, s.pos.length); assert.ok(s.rets.every((r, i) => i === 0 || Math.abs(r - (d[s.idx[i]].ret ?? 0)) < 1e-12));
});
test("benchmarks e walk-forward em ruído: sem vantagem real", () => {
  const d = mk(900); const b = benchmarks(d)!;
  assert.equal(b.perfs.length, 5); assert.ok(b.perfs.every((p) => p.name));
  const w = walkForward(d)!; assert.ok(w.folds.length >= 8); assert.ok(w.folds.every((f) => [5, 10, 21, 63].includes(f.chosen)));
  assert.ok(w.boot && w.boot.lo < 0.002 && w.boot.hi > -0.002);
  assert.equal(walkForward(mk(300)), null);
});
test("walk-forward com sinal real achado fora da amostra", () => {
  const d = mk(900); for (let i = 22; i < d.length; i++) { const s = d.slice(i - 22, i - 1).reduce((a, x) => a + x.net, 0); d[i].ret = (s > 0 ? 0.004 : -0.004) + (d[i].ret ?? 0) * 0.3; }
  const w = walkForward(d)!; assert.ok((w.oos.total ?? 0) > (w.hold.total ?? 0)); assert.equal(flowRule(d, 21).length, d.length);
  assert.equal(blockBootstrapDiff([1, 2], [1, 2]), null);
});
test("H13 e H14 com macro sintético e sem macro", () => {
  const d = mk(900); const spx = d.map((x, i) => ({ date: x.date, v: 4000 + i })); const netLiq = d.filter((_, i) => i % 5 === 0).map((x, i) => ({ date: x.date, v: 6e6 + Math.sin(i / 7) * 3e5 }));
  const r = runBacktests(d, { spx, netLiq })!; const get = (id: string) => r.hypotheses.find((h) => h.id === id)!;
  assert.equal(get("H13").status, "testada"); assert.ok(get("H13").corrs![0].n >= 5); assert.equal(get("H14").status, "testada"); assert.ok(get("H14").tests[0].n > 3);
  const r0 = runBacktests(d, null)!; assert.equal(r0.hypotheses.find((h) => h.id === "H13")!.status, "indisponível"); assert.equal(r0.hypotheses.find((h) => h.id === "H14")!.status, "indisponível");
});
