import test from "node:test";
import assert from "node:assert/strict";
import { detectCycles, addDays, diffDays, HALVINGS } from "../src/lib/cycles-calc";

// preço sintético: log-linear entre âncoras que imitam topos e fundos dos ciclos (só para testar a lógica)
const A: [string, number][] = [["2010-07-18", 0.06], ["2011-06-08", 32], ["2011-11-18", 2], ["2012-11-28", 12], ["2013-12-04", 1150], ["2015-01-14", 170], ["2016-07-09", 650], ["2017-12-17", 19500], ["2018-12-15", 3200], ["2020-05-11", 8700], ["2021-11-10", 69000], ["2022-11-21", 15500], ["2024-04-20", 63000], ["2025-10-06", 126000]];
function world(tail: [string, number][]) {
  const pts = [...A, ...tail]; const dates: string[] = [], price: number[] = [];
  for (let k = 0; k < pts.length - 1; k++) {
    const [d0, p0] = pts[k], [d1, p1] = pts[k + 1], n = diffDays(d0, d1);
    for (let i = 0; i < n; i++) { dates.push(addDays(d0, i)); price.push(Math.exp(Math.log(p0) + (Math.log(p1) - Math.log(p0)) * (i / n))); }
  }
  dates.push(pts[pts.length - 1][0]); price.push(pts[pts.length - 1][1]); return { dates, price };
}

test("acha topos e fundos dos ciclos completos e monta as fases", () => {
  const w = world([["2026-12-27", 85000]]), c = detectCycles(w.dates, w.price)!;
  assert.deepEqual(c.rows.slice(0, 4).map((r) => r.peak), ["2011-06-08", "2013-12-04", "2017-12-17", "2021-11-10"]);
  assert.deepEqual(c.rows.slice(0, 4).map((r) => r.trough), ["2011-11-18", "2015-01-14", "2018-12-15", "2022-11-21"]);
  assert.deepEqual(c.rows.slice(1, 4).map((r) => r.daysHalvingToPeak), [371, 526, 548]);
  const hist = c.phases.filter((p) => !p.projected);
  for (let i = 1; i < hist.length; i++) assert.equal(hist[i].from, hist[i - 1].to);          // fases históricas são contínuas
  assert.ok(hist.every((p, i) => p.kind === (i % 2 === 0 ? "bull" : "bear")));               // alternam bull e bear
  assert.ok(c.rows[1].rise! > 50 && c.rows[2].drawdown < -0.8);
});

test("ciclo atual: bear provisório só com queda de pelo menos 30% e topo com 60+ dias", () => {
  const bear = detectCycles(...(Object.values(world([["2026-12-27", 85000]])) as [string[], number[]]))!;
  assert.equal(bear.status, "bear"); assert.ok(Math.abs(bear.drawdown! - (85000 / 126000 - 1)) < 1e-9);
  assert.ok(bear.phases.some((p) => p.kind === "bear" && p.provisional && !p.projected));
  const w2 = world([["2026-12-27", 110000]]), bull = detectCycles(w2.dates, w2.price)!;
  assert.equal(bull.status, "bull"); assert.ok(bull.phases.some((p) => p.kind === "bull" && p.provisional));
  const w3 = world([["2025-10-20", 80000]]), recent = detectCycles(w3.dates, w3.price)!;      // queda forte, mas o topo é de 14 dias atrás
  assert.equal(recent.status, "bull");
});

test("projeção por tempo usa a mediana dos ciclos completos e nunca desenha no passado", () => {
  const w = world([["2026-12-27", 85000]]), c = detectCycles(w.dates, w.price)!, p = c.projection!;
  assert.equal(p.basis, 3); assert.equal(p.offset.median, 526); assert.equal(p.offset.min, 371); assert.equal(p.offset.max, 548);
  assert.equal(p.bear.median, 376); assert.equal(p.halving5, addDays(HALVINGS[3], 1450));
  assert.equal(p.peak4.confirmed, true); assert.equal(p.peak5.date, addDays(p.halving5, 526));
  assert.equal(p.trough4.date, addDays("2025-10-06", 376));
  const proj = c.phases.filter((x) => x.projected);
  assert.equal(proj.length, 2);                                       // fundo típico (out/2026) já passou: sem fatia de 1 dia; sobra bull e bear do próximo ciclo
  assert.ok(proj.every((x) => x.from >= c.asOf && x.to >= x.from));
  assert.equal(proj[0].kind, "bull"); assert.equal(proj[1].to, p.trough5.date);
  for (let i = 1; i < proj.length; i++) assert.ok(proj[i].from >= proj[i - 1].from);
  assert.ok(proj.every((x, i) => i === 0 || x.kind !== proj[i - 1].kind));
});

test("sem olhar o futuro no ciclo atual: cortar os dados antes do fim muda só o provisório", () => {
  const full = world([["2026-12-27", 85000]]);
  const cut = detectCycles(full.dates.slice(0, 5000), full.price.slice(0, 5000))!;              // até ~2024-03: antes do topo atual
  assert.ok(cut.rows.length <= 4); assert.ok(cut.rows.every((r) => !r.open));
});

test("dados curtos ou sem preço não quebram", () => {
  assert.equal(detectCycles(["2024-01-01"], [100]), null);
  const d = Array.from({ length: 500 }, (_, i) => addDays("2023-01-01", i));
  assert.equal(detectCycles(d, d.map(() => null)), null);
});
