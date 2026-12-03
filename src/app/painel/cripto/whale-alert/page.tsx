import { requireUser } from "@/lib/auth";
import { getWhales } from "@/lib/whales";
import { explorerUrl, short } from "@/lib/whales-calc";
import { DataStatus, Disclaimer, PageTitle } from "@/components/ui";
import { dateTime, usdCompact } from "@/lib/format";
import Link from "next/link";

export const dynamic = "force-dynamic";
export const metadata = { title: "Whale Alert" };

const MINS = [100_000, 1_000_000, 5_000_000, 10_000_000];
const CHAINS = [{ id: "", label: "Todas" }, { id: "bitcoin", label: "Bitcoin" }, { id: "ethereum", label: "Ethereum" }];

export default async function WhalePage({ searchParams }: { searchParams: Promise<{ rede?: string; min?: string }> }) {
  await requireUser();
  const sp = await searchParams;
  const min = MINS.includes(Number(sp.min)) ? Number(sp.min) : 1_000_000;
  const rede = CHAINS.some((c) => c.id === sp.rede) ? sp.rede! : "";
  const res = await getWhales();
  const all = res.data?.whales ?? [];
  const rows = all.filter((w) => w.usd >= min && (!rede || w.chain === rede)).slice(0, 60);
  const href = (r: string, m: number) => `/painel/cripto/whale-alert?${new URLSearchParams({ ...(r ? { rede: r } : {}), min: String(m) })}`;
  const pill = (on: boolean) => `rounded-full border px-3 py-1 text-xs font-semibold ${on ? "border-gold bg-gold/15 text-gold-soft" : "border-line text-muted hover:text-white"}`;

  return (
    <>
      <PageTitle title="Whale Alert" subtitle="Transferências gigantes de cripto nas últimas horas: para onde as baleias estão movendo dinheiro." />
      <DataStatus result={res} source={res.data?.source ?? "Whale Alert / Blockchair"} />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {CHAINS.map((c) => <Link key={c.id} href={href(c.id, min)} className={pill(c.id === rede)}>{c.label}</Link>)}
        <span className="mx-1 text-muted">·</span>
        {MINS.map((m) => <Link key={m} href={href(rede, m)} className={pill(m === min)}>≥ {usdCompact(m)}</Link>)}
      </div>

      {res.data && rows.length === 0 && <p className="card p-4 text-sm text-muted">Nenhuma transferência acima de {usdCompact(min)} no período. Tente um valor menor.</p>}
      {rows.length > 0 && (
        <div className="card overflow-x-auto">
          <table className="data compact w-full">
            <thead><tr><th>Quando</th><th>Rede</th><th className="num">Quantidade</th><th className="num">Valor</th><th>Origem → destino</th><th /></tr></thead>
            <tbody>
              {rows.map((w) => (
                <tr key={`${w.chain}${w.hash}`}>
                  <td className="whitespace-nowrap">{dateTime(w.time)}</td>
                  <td>{w.symbol || w.chain}</td>
                  <td className="num">{w.amount === null ? "—" : w.amount.toLocaleString("pt-BR", { maximumFractionDigits: w.amount >= 100 ? 0 : 2 })}</td>
                  <td className="num font-semibold text-gold-soft">{usdCompact(w.usd)}</td>
                  <td className="whitespace-normal text-xs text-muted">{w.from || w.to ? `${short(w.from)} → ${short(w.to)}` : w.note ?? "—"}</td>
                  <td><a href={explorerUrl(w)} target="_blank" rel="noopener noreferrer nofollow" className="text-xs font-semibold text-gold-soft hover:underline">ver ↗</a></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-3 text-xs text-muted">Valores em dólar, no momento da transferência. “Ver” abre os detalhes no site da <a className="underline" href="https://whale-alert.io" target="_blank" rel="noopener noreferrer">Whale Alert</a>.</p>
      <Disclaimer />
    </>
  );
}
