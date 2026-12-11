import { requireUser } from "@/lib/auth";
import { AaveSimulator } from "@/components/AaveSimulator";
import { PageTitle } from "@/components/ui";

export default async function AavePage() {
  await requireUser();
  return (
    <>
      <PageTitle title="Simulador de liquidação na Aave" subtitle="Teste níveis de Health Factor, preços do Bitcoin e amortizações da dívida para ver até onde o preço pode cair antes da liquidação." />
      <div className="max-w-2xl"><AaveSimulator /></div>
    </>
  );
}
