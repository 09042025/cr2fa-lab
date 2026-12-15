import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCot } from "../src/lib/cftc";
import { macroLiquidity, cmeHedge } from "../src/lib/ecci-ext";

const rows = (n: number, short: (i: number) => number, sfx = false) => Array.from({ length: n }, (_, i) => ({
  report_date_as_yyyy_mm_dd: new Date(Date.UTC(2023, 0, 3) + i * 7 * 864e5).toISOString().replace(/Z$/, ""),
  cftc_contract_market_code: "133741", market_and_exchange_names: "BITCOIN - CHICAGO MERCANTILE EXCHANGE",
  open_interest_all: "10000",
  [sfx ? "lev_money_positions_long_all" : "lev_money_positions_long"]: "1000", [sfx ? "lev_money_positions_short_all" : "lev_money_positions_short"]: String(short(i)),
  [sfx ? "asset_mgr_positions_long_all" : "asset_mgr_positions_long"]: "2000", [sfx ? "asset_mgr_positions_short_all" : "asset_mgr_positions_short"]: "500",
  dealer_positions_long_all: "300", dealer_positions_short_all: "400",
}));

test("parseCot aceita colunas com e sem _all, ordena e descarta linhas incompletas", () => {
  for (const sfx of [false, true]) {
    const j = rows(30, (i) => 2000 + i * 100, sfx) as Record<string, unknown>[];
    j.push({ report_date_as_yyyy_mm_dd: "2024-01-01T00:00:00.000", open_interest_all: "5" }); // incompleta
    const c = parseCot(j.reverse());
    assert.equal(c.rows.length, 30);
    assert.ok(c.rows[0].date < c.rows[29].date);
    assert.equal(c.rows[29].levShort, 2000 + 29 * 100);
  }
  assert.throws(() => parseCot({ erro: 1 }));
  assert.throws(() => parseCot(rows(5, () => 1000)));
});

test("cmeHedge: posição vendida crescente vira percentil alto; indisponível com poucos dados", () => {
  const up = cmeHedge(parseCot(rows(60, (i) => 1500 + i * 60)));
  assert.ok(up && up.score !== null && up.score > 90, String(up?.score));
  const down = cmeHedge(parseCot(rows(60, (i) => 5000 - i * 60)));
  assert.ok(down && down.score !== null && down.score < 10);
  assert.equal(cmeHedge(null), null);
  assert.equal(cmeHedge({ market: "x", rows: parseCot(rows(30, () => 1000)).rows.slice(0, 10) }), null);
});

test("macroLiquidity: liquidez subindo = percentil alto; descendo = baixo; poucos dados = null", () => {
  const mk = (f: (i: number) => number) => Array.from({ length: 120 }, (_, i) => ({ date: new Date(Date.UTC(2020, 0, 1) + i * 7 * 864e5).toISOString().slice(0, 10), v: f(i) }));
  const up = macroLiquidity(mk((i) => 6e6 * (1 + 0.0005 * i * i / 10)));
  assert.ok(up && (up.score as number) > 90);
  const down = macroLiquidity(mk((i) => 8e6 - i * 2e4 - i * i * 100));
  assert.ok(down && (down.score as number) < 10);
  assert.equal(macroLiquidity(mk((i) => 6e6 + i).slice(0, 20)), null);
  assert.equal(macroLiquidity(undefined), null);
});
