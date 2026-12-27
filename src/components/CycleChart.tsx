"use client";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import FullscreenBox from "@/components/FullscreenBox";

export interface CPhase { kind: "bull" | "bear"; from: string; to: string; projected: boolean; provisional: boolean }
interface Props { dates: string[]; price: (number | null)[]; phases: CPhase[]; halvings: string[]; asOf: string; extendTo: string }
const DAY = 86400000;
const ms = (d: string) => Date.parse(`${d}T00:00:00Z`);
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const br = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const usd = (v: number) => `US$ ${v.toLocaleString("pt-BR", { maximumFractionDigits: v < 1 ? 2 : 0 })}`;
const nbk = (v: number) => (v >= 1e6 ? `${v / 1e6}M` : v >= 1e3 ? `${v / 1e3}k` : String(v));
const L = 54, R = 10, T = 12, B = 24, MIN_SPAN = 30 * DAY;
const GREEN = "34,197,94", RED = "239,68,68";

/** Preço do Bitcoin (escala log) com fases de bull (verde) e bear (vermelho) e projeção por tempo (hachurada, é hipótese).
 *  Zoom: roda do mouse (em volta do cursor), pinça com dois dedos, botões; arrastar move; duplo clique volta ao início. */
export default function CycleChart(p: Props) {
  return <FullscreenBox>{(full) => <Inner {...p} full={full} />}</FullscreenBox>;
}

