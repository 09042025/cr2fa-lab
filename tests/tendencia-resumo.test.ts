import test from "node:test";
import assert from "node:assert/strict";
import { BAND_LEGEND, buildResumo } from "../src/lib/tendencia-resumo";
import type { VarRow } from "../src/lib/tendencia";

const vr = (id: string, signal: number | null, weight = 1): VarRow => ({ id, label: id, group: "g", weight, rule: "r", value: signal === null ? null : `${signal}`, signal, available: signal !== null });
const pil = (id: "chain" | "ta" | "etf" | "flow", score: number | null, vars: VarRow[] = []) => ({ id, score, band: null, vars, available: score !== null });

test("legenda cobre as 5 faixas na ordem", () => {
  assert.deepEqual(BAND_LEGEND.map((b) => b.band), ["Baixa forte", "Baixa", "Neutra", "Alta", "Alta forte"]);
});
test("resumo: pilares divergentes, motivos e o que mudaria", () => {
  const r = buildResumo({ chain: pil("chain", 81, [vr("a", 0.9), vr("b", -0.1)]), ta: pil("ta", 12, [vr("rsi", -0.8), vr("ma", -0.9), vr("x", 0.1)]), etf: pil("etf", 15, [vr("f", -0.7)]), flow: pil("flow", 21, [vr("s", -0.5)]) }, 35, true);
  assert.equal(r.overallBand, "Baixa");
  assert.ok(r.overallMeaning.includes("divergem"));
  assert.equal(r.pillars[1].because[0], "ma: -0.9");
  assert.ok(r.pillars[1].against.length === 1);
  assert.ok(r.pillars[3].note?.includes("reclassificação"));
  assert.equal(r.whatChanges.length, 3);
  assert.ok(r.overallWhy[0].includes("para baixo") || r.overallWhy[0].includes("para cima"));
});
test("pilar sem dados não entra na conta", () => {
  const r = buildResumo({ chain: pil("chain", 70), ta: pil("ta", null), etf: pil("etf", 65), flow: pil("flow", null) }, 68, false);
  assert.equal(r.pillars[1].score, null);
  assert.equal(r.overallWhy.length, 2);
  assert.equal(r.overallBand, "Alta");
});
