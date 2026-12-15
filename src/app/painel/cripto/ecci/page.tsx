import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { loadEcci } from "@/lib/ecci";
import { MIN_SAMPLE } from "@/lib/ecci-study";
import { ECCI_VERSION, WINDOWS, Z_WINDOWS, WEEKDAYS, REGIME_LABEL, type Regime } from "@/lib/ecci-calc";
import { EVENT_TYPES, EVENT_TIME, eventType, pointDates, nyToBrt } from "@/lib/ecci-events";
import { EcciChart } from "@/components/EcciChart";
import { LiveBtcStat } from "@/components/LiveBtcStat";
import { LiveMarketCapStat, EtfVsCapStat } from "@/components/LiveMarketCap";
import { Gauge, Heatmap, Stat, miFmt } from "@/components/EcciParts";
import { DataStatus, Disclaimer, Locked, PageTitle } from "@/components/ui";

export const dynamic = "force-dynamic";

const nb = (v: number | null, d = 2) => (v === null ? "indisponível" : v.toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d }));
const br = (iso: string) => iso.split("-").reverse().join("/");
const tone = (v: number | null) => (v === null ? "muted" : v < 0 ? "down" : "up") as "up" | "down" | "muted";
const MONTHS = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];

export default async function EcciPage({ searchParams }: { searchParams: Promise<{ m?: string; ev?: string; cal?: string }> }) {
  const user = await requireUser();
  const isPro = user.plan === "pro";
  const sp = await searchParams;
  const metric = sp.m === "median" ? "median" : sp.m === "pos" ? "pos" : "mean";
  const d = await loadEcci();

  const head = (
    <>
      <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-gold-soft">NIZA INVEST RESEARCH</p>
      <PageTitle title="ECCI — ETF Capital Cycle Index" subtitle="Bitcoin Institutional Capital Intelligence: o comportamento do capital dos ETFs spot de Bitcoin dos EUA, estudado com a lógica dos indicadores on-chain." />
    </>
  );

  if (!d.ready) {
    return (
      <>
        {head}
        <DataStatus result={d.etf} source="Farside Investors (fluxos dos ETFs)" />
        <p className="card p-4 text-sm text-muted">Não há dados suficientes para calcular o ECCI agora. Nada é simulado: assim que a fonte responder, o painel volta sozinho.</p>
        {d.diag && <p className="mt-2 text-[11px] text-muted">Diagnóstico: a fonte devolveu {d.diag.rows} linhas ({d.diag.withTotal} com total, {d.diag.funds} fundos), de {d.diag.first ?? "—"} a {d.diag.last ?? "—"}; {d.diag.days} pregões usáveis desde 11/01/2024 (mínimo 30); preço do Bitcoin {d.diag.chainOk ? "disponível" : "indisponível"}.</p>}
      </>
    );
  }
  const s = d.summary;
  const today = new Date().toISOString().slice(0, 10);
  const evId = EVENT_TYPES.some((e) => e.id === sp.ev) ? (sp.ev as string) : "fomc";
  const ev = eventType(evId);
  const study = d.studies.find((x) => x.id === evId) ?? null;
  const calMonth = /^\d{4}-(0[1-9]|1[0-2])$/.test(sp.cal ?? "") ? (sp.cal as string) : today.slice(0, 7);
  const cy = +calMonth.slice(0, 4), cm = +calMonth.slice(5);
  const shiftMonth = (ym: string, k: number) => { const t = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5) - 1 + k, 1)); return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}`; };
  const byDate = new Map<string, string[]>();
  for (const e of EVENT_TYPES.filter((x) => x.kind === "point")) for (const dt of pointDates(e.id, cy - 1, cy + 1)) { if (dt.slice(0, 7) !== calMonth) continue; byDate.set(dt, [...(byDate.get(dt) ?? []), e.id]); }
  const first = new Date(Date.UTC(cy, cm - 1, 1)).getUTCDay(), dim = new Date(Date.UTC(cy, cm, 0)).getUTCDate();
  const grid: ({ day: number; date: string } | null)[] = [...Array(first).fill(null), ...Array.from({ length: dim }, (_, k) => ({ day: k + 1, date: `${calMonth}-${String(k + 1).padStart(2, "0")}` }))];
  const horizon = new Date(Date.now() + 60 * 86400000).toISOString().slice(0, 10);
  const upcoming = EVENT_TYPES.filter((x) => x.kind === "point").flatMap((e) => pointDates(e.id, +today.slice(0, 4), +horizon.slice(0, 4)).filter((dt) => dt >= today && dt <= horizon).map((dt) => {
    const t = EVENT_TIME[e.id]; const tm = t ? nyToBrt(dt, t) : null;
    return { date: dt, id: e.id, time: tm ? `${tm.ny} NY · ${tm.brt} Brasília` : null };
  })).sort((a, b) => a.date.localeCompare(b.date));
  // oferta circulante do último dia fechado (Coin Metrics, SplyCur)
  const splySeries = d.chain.data?.series.SplyCur;
  let supply: number | null = null, supplyDate: string | null = null;
  if (splySeries) for (let k = splySeries.length - 1; k >= 0; k--) { const v = splySeries[k]; if (typeof v === "number" && v > 0) { supply = v; supplyDate = new Date((d.chain.data!.start + k) * 86400000).toISOString().slice(0, 10); break; } }
  const priceNote = d.chain.data ? `fechamento diário (UTC) de ${br(s.lastDate)}` : "indisponível";

  return (
    <>
      {head}
      <div className="mb-3 flex flex-wrap gap-2 text-xs">
        <span className="rounded-full border border-line px-2.5 py-0.5 text-muted">Metodologia {ECCI_VERSION}</span>
        <span className="rounded-full border border-gold/40 px-2.5 py-0.5 text-gold-soft">ECCI parcial: dados reais, sem simulação</span>
        <span className="rounded-full border border-line px-2.5 py-0.5 text-muted">Último pregão: {br(s.lastDate)}</span>
      </div>
      <DataStatus result={d.etf} source="Farside Investors (fluxos dos ETFs, US$ milhões)" />
      <DataStatus result={d.chain} source="Coin Metrics (preço do Bitcoin)" />

      {/* 1. Indicadores principais */}
      <section className="my-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Indicadores principais">
        <LiveBtcStat fallback={s.price} dailyNote={priceNote} />
        <LiveMarketCapStat supply={supply} supplyDate={supplyDate} fallbackPrice={s.price} />
        <Stat label="Fluxo do último pregão" value={miFmt(s.lastNet)} sub={`${s.streak.n} pregão(ões) seguido(s) de ${s.streak.dir}`} tone={tone(s.lastNet)} />
        <Stat label="Fluxo em 5 pregões" value={miFmt(s.sums[5])} tone={tone(s.sums[5])} />
        <Stat label="Fluxo em 21 pregões" value={miFmt(s.sums[21])} tone={tone(s.sums[21])} />
        {isPro && (
          <>
            <Stat label="Fluxo em 63 pregões" value={miFmt(s.sums[63])} tone={tone(s.sums[63])} />
            <Stat label="Fluxo acumulado" value={miFmt(s.cumulative)} sub={s.cumulativeBtc !== null ? `≈ ${nb(s.cumulativeBtc, 0)} BTC equivalentes (fluxo ÷ preço do dia)` : undefined} tone={tone(s.cumulative)} />
            <EtfVsCapStat supply={supply} fallbackPrice={s.price} cumulativeMi={s.cumulative} sum21Mi={s.sums[21]} sum63Mi={s.sums[63]} />
            <Stat label="AUM consolidado" value="indisponível" sub="A fonte de fluxos não informa patrimônio" tone="muted" />
            <Stat label="BTC mantido pelos ETFs" value="indisponível" sub="Exige as posições dos emissores" tone="muted" />
            <Stat label="ETF MVRV Proxy (parcial)" value={nb(s.proxy.mvrv, 3)} sub={s.proxy.mvrv === null ? undefined : s.proxy.mvrv >= 1 ? "Acima do equilíbrio (1,0)" : "Abaixo do equilíbrio (1,0)"} tone={s.proxy.mvrv === null ? "muted" : s.proxy.mvrv >= 1 ? "up" : "down"} />
            <Stat label="ETF Supply Pressure (21 pregões)" value={s.pressure[21] === null ? "indisponível" : `${nb(s.pressure[21])}x`} sub="Fluxo em BTC ÷ emissão do período" tone={tone(s.pressure[21])} />
            <Stat label="ECCI Cycle Risk (parcial)" value={s.cycle.score === null ? "indisponível" : `${nb(s.cycle.score, 0)}/100`} sub={s.cycle.band ?? undefined} tone="gold" />
            <Stat label="ECCI Capital Momentum" value={s.momentumScore === null ? "indisponível" : `${nb(s.momentumScore, 0)}/100`} sub="Percentil dos fluxos de 5, 21 e 63 pregões" tone="gold" />
            <Stat label="ECCI Data Confidence" value={`${s.cycle.confidence}%`} sub="Parte do peso do ECCI com dado real" tone={s.cycle.confidence >= 70 ? "up" : "muted"} />
          </>
        )}
      </section>

      {!isPro ? (
        <Locked feature="ECCI completo: gráfico interativo, indicadores, sazonalidade e ranking dos ETFs" text="Fluxo acumulado, Z-Score, pressão de oferta, divergências, medidor de ciclo, mapas de sazonalidade e ranking fundo a fundo no plano Premium." />
      ) : (
        <>
          {/* 2. Gráfico principal */}
          <section className="card mb-5 p-4">
            <h2 className="mb-2 font-semibold">Bitcoin × fluxo dos ETFs</h2>
            <EcciChart points={d.chart} />
          </section>

          {/* 3. Indicador de ciclo */}
          <section className="card mb-5 p-4">
            <h2 className="mb-1 font-semibold">ECCI Cycle Risk (parcial)</h2>
            <p className="mb-3 text-xs text-muted">Faixas conceituais, ainda não validadas por backtest: 0–20 possível capitulação · 20–40 acumulação · 40–60 transição · 60–80 expansão · 80–100 possível euforia. Nota baixa não garante que o mercado deixará de cair, e nota alta não garante topo.</p>
            <div className="grid gap-4 md:grid-cols-2">
              <Gauge score={s.cycle.score} band={s.cycle.band} />
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="text-muted"><tr><th className="py-1">Componente</th><th>Peso</th><th>Valor hoje</th><th>Nota</th></tr></thead>
                  <tbody>
                    {s.cycle.components.map((c) => (
                      <tr key={c.id} className="border-t border-line align-top">
                        <td className="py-1.5 pr-2">{c.label}<span className="block text-[11px] text-muted">{c.note}</span></td>
                        <td className="py-1.5">{c.weight === 0 ? "—" : `${c.weight}%`}</td>
                        <td className="py-1.5 pr-2 text-[11px] text-gold-soft">{c.id === "calendar" ? (upcoming[0] ? `Próximo: ${eventType(upcoming[0].id)?.label ?? upcoming[0].id}, ${br(upcoming[0].date)}` : "sem evento conferido nos próximos 60 dias") : c.value ?? "indisponível"}</td>
                        <td className={`py-1.5 font-semibold ${c.score === null ? "text-muted" : ""}`}>{c.score === null ? (c.weight === 0 ? "informativo" : "indisponível") : nb(c.score, 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="mt-2 text-[11px] text-muted">Pesos iniciais do protocolo (hipóteses, não validados), renormalizados entre os componentes com dado real. Dado ausente nunca vira zero: reduz o ECCI Data Confidence ({s.cycle.confidence}%).</p>
              </div>
            </div>
          </section>

          {/* 4. Indicadores quantitativos */}
          <section className="mb-5 grid gap-4 lg:grid-cols-2">
            <div className="card p-4">
              <h2 className="mb-2 font-semibold">Momentum e Z-Score dos fluxos</h2>
              <table className="w-full text-left text-xs">
                <thead className="text-muted"><tr><th className="py-1">Janela</th><th>Fluxo acumulado</th><th>Z-Score</th><th>Z robusto</th></tr></thead>
                <tbody>
                  {WINDOWS.map((w) => (
                    <tr key={w} className="border-t border-line">
                      <td className="py-1.5">{w} pregões</td>
                      <td className={s.sums[w] === null ? "text-muted" : (s.sums[w] as number) < 0 ? "text-down" : "text-up"}>{miFmt(s.sums[w])}</td>
                      <td>{(Z_WINDOWS as readonly number[]).includes(w) ? nb(s.z[w].z) : "—"}</td>
                      <td>{(Z_WINDOWS as readonly number[]).includes(w) ? nb(s.z[w].robust) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-2 text-[11px] text-muted">Z-Score do fluxo diário contra a janela que termina hoje (nenhum dado futuro). Acima de +2 ou abaixo de −2 = atípico; não é sinal de compra nem de venda. Fluxo normalizado pelo AUM indisponível (sem AUM na fonte).</p>
            </div>
            <div className="card p-4">
              <h2 className="mb-2 font-semibold">Divergência entre preço e fluxo</h2>
              <ul className="space-y-1.5 text-xs">
                {[5, 21, 63].map((w) => {
                  const r = s.regimes[w];
                  return <li key={w} className="flex justify-between gap-2 border-t border-line pt-1.5"><span className="text-muted">{w} pregões</span><span className="text-right">{r ? `${r.label} (BTC ${r.ret >= 0 ? "+" : ""}${nb(r.ret * 100, 1)}%)` : "indisponível"}</span></li>;
                })}
              </ul>
              <p className="mt-2 text-[11px] text-muted">Regime = retorno do preço na janela × variação do fluxo da janela contra a janela anterior. Quatro regimes possíveis: {(Object.keys(REGIME_LABEL) as Regime[]).map((k) => REGIME_LABEL[k]).join("; ")}. Capacidade preditiva ainda não testada.</p>
              <h3 className="mb-1 mt-4 text-sm font-semibold">Absorção, amplitude e concentração</h3>
              <ul className="space-y-1.5 text-xs">
                <li className="flex justify-between border-t border-line pt-1.5"><span className="text-muted">Possível absorção (5 pregões)</span><span>{s.absorb === null ? "indisponível" : s.absorb.flag ? `ativa (divergência ${nb(s.absorb.divergence)})` : `inativa (divergência ${nb(s.absorb.divergence)})`}</span></li>
                <li className="flex justify-between border-t border-line pt-1.5"><span className="text-muted">Amplitude hoje (fundos com entrada)</span><span>{s.breadthNow === null ? "indisponível" : `${nb(s.breadthNow, 0)}%`}</span></li>
                <li className="flex justify-between border-t border-line pt-1.5"><span className="text-muted">Concentração por emissor hoje (HHI)</span><span>{nb(s.hhiNow)}</span></li>
                <li className="flex justify-between border-t border-line pt-1.5"><span className="text-muted">Pressão de oferta (1 / 5 / 21 pregões)</span><span>{[1, 5, 21].map((w) => (s.pressure[w] === null ? "—" : `${nb(s.pressure[w])}x`)).join(" / ")}</span></li>
              </ul>
            </div>
            <div className="card p-4 lg:col-span-2">
              <h2 className="mb-1 font-semibold">ETF Accumulation Score (parcial): {s.accumulation.score === null ? "indisponível" : `${nb(s.accumulation.score, 0)}/100`}</h2>
              <p className="mb-2 text-xs text-muted">Intensidade da acumulação observável nos veículos financeiros. Não prova acumulação institucional direcional nem “Smart Money”.</p>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {s.accumulation.parts.map((p) => <Stat key={p.label} label={p.label} value={p.value === null ? "indisponível" : nb(p.value, 0)} />)}
              </div>
              <p className="mt-2 text-[11px] text-muted">ETF Realized Price Proxy (parcial): {s.proxy.cost === null ? "indisponível" : `US$ ${nb(s.proxy.cost, 0)}`}. {s.proxy.note} Não representa o preço médio real pago pelos cotistas.</p>
            </div>
          </section>

          {/* 5. Calendário institucional e estudos de eventos */}
          <section id="calendario" className="card mb-5 scroll-mt-24 p-4">
            <h2 className="mb-1 font-semibold">Calendário institucional e estudos de eventos</h2>
            <p className="mb-3 text-xs text-muted">Datas oficiais do Fed (FOMC) e do BLS (CPI e Payroll, 8h30 de Nova York) e datas calculadas por regra pública (vencimentos, 13F, feriados da NYSE). PCE (BEA): só as datas de 2027 conferidas até agora (lista parcial). Horários mostrados em Nova York e Brasília.</p>
            <div className="mb-3 flex flex-wrap items-center gap-1.5 text-xs">
              {EVENT_TYPES.map((e) => <Link key={e.id} href={`/painel/cripto/ecci?ev=${e.id}&cal=${calMonth}#calendario`} className={`btn ${evId === e.id ? "btn-gold" : "btn-ghost"} !px-2.5 !py-1`}><span className="mr-1 inline-block h-2 w-2 rounded-full" style={{ background: e.color }} />{e.label}</Link>)}
            </div>
            <div className="grid gap-4 lg:grid-cols-2">
              <div>
                <div className="mb-2 flex items-center justify-between text-sm">
                  <Link href={`/painel/cripto/ecci?ev=${evId}&cal=${shiftMonth(calMonth, -1)}#calendario`} className="btn btn-ghost !px-2.5 !py-1">‹</Link>
                  <b>{MONTHS[+calMonth.slice(5) - 1]} de {calMonth.slice(0, 4)}</b>
                  <Link href={`/painel/cripto/ecci?ev=${evId}&cal=${shiftMonth(calMonth, 1)}#calendario`} className="btn btn-ghost !px-2.5 !py-1">›</Link>
                </div>
                <div className="grid grid-cols-7 gap-1 text-center text-[11px]">
                  {["D", "S", "T", "Q", "Q", "S", "S"].map((w, i) => <div key={i} className="text-muted">{w}</div>)}
                  {grid.map((c, i) => c === null ? <div key={i} /> : (
                    <div key={i} className={`min-h-[42px] rounded border p-1 ${c.date === today ? "border-gold" : "border-line"}`}>
                      <div className="text-muted">{c.day}</div>
                      <div className="flex flex-wrap justify-center gap-0.5">{(byDate.get(c.date) ?? []).map((id) => <span key={id} title={eventType(id)?.label} className="h-1.5 w-1.5 rounded-full" style={{ background: eventType(id)?.color }} />)}</div>
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <h3 className="mb-1 text-sm font-semibold">Próximos eventos (60 dias)</h3>
                {upcoming.length === 0 ? <p className="text-xs text-muted">Nenhum evento com data conferida neste período.</p> : (
                  <ul className="space-y-1 text-xs">
                    {upcoming.map((u) => (
                      <li key={u.date + u.id} className="flex items-center justify-between gap-2 border-t border-line pt-1">
                        <span><span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: eventType(u.id)?.color }} />{br(u.date)} · {eventType(u.id)?.label}</span>
                        <span className="text-muted">{u.time ?? "—"}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
            {ev && (
              <div className="mt-4 border-t border-line pt-3">
                <h3 className="text-sm font-semibold">Estudo: {ev.label}</h3>
                <p className="mb-2 text-xs text-muted">{ev.desc} Fonte da data: {ev.source}.</p>
                {!ev.studyable || !study ? (
                  <p className="text-sm text-muted">Estudo estatístico indisponível para este evento: o histórico oficial completo de datas (2024–2026, com os atrasos do shutdown de 2025) ainda não foi conferido. Nada foi estimado.</p>
                ) : (
                  <>
                    {study.insufficient && <p className="mb-2 rounded border border-gold/40 p-2 text-xs text-gold-soft">Amostra insuficiente: {study.n} ocorrência(s) (mínimo {MIN_SAMPLE}). Leia como descrição, não como padrão estatístico.</p>}
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[520px] text-xs">
                        <thead><tr className="text-left text-muted"><th className="py-1">Medida</th><th>n</th><th>Média</th><th>Mediana</th><th>% positivos</th><th>Desvio</th><th>IC 95% (±)</th></tr></thead>
                        <tbody>
                          {([["Fluxo médio antes (US$ mi/dia)", study.pre], ev.kind === "point" ? ["Fluxo no dia do evento (US$ mi)", study.day0] : null, [ev.kind === "point" ? "Fluxo médio depois (US$ mi/dia)" : "Fluxo médio na janela (US$ mi/dia)", study.post], ["Retorno do BTC (%)", study.ret]] as ([string, typeof study.pre] | null)[]).filter((r): r is [string, typeof study.pre] => !!r).map(([l, st]) => (
                            <tr key={l} className="border-t border-line"><td className="py-1">{l}</td><td>{st.n}</td><td>{nb(st.mean, 1)}</td><td>{nb(st.median, 1)}</td><td>{st.pos === null ? "indisponível" : `${nb(st.pos, 0)}%`}</td><td>{nb(st.sd, 1)}</td><td>{nb(st.ci, 1)}</td></tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <p className="mt-2 text-[11px] text-muted">Referência: média diária de todos os pregões desde o início dos ETFs = US$ {nb(study.baseline, 1)} mi. {ev.kind === "point" ? `Janela: ${ev.n} pregões antes e depois; retorno do BTC medido do dia do evento até ${ev.n} pregões depois.` : `Janela de ${ev.n} pregões; “antes” são os ${ev.n} pregões anteriores à janela.`} Só entram ocorrências com a janela completa. Correlação não é causalidade.</p>
                    <details className="mt-2 text-xs"><summary className="cursor-pointer text-muted">Ver cada ocorrência ({study.rows.length})</summary>
                      <div className="mt-1 max-h-60 overflow-auto"><table className="w-full"><thead><tr className="text-left text-muted"><th>Data</th><th>Antes</th><th>Evento</th><th>Depois</th><th>BTC %</th></tr></thead><tbody>
                        {[...study.rows].reverse().map((r) => <tr key={r.date} className="border-t border-line"><td>{br(r.date)}</td><td>{nb(r.pre, 1)}</td><td>{nb(r.day0, 1)}</td><td>{nb(r.post, 1)}</td><td>{nb(r.ret, 1)}</td></tr>)}
                      </tbody></table></div></details>
                  </>
                )}
              </div>
            )}
          </section>

          <section className="card mb-5 p-4">
            <h2 className="mb-1 font-semibold">Backtesting das 16 hipóteses</h2>
            <p className="mb-2 text-sm text-muted">Testes estatísticos com correção de múltiplos testes, incluindo as hipóteses que não se sustentam e as que ainda não podem ser testadas.</p>
            <Link href="/painel/cripto/ecci/backtest" className="btn btn-gold !px-3 !py-1">Ver backtesting</Link>
          </section>

          {/* 6. Sazonalidade */}
          <section id="sazonalidade" className="card mb-5 scroll-mt-24 p-4">
            <h2 className="mb-2 font-semibold">Sazonalidade dos fluxos</h2>
            <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
              <span className="text-xs text-muted">Métrica:</span>
              {([["mean", "Média"], ["median", "Mediana"], ["pos", "% de entradas"]] as const).map(([k, l]) => <Link key={k} href={`/painel/cripto/ecci?m=${k}#sazonalidade`} className={`btn ${metric === k ? "btn-gold" : "btn-ghost"} !px-3 !py-1`}>{l}</Link>)}
            </div>
            <h3 className="mb-1 text-sm font-semibold">Dia da semana × mês do ano</h3>
            <Heatmap rows={WEEKDAYS} cols={MONTHS} cells={d.seasonal.weekdayMonth} metric={metric} />
            <h3 className="mb-1 mt-4 text-sm font-semibold">Semana do mês × dia da semana</h3>
            <Heatmap rows={["Dias 1–7", "Dias 8–14", "Dias 15–21", "Dias 22–28", "Dias 29+"]} cols={WEEKDAYS} cells={d.seasonal.weekMonth} metric={metric} />
            <h3 className="mb-1 mt-4 text-sm font-semibold">Fluxo líquido por ano × mês (US$ milhões)</h3>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] border-separate border-spacing-1 text-center text-[11px]">
                <thead><tr><th />{MONTHS.map((m) => <th key={m} className="font-medium text-muted">{m}</th>)}</tr></thead>
                <tbody>
                  {d.seasonal.yearMonth.years.map((y, i) => (
                    <tr key={y}>
                      <th className="pr-1 text-right font-medium text-muted">{y}</th>
                      {d.seasonal.yearMonth.grid[i].map((v, j) => {
                        const max = Math.max(1, ...d.seasonal.yearMonth.grid.flat().map((x) => Math.abs(x ?? 0)));
                        const t = v === null ? 0 : Math.min(1, Math.abs(v) / max);
                        return <td key={j} className="rounded px-1 py-1.5" style={{ background: v === null ? "rgba(148,163,184,0.12)" : v >= 0 ? `rgba(34,197,94,${0.12 + t * 0.6})` : `rgba(239,68,68,${0.12 + t * 0.6})` }}>{v === null ? "—" : Math.round(v).toLocaleString("pt-BR")}</td>;
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-[11px] text-muted">Com poucos anos de história, muitas células têm poucas observações: leia como descrição do passado, não como previsão. Estudos de significância estatística e eventos macro entram na fase de backtesting.</p>
          </section>

          {/* 7. Ranking */}
          <section className="card mb-5 p-4">
            <h2 className="mb-2 font-semibold">Ranking dos ETFs</h2>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-xs">
                <thead className="text-muted"><tr><th className="py-1">Fundo</th><th>Emissor</th><th>Dia</th><th>5 pregões</th><th>21 pregões</th><th>Acumulado</th><th>Peso nos fluxos (63)</th><th>Atualizado</th></tr></thead>
                <tbody>
                  {d.ranking.map((r) => (
                    <tr key={r.ticker} className="border-t border-line">
                      <td className="py-1.5 font-semibold">{r.ticker}</td><td>{r.issuer}</td>
                      {[r.day, r.week, r.month, r.cumulative].map((v, i) => <td key={i} className={v === null ? "text-muted" : v < 0 ? "text-down" : "text-up"}>{v === null ? "—" : miFmt(v)}</td>)}
                      <td>{r.share === null ? "—" : `${nb(r.share, 1)}%`}</td><td>{r.lastDate ? br(r.lastDate) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-[11px] text-muted">AUM e BTC mantido por fundo: indisponíveis na fonte atual. “Peso nos fluxos” = parte do fluxo absoluto dos últimos 63 pregões (participação de mercado em patrimônio exige o AUM). O GBTC mistura saídas de posição legada.</p>
          </section>

          {/* 8. Market Intelligence */}
          <section className="card mb-5 p-4">
            <h2 className="mb-2 font-semibold">Market Intelligence</h2>
            <ul className="space-y-2 text-sm">
              {d.intel.map((x, i) => <li key={i} className="border-l-2 border-gold/50 pl-3">{x.text} <span className="text-[11px] text-muted">[{x.ref}]</span></li>)}
            </ul>
            <p className="mt-3 text-xs text-muted"><b>Limitações:</b> sem AUM, BTC mantido, 13F, CME/CFTC e macro nesta versão; ECCI com confiança de dados de {s.cycle.confidence}%. Texto gerado por regras fixas a partir dos indicadores acima, sem IA e sem opinião.</p>
          </section>

          {/* 9. Status dos dados, metodologia e roteiro */}
          <section className="card mb-5 p-4">
            <h2 className="mb-2 font-semibold">Status dos dados</h2>
            <ul className="space-y-1 text-xs text-muted">
              <li>Fluxos: Farside Investors, US$ milhões, {s.nDays} pregões desde 11/01/2024 (último: {br(s.lastDate)}). Linhas sem dado não entram e nada é interpolado.</li>
              <li>Liquidez macro: FRED (WALCL, WTREGEN, RRPONTSYD) {d.macro?.data ? "— conectado." : "— sem resposta agora."} Derivativos CME: CFTC, relatório TFF semanal {d.cot?.data ? "— conectado." : "— sem resposta agora."}</li>
              <li>Preço do Bitcoin: ao vivo (Binance/Coinbase/Kraken) no card e no gráfico; histórico diário: Coin Metrics (fechamento diário UTC). Cobertura nos pregões: {s.priceCoverage}%.</li>
              <li>Emissão de BTC: estimada pelo subsídio por bloco (900/dia até o halving de 20/04/2024, 450/dia depois, 225/dia a partir do halving de abril de 2028, data estimada), contando todos os dias corridos.</li>
              <li>Indisponível: AUM, BTC mantido, preço realizado real dos ETFs, 13F, CME/CFTC, macro FRED, calendário e backtests.</li>
            </ul>
            <details className="mt-3 text-xs text-muted">
              <summary className="cursor-pointer text-gold-soft">Metodologia e fórmulas</summary>
              <ul className="mt-2 list-disc space-y-1 pl-5">
                <li>ETF Net Flow = soma dos fluxos líquidos de todos os fundos no pregão.</li>
                <li>Momentum = soma dos fluxos nas janelas de 5, 10, 21, 63, 126 e 252 pregões (só com janela completa).</li>
                <li>Z-Score = (fluxo de hoje − média da janela) ÷ desvio padrão da janela; versão robusta usa mediana e MAD.</li>
                <li>Supply Pressure = fluxo em BTC (fluxo em US$ ÷ preço do dia) ÷ emissão de BTC no mesmo período.</li>
                <li>ETF Realized Price Proxy (parcial) = US$ líquidos acumulados ÷ BTC equivalentes acumulados, sem GBTC; MVRV Proxy = preço ÷ proxy. Só existe com saldo líquido positivo.</li>
                <li>Cycle Risk = média ponderada de percentis (momentum 25%, divergência 20%, MVRV proxy 15%, abrangência 5%) renormalizada; liquidez macro (15%, FRED) e derivativos CME (10%, CFTC) entram quando a fonte responde; o calendário é só informativo.</li>
                <li>Accumulation Score = momentum 40% + persistência 25% + amplitude 20% + aceleração 15% (percentis no histórico próprio).</li>
                <li>Pregões americanos e dias corridos são tratados explicitamente: a emissão de segunda-feira inclui o fim de semana.</li>
              </ul>
            </details>
            <details className="mt-3 text-xs text-muted">
              <summary className="cursor-pointer text-gold-soft">Roteiro das próximas fases</summary>
              <ul className="mt-2 list-disc space-y-1 pl-5">
                <li>Concluído: calendário institucional e estudos de eventos (FOMC, CPI e Payroll só futuros, CME, opções, 13F, feriados, mês/trimestre/ano). Pendente: PCE completo e histórico oficial de CPI/Payroll.</li>
                <li>Backtesting das 16 hipóteses, com validação temporal e comparação com buy and hold.</li>
                <li>AUM e posições em BTC dos emissores (normalização pelo patrimônio e MVRV proxy real).</li>
                <li>Integração on-chain, derivativos (CME/CFTC) e liquidez macro.</li>
                <li>Alertas e relatórios semanais.</li>
              </ul>
            </details>
          </section>
        </>
      )}
      <Disclaimer />
    </>
  );
}
