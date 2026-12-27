import { PILLAR_WEIGHTS, bandOf, type PillarId, type VarRow } from "./tendencia";

/** Texto do resumo da Tendência Consolidada, 100% por regras a partir dos números da página (nada é escrito por IA nem inventado). */
export const BAND_LEGEND: { band: string; range: string; title: string; text: string }[] = [
  { band: "Baixa forte", range: "0 a 20", title: "Queda forte", text: "Quase todos os sinais apontam para baixo: tendência, dinheiro e valuation negativos ao mesmo tempo." },
  { band: "Baixa", range: "20 a 40", title: "Tendência de queda", text: "Predominam sinais de queda, ainda que alguns indicadores apontem a favor." },
  { band: "Neutra", range: "40 a 60", title: "Neutra", text: "Sinais equilibrados ou contraditórios: sem direção clara." },
  { band: "Alta", range: "60 a 80", title: "Tendência de alta", text: "Predominam sinais de alta, ainda que alguns indicadores apontem contra." },
  { band: "Alta forte", range: "80 a 100", title: "Alta forte", text: "Quase todos os sinais apontam para cima ao mesmo tempo." },
];

const TITLE: Record<PillarId, string> = { chain: "On-chain", ta: "Análise técnica", etf: "ETFs", flow: "Rotação de capital", deriv: "Derivativos: futuros e opções", macro: "Liquidez, macro e estabilidade", quantum: "Pós-quântico: preparação e atenção", crises: "Termômetro de crises e bolhas" };
const MEANING: Record<PillarId, { up: string; mid: string; down: string }> = {
  chain: { up: "O preço está barato ou saudável em relação ao custo de quem segura e à atividade da rede. Historicamente, essa região é de acumulação.", mid: "O preço está em faixa intermediária frente ao custo e à atividade da rede.", down: "O preço está caro ou esticado em relação ao custo de quem segura: região de risco de topo." },
  ta: { up: "Tendência e força do preço positivas: preço acima das médias e momentum de alta.", mid: "Tendência indefinida: preço perto das médias, sem momentum claro.", down: "Tendência e força do preço negativas: preço abaixo das médias e momentum de baixa." },
  etf: { up: "O dinheiro institucional está entrando nos ETFs de Bitcoin.", mid: "Entradas e saídas dos ETFs estão equilibradas.", down: "O dinheiro institucional está saindo dos ETFs de Bitcoin." },
  flow: { up: "Os grupos grandes estão comprando e há capital novo (stablecoins) entrando no mercado.", mid: "Compra e venda entre os grupos estão equilibradas.", down: "Grupos grandes reduzem posição e há menos capital novo esperando para comprar." },
  deriv: { up: "Os derivativos mostram alavancagem saudável (financiamento e basis moderados) e pouca procura por proteção contra queda.", mid: "Futuros e opções sem excesso nem estresse claros.", down: "Os derivativos mostram excesso de alavancagem, proteção contra queda cara ou volatilidade de estresse." },
  quantum: { up: "A comunidade de desenvolvimento está ativa na defesa contra a computação quântica (propostas de BIP andando, discussão técnica intensa) e as manchetes estão calmas.", mid: "Defesa quântica e atenção da mídia em ritmo normal.", down: "Pouco movimento nas propostas de defesa quântica ou pressão forte de manchetes sobre o tema. Não há ataque quântico conhecido." },
  crises: { up: "O sistema financeiro está folgado: valuation, crédito, dívida e imóveis sem excesso e pouco estresse. Baixa fragilidade para crise ou estouro de bolha.", mid: "Fragilidade moderada: alguns sinais de excesso (valuation, crédito ou dívida) convivem com outros normais.", down: "Fragilidade alta: valuation esticado, crédito ou dívida acima do normal ou estresse crescente. Isso não diz quando uma crise acontece, só que o sistema está mais vulnerável a um choque." },
  macro: { up: "O ambiente macro ajuda: liquidez do dólar em expansão, dólar e juros reais cedendo e crédito sem estresse.", mid: "Liquidez e risco macro sem direção clara.", down: "O ambiente macro atrapalha: liquidez em contração, dólar ou juros reais subindo, ou estresse no crédito e na volatilidade." },
};
const CHANGE: Record<PillarId, string> = {
  chain: "o preço sair da região de valuation barato (por exemplo, recuperar o preço realizado dos detentores de longo prazo)",
  ta: "o preço recuperar as médias móveis e o momentum virar para cima",
  etf: "os ETFs voltarem a registrar entradas líquidas por vários dias",
  flow: "as stablecoins voltarem a crescer e tubarões e médios pararem de reduzir posição",
  deriv: "o financiamento e o basis voltarem à faixa saudável, a volatilidade implícita cair e a proteção contra queda (skew) ficar mais barata",
  quantum: "as propostas de BIP resistentes a computação quântica avançarem (por exemplo, o BIP-360) e o ritmo de manchetes voltar ao normal",
  crises: "o valuation das ações esfriar, o crédito e a dívida em relação ao PIB e à renda recuarem e o estresse financeiro (spreads, curva de juros, desemprego) ceder",
  macro: "a liquidez do Fed voltar a crescer, o dólar e os juros reais recuarem e o spread de crédito e o VIX cederem",
};

