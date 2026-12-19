// Open Finance pela Pluggy (MeuPluggy): o que vem da API vira lançamento do Prumo.
// Só funções puras aqui (testadas em open-finance.test.ts); as chamadas à API ficam
// em lib/pluggy.ts e a sincronização em lib/open-finance-sync.ts.
//
// Regras:
// - Direção pelo campo type da Pluggy: CREDIT entra, DEBIT sai (nos cartões, compra é
//   DEBIT e pagamento/estorno é CREDIT). O sinal de amount só vale se type faltar.
// - Conta corrente: só transações confirmadas (POSTED). Cartão: a compra da fatura aberta
//   vem pendente (PENDING) até a fatura fechar; entra como "Pendente" e vira "Paga" quando
//   a Pluggy confirma (mesmo id; se vier com outro, a sincronização reconhece pelo valor).
// - Descrição no formato do extrato ("Pix enviado para X", "Compra no débito - X"…), para a
//   Memória, as regras e os padrões aprendidos com os arquivos continuarem valendo.
// - Cartão conta no mês da fatura (vencimento), como na importação de fatura.
// - Categoria pela Memória Local e pelas regras de sempre (mapearCategoria); a
//   categoria da Pluggy não é aplicada.
import { createHmac } from "node:crypto";
import { descricaoGenerica, mapearCategoria, type FonteMemoria } from "./categorias";
import { categoriaNaFatura, type LancamentoImportado } from "./importacao/tipos";
import { sugerirMesReferencia } from "./importacao/mes-referencia";
import { descricaoBradesco } from "./importacao/pdf";
import { interpretarNomeAntigo, nomeDaConta } from "./bancos";
import type { TipoConta } from "./financas";

// ── Formato da API da Pluggy (só os campos usados) ──────────────────────────
export interface ContaPluggy {
  id: string;
  type: "BANK" | "CREDIT" | string;
  subtype?: string | null;
  name?: string | null;
  marketingName?: string | null;
  number?: string | null;
  balance?: number | null;
  creditData?: { balanceDueDate?: string | null; balanceCloseDate?: string | null } | null;
}

export interface TransacaoPluggy {
  id: string;
  description?: string | null;
  descriptionRaw?: string | null;
  amount: number;
  amountInAccountCurrency?: number | null;
  date: string;
  type?: "DEBIT" | "CREDIT" | string | null;
  status?: "POSTED" | "PENDING" | string | null;
  creditCardMetadata?: { installmentNumber?: number | null; totalInstallments?: number | null; billId?: string | null } | null;
  merchant?: { name?: string | null; businessName?: string | null } | null;
  /** Pix e transferências: quem pagou e quem recebeu (nem sempre vem) */
  paymentData?: { payer?: { name?: string | null } | null; receiver?: { name?: string | null } | null } | null;
}

export interface FaturaPluggy {
  id: string;
  dueDate: string;
  billClosingDate?: string | null;
}

export interface ItemPluggy {
  id: string;
  clientUserId?: string | null;
  status?: string | null;
  executionStatus?: string | null;
  error?: { code?: string; message?: string } | null;
  connector?: { id?: number; name?: string | null } | null;
}

// ── Identidade do usuário na Pluggy ─────────────────────────────────────────
/**
 * O clientUserId que vai no connect token e volta no item: prova que o item foi
 * criado para este usuário (ninguém registra o banco de outra pessoa colando um
 * id). É um HMAC do e-mail, para o e-mail não sair do Prumo.
 */
export function idDoClienteNaPluggy(userId: string, segredo: string): string {
  return createHmac("sha256", segredo).update(`pluggy:${userId.trim().toLowerCase()}`).digest("hex").slice(0, 40);
}

// ── Contas ──────────────────────────────────────────────────────────────────
export const tipoDaContaPluggy = (c: Pick<ContaPluggy, "type">): TipoConta => (c.type === "CREDIT" ? "cartao" : "corrente");

/** "Nubank Ultravioleta · final 1234" */
const SUBTIPOS: Record<string, { rotulo: string; jaDiz: RegExp }> = {
  CHECKING_ACCOUNT: { rotulo: "Conta corrente", jaDiz: /corrente/i },
  SAVINGS_ACCOUNT: { rotulo: "Poupança", jaDiz: /poupan/i },
};

