import { PILLAR_WEIGHTS } from "../src/lib/tendencia";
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
  const W = PILLAR_WEIGHTS;
  const r = liveFinal({ chain: 60, ta: 40, etf: 50, flowStructural: null, crises: 70 }, null);
  assert.equal(r.flow, null); assert.ok(Math.abs((r.score as number) - (W.chain * 60 + W.ta * 40 + W.etf * 50 + W.crises * 70) / (W.chain + W.ta + W.etf + W.crises)) < 1e-9); // o termômetro de crises entra na média ao vivo
  assert.equal(liveFinal({ chain: 60, ta: 40, etf: 50, flowStructural: null }, null).score, null); // só 43% do peso: sem síntese
  assert.equal(liveFinal({ chain: null, ta: null, etf: 50, flowStructural: null }, null).score, null);
  const d = liveFinal({ chain: 60, ta: 40, etf: 50, flowStructural: null, deriv: 20 }, null); // o 5º pilar entra na conta com o próprio peso
  assert.ok(Math.abs((d.score as number) - (W.chain * 60 + W.ta * 40 + W.etf * 50 + W.deriv * 20) / (W.chain + W.ta + W.etf + W.deriv)) < 1e-9);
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
test("SSR: com preço, o indicador existe; stablecoins crescendo mais que o Bitcoin dá sinal favorável", () => {
  const n = 400, start = 0, dates = Array.from({ length: n }, (_, i) => new Date(i * 86400000).toISOString().slice(0, 10));
  const supply = Array.from({ length: n }, () => 19e6 as number | null);
  const price = Array.from({ length: n }, () => 30000 as number | null);
  const stable = new Map<number, number>(); for (let i = 0; i < n; i++) stable.set(i, 1e11 * (1 + i / 50)); // stablecoins dobram e depois crescem 8x; Bitcoin parado
  const k = (v: number) => Array.from({ length: n }, () => v);
  const bands = { SplyAdrBalNtv1K: k(5e6), SplyAdrBalNtv100: k(8e6), SplyAdrBalNtv10: k(10e6) };
  const th = [{ name: "SplyAdrBalNtv10", btc: 10 }, { name: "SplyAdrBalNtv100", btc: 100 }, { name: "SplyAdrBalNtv1K", btc: 1000 }];
  const withPx = flowPillar({ start, n, dates, bands, thresholds: th, supply, price, exchange: null, stable });
  const ssr = withPx.pillar.vars.find((v) => v.id === "ssr");
  assert.ok(ssr && ssr.available && (ssr.signal as number) > 0.5, JSON.stringify(ssr));
  const noPx = flowPillar({ start, n, dates, bands, thresholds: th, supply, exchange: null, stable });
  assert.equal(noPx.pillar.vars.some((v) => v.id === "ssr"), false);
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
test("trava: saldo das corretoras variando >5% em 30 dias tira corretoras e baleias da nota", () => {
  const n = 200, dates = Array.from({ length: n }, (_, i) => new Date(i * 86400000).toISOString().slice(0, 10));
  const ramp = (a: number, b: number) => Array.from({ length: n }, (_, i) => a + ((b - a) * i) / (n - 1));
  const bg = { u1: ramp(1e6, 1e6), b1_10: ramp(2e6, 2e6), b10_100: ramp(3e6, 3e6), b100_1k: ramp(4e6, 4e6), b1k_10k: ramp(5e6, 5.3e6), o10k: ramp(3e6, 3e6) };
  const exch = Array.from({ length: n }, (_, i) => (i < 170 ? 3e6 : 3e6 * (1 - 0.1 * ((i - 169) / 30))));
  const r = flowPillar({ start: 0, n, dates, bands: {}, thresholds: [], supply: ramp(19e6, 19e6), exchange: exch, stable: new Map(dates.map((_, i) => [i, 1e11 * (1 + i / 1000)] as [number, number])), bgBands: bg });
  assert.equal(r.trava, true);
  const ex = r.pillar.vars.find((v) => v.id === "exch30");
  assert.ok(ex && ex.signal === null && /ignorado/.test(ex.note ?? ""));
  assert.equal(r.pillar.vars.find((v) => v.id === "whales30")?.signal, null);
  const calm = flowPillar({ start: 0, n, dates, bands: {}, thresholds: [], supply: ramp(19e6, 19e6), exchange: ramp(3e6, 2.99e6), stable: new Map(dates.map((_, i) => [i, 1e11 * (1 + i / 1000)] as [number, number])), bgBands: bg });
  assert.equal(calm.trava, false);
  assert.ok(calm.pillar.vars.find((v) => v.id === "exch30")?.signal !== null);
});
test("quem vendeu: lista quem mais reduziu e avisa quando as corretoras parecem reclassificadas", async () => {
  const { whoSold } = await import("../src/lib/participantes-calc");
  const n = 120, dates = Array.from({ length: n }, (_, i) => new Date(i * 86400000).toISOString().slice(0, 10));
  const price = Array.from({ length: n }, (_, i) => (i < 100 ? 100 : 100 - (i - 99) * 2));
  const flat = (v: number, d: number) => Array.from({ length: n }, (_, i) => (i >= 100 ? v + d : v));
  const out = whoSold({ dates, price, cohorts: [{ id: "shark", label: "Tubarões", range: "100 a 1.000 BTC", series: flat(4e6, -50000) }, { id: "whale", label: "Baleias", range: "≥ 1.000 BTC", series: flat(5e6, 30000) }], exchange: flat(3e6, -300000),
    etf: { days: dates.slice(100).map((d) => ({ date: d, btcEq: -1000, byFund: [-50] })), funds: ["IBIT"], issuerOf: () => "BlackRock" } });
  assert.ok(out && out.rows.length === 4);
  assert.ok(out!.verdict.includes("Tubarões") || out!.verdict.includes("ETFs"));
  assert.ok(out!.caveats[0].includes("reclassificadas"));
  assert.ok(out!.rows.every((r) => r.usdMi !== null));
  assert.ok(/US\$/.test(out!.verdict));
});
