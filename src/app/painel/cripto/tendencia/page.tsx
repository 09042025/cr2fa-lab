import { Fragment } from "react";
import { requireUser } from "@/lib/auth";
import { loadTendencia, type PillarOut } from "@/lib/tendencia-load";
import { PILLAR_WEIGHTS, TENDENCIA_VERSION } from "@/lib/tendencia";
import { TrendChart, TrendGauge } from "@/components/TrendChart";
import { LiveFlowPanel, LiveHeadline } from "@/components/LiveFlow";
import type { FlowExtra } from "@/lib/tendencia-load";
import { DataStatus, Disclaimer, Locked, PageTitle } from "@/components/ui";

export const dynamic = "force-dynamic";

const PILLAR_SHORT: Record<string, string> = { chain: "On-chain", ta: "Análise técnica", etf: "ETFs", flow: "Participantes" };
const PILLAR_COLOR: Record<string, string> = { chain: "#38bdf8", ta: "#a78bfa", etf: "#22c55e", flow: "#f59e0b" };
const br = (iso: string) => iso.split("-").reverse().join("/");
const nb = (v: number, d = 0) => v.toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d });
const tone = (s: number | null) => (s === null ? "text-muted" : s >= 60 ? "text-up" : s <= 40 ? "text-down" : "text-gold-soft");
const sigText = (s: number | null) => (s === null ? "indisponível" : `${s > 0 ? "+" : ""}${nb(s, 2)}`);
const sigTone = (s: number | null) => (s === null ? "text-muted" : s > 0.15 ? "text-up" : s < -0.15 ? "text-down" : "text-muted");

