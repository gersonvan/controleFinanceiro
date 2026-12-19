// Sincronização do Open Finance (Pluggy → lançamentos). Roda pelo botão
// "Sincronizar agora" e pela rotina diária (/api/cron/open-finance).
//
// Cada conta conectada com destino escolhido busca as transações desde a data
// escolhida (depois, os últimos 35 dias) e cria só as que faltam:
// - o id da transação (idExterno) nunca entra duas vezes: o que já entrou só é atualizado
//   (pendente que confirmou; texto no formato novo, se ninguém o editou; categoria vazia);
// - o que já veio por extrato (mesma conta e valor, data perto ou mesma fatura) também não;
// - compra pendente do cartão que voltou com outro id é a mesma; a que sumiu foi cancelada.
// Cada rodada que cria lançamentos registra uma Importação por conta: dá para desfazer.
import { prisma } from "./db";
import type { Prisma } from "@prisma/client";
import { dadosDoUsuario, escopoDoUsuario } from "./tenant";
import { carregarMemoriaCategorizacao } from "./memoria";
import { aplicarPadroes } from "./reembolso-dados";
import { atualizarSaldoConta } from "./reserva-dados";
import { aplicarAnotacoes } from "./anotacoes-dados";
import { ErroPluggy, type ClientePluggy } from "./pluggy";
import { pluggyDoUsuario } from "./open-finance-dados";
import {
  criarConciliador, descricaoComoNoExtrato, descricaoDaVersaoAnterior, inicioDaBusca, nomeDaContaPluggy, situacaoDoItem, transacaoParaLancamento,
  type ContaPluggy, type LancamentoDoOpenFinance, type TransacaoPluggy,
} from "./open-finance";

export interface ResultadoSincronizacao {
  conexaoId: number;
  instituicao: string;
  novos: number;
  repetidos: number;
  atualizados: number;   // já estavam no Prumo e mudaram (pendente que confirmou, texto, categoria vazia)
  removidos: number;     // compras pendentes que o banco cancelou
  anotados: number;      // novos que ficaram com a categoria de um gasto anotado no celular
  porConta: { conta: string; novos: number }[];
  erro: string | null;
}

const aaaaMmDd = (d: Date) => d.toISOString().slice(0, 10);

/** Instituição para mostrar: o nome do conector, ou o das contas quando o conector é o MeuPluggy. */
function nomeDaInstituicao(conector: string, contas: ContaPluggy[]): string {
  if (conector && !/meu\s*pluggy/i.test(conector)) return conector;
  const nomes = [...new Set(contas.map((c) => (c.marketingName || c.name || "").trim()).filter(Boolean))];
  return nomes.length ? `${conector || "MeuPluggy"} · ${nomes.slice(0, 2).join(", ")}` : conector || "Banco conectado";
}

/** Lê o item e as contas na Pluggy (da pessoa) e atualiza a conexão (contas novas entram sem destino). */
export async function atualizarConexao(userId: string, conexaoId: number, pluggy: ClientePluggy) {
  const conexao = await prisma.conexaoBancaria.findFirst({ where: escopoDoUsuario(userId, { id: conexaoId }) });
  if (!conexao) throw new Error("Conexão não encontrada");
  // o item vive na aplicação da Pluggy em que foi criado: com outra, não há acesso
  if (conexao.clientId && conexao.clientId !== pluggy.clientId) {
    throw new ErroPluggy(409, "OUTRA_PLUGGY", "Esta conexão foi feita com outra Pluggy (outro CLIENT_ID): desconecte e conecte o banco de novo.");
  }
  const [item, contas] = await Promise.all([pluggy.item(conexao.itemId), pluggy.contas(conexao.itemId)]);
  const situacao = situacaoDoItem(item);
  await prisma.conexaoBancaria.update({
    where: { id: conexao.id },
    data: {
      instituicao: nomeDaInstituicao(item.connector?.name ?? "", contas).slice(0, 120),
      status: item.status ?? "",
      erro: situacao.problema ? situacao.texto : null,
    },
  });
  for (const c of contas) {
    await prisma.contaConectada.upsert({
      where: { conexaoId_accountId: { conexaoId: conexao.id, accountId: c.id } },
      create: dadosDoUsuario(userId, {
        conexaoId: conexao.id, accountId: c.id, nomeOrigem: nomeDaContaPluggy(c).slice(0, 120),
        tipoOrigem: c.type, saldo: c.balance ?? null,
      }),
      update: { nomeOrigem: nomeDaContaPluggy(c).slice(0, 120), tipoOrigem: c.type, saldo: c.balance ?? null },
    });
  }
  return { item, contas };
}

