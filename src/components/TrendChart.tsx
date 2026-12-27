"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { corrWinner as calcWinner } from "@/lib/trend-corr";

export interface TLine { id: string; label: string; color: string; values: (number | null)[]; width?: number }
const BANDS: [number, number, string][] = [[0, 20, "rgba(239,68,68,0.14)"], [20, 40, "rgba(245,158,11,0.08)"], [40, 60, "rgba(148,163,184,0.04)"], [60, 80, "rgba(132,204,22,0.08)"], [80, 100, "rgba(34,197,94,0.14)"]];
const br = (iso: string) => iso.split("-").reverse().join("/");
const PERIODS: [string, number][] = [["6 meses", 183], ["1 ano", 365], ["3 anos", 1095], ["Tudo", 0]];
const YELLOW = "#facc15";
const usd = (v: number) => `US$ ${v.toLocaleString("pt-BR", { maximumFractionDigits: 0 })}`;

/** Média móvel exponencial; só para leitura visual, os números do painel continuam brutos. */
function ema(v: (number | null)[], win: number): (number | null)[] {
  const a = 2 / (win + 1);
  let prev: number | null = null;
  return v.map((x) => { if (x === null || x === undefined) return null; prev = prev === null ? x : prev + a * (x - prev); return prev; });
}

