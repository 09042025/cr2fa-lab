import { requireUser } from "@/lib/auth";
import { loadTendencia, type PillarOut } from "@/lib/tendencia-load";
import { PILLAR_WEIGHTS, TENDENCIA_VERSION } from "@/lib/tendencia";
import { TrendChart, TrendGauge } from "@/components/TrendChart";
import { LiveFlowPanel, LiveHeadline } from "@/components/LiveFlow";
import type { FlowExtra } from "@/lib/tendencia-load";
import { usdMi } from "@/lib/fmt-usd";
import LiqPanel from "@/components/LiqPanel";
import { BAND_LEGEND, buildResumo } from "@/lib/tendencia-resumo";
import type { CrisesOut, DerivExtra, MacroExtra, QuantumExtra } from "@/lib/tendencia-load";
import type { ValidationOut } from "@/lib/validation-calc";
import type { CyclesOut } from "@/lib/cycles-calc";
import { HALVINGS } from "@/lib/cycles-calc";
import CycleChart from "@/components/CycleChart";
import { DataGrid, type GridRow } from "@/components/DataGrid";
import MoneyCharts from "@/components/MoneyCharts";
import { DataStatus, Disclaimer, Locked, PageTitle } from "@/components/ui";

export const dynamic = "force-dynamic";

const PILLAR_SHORT: Record<string, string> = { chain: "On-chain", ta: "Análise técnica", etf: "ETFs", flow: "Rotação de capital", deriv: "Derivativos", macro: "Macro", quantum: "Pós-quântico", crises: "Crises e bolhas" };
const PILLAR_COLOR: Record<string, string> = { chain: "#38bdf8", ta: "#a78bfa", etf: "#22c55e", flow: "#f59e0b", deriv: "#ec4899", macro: "#14b8a6", quantum: "#a3e635", crises: "#f87171" };
const br = (iso: string) => iso.split("-").reverse().join("/");
const nb = (v: number, d = 0) => v.toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d });
const tone = (s: number | null) => (s === null ? "text-muted" : s >= 60 ? "text-up" : s <= 40 ? "text-down" : "text-gold-soft");
const sigText = (s: number | null) => (s === null ? "indisponível" : `${s > 0 ? "+" : ""}${nb(s, 2)}`);
const sigTone = (s: number | null) => (s === null ? "text-muted" : s > 0.15 ? "text-up" : s < -0.15 ? "text-down" : "text-muted");

const soldTone = (r: { id: string; btc: number | null }) => r.btc === null ? "text-muted" : (r.id === "exch" ? r.btc < 0 : r.btc > 0) ? "text-up" : "text-down";

function Bars({ rows, max }: { rows: { label: string; value: number; text: string; hot?: boolean }[]; max: number }) {
  return (
    <div className="space-y-1.5">
      {rows.map((r) => (
        <div key={r.label} className="grid grid-cols-[minmax(0,1.5fr)_minmax(0,2fr)_3.2rem] items-center gap-2 text-xs">
          <span className="text-muted">{r.label}</span>
          <div className="h-2 rounded bg-panel-2"><div className="h-2 rounded" style={{ width: `${Math.min(100, Math.max(2, (r.value / max) * 100))}%`, background: r.hot ? "#ef4444" : "#3b82f6" }} /></div>
          <span className="text-right tabular-nums text-white">{r.text}</span>
        </div>
      ))}
    </div>
  );
}

function CrisesNote({ x, score }: { x: CrisesOut; score: number | null }) {
  const pp = (v: number) => `${v >= 0 ? "+" : "−"}${nb(Math.abs(v), 1)}`;
  const c = x.cape;
  const capeRows = c ? [
    { label: "Média histórica (desde 1871)", value: c.mean, text: nb(c.mean, 1) },
    ...(c.peak1929 ? [{ label: `Pico de 1929 (${br(c.peak1929.date).slice(3)})`, value: c.peak1929.v, text: nb(c.peak1929.v, 1) }] : []),
    { label: `Agora (${br(c.date)})`, value: c.now, text: nb(c.now, 1), hot: c.now > (c.peak1929?.v ?? c.mean * 1.8) },
    ...(c.peak1999 ? [{ label: `Pico de 1999 (${br(c.peak1999.date).slice(3)})`, value: c.peak1999.v, text: nb(c.peak1999.v, 1) }] : []),
  ] : [];
  return (
    <div className="mt-4 space-y-5 text-xs text-muted">
      {x.risk && <p className="text-sm text-white">Leitura: <b className={tone(score)}>{x.risk}</b>. <span className="text-xs text-muted">Nota alta = pouco risco de crise; nota baixa = sistema vulnerável a um choque.</span></p>}
      {c && (
        <div>
          <h3 className="mb-1 text-sm font-semibold text-white">Ações dos EUA: preço sobre lucro de 10 anos (CAPE)</h3>
          <Bars rows={capeRows} max={Math.max(...capeRows.map((r) => r.value)) * 1.05} />
          <p className="mt-1">Quanto maior, mais cara a bolsa. Indica retorno fraco no longo prazo, mas não diz quando haverá queda.</p>
        </div>
      )}
      {x.gaps.length > 0 && (
        <div>
          <h3 className="mb-1 text-sm font-semibold text-white">Hiato de crédito (crédito privado ÷ PIB acima da tendência)</h3>
          <DataGrid mCols={3} template="minmax(0,1.2fr) minmax(0,1fr) minmax(0,1fr)" cols={[{ label: "País" }, { label: "Hiato" }, { label: "Dado de" }]}
            rows={x.gaps.map((g): GridRow => ({ key: g.label, cells: [g.label, `${pp(g.value)} p.p.`, br(g.date)], tone: ["", g.value >= 10 ? "text-down" : g.value >= 2 ? "text-gold-soft" : "text-up", "text-muted"] }))} />
          <p className="mt-1">Método do BIS (filtro HP unilateral, calculado aqui): abaixo de 2 p.p. sem alerta; de 2 a 10, atenção; acima de 10, alerta. Quando o crédito corre muito à frente da economia, aumenta o risco de crise bancária nos anos seguintes.</p>
        </div>
      )}
      {x.houses.length > 0 && (
        <div>
          <h3 className="mb-1 text-sm font-semibold text-white">Preço real dos imóveis em 12 meses (%)</h3>
          <Bars rows={x.houses.map((h) => ({ label: `${h.label} (${br(h.date).slice(3)})`, value: Math.abs(h.value), text: `${pp(h.value)}`, hot: h.value >= 10 || h.value <= -8 }))} max={Math.max(12, ...x.houses.map((h) => Math.abs(h.value))) * 1.1} />
          <p className="mt-1">Descontada a inflação (BIS). Alta acima de ~10% ao ano sugere boom; queda forte já é estresse. A barra mostra a intensidade; o sinal está no número.</p>
        </div>
      )}
      {(x.moneyCharts ?? []).length > 0 && (
        <div>
          <MoneyCharts series={x.moneyCharts} />
          <p className="mt-2">Fontes: Fed (FRED) para os EUA e Banco Central do Brasil (SGS 1788 na base restrita e SGS 1833 na ampliada, que vêm em R$ mil e foram convertidas para bilhões; a restrita é o painel "Base Monetária" do Banco Central). Valores nominais, sem descontar a inflação. A outra moeda é calculada pelo câmbio (R$ por US$, FRED) da data de cada ponto, então a curva convertida também reflete a variação do câmbio.</p>
        </div>
      )}
      {(x.money?.length ?? 0) > 0 && (
        <div>
          <h3 className="mb-1 text-sm font-semibold text-white">Emissão de moeda: variação em 12 meses (%)</h3>
          <Bars rows={(x.money ?? []).map((m) => ({ label: `${m.label} (${br(m.date).slice(3)})`, value: Math.abs(m.value), text: pp(m.value), hot: Math.abs(m.value) >= 20 }))} max={Math.max(20, ...(x.money ?? []).map((m) => Math.abs(m.value))) * 1.1} />
          <p className="mt-1">Base monetária = papel-moeda mais reservas dos bancos no banco central. Expansão muito rápida (a "impressão de dinheiro") alimenta inflação e bolhas de ativos; contração forte aperta a liquidez. No Brasil a moeda cresce naturalmente mais por causa da inflação. A barra mostra a intensidade; o sinal está no número.</p>
        </div>
      )}
      <div>
        <h3 className="mb-1 text-sm font-semibold text-white">Como um choque nos EUA chega ao Brasil</h3>
        <ul className="space-y-1.5">
          {x.shock.map((s) => (
            <li key={s.title} className="rounded-lg border border-line p-2">
              <p><b className="text-white">{s.title}:</b> {s.text}</p>
              <p className={s.value ? "text-white" : "text-muted"}>{s.value ? `Agora: ${s.value}.` : "Sem medição automática gratuita."}</p>
            </li>
          ))}
        </ul>
        <p className="mt-1">Para vigiar no Brasil, além destes: inadimplência e dívida em dólar sem proteção, que ainda não estão no painel.</p>
      </div>
      {x.diag.length > 0 && <ul className="list-disc space-y-0.5 pl-5 text-gold-soft">{x.diag.map((t) => <li key={t}>{t}</li>)}</ul>}
      {x.sources.length > 0 && <p>Fontes: {x.sources.join(", ")}. Dados trimestrais e mensais saem com atraso; cada um só entra na nota depois da data de divulgação. Limiares por julgamento, sem calibração e sem backtest.</p>}
    </div>
  );
}