export async function sincronizarConexao(userId: string, conexaoId: number, hoje = new Date(), cliente?: ClientePluggy): Promise<ResultadoSincronizacao> {
  const vazio = { conexaoId, instituicao: "", novos: 0, repetidos: 0, atualizados: 0, removidos: 0, anotados: 0, porConta: [] as { conta: string; novos: number }[] };
  let instituicao = "";
  try {
    const pluggy = cliente ?? await pluggyDoUsuario(userId);
    const { contas } = await atualizarConexao(userId, conexaoId, pluggy);
    const conexao = await prisma.conexaoBancaria.findFirstOrThrow({
      where: escopoDoUsuario(userId, { id: conexaoId }), include: { contas: true },
    });
    instituicao = conexao.instituicao;
    const ativas = conexao.contas.filter((c) => c.conta && !c.ignorar && c.desde);
    if (ativas.length === 0) {
      await prisma.conexaoBancaria.update({ where: { id: conexao.id }, data: { sincronizadaEm: hoje } });
      return { ...vazio, instituicao, erro: null };
    }

    const [memoria, existentes] = await Promise.all([
      carregarMemoriaCategorizacao(userId),
      prisma.lancamento.findMany({
        where: escopoDoUsuario(userId),
        select: { id: true, conta: true, data: true, valor: true, mesReferencia: true, idExterno: true, descricao: true, categoria: true, status: true },
      }),
    ]);
    const porId = new Map(existentes.filter((l) => l.idExterno).map((l) => [l.idExterno!, l]));
    // só os que não vieram do Open Finance (extrato ou à mão): duas compras iguais vindas
    // pelo Open Finance, com ids diferentes, são duas
    const jaNoExtrato = criarConciliador(existentes.filter((l) => !l.idExterno));

    let novosTotal = 0, repetidos = 0, atualizados = 0, removidos = 0;
    const porConta: { conta: string; novos: number }[] = [];
    for (const cc of ativas) {
      const contaPluggy = contas.find((c) => c.id === cc.accountId);
      if (!contaPluggy) continue; // a conta sumiu do banco
      const conta = cc.conta!;
      const cartao = contaPluggy.type === "CREDIT";
      const [transacoes, faturas] = await Promise.all([
        pluggy.transacoes(cc.accountId, aaaaMmDd(inicioDaBusca(cc.desde!, cc.sincronizadaEm)), aaaaMmDd(hoje)),
        cartao ? pluggy.faturas(cc.accountId) : Promise.resolve([]),
      ]);
      const fonte = `Open Finance · ${instituicao}`.slice(0, 120);
      const lidos = transacoes
        .map((t) => ({ t, l: transacaoParaLancamento(t, { conta, contaPluggy, faturas, fonte, memoria }) }))
        .filter((x): x is { t: TransacaoPluggy; l: LancamentoDoOpenFinance } => !!x.l && x.l.data.getTime() >= cc.desde!.getTime());
      const vieram = new Set(lidos.map(({ l }) => l.idExterno));
      // compras pendentes desta conta: a que voltar com outro id é a mesma; a que sumir foi cancelada
      const pendentes = existentes.filter((e) => e.conta === conta && e.idExterno && e.status === "Pendente" && !vieram.has(e.idExterno));
      const mudancas: { id: number; data: Prisma.LancamentoUpdateInput }[] = [];
      const novos: LancamentoDoOpenFinance[] = [];
      for (const { t, l } of lidos) {
        const ja = porId.get(l.idExterno);
        if (ja) {
          const m = mudancaDoExistente(ja, l, t);
          if (m) mudancas.push({ id: ja.id, data: m });
          continue;
        }
        const i = pendentes.findIndex((p) => Math.round(p.valor * 100) === Math.round(l.valor * 100) && Math.abs(p.data.getTime() - l.data.getTime()) <= 5 * 86_400_000);
        if (i >= 0) {
          const [p] = pendentes.splice(i, 1);
          mudancas.push({ id: p.id, data: { ...dadosDaTransacao(l), ...(p.categoria ? {} : { categoria: l.categoria || null }) } });
          porId.set(l.idExterno, { ...p, idExterno: l.idExterno });
          continue;
        }
        if (jaNoExtrato({ ...l, fatura: cartao ? l.mesReferencia : null })) { repetidos++; continue; }
        novos.push(l);
      }
      const inicio = inicioDaBusca(cc.desde!, cc.sincronizadaEm).getTime();
      const cancelados = pendentes.filter((p) => p.data.getTime() >= inicio).map((p) => p.id);
      if (mudancas.length || cancelados.length) {
        await prisma.$transaction([
          ...mudancas.map((m) => prisma.lancamento.update({ where: { id: m.id, userId }, data: m.data })),
          prisma.lancamento.deleteMany({
            where: escopoDoUsuario(userId, { id: { in: cancelados }, status: "Pendente", reembolsosRecebidos: { none: {} }, reembolsosFeitos: { none: {} } }),
          }),
        ]).then((r) => { atualizados += mudancas.length; removidos += (r.at(-1) as { count: number }).count; });
      }

      if (novos.length > 0) {
        const criados = await prisma.$transaction(async (tx) => {
          const importacao = await tx.importacao.create({
            data: dadosDoUsuario(userId, { perfil: "Open Finance", conta, arquivo: `Sincronização ${instituicao}`.slice(0, 200) }),
          });
          return tx.lancamento.createManyAndReturn({
            data: novos.map((l) => dadosDoUsuario(userId, {
              data: l.data, descricao: l.descricao, categoria: l.categoria || null, valor: l.valor, tipo: l.tipo,
              conta: l.conta, status: l.status, fonte: l.fonte, mesReferencia: l.mesReferencia,
              importacaoId: importacao.id, idExterno: l.idExterno,
            })),
            skipDuplicates: true, // corrida com outra sincronização: o índice único (userId, idExterno) segura
            select: { id: true, valor: true },
          });
        });
        novosTotal += criados.length;
        porConta.push({ conta, novos: criados.length });
        await aplicarPadroes(userId, criados.filter((c) => c.valor > 0).map((c) => c.id));
      }
      await prisma.contaConectada.update({ where: { id: cc.id }, data: { sincronizadaEm: hoje } });
    }

    // saldo vai para a Reserva, como na importação de extrato: a soma de todas as contas
    // conectadas (de qualquer conexão) que vão para o mesmo destino, ex. corrente + poupança
    const destinos = [...new Set(ativas.filter((c) => c.tipoOrigem !== "CREDIT").map((c) => c.conta!))];
    for (const destino of destinos) {
      const saldos = await prisma.contaConectada.findMany({
        where: escopoDoUsuario(userId, { conta: destino, ignorar: false, NOT: { tipoOrigem: "CREDIT" } }), select: { saldo: true },
      });
      const comSaldo = saldos.filter((s) => s.saldo !== null);
      if (comSaldo.length) await atualizarSaldoConta(userId, destino, Math.round(comSaldo.reduce((a, s) => a + s.saldo!, 0) * 100) / 100, hoje);
    }

    await prisma.conexaoBancaria.update({ where: { id: conexao.id }, data: { sincronizadaEm: hoje } });
    // gasto anotado no celular: o lançamento que chegou fica com a categoria anotada
    const anotados = novosTotal > 0 ? await aplicarAnotacoes(userId) : 0;
    return { conexaoId, instituicao, novos: novosTotal, repetidos, atualizados, removidos, anotados, porConta, erro: null };
  } catch (e) {
    const erro = e instanceof ErroPluggy ? e.message : "Erro inesperado ao sincronizar.";
    if (!(e instanceof ErroPluggy)) console.error("Erro ao sincronizar Open Finance", e);
    await prisma.conexaoBancaria.updateMany({ where: escopoDoUsuario(userId, { id: conexaoId }), data: { erro } });
    return { ...vazio, instituicao, erro };
  }
}

