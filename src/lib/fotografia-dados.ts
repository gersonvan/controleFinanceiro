// Leitura e gravação da Fotografia com as versões anteriores (regras em
// fotografia-versoes.ts). A Fotografia atual continua em PlanejamentoItem — o
// wizard, a Previsão e o plano da Família leem só ela; o Planejado × Realizado
// de cada mês pede aqui a versão que valia naquele mês.
import type { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { dadosDoUsuario, escopoDoUsuario } from "./tenant";
import type { ItemPlanejado } from "./planejamento";
import { aoSalvar, inicioDoMes, inicioEscolhido, mesesEntre, mesmoPlano, soPlano, versaoDoMes, type APartirDe } from "./fotografia-versoes";

export const MARGEM_PADRAO = 20;

export interface FotografiaDoMes {
  itens: ItemPlanejado[];
  margemPercentual: number;
  /** meses do mês pedido em relação ao mês em que os itens foram salvos (parcelas) */
  mesesAFrente: number;
  /** é a Fotografia de hoje? false = uma versão anterior, que valia naquele mês */
  atual: boolean;
}

/** A Fotografia que valia no mês (`mes` de 1 a 12). */
export async function fotografiaDoMes(userId: string, ano: number, mes: number, hoje = new Date()): Promise<FotografiaDoMes> {
  const [perfil, itens, guardadas] = await Promise.all([
    prisma.userProfile.findUnique({ where: escopoDoUsuario(userId), select: { margemPercentual: true, fotografiaInicio: true } }),
    prisma.planejamentoItem.findMany({ where: escopoDoUsuario(userId), orderBy: [{ ordem: "asc" }, { id: "asc" }] }),
    prisma.fotografiaVersao.findMany({ where: escopoDoUsuario(userId) }),
  ]);
  const alvo = inicioDoMes(ano, mes);
  const esteMes = inicioDoMes(hoje.getFullYear(), hoje.getMonth() + 1);
  const atual = {
    inicio: perfil?.fotografiaInicio ?? null,
    itens: itens as ItemPlanejado[],
    margemPercentual: perfil?.margemPercentual ?? MARGEM_PADRAO,
    referencia: esteMes, // a parcela "atual" da Fotografia de hoje é a deste mês
    atual: true,
  };
  const versoes = [
    atual,
    ...guardadas.map((g) => ({
      inicio: g.inicio, itens: g.itens as unknown as ItemPlanejado[], margemPercentual: g.margemPercentual,
      referencia: g.referencia, atual: false,
    })),
  ];
  const v = versaoDoMes(versoes, alvo)!;
  return { itens: v.itens, margemPercentual: v.margemPercentual, mesesAFrente: mesesEntre(v.referencia, alvo), atual: v.atual };
}

/**
 * Substitui a Fotografia atual. Se o plano mudou, a que valia até agora fica
 * guardada para os meses antes de `aPartirDe` (este mês ou o próximo).
 */
export async function salvarFotografia(userId: string, dados: {
  itens: ItemPlanejado[];
  margemPercentual: number;
  concluir: boolean;
  aPartirDe: APartirDe;
}, hoje = new Date()): Promise<void> {
  const concluidaEm = dados.concluir ? hoje : undefined;
  await prisma.$transaction(async (tx) => {
    const [perfil, itensAtuais, guardadas] = await Promise.all([
      tx.userProfile.findUnique({ where: escopoDoUsuario(userId), select: { margemPercentual: true, fotografiaInicio: true } }),
      tx.planejamentoItem.findMany({ where: escopoDoUsuario(userId), orderBy: [{ ordem: "asc" }, { id: "asc" }] }),
      tx.fotografiaVersao.findMany({ where: escopoDoUsuario(userId), select: { id: true, inicio: true } }),
    ]);
    const margemAtual = perfil?.margemPercentual ?? MARGEM_PADRAO;
    const mudou = !mesmoPlano(itensAtuais as ItemPlanejado[], dados.itens, margemAtual, dados.margemPercentual);

    let fotografiaInicio: Date | undefined;
    if (mudou) {
      const novoInicio = inicioEscolhido(dados.aPartirDe, hoje);
      const inicioAtual = perfil?.fotografiaInicio ?? null;
      const { guardarAtual, apagar } = aoSalvar({ inicioAtual, atualTemItens: itensAtuais.length > 0, guardadas, novoInicio });
      if (apagar.length) await tx.fotografiaVersao.deleteMany({ where: escopoDoUsuario(userId, { id: { in: apagar } }) });
      if (guardarAtual) {
        // a parcela "atual" dos itens guardados é a do mês em que foram salvos
        const salvoEm = itensAtuais[0]?.createdAt ?? hoje;
        await tx.fotografiaVersao.create({
          data: dadosDoUsuario(userId, {
            inicio: inicioAtual,
            referencia: inicioDoMes(salvoEm.getFullYear(), salvoEm.getMonth() + 1),
            margemPercentual: margemAtual,
            itens: (itensAtuais as ItemPlanejado[]).map(soPlano) as unknown as Prisma.InputJsonValue,
          }),
        });
      }
      fotografiaInicio = novoInicio;
      await tx.planejamentoItem.deleteMany({ where: escopoDoUsuario(userId) });
      await tx.planejamentoItem.createMany({
        data: dados.itens.map((item, ordem) => dadosDoUsuario(userId, { ...soPlano(item), ordem })),
      });
    }

    await tx.userProfile.upsert({
      where: escopoDoUsuario(userId),
      create: dadosDoUsuario(userId, {
        margemPercentual: dados.margemPercentual, fotografiaConcluidaEm: concluidaEm ?? null, fotografiaInicio: fotografiaInicio ?? null,
      }),
      update: {
        margemPercentual: dados.margemPercentual,
        ...(concluidaEm ? { fotografiaConcluidaEm: concluidaEm } : {}),
        ...(fotografiaInicio ? { fotografiaInicio } : {}),
      },
    });
  });
}

/** Categoria trocada (ocultar, renomear, excluir): as versões guardadas acompanham. */
export async function trocarCategoriaNasVersoes(
  tx: Prisma.TransactionClient, userId: string, de: string, para: (item: ItemPlanejado) => string,
): Promise<void> {
  const versoes = await tx.fotografiaVersao.findMany({ where: escopoDoUsuario(userId), select: { id: true, itens: true } });
  for (const v of versoes) {
    const itens = v.itens as unknown as ItemPlanejado[];
    if (!itens.some((i) => i.categoria === de)) continue;
    await tx.fotografiaVersao.updateMany({
      where: escopoDoUsuario(userId, { id: v.id }),
      data: { itens: itens.map((i) => (i.categoria === de ? { ...i, categoria: para(i) } : i)) as unknown as Prisma.InputJsonValue },
    });
  }
}