function MacroNote({ x }: { x: MacroExtra }) {
  const cf = (c: number | null) => (c === null ? "indisponível" : nb(c, 2));
  const ct = (c: number | null) => (c === null ? "text-muted" : c >= 0.5 ? "text-up" : c <= -0.5 ? "text-down" : "");
  return (
    <div className="mt-4 text-xs text-muted">
      <h3 className="mb-1 text-sm font-semibold text-white">Correlação do Bitcoin com outros mercados</h3>
      {x.corr.length === 0 ? <p>Sem séries de mercado agora.</p> : (
        <DataGrid mCols={3} template="minmax(0,1.6fr) minmax(0,1fr) minmax(0,1fr) minmax(0,1fr)" cols={[{ label: "Mercado" }, { label: "30 dias" }, { label: "90 dias" }, { label: "180 dias" }]}
          rows={x.corr.map((r): GridRow => ({ key: r.label, cells: [r.label, cf(r.c30), cf(r.c90), cf(r.c180)], tone: ["", ct(r.c30), ct(r.c90), ct(r.c180)] }))} />
      )}
      <p className="mt-1">De −1 a +1, usando retornos entre pregões consecutivos. Perto de +1 = anda junto; perto de −1 = anda contra; perto de 0 = descolado. Informativo, exceto o regime com o Nasdaq, que pontua.</p>
      {x.lag.length > 0 && (
        <>
          <h3 className="mb-1 mt-3 text-sm font-semibold text-white">Teste de defasagem: liquidez do Fed × Bitcoin</h3>
          <DataGrid mCols={3} template="minmax(0,1fr) minmax(0,1fr) minmax(0,1fr) minmax(0,1fr) minmax(0,1.2fr)" cols={[{ label: "Defasagem" }, { label: "Correlação" }, { label: "1ª metade" }, { label: "2ª metade" }, { label: "Leitura", wide: true }]}
            rows={x.lag.map((r): GridRow => ({ key: String(r.lag), cells: [`${r.lag} dias`, r.all === null ? "indisponível" : nb(r.all, 2), r.first === null ? "indisponível" : nb(r.first, 2), r.second === null ? "indisponível" : nb(r.second, 2), `${r.verdict} (${r.n} meses)`], tone: ["", ct(r.all), ct(r.first), ct(r.second), r.verdict === "consistente" ? "text-up" : ""] }))} />
          <p className="mt-1">Correlação entre a variação de 30 dias da liquidez líquida do Fed, medida a N dias de distância, e o retorno de 30 dias do Bitcoin, em pontos mensais sem sobreposição, no período inteiro e em cada metade (validação fora da amostra). "Consistente" = mesmo sinal nas duas metades. Descritivo: não prova causalidade e não controla tendências comuns. Não se presume atraso fixo de 90 dias.</p>
        </>
      )}
      {x.sessions && (
        <>
          <h3 className="mb-1 mt-3 text-sm font-semibold text-white">Sessões de negociação (últimos {x.sessions.days} dias, Kraken)</h3>
          <DataGrid mCols={3} template="minmax(0,1fr) minmax(0,1.2fr) minmax(0,1.2fr) minmax(0,1fr)" cols={[{ label: "Sessão" }, { label: "Horário" }, { label: "Retorno médio por dia" }, { label: "Volume" }]}
            rows={x.sessions.sessions.map((r): GridRow => ({ key: r.label, cells: [r.label, r.hours, r.retPct === null ? "indisponível" : `${r.retPct >= 0 ? "+" : "−"}${nb(Math.abs(r.retPct), 2)}%`, r.volPct === null ? "indisponível" : `${nb(r.volPct, 0)}%`], tone: ["", "", r.retPct === null ? "text-muted" : r.retPct >= 0 ? "text-up" : "text-down"] }))} />
          <p className="mt-1">{x.sessions.weekendVolRatio !== null ? `Volume por dia no fim de semana: ${nb(x.sessions.weekendVolRatio * 100, 0)}% do de um dia útil. ` : ""}{x.sessions.weekendAbsRet !== null && x.sessions.weekdayAbsRet !== null ? `Movimento médio por hora: ${nb(x.sessions.weekendAbsRet * 100, 3)}% no fim de semana contra ${nb(x.sessions.weekdayAbsRet * 100, 3)}% em dia útil. ` : ""}Horários aproximados (a abertura dos EUA é 13h30 UTC e há horário de verão); o horário não comprova a nacionalidade do investidor. Informativo, não pontua; amostra de ~30 dias.</p>
        </>
      )}
      <h3 className="mb-1 mt-3 text-sm font-semibold text-white">Prêmio coreano (kimchi)</h3>
      <p>{x.kimchi ? `${x.kimchi.premium >= 0 ? "+" : "−"}${nb(Math.abs(x.kimchi.premium) * 100, 2)}%: preço do Bitcoin na Upbit (₩ ${nb(x.kimchi.krw, 0)}) contra o preço em dólar (US$ ${nb(x.kimchi.usd, 0)}) convertido pelo câmbio dólar/won (${nb(x.kimchi.fx, 0)}). Prêmio alto indica demanda de varejo asiático; negativo, demanda fraca. Informativo, não pontua.` : "indisponível agora."}</p>
      <h3 className="mb-1 mt-3 text-sm font-semibold text-white">Fonte e limites</h3>
      <ul className="list-disc space-y-0.5 pl-5">
        <li>Fontes: {x.sources.length ? x.sources.join(", ") : "nenhuma respondeu agora"}. Cada série entra com defasagem de publicação (por exemplo, o M2 só vale 45 dias depois do mês), para não usar dado ainda não divulgado.</li>
        <li>É um retrato do dólar e dos EUA, não da liquidez global: somar todos os bancos centrais não tem fonte gratuita consolidada.</li>
        {x.diag.map((t) => <li key={t} className="text-gold-soft">{t}</li>)}
      </ul>
    </div>
  );
}
const agoQ = (t: number) => { const h = Math.max(0, Math.floor((Date.now() / 1000 - t) / 3600)); return h < 1 ? "agora" : h < 24 ? `há ${h} h` : `há ${Math.floor(h / 24)} d`; };
function QuantumNote({ x }: { x: QuantumExtra }) {
  const q = x.now;
  return (
    <div className="mt-4 text-xs text-muted">
      <p className="mb-3">Termômetro de <b>preparação e atenção</b>, não previsão de quando um computador quântico poderia quebrar a criptografia: a página de referência não dá ano e informa que não há ataque conhecido. Biblioteca completa, com o monitor de propostas, a declaração conjunta de desenvolvedores e vídeos: <a href="https://bitcoin.com.br/pos-quantico" target="_blank" rel="noopener noreferrer" className="text-gold-soft underline">bitcoin.com.br/pos-quantico ↗</a>. Notícias na aba Cripto pós-quântica em Notícias.</p>
      {q && (
        <div className="grid gap-3 lg:grid-cols-2">
          <div>
            <h3 className="mb-1 text-sm font-semibold text-white">Ao vivo no GitHub (bitcoin/bips, assuntos quânticos)</h3>
            {q.recentPrs.length ? <ul className="space-y-1.5">{q.recentPrs.map((p) => (
              <li key={p.n}><a href={p.url} target="_blank" rel="noopener noreferrer nofollow" className="text-white hover:text-gold-soft hover:underline">#{p.n} {p.title}</a> <span className="text-muted">· {p.state === "merged" ? "mesclado" : p.state === "open" ? "aberto" : "fechado"} · {p.user} · {agoQ(p.at)}</span></li>
            ))}</ul> : <p>indisponível agora.</p>}
          </div>
          <div>
            <h3 className="mb-1 text-sm font-semibold text-white">Ao vivo no Delving Bitcoin (tópicos que mencionam quantum)</h3>
            {q.recentTopics.length ? <ul className="space-y-1.5">{q.recentTopics.map((t) => (
              <li key={t.id}><a href={t.url} target="_blank" rel="noopener noreferrer nofollow" className="text-white hover:text-gold-soft hover:underline">{t.title}</a> <span className="text-muted">· {t.posts} {t.posts === 1 ? "mensagem" : "mensagens"} · {agoQ(t.at)}</span></li>
            ))}</ul> : <p>indisponível agora.</p>}
          </div>
        </div>
      )}
      <h3 className="mb-1 mt-3 text-sm font-semibold text-white">Fonte e limites</h3>
      <ul className="list-disc space-y-0.5 pl-5">
        <li>Fontes: {x.sources.length ? x.sources.join(", ") : "nenhuma respondeu agora"}, atualizadas a cada 15 minutos. Histórico próprio: {x.histDays} {x.histDays === 1 ? "dia guardado" : "dias guardados"} pelo app, então o gráfico deste pilar começa agora e só cresce com o tempo.</li>
        <li>Limiares por julgamento, sem calibração e sem backtest. Atividade de desenvolvimento alta é lida como preparação (favorável); ritmo de manchetes muito acima da média é lido como pressão de medo (desfavorável). Peso pequeno ({Math.round(PILLAR_WEIGHTS.quantum * 100)}%) de propósito.</li>
        <li>Dados fixos da página de referência: prazo de 31/01/2027 para os rascunhos, da declaração conjunta de 3/12/2026 assinada por 9 desenvolvedores.</li>
        {x.diag.map((t) => <li key={t} className="text-gold-soft">{t}</li>)}
      </ul>
    </div>
  );
}
function DerivNote({ x }: { x: DerivExtra }) {
  return (
    <div className="mt-4 text-xs text-muted">
      <LiqPanel data={x.liqPanel ?? null} off={x.liqOff ?? false} />
      {x.now?.depthTable && (
        <>
          <h3 className="mb-1 text-sm font-semibold text-white">Profundidade do livro do perpétuo (US$ em ofertas até cada distância do preço)</h3>
          <DataGrid mCols={3} template="minmax(0,1fr) minmax(0,1.3fr) minmax(0,1.3fr) minmax(0,1fr)" cols={[{ label: "Distância" }, { label: "Compras" }, { label: "Vendas" }, { label: "Compra ÷ venda" }]}
            rows={x.now.depthTable.map((r): GridRow => ({ key: String(r.pct), cells: [`até ${nb(r.pct * 100, 1)}%`, r.bid === null ? "indisponível" : usdMi(r.bid / 1e6), r.ask === null ? "indisponível" : usdMi(r.ask / 1e6), r.bid !== null && r.ask ? nb(r.bid / r.ask, 2) : "indisponível"] }))} />
          <p className="mt-1">{x.now.spreadBp != null ? `Spread: ${nb(x.now.spreadBp, 2)} pontos-base. ` : ""}{x.now.slip?.map((s) => `Ordem a mercado de US$ ${nb(s.usd / 1e6, 0)} mi: venda derrapa ${s.sell === null ? "indisponível" : `${nb(s.sell * 100, 2)}%`}, compra ${s.buy === null ? "indisponível" : `${nb(s.buy * 100, 2)}%`}. `).join("")}{x.now.absorb100 != null ? `Uma venda de US$ 100 mi consumiria, em teoria, ${nb(x.now.absorb100 * 100, 0)}% da profundidade de compra até 2%. ` : ""}Faixa "indisponível" = o livro baixado não chega até ela. Ordens podem ser canceladas ou repostas: não é previsão de impacto no preço.</p>
        </>
      )}
      <h3 className="mb-1 mt-3 text-sm font-semibold text-white">Fonte e limites</h3>
      <ul className="list-disc space-y-0.5 pl-5">
        <li>Fonte: {x.sources.length ? x.sources.join(", ") : "nenhuma respondeu agora"}. A Deribit é só uma parte do mercado de derivativos (a maior parte dos futuros está na Binance, Bybit, OKX e CME): os números mostram o posicionamento nela, não no mercado inteiro.</li>
        <li>Histórico próprio: {x.histDays} {x.histDays === 1 ? "dia guardado" : "dias guardados"} pelo app. O interesse em aberto contra o preço precisa de 7 dias; o histórico do financiamento (30 dias) e do DVOL (1 ano) vem da própria Deribit.</li>
        <li>Financiamento e long/short da Binance entram ao vivo no pilar de participantes (pelo seu aparelho). Aqui o financiamento é o da Deribit.</li>
        <li>CVD (saldo de agressões) e fluxo por tamanho de ordem estão ao vivo no pilar de participantes. Gamma, gamma flip e max pain são estimativas: ninguém publica quem está comprado ou vendido em opções, então usa-se a convenção de mercado (operadores comprados em calls e vendidos em puts).</li>
        {x.diag.map((t) => <li key={t} className="text-gold-soft">{t}</li>)}
      </ul>
    </div>
  );
}
const VCOL: Record<string, string> = { util: "text-up", inverso: "text-down", inconclusivo: "text-muted", "sem-dados": "text-muted" };
const VTXT: Record<string, string> = { util: "útil", inverso: "inverso", inconclusivo: "inconclusivo", "sem-dados": "sem dados" };
const pct = (v: number | null, d = 1) => (v === null ? "—" : `${v >= 0 ? "+" : "−"}${nb(Math.abs(v) * 100, d)}%`);
const icTxt = (v: number | null) => (v === null ? "—" : nb(v, 2));

