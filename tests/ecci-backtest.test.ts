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