/** "Banco Bradesco · Poupança · final 3798": o tipo distingue corrente e poupança de mesmo número. */
export function nomeDaContaPluggy(c: ContaPluggy): string {
  const nome = (c.marketingName || c.name || (c.type === "CREDIT" ? "Cartão" : "Conta")).trim();
  const sub = c.type !== "CREDIT" && c.subtype ? SUBTIPOS[c.subtype] : undefined;
  const comTipo = sub && !sub.jaDiz.test(nome) ? `${nome} · ${sub.rotulo}` : nome;
  const final = (c.number ?? "").split("-")[0].replace(/\D/g, "").slice(-4); // sem o dígito verificador
  return final ? `${comTipo} · final ${final}` : comTipo;
}

export interface ContaDoUsuario { nome: string; banco: string; tipo: string }

/**
 * Para qual conta do Prumo vão os lançamentos de uma conta conectada: a única do
 * mesmo banco e tipo, ou uma nova no formato padrão ("Nubank · Crédito"). Com
 * mais de uma do mesmo banco e tipo, ninguém adivinha: o usuário escolhe.
 */
export function sugerirContaDestino(c: ContaPluggy, instituicao: string, contas: ContaDoUsuario[]): { conta: string; nova: boolean; banco: string; tipo: TipoConta } | null {
  const tipo = tipoDaContaPluggy(c);
  const { banco } = interpretarNomeAntigo(`${instituicao} ${c.marketingName ?? ""} ${c.name ?? ""}`, tipo);
  if (banco === "outro") return null; // banco desconhecido (ex.: MeuPluggy sem nome do banco): o usuário escolhe
  const mesmas = contas.filter((x) => x.banco === banco && (x.tipo === "cartao" ? "cartao" : "corrente") === tipo);
  if (mesmas.length === 1) return { conta: mesmas[0].nome, nova: false, banco, tipo };
  if (mesmas.length > 1) return null;
  return { conta: nomeDaConta({ banco, tipo, apelido: "" }), nova: true, banco, tipo };
}

const dia = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());

/**
 * A partir de quando sincronizar: o dia seguinte ao último lançamento da conta (o
 * que veio por extrato não se repete) ou, conta sem lançamentos, os últimos 12 meses
 * (o mês atual e os 11 anteriores, o que o Open Finance costuma entregar).
 */
export function desdeSugerido(ultimoLancamento: Date | null, hoje: Date): Date {
  // nunca depois de amanhã: um lançamento com data futura não pode travar a sincronização
  if (ultimoLancamento) return new Date(Math.min(dia(ultimoLancamento), dia(hoje)) + 86_400_000);
  return new Date(Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth() - 11, 1));
}

/**
 * Janela de busca: desde a data escolhida na primeira vez; depois, só os últimos
 * 35 dias antes da última sincronização (transações chegam com atraso). Nunca
 * antes da data escolhida.
 */
export function inicioDaBusca(desde: Date, sincronizadaEm: Date | null): Date {
  if (!sincronizadaEm) return desde;
  const recente = new Date(dia(sincronizadaEm) - 35 * 86_400_000);
  return recente > desde ? recente : desde;
}

