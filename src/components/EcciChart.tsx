"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ChartPoint } from "@/lib/ecci";
import { useLiveBtc } from "./useLiveBtc";
import { usdMi } from "@/lib/fmt-usd";

// Períodos em pregões (o gráfico começa em 11/01/2024, início dos ETFs spot). Padrão: Tudo.
const PERIODS: [string, string, number][] = [["3m", "3 meses", 63], ["6m", "6 meses", 126], ["1a", "1 ano", 252], ["2a", "2 anos", 504], ["tudo", "Tudo", Infinity]];
const SERIES = [
  { id: "price", label: "Preço do Bitcoin", color: "#d4af37" },
  { id: "cost", label: "ETF Realized Price Proxy (parcial)", color: "#fb923c" },
  { id: "cum", label: "Fluxo acumulado", color: "#60a5fa" },
  { id: "bars", label: "Fluxo diário", color: "#34d399" },
] as const;
const MIN_PTS = 8;

const usd = (v: number) => `US$ ${v.toLocaleString("pt-BR", { maximumFractionDigits: 0 })}`;
const mi = (v: number) => usdMi(v);
const br = (d: string) => d.split("-").reverse().join("/");

/** Mantém a janela [a,b] (índices) dentro de 0..n-1 sem mudar a largura. */
function clampWin(a: number, b: number, n: number): [number, number] {
  const span = Math.min(Math.max(b - a, MIN_PTS), n - 1);
  const s = Math.max(0, Math.min(Math.round(a), n - 1 - span));
  return [s, s + span];
}

