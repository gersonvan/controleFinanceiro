// Gasto anotado na hora (tela Anotar, no celular). O Pix para uma pessoa chega
// do banco como "Pix enviado para FULANO" e cai no coringa "Transferência para
// Terceiros"; anotado na hora ("12,50 · Padaria"), ele já entra na categoria certa.
// Puro: quem grava é src/lib/anotacoes-dados.ts.

const DIA = 86_400_000;
/** O lançamento pode chegar com a data um dia antes (fuso) e até 4 dias depois (débito que compensa depois). */
export const ANTES = 1 * DIA;
export const DEPOIS = 4 * DIA;
/** Anotação que espera mais que isto aparece como "ainda não apareceu no banco". */
export const DIAS_ESPERANDO = 7;

/** Categorias que a anotação pode trocar sem perguntar: vazia ou o coringa do Pix. */
const TROCAVEIS = new Set(["Transferência para Terceiros"]);
/** Movimentação interna: nunca é o gasto anotado, mesmo com o mesmo valor. */
const INTERNAS = new Set(["Pagamento de Cartão de Crédito", "Transferência entre Contas", "Investimentos (Aportes)"]);

export interface AnotacaoParaCasar { id: number; data: Date; valor: number; createdAt: Date }
export interface LancamentoParaCasar { id: number; data: Date; valor: number; categoria: string | null; createdAt: Date }

const centavos = (v: number) => Math.round(Math.abs(v) * 100);

/**
 * Liga cada anotação ao lançamento de saída com o mesmo valor, na data da compra
 * (um dia antes a quatro depois), o mais perto dela. O lançamento só serve se a
 * categoria dele não foi uma escolha: vazia, o coringa do Pix ou dada quando ele
 * chegou depois da anotação (Memória e regras). Cada um casa uma vez só; as
 * anotações mais antigas escolhem primeiro.
 */
export function casarAnotacoes(anotacoes: AnotacaoParaCasar[], lancamentos: LancamentoParaCasar[]): { anotacaoId: number; lancamentoId: number }[] {
  const usados = new Set<number>();
  const pares: { anotacaoId: number; lancamentoId: number }[] = [];
  const ordem = [...anotacoes].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id - b.id);
  for (const a of ordem) {
    const alvo = centavos(a.valor);
    let melhor: LancamentoParaCasar | null = null;
    for (const l of lancamentos) {
      if (usados.has(l.id) || l.valor >= 0 || centavos(l.valor) !== alvo) continue;
      const dif = l.data.getTime() - a.data.getTime();
      if (dif < -ANTES || dif > DEPOIS) continue;
      if (l.categoria && INTERNAS.has(l.categoria)) continue;
      const livre = !l.categoria || TROCAVEIS.has(l.categoria) || l.createdAt.getTime() >= a.createdAt.getTime();
      if (!livre) continue;
      const distancia = Math.abs(dif), melhorDist = melhor ? Math.abs(melhor.data.getTime() - a.data.getTime()) : Infinity;
      if (distancia < melhorDist || (distancia === melhorDist && melhor && l.id < melhor.id)) melhor = l;
    }
    if (melhor) {
      usados.add(melhor.id);
      pares.push({ anotacaoId: a.id, lancamentoId: melhor.id });
    }
  }
  return pares;
}

/** Valor digitado no celular: "12,50", "12.5", "1.234,56", "R$ 8". null se não for um valor positivo. */
export function lerValor(texto: string): number | null {
  let t = texto.replace(/[R$\s]/g, "");
  if (!t) return null;
  if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const v = Number(t);
  return v > 0 ? Math.round(v * 100) / 100 : null;
}