/** Campos que a Pluggy pode mudar quando a compra pendente confirma. */
function dadosDaTransacao(l: LancamentoDoOpenFinance) {
  return { idExterno: l.idExterno, status: l.status, data: l.data, valor: l.valor, tipo: l.tipo, descricao: l.descricao, mesReferencia: l.mesReferencia };
}

/**
 * O que atualizar num lançamento que já veio do Open Finance. Pendente: tudo o que a Pluggy
 * mandar. Confirmado: só o texto — se ainda for o que o Prumo gravou (ninguém editou), pela
 * versão anterior ou por um texto antigo do banco que hoje vira o mesmo — e a categoria vazia.
 * Valor, data e categoria escolhida pela pessoa ficam.
 */
function mudancaDoExistente(
  ja: { descricao: string; categoria: string | null; status: string; data: Date; valor: number; mesReferencia: Date | null },
  l: LancamentoDoOpenFinance,
  t: TransacaoPluggy,
): Prisma.LancamentoUpdateInput | null {
  const m: Prisma.LancamentoUpdateInput = {};
  if (ja.status === "Pendente") {
    const d = dadosDaTransacao(l);
    if (d.status !== ja.status) m.status = d.status;
    if (d.data.getTime() !== ja.data.getTime()) m.data = d.data;
    if (Math.round(d.valor * 100) !== Math.round(ja.valor * 100)) { m.valor = d.valor; m.tipo = d.tipo; }
    if (d.mesReferencia.getTime() !== ja.mesReferencia?.getTime()) m.mesReferencia = d.mesReferencia;
    if (d.descricao !== ja.descricao) m.descricao = d.descricao;
  } else if (l.descricao !== ja.descricao && (ja.descricao === descricaoDaVersaoAnterior(t) || descricaoComoNoExtrato(ja.descricao) === l.descricao)) {
    m.descricao = l.descricao;
  }
  if (!ja.categoria && l.categoria) m.categoria = l.categoria;
  return Object.keys(m).length ? m : null;
}

export async function sincronizarUsuario(userId: string, hoje = new Date()) {
  const conexoes = await prisma.conexaoBancaria.findMany({ where: escopoDoUsuario(userId), select: { id: true }, orderBy: { id: "asc" } });
  const resultados: ResultadoSincronizacao[] = [];
  for (const c of conexoes) resultados.push(await sincronizarConexao(userId, c.id, hoje)); // sem chaves: cada conexão registra o erro
  return resultados;
}

/** Rotina diária: todas as conexões de todos os usuários, uma de cada vez. */
export async function sincronizarTodas(hoje = new Date()) {
  const usuarios = await prisma.conexaoBancaria.findMany({ distinct: ["userId"], select: { userId: true } });
  const resultados: ResultadoSincronizacao[] = [];
  for (const u of usuarios) resultados.push(...(await sincronizarUsuario(u.userId, hoje)));
  return resultados;
}
