import test from "node:test";
import assert from "node:assert/strict";
import { ranks, spearman, forward, ma200Signal, dist, validate, signalStat, HORIZONS, BUCKETS } from "../src/lib/validation-calc";

const day0 = Date.UTC(2011, 0, 1);
const dates = Array.from({ length: 5800 }, (_, i) => new Date(day0 + i * 86400000).toISOString().slice(0, 10));
let seed = 7; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
const gauss = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
const price: number[] = []; { let p = 100; for (let i = 0; i < dates.length; i++) { p *= Math.exp(0.0008 + 0.03 * gauss()); price.push(p); } }

test("postos com empate e Spearman", () => {
  assert.deepEqual(ranks([10, 20, 20, 5]), [2, 3.5, 3.5, 1]);
  const x = Array.from({ length: 40 }, (_, i) => i);
  assert.equal(spearman(x, x.map((v) => v * 2 + 1)), 1);
  assert.equal(spearman(x, x.map((v) => -v)), -1);
  assert.equal(spearman([1, 2, 3], [1, 2, 3]), null);              // poucos pares
  assert.equal(spearman(x, x.map(() => 5)), null);                 // sem variação
});

test("retorno à frente e distribuição", () => {
  const f = forward([100, 110, 121, null, 150], 2);
  assert.ok(Math.abs((f[0] as number) - 0.21) < 1e-12); assert.equal(f[1], null); assert.ok(Math.abs((f[2] as number) - (150 / 121 - 1)) < 1e-12); assert.equal(f[3], null); assert.equal(f[4], null);
  const d = dist([0.1, -0.2, 0.3]); assert.equal(d.n, 3); assert.ok(Math.abs((d.mean as number) - 0.2 / 3) < 1e-12); assert.equal(d.median, 0.1); assert.ok(Math.abs((d.pos as number) - 2 / 3) < 1e-12);
  assert.equal(dist([]).mean, null);
});

test("média de 200 dias só usa dias passados", () => {
  const p = Array.from({ length: 400 }, (_, i) => 100 + i);
  const a = ma200Signal(p), q = [...p]; for (let i = 300; i < 400; i++) q[i] = 1e6;
  const b = ma200Signal(q);
  for (let i = 0; i < 300; i++) assert.equal(a[i], b[i]);           // mudar o futuro não altera o passado
  assert.equal(a[198], null);
  const mean = p.slice(0, 200).reduce((s, v) => s + v, 0) / 200; assert.ok(Math.abs((a[199] as number) - (p[199] / mean - 1)) < 1e-12);
});

test("sinal que enxerga o futuro é detectado como útil; ruído não; sinal invertido é inverso", () => {
  const f90 = forward(price, 90);
  const leak = f90.map((r) => (r === null ? null : Math.max(0, Math.min(100, 50 + r * 100))));
  const noise = price.map(() => rnd() * 100);
  const inv = leak.map((v) => (v === null ? null : 100 - v));
  const out = validate({ dates, price, signals: [{ id: "leak", label: "L", values: leak }, { id: "noise", label: "N", values: noise }, { id: "inv", label: "I", values: inv }] });
  const get = (id: string, h: number) => out.signals.find((s) => s.id === id)!.horizons.find((x) => x.h === h)!;
  assert.equal(get("leak", 90).verdict, "util"); assert.ok((get("leak", 90).ic as number) > 0.5);
  assert.equal(get("inv", 90).verdict, "inverso");
  assert.notEqual(get("noise", 90).verdict, "util"); assert.notEqual(get("noise", 90).verdict, "inverso");
  assert.equal(out.tests, 3 * HORIZONS.length); assert.equal(out.bench.horizons.length, 4);
});

test("faixas somam o total e o recorte por ciclo/metade é coerente", () => {
  const sig = price.map(() => rnd() * 100);
  const s = signalStat("x", "X", dates, price, sig), h = s.horizons.find((x) => x.h === 90)!;
  assert.equal(h.buckets.reduce((a, b) => a + b.n, 0), h.n); assert.equal(h.base.n, h.n);
  assert.equal(h.halves.before.n + h.halves.after.n, h.n);
  assert.equal(h.cycles.reduce((a, c) => a + c.n, 0), h.n);
  assert.equal(BUCKETS.length, 5); assert.ok(Math.abs(h.neff - h.n / 90) < 0.06);
});

test("série curta ou vazia não quebra e fica sem dados", () => {
  const sig = price.map((_, i) => (i > dates.length - 40 ? 50 : null));
  const s = signalStat("curto", "C", dates, price, sig);
  assert.ok(s.horizons.every((h) => h.verdict === "sem-dados" && h.ic === null));
  const e = signalStat("vazio", "V", dates, price, price.map(() => null));
  assert.equal(e.from, null); assert.equal(e.days, 0);
});
