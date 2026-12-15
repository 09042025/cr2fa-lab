import test from "node:test";
import assert from "node:assert/strict";
import { bandThreshold } from "../src/lib/participantes";
import { buildCohorts, flowPillar } from "../src/lib/participantes-calc";
import { classifyTrade, Rolling, liveScore, liveFinal, blendFlow, bucketOf } from "../src/lib/live-flow";

test("faixa de saldo vem do nome da métrica", () => {
  assert.equal(bandThreshold("SplyAdrBalNtv1K"), 1000);
  assert.equal(bandThreshold("SplyAdrBalNtv100"), 100);
  assert.equal(bandThreshold("SplyAdrBalNtv0.1"), 0.1);
  assert.equal(bandThreshold("SplyCur"), null);
  assert.equal(bandThreshold("SplyAdrBal1in100K"), 200);
  assert.equal(bandThreshold("SplyAdrBal1in10K"), 2000);
});
test("aggTrade: m=true é venda agressora", () => {
  assert.equal(classifyTrade(100000, 1, true)?.side, "sell");
  assert.equal(classifyTrade(100000, 1, false)?.side, "buy");
  assert.equal(classifyTrade(100000, 0, false), null);
  assert.equal(bucketOf(9999), "retail"); assert.equal(bucketOf(10000), "mid"); assert.equal(bucketOf(100000), "large"); assert.equal(bucketOf(1e6), "mega");
});
test("janela móvel descarta o antigo", () => {
  const r = new Rolling(60);
  r.add(0, "large", "buy", 100);
  r.add(61 * 60000, "large", "sell", 40);
  assert.equal(r.sum(61 * 60000, 60).large.buy, 0);
  assert.equal(r.sum(61 * 60000, 60).large.sell, 40);
});
test("nota ao vivo: sem dado suficiente não pontua; compras grandes sobem a nota", () => {
  const base = { buckets: null, tradedUsd: 0, topLongShort: null, globalLongShort: null, takerRatio: null, fundingRate: null, premiumPct: null };
  assert.equal(liveScore(base).score, null);
  const r = new Rolling(); r.add(0, "large", "buy", 9e6); r.add(0, "large", "sell", 1e6);
  const up = liveScore({ ...base, buckets: r.sum(0, 60), tradedUsd: 1e7, topLongShort: 1.5, takerRatio: 1.15, premiumPct: 0.1 });
  assert.ok(up.score !== null && up.score > 80);
  const dn = liveScore({ ...base, topLongShort: 0.5, takerRatio: 0.85, premiumPct: -0.1 });
  assert.ok(dn.score !== null && dn.score < 20);
});
test("conclusão ao vivo renormaliza os pesos e mistura 70/30", () => {
  assert.equal(blendFlow(80, 20), 0.7 * 80 + 0.3 * 20);
  assert.equal(blendFlow(null, 20), 20);
  assert.equal(blendFlow(null, null), null);
  const r = liveFinal({ chain: 60, ta: 40, etf: 50, flowStructural: null }, null);
  assert.equal(r.flow, null); assert.ok(Math.abs((r.score as number) - (0.3 * 60 + 0.25 * 40 + 0.25 * 50) / 0.8) < 1e-9);
  assert.equal(liveFinal({ chain: null, ta: null, etf: 50, flowStructural: null }, null).score, null);
});
test("pilar 4: baleias acumulando e corretoras esvaziando dão nota alta; sem corretoras reduz confiança", () => {
  const n = 200, start = 0, dates = Array.from({ length: n }, (_, i) => new Date(i * 86400000).toISOString().slice(0, 10));
  const ramp = (a: number, b: number) => Array.from({ length: n }, (_, i) => a + ((b - a) * i) / (n - 1));
  const bands = { SplyAdrBalNtv1K: ramp(5e6, 6e6), SplyAdrBalNtv100: ramp(8e6, 9e6), SplyAdrBalNtv10: ramp(10e6, 10.5e6) };
  const th = [{ name: "SplyAdrBalNtv10", btc: 10 }, { name: "SplyAdrBalNtv100", btc: 100 }, { name: "SplyAdrBalNtv1K", btc: 1000 }];
  const supply = ramp(19e6, 19.5e6);
  const cs = buildCohorts(bands, th, supply);
  assert.deepEqual(cs.map((c) => c.id), ["whale", "shark", "mid", "retail"]);
  const stable = new Map<number, number>(); for (let i = 0; i < n; i++) stable.set(i, 1e11 * (1 + i / 100));
  const full = flowPillar({ start, n, dates, bands, thresholds: th, supply, exchange: ramp(3e6, 2.5e6), stable });
  assert.ok(full.pillar.available && (full.pillar.score as number) > 70, String(full.pillar.score));
  const noEx = flowPillar({ start, n, dates, bands, thresholds: th, supply, exchange: null, stable });
  assert.ok((noEx.pillar.confidence as number) < (full.pillar.confidence as number));
  assert.ok(noEx.pillar.vars.some((v) => v.id === "exch30" && !v.available));
  const none = flowPillar({ start, n, dates, bands: {}, thresholds: [], supply, exchange: null, stable: null });
  assert.equal(none.pillar.available, false);
});
test("dados do cache (JSON) continuam utilizáveis: pares, não Map", () => {
  const raw = { exchange: [[1, 2], [3, 4]] as [number, number][] };
  const back = JSON.parse(JSON.stringify(raw)) as typeof raw;
  assert.equal(new Map(back.exchange).get(3), 4);
});
test("faixas da BGeometrics: baleias somam 1k–10k e acima de 10k; varejo soma <1 e 1–10", async () => {
  const { buildCohortsFromBands } = await import("../src/lib/participantes-calc");
  const k = (v: number) => [v, v, v];
  const cs = buildCohortsFromBands({ u1: k(1), b1_10: k(2), b10_100: k(3), b100_1k: k(4), b1k_10k: k(5), o10k: k(6) });
  const get = (id: string) => cs.find((c) => c.id === id)?.series[0];
  assert.equal(get("whale"), 11); assert.equal(get("shark"), 4); assert.equal(get("mid"), 3); assert.equal(get("retail"), 3);
  assert.equal(buildCohortsFromBands({}).length, 0);
});