/** Gráfico de notas de 0 a 100 (50 = neutro), fundo preto, com zoom, arrastar, tela cheia e o preço do Bitcoin (log) em amarelo. */
export function TrendChart({ dates, lines: rawLines, price, defaultDays = 365, smoothWin = 5, thin = false, live = false, corrWinner = false, phases }: { dates: string[]; lines: TLine[]; price?: (number | null)[]; defaultDays?: number; smoothWin?: number; thin?: boolean; live?: boolean; corrWinner?: boolean; phases?: { kind: "bull" | "bear"; from: string; to: string; provisional?: boolean }[] }) {
  const N = dates.length;
  const startFor = (days: number) => {
    if (!days || !N) return 0;
    const lim = new Date(Date.parse(`${dates[N - 1]}T00:00:00Z`) - days * 86400000).toISOString().slice(0, 10);
    const k = dates.findIndex((d) => d >= lim); return k < 0 ? 0 : k;
  };
  const [view, setView] = useState<[number, number]>([startFor(defaultDays), N - 1]);
  // live: os pontos crescem com o tempo; enquanto o usuário não der zoom, a janela acompanha tudo
  const lab = (i: number) => (live ? new Date(dates[i]).toLocaleTimeString("pt-BR") : br(dates[i]));
  const tick = (i: number) => (live ? new Date(dates[i]).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : br(dates[i]).slice(3));
  const [days, setDays] = useState(defaultDays);
  const [smooth, setSmooth] = useState(true);
  const [hover, setHover] = useState<number | null>(null);
  const [off, setOff] = useState<Record<string, boolean>>({});
  const [full, setFull] = useState(false);
  const box = useRef<HTMLDivElement>(null), svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<{ x: number; v: [number, number] } | null>(null);
  const pinch = useRef<{ d: number; v: [number, number]; c: number } | null>(null);
  // 1 dedo: arrastar rápido para os lados move o gráfico; segurar parado e deslizar mostra os valores (cursor)
  const tpan = useRef<{ x: number; t: number; v: [number, number]; mode: "wait" | "pan" | "cursor" } | null>(null);
  const lines = useMemo(() => (smooth && smoothWin > 1 ? rawLines.map((l) => ({ ...l, values: ema(l.values, smoothWin) })) : rawLines), [rawLines, smooth, smoothWin]);
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 640, h: 300 });
  useEffect(() => {
    if (!full) { setSize({ w: 640, h: 300 }); return; }
    const m = () => { const r = box.current?.getBoundingClientRect(); if (r) setSize({ w: Math.max(320, r.width), h: Math.max(220, r.height) }); };
    m(); window.addEventListener("resize", m); return () => window.removeEventListener("resize", m);
  }, [full]);
  useEffect(() => {
    if (!full) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") setFull(false); };
    window.addEventListener("keydown", k); const o = document.body.style.overflow; document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", k); document.body.style.overflow = o; };
  }, [full]);

  // Celular: ouvintes nativos NÃO passivos, para o navegador não roubar o gesto (zoom da página, rolagem, menu de segurar).
  // Assim, segurar o dedo mostra os valores e um segundo dedo faz o zoom em pinça sem soltar. Toque duplo volta ao início.
  const resetRef = useRef<() => void>(() => {});
  const lastTap = useRef(0);
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const stop = (e: Event) => { if (e.cancelable) e.preventDefault(); };
    const start = (e: TouchEvent) => {
      stop(e);
      if (e.touches.length === 1) { const t = Date.now(); if (t - lastTap.current < 300) resetRef.current(); lastTap.current = t; }
    };
    const end = (e: TouchEvent) => { stop(e); if (e.touches.length < 2) pinch.current = null; if (e.touches.length === 0) tpan.current = null; };
    const gest = (e: Event) => stop(e); // Safari/iOS: impede o zoom da página inteira
    el.addEventListener("touchstart", start, { passive: false });
    el.addEventListener("touchmove", stop, { passive: false });
    el.addEventListener("touchend", end, { passive: false });
    el.addEventListener("touchcancel", () => { pinch.current = null; tpan.current = null; });
    for (const g of ["gesturestart", "gesturechange", "gestureend"]) el.addEventListener(g, gest, { passive: false } as AddEventListenerOptions);
    return () => {
      el.removeEventListener("touchstart", start); el.removeEventListener("touchmove", stop); el.removeEventListener("touchend", end);
      for (const g of ["gesturestart", "gesturechange", "gestureend"]) el.removeEventListener(g, gest);
    };
  }, [full, N]);

  const [a, b] = days === -1 ? view : [startFor(days), N - 1];
  if (N < 2 || b - a < 1) return <p className="text-sm text-muted">Histórico insuficiente para o gráfico.</p>;
  const { w: W, h: H } = size, L = 30, R = 8, T = 10, B = 22;
  const x = (i: number) => L + ((i - a) / (b - a)) * (W - L - R);
  const y = (v: number) => T + (1 - v / 100) * (H - T - B);
  const pr = price ?? [];
  const pv = pr.slice(a, b + 1).filter((v): v is number => v !== null && v > 0);
  const pmin = Math.min(...pv), pmax = Math.max(...pv);
  const py = (v: number) => T + (1 - (Math.log(v) - Math.log(pmin)) / Math.max(1e-9, Math.log(pmax) - Math.log(pmin))) * (H - T - B);
  const path = (vals: (number | null)[], f: (v: number) => number) => { let d = "", pen = false; for (let i = a; i <= b; i++) { const v = vals[i]; if (v === null || v === undefined) { pen = false; continue; } d += `${pen ? "L" : "M"}${x(i).toFixed(1)} ${f(v).toFixed(1)}`; pen = true; } return d; };
  const ticks = [0, 20, 40, 50, 60, 80, 100];
  const xt = [0, 0.25, 0.5, 0.75, 1].map((f) => a + Math.round(f * (b - a)));

  const clampView = (s: number, e: number): [number, number] => { const span = Math.max(10, Math.min(N - 1, e - s)); let s2 = Math.max(0, Math.min(N - 1 - span, s)); return [Math.round(s2), Math.round(s2 + span)]; };
  const zoom = (f: number, center = (a + b) / 2) => { const span = (b - a) * f; const ratio = (center - a) / (b - a); setView(clampView(center - span * ratio, center + span * (1 - ratio))); setDays(-1); };
  const idxAt = (clientX: number) => { const r = svgRef.current!.getBoundingClientRect(); const px = ((clientX - r.left) / r.width) * W; return Math.max(a, Math.min(b, Math.round(a + ((px - L) / (W - L - R)) * (b - a)))); };
  const setPeriod = (d: number) => { setDays(d); setView([startFor(d), N - 1]); };
  resetRef.current = () => setPeriod(0);

  // mouse: arrastar para mover, roda para zoom
  const onPD = (e: React.PointerEvent<SVGSVGElement>) => { if (e.pointerType === "touch") return; drag.current = { x: e.clientX, v: [a, b] }; (e.target as Element).setPointerCapture?.(e.pointerId); };
  const onPM = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.pointerType === "touch") return;
    setHover(idxAt(e.clientX));
    if (drag.current) { const r = svgRef.current!.getBoundingClientRect(); const per = (b - a) / (r.width * ((W - L - R) / W)); const dx = (e.clientX - drag.current.x) * per; setView(clampView(drag.current.v[0] - dx, drag.current.v[1] - dx)); setDays(-1); }
  };
  const onPU = () => { drag.current = null; };
  const onWheel = (e: React.WheelEvent<SVGSVGElement>) => { zoom(e.deltaY > 0 ? 1.2 : 0.8, idxAt(e.clientX)); };
  // toque: 1 dedo arrasta (move o gráfico) ou, se segurar antes, mostra os valores; 2 dedos fazem pinça (zoom)
  const td = (t: React.TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  const onTS = (e: React.TouchEvent) => { if (e.touches.length === 2) { pinch.current = { d: td(e.touches), v: [a, b], c: idxAt((e.touches[0].clientX + e.touches[1].clientX) / 2) }; tpan.current = null; } else if (e.touches.length === 1) { tpan.current = { x: e.touches[0].clientX, t: Date.now(), v: [a, b], mode: "wait" }; setHover(idxAt(e.touches[0].clientX)); } };
  const onTM = (e: React.TouchEvent) => {
    if (e.touches.length === 2 && pinch.current) { const f = pinch.current.d / Math.max(1, td(e.touches)); const [s0, e0] = pinch.current.v; const c = pinch.current.c, ratio = (c - s0) / (e0 - s0), span = (e0 - s0) * f; setView(clampView(c - span * ratio, c + span * (1 - ratio))); setDays(-1); }
    else if (e.touches.length === 1) {
      const tp = tpan.current, x = e.touches[0].clientX;
      if (!tp) { setHover(idxAt(x)); return; }
      if (tp.mode === "wait") tp.mode = Math.abs(x - tp.x) > 8 && Date.now() - tp.t < 350 ? "pan" : Date.now() - tp.t >= 350 ? "cursor" : "wait";
      if (tp.mode === "pan") {
        const r = svgRef.current!.getBoundingClientRect(); const per = (tp.v[1] - tp.v[0]) / (r.width * ((W - L - R) / W));
        const dx = (x - tp.x) * per; setHover(null); setView(clampView(tp.v[0] - dx, tp.v[1] - dx)); setDays(-1);
      } else setHover(idxAt(x));
    }
  };
  const onTE = (e: React.TouchEvent) => { if (e.touches.length < 2) pinch.current = null; if (e.touches.length === 0) tpan.current = null; };

  const hv = hover ?? b;
  const pHv = pr[hv] ?? null;
  // vencedor de correlação: pilar (sem a síntese) mais correlacionado com o log do preço na janela visível; muda com o período escolhido
  const win = corrWinner && price ? calcWinner(rawLines.filter((l) => l.id !== "total" && !off[l.id]), pr, a, b) : null;
  const content = (
    <div className={full ? "flex h-full flex-col" : ""}>
      <div className="mb-2 flex flex-wrap items-center gap-1.5 text-xs">
        {!live && PERIODS.map(([l, d]) => <button key={l} type="button" onClick={() => setPeriod(d)} className={`btn ${days === d ? "btn-gold" : "btn-ghost"} !px-2.5 !py-1`}>{l}</button>)}
        <button type="button" onClick={() => zoom(0.6)} className="btn btn-ghost !px-2.5 !py-1" aria-label="Aproximar">Zoom +</button>
        <button type="button" onClick={() => zoom(1.6)} className="btn btn-ghost !px-2.5 !py-1" aria-label="Afastar">Zoom −</button>
        <button type="button" onClick={() => setFull((v) => !v)} className="btn btn-ghost !px-2.5 !py-1">{full ? "Sair da tela cheia" : "Tela cheia"}</button>
        {smoothWin > 1 && <button type="button" onClick={() => setSmooth((v) => !v)} aria-pressed={smooth} className={`btn ${smooth ? "btn-gold" : "btn-ghost"} !px-2.5 !py-1`} title="Suaviza as linhas para ler a tendência; o valor mostrado continua bruto">{smooth ? "Suavizado" : "Bruto"}</button>}
      </div>
      <div className="mb-1 flex flex-wrap items-baseline gap-x-4 gap-y-0.5 rounded-md bg-black px-2 py-1 text-xs">
        <span className="text-muted">{lab(hv)}</span>
        <span style={{ color: YELLOW }} className="font-extrabold">Preço do BTC: {pHv ? usd(pHv) : "indisponível"}</span>
        {lines.map((l) => { const raw = rawLines.find((r) => r.id === l.id)?.values[hv]; return <span key={l.id} className={off[l.id] ? "opacity-40" : ""}><span className="mr-1 inline-block h-2 w-2 rounded-full" style={{ background: l.color }} />{l.label}: <b>{raw === null || raw === undefined ? "—" : Math.round(raw)}</b></span>; })}
        {corrWinner && <span className="font-semibold" title="Correlação (Pearson) entre a nota de cada pilar e o preço do BTC (log) dentro do período visível. Descritiva: não prova causalidade."><span className="text-muted">Maior correlação com o preço:</span> {win ? <span style={{ color: win.color }}>{win.label} ({win.r >= 0 ? "+" : "−"}{Math.abs(win.r).toFixed(2).replace(".", ",")})</span> : <span className="text-muted">indisponível</span>}</span>}
      </div>
      <div ref={full ? box : undefined} className={full ? "relative min-h-0 flex-1" : ""}>
        <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} className={`select-none bg-black ${full ? "absolute inset-0 h-full w-full" : "w-full"}`} style={{ touchAction: "none", cursor: "crosshair", WebkitUserSelect: "none", WebkitTouchCallout: "none" } as React.CSSProperties} role="img" aria-label="Gráfico das notas de tendência de 0 a 100"
          onPointerDown={onPD} onPointerMove={onPM} onPointerUp={onPU} onPointerLeave={(e) => { if (e.pointerType === "touch") return; drag.current = null; setHover(null); }} onWheel={onWheel} onTouchStart={onTS} onTouchMove={onTM} onTouchEnd={onTE} onDoubleClick={() => setPeriod(0)}>
          <rect x="0" y="0" width={W} height={H} fill="#000" />
          {(phases ?? []).map((ph, k) => {
            let i0 = dates.findIndex((d) => d >= ph.from); if (i0 < 0) return null;
            let i1 = N - 1; for (let i = N - 1; i >= 0; i--) if (dates[i] <= ph.to) { i1 = i; break; }
            if (i1 < a || i0 > b || i1 <= i0) return null;
            const xa = x(Math.max(i0, a)), xb = x(Math.min(i1, b));
            return <rect key={`ph${k}`} x={xa} y={T} width={Math.max(0, xb - xa)} height={H - T - B} fill={ph.kind === "bull" ? "rgba(34,197,94,0.16)" : "rgba(239,68,68,0.16)"} />;
          })}
          {BANDS.map(([lo, hi, c]) => <rect key={lo} x={L} y={y(hi)} width={W - L - R} height={y(lo) - y(hi)} fill={c} />)}
          {ticks.map((t) => <g key={t}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke={t === 50 ? "rgba(248,250,252,0.4)" : "rgba(148,163,184,0.15)"} strokeDasharray={t === 50 ? "4 3" : undefined} /><text x={L - 4} y={y(t) + 3} textAnchor="end" fontSize="9" fill="#94a3b8">{t}</text></g>)}
          {xt.map((i, k) => <text key={`${i}-${k}`} x={x(i)} y={H - 6} textAnchor={k === 0 ? "start" : k === xt.length - 1 ? "end" : "middle"} fontSize="9" fill="#94a3b8">{tick(i)}</text>)}
          {pv.length > 1 && !off.price && <path d={path(pr, py)} fill="none" stroke={YELLOW} strokeWidth="2.2" strokeLinejoin="round" />}
          {lines.filter((l) => !off[l.id]).map((l) => <path key={l.id} d={path(l.values, y)} fill="none" stroke={l.color} strokeWidth={thin ? (l.width ? l.width * 0.7 : 1.1) : (l.width ?? 1.6)} strokeOpacity={l.width && l.width > 2 ? 1 : 0.9} strokeLinejoin="round" />)}
          {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} stroke="rgba(248,250,252,0.45)" />}
        </svg>
      </div>
      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs">
        <button type="button" onClick={() => setOff((o) => ({ ...o, price: !o.price }))} className={off.price ? "opacity-40" : ""}><span className="mr-1 inline-block h-2 w-3 rounded-sm" style={{ background: YELLOW }} /><b style={{ color: YELLOW }}>Preço do BTC (escala log)</b></button>
        {lines.map((l) => (
          <button key={l.id} type="button" onClick={() => setOff((o) => ({ ...o, [l.id]: !o[l.id] }))} className={off[l.id] ? "opacity-40" : ""}>
            <span className="mr-1 inline-block h-2 w-2 rounded-full" style={{ background: l.color }} />{l.label}
          </button>
        ))}
        {phases && phases.length > 0 && <span><span className="mr-1 inline-block h-2 w-3 rounded-sm" style={{ background: "rgba(34,197,94,0.5)" }} />bull <span className="mx-1 inline-block h-2 w-3 rounded-sm" style={{ background: "rgba(239,68,68,0.5)" }} />bear (fases em retrospecto; o ciclo atual é provisório)</span>}
        <span className="text-muted">Arraste para mover · roda do mouse ou pinça para zoom · duplo clique volta ao início</span>
      </div>
    </div>
  );
  return full ? <div className="fixed inset-0 z-50 bg-black p-3" style={{ paddingTop: "max(12px, env(safe-area-inset-top))", paddingBottom: "max(12px, env(safe-area-inset-bottom))" }}>{content}</div> : content;
}


