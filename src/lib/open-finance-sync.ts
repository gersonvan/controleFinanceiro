// Sincronização do Open Finance (Pluggy → lançamentos). Roda pelo botão
// "Sincronizar agora" e pela rotina diária (/api/cron/open-finance).
//
// Cada conta conectada com destino escolhido busca as transações desde a data
// escolhida (depois, os últimos 35 dias) e cria só as que faltam:
// - o id da transação (idExterno) nunca entra duas vezes;
// - o que já veio por extrato (mesma data, descrição e valor) também não.
// Cada rodada que cria lançamentos registra uma Importação por conta: dá para desfazer.
import { prisma } from "./db";
import { dadosDoUsuario, escopoDoUsuario } from "./tenant";
import { carregarMemoriaCategorizacao } from "./memoria";
import { aplicarPadroes } from "./reembolso-dados";
import { atualizarSaldoConta } from "./reserva-dados";
import { ErroPluggy, type ClientePluggy } from "./pluggy";
import { pluggyDoUsuario } from "./open-finance-dados";
import { criarConciliador, inicioDaBusca, nomeDaContaPluggy, situacaoDoItem, transacaoParaLancamento, type ContaPluggy, type LancamentoDoOpenFinance } from "./open-finance";

export interface ResultadoSincronizacao {
  conexaoId: number;
  instituicao: string;
  novos: number;
  repetidos: number;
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
  const vazio = { conexaoId, instituicao: "", novos: 0, repetidos: 0, porConta: [] as { conta: string; novos: number }[] };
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
      prisma.lancamento.findMany({ where: escopoDoUsuario(userId), select: { conta: true, data: true, valor: true, mesReferencia: true, idExterno: true } }),
    ]);
    const ids = new Set(existentes.map((l) => l.idExterno).filter((x): x is string => !!x));
    // só os que não vieram do Open Finance (extrato ou à mão): duas compras iguais vindas
    // pelo Open Finance, com ids diferentes, são duas
    const jaNoExtrato = criarConciliador(existentes.filter((l) => !l.idExterno));

    let novosTotal = 0, repetidos = 0;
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
        .map((t) => transacaoParaLancamento(t, { conta, contaPluggy, faturas, fonte, memoria }))
        .filter((l): l is LancamentoDoOpenFinance => !!l && l.data.getTime() >= cc.desde!.getTime());
      const novos = lidos.filter(
        (l) => !ids.has(l.idExterno) && !jaNoExtrato({ ...l, fatura: cartao ? l.mesReferencia : null }),
      );
      repetidos += lidos.length - novos.length;

      if (novos.length > 0) {
        const criados = await prisma.$transaction(async (tx) => {
          const importacao = await tx.importacao.create({
            data: dadosDoUsuario(userId, { perfil: "Open Finance", conta, arquivo: `Sincronização ${instituicao}`.slice(0, 200) }),
          });
          return tx.lancamento.createManyAndReturn({
            data: novos.map((l) => dadosDoUsuario(userId, {
              data: l.data, descricao: l.descricao, categoria: l.categoria || null, valor: l.valor, tipo: l.tipo,
              conta: l.conta, status: "Paga", fonte: l.fonte, mesReferencia: l.mesReferencia,
              importacaoId: importacao.id, idExterno: l.idExterno,
            })),
            skipDuplicates: true, // corrida com outra sincronização: o índice único (userId, idExterno) segura
            select: { id: true, valor: true },
          });
        });
        novos.forEach((l) => ids.add(l.idExterno));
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
    return { conexaoId, instituicao, novos: novosTotal, repetidos, porConta, erro: null };
  } catch (e) {
    const erro = e instanceof ErroPluggy ? e.message : "Erro inesperado ao sincronizar.";
    if (!(e instanceof ErroPluggy)) console.error("Erro ao sincronizar Open Finance", e);
    await prisma.conexaoBancaria.updateMany({ where: escopoDoUsuario(userId, { id: conexaoId }), data: { erro } });
    return { ...vazio, instituicao, erro };
  }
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
