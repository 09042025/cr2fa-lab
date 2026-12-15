import { requireUser } from "@/lib/auth";
import { CopyPrompt } from "@/components/CopyPrompt";
import { PageTitle } from "@/components/ui";
import { ECCI_PROMPT } from "@/lib/ecci-prompt";

export const metadata = { title: "Prompt de análise de ETFs (ECCI)" };

export default async function PromptEtfPage() {
  await requireUser();
  return (
    <>
      <PageTitle title="Prompt de análise de ETFs — ECCI" subtitle="ETF Capital Cycle Index: prompt mestre para o Claude Code construir a análise quantitativa dos fluxos dos ETFs de Bitcoin. Copie e cole no Claude Code, com acesso ao repositório do site." />
      <div className="max-w-4xl space-y-4">
        <div className="card p-4 text-sm text-muted">
          <p>O prompt manda o Claude começar pela <b>Fase 0</b>: inspecionar o repositório, validar as fontes de dados e apresentar um plano antes de mexer em qualquer arquivo. Nada vai para produção sem a sua aprovação.</p>
        </div>
        <CopyPrompt text={ECCI_PROMPT} />
        <pre id="ecci-prompt" className="card max-h-[70vh] overflow-auto whitespace-pre-wrap break-words p-4 text-xs leading-6">{ECCI_PROMPT}</pre>
        <CopyPrompt text={ECCI_PROMPT} />
        <p className="text-xs text-muted">Finalidade informativa e educacional. Não constitui recomendação individual de investimento.</p>
      </div>
    </>
  );
}
