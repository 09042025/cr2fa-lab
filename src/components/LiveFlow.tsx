"use client";
import FullscreenBox from "@/components/FullscreenBox";
import { useLiveFlow } from "./liveFlowStore";
import { BUCKETS, imbalance, blendFlow, liveFinal, type ServerScores } from "@/lib/live-flow";
import { TrendChart, TrendGauge } from "./TrendChart";
import { DataGrid, type GridRow } from "./DataGrid";
import { bandOf } from "@/lib/tendencia";

const nb = (v: number, d = 0) => v.toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d });
const usd = (v: number) => (v >= 1e9 ? `US$ ${nb(v / 1e9, 2)} bi` : v >= 1e6 ? `US$ ${nb(v / 1e6, 1)} mi` : `US$ ${nb(v / 1e3, 0)} mil`);
const tone = (s: number | null) => (s === null ? "text-muted" : s >= 60 ? "text-up" : s <= 40 ? "text-down" : "text-gold-soft");
const sigTone = (s: number | null) => (s === null ? "text-muted" : s > 0.15 ? "text-up" : s < -0.15 ? "text-down" : "text-muted");

function StatusDot({ status }: { status: string }) {
  return <span className="inline-flex items-center gap-1 text-[11px] text-muted"><span className={`h-2 w-2 rounded-full ${status === "ao vivo" ? "animate-pulse bg-up" : "bg-down"}`} />{status}</span>;
}

/** Painel ao vivo: negociação por tamanho de ordem, posicionamento dos maiores traders, prêmio Coinbase. */
export function LiveFlowPanel({ structural }: { structural: number | null }) {
  const s = useLiveFlow();
  const mins = s.since ? Math.max(0, Math.floor((Date.now() - s.since) / 60000)) : 0;
  const pillar = blendFlow(structural, s.score);
  return (
    <div className="mt-4 rounded-xl border border-line bg-panel-2 p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Ao vivo agora</h3>
        <StatusDot status={s.status} />
      </div>
      <p className="mb-2 text-[11px] text-muted">Negócios do Bitcoin na Binance (WebSocket), separados pelo tamanho da ordem. A bolsa não diz quem é o comprador: o tamanho é só um indicador. Acumula desde que você abriu a página ({mins} min); a janela completa é de 1 hora.</p>
      <DataGrid mCols={2} template="minmax(0,2.4fr) minmax(0,1fr) minmax(0,1fr) minmax(0,1fr) minmax(0,1fr)"
        cols={[{ label: "Perfil (tamanho da ordem)" }, { label: "Compras 1 h" }, { label: "Vendas 1 h" }, { label: "Saldo" }, { label: "Desequilíbrio" }]}
        rows={BUCKETS.map((b): GridRow => {
          const a = s.buckets?.[b.id], im = a ? imbalance(a) : null, net = a ? a.buy - a.sell : 0;
          return { key: b.id, cells: [<>{b.label} <span className="text-muted">({b.range})</span></>, a ? usd(a.buy) : "—", a ? usd(a.sell) : "—", a ? `${net >= 0 ? "+" : "−"}${usd(Math.abs(net))}` : "—", im === null ? "indisponível" : `${im > 0 ? "+" : ""}${nb(im * 100, 1)}%`], tone: ["", "", "", net === 0 ? "" : net > 0 ? "text-up" : "text-down", im === null ? "text-muted" : im > 0 ? "text-up" : "text-down"] };
        })} />
      <h4 className="mb-1 mt-3 text-xs font-semibold">Nota ao vivo (0 a 100) desde que a página abriu</h4>
      {s.history.length < 2 ? <p className="rounded-md bg-black p-3 text-[11px] text-muted">O gráfico aparece depois de alguns segundos de dados ao vivo.</p> : (
        <FullscreenBox><TrendChart live defaultDays={0} smoothWin={1} dates={s.history.map((h) => new Date(h.t).toISOString())} price={s.history.map((h) => h.price)} lines={[{ id: "live", label: "Nota ao vivo", color: "#f8fafc", width: 2.4, values: s.history.map((h) => h.score) }]} /></FullscreenBox>
      )}
      <p className="mt-1 text-[11px] text-muted">Acima de 60 = fluxo comprador; abaixo de 40 = fluxo vendedor; 50 = neutro. Um ponto a cada 10 segundos; use os botões de zoom e tela cheia como nos outros gráficos.</p>
      <h4 className="mb-1 mt-3 text-xs font-semibold">Indicadores ao vivo e como pontuam</h4>
      <DataGrid mCols={3} template="minmax(0,2.6fr) minmax(0,1fr) minmax(0,0.9fr) minmax(0,0.5fr) minmax(0,2.4fr)"
        cols={[{ label: "Indicador" }, { label: "Valor" }, { label: "Sinal" }, { label: "Peso" }, { label: "Regra", wide: true }]}
        rows={s.rows.map((r): GridRow => ({ key: r.id, cells: [r.label, r.value ?? "indisponível", r.weight === 0 ? "não pontua" : r.signal === null ? "—" : `${r.signal > 0 ? "+" : ""}${nb(r.signal, 2)}`, r.weight === 0 ? "—" : nb(r.weight, 1), r.rule], tone: ["", "", sigTone(r.signal)] }))} />
      <p className="mt-2 text-xs">Nota ao vivo: <b className={tone(s.score)}>{s.score === null ? "indisponível (aguardando dados)" : `${nb(s.score)} · ${bandOf(s.score)}`}</b>{s.score !== null && <span className="text-muted"> · cobertura {nb(s.coverage * 100)}%</span>} · Nota do pilar (70% estrutural diária + 30% ao vivo): <b className={tone(pillar)}>{pillar === null ? "—" : nb(pillar)}</b></p>
      <p className="mt-1 text-[11px] text-muted">Posicionamento dos futuros, financiamento e prêmio vêm da Binance Futuros e da Coinbase (APIs públicas, direto do seu navegador). Se alguma estiver bloqueada na sua rede, aparece "indisponível" e a nota usa só o que respondeu.</p>
    </div>
  );
}

/** Parte da conclusão do topo recalculada ao vivo (os 4 pilares, com o 4º atualizado): o medidor ou o texto com a nota. */
export function LiveHeadline({ scores, part }: { scores: ServerScores; part: "gauge" | "text" }) {
  const s = useLiveFlow();
  const r = liveFinal(scores, s.score);
  if (part === "gauge") return <TrendGauge score={r.score} band={r.band} />;
  return <p className="text-base"><b className={tone(r.score)}>{r.band ?? "indisponível"}</b>{r.score !== null && <span className="text-muted"> · nota {nb(r.score)} de 100</span>}<span className="ml-2 inline-flex items-center gap-1 text-[11px] text-muted"><span className={`h-2 w-2 rounded-full ${s.status === "ao vivo" ? "animate-pulse bg-up" : "bg-down"}`} />{s.status === "ao vivo" ? "atualiza ao vivo" : "ao vivo indisponível"}</span></p>;
}
