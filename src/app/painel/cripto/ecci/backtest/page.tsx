import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { loadEcci } from "@/lib/ecci";
import { runBacktests, PERIODS, HORIZONS, MIN_N } from "@/lib/ecci-backtest";
import { DataStatus, Disclaimer, Locked, PageTitle } from "@/components/ui";

export const dynamic = "force-dynamic";

const f = (v: number | null, d = 2) => (v === null ? "—" : v.toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d }));
const pf = (v: number | null) => (v === null ? "—" : v < 0.001 ? "<0,001" : f(v, 3));
const br = (iso: string) => iso.split("-").reverse().join("/");
const vTone = (v: string) => (v.startsWith("Evidência a favor") ? "text-up" : v.startsWith("Evidência CONTRÁRIA") ? "text-down" : "text-muted");

export default async function BacktestPage() {
  const user = await requireUser();
  const isPro = user.plan === "pro";
  const d = await loadEcci();
  const head = (
    <>
      <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-gold-soft">NIZA INVEST RESEARCH</p>
      <PageTitle title="ECCI — Backtesting das hipóteses" subtitle="As 16 hipóteses do projeto submetidas a teste estatístico, incluindo as que não resistem. Resultado histórico não é garantia de retorno futuro." />
    </>
  );
  if (!isPro) return <>{head}<Locked feature="Backtesting do ECCI" text="Testes estatísticos das hipóteses sobre fluxos dos ETFs e preço do Bitcoin no plano Premium." /></>;
  if (!d.ready) return <>{head}<DataStatus result={d.etf} source="Farside Investors (fluxos dos ETFs)" /><p className="card p-4 text-sm text-muted">Sem dados suficientes agora. Nada é simulado.</p></>;
  const r = runBacktests(d.days);
  if (!r) return <>{head}<p className="card p-4 text-sm text-muted">Histórico curto demais para testar (menos de 120 pregões).</p></>;

  const counts = { favor: 0, contra: 0, none: 0 };
  r.hypotheses.flatMap((h) => h.tests).forEach((t) => { if (t.verdict.startsWith("Evidência a favor")) counts.favor++; else if (t.verdict.startsWith("Evidência CONTRÁRIA")) counts.contra++; else counts.none++; });

  return (
    <>
      {head}
      <p className="mb-3 text-sm"><Link href="/painel/cripto/ecci" className="text-gold-soft underline">← Voltar ao ECCI</Link></p>
      <section className="card mb-4 p-4 text-sm">
        <p><b>{r.n}</b> testes sobre <b>{d.days.length}</b> pregões ({br(r.first)} a {br(r.last)}). Com correção de múltiplos testes (Holm): <b>{counts.favor}</b> a favor da direção esperada, <b>{counts.contra}</b> contrários, <b>{counts.none}</b> sem evidência ou com amostra insuficiente.</p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-muted">
          <li>Sem look-ahead: o sinal do dia t só vale para entrada no fechamento de t+1 (o fluxo sai depois do fechamento).</li>
          <li>Eventos sobrepostos são removidos (separação mínima igual ao horizonte). Amostra abaixo de {MIN_N} é marcada como insuficiente.</li>
          <li>Períodos: {PERIODS.calib}; {PERIODS.eval}; {PERIODS.prosp} (ainda sem dados). 2026 já pode ter influenciado as hipóteses.</li>
          <li>Não incluídos: custos, slippage, benchmarks de estratégia (buy and hold, DCA, média de 200 dias), bootstrap em blocos e walk-forward. Ficam para a próxima etapa; hoje o motor compara cada condição com o comportamento médio de todos os dias.</li>
          <li>Correlação não é causalidade. “Evidência” aqui significa diferença estatística no passado, não sinal de compra ou venda.</li>
        </ul>
      </section>

      {r.hypotheses.map((h) => (
        <section key={h.id} className="card mb-3 p-4">
          <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-semibold">{h.id} — {h.title}</h2>
            <span className={`text-xs ${h.status === "testada" ? "text-up" : h.status === "parcial" ? "text-gold-soft" : "text-muted"}`}>{h.status === "indisponível" ? "Indisponível" : h.status === "parcial" ? "Testada (parcial)" : "Testada"}</span>
          </div>
          <p className="mb-2 text-xs text-muted">{h.note}</p>
          {h.tests.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-xs">
                <thead><tr className="text-left text-muted"><th className="py-1">Teste</th><th>n</th><th>Evento</th><th>Base</th><th>Diferença (IC 95%)</th><th>d</th><th>p</th><th>p ajust.</th><th>2024–25 / 2026 (dif., n)</th><th>Resultado</th></tr></thead>
                <tbody>
                  {h.tests.map((t) => (
                    <tr key={t.key} className="border-t border-line align-top">
                      <td className="py-1">{t.label}<div className="text-[10px] text-muted">{t.metric}</div></td>
                      <td>{t.n}</td><td>{f(t.meanEvent)}</td><td>{f(t.meanBase)}</td>
                      <td>{f(t.diff)}{t.ci ? ` (${f(t.ci[0])} a ${f(t.ci[1])})` : ""}</td>
                      <td>{f(t.d)}</td><td>{pf(t.p)}</td><td>{pf(t.pAdj)}</td>
                      <td>{f(t.periods.calib.diff, 1)} ({t.periods.calib.n}) / {f(t.periods.eval.diff, 1)} ({t.periods.eval.n})</td>
                      <td className={vTone(t.verdict)}>{t.verdict}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {h.lags && (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[480px] text-center text-xs">
                <thead><tr className="text-muted"><th className="py-1 text-left">Defasagem k (dias)</th>{h.lags.map((l) => <th key={l.k}>{l.k > 0 ? `+${l.k}` : l.k}</th>)}</tr></thead>
                <tbody>
                  <tr className="border-t border-line"><td className="py-1 text-left">Pearson</td>{h.lags.map((l) => <td key={l.k} className={l.sig ? "font-semibold text-gold-soft" : ""}>{f(l.pearson, 2)}</td>)}</tr>
                  <tr className="border-t border-line"><td className="py-1 text-left">Spearman</td>{h.lags.map((l) => <td key={l.k}>{f(l.spearman, 2)}</td>)}</tr>
                </tbody>
              </table>
              <p className="mt-2 text-xs text-muted">Em destaque: acima do limite de significância aproximado. Leitura: {(() => {
                const sigPos = h.lags.filter((l) => l.k > 0 && l.sig), sigNeg = h.lags.filter((l) => l.k < 0 && l.sig);
                if (sigPos.length && !sigNeg.length) return "há correlação com retornos futuros (indício de antecipação), a confirmar fora da amostra.";
                if (sigNeg.length && !sigPos.length) return "a correlação aparece com retornos passados: os fluxos parecem reagir ao preço.";
                if (sigNeg.length && sigPos.length) return "há correlação nos dois lados: reação ao preço e possível antecipação.";
                return "nenhuma defasagem passa do limite: sem evidência de antecipação nem de reação além do mesmo dia.";
              })()}</p>
            </div>
          )}
        </section>
      ))}
      <p className="mb-2 text-[11px] text-muted">Horizontes de retorno testados: {HORIZONS.join(", ")} pregões (126 pregões só quando houver amostra suficiente). Fontes: Farside (fluxos) e Coin Metrics (preço). Versão da metodologia ECCI 0.1.0-parcial.</p>
      <Disclaimer />
    </>
  );
}
