import test from "node:test";
import assert from "node:assert/strict";
import { aaveSim, hfLevel } from "../src/lib/aave-sim";

test("aaveSim reproduz o exemplo: HF 2,55 com BTC a 46887,89", () => {
  const r = aaveSim({ price: 46887.89, hf: 2.55, amortPct: 0, collatPct: 0, futurePrice: 30000 })!;
  assert.equal(r.liqPrice.toFixed(2), "18387.41");
  assert.equal((r.dropSupported * 100).toFixed(2), "60.78");
  assert.equal(r.hfFuture.toFixed(3), "1.632");
  assert.equal(r.liqReduction, 0);
});

test("amortizar a dívida e aumentar a garantia sobem o HF e baixam o preço de liquidação", () => {
  const r = aaveSim({ price: 100000, hf: 2, amortPct: 50, collatPct: 0, futurePrice: 100000 })!;
  assert.equal(r.hfNew, 4);
  assert.equal(r.liqPrice, 25000);
  assert.equal(r.liqReduction, 25000);
  assert.equal(aaveSim({ price: 100000, hf: 2, amortPct: 0, collatPct: 100, futurePrice: 100000 })!.hfNew, 4);
});

test("aaveSim rejeita entradas inválidas e hfLevel classifica", () => {
  assert.equal(aaveSim({ price: 0, hf: 2, amortPct: 0, collatPct: 0, futurePrice: 1 }), null);
  assert.equal(aaveSim({ price: 1, hf: 2, amortPct: 100, collatPct: 0, futurePrice: 1 }), null);
  assert.equal(hfLevel(0.9).tone, "down");
  assert.equal(hfLevel(1.3).tone, "warn");
  assert.equal(hfLevel(1.632).tone, "up");
});
