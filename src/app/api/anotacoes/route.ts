// Gasto anotado na hora (tela Anotar, no celular): valor, categoria e nota.
// Quando o lançamento chega, fica com a categoria anotada (src/lib/anotacoes.ts).
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUserId } from "@/lib/session";
import { dadosDoUsuario, escopoDoUsuario } from "@/lib/tenant";
import { categoriaSchema, erro400, idSchema, lerCorpo, lerQuery, validar } from "@/lib/validacao";
import { carregarCatalogo } from "@/lib/categorias-usuario";
import { CATEGORIAS_DO_SISTEMA } from "@/lib/categorias";
import { aplicarAnotacoes } from "@/lib/anotacoes-dados";
import { DIAS_ESPERANDO } from "@/lib/anotacoes";

const DIA = 86_400_000;

const criacaoSchema = z.object({
  valor: z.number().positive().max(1_000_000),
  categoria: categoriaSchema,
  nota: z.string().trim().max(120).nullish(),
  data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), // o dia da compra no celular
});

export async function GET() {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "Não autorizado" }, { status: 401 });

  const [pendentes, encontradas, usadas] = await Promise.all([
    prisma.anotacao.findMany({
      where: escopoDoUsuario(userId, { lancamentoId: null }), orderBy: [{ data: "desc" }, { id: "desc" }], take: 50,
      select: { id: true, data: true, valor: true, categoria: true, nota: true },
    }),
    prisma.anotacao.findMany({
      where: escopoDoUsuario(userId, { lancamentoId: { not: null } }), orderBy: { id: "desc" }, take: 15,
      select: { id: true, data: true, valor: true, categoria: true, nota: true, lancamento: { select: { descricao: true, conta: true, data: true } } },
    }),
    // atalhos: as categorias de gasto mais usadas nos últimos 90 dias
    prisma.lancamento.groupBy({
      by: ["categoria"], where: escopoDoUsuario(userId, { valor: { lt: 0 }, categoria: { not: null }, data: { gte: new Date(Date.now() - 90 * DIA) } }),
      _count: { _all: true }, orderBy: { _count: { categoria: "desc" } }, take: 20,
    }),
  ]);
  const catalogo = await carregarCatalogo(userId);
  const sugestoes = usadas.map((u) => u.categoria!)
    .filter((c) => catalogo.validas.has(c) && !catalogo.entradas.has(c) && !CATEGORIAS_DO_SISTEMA.has(c)).slice(0, 8);
  // esperando há mais de uma semana: talvez tenha sido em dinheiro
  const limite = Date.now() - DIAS_ESPERANDO * DIA;
  return NextResponse.json({ pendentes: pendentes.map((a) => ({ ...a, atrasada: a.data.getTime() < limite })), encontradas, sugestoes });
}

export async function POST(req: NextRequest) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  const v = validar(criacaoSchema, await lerCorpo(req));
  if (!v.ok) return v.resposta;
  const { valor, categoria, nota, data } = v.dados;

  const catalogo = await carregarCatalogo(userId);
  if (!catalogo.validas.has(categoria) || catalogo.entradas.has(categoria)) return erro400("Categoria inválida", [`"${categoria}" não é uma categoria de gasto sua`]);
  const dia = new Date(`${data}T00:00:00.000Z`);
  if (Number.isNaN(dia.getTime()) || dia.getTime() > Date.now() + DIA || dia.getTime() < Date.now() - 60 * DIA) {
    return erro400("Data inválida", ["Anote gastos dos últimos 60 dias"]);
  }

  const anotacao = await prisma.anotacao.create({
    data: dadosDoUsuario(userId, { valor: Math.round(valor * 100) / 100, categoria, nota: nota || null, data: dia }),
  });
  // o lançamento pode já ter chegado (sincronização da manhã): liga na hora
  await aplicarAnotacoes(userId);
  const ligada = await prisma.anotacao.findFirst({
    where: escopoDoUsuario(userId, { id: anotacao.id }),
    select: { lancamento: { select: { descricao: true, conta: true, data: true } } },
  });
  return NextResponse.json({ anotacao, lancamento: ligada?.lancamento ?? null }, { status: 201 });
}

export async function DELETE(req: NextRequest) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  const v = validar(idSchema, lerQuery(req).id);
  if (!v.ok) return v.resposta;
  // só a anotação: a categoria que ela já deu ao lançamento fica
  const { count } = await prisma.anotacao.deleteMany({ where: escopoDoUsuario(userId, { id: v.dados }) });
  return count ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Não encontrada" }, { status: 404 });
}