function Inner({ dates, price, phases, halvings, asOf, extendTo, full }: Props & { full: boolean }) {
  const uid = useId().replace(/:/g, "");
  const firstT = useMemo(() => { const k = price.findIndex((v) => v !== null && v > 0); return ms(k < 0 ? dates[0] : dates[k]); }, [dates, price]);
  const FULL: [number, number] = [firstT, ms(extendTo)];
  const [view, setView] = useState<[number, number]>(FULL);
  const [hv, setHv] = useState<number | null>(null);
  const [win, setWin] = useState({ w: 1000, h: 700 });
  useEffect(() => { const m = () => setWin({ w: window.innerWidth, h: window.innerHeight }); m(); window.addEventListener("resize", m); return () => window.removeEventListener("resize", m); }, []);
  const W = full ? Math.max(320, Math.min(win.w - 28, 1400)) : 640, H = full ? Math.max(260, win.h - 170) : 300;
  const svgRef = useRef<SVGSVGElement | null>(null);
  const viewRef = useRef(view); viewRef.current = view;
  const dims = useRef({ W, H }); dims.current = { W, H };
  const drag = useRef<{ x: number; v: [number, number]; moved: boolean } | null>(null);
  const pinch = useRef<{ d: number; v: [number, number]; c: number } | null>(null);

  const clampV = (a: number, b: number): [number, number] => {
    let span = Math.min(FULL[1] - FULL[0], Math.max(MIN_SPAN, b - a));
    let s = Math.max(FULL[0], Math.min(FULL[1] - span, a));
    return [s, s + span];
  };
  const clampRef = useRef(clampV); clampRef.current = clampV;
  const timeAt = (cx: number, v = viewRef.current) => { const el = svgRef.current!, r = el.getBoundingClientRect(), { W: w } = dims.current; const px = ((cx - r.left) / r.width) * w; return v[0] + ((px - L) / (w - L - R)) * (v[1] - v[0]); };
  const zoomAt = (f: number, c: number) => { const [a, b] = viewRef.current; setView(clampRef.current(c - (c - a) * f, c + (b - c) * f)); };

  useEffect(() => {
    const el = svgRef.current; if (!el) return;
    const onWheel = (e: WheelEvent) => { e.preventDefault(); zoomAt(e.deltaY > 0 ? 1.25 : 0.8, timeAt(e.clientX)); };
    const dist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const onTS = (e: TouchEvent) => { if (e.cancelable) e.preventDefault(); if (e.touches.length === 2) { pinch.current = { d: dist(e.touches), v: viewRef.current, c: timeAt((e.touches[0].clientX + e.touches[1].clientX) / 2) }; drag.current = null; } else if (e.touches.length === 1) drag.current = { x: e.touches[0].clientX, v: viewRef.current, moved: false }; };
    const onTM = (e: TouchEvent) => {
      if (e.cancelable) e.preventDefault();
      if (e.touches.length === 2 && pinch.current) { const f = pinch.current.d / Math.max(1, dist(e.touches)), [a, b] = pinch.current.v, c = pinch.current.c; setView(clampRef.current(c - (c - a) * f, c + (b - c) * f)); }
      else if (e.touches.length === 1 && drag.current) { const dr = drag.current, r = el.getBoundingClientRect(), { W: w } = dims.current, dx = e.touches[0].clientX - dr.x; if (Math.abs(dx) > 6) dr.moved = true; if (dr.moved) { const per = (dr.v[1] - dr.v[0]) / (r.width * ((w - L - R) / w)); setHv(null); setView(clampRef.current(dr.v[0] - dx * per, dr.v[1] - dx * per)); } else setHv(timeAt(e.touches[0].clientX)); }
    };
    const onTE = (e: TouchEvent) => { if (e.cancelable) e.preventDefault(); if (e.touches.length < 2) pinch.current = null; if (e.touches.length === 0) drag.current = null; };
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("touchstart", onTS, { passive: false }); el.addEventListener("touchmove", onTM, { passive: false }); el.addEventListener("touchend", onTE, { passive: false });
    return () => { el.removeEventListener("wheel", onWheel); el.removeEventListener("touchstart", onTS); el.removeEventListener("touchmove", onTM); el.removeEventListener("touchend", onTE); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [t0, t1] = view;
  const x = (t: number) => L + ((t - t0) / (t1 - t0)) * (W - L - R);
  const tms = useMemo(() => dates.map(ms), [dates]);
  const all = useMemo(() => price.filter((v): v is number => v !== null && v > 0), [price]);
  const vis: number[] = []; tms.forEach((t, i) => { const q = price[i]; if (t >= t0 && t <= t1 && q !== null && q > 0) vis.push(q); });
  const src = vis.length > 1 ? vis : all;
  const lo = Math.log10(Math.min(...src)) - 0.08, hi = Math.log10(Math.max(...src)) + 0.1;
  const y = (v: number) => T + (1 - (Math.log10(v) - lo) / (hi - lo)) * (H - T - B);
  let d = "", pen = false;
  for (let i = 0; i < dates.length; i++) { const q = price[i]; if (q === null || q <= 0 || tms[i] < t0 || tms[i] > t1) { pen = false; continue; } d += `${pen ? "L" : "M"}${x(tms[i]).toFixed(1)} ${y(q).toFixed(1)}`; pen = true; }
  // marcas do eixo x conforme o zoom: anos, trimestres ou meses
  const spanD = (t1 - t0) / DAY, xt: { t: number; label: string }[] = [];
  if (spanD > 365 * 2.5) { const y0 = new Date(t0).getUTCFullYear(), y1 = new Date(t1).getUTCFullYear(), step = spanD > 365 * 14 ? 4 : spanD > 365 * 6 ? 2 : 1; for (let yy = Math.ceil(y0 / step) * step; yy <= y1; yy += step) { const t = Date.UTC(yy, 0, 1); if (t >= t0 && t <= t1) xt.push({ t, label: String(yy) }); } }
  else { const stepM = spanD > 365 ? 3 : 1, c = new Date(t0); let yy = c.getUTCFullYear(), mm = c.getUTCMonth(); mm = Math.ceil(mm / stepM) * stepM; for (let k = 0; k < 60; k++) { const t = Date.UTC(yy, mm + k * stepM, 1); if (t > t1) break; if (t >= t0) { const dd = new Date(t); xt.push({ t, label: `${String(dd.getUTCMonth() + 1).padStart(2, "0")}/${String(dd.getUTCFullYear()).slice(2)}` }); } } }
  const yt: number[] = []; for (let e = Math.ceil(lo); e <= Math.floor(hi); e++) { yt.push(Math.pow(10, e)); if (hi - lo < 2.2) { yt.push(Math.pow(10, e) * 2, Math.pow(10, e) * 5); } }
  const yTicks = yt.filter((v) => Math.log10(v) >= lo && Math.log10(v) <= hi);
  const phaseAt = (t: number) => phases.find((q) => t >= ms(q.from) && t <= ms(q.to));
  const hp = hv === null ? undefined : phaseAt(hv);
  const hIdx = hv === null ? -1 : (() => { let best = -1, bd = Infinity; for (let i = 0; i < tms.length; i++) { const dd = Math.abs(tms[i] - hv); if (dd < bd) { bd = dd; best = i; } } return bd < 6 * DAY ? best : -1; })();
  const setRange = (a: string, b: string) => setView(clampV(ms(a), ms(b)));
  const kindTxt = (q: CPhase | undefined) => (!q ? "—" : `${q.kind === "bull" ? "Bull" : "Bear"}${q.projected ? " (projeção por tempo)" : q.provisional ? " (provisório)" : ""}`);
  const btn = "rounded-md border border-line px-2 py-1 text-[11px] text-muted hover:text-white";
  const lastHalv = halvings.filter((h) => h <= asOf).slice(-1)[0] ?? "2024-04-20";
  const zoomed = t1 - t0 < FULL[1] - FULL[0] - DAY;

  const onPD = (e: React.PointerEvent<SVGSVGElement>) => { if (e.pointerType === "touch") return; drag.current = { x: e.clientX, v: viewRef.current, moved: false }; (e.target as Element).setPointerCapture?.(e.pointerId); };
  const onPM = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.pointerType === "touch") return;
    const dr = drag.current;
    if (dr && e.buttons !== 0) { const r = svgRef.current!.getBoundingClientRect(), dx = e.clientX - dr.x; if (Math.abs(dx) > 3) dr.moved = true; if (dr.moved) { const per = (dr.v[1] - dr.v[0]) / (r.width * ((W - L - R) / W)); setView(clampV(dr.v[0] - dx * per, dr.v[1] - dx * per)); } }
    setHv(timeAt(e.clientX));
  };
  const onPU = () => { drag.current = null; };
  return (
    <>
      <div className="mb-1 flex flex-wrap items-center gap-1">
        <button type="button" className={btn} onClick={() => setView(FULL)}>Tudo</button>
        <button type="button" className={btn} onClick={() => setRange("2016-01-01", extendTo)}>Desde 2016</button>
        <button type="button" className={btn} onClick={() => setRange("2020-01-01", extendTo)}>Desde 2020</button>
        <button type="button" className={btn} onClick={() => setRange(iso(ms(lastHalv) - 120 * DAY), extendTo)}>Ciclo atual e projeção</button>
        <button type="button" className={btn} onClick={() => setRange(iso(ms(asOf) - 365 * DAY), asOf)}>Último ano</button>
        <button type="button" className={btn} onClick={() => zoomAt(0.5, (t0 + t1) / 2)}>Zoom +</button>
        <button type="button" className={btn} onClick={() => zoomAt(2, (t0 + t1) / 2)}>Zoom −</button>
        {zoomed && <span className="ml-1 text-[11px] text-muted">{br(iso(t0))} a {br(iso(t1))}</span>}
      </div>
      <div className="mb-1 flex min-h-[28px] flex-wrap items-center gap-x-3 rounded-md bg-black px-3 py-1 text-xs">
        {hv === null ? <span className="text-muted">Passe o mouse (ou toque) para ver data, preço e fase · roda do mouse ou pinça = zoom · arraste = mover</span> : (
          <>
            <span className="text-muted">{br(iso(hv))}</span>
            <b style={{ color: "#facc15" }}>{hIdx >= 0 && price[hIdx] !== null ? usd(price[hIdx] as number) : hv > ms(asOf) ? "futuro: sem preço" : "—"}</b>
            <span className={hp?.kind === "bull" ? "text-up" : hp?.kind === "bear" ? "text-down" : "text-muted"}>{kindTxt(hp)}</span>
          </>
        )}
      </div>
      <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} width={full ? W : undefined} height={full ? H : undefined} className={`select-none rounded-lg bg-black ${full ? "" : "w-full"}`} style={{ cursor: drag.current?.moved ? "grabbing" : "crosshair", touchAction: "none", WebkitUserSelect: "none" }} role="img" aria-label="Preço do Bitcoin com fases de bull e bear e projeção por tempo"
        onPointerDown={onPD} onPointerMove={onPM} onPointerUp={onPU} onPointerLeave={() => { onPU(); setHv(null); }} onDoubleClick={() => setView(FULL)}>
        <defs>
          <clipPath id={`cp${uid}`}><rect x={L} y={T} width={W - L - R} height={H - T - B} /></clipPath>
          <pattern id={`hg${uid}`} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="7" stroke={`rgba(${GREEN},0.55)`} strokeWidth="2" /></pattern>
          <pattern id={`hr${uid}`} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="7" stroke={`rgba(${RED},0.55)`} strokeWidth="2" /></pattern>
        </defs>
        {yTicks.map((v) => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="#1f2937" /><text x={L - 5} y={y(v) + 3} textAnchor="end" fontSize="10" fill="#94a3b8">{v >= 1000 ? nbk(v) : v}</text></g>)}
        {xt.map((q) => <g key={q.t}><line x1={x(q.t)} x2={x(q.t)} y1={T} y2={H - B} stroke="#111827" /><text x={x(q.t)} y={H - 8} textAnchor="middle" fontSize="10" fill="#94a3b8">{q.label}</text></g>)}
        <g clipPath={`url(#cp${uid})`}>
          {phases.map((q, k) => {
            const xa = x(ms(q.from)), xb = x(ms(q.to)); if (xb <= L || xa >= W - R) return null;
            const col = q.kind === "bull" ? GREEN : RED, w = Math.max(0, xb - xa);
            return <g key={k}><rect x={xa} y={T} width={w} height={H - T - B} fill={`rgba(${col},${q.projected ? 0.08 : q.provisional ? 0.14 : 0.2})`} />{q.projected && <rect x={xa} y={T} width={w} height={H - T - B} fill={`url(#${q.kind === "bull" ? "hg" : "hr"}${uid})`} />}</g>;
          })}
          {halvings.map((h) => { const t = ms(h); if (t < t0 || t > t1) return null; return <g key={h}><line x1={x(t)} x2={x(t)} y1={T} y2={H - B} stroke="rgba(148,163,184,0.5)" strokeDasharray="2 3" /><text x={x(t) + 2} y={H - B - 3} fontSize="9" fill="#94a3b8">{h > asOf ? "halving (est.)" : "halving"}</text></g>; })}
          {ms(asOf) >= t0 && ms(asOf) <= t1 && <g><line x1={x(ms(asOf))} x2={x(ms(asOf))} y1={T} y2={H - B} stroke="#e5e7eb" strokeDasharray="4 3" /><text x={x(ms(asOf)) - 3} y={T + 10} textAnchor="end" fontSize="10" fill="#e5e7eb">hoje</text></g>}
          <path d={d} fill="none" stroke="#facc15" strokeWidth="2" strokeLinejoin="round" />
          {hv !== null && <line x1={x(hv)} x2={x(hv)} y1={T} y2={H - B} stroke="rgba(229,231,235,0.5)" />}
          {hIdx >= 0 && price[hIdx] !== null && <circle cx={x(tms[hIdx])} cy={y(price[hIdx] as number)} r="4" fill="#facc15" stroke="#000" />}
        </g>
      </svg>
      <p className="mt-1 text-[11px] text-muted">
        <span className="mr-1 inline-block h-2 w-3 rounded-sm" style={{ background: `rgba(${GREEN},0.6)` }} />bull
        <span className="mx-1 ml-3 inline-block h-2 w-3 rounded-sm" style={{ background: `rgba(${RED},0.6)` }} />bear
        <span className="ml-3">área hachurada = projeção só por tempo (hipótese, não é previsão de preço) · escala logarítmica · duplo clique volta ao início</span>
      </p>
    </>
  );
}
