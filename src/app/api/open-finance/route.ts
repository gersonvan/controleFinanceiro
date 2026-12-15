// Open Finance (Pluggy/MeuPluggy): cadastrar a própria Pluggy, conectar bancos,
// escolher para onde vão os lançamentos de cada conta, sincronizar e desconectar.
// Cada pessoa usa só a própria aplicação da Pluggy (chaves dela, secret cifrado) e
// só ela mexe nas conexões dela: quem abriu finanças compartilhadas (ver/ajudar) não
// conecta banco em nome do dono.
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { contextoDaSessao, metodoDaRequisicao, podeNaRequisicao } from "@/lib/espaco";
import { dadosDoUsuario, escopoDoUsuario } from "@/lib/tenant";
import { erro400, idSchema, lerCorpo, lerQuery, validar } from "@/lib/validacao";
import { garantirContas } from "@/lib/contas";
import { interpretarNomeAntigo } from "@/lib/bancos";
import { ErroPluggy } from "@/lib/pluggy";
import { cofreConfigurado } from "@/lib/cofre";
import { credencialPublica, pluggyDoUsuario, removerCredencial, salvarCredencial } from "@/lib/open-finance-dados";
import { atualizarConexao, sincronizarConexao, sincronizarUsuario } from "@/lib/open-finance-sync";
import { desdeSugerido, idDoClienteNaPluggy, sugerirContaDestino, tipoDaContaPluggy } from "@/lib/open-finance";

async function donoLogado(): Promise<string | null> {
  const c = await contextoDaSessao();
  if (!c || c.papel !== "dono") return null;
  return podeNaRequisicao(c.papel, await metodoDaRequisicao()) ? c.dono : null;
}

const semPermissao = () => NextResponse.json(
  { error: "Só a própria pessoa conecta os bancos dela. Volte para as suas finanças para usar o Open Finance." },
  { status: 403 },
);

// mesma conta = mesmo nome de origem (banco, tipo e final do número) e mesmo tipo
const chaveDaConta = (cc: { nomeOrigem: string; tipoOrigem: string }) => `${cc.tipoOrigem}|${cc.nomeOrigem}`;

function respostaDeErro(e: unknown) {
  if (e instanceof ErroPluggy) return NextResponse.json({ error: e.message }, { status: e.status === 409 ? 409 : 502 });
  throw e;
}

const desligado = () => NextResponse.json({ error: "O Open Finance não está ativado neste servidor (falta OPEN_FINANCE_CHAVE)." }, { status: 503 });

const segredo = () => process.env.AUTH_SECRET ?? "";

export async function GET() {
  const userId = await donoLogado();
  if (!userId) return semPermissao();

  await garantirContas(userId);
  const [credencial, conexoes, contas, ultimos, ultimosDeExtrato] = await Promise.all([
    credencialPublica(userId),
    prisma.conexaoBancaria.findMany({
      where: escopoDoUsuario(userId), orderBy: { id: "asc" },
      include: { contas: { orderBy: [{ tipoOrigem: "asc" }, { id: "asc" }] } },
    }),
    prisma.conta.findMany({ where: escopoDoUsuario(userId), select: { nome: true, banco: true, tipo: true }, orderBy: { nome: "asc" } }),
    prisma.lancamento.groupBy({ by: ["conta"], where: escopoDoUsuario(userId), _max: { data: true } }),
    // o que veio por extrato ou à mão: trazer o Open Finance de antes disso pode duplicar
    prisma.lancamento.groupBy({ by: ["conta"], where: escopoDoUsuario(userId, { idExterno: null }), _max: { data: true } }),
  ]);
  const ultimoDeExtrato = new Map(ultimosDeExtrato.map((u) => [u.conta, u._max.data]));
  const ultimoPorConta = new Map(ultimos.map((u) => [u.conta, u._max.data]));
  const hoje = new Date();

  const ativasPorNome = new Map<string, { id: number; conexao: string }[]>();
  for (const c of conexoes) for (const cc of c.contas) {
    if (!cc.conta || cc.ignorar) continue;
    const k = chaveDaConta(cc);
    ativasPorNome.set(k, [...(ativasPorNome.get(k) ?? []), { id: cc.id, conexao: c.instituicao }]);
  }
  return NextResponse.json({
    ativado: cofreConfigurado(),
    credencial, // nunca o secret: só o CLIENT_ID, os 4 últimos caracteres e quando foi salva
    contasDoUsuario: contas,
    conexoes: conexoes.map((c) => ({
      id: c.id, instituicao: c.instituicao, status: c.status, erro: c.erro,
      sincronizadaEm: c.sincronizadaEm, criadaEm: c.createdAt,
      contas: c.contas.map((cc) => {
        const tipo = tipoDaContaPluggy({ type: cc.tipoOrigem });
        // a mesma conta já vem por outra conexão (ex.: o banco autorizado de novo no MeuPluggy)
        const jaVemDe = cc.conta || cc.ignorar ? null : (ativasPorNome.get(chaveDaConta(cc))?.find((o) => o.id !== cc.id)?.conexao ?? null);
        // sugestões só para quem ainda não escolheu
        const sugestao = cc.conta || jaVemDe ? null
          : sugerirContaDestino({ id: cc.accountId, type: cc.tipoOrigem, name: cc.nomeOrigem }, c.instituicao, contas);
        const destino = cc.conta ?? sugestao?.conta ?? null;
        return {
          id: cc.id, nome: cc.nomeOrigem, tipo, saldo: cc.saldo, conta: cc.conta, ignorar: cc.ignorar,
          desde: cc.desde, sincronizadaEm: cc.sincronizadaEm,
          sugestao: sugestao ? { conta: sugestao.conta, nova: sugestao.nova } : null,
          jaVemDe,
          ultimoDeExtrato: destino ? ultimoDeExtrato.get(destino) ?? null : null,
          desdeSugerido: cc.desde ?? desdeSugerido(destino ? ultimoPorConta.get(destino) ?? null : null, hoje),
        };
      }),
    })),
  });
}