export interface PillarSummary { id: PillarId; title: string; score: number | null; band: string | null; meaning: string; because: string[]; against: string[]; note?: string }
export interface Resumo { overallBand: string | null; overallScore: number | null; overallMeaning: string; overallWhy: string[]; pillars: PillarSummary[]; whatChanges: string[]; caveats: string[] }

const contrib = (v: VarRow) => (v.signal === null || v.weight <= 0 ? null : v.signal * v.weight);
const line = (v: VarRow) => `${v.label}${v.value ? `: ${v.value}` : ""}`;

export function buildResumo(p: Partial<Record<PillarId, { id: PillarId; score: number | null; band: string | null; vars: VarRow[]; available: boolean }>>, finalScore: number | null, trava: boolean): Resumo {
  const ids: PillarId[] = ["chain", "ta", "etf", "flow", "deriv", "macro", "quantum", "crises"];
  const pillars: PillarSummary[] = ids.map((id) => {
    const x = p[id] ?? { id, score: null, band: null, vars: [], available: false };
    const s = x.available ? x.score : null;
    const dir = s === null ? "mid" : s >= 60 ? "up" : s <= 40 ? "down" : "mid";
    const scored = x.vars.map((v) => ({ v, c: contrib(v) })).filter((e): e is { v: VarRow; c: number } => e.c !== null);
    const neg = scored.filter((e) => e.c < 0).sort((a, b) => a.c - b.c).slice(0, 2).map((e) => line(e.v));
    const pos = scored.filter((e) => e.c > 0).sort((a, b) => b.c - a.c).slice(0, 2).map((e) => line(e.v));
    const bearish = s !== null && s < 50;
    return { id, title: TITLE[id], score: s, band: s === null ? null : bandOf(s), meaning: s === null ? "Sem dados suficientes agora; este pilar não entra na conta." : MEANING[id][dir], because: bearish ? neg : pos, against: bearish ? pos : neg, note: id === "flow" && trava ? "Saldo das corretoras e baleias estão fora da nota agora: a variação foi grande demais para ser compra ou venda normal (possível reclassificação de carteiras)." : undefined };
  });
  const have = pillars.filter((q) => q.score !== null);
  const overallScore = finalScore;
  const overallBand = overallScore === null ? null : bandOf(overallScore);
  const legend = BAND_LEGEND.find((b) => b.band === overallBand);
  const wsum = have.reduce((a, q) => a + PILLAR_WEIGHTS[q.id], 0);
  const overallWhy = have.map((q) => ({ q, pts: (PILLAR_WEIGHTS[q.id] / (wsum || 1)) * ((q.score as number) - 50) })).sort((a, b) => Math.abs(b.pts) - Math.abs(a.pts))
    .map(({ q, pts }) => `${q.title} (${Math.round(q.score as number)}, peso ${Math.round(PILLAR_WEIGHTS[q.id] * 100)}%): ${pts >= 0 ? "puxa a nota para cima" : "puxa a nota para baixo"} (${pts >= 0 ? "+" : "−"}${Math.abs(pts).toFixed(1).replace(".", ",")} ponto)`);
  const below = have.filter((q) => (q.score as number) < 50), above = have.filter((q) => (q.score as number) >= 50);
  const divergent = below.length > 0 && above.length > 0 && Math.max(...above.map((q) => q.score as number)) >= 60 && Math.min(...below.map((q) => q.score as number)) <= 40;
  const whatChanges = below.sort((a, b) => (a.score as number) - (b.score as number)).map((q) => `${TITLE[q.id]}: ${CHANGE[q.id]}.`);
  const caveats = ["Síntese por regras, ainda sem teste histórico (backtest): é uma leitura dos dados, não recomendação de compra ou venda.", "Os valores por grupo (baleias, tubarões etc.) são por tamanho de carteira; nenhum dado gratuito identifica quem vendeu."];
  return {
    overallBand, overallScore,
    overallMeaning: overallScore === null ? "Sem dados suficientes agora." : `${legend ? `${legend.title}: ${legend.text}` : ""}${divergent ? " Atenção: os pilares divergem (um aponta para cima enquanto outros apontam para baixo), então a nota é uma média de sinais opostos." : ""}`,
    overallWhy, pillars, whatChanges, caveats,
  };
}
