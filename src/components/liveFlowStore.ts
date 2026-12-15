"use client";
import { useSyncExternalStore } from "react";
import { Rolling, classifyTrade, liveScore, type Buckets, type LiveInputs, type LiveRow } from "@/lib/live-flow";

/**
 * Conexão única (compartilhada pelos componentes da página) com dados públicos ao vivo:
 *  - WebSocket da Binance (aggTrade BTCUSDT): cada negócio é classificado pelo tamanho da ordem;
 *  - REST da Binance Futuros (razão comprados/vendidos, agressão, financiamento) a cada 30 s;
 *  - prêmio da Coinbase sobre a Binance a cada 10 s.
 * Só acumula desde que a página abriu (a Binance não entrega histórico de negócios por tamanho de graça).
 */
export interface LiveSnap {
  status: "conectando" | "ao vivo" | "sem conexão";
  since: number | null; tradedUsd: number; buckets: Buckets | null; buckets5: Buckets | null;
  inputs: LiveInputs; score: number | null; coverage: number; rows: LiveRow[]; updated: number | null; priceUsd: number | null;
  history: { t: number; score: number; price: number | null }[];
}
const blank: LiveInputs = { buckets: null, tradedUsd: 0, topLongShort: null, globalLongShort: null, takerRatio: null, fundingRate: null, premiumPct: null };
let snap: LiveSnap = { status: "conectando", since: null, tradedUsd: 0, buckets: null, buckets5: null, inputs: blank, score: null, coverage: 0, rows: [], updated: null, priceUsd: null, history: [] };
const subs = new Set<() => void>();
let rolling = new Rolling(60), refs = 0, ws: WebSocket | null = null, timers: ReturnType<typeof setInterval>[] = [], retry: ReturnType<typeof setTimeout> | null = null, backoff = 1000;
const ext: Pick<LiveInputs, "topLongShort" | "globalLongShort" | "takerRatio" | "fundingRate" | "premiumPct"> = { topLongShort: null, globalLongShort: null, takerRatio: null, fundingRate: null, premiumPct: null };
let lastPx: number | null = null, tradedSince = 0;

function publish() {
  const nowMs = Date.now();
  const b = snap.since ? rolling.sum(nowMs, 60) : null;
  const tradedUsd = b ? Object.values(b).reduce((s, a) => s + a.buy + a.sell, 0) : 0;
  const inputs: LiveInputs = { buckets: b, tradedUsd, ...ext };
  const ls = liveScore(inputs);
  let history = snap.history;
  if (ls.score !== null && (history.length === 0 || nowMs - history[history.length - 1].t >= 10000)) history = [...history, { t: nowMs, score: ls.score, price: lastPx }].slice(-720);
  snap = { ...snap, history, buckets: b, buckets5: snap.since ? rolling.sum(nowMs, 5) : null, tradedUsd, inputs, score: ls.score, coverage: ls.coverage, rows: ls.rows, updated: nowMs, priceUsd: lastPx };
  subs.forEach((f) => f());
}

function connect() {
  try { ws = new WebSocket("wss://stream.binance.com:9443/ws/btcusdt@aggTrade"); } catch { snap = { ...snap, status: "sem conexão" }; return; }
  ws.onopen = () => { backoff = 1000; snap = { ...snap, status: "ao vivo", since: snap.since ?? Date.now() }; };
  ws.onmessage = (ev) => {
    try {
      const m = JSON.parse(ev.data as string) as { p?: string; q?: string; m?: boolean; T?: number };
      const t = classifyTrade(Number(m.p), Number(m.q), !!m.m);
      if (t) { rolling.add(m.T ?? Date.now(), t.bucket, t.side, t.usd); lastPx = Number(m.p); tradedSince += t.usd; }
    } catch { /* mensagem inválida: ignora */ }
  };
  const lost = () => { if (refs > 0 && !retry) { snap = { ...snap, status: "sem conexão" }; retry = setTimeout(() => { retry = null; if (refs > 0) connect(); }, backoff); backoff = Math.min(backoff * 2, 30000); } };
  ws.onclose = lost; ws.onerror = () => { try { ws?.close(); } catch { /* */ } };
}

async function j<T>(url: string): Promise<T | null> { try { const r = await fetch(url, { cache: "no-store" }); return r.ok ? ((await r.json()) as T) : null; } catch { return null; } }
async function pollFutures() {
  const F = "https://fapi.binance.com";
  const [top, glob, taker, prem] = await Promise.all([
    j<{ longShortRatio: string }[]>(`${F}/futures/data/topLongShortPositionRatio?symbol=BTCUSDT&period=5m&limit=1`),
    j<{ longShortRatio: string }[]>(`${F}/futures/data/globalLongShortAccountRatio?symbol=BTCUSDT&period=5m&limit=1`),
    j<{ buySellRatio: string }[]>(`${F}/futures/data/takerlongshortRatio?symbol=BTCUSDT&period=5m&limit=1`),
    j<{ lastFundingRate: string }>(`${F}/fapi/v1/premiumIndex?symbol=BTCUSDT`),
  ]);
  const n = (x: string | undefined) => { const v = Number(x); return x !== undefined && Number.isFinite(v) ? v : null; };
  ext.topLongShort = n(top?.[0]?.longShortRatio) ?? ext.topLongShort;
  ext.globalLongShort = n(glob?.[0]?.longShortRatio) ?? ext.globalLongShort;
  ext.takerRatio = n(taker?.[0]?.buySellRatio) ?? ext.takerRatio;
  ext.fundingRate = n(prem?.lastFundingRate) ?? ext.fundingRate;
}
async function pollPremium() {
  const [cb, bn] = await Promise.all([j<{ price: string }>("https://api.exchange.coinbase.com/products/BTC-USD/ticker"), j<{ price: string }>("https://api.binance.com/api/v3/ticker/price?symbol=BTCUSDT")]);
  const a = Number(cb?.price), b = Number(bn?.price);
  if (a > 0 && b > 0) ext.premiumPct = ((a - b) / b) * 100;
}

function start() {
  rolling = new Rolling(60); tradedSince = 0; void tradedSince;
  connect(); void pollFutures(); void pollPremium();
  timers = [setInterval(publish, 1000), setInterval(() => { if (document.visibilityState === "visible") void pollFutures(); }, 30000), setInterval(() => { if (document.visibilityState === "visible") void pollPremium(); }, 10000)];
}
function stop() {
  timers.forEach(clearInterval); timers = [];
  if (retry) { clearTimeout(retry); retry = null; }
  if (ws) { ws.onclose = null; ws.onerror = null; try { ws.close(); } catch { /* */ } ws = null; }
  snap = { ...snap, since: null, history: [], status: "conectando" };
}
function subscribe(cb: () => void) {
  subs.add(cb);
  if (++refs === 1) start();
  return () => { subs.delete(cb); if (--refs === 0) stop(); };
}
export const useLiveFlow = (): LiveSnap => useSyncExternalStore(subscribe, () => snap, () => snap);