const acaoSchema = z.discriminatedUnion("acao", [
  z.object({
    acao: z.literal("credencial"),
    clientId: z.string().trim().min(8, "CLIENT_ID curto demais").max(100),
    clientSecret: z.string().trim().min(8, "CLIENT_SECRET curto demais").max(400),
  }),
  z.object({ acao: z.literal("removerCredencial") }),
  z.object({ acao: z.literal("token"), conexaoId: idSchema.optional() }),
  z.object({ acao: z.literal("conectar"), itemId: z.string().trim().min(1).max(100) }),
  z.object({ acao: z.literal("sincronizar"), conexaoId: idSchema.optional() }),
]);

export async function POST(req: NextRequest) {
  const userId = await donoLogado();
  if (!userId) return semPermissao();
  const v = validar(acaoSchema, await lerCorpo(req));
  if (!v.ok) return v.resposta;
  const d = v.dados;
  if (!cofreConfigurado()) return desligado();

  try {
    if (d.acao === "credencial") {
      try {
        await salvarCredencial(userId, d.clientId, d.clientSecret);
      } catch (e) {
        // a Pluggy recusou as chaves: 400 com o motivo (não é falha do Prumo)
        if (e instanceof ErroPluggy) return erro400(e.message);
        throw e;
      }
      return NextResponse.json({ credencial: await credencialPublica(userId) });
    }
    if (d.acao === "removerCredencial") {
      await removerCredencial(userId);
      return NextResponse.json({ ok: true });
    }

    const pluggy = await pluggyDoUsuario(userId);
    if (d.acao === "token") {
      // reconectar uma conexão existente abre o widget direto nela
      let itemId: string | undefined;
      if (d.conexaoId) {
        const c = await prisma.conexaoBancaria.findFirst({ where: escopoDoUsuario(userId, { id: d.conexaoId }) });
        if (!c) return NextResponse.json({ error: "Conexão não encontrada" }, { status: 404 });
        itemId = c.itemId;
      }
      const accessToken = await pluggy.connectToken(idDoClienteNaPluggy(userId, segredo()), itemId);
      return NextResponse.json({ accessToken, itemId: itemId ?? null });
    }

    if (d.acao === "conectar") {
      // o item só vale se existe na Pluggy da pessoa e foi criado para ela (clientUserId do connect token)
      let item;
      try {
        item = await pluggy.item(d.itemId);
      } catch (e) {
        if (e instanceof ErroPluggy && e.status === 404) return NextResponse.json({ error: "Esta conexão não foi criada por você no Prumo." }, { status: 403 });
        throw e;
      }
      if (!item.clientUserId || item.clientUserId !== idDoClienteNaPluggy(userId, segredo())) {
        return NextResponse.json({ error: "Esta conexão não foi criada por você no Prumo." }, { status: 403 });
      }
      const existente = await prisma.conexaoBancaria.findUnique({ where: { itemId: d.itemId } });
      if (existente && existente.userId !== userId) return NextResponse.json({ error: "Esta conexão não foi criada por você no Prumo." }, { status: 403 });
      const conexao = existente ?? await prisma.conexaoBancaria.create({ data: dadosDoUsuario(userId, { itemId: d.itemId, clientId: pluggy.clientId }) });
      // no MeuPluggy as contas chegam alguns segundos depois da autorização: espera um pouco
      for (let tentativa = 0; tentativa < 5; tentativa++) {
        const { contas } = await atualizarConexao(userId, conexao.id, pluggy);
        if (contas.length > 0) break;
        if (tentativa < 4) await new Promise((r) => setTimeout(r, 3000));
      }
      return NextResponse.json({ id: conexao.id, nova: !existente });
    }

    // sincronizar: uma conexão ou todas
    const resultados = d.conexaoId
      ? [await sincronizarConexao(userId, d.conexaoId, new Date(), pluggy)]
      : await sincronizarUsuario(userId);
    return NextResponse.json({ resultados });
  } catch (e) {
    return respostaDeErro(e);
  }
}

