"use client";
import { useId, useMemo, useState } from "react";
import FullscreenBox from "@/components/FullscreenBox";

export interface CPhase { kind: "bull" | "bear"; from: string; to: string; projected: boolean; provisional: boolean }
const ms = (d: string) => Date.parse(`${d}T00:00:00Z`);
const br = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const usd = (v: number) => (v >= 1000 ? `US$ ${v.toLocaleString("pt-BR", { maximumFractionDigits: 0 })}` : `US$ ${v.toLocaleString("pt-BR", { maximumFractionDigits: v < 1 ? 2 : 0 })}`);
const W = 640, H = 300, L = 54, R = 10, T = 12, B = 24;
const GREEN = "34,197,94", RED = "239,68,68";

/** Preço do Bitcoin (escala logarítmica) com as fases de bull (verde) e bear (vermelho) e a projeção por tempo, que é hipótese e aparece hachurada. */
export default function CycleChart({ dates, price, phases, halvings, asOf, extendTo }: { dates: string[]; price: (number | null)[]; phases: CPhase[]; halvings: string[]; asOf: string; extendTo: string }) {
  const uid = useId().replace(/:/g, "");
  const first = useMemo(() => { const k = price.findIndex((v) => v !== null && v > 0); return k < 0 ? dates[0] : dates[k]; }, [dates, price]);
  const full: [number, number] = [ms(first), ms(extendTo)];
  const [view, setView] = useState<[number, number]>(full);
  const [t0, t1] = view;
  const x = (t: number) => L + ((t - t0) / (t1 - t0)) * (W - L - R);
  const tms = useMemo(() => dates.map(ms), [dates]);
  const vis = useMemo(() => { const v: number[] = []; tms.forEach((t, i) => { const p = price[i]; if (t >= t0 && t <= t1 && p !== null && p > 0) v.push(p); }); return v; }, [tms, price, t0, t1]);
  const all = useMemo(() => price.filter((v): v is number => v !== null && v > 0), [price]);
  const src = vis.length > 1 ? vis : all;
  const lo = Math.log10(Math.min(...src)) - 0.1, hi = Math.log10(Math.max(...src)) + 0.12;
  const y = (v: number) => T + (1 - (Math.log10(v) - lo) / (hi - lo)) * (H - T - B);
  let d = "", pen = false;
  for (let i = 0; i < dates.length; i++) { const p = price[i]; if (p === null || p <= 0 || tms[i] < t0 || tms[i] > t1) { pen = false; continue; } d += `${pen ? "L" : "M"}${x(tms[i]).toFixed(1)} ${y(p).toFixed(1)}`; pen = true; }
  const yt: number[] = []; for (let e = Math.ceil(lo); e <= Math.floor(hi); e++) yt.push(Math.pow(10, e));
  const y0 = new Date(t0).getUTCFullYear(), y1 = new Date(t1).getUTCFullYear(), step = y1 - y0 > 14 ? 4 : y1 - y0 > 6 ? 2 : 1;
  const xt: number[] = []; for (let yy = Math.ceil(y0 / step) * step; yy <= y1; yy += step) { const t = Date.UTC(yy, 0, 1); if (t >= t0 && t <= t1) xt.push(t); }
  const phaseAt = (t: number) => phases.find((p) => t >= ms(p.from) && t <= ms(p.to));
  const setRange = (from: string, to: string) => setView([ms(from), ms(to)]);
  const zoom = (f: number) => { const c = (t0 + t1) / 2, h = ((t1 - t0) / 2) * f; setView([Math.max(full[0], c - h), Math.min(full[1], c + h)]); };
  const idxAt = (cx: number, el: SVGSVGElement) => { const r = el.getBoundingClientRect(); const px = ((cx - r.left) / r.width) * W; return t0 + ((px - L) / (W - L - R)) * (t1 - t0); };
  const [hv, setHv] = useState<number | null>(null);
  const hp = hv === null ? undefined : phaseAt(hv);
  const hIdx = hv === null ? -1 : (() => { let best = -1, bd = Infinity; for (let i = 0; i < tms.length; i++) { const dd = Math.abs(tms[i] - hv); if (dd < bd) { bd = dd; best = i; } } return bd < 6 * 86400000 ? best : -1; })();
  const btn = "rounded-md border border-line px-2 py-1 text-[11px] text-muted hover:text-white";
  const kindTxt = (p: CPhase | undefined) => (!p ? "—" : `${p.kind === "bull" ? "Bull" : "Bear"}${p.projected ? " (projeção por tempo)" : p.provisional ? " (provisório)" : ""}`);
  return (
    <FullscreenBox>
      <div className="mb-1 flex flex-wrap items-center gap-1">
        <button type="button" className={btn} onClick={() => setView(full)}>Tudo</button>
        <button type="button" className={btn} onClick={() => setRange("2016-01-01", extendTo)}>Desde 2016</button>
        <button type="button" className={btn} onClick={() => setRange("2020-01-01", extendTo)}>Desde 2020</button>
        <button type="button" className={btn} onClick={() => setRange(halvings[halvings.length - 1] ?? "2024-04-20", extendTo)}>Ciclo atual e projeção</button>
        <button type="button" className={btn} onClick={() => zoom(0.6)}>Zoom +</button>
        <button type="button" className={btn} onClick={() => zoom(1.6)}>Zoom −</button>
      </div>
      <div className="mb-1 flex min-h-[28px] flex-wrap items-center gap-x-3 rounded-md bg-black px-3 py-1 text-xs">
        {hv === null ? <span className="text-muted">Passe o mouse (ou toque) para ver a data, o preço e a fase.</span> : (
          <>
            <span className="text-muted">{br(new Date(hv).toISOString().slice(0, 10))}</span>
            <b style={{ color: "#facc15" }}>{hIdx >= 0 && price[hIdx] !== null ? usd(price[hIdx] as number) : hv > ms(asOf) ? "futuro: sem preço" : "—"}</b>
            <span className={hp?.kind === "bull" ? "text-up" : hp?.kind === "bear" ? "text-down" : "text-muted"}>{kindTxt(hp)}</span>
          </>
        )}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full select-none rounded-lg bg-black" style={{ cursor: "crosshair" }} role="img" aria-label="Preço do Bitcoin com fases de bull e bear e projeção por tempo"
        onPointerMove={(e) => setHv(idxAt(e.clientX, e.currentTarget))} onPointerDown={(e) => setHv(idxAt(e.clientX, e.currentTarget))} onPointerLeave={() => setHv(null)} onDoubleClick={() => setView(full)}>
        <defs>
          <clipPath id={`cp${uid}`}><rect x={L} y={T} width={W - L - R} height={H - T - B} /></clipPath>
          <pattern id={`hg${uid}`} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="7" stroke={`rgba(${GREEN},0.55)`} strokeWidth="2" /></pattern>
          <pattern id={`hr${uid}`} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="7" stroke={`rgba(${RED},0.55)`} strokeWidth="2" /></pattern>
        </defs>
        {yt.map((v) => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="#1f2937" /><text x={L - 5} y={y(v) + 3} textAnchor="end" fontSize="10" fill="#94a3b8">{v >= 1000 ? `${nbk(v)}` : v}</text></g>)}
        {xt.map((t) => <g key={t}><line x1={x(t)} x2={x(t)} y1={T} y2={H - B} stroke="#111827" /><text x={x(t)} y={H - 8} textAnchor="middle" fontSize="10" fill="#94a3b8">{new Date(t).getUTCFullYear()}</text></g>)}
        <g clipPath={`url(#cp${uid})`}>
          {phases.map((p, k) => {
            const xa = x(ms(p.from)), xb = x(ms(p.to)); if (xb <= L || xa >= W - R) return null;
            const col = p.kind === "bull" ? GREEN : RED, w = Math.max(0, xb - xa);
            return <g key={k}><rect x={xa} y={T} width={w} height={H - T - B} fill={`rgba(${col},${p.projected ? 0.08 : p.provisional ? 0.14 : 0.2})`} />{p.projected && <rect x={xa} y={T} width={w} height={H - T - B} fill={`url(#${p.kind === "bull" ? "hg" : "hr"}${uid})`} />}</g>;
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
        <span className="ml-3">área hachurada = projeção só por tempo (hipótese, não é previsão de preço) · preço em escala logarítmica · duplo clique volta ao início</span>
      </p>
    </FullscreenBox>
  );
}
const nbk = (v: number) => (v >= 1e6 ? `${v / 1e6}M` : v >= 1e3 ? `${v / 1e3}k` : String(v));
