import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { getWhales } from "@/lib/whales";
import { explorerUrl, short } from "@/lib/whales-calc";
import { DataStatus, Disclaimer, PageTitle } from "@/components/ui";
import { dateTime, usdCompact } from "@/lib/format";

export const dynamic = "force-dynamic";
export const metadata = { title: "Whale Alert" };

const MINS = [100_000, 1_000_000, 5_000_000, 10_000_000];
const CHAINS = [{ id: "", label: "Todas" }, { id: "bitcoin", label: "Bitcoin" }, { id: "ethereum", label: "Ethereum" }, { id: "dormentes", label: "💤 Moedas paradas" }];

export default async function WhalePage({ searchParams }: { searchParams: Promise<{ rede?: string; min?: string }> }) {
  await requireUser();
  const sp = await searchParams;
  const min = MINS.includes(Number(sp.min)) ? Number(sp.min) : 1_000_000;
  const rede = CHAINS.some((c) => c.id === sp.rede) ? sp.rede! : "";
  const res = await getWhales(min);
  const all = res.data?.whales ?? [];
  const rows = all
    .filter((w) => (rede === "dormentes" ? w.dormantYears !== undefined : !rede || w.chain === rede))
    .filter((w) => w.usd >= min || w.dormantYears !== undefined)
    .slice(0, 60);
  const href = (r: string, m: number) => `/painel/cripto/whale-alert?${new URLSearchParams({ ...(r ? { rede: r } : {}), min: String(m) })}`;
  const pill = (on: boolean) => `rounded-full border px-3 py-1 text-xs font-semibold ${on ? "border-gold bg-gold/15 text-gold-soft" : "border-line text-muted hover:text-white"}`;
  const errors = res.data?.errors ?? [];

  return (
    <div className="text-center">
      <PageTitle title="Whale Alert" subtitle="Transferências gigantes de cripto: para onde as baleias estão movendo dinheiro." />
      <DataStatus result={res} source={res.data?.source ?? "Whale Alert / Blockchair"} />
      <div className="mb-2 flex flex-wrap items-center justify-center gap-2">
        {CHAINS.map((c) => <Link key={c.id} href={href(c.id, min)} className={pill(c.id === rede)}>{c.label}</Link>)}
      </div>
      <div className="mb-4 flex flex-wrap items-center justify-center gap-2">
        {MINS.map((m) => <Link key={m} href={href(rede, m)} className={pill(m === min)}>≥ {usdCompact(m).replace(".00", "")}</Link>)}
      </div>
      {errors.length > 0 && <p className="mb-3 rounded-lg border border-gold/40 bg-gold/10 px-3 py-2 text-xs text-gold-soft">Parte da fonte não respondeu agora: {errors.join(" · ")}.</p>}

      {res.data && rows.length === 0 && <p className="card p-4 text-sm text-muted">Nenhuma transferência encontrada com esses filtros. Tente um valor menor ou outra rede.</p>}
      {rows.length > 0 && (
        <div className="card overflow-x-auto">
          <table className="data compact w-full text-center">
            <thead><tr><th className="!text-center">Quando</th><th className="!text-center">Rede</th><th className="!text-center">Quantidade</th><th className="!text-center">Valor</th><th className="!text-center">Detalhe</th><th className="!text-center" /></tr></thead>
            <tbody>
              {rows.map((w) => (
                <tr key={`${w.chain}${w.hash}`}>
                  <td className="whitespace-nowrap !text-center">{dateTime(w.time)}</td>
                  <td className="!text-center">{w.symbol || w.chain}</td>
                  <td className="!text-center">{w.amount === null ? "—" : w.amount.toLocaleString("pt-BR", { maximumFractionDigits: w.amount >= 100 ? 0 : 2 })}</td>
                  <td className="!text-center font-semibold text-gold-soft">{usdCompact(w.usd)}</td>
                  <td className="whitespace-normal !text-center text-xs text-muted">
                    {w.dormantYears !== undefined && <span className="mb-1 block font-semibold text-gold-soft">{w.satoshiEra ? "💤 Era Satoshi" : "💤 Moedas paradas"} · {Math.round(w.dormantYears)} anos</span>}
                    {w.from || w.to ? `${short(w.from)} → ${short(w.to)}` : w.note ?? "—"}
                  </td>
                  <td className="!text-center"><a href={explorerUrl(w)} target="_blank" rel="noopener noreferrer nofollow" className="text-xs font-semibold text-gold-soft hover:underline">ver ↗</a></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-3 text-xs text-muted">Valores em dólar ao preço atual da moeda. “Ver” abre o detalhe no site da <a className="underline" href="https://whale-alert.io" target="_blank" rel="noopener noreferrer">Whale Alert</a>, onde a lista é mais completa.</p>
      <Disclaimer />
    </div>
  );
}