const destinoSchema = z.object({
  id: idSchema,                                                         // ContaConectada
  conta: z.string().trim().min(1).max(120).nullable().optional(),       // conta do Prumo (existente ou a sugerida nova)
  desde: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use AAAA-MM-DD").optional(),
  ignorar: z.boolean().optional(),
});

export async function PATCH(req: NextRequest) {
  const userId = await donoLogado();
  if (!userId) return semPermissao();
  const v = validar(destinoSchema, await lerCorpo(req));
  if (!v.ok) return v.resposta;
  const { id, conta, desde, ignorar } = v.dados;

  const cc = await prisma.contaConectada.findFirst({ where: escopoDoUsuario(userId, { id }), include: { conexao: true } });
  if (!cc) return NextResponse.json({ error: "Conta conectada não encontrada" }, { status: 404 });
  const tipo = tipoDaContaPluggy({ type: cc.tipoOrigem });

  if (conta) {
    const existente = await prisma.conta.findFirst({ where: escopoDoUsuario(userId, { nome: conta }) });
    if (existente) {
      if ((existente.tipo === "cartao") !== (tipo === "cartao")) {
        return erro400(tipo === "cartao" ? "Escolha uma conta de Crédito para este cartão." : "Escolha uma conta de Débito para esta conta.");
      }
    } else {
      // conta nova: só a que o Prumo sugeriu para esta conta conectada (formato padrão, banco reconhecido)
      const contas = await prisma.conta.findMany({ where: escopoDoUsuario(userId), select: { nome: true, banco: true, tipo: true } });
      const sugestao = sugerirContaDestino({ id: cc.accountId, type: cc.tipoOrigem, name: cc.nomeOrigem }, cc.conexao.instituicao, contas);
      if (!sugestao?.nova || sugestao.conta !== conta) return erro400("Escolha uma das suas contas.");
      const dados = interpretarNomeAntigo(conta, tipo);
      await prisma.conta.create({ data: dadosDoUsuario(userId, { nome: conta, banco: dados.banco, tipo: dados.tipo, apelido: dados.apelido }) });
    }
  }

  // ativar uma conta que já vem por outra conexão traria tudo em dobro
  const ficaAtiva = (conta ?? cc.conta) && !(ignorar ?? cc.ignorar);
  const estavaAtiva = cc.conta && !cc.ignorar;
  if (ficaAtiva && !estavaAtiva) {
    const outra = await prisma.contaConectada.findFirst({
      where: escopoDoUsuario(userId, { id: { not: cc.id }, nomeOrigem: cc.nomeOrigem, tipoOrigem: cc.tipoOrigem, ignorar: false, conta: { not: null } }),
      include: { conexao: { select: { instituicao: true } } },
    });
    if (outra) return NextResponse.json({ error: `Esta conta já vem pela conexão ${outra.conexao.instituicao} (para ${outra.conta}). Escolha "Não trazer" aqui para não duplicar os lançamentos.` }, { status: 409 });
  }

  const mudouDestino = (conta !== undefined && conta !== cc.conta) || (desde !== undefined && new Date(`${desde}T00:00:00.000Z`).getTime() !== cc.desde?.getTime());
  await prisma.contaConectada.update({
    where: { id: cc.id },
    data: {
      ...(conta !== undefined ? { conta } : {}),
      ...(desde !== undefined ? { desde: new Date(`${desde}T00:00:00.000Z`) } : {}),
      ...(ignorar !== undefined ? { ignorar } : {}),
      // outro destino ou outra data: a próxima busca recomeça da data escolhida
      ...(mudouDestino ? { sincronizadaEm: null } : {}),
    },
  });
  return NextResponse.json({ ok: true });
}

// Desconecta: apaga o item na Pluggy (o acesso ao banco acaba) e a conexão aqui.
// Os lançamentos já trazidos ficam.
export async function DELETE(req: NextRequest) {
  const userId = await donoLogado();
  if (!userId) return semPermissao();
  const v = validar(z.object({ conexao: idSchema }), lerQuery(req));
  if (!v.ok) return v.resposta;
  const c = await prisma.conexaoBancaria.findFirst({ where: escopoDoUsuario(userId, { id: v.dados.conexao }) });
  if (!c) return NextResponse.json({ error: "Conexão não encontrada" }, { status: 404 });
  try {
    const pluggy = await pluggyDoUsuario(userId);
    if (c.clientId && c.clientId !== pluggy.clientId) throw new ErroPluggy(404, "OUTRA_PLUGGY", "");
    await pluggy.apagarItem(c.itemId);
  } catch (e) {
    // já apagado, de outra Pluggy ou sem chaves: o acesso fica com a Pluggy (o MeuPluggy
    // mostra e revoga); aqui a conexão sai do mesmo jeito
    if (!(e instanceof ErroPluggy)) throw e;
    if (e.status !== 404 && e.status !== 409) return respostaDeErro(e); // Pluggy fora do ar: tente de novo
  }
  await prisma.conexaoBancaria.delete({ where: { id: c.id } });
  return NextResponse.json({ ok: true });
}
