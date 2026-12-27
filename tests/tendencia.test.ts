import { PILLAR_WEIGHTS } from "../src/lib/tendencia";
import test from "node:test";
import assert from "node:assert/strict";
import { ema, rsi, expandingPct, resample, spread, clamp, taPillar, chainPillar, etfPillar, consolidate, bandOf, scoreOf, unavailablePillar, combine } from "../src/lib/tendencia";
import type { Base } from "../src/lib/onchain-calc";
import type { Day } from "../src/lib/ecci-calc";

const START = Math.floor(Date.parse("2016-01-01T00:00:00Z") / 86400000);
const dateOf = (i: number) => new Date((START + i) * 86400000).toISOString().slice(0, 10);
function walk(n: number, seed = 5, drift = 0.0005): (number | null)[] {
  let s = seed, p = 1000; const out: number[] = [];
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647) - 0.5;
  for (let i = 0; i < n; i++) { p *= 1 + drift + r() * 0.06; out.push(p); }
  return out;
}
const base = (price: (number | null)[]): Base => ({ start: START, n: price.length, price, supply: null, rc: null, hash: null, diff: null, addr: null, tx: null, tvol: null, sth: null, lth: null });

test("EMA, RSI e percentil sem olhar o futuro", () => {
  const e = ema([1, 2, 3, 4, 5, 6], 3); assert.equal(e[2], 2); assert.ok((e[5] as number) > 4);
  const up = Array.from({ length: 40 }, (_, i) => 100 + i); assert.equal(rsi(up, 14)[39], 100);
  const a = expandingPct(Array.from({ length: 400 }, (_, i) => i), 365); assert.equal(a[364], null); assert.ok((a[399] as number) > 0.95);
});
test("reamostragem semanal só libera a semana depois que ela termina", () => {
  const n = 60, price = Array.from({ length: n }, (_, i) => 100 + i);
  const w = resample(price, START, "week"); const vals = w.close; const d = spread(vals, w.calEnd, START, n);
  for (let i = 0; i < n; i++) { const v = d[i]; if (v !== null) { const lastIdx = (v as number) - 100; assert.ok(lastIdx <= i); assert.ok(w.calEnd[w.close.indexOf(v)] <= START + i); } }
});
test("pilar de análise técnica: tendência de alta dá nota alta, de queda dá baixa", () => {
  const up = Array.from({ length: 900 }, (_, i) => 1000 * Math.exp(0.004 * i)), dn = up.map((x) => 1e6 / x);
  const dates = up.map((_, i) => dateOf(i));
  const pu = taPillar(up, START, dates), pd = taPillar(dn, START, dates);
  assert.ok(pu.available && pd.available); assert.ok((pu.score as number) > 60, String(pu.score)); assert.ok((pd.score as number) < 40, String(pd.score));
  assert.ok(pu.vars.some((x) => x.id === "macd_m") && pu.notEvaluated.length >= 5);
  assert.ok(pu.vars.filter((x) => x.weight === 0).every((x) => x.signal === null));
});
test("sem look-ahead: notas passadas não mudam quando o futuro muda", () => {
  const p = walk(1200), p2 = p.slice(0, 1000).concat(walk(200, 99, -0.01));
  const dates = p.map((_, i) => dateOf(i));
  const a = taPillar(p, START, dates), b = taPillar(p2, START, dates);
  for (let i = 0; i < 1000; i++) assert.equal(a.history.score[i], b.history.score[i], `TA dia ${i}`);
  const c = chainPillar(base(p), dates), d = chainPillar(base(p2), dates);
  for (let i = 0; i < 1000; i++) assert.equal(c.history.score[i], d.history.score[i], `on-chain dia ${i}`);
});
test("on-chain só com preço: cobertura abaixo de 40% = pilar indisponível, sem inventar nota", () => {
  const p = walk(1500); const pl = chainPillar(base(p), p.map((_, i) => dateOf(i)));
  assert.equal(pl.available, false); assert.equal(pl.score, null); assert.equal(pl.vars.length, 16);
  assert.equal(pl.vars.filter((x) => x.signal !== null).length, 0);
});
test("on-chain com dados completos: nota, confiança e variáveis", () => {
  const p = walk(1500) as number[]; const n = p.length;
  const supply = p.map((_, i) => 15e6 + i * 900), rc = p.map((x, i) => x * supply[i] * 0.55);
  const hash = p.map((_, i) => 100 + i * 0.2), addr = p.map((_, i) => 500000 + i * 100), tx = p.map((_, i) => 300000 + i * 50);
  const b = { ...base(p), n, supply, rc, hash, diff: hash.map((h) => h * 0.0001), addr, tx };
  const pl = chainPillar(b, p.map((_, i) => dateOf(i)));
  assert.ok(pl.available && (pl.score as number) >= 0 && (pl.score as number) <= 100); assert.ok((pl.confidence as number) >= 60 && (pl.confidence as number) < 100);
  assert.ok(pl.vars.find((x) => x.id === "mvrv")!.available); assert.ok(!pl.vars.find((x) => x.id === "sth_mvrv")!.available);
});
function mkDays(n: number, bias = 0): Day[] {
  const out: Day[] = []; let t = Date.UTC(2024, 0, 11), s = 11, p = 45000;
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647) - 0.5;
  while (out.length < n) { const d = new Date(t); t += 86400000; if ([0, 6].includes(d.getUTCDay())) continue; const q = p; p *= 1 + r() * 0.04 + bias * 0.001; const net = r() * 400 + bias * 200; out.push({ date: d.toISOString().slice(0, 10), net, byFund: [net / 2, net / 2], price: p, ret: p / q - 1, btcEq: (net * 1e6) / p, issuance: 450 }); }
  return out;
}
test("pilar ETF: entradas persistentes dão nota acima de saídas persistentes", () => {
  const up = etfPillar(mkDays(500, 1), ["IBIT", "FBTC"]), dn = etfPillar(mkDays(500, -1), ["IBIT", "FBTC"]);
  assert.ok(up.available && dn.available); assert.ok((up.score as number) > (dn.score as number));
  assert.equal(etfPillar(mkDays(30), ["A", "B"]).available, false);
});
test("consolidação: pesos, concordância e dado ausente", () => {
  const days = mkDays(400, 1), etf = etfPillar(days, ["IBIT", "FBTC"]);
  const hist = (v: number): number[] => Array.from({ length: 7000 }, () => v);
  const mk = (id: "chain" | "ta", v: number) => ({ ...unavailablePillar(id, id, ""), available: true, score: v, confidence: 100, band: bandOf(v), history: { dates: [], score: hist(v) } });
  const st = Math.floor(Date.parse("2010-01-01T00:00:00Z") / 86400000);
  const W = PILLAR_WEIGHTS, cr = { ...mk("chain", 85), id: "crises" as const };
  const hi = consolidate(mk("chain", 80), mk("ta", 85), { ...etf, score: 90 }, st, null, null, null, null, null, cr);
  assert.equal(hi.agreement, "alta"); assert.ok(Math.abs((hi.series.total[hi.series.total.length - 1] as number) - (W.chain * 80 + W.ta * 85 + W.etf * (etf.history.score[etf.history.score.length - 1] as number) + W.crises * 85) / (W.chain + W.ta + W.etf + W.crises)) < 1e-9); // o termômetro de crises entra na média
  assert.ok(hi.series.crises.some((x) => x === 85));
  const mixed = consolidate(mk("chain", 80), mk("ta", 20), etf, st, null, null, null, null, null, cr); assert.equal(mixed.agreement, "dividida");
  const withFlow = consolidate(mk("chain", 80), mk("ta", 85), { ...etf, score: 90 }, st, null, { ...mk("chain", 10), id: "flow" }, null, null, null, cr);
  assert.equal(withFlow.agreement, "dividida"); assert.ok((withFlow.series.total[withFlow.series.total.length - 1] as number) < (hi.series.total[hi.series.total.length - 1] as number));
  const withDeriv = consolidate(mk("chain", 80), mk("ta", 85), { ...etf, score: 90 }, st, null, null, { ...mk("chain", 10), id: "deriv" }, null, null, cr);
  assert.equal(withDeriv.agreement, "dividida"); assert.ok((withDeriv.series.total[withDeriv.series.total.length - 1] as number) < (hi.series.total[hi.series.total.length - 1] as number));
  assert.ok(withDeriv.series.deriv.some((x) => x !== null));
  const withMacro = consolidate(mk("chain", 80), mk("ta", 85), { ...etf, score: 90 }, st, null, null, null, { ...mk("chain", 10), id: "macro" }, null, cr);
  assert.equal(withMacro.agreement, "dividida"); assert.ok(withMacro.series.macro.some((x) => x !== null));
  assert.ok(Math.abs(Object.values(PILLAR_WEIGHTS).reduce((a, b) => a + b, 0) - 1) < 1e-9); // os pesos somam 100%
  const none = consolidate(null, null, null, st, null); assert.equal(none.score, null); assert.equal(none.agreement, "indefinida");
  assert.equal(bandOf(scoreOf(0)), "Neutra"); assert.equal(clamp(5), 1);
  assert.deepEqual(combine([], 3).sig, [null, null, null]);
});