export function EcciChart({ points }: { points: ChartPoint[] }) {
  const [period, setPeriod] = useState("tudo");
  const [zoom, setZoom] = useState<[number, number] | null>(null);
  const [log, setLog] = useState(true);
  const [on, setOn] = useState<Record<string, boolean>>({ price: true, cost: true, cum: true, bars: true });
  const [hover, setHover] = useState<number | null>(null);
  const [full, setFull] = useState(false);
  const [box, setBox] = useState<{ x0: number; x1: number } | null>(null);
  const [size, setSize] = useState({ w: 340, h: 360 });
  const secRef = useRef<HTMLElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const ptrs = useRef(new Map<number, { x: number; y: number }>());
  const gest = useRef<{ kind: "box" | "pan" | "pinch"; x0: number; a: number; b: number; dist?: number; moved?: boolean } | null>(null);

  const live = useLiveBtc();
  const N = points.length;
  const perDays = PERIODS.find((p) => p[0] === period)?.[2] ?? Infinity;
  const [a, b]: [number, number] = zoom ?? [Number.isFinite(perDays) ? Math.max(0, N - perDays) : 0, N - 1];
  const pts = useMemo(() => points.slice(a, b + 1), [points, a, b]);
  const n = pts.length;

  // medidas reais em pixels: o texto fica legível no celular e em tela cheia
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => {
      const w = Math.max(280, Math.floor(el.clientWidth));
      // em tela cheia o gráfico ocupa exatamente o espaço que sobra no painel (sem invadir o texto de baixo)
      const h = full ? Math.max(260, Math.floor(el.clientHeight)) : Math.round(Math.min(460, Math.max(330, w * 0.95)));
      setSize((s) => (s.w === w && s.h === h ? s : { w, h }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener("resize", measure);
    return () => { ro.disconnect(); window.removeEventListener("resize", measure); };
  }, [full]);

  // tela cheia (real quando o navegador permite; no iPhone vira tela cheia dentro do app)
  function toggleFull() {
    const next = !full;
    setFull(next);
    try {
      if (next) void secRef.current?.requestFullscreen?.().catch(() => {});
      else if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    } catch {}
  }
  useEffect(() => {
    const onFs = () => { if (!document.fullscreenElement) setFull(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setFull(false); };
    document.addEventListener("fullscreenchange", onFs);
    window.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("fullscreenchange", onFs); window.removeEventListener("keydown", onKey); };
  }, []);
  useEffect(() => {
    if (!full) return;
    const o = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = o; };
  }, [full]);

  const { w: W, h: H } = size;
  const L = 44, R = 46, TOP = 10, AX = 20, GAP = 10;
  const usable = H - TOP - AX - GAP;
  const BH = on.bars ? Math.round(usable * 0.24) : 0;
  const PH = usable - BH - (on.bars ? GAP : 0);
  const BT = TOP + PH + GAP;
  const PW = W - L - R;
  const x = (i: number) => L + (n < 2 ? 0 : (i / (n - 1)) * PW);

  const geo = useMemo(() => {
    const pv = pts.flatMap((p) => [on.price ? p.price : null, on.cost ? p.cost : null]).concat(on.price && b >= N - 1 && live ? [live.usd] : []).filter((v): v is number => v !== null && v > 0);
    const pMin = pv.length ? Math.min(...pv) * 0.95 : 1, pMax = pv.length ? Math.max(...pv) * 1.05 : 2;
    const f = log ? (v: number) => Math.log(v) : (v: number) => v;
    const py = (v: number) => TOP + (1 - (f(v) - f(pMin)) / (f(pMax) - f(pMin) || 1)) * PH;
    const cv = pts.map((p) => p.cum);
    const cMin = Math.min(...cv), cMax = Math.max(...cv);
    const cy = (v: number) => TOP + (1 - (v - cMin) / (cMax - cMin || 1)) * PH;
    const bMax = Math.max(...pts.map((p) => Math.abs(p.net)), 1);
    const by = (v: number) => BT + BH / 2 - (v / bMax) * (BH / 2 - 2);
    return { pMin, pMax, py, cMin, cMax, cy, bMax, by };
  }, [pts, log, on.price, on.cost, PH, BT, BH, live, b, N]);

  const path = (get: (p: ChartPoint) => number | null, y: (v: number) => number) => {
    let d = "", pen = false;
    pts.forEach((p, i) => { const v = get(p); if (v === null || !(v > 0)) { pen = false; return; } d += `${pen ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`; pen = true; });
    return d;
  };
  const cumPath = pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${geo.cy(p.cum).toFixed(1)}`).join("");

  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => {
    const v = log ? Math.exp(Math.log(geo.pMin) + t * (Math.log(geo.pMax) - Math.log(geo.pMin))) : geo.pMin + t * (geo.pMax - geo.pMin);
    return { y: geo.py(v), v };
  });
  const xt = [0, 0.5, 1].map((t) => Math.min(n - 1, Math.round(t * (n - 1))));
  const hv = hover !== null ? pts[Math.min(hover, n - 1)] : null;

  // ---------- zoom ----------
  const win = () => [a, b] as [number, number];
  const setWin = (s: number, e: number) => { const [x0, x1] = clampWin(s, e, N); if (x0 <= 0 && x1 >= N - 1) { setZoom(null); setPeriod("tudo"); } else setZoom([x0, x1]); };
  function zoomBy(factor: number, center = 0.5) {
    const [s, e] = win();
    const span = e - s, ns = span * factor, c = s + span * center;
    setWin(c - ns * center, c + ns * (1 - center));
  }
  const idxAt = (px: number) => a + Math.round(Math.max(0, Math.min(1, (px - L) / PW)) * (n - 1));
  const localX = (e: { clientX: number }) => { const r = svgRef.current!.getBoundingClientRect(); return ((e.clientX - r.left) / r.width) * W; };

  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const c = Math.max(0, Math.min(1, ((((e.clientX - r.left) / r.width) * W) - L) / PW));
      const [s, en] = [a, b], span = en - s, ns = span * (e.deltaY > 0 ? 1.18 : 0.85), cc = s + span * c;
      const [x0, x1] = clampWin(cc - ns * c, cc + ns * (1 - c), N);
      if (x0 <= 0 && x1 >= N - 1) { setZoom(null); setPeriod("tudo"); } else setZoom([x0, x1]);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  });

  function down(e: React.PointerEvent<SVGSVGElement>) {
    if (e.pointerType === "touch") return; // o toque tem tratamento próprio (abaixo)
    e.currentTarget.setPointerCapture(e.pointerId);
    ptrs.current.set(e.pointerId, { x: localX(e), y: e.clientY });
    if (ptrs.current.size === 2) {
      const [p, q] = [...ptrs.current.values()];
      gest.current = { kind: "pinch", x0: (p.x + q.x) / 2, a, b, dist: Math.abs(p.x - q.x) || 1 };
      setBox(null);
      return;
    }
    const px = localX(e);
    gest.current = { kind: e.pointerType === "mouse" ? "box" : "pan", x0: px, a, b };
    if (e.pointerType === "mouse") setBox({ x0: px, x1: px });
  }
  function move(e: React.PointerEvent<SVGSVGElement>) {
    if (e.pointerType === "touch") return;
    const px = localX(e);
    if (ptrs.current.has(e.pointerId)) ptrs.current.set(e.pointerId, { x: px, y: e.clientY });
    const g = gest.current;
    if (!g) { if (e.pointerType === "mouse") setHover(Math.max(0, Math.min(n - 1, Math.round(((px - L) / PW) * (n - 1))))); return; }
    if (g.kind === "pinch" && ptrs.current.size >= 2) {
      const [p, q] = [...ptrs.current.values()];
      const ratio = (g.dist ?? 1) / (Math.abs(p.x - q.x) || 1);
      const span = (g.b - g.a) * ratio, c = (((p.x + q.x) / 2) - L) / PW, cc = g.a + (g.b - g.a) * Math.max(0, Math.min(1, c));
      setWin(cc - span * c, cc + span * (1 - c));
      g.moved = true;
      return;
    }
    if (g.kind === "box") { setBox({ x0: g.x0, x1: px }); setHover(Math.max(0, Math.min(n - 1, Math.round(((px - L) / PW) * (n - 1))))); g.moved = Math.abs(px - g.x0) > 4; return; }
    // um dedo: arrasta para andar no tempo se houver zoom; senão só mostra os valores
    const dx = px - g.x0;
    if (Math.abs(dx) > 4) g.moved = true;
    if (zoom) { const span = g.b - g.a; const sh = -(dx / PW) * span; const [x0, x1] = clampWin(g.a + sh, g.b + sh, N); setZoom([x0, x1]); }
    setHover(Math.max(0, Math.min(n - 1, Math.round(((px - L) / PW) * (n - 1)))));
  }
  function up(e: React.PointerEvent<SVGSVGElement>) {
    if (e.pointerType === "touch") return;
    const g = gest.current;
    ptrs.current.delete(e.pointerId);
    if (g?.kind === "box" && box) {
      const s = idxAt(Math.min(box.x0, box.x1)), en = idxAt(Math.max(box.x0, box.x1));
      if (en - s >= MIN_PTS) setWin(s, en);
    }
    setBox(null);
    if (ptrs.current.size === 0) gest.current = null;
    if (e.pointerType !== "mouse" && ptrs.current.size === 0) setTimeout(() => setHover(null), 1800);
  }
  const reset = () => { setZoom(null); setPeriod("tudo"); };

  // ---------- toque (celular): um dedo percorre os valores; dois dedos fazem pinça (zoom) e arrastam no tempo;
  // com zoom, um dedo na faixa das datas anda no tempo; toque duplo volta ao período todo ----------
  type TG = { mode: "scrub" | "pan" | "pinch" | "dead"; x?: number; a: number; b: number; dist?: number; c?: number; t?: number; moved?: boolean };
  const tg = useRef<TG | null>(null);
  const lastTap = useRef<{ t: number; x: number } | null>(null);
  const hideT = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tx = (t: { clientX: number }) => { const r = svgRef.current!.getBoundingClientRect(); return ((t.clientX - r.left) / r.width) * W; };
  const ty = (t: { clientY: number }) => { const r = svgRef.current!.getBoundingClientRect(); return ((t.clientY - r.top) / r.height) * H; };
  const hoverAt = (px: number) => { if (px >= L - 4 && px <= W - R + 4) setHover(Math.max(0, Math.min(n - 1, Math.round(((px - L) / PW) * (n - 1))))); };
  function tStart(e: React.TouchEvent<SVGSVGElement>) {
    if (hideT.current) clearTimeout(hideT.current);
    const ts = Array.from(e.touches);
    if (ts.length >= 2) {
      const x0 = tx(ts[0]), x1 = tx(ts[1]), mid = (x0 + x1) / 2;
      tg.current = { mode: "pinch", a, b, dist: Math.max(14, Math.abs(x0 - x1)), c: a + (Math.max(0, Math.min(1, (mid - L) / PW))) * (b - a) };
      setHover(null);
      return;
    }
    const px = tx(ts[0]), py = ty(ts[0]), now = Date.now();
    const lt = lastTap.current;
    if (lt && now - lt.t < 350 && Math.abs(px - lt.x) < 40) { lastTap.current = null; reset(); tg.current = { mode: "dead", a, b }; return; }
    if (zoom && py > H - AX - 6) { tg.current = { mode: "pan", x: px, a, b }; return; }
    tg.current = { mode: "scrub", x: px, a, b, t: now };
    hoverAt(px);
  }
  function tMove(e: React.TouchEvent<SVGSVGElement>) {
    const g = tg.current;
    if (!g || g.mode === "dead") return;
    const ts = Array.from(e.touches);
    if (g.mode === "pinch") {
      if (ts.length < 2) return;
      const x0 = tx(ts[0]), x1 = tx(ts[1]), mid = (x0 + x1) / 2;
      const span0 = g.b - g.a, span = Math.min(N - 1, Math.max(MIN_PTS, span0 * ((g.dist as number) / Math.max(14, Math.abs(x0 - x1)))));
      const frac = Math.max(0, Math.min(1, (mid - L) / PW));
      const st = (g.c as number) - frac * span;
      setWin(st, st + span);
      return;
    }
    const px = tx(ts[0]);
    if (g.mode === "pan") {
      const shift = -(((px - (g.x as number)) / PW) * (g.b - g.a));
      setWin(g.a + shift, g.b + shift);
      return;
    }
    if (Math.abs(px - (g.x as number)) > 10) g.moved = true;
    hoverAt(px);
  }
  function tEnd(e: React.TouchEvent<SVGSVGElement>) {
    const g = tg.current;
    if (e.touches.length > 0) { if (g?.mode === "pinch") tg.current = { mode: "dead", a, b }; return; }
    if (g?.mode === "scrub" && !g.moved && Date.now() - (g.t as number) < 300) lastTap.current = { t: Date.now(), x: g.x as number };
    tg.current = null;
    hideT.current = setTimeout(() => setHover(null), 2500);
  }

  function csv() {
    const rows = ["data;preco_usd;market_cap_usd;fluxo_usd_mi;fluxo_acumulado_usd_mi;etf_realized_price_proxy_usd", ...pts.map((p) => [p.d, p.price ?? "", p.price && p.sply ? Math.round(p.price * p.sply) : "", p.net, p.cum, p.cost?.toFixed(0) ?? ""].join(";"))];
    const el = document.createElement("a");
    el.href = URL.createObjectURL(new Blob(["﻿" + rows.join("\n")], { type: "text/csv;charset=utf-8" }));
    el.download = `ecci-fluxos-${pts[0]?.d ?? ""}-${pts[n - 1]?.d ?? ""}.csv`;
    el.click();
    URL.revokeObjectURL(el.href);
  }

  // ---------- resumo do período (fixo, acima do gráfico) ----------
  const sum = useMemo(() => {
    if (!n) return null;
    const firstP = pts.find((p) => p.price !== null && p.price > 0)?.price ?? null;
    const lastP = (b >= N - 1 && live ? live.usd : null) ?? [...pts].reverse().find((p) => p.price !== null && p.price > 0)?.price ?? null;
    const flow = pts.reduce((acc, p) => acc + p.net, 0);
    const base = pts[0].cum - pts[0].net; // acumulado antes do primeiro pregão do período
    const capAt = (p: ChartPoint | undefined) => (p && p.price && p.sply ? p.price * p.sply : null);
    const firstC = capAt(pts.find((p) => p.price && p.sply));
    const lastPt = [...pts].reverse().find((p) => p.price && p.sply);
    const lastC = b >= N - 1 && live && lastPt?.sply ? live.usd * lastPt.sply : capAt(lastPt);
    return {
      firstC, lastC,
      dC: firstC !== null && lastC !== null ? lastC - firstC : null,
      pC: firstC !== null && lastC !== null ? (lastC / firstC - 1) * 100 : null,
      flowOfCap: lastC ? ((flow * 1e6) / lastC) * 100 : null,
      firstP, lastP,
      dP: firstP !== null && lastP !== null ? lastP - firstP : null,
      pP: firstP !== null && lastP !== null ? (lastP / firstP - 1) * 100 : null,
      flow, base, pF: base > 0 ? (flow / base) * 100 : null,
      cumEnd: pts[n - 1].cum, d0: pts[0].d, d1: pts[n - 1].d,
    };
  }, [pts, n, b, N, live]);
  const cur = hv ?? pts[n - 1];
  const bigUsd = (v: number) => (Math.abs(v) >= 1e12 ? `US$ ${(v / 1e12).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} tri` : `US$ ${(v / 1e9).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} bi`);
  const bigS = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${bigUsd(Math.abs(v))}`;
  const sgn = (v: number) => (v > 0 ? "+" : v < 0 ? "−" : "");
  const tone = (v: number | null) => (v === null ? "" : v > 0 ? "text-up" : v < 0 ? "text-down" : "");
  const pc = (v: number) => `${sgn(v)}${Math.abs(v).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
  const usdS = (v: number) => `${sgn(v)}US$ ${Math.abs(v).toLocaleString("pt-BR", { maximumFractionDigits: 0 })}`;
  const miS = (v: number) => usdMi(v, true);

  return (
    <section ref={secRef} className={full ? "fixed inset-0 z-50 flex min-w-0 flex-col overflow-hidden bg-[#0b1020] p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]" : "min-w-0"}>
      <div className="mb-2 grid grid-cols-5 gap-1.5 text-xs sm:flex sm:flex-wrap sm:items-center" role="group" aria-label="Período">
        {PERIODS.map(([k, l]) => <button key={k} type="button" aria-pressed={!zoom && period === k} className={`btn w-full !px-1 !py-1.5 sm:w-auto sm:!px-3 ${!zoom && period === k ? "btn-gold" : "btn-ghost"}`} onClick={() => { setPeriod(k); setZoom(null); }}>{l}</button>)}
      </div>
      <div className="mb-2 flex flex-wrap items-center gap-1.5 text-xs">
        <button type="button" onClick={() => zoomBy(1.5)} aria-label="Afastar (zoom out)" title="Afastar" className="btn btn-ghost !h-7 !w-8 !px-0 !py-0 text-base leading-none">−</button>
        <button type="button" onClick={() => zoomBy(0.67)} aria-label="Aproximar (zoom in)" title="Aproximar" className="btn btn-ghost !h-7 !w-8 !px-0 !py-0 text-base leading-none">+</button>
        {zoom && <button type="button" onClick={reset} className="btn btn-ghost !px-3 !py-1.5">Desfazer zoom</button>}
        <button type="button" onClick={toggleFull} aria-pressed={full} className="btn btn-ghost !px-3 !py-1.5" title={full ? "Sair da tela cheia (Esc)" : "Abrir o gráfico em tela cheia"}>{full ? "✕ Sair da tela cheia" : "⛶ Tela cheia"}</button>
        <button type="button" className={`btn ${log ? "btn-gold" : "btn-ghost"} !px-3 !py-1.5`} onClick={() => setLog(true)}>Preço log</button>
        <button type="button" className={`btn ${!log ? "btn-gold" : "btn-ghost"} !px-3 !py-1.5`} onClick={() => setLog(false)}>Preço linear</button>
        <button type="button" className="btn btn-ghost !px-3 !py-1.5" onClick={csv}>Exportar CSV</button>
      </div>
      <div className="mb-2 flex flex-wrap gap-x-3 gap-y-1 text-xs">
        {SERIES.map((s) => (
          <label key={s.id} className="flex cursor-pointer items-center gap-1.5">
            <input type="checkbox" checked={on[s.id]} onChange={(e) => setOn({ ...on, [s.id]: e.target.checked })} />
            <span className="inline-block h-2 w-2 rounded-full" style={{ background: s.color }} />{s.label}
          </label>
        ))}
      </div>
      {sum && (
        <div className="mb-2 grid gap-2 text-xs sm:grid-cols-3" aria-label="Resumo do período">
          <div className="rounded-lg border border-line bg-panel-2 p-2.5">
            <p className="text-[10px] uppercase tracking-wide text-muted">Bitcoin no período · {br(sum.d0)} a {br(sum.d1)}</p>
            {sum.dP !== null && sum.pP !== null && sum.firstP !== null && sum.lastP !== null ? (
              <>
                <p className={`mt-0.5 text-base font-semibold ${tone(sum.dP)}`}>{usdS(sum.dP)} ({pc(sum.pP)})</p>
                <p className="text-[11px] text-muted">{usd(sum.firstP)} → {usd(sum.lastP)}{b >= N - 1 && live ? " (ao vivo)" : ""}</p>
              </>
            ) : <p className="mt-0.5 text-sm text-muted">indisponível</p>}
          </div>
          <div className="rounded-lg border border-line bg-panel-2 p-2.5">
            <p className="text-[10px] uppercase tracking-wide text-muted">Market cap do Bitcoin no período</p>
            {sum.dC !== null && sum.pC !== null && sum.firstC !== null && sum.lastC !== null ? (
              <>
                <p className={`mt-0.5 text-base font-semibold ${tone(sum.dC)}`}>{bigS(sum.dC)} ({pc(sum.pC)})</p>
                <p className="text-[11px] text-muted">{bigUsd(sum.firstC)} → {bigUsd(sum.lastC)}{b >= N - 1 && live ? " (ao vivo)" : ""}</p>
                {sum.flowOfCap !== null && <p className="text-[11px] text-muted">Fluxo dos ETFs no período = <b className={tone(sum.flowOfCap)}>{pc(sum.flowOfCap)}</b> do market cap final</p>}
              </>
            ) : <p className="mt-0.5 text-sm text-muted">indisponível</p>}
          </div>
          <div className="rounded-lg border border-line bg-panel-2 p-2.5">
            <p className="text-[10px] uppercase tracking-wide text-muted">Fluxo líquido dos ETFs no período · {n} pregões</p>
            <p className={`mt-0.5 text-base font-semibold ${tone(sum.flow)}`}>{miS(sum.flow)}{sum.pF !== null ? ` (${pc(sum.pF)})` : ""}</p>
            <p className="text-[11px] text-muted">{sum.flow >= 0 ? "Entrou" : "Saiu"} no período{sum.pF !== null ? ` · ${pc(sum.pF)} sobre o acumulado de ${usdMi(sum.base)} no início` : " · % indisponível: o acumulado era zero no início (começo dos ETFs)"} · acumulado no fim: {usdMi(sum.cumEnd)}</p>
          </div>
        </div>
      )}
      {cur && (
        <div className="mb-2 flex flex-wrap items-baseline gap-x-4 gap-y-1 rounded-lg border border-line bg-black/30 px-2.5 py-1.5 text-xs" aria-live="off">
          <span className="font-semibold text-white">{hv ? "Cursor" : "Último pregão"} · {br(cur.d)}</span>
          <span className="text-gold-soft">Preço: {cur.price ? usd(cur.price) : "indisponível"}</span>
          <span className="text-white">Market cap: {cur.price && cur.sply ? bigUsd(cur.price * cur.sply) : "indisponível"}</span>
          <span className={cur.net >= 0 ? "text-up" : "text-down"}>Fluxo do dia: {mi(cur.net)}</span>
          <span className="text-[#60a5fa]">Acumulado: {mi(cur.cum)}</span>
          <span className="text-[#fb923c]">Proxy: {cur.cost ? usd(cur.cost) : "indisponível"}</span>
        </div>
      )}
      <div ref={wrapRef} className={full ? "relative min-h-0 flex-1" : "relative"} style={full ? undefined : { height: size.h }}>
        <svg ref={svgRef} width={W} height={H} className="absolute left-0 top-0 block select-none rounded-lg bg-black/40" style={{ touchAction: "none" }} role="img" aria-label="Preço do Bitcoin, fluxo acumulado e fluxo diário dos ETFs"
          onTouchStart={tStart} onTouchMove={tMove} onTouchEnd={tEnd} onTouchCancel={tEnd} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={(e) => { if (e.pointerType === "mouse" && !gest.current) setHover(null); }} onDoubleClick={reset}>
          {ticks.map((t, i) => <g key={i}><line x1={L} x2={W - R} y1={t.y} y2={t.y} stroke="#1f2b4d" /><text x={L - 5} y={t.y + 3} textAnchor="end" fontSize="10" fill="#9fb0d8">{t.v >= 1000 ? `${(t.v / 1000).toFixed(0)}k` : t.v.toFixed(0)}</text></g>)}
          {on.cum && <><text x={W - R + 5} y={TOP + 9} fontSize="10" fill="#60a5fa">{(geo.cMax / 1000).toFixed(1)} bi</text><text x={W - R + 5} y={TOP + PH} fontSize="10" fill="#60a5fa">{(geo.cMin / 1000).toFixed(1)} bi</text></>}
          {on.cum && <path d={cumPath} fill="none" stroke="#60a5fa" strokeWidth="1.6" />}
          {on.cost && <path d={path((p) => p.cost, geo.py)} fill="none" stroke="#fb923c" strokeWidth="1.6" strokeDasharray="4 3" />}
          {on.price && <path d={path((p) => p.price, geo.py)} fill="none" stroke="#d4af37" strokeWidth="1.8" />}
          {on.price && live && b >= N - 1 && (() => { const y = geo.py(live.usd); const lastX = x(n - 1); return (<g pointerEvents="none"><line x1={L} x2={W - R} y1={y} y2={y} stroke="#d4af37" strokeOpacity="0.55" strokeDasharray="2 3" /><circle cx={lastX} cy={y} r="3.5" fill="#d4af37" /><g transform={`translate(${W - R + 2},${y - 8})`}><rect width={R - 3} height="16" rx="3" fill="#d4af37" /><text x={(R - 3) / 2} y="11.5" textAnchor="middle" fontSize="9.5" fontWeight="700" fill="#0b1020">{live.usd >= 1000 ? `${(live.usd / 1000).toFixed(1)}k` : live.usd.toFixed(0)}</text></g></g>); })()}
          {on.bars && <>
            <line x1={L} x2={W - R} y1={BT + BH / 2} y2={BT + BH / 2} stroke="#24335f" />
            {pts.map((p, i) => { const y = geo.by(p.net), z = BT + BH / 2; const bw = Math.max(1, (PW / Math.max(n, 1)) * 0.7); return <rect key={i} x={x(i) - bw / 2} width={bw} y={Math.min(y, z)} height={Math.max(0.6, Math.abs(y - z))} fill={p.net >= 0 ? "#34d399" : "#f87171"} />; })}
            <text x={L - 5} y={BT + 9} textAnchor="end" fontSize="10" fill="#9fb0d8">+{Math.round(geo.bMax)}</text>
            <text x={L - 5} y={BT + BH} textAnchor="end" fontSize="10" fill="#9fb0d8">−{Math.round(geo.bMax)}</text>
          </>}
          {xt.map((i, k) => pts[i] && <text key={k} x={x(i)} y={H - 6} textAnchor={k === 0 ? "start" : k === xt.length - 1 ? "end" : "middle"} fontSize="10" fill="#9fb0d8">{br(pts[i].d)}</text>)}
          {box && Math.abs(box.x1 - box.x0) > 2 && <rect x={Math.min(box.x0, box.x1)} y={TOP} width={Math.abs(box.x1 - box.x0)} height={PH + (on.bars ? GAP + BH : 0)} fill="#f3d27a" fillOpacity={0.14} stroke="#f3d27a" strokeOpacity={0.7} strokeDasharray="4 3" pointerEvents="none" />}
          {hv && hover !== null && (
            <line x1={x(Math.min(hover, n - 1))} x2={x(Math.min(hover, n - 1))} y1={TOP} y2={BT + BH} stroke="#e5e7eb" strokeOpacity="0.5" strokeDasharray="3 3" pointerEvents="none" />
          )}
        </svg>
      </div>
      <p className={`mt-1 shrink-0 text-xs text-muted ${full ? "max-h-24 overflow-auto" : ""}`}>
        {live ? <>Preço ao vivo: <b className="text-gold-soft">US$ {live.usd.toLocaleString("pt-BR", { maximumFractionDigits: 0 })}</b> ({live.source}, atualiza a cada 5 s; linha pontilhada dourada no gráfico). Os fluxos dos ETFs são diários. </> : null}Desde {points[0] ? br(points[0].d) : "—"} (início dos ETFs). Zoom: arraste uma área (mouse), use a roda, os botões + e −, ou faça pinça com dois dedos (e arraste os dois para andar no tempo). No celular, um dedo no gráfico mostra os valores de cada dia e, com zoom, um dedo na linha das datas anda no tempo. Duplo toque/clique volta ao período todo. Eixo esquerdo: preço (e proxy); direito: fluxo acumulado em US$ bilhões; barras: fluxo diário (US$ milhões).
      </p>
    </section>
  );
}