// ── Transações ──────────────────────────────────────────────────────────────
const dataDoDia = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00.000Z`);
const inicioDoMes = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
const mesDeTexto = (aaaaMm: string) => new Date(`${aaaaMm}-01T00:00:00.000Z`);

/**
 * Mês da fatura de uma compra no cartão: o vencimento da fatura a que a Pluggy a liga
 * (billId). Sem billId (compra da fatura aberta, que ainda vem pendente), conta a partir
 * da última fatura conhecida: depois do fechamento dela, cada mês a mais é uma fatura a
 * mais. A última conhecida é a mais recente em /bills ou, sem nenhuma, a do balanceDueDate
 * (no Open Finance ela pode ser a que já fechou; o fechamento, sem a data, fica 7 dias
 * antes do vencimento). Antes disso, a mesma estimativa da importação de fatura.
 */
export function mesDaFatura(t: TransacaoPluggy, faturas: FaturaPluggy[], conta: ContaPluggy): Date {
  const data = dataDoDia(t.date);
  const billId = t.creditCardMetadata?.billId;
  const fatura = billId ? faturas.find((f) => f.id === billId) : undefined;
  if (fatura?.dueDate) return inicioDoMes(dataDoDia(fatura.dueDate));

  const ultima = faturas.filter((f) => f.dueDate).sort((a, b) => b.dueDate.localeCompare(a.dueDate))[0];
  const vencimento = ultima ? dataDoDia(ultima.dueDate) : conta.creditData?.balanceDueDate ? dataDoDia(conta.creditData.balanceDueDate) : null;
  if (vencimento) {
    const fechamento = ultima?.billClosingDate ? dataDoDia(ultima.billClosingDate) : new Date(vencimento.getTime() - 7 * DIA);
    if (data.getTime() > fechamento.getTime()) {
      let meses = 1;
      while (somarMeses(fechamento, meses).getTime() < data.getTime()) meses++;
      return inicioDoMes(somarMeses(vencimento, meses));
    }
    if (!ultima) return inicioDoMes(vencimento);
  }

  const estimado = sugerirMesReferencia([new Date(data.getUTCFullYear(), data.getUTCMonth(), data.getUTCDate())]);
  return estimado ? mesDeTexto(estimado) : inicioDoMes(data);
}

const somarMeses = (d: Date, n: number) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, d.getUTCDate()));

// Compra no débito sem a loja ("DEBITO DE CARTAO" no C6): a loja vem no texto bruto ou no estabelecimento
const COMPRA_SEM_LOJA = /^(debito de cartao|compra (no |com )?(cartao de )?d[eé]bito|compra cartao debito)$/i;
// Pix sem o outro lado ("PIX RECEBIDO"): o nome vem em paymentData
const PIX_SEM_NOME = /^(pix|transfer[eê]ncia)( pix)? (recebid[oa]|enviad[oa])( pelo pix)?$/i;
// Bradesco no Open Finance: "PIX ENVIADO - DES: FULANO 26/11 - DOCTO: 123" (o extrato em PDF traz em duas colunas)
const HISTORICO_BRADESCO = /^(pix enviado|pix recebido|pix automatico|pix qr code (?:estatico|dinamico)|pagto eletron cobranca|compra .*?debito\S*)\s+-\s+(.+)$/i;

/** O texto do Open Finance no formato que o Prumo já conhece dos extratos. */
export function descricaoComoNoExtrato(texto: string): string {
  const s = texto
    .replace(/\s*\|\s*/g, " - ")                          // Nubank: "Transferência Recebida|FULANO"
    .replace(/\s+-\s+DOC(TO)?\b:?\s*[\w./-]*\s*$/i, "")    // Bradesco: " - DOCTO: 8820193" (muda a cada lançamento)
    .trim();
  const b = s.replace(/\s+/g, " ").match(HISTORICO_BRADESCO); // "PAGTO ELETRON  COBRANCA" vem com dois espaços
  if (b) return descricaoBradesco(b[1], b[2].replace(/^(des|rem):?\s+/i, ""));
  return s;
}

/**
 * Descrição como no extrato, com a parcela no fim ("LOJA X (3/10)"). Os espaços do meio ficam
 * como vieram: no cartão C6, loja e cidade em largura fixa são o que separa uma da outra.
 */
export function descricaoDaTransacao(t: TransacaoPluggy): string {
  let base = (t.description || t.descriptionRaw || "Sem descrição").replace(/[\t\r\n]+/g, " ").trim();
  if (COMPRA_SEM_LOJA.test(base.replace(/\s+/g, " "))) {
    const bruto = t.descriptionRaw?.replace(/\s+/g, " ").trim();
    const loja = bruto && !COMPRA_SEM_LOJA.test(bruto) && bruto.toLowerCase() !== base.toLowerCase().replace(/\s+/g, " ")
      ? bruto : (t.merchant?.businessName || t.merchant?.name)?.trim();
    if (loja) base = `Compra no débito - ${loja}`;
  }
  if (PIX_SEM_NOME.test(base.replace(/\s+/g, " "))) {
    const recebido = t.type === "CREDIT" || (t.type !== "DEBIT" && t.amount > 0);
    const nome = (recebido ? t.paymentData?.payer?.name : t.paymentData?.receiver?.name)?.replace(/\s+/g, " ").trim();
    if (nome) base = recebido ? `Pix recebido de ${nome}` : `Pix enviado para ${nome}`;
  }
  base = descricaoComoNoExtrato(base).slice(0, 190);
  const n = t.creditCardMetadata?.installmentNumber, total = t.creditCardMetadata?.totalInstallments;
  // parcela no C6: a fatura em arquivo traz só a loja ("GRAN EDUCACAO (9/12)"), sem a cidade em largura fixa
  if (total && total > 1) base = base.replace(/^(.{22}) .{13} [A-Z]{2,3}$/, (_, loja: string) => loja.trimEnd());
  if (t.creditCardMetadata) base = base.replace(/\s(\d{1,2})\s*\/\s*(\d{1,2})$/, " ($1/$2)"); // Nubank: "Rd Saude Online 3/3"
  if (n && total && total > 1 && !/\b\d{1,2}\s*\/\s*\d{1,2}\b/.test(base)) return `${base} (${n}/${total})`;
  return base;
}

/**
 * Como o Prumo gravava a descrição até 12/2026 (espaços juntados, texto do banco). Só para
 * reconhecer, na sincronização, um texto que ninguém editou e trocá-lo pelo formato novo.
 */
export function descricaoDaVersaoAnterior(t: TransacaoPluggy): string {
  const base = (t.description || t.descriptionRaw || "Sem descrição").trim().replace(/\s+/g, " ").slice(0, 190);
  const n = t.creditCardMetadata?.installmentNumber, total = t.creditCardMetadata?.totalInstallments;
  if (n && total && total > 1 && !/\b\d{1,2}\s*\/\s*\d{1,2}\b/.test(base)) return `${base} (${n}/${total})`;
  return base;
}

export interface LancamentoDoOpenFinance extends LancamentoImportado { idExterno: string; status: "Paga" | "Pendente" }

export interface ContextoConversao {
  conta: string;                 // conta do Prumo
  contaPluggy: ContaPluggy;
  faturas: FaturaPluggy[];       // só cartão
  fonte: string;                 // "Open Finance · Nubank"
  memoria?: FonteMemoria;
}

/** Uma transação da Pluggy como lançamento do Prumo; null para valor zero e pendente fora do cartão. */
export function transacaoParaLancamento(t: TransacaoPluggy, ctx: ContextoConversao): LancamentoDoOpenFinance | null {
  const cartao = tipoDaContaPluggy(ctx.contaPluggy) === "cartao";
  const pendente = !!t.status && t.status !== "POSTED";
  if (pendente && !(cartao && t.status === "PENDING")) return null;
  const bruto = t.amountInAccountCurrency ?? t.amount;
  const absoluto = Math.round(Math.abs(bruto) * 100) / 100;
  if (!absoluto || !t.date) return null;
  const entra = t.type === "CREDIT" ? true : t.type === "DEBIT" ? false : bruto > 0;
  const valor = entra ? absoluto : -absoluto;
  const tipo: "Entrada" | "Saída" = entra ? "Entrada" : "Saída";
  const data = dataDoDia(t.date);
  const descricao = descricaoDaTransacao(t);
  const categoria = mapearCategoria(descricao, "", tipo, ctx.memoria);
  return {
    idExterno: t.id,
    status: pendente ? "Pendente" : "Paga",
    data, descricao, valor, tipo,
    categoria: cartao ? categoriaNaFatura(descricao, valor, categoria) : categoria,
    conta: ctx.conta,
    fonte: ctx.fonte,
    mesReferencia: cartao ? mesDaFatura(t, ctx.faturas, ctx.contaPluggy) : inicioDoMes(data),
  };
}

/** Situação do item em português, para a tela. */
export function situacaoDoItem(item: Pick<ItemPluggy, "status" | "executionStatus" | "error">): { texto: string; problema: boolean } {
  const s = item.status ?? "";
  if (s === "UPDATED") return { texto: "Conectado", problema: false };
  if (s === "UPDATING") return { texto: "Atualizando no banco…", problema: false };
  if (s === "WAITING_USER_INPUT" || s === "WAITING_USER_ACTION" || item.executionStatus === "USER_AUTHORIZATION_PENDING")
    return { texto: "O banco pede uma ação sua: reconecte", problema: true };
  if (s === "LOGIN_ERROR") return { texto: "Autorização recusada ou expirada: reconecte", problema: true };
  if (s === "OUTDATED") return { texto: "Desatualizado: o banco não respondeu na última atualização", problema: true };
  return { texto: s ? `Situação: ${s}` : "Conectado", problema: !!item.error };
}

const DIA = 86_400_000;

/**
 * Reconhece o que já está no Prumo por extrato ou à mão. O banco descreve diferente no
 * Open Finance e no extrato, e a data pode andar um ou dois dias (fim de semana): vale
 * mesma conta, mesmo valor e até 3 dias de diferença, cada lançamento servindo de par
 * para um só. No cartão, a parcela vem no Open Finance com a data da fatura e no extrato
 * com a data da compra: ali também vale mesmo valor na mesma fatura (mês de referência).
 * Só dentro do período que o extrato já cobre (até o último lançamento da conta): depois
 * dele, uma compra de mesmo valor é compra nova.
 */
export function criarConciliador<T extends { conta: string; data: Date; valor: number; mesReferencia?: Date | null }>(
  existentes: T[],
  tolerancia = 3,
) {
  type Par = { dia: number; centavos: number; mes: number | null; usado: boolean; item: T };
  const porConta = new Map<string, Par[]>();
  const fim = new Map<string, number>();
  for (const l of existentes) {
    const dia = Math.floor(l.data.getTime() / DIA);
    const mes = l.mesReferencia ? mesDe(l.mesReferencia) : null;
    porConta.set(l.conta, [...(porConta.get(l.conta) ?? []), { dia, centavos: Math.round(l.valor * 100), mes, usado: false, item: l }]);
    fim.set(l.conta, Math.max(fim.get(l.conta) ?? -Infinity, dia));
  }
  /** O lançamento que já existe (e o par fica usado), ou null. `fatura` só para lançamentos de cartão. */
  return (l: { conta: string; data: Date; valor: number; fatura?: Date | null }): T | null => {
    const dia = Math.floor(l.data.getTime() / DIA);
    const pool = porConta.get(l.conta);
    if (!pool || dia > fim.get(l.conta)!) return null; // depois do extrato: sem adivinhação
    const centavos = Math.round(l.valor * 100);
    const livres = pool.filter((p) => !p.usado && p.centavos === centavos);
    let melhor: Par | null = null;
    for (const p of livres) {
      if (Math.abs(p.dia - dia) > tolerancia) continue;
      if (!melhor || Math.abs(p.dia - dia) < Math.abs(melhor.dia - dia)) melhor = p;
    }
    if (!melhor && l.fatura) {
      const mes = mesDe(l.fatura);
      melhor = livres.find((p) => p.mes === mes) ?? null;
    }
    if (!melhor) return null;
    melhor.usado = true;
    return melhor.item;
  };
}

/**
 * Arquivo (extrato ou fatura) importado depois do Open Finance: a linha que já veio pelo Open
 * Finance (mesma regra da conciliação) não entra de novo — completa o que veio. O texto do
 * arquivo substitui só o texto sem informação ("DEBITO DE CARTAO", "PIX RECEBIDO"), e a
 * categoria só entra onde estava vazia.
 */
export function completarComArquivo<L extends { conta: string; data: Date; valor: number; descricao: string; categoria: string; mesReferencia: Date }>(
  doOpenFinance: { id: number; conta: string; data: Date; valor: number; descricao: string; categoria: string | null; mesReferencia: Date | null }[],
  linhas: L[],
  cartao: boolean,
): { novas: L[]; completar: { id: number; descricao?: string; categoria?: string }[]; jaVieram: number } {
  const conciliar = criarConciliador(doOpenFinance);
  const novas: L[] = [], completar: { id: number; descricao?: string; categoria?: string }[] = [];
  let jaVieram = 0;
  for (const l of linhas) {
    const par = conciliar({ ...l, fatura: cartao ? l.mesReferencia : null });
    if (!par) { novas.push(l); continue; }
    jaVieram++;
    const m: { id: number; descricao?: string; categoria?: string } = { id: par.id };
    if (descricaoGenerica(par.descricao) && !descricaoGenerica(l.descricao)) m.descricao = l.descricao;
    if (!par.categoria && l.categoria) m.categoria = l.categoria;
    if (m.descricao || m.categoria) completar.push(m);
  }
  return { novas, completar, jaVieram };
}

function mesDe(d: Date): number {
  return d.getUTCFullYear() * 12 + d.getUTCMonth();
}