import { pillarFrom as pf, v as mkv } from "../src/lib/tendencia";
test("variáveis trazem o valor de 7 e 30 dias antes (pela data) para comparar", () => {
  const dates = Array.from({ length: 40 }, (_, i) => new Date(Date.UTC(2026, 10, 1 + i)).toISOString().slice(0, 10));
  const raw = dates.map((_, i) => i as number | null);
  const p = pf("chain", "t", [mkv("x", "X", "G", 1, "r", raw, () => 0.5, (n) => `v${n}`)], dates, []);
  assert.equal(p.vars[0].value, "v39"); assert.equal(p.vars[0].prev7, "v32"); assert.equal(p.vars[0].prev30, "v9");
  const short = pf("chain", "t", [mkv("x", "X", "G", 1, "r", raw.slice(0, 5), () => 0.5, (n) => `v${n}`)], dates.slice(0, 5), []);
  assert.equal(short.vars[0].prev30, null);
});

test("consolidação cobre todo o histórico on-chain; ETF só entra quando existe e a síntese exige 50% do peso", () => {
  const days = mkDays(400, 1), etf = etfPillar(days, ["IBIT", "FBTC"]);
  const st = Math.floor(Date.parse("2010-01-01T00:00:00Z") / 86400000);
  const n = Math.floor(Date.parse(days[days.length - 1].date + "T00:00:00Z") / 86400000) - st + 1;
  const dates = Array.from({ length: n }, (_, i) => new Date((st + i) * 86400000).toISOString().slice(0, 10));
  const mk = (id: "chain" | "ta" | "flow", v: number, w: number) => ({ ...unavailablePillar(id, id, ""), available: true, score: v, confidence: 100, band: bandOf(v), history: { dates, score: dates.map(() => v) }, w });
  const mc = { ...mk("chain", 70, 0), id: "macro" as const };
  const c = consolidate(mk("chain", 80, 0), mk("ta", 60, 0), etf, st, null, mk("flow", 40, 0), null, mc);
  assert.equal(c.dates[0], "2010-01-01"); assert.equal(c.dates.length, n);
  assert.equal(c.series.etf[0], null);                       // antes dos ETFs
  assert.ok(Math.abs((c.series.total[0] as number) - (PILLAR_WEIGHTS.chain * 80 + PILLAR_WEIGHTS.ta * 60 + PILLAR_WEIGHTS.flow * 40 + PILLAR_WEIGHTS.macro * 70) / (PILLAR_WEIGHTS.chain + PILLAR_WEIGHTS.ta + PILLAR_WEIGHTS.flow + PILLAR_WEIGHTS.macro)) < 1e-9); // 57% do peso, ETF fora
  assert.ok(c.series.etf[n - 1] !== null);                   // depois, o ETF entra
  const so2 = consolidate(mk("chain", 80, 0), mk("ta", 60, 0), null, st, null);
  assert.equal(so2.series.total[0], null);                   // só 30% do peso: sem síntese
});

import { pearson, corrWinner as cw } from "../src/lib/trend-corr";
test("vencedor de correlação muda conforme a janela", () => {
  const n = 200, price = Array.from({ length: n }, (_, i) => Math.exp(i < 100 ? i / 50 : 2 - (i - 100) / 50));
  const lp = price.map((p) => Math.log(p));
  const a = lp.map((x) => 50 + 10 * x);                       // acompanha o preço o tempo todo
  const b = lp.map((x, i) => (i < 100 ? 50 - 10 * x : 50 + 10 * x + 3 * Math.sin(i))); // contrário na 1ª metade
  const lines = [{ id: "a", label: "A", color: "#fff", values: a }, { id: "b", label: "B", color: "#000", values: b }];
  assert.equal(cw(lines, price, 0, n - 1)?.id, "a");
  assert.ok((cw(lines, price, 0, 99)?.r as number) > 0.99);
  assert.equal(cw(lines, price, 150, 160), null);             // poucos pontos: indisponível
  assert.ok((pearson(a, lp, 0, n - 1) as number) > 0.999);
});
