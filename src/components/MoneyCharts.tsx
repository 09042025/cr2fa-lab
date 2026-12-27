"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import FullscreenBox from "@/components/FullscreenBox";

export interface MoneyPoint { d: string; usd: number | null; brl: number | null }
export interface MoneySeries { id: string; title: string; color: string; points: MoneyPoint[] }
type Cur = "usd" | "brl";
const nb = (v: number, d = 0) => v.toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d });
const mmYYYY = (iso: string) => `${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const sym = (c: Cur) => (c === "usd" ? "US$" : "R$");
/** valores vêm em bilhões; a partir de 1.000 bilhões mostra em trilhões */
const money = (v: number, c: Cur) => (Math.abs(v) >= 1000 ? `${sym(c)} ${nb(v / 1000, 2)} trilhões` : `${sym(c)} ${nb(v)} bilhões`);
const W = 640, H = 250, L = 58, R = 12, T = 14, B = 28;

function Chart({ s, cur }: { s: MoneySeries; cur: Cur }) {
  const pts = s.points, N = pts.length;
  const [view, setView] = useState<[number, number]>([0, Math.max(0, N - 1)]);
  const [hover, setHover] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const drag = useRef<{ x: number; v: [number, number]; moved: boolean } | null>(null);
  const pinch = useRef<{ d: number; v: [number, number] } | null>(null);
  const [a, b] = view;
  const vals = useMemo(() => pts.map((p) => p[cur]), [pts, cur]);
  const clampView = (s: number, e: number): [number, number] => { const span = Math.max(6, Math.min(N - 1, e - s)); const s2 = Math.max(0, Math.min(N - 1 - span, s)); return [Math.round(s2), Math.round(s2 + span)]; };
  const visible = vals.slice(a, b + 1).filter((v): v is number => v !== null);
  const full = a === 0 && b === N - 1;
  const vmax = Math.max(1, ...visible), vmin = visible.length ? Math.min(...visible) : 0;
  const lo = full ? 0 : Math.max(0, vmin - (vmax - vmin) * 0.08), hi = vmax + (vmax - vmin || vmax) * 0.06;
  const x = (i: number) => L + ((i - a) / Math.max(1, b - a)) * (W - L - R);
  const y = (v: number) => T + (1 - (v - lo) / Math.max(1e-9, hi - lo)) * (H - T - B);
  let d = "", pen = false;
  for (let i = a; i <= b; i++) { const v = vals[i]; if (v === null) { pen = false; continue; } d += `${pen ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`; pen = true; }
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => lo + f * (hi - lo));
  // marcas do eixo x: anos redondos quando a janela é longa; trimestres quando é curta
  const span = b - a, xt: number[] = [];
  for (let i = a; i <= b; i++) { const m = Number(pts[i].d.slice(5, 7)), yr = Number(pts[i].d.slice(0, 4)); if (span > 160 ? m === 1 && yr % 5 === 0 : span > 60 ? m === 1 : span > 24 ? m === 1 || m === 7 : m % 3 === 1) xt.push(i); }
  const lehman = pts.findIndex((p) => p.d >= "2008-09-15");
  const idxAt = (clientX: number) => { const r = svgRef.current!.getBoundingClientRect(); const px = ((clientX - r.left) / r.width) * W; return Math.max(a, Math.min(b, Math.round(a + ((px - L) / (W - L - R)) * (b - a)))); };
  const zoom = (f: number, center = (a + b) / 2) => { const sp = (b - a) * f, ratio = (center - a) / Math.max(1, b - a); setView(clampView(center - sp * ratio, center + sp * (1 - ratio))); };
  const setRange = (from: string, to: string) => { let i0 = pts.findIndex((p) => p.d >= from), i1 = pts.length - 1; for (let i = 0; i < pts.length; i++) if (pts[i].d <= to) i1 = i; if (i0 < 0) i0 = 0; setView(clampView(i0, i1)); };
  const last = Math.max(0, N - 1);
  const yearsBack = (n: number) => { const t = new Date(`${pts[last].d}T00:00:00Z`); t.setUTCFullYear(t.getUTCFullYear() - n); return t.toISOString().slice(0, 10); };

  // roda do mouse (não passiva, para não rolar a página) e pinça com dois dedos
  const zoomRef = useRef(zoom); zoomRef.current = zoom;
  const viewRef = useRef(view); viewRef.current = view;
  useEffect(() => {
    const el = svgRef.current; if (!el) return;
    const frac = (cx: number) => { const r = el.getBoundingClientRect(); const px = ((cx - r.left) / r.width) * W; const [va, vb] = viewRef.current; return va + ((px - L) / (W - L - R)) * (vb - va); };
    const onWheel = (e: WheelEvent) => { e.preventDefault(); zoomRef.current(e.deltaY > 0 ? 1.18 : 1 / 1.18, frac(e.clientX)); };
    const dist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const onTS = (e: TouchEvent) => { if (e.touches.length === 2) { pinch.current = { d: dist(e.touches), v: viewRef.current }; drag.current = null; } };
    const onTM = (e: TouchEvent) => { if (e.touches.length === 2 && pinch.current) { e.preventDefault(); const f = pinch.current.d / Math.max(1, dist(e.touches)); const [pa, pb] = pinch.current.v; const mid = frac((e.touches[0].clientX + e.touches[1].clientX) / 2); const sp = (pb - pa) * f, ratio = (mid - pa) / Math.max(1, pb - pa); setView(clampViewRef.current(mid - sp * ratio, mid + sp * (1 - ratio))); } };
    const onTE = () => { pinch.current = null; };
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("touchstart", onTS, { passive: true });
    el.addEventListener("touchmove", onTM, { passive: false });
    el.addEventListener("touchend", onTE);
    return () => { el.removeEventListener("wheel", onWheel); el.removeEventListener("touchstart", onTS); el.removeEventListener("touchmove", onTM); el.removeEventListener("touchend", onTE); };
  }, []);
  const clampViewRef = useRef(clampView); clampViewRef.current = clampView;

  const onPD = (e: React.PointerEvent<SVGSVGElement>) => { drag.current = { x: e.clientX, v: [a, b], moved: false }; if (e.pointerType !== "touch") (e.target as Element).setPointerCapture?.(e.pointerId); setHover(idxAt(e.clientX)); };
  const onPM = (e: React.PointerEvent<SVGSVGElement>) => {
    const dr = drag.current;
    if (dr && e.buttons !== 0 && !pinch.current) {
      const r = svgRef.current!.getBoundingClientRect(); const dxIdx = (((e.clientX - dr.x) / r.width) * W) / (W - L - R) * (dr.v[1] - dr.v[0]);
      if (Math.abs(e.clientX - dr.x) > 4) dr.moved = true;
      if (dr.moved && !full) { setView(clampView(dr.v[0] - dxIdx, dr.v[1] - dxIdx)); return; }
    }
    setHover(idxAt(e.clientX));
  };
  const onPU = () => { drag.current = null; };
  const hi2 = hover !== null && vals[hover] !== null ? hover : null;
  const showI = hi2 ?? (() => { for (let i = N - 1; i >= 0; i--) if (vals[i] !== null) return i; return null; })();
  const showV = showI === null ? null : vals[showI];
  // variação acumulada na janela visível: do primeiro ponto da janela até o ponto mostrado (mouse em cima) ou até o fim da janela
  let i0 = a; while (i0 <= b && vals[i0] === null) i0++;
  let i1 = b; while (i1 >= a && vals[i1] === null) i1--;
  const endI = hi2 ?? (i1 >= a ? i1 : null);
  const v0 = i0 <= b ? vals[i0] : null, v1 = endI !== null ? vals[endI] : null;
  const chg = v0 !== null && v1 !== null && v0 > 0 && endI !== null && endI > i0 ? v1 / v0 - 1 : null;
  const btn = "rounded-md border border-line px-2 py-1 text-[11px] text-muted hover:text-white";
  return (
    <div>
      <h3 className="mb-1 text-sm font-semibold text-white">{s.title.replace(/\(.*\)/, "").trim()} <span className="font-normal text-muted">({sym(cur)} {hi >= 1000 ? "trilhões" : "bilhões"})</span></h3>
      <div className="mb-1 flex flex-wrap items-center gap-1">
        <button type="button" className={btn} onClick={() => setView([0, N - 1])}>Tudo</button>
        <button type="button" className={btn} onClick={() => setRange(yearsBack(10), pts[last].d)}>10 anos</button>
        <button type="button" className={btn} onClick={() => setRange(yearsBack(5), pts[last].d)}>5 anos</button>
        <button type="button" className={btn} onClick={() => setRange("2007-01-01", "2010-12-31")}>Crise de 2008</button>
        <button type="button" className={btn} onClick={() => zoom(1 / 1.5)}>Zoom +</button>
        <button type="button" className={btn} onClick={() => zoom(1.5)}>Zoom −</button>
      </div>
      <div className="mb-1 flex min-h-[28px] flex-wrap items-center gap-x-3 rounded-md bg-black px-3 py-1 text-xs">
        {showI !== null && showV !== null ? (
          <>
            <span className="text-muted">Total em circulação em {mmYYYY(pts[showI].d)}{hi2 === null ? " (último)" : ""}:</span>
            <b style={{ color: s.color }}>{money(showV, cur)}</b>
            {chg !== null && v0 !== null && v1 !== null && (
              <span className="text-muted">
                · no início da janela ({mmYYYY(pts[i0].d)}): {money(v0, cur)} · impresso na janela:{" "}
                <b className={chg >= 0 ? "text-up" : "text-down"}>{chg >= 0 ? "+" : "−"}{money(Math.abs(v1 - v0), cur)} ({chg >= 0 ? "+" : "−"}{nb(Math.abs(chg) * 100, 1)}%)</b>
                {v1 > 0 && v1 > v0 ? ` · ${nb(((v1 - v0) / v1) * 100, 0)}% do total atual foi criado nesta janela` : ""}
              </span>
            )}
          </>
        ) : <span className="text-muted">sem dado nesta moeda</span>}
      </div>
      <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} className="w-full select-none rounded-lg bg-black" style={{ touchAction: "pan-y", cursor: "crosshair" }} role="img" aria-label={s.title}
        onPointerDown={onPD} onPointerMove={onPM} onPointerUp={onPU} onPointerLeave={() => { onPU(); setHover(null); }} onDoubleClick={() => setView([0, N - 1])}>
        {yTicks.map((v, k) => <g key={k}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="#1f2937" /><text x={L - 6} y={y(v) + 3} textAnchor="end" fontSize="10" fill="#94a3b8">{hi >= 1000 ? nb(v / 1000, 1) : nb(v)}</text></g>)}
        {xt.map((i) => <g key={i}><line x1={x(i)} x2={x(i)} y1={T} y2={H - B} stroke="#111827" /><text x={x(i)} y={H - 9} textAnchor="middle" fontSize="10" fill="#94a3b8">{span > 60 ? pts[i].d.slice(0, 4) : mmYYYY(pts[i].d)}</text></g>)}
        {lehman >= a && lehman <= b && <g><line x1={x(lehman)} x2={x(lehman)} y1={T} y2={H - B} stroke="#f87171" strokeDasharray="3 3" /><text x={x(lehman) + 3} y={T + 10} fontSize="10" fill="#f87171">Lehman 2008</text></g>}
        <path d={d} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" />
        {hi2 !== null && hi2 >= a && hi2 <= b && <g><line x1={x(hi2)} x2={x(hi2)} y1={T} y2={H - B} stroke="#e5e7eb" strokeOpacity="0.5" /><circle cx={x(hi2)} cy={y(vals[hi2] as number)} r="4" fill={s.color} stroke="#000" /></g>}
      </svg>
      <p className="mt-1 text-[11px] text-muted">Passe o mouse (ou toque) para ver o valor de cada mês e quanto cresceu desde o início da janela mostrada · roda do mouse ou pinça para zoom · arraste para mover · duplo clique volta ao início.</p>
    </div>
  );
}

/** Dois gráficos da base monetária (EUA e Brasil) com a mesma moeda escolhida: dólares ou reais, convertidos pelo câmbio de cada data. */
export default function MoneyCharts({ series }: { series: MoneySeries[] }) {
  const ok = (series ?? []).filter((s) => Array.isArray(s.points) && s.points.length > 1 && typeof s.points[0] === "object" && !Array.isArray(s.points[0]));
  const [cur, setCur] = useState<Cur>("usd");
  if (!ok.length) return null;
  const has = (c: Cur) => ok.every((s) => s.points.some((p) => p[c] !== null));
  const tab = (c: Cur, label: string) => <button type="button" disabled={!has(c)} onClick={() => setCur(c)} className={`rounded-md border px-3 py-1 text-xs ${cur === c ? "border-gold bg-gold/20 text-gold-soft" : "border-line text-muted"} disabled:opacity-40`}>{label}</button>;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold text-white">Evolução da base monetária</h3>
        <span className="text-[11px] text-muted">Moeda dos dois gráficos:</span>
        {tab("usd", "Dólares (US$)")}{tab("brl", "Reais (R$)")}
      </div>
      {ok.map((s) => <FullscreenBox key={s.id}><Chart s={s} cur={has(cur) ? cur : cur === "usd" ? "brl" : "usd"} /></FullscreenBox>)}
    </div>
  );
}
