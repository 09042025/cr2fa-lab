import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeWhales, parseBlockchair, parseDormant, parseWhaleAlert, short } from "../src/lib/whales-calc";

test("lê resposta do Blockchair (Bitcoin e Ethereum) com o preço atual", () => {
  const b = parseBlockchair({ data: [{ hash: "aa", time: "2026-12-03 09:03:53", output_total: 5_000_000_000, input_count: 5, output_count: 1 }] }, "bitcoin", 55830);
  assert.equal(b[0].amount, 50);
  assert.equal(b[0].usd, 50 * 55830);
  assert.equal(b[0].time, Date.UTC(2026, 11, 3, 9, 3, 53) / 1000);
  const e = parseBlockchair({ data: [{ hash: "0xab", time: "2026-12-03 10:00:00", value: 2e21, sender: "0x1", recipient: "0x2" }] }, "ethereum", 3500);
  assert.equal(e[0].amount, 2000);
  assert.equal(e[0].usd, 7_000_000);
  assert.equal(e[0].to, "0x2");
  assert.deepEqual(parseBlockchair({ data: [{ hash: "z", time: "2026-12-03 10:00:00", output_total: 1 }] }, "bitcoin", 0), []);
});

test("moedas paradas: junta as saídas da mesma transação e marca era Satoshi", () => {
  const o = (v: number, t: string) => ({ spending_transaction_hash: "h1", spending_time: "2026-12-03 09:03:53", time: t, value: v, recipient: "1Ef6" });
  const d = parseDormant({ data: [o(2_500_000_000, "2010-01-12 10:00:00"), o(2_500_000_000, "2018-05-01 00:00:00")] }, 55830);
  assert.equal(d.length, 1);
  assert.equal(d[0].amount, 50);
  assert.equal(d[0].satoshiEra, true);
  assert.ok(d[0].dormantYears! > 16 && d[0].dormantYears! < 17.2);
  assert.equal(parseDormant({ data: [o(1e8, "2020-01-01 00:00:00")] }, 1000)[0].satoshiEra, false);
});

test("lê resposta da Whale Alert e ignora lixo", () => {
  const w = parseWhaleAlert({ transactions: [{ blockchain: "bitcoin", symbol: "btc", hash: "h1", timestamp: 100, amount: 10, amount_usd: 900000, from: { owner: "binance" }, to: { owner: "unknown", owner_type: "exchange" } }, { hash: "x" }] });
  assert.equal(w.length, 1);
  assert.equal(w[0].symbol, "BTC");
  assert.equal(w[0].from, "binance");
  assert.equal(w[0].to, "Corretora");
  assert.deepEqual(parseWhaleAlert(null), []);
  assert.deepEqual(parseBlockchair({ erro: 1 }, "bitcoin", 1), []);
});

test("une, remove repetidas e ordena; encurta endereços", () => {
  const a = { chain: "bitcoin", symbol: "BTC", hash: "1", time: 1, amount: 1, usd: 1, from: null, to: null };
  const m = mergeWhales([a], [{ ...a, hash: "2", time: 5 }, a]);
  assert.deepEqual(m.map((x) => x.hash), ["2", "1"]);
  assert.equal(short("bc1q2zwphuanvp7tvc9eqf7tvytq4jed648kwdvkezqex85l6cm9nxaq4ja496"), "bc1q2z…4496".replace("4496", "a496"));
});
