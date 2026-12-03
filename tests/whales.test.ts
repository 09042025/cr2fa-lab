import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeWhales, parseBlockchair, parseWhaleAlert, short } from "../src/lib/whales-calc";

test("lê resposta do Blockchair (Bitcoin e Ethereum)", () => {
  const b = parseBlockchair({ data: [{ hash: "aa", time: "2026-12-03 09:03:53", output_total: 5_000_000_000, output_total_usd: 2791543, input_count: 5, output_count: 1 }] }, "bitcoin");
  assert.equal(b[0].amount, 50);
  assert.equal(b[0].usd, 2791543);
  assert.equal(b[0].time, Date.UTC(2026, 11, 3, 9, 3, 53) / 1000);
  const e = parseBlockchair({ data: [{ hash: "0xab", time: "2026-12-03 10:00:00", value: 2e21, value_usd: 7e6, sender: "0x1", recipient: "0x2" }] }, "ethereum");
  assert.equal(e[0].amount, 2000);
  assert.equal(e[0].to, "0x2");
});

test("lê resposta da Whale Alert e ignora lixo", () => {
  const w = parseWhaleAlert({ transactions: [{ blockchain: "bitcoin", symbol: "btc", hash: "h1", timestamp: 100, amount: 10, amount_usd: 900000, from: { owner: "binance" }, to: { owner: "unknown", owner_type: "exchange" } }, { hash: "x" }] });
  assert.equal(w.length, 1);
  assert.equal(w[0].symbol, "BTC");
  assert.equal(w[0].from, "binance");
  assert.equal(w[0].to, "Corretora");
  assert.deepEqual(parseWhaleAlert(null), []);
  assert.deepEqual(parseBlockchair({ erro: 1 }, "bitcoin"), []);
});

test("une, remove repetidas e ordena; encurta endereços", () => {
  const a = { chain: "bitcoin", symbol: "BTC", hash: "1", time: 1, amount: 1, usd: 1, from: null, to: null };
  const m = mergeWhales([a], [{ ...a, hash: "2", time: 5 }, a]);
  assert.deepEqual(m.map((x) => x.hash), ["2", "1"]);
  assert.equal(short("bc1q2zwphuanvp7tvc9eqf7tvytq4jed648kwdvkezqex85l6cm9nxaq4ja496"), "bc1q2z…4496".replace("4496", "a496"));
});