/** Medidor 0–100 de tendência: vermelho (baixa forte) a verde (alta forte). */
export function TrendGauge({ score, band, size = "lg" }: { score: number | null; band: string | null; size?: "lg" | "sm" }) {
  const cx = 150, cy = 130, r = 110;
  const pt = (sc: number, rr = r) => { const a = Math.PI * (1 - sc / 100); return [cx + rr * Math.cos(a), cy - rr * Math.sin(a)]; };
  const seg = (a: number, b: number, color: string) => { const [x1, y1] = pt(a), [x2, y2] = pt(b); return <path key={a} d={`M${x1} ${y1} A${r} ${r} 0 0 1 ${x2} ${y2}`} stroke={color} strokeWidth="16" fill="none" />; };
  const [nx, ny] = score === null ? [cx, cy] : pt(score, r - 8);
  return (
    <svg viewBox="0 0 300 200" className={`mx-auto w-full ${size === "lg" ? "max-w-sm" : "max-w-[220px]"}`} role="img" aria-label={score === null ? "Indisponível" : `Nota ${Math.round(score)} de 100, ${band}`}>
      {seg(0, 20, "#ef4444")}{seg(20, 40, "#f59e0b")}{seg(40, 60, "#9fb0d8")}{seg(60, 80, "#84cc16")}{seg(80, 100, "#22c55e")}
      {score !== null && <><line x1={cx} y1={cy} x2={nx} y2={ny} stroke="#f8fafc" strokeWidth="3" strokeLinecap="round" /><circle cx={cx} cy={cy} r="6" fill="#f8fafc" /></>}
      <text x={cx} y={cy + 44} textAnchor="middle" fontSize="38" fontWeight="700" fill="#f8fafc">{score === null ? "—" : Math.round(score)}</text>
      <text x={cx} y={cy + 64} textAnchor="middle" fontSize="13" fill="#d4af37">{band ?? "indisponível"}</text>
    </svg>
  );
}