function PillarSection({ id, p, intro, color, weight, children, noChart }: { id: string; p: PillarOut; intro: string; color: string; weight: number; children?: React.ReactNode; noChart?: boolean }) {
  const groups = [...new Set(p.vars.map((v) => v.group))];
  return (
    <section id={id} className="card mb-5 p-4">
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold">{p.title}</h2>
        <span className="text-xs text-muted">peso na nota final: {Math.round(weight * 100)}%</span>
      </div>
      <p className="mb-3 text-xs text-muted">{intro}</p>
      {!p.available ? (
        <>
          <p className="text-sm text-muted">A parte diária está indisponível agora ({p.reason ?? "fontes sem resposta"}). Nenhuma nota foi inventada; a parte ao vivo continua abaixo e entra na conclusão ao vivo.</p>
          {children}
        </>
      ) : (
        <>
          <div className="grid items-center gap-3 sm:grid-cols-[220px_1fr]">
            <TrendGauge score={p.score} band={p.band} size="sm" />
            <div className="text-sm">
              <p><b className={tone(p.score)}>{p.band}</b> · nota {p.score === null ? "—" : nb(p.score)} de 100</p>
              <p className="text-xs text-muted">Confiança dos dados: {p.confidence}% do peso das variáveis com dado. Última data: {p.lastDate ? br(p.lastDate) : "—"}.</p>
            </div>
          </div>
          {!noChart && <div className="mt-3"><TrendChart dates={p.chart.dates} price={p.chart.price} lines={[{ id: id, label: p.title, color, values: p.chart.score }]} defaultDays={id === "etf" ? 0 : 1095} smoothWin={id === "etf" ? 5 : 3} /></div>}
          <h3 className="mb-1 mt-4 text-sm font-semibold">Variáveis avaliadas</h3>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[620px] text-xs">
              <thead><tr className="text-left text-muted"><th className="py-1">Variável</th><th>Valor atual</th><th>Sinal (−1 a +1)</th><th>Peso</th><th>Regra</th></tr></thead>
              <tbody>
                {groups.map((g) => (
                  <Fragment key={g}>
                    <tr><td colSpan={5} className="pt-3 text-[11px] font-semibold uppercase tracking-wide text-gold-soft">{g}</td></tr>
                    {p.vars.filter((v) => v.group === g).map((v) => (
                      <tr key={v.id} className="border-t border-line align-top">
                        <td className="py-1">{v.label}</td>
                        <td>{v.value ?? "indisponível"}</td>
                        <td className={sigTone(v.signal)}>{v.weight === 0 ? "não pontua" : sigText(v.signal)}</td>
                        <td>{v.weight === 0 ? "—" : nb(v.weight, 2)}</td>
                        <td className="text-muted">{v.rule}</td>
                      </tr>
                    ))}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
          {p.notEvaluated.length > 0 && (
            <>
              <h3 className="mb-1 mt-4 text-sm font-semibold">Não avaliado (e por quê)</h3>
              <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted">{p.notEvaluated.map((n) => <li key={n.label}><b>{n.label}</b>: {n.why}</li>)}</ul>
            </>
          )}
          {children}
        </>
      )}
    </section>
  );
}

const pc = (v: number | null) => (v === null ? "indisponível" : `${v > 0 ? "+" : ""}${nb(v * 100, 1)}%`);
const chTone = (v: number | null) => (v === null ? "text-muted" : v > 0 ? "text-up" : v < 0 ? "text-down" : "text-muted");
const usdBi = (v: number | null) => (v === null ? "indisponível" : v >= 1e9 ? `US$ ${nb(v / 1e9, 2)} bi` : `US$ ${nb(v / 1e6, 1)} mi`);

function WhoIsWho({ x }: { x: FlowExtra }) {
  return (
    <>
      {x.diag.length > 0 && (
        <div className="mt-3 rounded-lg border border-gold/40 p-2 text-[11px] text-muted">
          <p className="font-semibold text-gold-soft">Fontes que não responderam (diagnóstico)</p>
          <ul className="list-disc pl-5">{x.diag.map((t) => <li key={t}>{t}</li>)}</ul>
        </div>
      )}
      <h3 className="mb-1 mt-4 text-sm font-semibold">Quem tem os bitcoins (por faixa de saldo)</h3>
      {x.cohorts.length === 0 ? <p className="text-xs text-muted">Faixas de saldo indisponíveis agora (a fonte não respondeu ou não oferece a métrica no plano gratuito).</p> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-xs">
            <thead><tr className="text-left text-muted"><th className="py-1">Grupo</th><th>Faixa</th><th>BTC</th><th>% do supply</th><th>30 dias</th><th>90 dias</th></tr></thead>
            <tbody>{x.cohorts.map((c) => (
              <tr key={c.id} className="border-t border-line"><td className="py-1">{c.label}</td><td className="text-muted">{c.range}</td><td>{c.btc === null ? "indisponível" : nb(c.btc)}</td><td>{c.pctSupply === null ? "indisponível" : `${nb(c.pctSupply * 100, 1)}%`}</td><td className={chTone(c.ch30)}>{pc(c.ch30)}</td><td className={chTone(c.ch90)}>{pc(c.ch90)}</td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
      <p className="mt-1 text-[11px] text-muted">Saldo no endereço, não identidade: a faixa de baleias inclui corretoras, custodiantes de ETFs e tesourarias. Saldo nas corretoras: <b>{x.exchangeBtc === null ? "indisponível" : `${nb(x.exchangeBtc)} BTC`}</b> · Stablecoins em circulação: <b>{usdBi(x.stableUsd)}</b>{x.dominance !== null && <> · Dominância do BTC: <b>{nb(x.dominance, 1)}%</b></>}.</p>
      <h3 className="mb-1 mt-4 text-sm font-semibold">Tesourarias de empresas públicas</h3>
      {!x.treasuries ? <p className="text-xs text-muted">Lista indisponível agora (a CoinGecko não respondeu). Nada foi estimado.</p> : (
        <>
          <p className="mb-1 text-[11px] text-muted">Total: {x.treasuries.totalBtc === null ? "indisponível" : `${nb(x.treasuries.totalBtc)} BTC`} · {usdBi(x.treasuries.totalUsd)}. Fonte: CoinGecko, recalculado a cada 6 horas; o preço médio muda quando a empresa divulga novas compras. Preço médio = custo total de compra ÷ BTC. Não pontua; sem histórico diário.</p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-xs">
              <thead><tr className="text-left text-muted"><th className="py-1">Empresa</th><th>País</th><th>BTC</th><th>Valor</th><th>Preço médio de compra</th><th>Lucro/prejuízo</th><th>% do supply</th></tr></thead>
              <tbody>{x.treasuries.companies.slice(0, 12).map((c) => (
                <tr key={c.name} className="border-t border-line"><td className="py-1">{c.name}{c.symbol ? <span className="text-muted"> ({c.symbol})</span> : null}</td><td className="text-muted">{c.country ?? "—"}</td><td>{nb(c.btc)}</td><td>{usdBi(c.valueUsd)}</td><td>{c.avgPrice === null ? "indisponível" : `US$ ${nb(c.avgPrice)}`}</td><td className={chTone(c.pnlPct)}>{pc(c.pnlPct)}</td><td>{c.pctSupply === null ? "—" : `${nb(c.pctSupply, 2)}%`}</td></tr>
              ))}</tbody>
            </table>
          </div>
        </>
      )}
      <p className="mt-2 text-[11px] text-muted">Emissores de ETF (BlackRock, Fidelity, Grayscale etc.) aparecem fundo a fundo no pilar ETFs, com o fluxo diário de cada um.</p>
    </>
  );
}

export default async function TendenciaPage() {
  const user = await requireUser();
  const isPro = user.plan === "pro";
  const head = (
    <>
      <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-gold-soft">NIZA INVEST RESEARCH</p>
      <PageTitle title="Tendência Consolidada" subtitle="Quatro diagnósticos do Bitcoin em uma só leitura: on-chain, análise técnica, ETFs e quem está comprando e vendendo (ao vivo). Cada um mostra as variáveis avaliadas; no fim, a síntese." />
    </>
  );
  if (!isPro) return <>{head}<Locked feature="Tendência Consolidada" text="Síntese on-chain + análise técnica + ETFs + participantes ao vivo, com gráficos e todas as variáveis avaliadas, no plano Premium." /></>;

  const t = await loadTendencia();
  if (!t.data) return <>{head}<DataStatus result={t} source="Coin Metrics e Farside" /><p className="card p-4 text-sm text-muted">Sem dados suficientes agora. Nada é simulado: assim que as fontes responderem, a página volta sozinha.</p></>;
  const d = t.data, f = d.final;
  const pills = [d.pillars.chain, d.pillars.ta, d.pillars.etf, d.pillars.flow];
  const first = d.pillars.etf.chart.dates;
  const liveScores = { chain: d.pillars.chain.score, ta: d.pillars.ta.score, etf: d.pillars.etf.score, flowStructural: d.pillars.flow.score };

  return (
    <>
      {head}
      <div className="mb-3 flex flex-wrap gap-2 text-[11px]">
        <span className="rounded-full border border-line px-3 py-1 text-muted">Versão {TENDENCIA_VERSION}</span>
        <span className="rounded-full border border-gold/40 px-3 py-1 text-gold-soft">Síntese por regras, não validada por backtest</span>
      </div>
      <DataStatus result={t} source="Coin Metrics (on-chain, preço e faixas de saldo), BGeometrics (detentores), Farside (ETFs), DefiLlama e CoinGecko; ao vivo: Binance e Coinbase" />

      {/* Conclusão final */}
      <section className="card mb-5 p-4">
        <h2 className="mb-1 font-semibold">Conclusão: os quatro juntos</h2>
        <div className="grid items-center gap-x-6 gap-y-3 sm:grid-cols-[280px_1fr]">
          <div className="mx-auto w-full max-w-[280px]"><LiveHeadline part="gauge" scores={liveScores} /></div>
          <div className="space-y-1.5 text-sm">
            <LiveHeadline part="text" scores={liveScores} />
            <p className="text-muted">{f.note}</p>
            {f.confidence !== null && <p className="text-xs text-muted">Confiança da síntese: {f.confidence}% (cobertura de dados ponderada pelos pesos).</p>}
          </div>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {pills.map((p) => (
            <a key={p.id} href={`#${p.id}`} className="flex min-h-[132px] flex-col items-center justify-between rounded-lg border border-line border-t-2 bg-panel-2 px-2 py-3 text-center" style={{ borderTopColor: PILLAR_COLOR[p.id] }}>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">{PILLAR_SHORT[p.id]}</p>
              <p className={`text-3xl font-semibold leading-none ${tone(p.score)}`}>{p.score === null ? "—" : nb(p.score)}</p>
              <div>
                <p className="text-xs text-white">{p.band ?? "indisponível"}</p>
                <p className="text-[10px] text-muted">peso {Math.round(PILLAR_WEIGHTS[p.id] * 100)}%</p>
              </div>
            </a>
          ))}
        </div>
        <div className="mt-4">
          <h3 className="mb-1 text-sm font-semibold">Os quatro pilares e a síntese desde o início dos ETFs</h3>
          <TrendChart dates={f.dates} price={f.price} defaultDays={0} smoothWin={7} thin lines={[
            { id: "total", label: "Tendência Consolidada", color: "#f8fafc", values: f.series.total, width: 2.6 },
            { id: "chain", label: "On-chain", color: "#38bdf8", values: f.series.chain, width: 1.6 },
            { id: "ta", label: "Análise técnica", color: "#a78bfa", values: f.series.ta },
            { id: "etf", label: "ETFs", color: "#22c55e", values: f.series.etf },
            { id: "flow", label: "Participantes", color: "#f59e0b", values: f.series.flow },
          ]} />
          <p className="mt-2 text-[11px] text-muted">Período dos pregões dos ETFs ({first.length ? br(first[0]) : "—"} em diante). Em cada data, on-chain e análise técnica usam o último valor conhecido até ela. Faixas: 0–20 baixa forte · 20–40 baixa · 40–60 neutra · 60–80 alta · 80–100 alta forte.</p>
        </div>
      </section>

      <PillarSection id="chain" p={d.pillars.chain} color="#38bdf8" weight={PILLAR_WEIGHTS.chain} intro="Valuation do ciclo, detentores de curto e longo prazo, modelos de preço e saúde da rede de mineração. Nota alta = valuation e rede favoráveis; nota baixa = sinais de risco de ciclo." />
      <PillarSection id="ta" p={d.pillars.ta} color="#a78bfa" weight={PILLAR_WEIGHTS.ta} intro="Tendência, momentum e sobrecompra/sobrevenda calculados só com o fechamento diário do Bitcoin (diário, semanal e mensal). Indicadores que exigem máxima, mínima ou volume não são avaliados." />
      <PillarSection id="etf" p={d.pillars.etf} color="#22c55e" weight={PILLAR_WEIGHTS.etf} intro="Conclusão do ECCI: fluxo dos ETFs spot dos EUA, estrutura dos fundos e relação entre preço e fluxo. Nota alta = entrada de capital consistente; nota baixa = saída consistente." />

      <PillarSection id="flow" noChart p={d.pillars.flow} color="#f59e0b" weight={PILLAR_WEIGHTS.flow} intro="Quem compra e quem vende: saldo por faixa de carteira (baleias, tubarões, médios, varejo), saldo nas corretoras e rotação de capital via stablecoins. A parte diária vem das fontes abaixo; a parte ao vivo (ordens por tamanho, maiores traders, prêmio Coinbase) mistura 30% da nota, em tempo real.">
        {d.flowExtra && <WhoIsWho x={d.flowExtra} />}
        <LiveFlowPanel structural={d.pillars.flow.score} />
      </PillarSection>

      <details className="card mb-5 p-4 text-xs text-muted">
        <summary className="cursor-pointer text-sm font-semibold text-white">Metodologia e limites</summary>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>Cada variável vira um sinal de −1 (baixa) a +1 (alta) por regra fixa e visível na tabela. A nota do pilar é a média ponderada dos sinais disponíveis, convertida para 0–100 (50 = neutro). Variável sem dado sai da conta e reduz a confiança; nunca vira zero.</li>
          <li>Pesos da síntese: on-chain {PILLAR_WEIGHTS.chain * 100}%, análise técnica {PILLAR_WEIGHTS.ta * 100}%, ETFs {PILLAR_WEIGHTS.etf * 100}%, participantes e rotação de capital {PILLAR_WEIGHTS.flow * 100}%. São hipóteses iniciais, não calibradas.</li>
          <li>Os pilares medem coisas diferentes: valuation (on-chain) pode estar favorável enquanto a tendência (análise técnica) está de queda. Quando divergem, a nota final fica perto de 50 e o aviso de divergência aparece; leia cada pilar.</li>
          <li>Sem olhar o futuro: cada nota só usa dados conhecidos até a data; semanas e meses só entram depois de encerrados. Limiares e faixas não foram otimizados nem validados por backtest.</li>
          <li>Participantes: não há nomes de carteiras por endereço (base paga); o ao vivo só existe com a página aberta e usa o tamanho da ordem como indicador, não a identidade. Fontes gratuitas: o preço vem só com fechamento diário (sem máxima, mínima e volume). Dados de detentores de curto e longo prazo cobrem só os últimos 4 anos.</li>
        </ul>
      </details>
      <Disclaimer />
    </>
  );
}
