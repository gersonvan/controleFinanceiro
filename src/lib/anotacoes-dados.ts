// Anotações no banco: liga as que esperam aos lançamentos que chegaram
// (Open Finance, extrato, ou já gravados) e dá a categoria anotada a eles.
import { prisma } from "./db";
import { escopoDoUsuario } from "./tenant";
import { ANTES, DEPOIS, casarAnotacoes } from "./anotacoes";

/** Anotação mais velha que isto não procura mais (o lançamento não vai chegar). */
const PRAZO = 60 * 86_400_000;

/** Liga as anotações que esperam ao lançamento que chegou; devolve quantas foram ligadas. */
export async function aplicarAnotacoes(userId: string): Promise<number> {
  const esperando = await prisma.anotacao.findMany({
    where: escopoDoUsuario(userId, { lancamentoId: null, data: { gte: new Date(Date.now() - PRAZO) } }),
    select: { id: true, data: true, valor: true, categoria: true, createdAt: true },
  });
  if (!esperando.length) return 0;
  const tempos = esperando.map((a) => a.data.getTime());
  const lancamentos = await prisma.lancamento.findMany({
    where: escopoDoUsuario(userId, {
      valor: { lt: 0 }, anotacao: null,
      data: { gte: new Date(Math.min(...tempos) - ANTES), lte: new Date(Math.max(...tempos) + DEPOIS) },
    }),
    select: { id: true, data: true, valor: true, categoria: true, createdAt: true },
  });
  const pares = casarAnotacoes(esperando, lancamentos);
  if (!pares.length) return 0;
  const categoria = new Map(esperando.map((a) => [a.id, a.categoria]));
  await prisma.$transaction(pares.flatMap(({ anotacaoId, lancamentoId }) => [
    prisma.lancamento.update({ where: { id: lancamentoId, userId }, data: { categoria: categoria.get(anotacaoId) } }),
    prisma.anotacao.update({ where: { id: anotacaoId, userId }, data: { lancamentoId } }),
  ]));
  return pares.length;
}