/** Validação histórica: o que o Bitcoin fez depois de cada faixa de nota. Estatística descritiva do passado, sem promessa de acerto futuro. */
function ValidationPanel({ v }: { v: ValidationOut }) {
  const hs = v.horizons;
  const good = v.signals.flatMap((s) => s.horizons.filter((h) => h.verdict === "util").map((h) => `${s.label} (${h.h} dias)`));
  const inv = v.signals.flatMap((s) => s.horizons.filter((h) => h.verdict === "inverso").map((h) => `${s.label} (${h.h} dias)`));
  const spurious = Math.round(v.tests * 0.05 * 10) / 10;
  const th = "px-2 py-1 text-left font-medium text-muted";
  return (
    <section id="validacao" className="card mb-5 p-4">
      <h2 className="text-base font-semibold text-white">Validação histórica: as notas anteciparam alguma coisa?</h2>
      <p className="mt-1 text-xs text-muted">Para cada dia do histórico ({v.from ? v.from.slice(0, 4) : "—"} a {v.to ? v.to.slice(0, 4) : "—"}), pega a nota daquele dia e mede o que o Bitcoin fez nos 30, 90, 180 e 365 dias seguintes. A nota de cada dia só usa dados conhecidos até aquele dia; o futuro entra apenas para medir o resultado. Isso descreve o passado e não promete acerto futuro.</p>
      <div className="mt-3 rounded-md border border-line bg-black/30 p-3 text-xs">
        <p className="font-semibold text-white">Leitura honesta</p>
        <ul className="mt-1 list-disc space-y-1 pl-5 text-muted">
          <li>{good.length ? <>Com evidência estatística favorável: <b className="text-up">{good.join("; ")}</b>.</> : <>Nenhum pilar passou nos critérios de &quot;útil&quot; (correlação acima do ruído, mesmo sinal nas duas metades do histórico e na maioria dos ciclos).</>}</li>
          {inv.length > 0 && <li>Com sinal <b className="text-down">invertido</b> (nota alta antes de retorno pior): {inv.join("; ")}.</li>}
          <li>São {v.tests} testes (nota e pilares × 4 horizontes). Só por acaso, uns {nb(spurious, 1)} deles passariam como &quot;úteis&quot;. Um resultado isolado não prova nada; vale quando se repete em vários horizontes e ciclos.</li>
          <li>Os dias se sobrepõem (a nota de hoje e a de amanhã olham quase o mesmo futuro). Por isso a amostra efetiva é o número de dias dividido pelo horizonte, e a tabela mostra esse número ("amostra efetiva").</li>
        </ul>
      </div>

      <h3 className="mt-4 text-sm font-semibold text-white">Resumo: correlação entre a nota e o retorno futuro</h3>
      <p className="text-[11px] text-muted">Correlação de postos (de −1 a +1). Positiva = nota alta antecedeu retorno maior. O número entre parênteses é a amostra efetiva; abaixo de cerca de 2 dividido pela raiz dela é ruído.</p>
      <div className="mt-1 overflow-x-auto">
        <table className="w-full min-w-[560px] text-xs">
          <thead><tr><th className={th}>Indicador</th>{hs.map((h) => <th key={h} className={th}>{h} dias</th>)}</tr></thead>
          <tbody>
            {v.signals.map((s) => (
              <tr key={s.id} className="border-t border-line">
                <td className="px-2 py-1 text-white">{s.label}<span className="block text-[10px] text-muted">desde {s.from ? s.from.slice(0, 4) : "—"}</span></td>
                {s.horizons.map((h) => <td key={h.h} className="px-2 py-1"><b className={VCOL[h.verdict]}>{icTxt(h.ic)}</b> <span className={VCOL[h.verdict]}>{VTXT[h.verdict]}</span><span className="block text-[10px] text-muted">({nb(h.neff, 0)} amostras{h.icBand !== null ? `, ruído ±${nb(h.icBand, 2)}` : ""})</span></td>)}
              </tr>
            ))}
            <tr className="border-t border-line bg-black/30">
              <td className="px-2 py-1 text-white">Comparação simples: {v.bench.label}<span className="block text-[10px] text-muted">se a nota não ganha disso, ela não agrega</span></td>
              {v.bench.horizons.map((h) => <td key={h.h} className="px-2 py-1"><b className="text-white">{icTxt(h.ic)}</b><span className="block text-[10px] text-muted">acima: {pct(h.above.mean, 0)} · abaixo: {pct(h.below.mean, 0)}</span></td>)}
            </tr>
          </tbody>
        </table>
      </div>

      <h3 className="mt-4 text-sm font-semibold text-white">Detalhe por indicador</h3>
      <p className="text-[11px] text-muted">Abra um indicador para ver o retorno médio e a mediana por faixa de nota, quantos dias terminaram positivos, o resultado em cada ciclo (entre halvings) e nas duas metades do histórico (antes de 2020 e de 2020 em diante).</p>
      <div className="mt-1 space-y-2">
        {v.signals.map((s) => (
          <details key={s.id} className="rounded-md border border-line p-2 text-xs">
            <summary className="cursor-pointer font-semibold text-white">{s.label} <span className="font-normal text-muted">· {nb(s.days)} dias com nota</span></summary>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full min-w-[560px]">
                <thead><tr><th className={th}>Faixa da nota</th>{hs.map((h) => <th key={h} className={th}>{h} dias: média · mediana · % positivos</th>)}</tr></thead>
                <tbody>
                  <tr className="border-t border-line"><td className="px-2 py-1 text-muted">Todos os dias (base)</td>{s.horizons.map((h) => <td key={h.h} className="px-2 py-1 text-muted">{pct(h.base.mean, 0)} · {pct(h.base.median, 0)} · {h.base.pos === null ? "—" : `${nb(h.base.pos * 100, 0)}%`}</td>)}</tr>
                  {s.horizons[0].buckets.map((b, bi) => (
                    <tr key={b.id} className="border-t border-line">
                      <td className="px-2 py-1 text-white">{b.label}</td>
                      {s.horizons.map((h) => { const x = h.buckets[bi]; return <td key={h.h} className="px-2 py-1">{x.n < 30 ? <span className="text-muted">poucos dias ({x.n})</span> : <>{pct(x.mean, 0)} · {pct(x.median, 0)} · {nb((x.pos as number) * 100, 0)}% <span className="text-[10px] text-muted">({nb(x.n)} dias)</span></>}</td>; })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[560px]">
                <thead><tr><th className={th}>Correlação por período</th>{hs.map((h) => <th key={h} className={th}>{h} dias</th>)}</tr></thead>
                <tbody>
                  {s.horizons[0].cycles.map((c, ci) => (
                    <tr key={c.id} className="border-t border-line"><td className="px-2 py-1 text-white">{c.label}</td>{s.horizons.map((h) => { const x = h.cycles[ci]; return <td key={h.h} className="px-2 py-1">{x.n < 120 ? <span className="text-muted">sem dados suficientes</span> : <span className={(x.ic ?? 0) > 0 ? "text-up" : "text-down"}>{icTxt(x.ic)}</span>}</td>; })}</tr>
                  ))}
                  <tr className="border-t border-line"><td className="px-2 py-1 text-white">Até 2019</td>{s.horizons.map((h) => <td key={h.h} className="px-2 py-1">{h.halves.before.n < 120 ? <span className="text-muted">sem dados</span> : icTxt(h.halves.before.ic)}</td>)}</tr>
                  <tr className="border-t border-line"><td className="px-2 py-1 text-white">2020 em diante</td>{s.horizons.map((h) => <td key={h.h} className="px-2 py-1">{h.halves.after.n < 120 ? <span className="text-muted">sem dados</span> : icTxt(h.halves.after.ic)}</td>)}</tr>
                  <tr className="border-t border-line"><td className="px-2 py-1 text-white">Veredito</td>{s.horizons.map((h) => <td key={h.h} className="px-2 py-1"><b className={VCOL[h.verdict]}>{VTXT[h.verdict]}</b><span className="block text-[10px] text-muted">{h.why}</span></td>)}</tr>
                </tbody>
              </table>
            </div>
          </details>
        ))}
      </div>
      <ul className="mt-3 list-disc space-y-1 pl-5 text-[11px] text-muted">
        <li>Os pesos e os limites das notas foram definidos por julgamento, com conhecimento do passado. Esta tela não os reajusta: só mede. Reajustar pesos em cima destes mesmos dados seria enganar a si mesmo (ajuste dentro da amostra).</li>
        <li>O Bitcoin teve só uns 4 ciclos completos. Ciclos curtos, como o de 2024 em diante, e pilares novos (ETFs, derivativos) ficam sem poder estatístico, e a tela mostra isso como &quot;inconclusivo&quot; ou &quot;sem dados&quot;.</li>
        <li>Retornos em dólares, sem custos, sem descontar inflação. Passado não garante futuro, e isto não é recomendação de investimento.</li>
      </ul>
    </section>
  );
}

const dBR = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const mBR = (d: string) => `${d.slice(5, 7)}/${d.slice(0, 4)}`;
const usdP = (v: number) => `US$ ${v.toLocaleString("pt-BR", { maximumFractionDigits: v < 1 ? 2 : 0 })}`;

/** Ciclos do Bitcoin: fases de bull e bear desde o início e uma projeção só por tempo. Descritivo em retrospecto; a projeção é hipótese. */
function CyclesPanel({ c, dates, price }: { c: CyclesOut; dates: string[]; price: (number | null)[] }) {
  const pr = c.projection;
  const lastEnd = c.phases.reduce((m, p) => (p.to > m ? p.to : m), c.asOf);
  const extendTo = new Date(Date.parse(`${lastEnd}T00:00:00Z`) + 120 * 86400000).toISOString().slice(0, 10);
  const halv = [...HALVINGS, ...(pr ? [pr.halving5] : [])];
  const th = "px-2 py-1 text-left font-medium text-muted";
  const done = c.rows.filter((r) => !r.open && r.rise !== null);
  const shrinking = done.length >= 2 && done.every((r, i) => i === 0 || ((r.rise as number) < (done[i - 1].rise as number) && r.drawdown > done[i - 1].drawdown));
  return (
    <section id="ciclos" className="card mb-5 p-4">
      <h2 className="text-base font-semibold text-white">Ciclos do Bitcoin: bull e bear desde o início</h2>
      <p className="mt-1 text-xs text-muted">Verde = bull (do fundo do ciclo até o topo), vermelho = bear (do topo até o fundo seguinte). Os topos e fundos dos ciclos completos são marcados em retrospecto: o topo é o maior preço entre um halving e o seguinte, e o fundo é o menor preço depois dele. Isso só se sabe depois que acontece. O ciclo atual é <b className="text-white">provisório</b>: só vira bear se o preço já caiu pelo menos 30% do topo e o topo tem mais de 60 dias.</p>
      <p className="mt-2 text-xs text-white">Hoje ({dBR(c.asOf)}): ciclo atual em <b className={c.status === "bear" ? "text-down" : c.status === "bull" ? "text-up" : "text-muted"}>{c.status === "bear" ? "bear provisório" : c.status === "bull" ? "bull (topo ainda não confirmado)" : "fase indefinida"}</b>{c.drawdown !== null ? ` · preço ${nb(Math.abs(c.drawdown) * 100, 0)}% ${c.drawdown <= 0 ? "abaixo" : "acima"} do maior preço do ciclo` : ""}.</p>
      <div className="mt-2"><CycleChart dates={dates} price={price} phases={c.phases} halvings={halv} asOf={c.asOf} extendTo={extendTo} /></div>

      <h3 className="mt-4 text-sm font-semibold text-white">Os ciclos medidos</h3>
      <div className="mt-1 overflow-x-auto">
        <table className="w-full min-w-[640px] text-xs">
          <thead><tr><th className={th}>Ciclo</th><th className={th}>Topo</th><th className={th}>Dias do halving ao topo</th><th className={th}>Alta desde o fundo anterior</th><th className={th}>Fundo</th><th className={th}>Dias do topo ao fundo</th><th className={th}>Queda do topo ao fundo</th></tr></thead>
          <tbody>
            {c.rows.map((r) => (
              <tr key={r.n} className="border-t border-line">
                <td className="px-2 py-1 text-white">{r.halving ? `halving de ${r.halving.slice(0, 4)}` : "antes do 1º halving"}{r.open ? " (atual, provisório)" : ""}</td>
                <td className="px-2 py-1">{mBR(r.peak)} · {usdP(r.peakPrice)}</td>
                <td className="px-2 py-1">{r.daysHalvingToPeak === null ? "—" : nb(r.daysHalvingToPeak)}</td>
                <td className="px-2 py-1 text-up">{r.rise === null ? "—" : `+${nb(r.rise * 100, 0)}%`}</td>
                <td className="px-2 py-1">{r.trough ? `${mBR(r.trough)} · ${usdP(r.troughPrice as number)}` : <span className="text-muted">ainda não ocorreu ou não confirmado</span>}</td>
                <td className="px-2 py-1">{r.daysPeakToTrough === null ? "—" : nb(r.daysPeakToTrough)}</td>
                <td className="px-2 py-1 text-down">{r.open && !r.trough ? `${nb(r.drawdown * 100, 0)}% até hoje` : `${nb(r.drawdown * 100, 0)}%`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {shrinking && <p className="mt-1 text-[11px] text-muted">Repare: nos ciclos completos, a alta de cada ciclo foi menor que a do anterior e a queda do bear também ficou menos profunda. É um padrão de poucos ciclos, não uma lei: pode continuar, parar ou virar.</p>}

      {pr ? (
        <div className="mt-4 rounded-md border border-line bg-black/30 p-3 text-xs">
          <p className="font-semibold text-white">Projeção só por tempo (hipótese, não é previsão de preço)</p>
          <p className="mt-1 text-muted">Repete o tempo dos {pr.basis} ciclos completos desde 2012: o topo veio de {nb(pr.offset.min)} a {nb(pr.offset.max)} dias depois do halving (mediana {nb(pr.offset.median)}) e o bear durou de {nb(pr.bear.min)} a {nb(pr.bear.max)} dias (mediana {nb(pr.bear.median)}). O próximo halving é uma estimativa ({dBR(pr.halving5)}).</p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-muted">
            <li>Topo do ciclo atual: {pr.peak4.confirmed ? <b className="text-white">{dBR(pr.peak4.date)} (já ocorreu, é o maior preço do ciclo)</b> : <><b className="text-white">{dBR(pr.peak4.date)}</b> esperado{pr.peak4.min && pr.peak4.max ? ` (faixa ${dBR(pr.peak4.min)} a ${dBR(pr.peak4.max)})` : ""}</>}.</li>
            <li>Fundo do bear atual: <b className="text-white">{dBR(pr.trough4.date)}</b> esperado (faixa {dBR(pr.trough4.min)} a {dBR(pr.trough4.max)}){pr.trough4.date <= c.asOf ? ". Esse prazo típico já passou: se o fundo ainda não se confirmou, o relógio dos ciclos anteriores está atrasado neste ciclo, e o próximo bull abaixo só começa depois de hoje" : ""}.</li>
            <li>Próximo bull: do fundo acima até o topo esperado em <b className="text-white">{dBR(pr.peak5.date)}</b> (faixa {dBR(pr.peak5.min)} a {dBR(pr.peak5.max)}), e o bear seguinte até cerca de {dBR(pr.trough5.date)}.</li>
          </ul>
          <p className="mt-2 text-muted">Cuidado: são só {pr.basis} ciclos, a faixa é larga e o preço pode não obedecer o relógio. Os efeitos do halving podem diminuir com o tempo, e ETFs e juros mudaram o mercado. Datas que já passaram não são redesenhadas: a projeção só começa depois de hoje. Isto não é recomendação de investimento.</p>
        </div>
      ) : <p className="mt-3 text-xs text-muted">Sem ciclos completos suficientes para projetar.</p>}
    </section>
  );
}

function PillarSection({ id, p, intro, color, weight, children, noChart, unavailable }: { id: string; p: PillarOut; intro: string; color: string; weight: number; children?: React.ReactNode; noChart?: boolean; unavailable?: string }) {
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
          <p className="text-sm text-muted">{unavailable ? `${unavailable} Nenhuma nota foi inventada.` : `A parte diária está indisponível agora (${p.reason ?? "fontes sem resposta"}). Nenhuma nota foi inventada; a parte ao vivo continua abaixo e entra na conclusão ao vivo.`}</p>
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
          {!noChart && <div className="mt-3"><TrendChart dates={p.chart.dates} price={p.chart.price} lines={[{ id: id, label: p.title, color, values: p.chart.score }]} defaultDays={id === "etf" || id === "crises" ? 0 : 1095} smoothWin={id === "etf" ? 5 : 3} /></div>}
          <h3 className="mb-1 mt-4 text-sm font-semibold">Variáveis avaliadas</h3>
          <DataGrid mCols={4} template="minmax(0,2fr) minmax(0,0.9fr) minmax(0,0.9fr) minmax(0,0.9fr) minmax(0,0.8fr) minmax(0,0.45fr) minmax(0,2.2fr)"
            cols={[{ label: "Variável" }, { label: "Valor atual" }, { label: "Há 7 dias" }, { label: "Há 30 dias" }, { label: "Sinal" }, { label: "Peso" }, { label: "Regra", wide: true }]}
            rows={groups.flatMap((g): GridRow[] => [{ key: `h-${g}`, heading: g }, ...p.vars.filter((v) => v.group === g).map((v): GridRow => ({
              key: v.id, cells: [v.label, v.value ?? "indisponível", v.value === null ? "—" : v.prev7 ?? "sem histórico", v.value === null ? "—" : v.prev30 ?? "sem histórico", v.weight === 0 ? "não pontua" : sigText(v.signal), v.weight === 0 ? "—" : nb(v.weight, 2), v.note ? `${v.rule} — ${v.note}` : v.rule], tone: ["", "", "", "", sigTone(v.signal)],
            }))])} />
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
      {x.sold && (
        <>
          <h3 className="mb-1 mt-4 text-sm font-semibold">Quem vendeu na queda?</h3>
          <p className="mb-2 text-xs text-white">{x.sold.verdict}</p>
          <DataGrid mCols={2} template="minmax(0,2.2fr) minmax(0,1.1fr) minmax(0,1.2fr) minmax(0,3fr)"
            cols={[{ label: "Grupo" }, { label: "Variação (BTC)" }, { label: "Valor (US$)" }, { label: "Como foi medido", wide: true }]}
            rows={x.sold.rows.map((r): GridRow => ({ key: r.id, cells: [<a href={r.source.url} target="_blank" rel="noopener noreferrer" className="text-gold-soft underline decoration-dotted underline-offset-2" title={`Abrir a fonte: ${r.source.name}`}>{r.label} ↗</a>, r.btc === null ? "indisponível" : `${r.btc > 0 ? "+" : "−"}${nb(Math.abs(r.btc))}`, r.usdMi === null ? "indisponível" : usdMi(r.usdMi, true), `${r.identified ? "identificado por emissor. " : ""}${r.detail}`], tone: ["", soldTone(r), soldTone(r)] }))} />
          <h4 className="mb-1 mt-3 text-xs font-semibold">Nome do grupo = link para a fonte · toque abaixo para ver quem são e como medimos</h4>
          <div className="space-y-1.5">
            {x.sold.rows.map((r) => (
              <details key={r.id} className="rounded-lg border border-line bg-panel-2 px-3 py-2 text-xs">
                <summary className="cursor-pointer">
                  <span className="block font-medium text-white">{r.label}</span>
                  <span className={`mt-1 grid grid-cols-2 gap-x-3 ${soldTone(r)}`}>
                    <span className="text-left">{r.btc === null ? "indisponível" : `${r.btc > 0 ? "+" : "−"}${nb(Math.abs(r.btc))} BTC`}</span>
                    <span className="text-right">{r.usdMi !== null ? usdMi(r.usdMi, true) : "—"}</span>
                  </span>
                </summary>
                <div className="mt-2 space-y-1.5 text-muted">
                  <p><b className="text-white">Quem são:</b> {r.who}</p>
                  <p><b className="text-white">Fonte:</b> <a href={r.source.url} target="_blank" rel="noopener noreferrer" className="text-gold-soft underline">{r.source.name}</a></p>
                  <p><b className="text-white">Como medimos:</b> {r.source.how}</p>
                  {r.members && r.members.length > 0 && (
                    <div>
                      <p className="mb-1 font-semibold text-white">Fundo a fundo no período (identificados)</p>
                      <DataGrid mCols={2} template="minmax(0,3fr) minmax(0,1.2fr)" cols={[{ label: "Fundo (emissor)" }, { label: "Fluxo (US$)" }]}
                        rows={r.members.map((m): GridRow => ({ key: m.name, cells: [m.name, usdMi(m.usdMi, true)], tone: ["", m.usdMi > 0 ? "text-up" : "text-down"] }))} />
                    </div>
                  )}
                </div>
              </details>
            ))}
          </div>
          <ul className="mt-2 list-disc space-y-0.5 pl-5 text-[11px] text-muted">{x.sold.caveats.map((c) => <li key={c}>{c}</li>)}</ul>
        </>
      )}
      <h3 className="mb-1 mt-4 text-sm font-semibold">Quem tem os bitcoins (por faixa de saldo)</h3>
      {x.cohorts.length === 0 ? <p className="text-xs text-muted">Faixas de saldo indisponíveis agora (a fonte não respondeu ou não oferece a métrica no plano gratuito).</p> : (
        <DataGrid mCols={2} template="minmax(0,1.2fr) minmax(0,1.6fr) minmax(0,1.2fr) minmax(0,1fr) minmax(0,0.9fr) minmax(0,0.9fr)"
          cols={[{ label: "Grupo" }, { label: "Faixa", wide: true }, { label: "BTC" }, { label: "% do supply" }, { label: "30 dias" }, { label: "90 dias" }]}
          rows={x.cohorts.map((c): GridRow => ({ key: c.id, cells: [c.label, c.range, c.btc === null ? "indisponível" : nb(c.btc), c.pctSupply === null ? "indisponível" : `${nb(c.pctSupply * 100, 1)}%`, pc(c.ch30), pc(c.ch90)], tone: ["", "", "", "", chTone(c.ch30), chTone(c.ch90)] }))} />
      )}
      <p className="mt-1 text-[11px] text-muted">Saldo no endereço, não identidade: a faixa de baleias inclui corretoras, custodiantes de ETFs e tesourarias. Saldo nas corretoras: <b>{x.exchangeBtc === null ? "indisponível" : `${nb(x.exchangeBtc)} BTC`}</b> · Stablecoins em circulação: <b>{usdBi(x.stableUsd)}</b>{x.dominance !== null && <> · Dominância do BTC: <b>{nb(x.dominance, 1)}%</b></>}.</p>
      <h3 className="mb-1 mt-4 text-sm font-semibold">Tesourarias de empresas públicas</h3>
      {!x.treasuries ? <p className="text-xs text-muted">Lista indisponível agora (a CoinGecko não respondeu). Nada foi estimado.</p> : (
        <>
          <p className="mb-1 text-[11px] text-muted">Total: {x.treasuries.totalBtc === null ? "indisponível" : `${nb(x.treasuries.totalBtc)} BTC`} · {usdBi(x.treasuries.totalUsd)}. Fonte: CoinGecko, recalculado a cada 6 horas; o preço médio muda quando a empresa divulga novas compras. Preço médio = custo total de compra ÷ BTC. Não pontua; sem histórico diário.</p>
          <DataGrid mCols={3} template="minmax(0,2.6fr) minmax(0,0.6fr) minmax(0,1fr) minmax(0,1.1fr) minmax(0,1.2fr) minmax(0,1.1fr) minmax(0,0.9fr)"
            cols={[{ label: "Empresa" }, { label: "País" }, { label: "BTC" }, { label: "Valor" }, { label: "Preço médio de compra" }, { label: "Lucro/prejuízo" }, { label: "% do supply" }]}
            rows={x.treasuries.companies.slice(0, 12).map((c): GridRow => ({ key: c.name, cells: [<>{c.name}{c.symbol ? <span className="text-muted"> ({c.symbol})</span> : null}</>, c.country ?? "—", nb(c.btc), usdBi(c.valueUsd), c.avgPrice === null ? "indisponível" : `US$ ${nb(c.avgPrice)}`, pc(c.pnlPct), c.pctSupply === null ? "—" : `${nb(c.pctSupply, 2)}%`], tone: ["", "", "", "", "", chTone(c.pnlPct)] }))} />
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
      <PageTitle title="Bitcoin Intelligence" subtitle="Oito diagnósticos em uma só leitura: on-chain, análise técnica, ETFs, rotação de capital, derivativos, liquidez/macro, pós-quântico e o termômetro de crises e bolhas. Cada um mostra as variáveis avaliadas; no fim, a síntese." />
    </>
  );
  if (!isPro) return <>{head}<Locked feature="Bitcoin Intelligence" text="Síntese on-chain + análise técnica + ETFs + rotação de capital + derivativos + macro + pós-quântico + termômetro de crises e bolhas, com gráficos e todas as variáveis avaliadas, no plano Premium." /></>;

  const t = await loadTendencia();
  if (!t.data) return <>{head}<DataStatus result={t} source="Coin Metrics e Farside" /><p className="card p-4 text-sm text-muted">Sem dados suficientes agora. Nada é simulado: assim que as fontes responderem, a página volta sozinha.</p></>;
  const d = t.data, f = d.final;
  const pills = [d.pillars.chain, d.pillars.ta, d.pillars.etf, d.pillars.flow, d.pillars.deriv, d.pillars.macro, d.pillars.quantum, d.pillars.crises];
  const first = d.pillars.etf.chart.dates;
  const resumo = buildResumo(d.pillars, f.score, d.flowExtra?.trava ?? false);
  const liveScores = { chain: d.pillars.chain.score, ta: d.pillars.ta.score, etf: d.pillars.etf.score, flowStructural: d.pillars.flow.score, deriv: d.pillars.deriv.score, macro: d.pillars.macro.score, quantum: d.pillars.quantum.score, crises: d.pillars.crises.score };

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
        <h2 className="mb-1 font-semibold">Conclusão: os oito juntos</h2>
        <div className="grid items-center gap-x-6 gap-y-3 sm:grid-cols-[280px_1fr]">
          <div className="mx-auto w-full max-w-[280px]"><LiveHeadline part="gauge" scores={liveScores} /></div>
          <div className="space-y-1.5 text-sm">
            <LiveHeadline part="text" scores={liveScores} />
            <p className="text-muted">{f.note}</p>
            {f.confidence !== null && <p className="text-xs text-muted">Confiança da síntese: {f.confidence}% (cobertura de dados ponderada pelos pesos).</p>}
          </div>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
          {pills.map((p, i) => (
            <a key={p.id} href={`#${p.id}`} className={`${i === pills.length - 1 && pills.length % 2 === 1 ? "col-span-2 sm:col-span-1" : ""} ${i === 4 && pills.length === 7 ? "sm:col-start-2 lg:col-start-auto" : ""} flex min-h-[132px] flex-col items-center justify-between rounded-lg border border-line border-t-2 bg-panel-2 px-2 py-3 text-center`} style={{ borderTopColor: PILLAR_COLOR[p.id] }}>
              <p className="flex h-8 items-center justify-center text-[11px] font-semibold uppercase leading-tight tracking-wide text-muted">{PILLAR_SHORT[p.id]}</p>
              <p className={`text-3xl font-semibold leading-none ${tone(p.score)}`}>{p.score === null ? "—" : nb(p.score)}</p>
              <div>
                <p className="text-xs text-white">{p.band ?? "indisponível"}</p>
                <p className="text-[10px] text-muted">peso {Math.round(PILLAR_WEIGHTS[p.id] * 100)}%</p>
              </div>
            </a>
          ))}
        </div>
        <div className="mt-4 rounded-xl border border-gold/40 bg-panel-2 p-3 text-xs">
          <h3 className="mb-1 text-sm font-semibold">Resumo da leitura</h3>
          <p className="text-sm text-white"><b className={tone(f.score)}>{resumo.overallBand ?? "indisponível"}</b>{f.score !== null && <span className="text-muted"> · nota {nb(f.score)} de 100 (na abertura da página)</span>}</p>
          <p className="mt-1 text-muted">{resumo.overallMeaning}</p>
          <p className="mb-1 mt-2 font-semibold text-white">Por que essa nota</p>
          <ul className="list-disc space-y-0.5 pl-5 text-muted">{resumo.overallWhy.map((t) => <li key={t}>{t}</li>)}</ul>
          <p className="mb-1 mt-3 font-semibold text-white">O que cada pilar indica</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {resumo.pillars.map((q, i) => (
              <div key={q.id} className={`${i === resumo.pillars.length - 1 && resumo.pillars.length % 2 === 1 ? "sm:col-span-2" : ""} rounded-lg border border-line p-2`} style={{ borderTopColor: PILLAR_COLOR[q.id], borderTopWidth: 2 }}>
                <p className="font-semibold text-white">{PILLAR_SHORT[q.id]} · <span className={tone(q.score)}>{q.score === null ? "indisponível" : `${nb(q.score)} · ${q.band}`}</span></p>
                <p className="mt-0.5 text-muted">{q.meaning}</p>
                {q.because.length > 0 && <p className="mt-1 text-muted"><b className="text-white">Principais motivos:</b> {q.because.join("; ")}.</p>}
                {q.against.length > 0 && <p className="mt-0.5 text-muted"><b className="text-white">Contra essa leitura:</b> {q.against.join("; ")}.</p>}
                {q.note && <p className="mt-0.5 text-gold-soft">{q.note}</p>}
              </div>
            ))}
          </div>
          {resumo.whatChanges.length > 0 && (
            <>
              <p className="mb-1 mt-3 font-semibold text-white">O que mudaria essa leitura</p>
              <ul className="list-disc space-y-0.5 pl-5 text-muted">{resumo.whatChanges.map((t) => <li key={t}>{t}</li>)}</ul>
            </>
          )}
          <p className="mb-1 mt-3 font-semibold text-white">Como ler a nota (de 0 a 100)</p>
          <DataGrid mCols={2} template="minmax(0,1.2fr) minmax(0,0.8fr) minmax(0,4fr)" cols={[{ label: "Faixa" }, { label: "Nota" }, { label: "O que significa", wide: true }]}
            rows={BAND_LEGEND.map((b): GridRow => ({ key: b.band, cells: [`${b.title} (${b.band})`, b.range, b.text], tone: [b.band === resumo.overallBand ? "text-gold-soft" : ""] }))} />
          <ul className="mt-2 list-disc space-y-0.5 pl-5 text-[11px] text-muted">{resumo.caveats.map((t) => <li key={t}>{t}</li>)}</ul>
        </div>
        <div className="mt-4">
          <h3 className="mb-1 text-sm font-semibold">Os oito pilares e a síntese desde o início do Bitcoin</h3>
          <TrendChart dates={f.dates} price={f.price} defaultDays={0} smoothWin={7} thin corrWinner phases={(d.cycles?.phases ?? []).filter((x) => !x.projected)} lines={[
            { id: "total", label: "Bitcoin Intelligence", color: "#f8fafc", values: f.series.total, width: 2.6 },
            { id: "chain", label: "On-chain", color: "#38bdf8", values: f.series.chain, width: 1.6 },
            { id: "ta", label: "Análise técnica", color: "#a78bfa", values: f.series.ta },
            { id: "etf", label: "ETFs", color: "#22c55e", values: f.series.etf },
            { id: "flow", label: "Rotação de capital", color: "#f59e0b", values: f.series.flow },
            { id: "deriv", label: "Derivativos", color: "#ec4899", values: f.series.deriv },
            { id: "macro", label: "Macro", color: "#14b8a6", values: f.series.macro },
            { id: "quantum", label: "Pós-quântico", color: "#a3e635", values: f.series.quantum },
            { id: "crises", label: "Crises e bolhas", color: "#f87171", values: f.series.crises },
          ]} />
          <p className="mt-2 text-[11px] text-muted">Histórico completo ({f.dates.length ? br(f.dates[0]) : "—"} em diante; antes de 2018 o gráfico mostra um ponto a cada 3 dias). Cada pilar começa quando seus dados começam (ETFs: {first.length ? br(first[0]) : "—"}, início dos fundos spot nos EUA); em cada data a síntese usa só os pilares que já têm dado, com os pesos redistribuídos, e só aparece quando eles somam pelo menos 50% do peso. Por isso o começo da linha branca depende de quando os pilares passam a existir. "Maior correlação com o preço" é o pilar cuja nota mais acompanha o preço do BTC (correlação de Pearson, nível) dentro do período escolhido; é descritivo e não prova causalidade. Faixas: 0–20 baixa forte · 20–40 baixa · 40–60 neutra · 60–80 alta · 80–100 alta forte.</p>
        </div>
      </section>

      <PillarSection id="chain" p={d.pillars.chain} color="#38bdf8" weight={PILLAR_WEIGHTS.chain} intro="Valuation do ciclo, detentores de curto e longo prazo, modelos de preço e saúde da rede de mineração. Nota alta = valuation e rede favoráveis; nota baixa = sinais de risco de ciclo." />
      <PillarSection id="ta" p={d.pillars.ta} color="#a78bfa" weight={PILLAR_WEIGHTS.ta} intro="Tendência, momentum e sobrecompra/sobrevenda calculados só com o fechamento diário do Bitcoin (diário, semanal e mensal). Indicadores que exigem máxima, mínima ou volume não são avaliados." />
      <PillarSection id="etf" p={d.pillars.etf} color="#22c55e" weight={PILLAR_WEIGHTS.etf} intro="Conclusão do ECCI: fluxo dos ETFs spot dos EUA, estrutura dos fundos e relação entre preço e fluxo. Nota alta = entrada de capital consistente; nota baixa = saída consistente." />

      <PillarSection id="flow" noChart p={d.pillars.flow} color="#f59e0b" weight={PILLAR_WEIGHTS.flow} intro="Quem compra e quem vende: saldo por faixa de carteira (baleias, tubarões, médios, varejo), saldo nas corretoras e rotação de capital via stablecoins. A parte diária vem das fontes abaixo; a parte ao vivo (ordens por tamanho, maiores traders, prêmio Coinbase) mistura 30% da nota, em tempo real.">
        {d.flowExtra && <WhoIsWho x={d.flowExtra} />}
        <LiveFlowPanel structural={d.pillars.flow.score} />
      </PillarSection>

      <PillarSection id="deriv" noChart p={d.pillars.deriv} color="#ec4899" weight={PILLAR_WEIGHTS.deriv} unavailable="A Deribit não respondeu agora." intro="Posicionamento alavancado e proteção. Futuros: taxa de financiamento (quem paga a quem), basis (prêmio do futuro sobre o à vista), interesse em aberto contra o preço e profundidade do livro. Opções: put/call, skew (quanto custa a proteção contra queda), volatilidade implícita (DVOL), estrutura a termo e gamma estimado. Nota alta = alavancagem saudável e pouca proteção cara; nota baixa = excesso de alavancagem, medo precificado ou volatilidade de estresse.">
        {d.derivExtra && <DerivNote x={d.derivExtra} />}
      </PillarSection>

      <PillarSection id="macro" p={d.pillars.macro} color="#14b8a6" weight={PILLAR_WEIGHTS.macro} unavailable="O FRED não respondeu agora." intro="O ambiente em que o Bitcoin opera. Liquidez do dólar (balanço do Fed menos Tesouro e reverse repo, M2), dólar e juros reais (custo de oportunidade), estresse (spread de crédito, VIX, stablecoins) e o quanto o Bitcoin anda junto com as ações. Nota alta = liquidez e risco favoráveis; nota baixa = liquidez apertando ou estresse.">
        {d.macroExtra && <MacroNote x={d.macroExtra} />}
      </PillarSection>

      <PillarSection id="quantum" noChart p={d.pillars.quantum} color="#a3e635" weight={PILLAR_WEIGHTS.quantum} unavailable="O GitHub e o Delving Bitcoin não responderam agora." intro="O quanto o Bitcoin está se preparando para a computação quântica: propostas de BIP resistentes a quântica (como o BIP-360) em andamento no GitHub, discussão técnica no Delving Bitcoin e a pressão das manchetes. Mede atividade, não risco real.">
        {d.quantumExtra && <QuantumNote x={d.quantumExtra} />}
      </PillarSection>

      <PillarSection id="crises" p={d.pillars.crises} color="#f87171" weight={PILLAR_WEIGHTS.crises} unavailable="As fontes do termômetro (FRED/BIS, Banco Central e Shiller) não responderam agora." intro="Mede a fragilidade do sistema financeiro, para antecipar crises e estouros de bolha: valuation das ações (CAPE), crédito e dívida em relação ao PIB e à renda, preço dos imóveis, emissão de moeda (base monetária do Brasil e dos EUA), estresse e recessão nos EUA e o canal de contágio dos EUA para o Brasil. Nota alta = sistema folgado (favorável); nota baixa = fragilidade alta. Mede vulnerabilidade, não a data de uma crise: bolhas podem durar anos. O gráfico vai desde 2000 (a linha amarela do Bitcoin só existe depois de 2009), então dá para ver como o termômetro se comportou em 2008.">
        {d.crisesExtra && <CrisesNote x={d.crisesExtra} score={d.pillars.crises.available ? d.pillars.crises.score : null} />}
      </PillarSection>

      {d.cycles && Array.isArray(d.cycles.phases) && d.cycles.phases.length > 0 && <CyclesPanel c={d.cycles} dates={f.dates} price={f.price} />}
      {d.validation && Array.isArray(d.validation.signals) && <ValidationPanel v={d.validation} />}

      <details className="card mb-5 p-4 text-xs text-muted">
        <summary className="cursor-pointer text-sm font-semibold text-white">Metodologia e limites</summary>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>Cada variável vira um sinal de −1 (baixa) a +1 (alta) por regra fixa e visível na tabela. A nota do pilar é a média ponderada dos sinais disponíveis, convertida para 0–100 (50 = neutro). Variável sem dado sai da conta e reduz a confiança; nunca vira zero.</li>
          <li>Pesos da síntese: on-chain {PILLAR_WEIGHTS.chain * 100}%, análise técnica {PILLAR_WEIGHTS.ta * 100}%, ETFs {PILLAR_WEIGHTS.etf * 100}%, participantes e rotação de capital {PILLAR_WEIGHTS.flow * 100}%, derivativos {PILLAR_WEIGHTS.deriv * 100}%, liquidez e macro {PILLAR_WEIGHTS.macro * 100}%, pós-quântico {PILLAR_WEIGHTS.quantum * 100}%, termômetro de crises e bolhas {PILLAR_WEIGHTS.crises * 100}%. São hipóteses iniciais, não calibradas.</li>
          <li>Os pilares medem coisas diferentes: valuation (on-chain) pode estar favorável enquanto a tendência (análise técnica) está de queda. Quando divergem, a nota final fica perto de 50 e o aviso de divergência aparece; leia cada pilar.</li>
          <li>Sem olhar o futuro: cada nota só usa dados conhecidos até a data; semanas e meses só entram depois de encerrados. Limiares e faixas não foram otimizados nem validados por backtest.</li>
          <li>Participantes: não há nomes de carteiras por endereço (base paga); o ao vivo só existe com a página aberta e usa o tamanho da ordem como indicador, não a identidade. Fontes gratuitas: o preço vem só com fechamento diário (sem máxima, mínima e volume). Dados de detentores de curto e longo prazo cobrem só os últimos 4 anos.</li>
        </ul>
      </details>
      <Disclaimer />
    </>
  );
}
