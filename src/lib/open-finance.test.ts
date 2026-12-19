import { describe, expect, it } from "vitest";
import {
  completarComArquivo, criarConciliador, descricaoDaTransacao, descricaoDaVersaoAnterior, desdeSugerido, idDoClienteNaPluggy, inicioDaBusca, mesDaFatura, nomeDaContaPluggy,
  situacaoDoItem, sugerirContaDestino, transacaoParaLancamento, type ContaPluggy, type TransacaoPluggy,
} from "./open-finance";
import { proximaPagina } from "./pluggy";

const corrente: ContaPluggy = { id: "acc-1", type: "BANK", subtype: "CHECKING_ACCOUNT", name: "Conta Corrente", number: "0001/12345-6", balance: 1500 };
const cartao: ContaPluggy = { id: "acc-2", type: "CREDIT", subtype: "CREDIT_CARD", name: "Ultravioleta", number: "5555", creditData: { balanceDueDate: "2026-12-20" } };
const t = (x: Partial<TransacaoPluggy>): TransacaoPluggy => ({ id: "t1", description: "PADARIA FICTICIA", amount: -25.5, date: "2026-11-10T00:00:00.000Z", type: "DEBIT", status: "POSTED", ...x });
const ctx = (contaPluggy: ContaPluggy, faturas = [] as { id: string; dueDate: string; billClosingDate?: string }[]) =>
  ({ conta: contaPluggy.type === "CREDIT" ? "Nubank · Crédito" : "Nubank · Débito", contaPluggy, faturas, fonte: "Open Finance · Nubank" });

describe("transação da Pluggy → lançamento", () => {
  it("direção pelo type: DEBIT sai, CREDIT entra (o sinal de amount não manda)", () => {
    const saida = transacaoParaLancamento(t({ amount: 25.5, type: "DEBIT" }), ctx(corrente))!;
    expect(saida).toMatchObject({ valor: -25.5, tipo: "Saída", idExterno: "t1", conta: "Nubank · Débito", fonte: "Open Finance · Nubank" });
    const entrada = transacaoParaLancamento(t({ amount: -100, type: "CREDIT", description: "PIX RECEBIDO" }), ctx(corrente))!;
    expect(entrada).toMatchObject({ valor: 100, tipo: "Entrada" });
    // sem type, vale o sinal
    expect(transacaoParaLancamento(t({ amount: 10, type: null }), ctx(corrente))!.tipo).toBe("Entrada");
  });

  it("data do dia em UTC e, na conta corrente, o mês da própria data", () => {
    const l = transacaoParaLancamento(t({ date: "2026-11-30T23:00:00.000Z" }), ctx(corrente))!;
    expect(l.data.toISOString()).toBe("2026-11-30T00:00:00.000Z");
    expect(l.mesReferencia.toISOString()).toBe("2026-11-01T00:00:00.000Z");
  });

  it("pendente da conta corrente e valor zero não entram; moeda estrangeira usa o valor na moeda da conta", () => {
    expect(transacaoParaLancamento(t({ status: "PENDING" }), ctx(corrente))).toBeNull();
    expect(transacaoParaLancamento(t({}), ctx(corrente))!.status).toBe("Paga");
    expect(transacaoParaLancamento(t({ amount: 0 }), ctx(corrente))).toBeNull();
    expect(transacaoParaLancamento(t({ amount: -10, amountInAccountCurrency: -55.123 }), ctx(cartao))!.valor).toBe(-55.12);
  });

  it("cartão: mês da fatura pelo billId; depois do último fechamento, a fatura aberta", () => {
    const faturas = [{ id: "b1", dueDate: "2026-11-20", billClosingDate: "2026-11-10" }];
    const ligada = t({ date: "2026-11-05", creditCardMetadata: { billId: "b1" } });
    expect(mesDaFatura(ligada, faturas, cartao).toISOString()).toBe("2026-11-01T00:00:00.000Z");
    const aberta = t({ date: "2026-11-15" });
    expect(mesDaFatura(aberta, faturas, cartao).toISOString()).toBe("2026-12-01T00:00:00.000Z");
    // antes do fechamento e sem fatura ligada: a estimativa da importação (compra + 10 dias)
    expect(mesDaFatura(t({ date: "2026-10-25" }), faturas, cartao).toISOString()).toBe("2026-11-01T00:00:00.000Z");
  });

  it("cartão no Open Finance: compra pendente depois do fechamento vai para a fatura seguinte", () => {
    // fatura fechada em 02/12, vence 09/12 (o Open Finance só mostra a fatura depois de fechar)
    const faturas = [{ id: "b1", dueDate: "2026-12-09", billClosingDate: "2026-12-02" }, { id: "b0", dueDate: "2026-11-09", billClosingDate: "2026-11-02" }];
    expect(mesDaFatura(t({ date: "2026-12-07" }), faturas, cartao).toISOString()).toBe("2027-01-01T00:00:00.000Z");
    expect(mesDaFatura(t({ date: "2027-01-05" }), faturas, cartao).toISOString()).toBe("2027-02-01T00:00:00.000Z");
    // sem /bills: o balanceDueDate pode ser o da fatura já fechada; fechamento 7 dias antes do vencimento
    const fechada: ContaPluggy = { ...cartao, creditData: { balanceDueDate: "2026-12-10" } };
    expect(mesDaFatura(t({ date: "2026-12-07" }), [], fechada).toISOString()).toBe("2027-01-01T00:00:00.000Z");
    expect(mesDaFatura(t({ date: "2026-11-28" }), [], fechada).toISOString()).toBe("2026-12-01T00:00:00.000Z");
  });

  it("cartão: pagamento da fatura (crédito) vira Pagamento de Cartão, não renda", () => {
    const l = transacaoParaLancamento(t({ type: "CREDIT", amount: 900, description: "PAGAMENTO RECEBIDO" }), ctx(cartao))!;
    expect(l).toMatchObject({ tipo: "Entrada", categoria: "Pagamento de Cartão de Crédito" });
  });

  it("cartão: a compra da fatura aberta vem pendente e entra como Pendente", () => {
    const l = transacaoParaLancamento(t({ status: "PENDING", date: "2026-12-05" }), ctx(cartao))!;
    expect(l).toMatchObject({ status: "Pendente", valor: -25.5 });
    expect(l.mesReferencia.toISOString()).toBe("2026-12-01T00:00:00.000Z"); // fatura aberta (vence 20/12)
    expect(transacaoParaLancamento(t({ status: "BLOCKED" }), ctx(cartao))).toBeNull();
  });

  it("parcela informada à parte vai para a descrição, uma vez só, no formato (n/m)", () => {
    // os espaços do meio ficam: no C6, loja e cidade em largura fixa
    expect(descricaoDaTransacao(t({ description: "LOJA  FICTICIA ", creditCardMetadata: { installmentNumber: 2, totalInstallments: 3 } }))).toBe("LOJA  FICTICIA (2/3)");
    expect(descricaoDaTransacao(t({ description: "LOJA FICTICIA 02/03", creditCardMetadata: { installmentNumber: 2, totalInstallments: 3 } }))).toBe("LOJA FICTICIA (02/03)");
    expect(descricaoDaTransacao(t({ description: "Loja Ficticia 3/3", creditCardMetadata: {} }))).toBe("Loja Ficticia (3/3)");
    // parcela do C6: só a loja, como na fatura em arquivo; compra à vista mantém a cidade
    expect(descricaoDaTransacao(t({ description: "CURSO FICTICIO         BRASILIA      BRA", creditCardMetadata: { installmentNumber: 9, totalInstallments: 12 } }))).toBe("CURSO FICTICIO (9/12)");
    expect(descricaoDaTransacao(t({ description: "PADARIA FICTICIA       FORTALEZA     BRA", creditCardMetadata: {} }))).toBe("PADARIA FICTICIA       FORTALEZA     BRA");
    expect(descricaoDaTransacao(t({ description: "", descriptionRaw: "RAW TEXTO" }))).toBe("RAW TEXTO");
  });

  it("texto no formato do extrato: Pix e boleto do Bradesco, '|' do Nubank, DOCTO fora", () => {
    const d = (description: string) => descricaoDaTransacao(t({ description }));
    expect(d("PAGTO ELETRON  COBRANCA - ESCOLA FICTICIA - DOCTO: 6")).toBe("Pagamento de boleto - ESCOLA FICTICIA");
    expect(d("PIX ENVIADO - DES FULANO DE TAL SILVA 26/11 - DOCTO: 16564")).toBe("Pix enviado para FULANO DE TAL SILVA");
    expect(d("PIX QR CODE DINAMICO - DES: PADARIA FICTICIA 05/12 - DOCTO: 1842465")).toBe("Pix enviado para PADARIA FICTICIA");
    expect(d("PIX RECEBIDO - REM: CICRANO 01/12 - DOCTO: 9")).toBe("Pix recebido de CICRANO");
    expect(d("PAGTO ELETRON COBRANCA - ESCOLA FICTICIA - DOCTO: 6")).toBe("Pagamento de boleto - ESCOLA FICTICIA");
    expect(d("RENTAB.INVEST FACILCRED* - DOCTO: 8820193")).toBe("RENTAB.INVEST FACILCRED*");
    expect(d("DEP DINHEIRO ATM - AG00001MAQ000001SEQ00001")).toBe("DEP DINHEIRO ATM - AG00001MAQ000001SEQ00001");
    expect(d("Transferência Recebida|FULANO DE TAL")).toBe("Transferência Recebida - FULANO DE TAL");
    expect(d("Compra no débito|PADARIA FICTICIA")).toBe("Compra no débito - PADARIA FICTICIA");
  });

  it("resgate do Nubank no Open Finance volta da reserva (não é renda)", () => {
    for (const description of ["Dinheiro resgatado de Saldo de Investimentos", "Resgate RDB"])
      expect(transacaoParaLancamento(t({ description, type: "CREDIT", amount: 500 }), ctx(corrente))!.categoria).toBe("Investimentos (Aportes)");
  });

  it("Pix sem o nome no texto: usa quem pagou ou quem recebeu (paymentData)", () => {
    const pd = { payer: { name: "FULANO PAGADOR" }, receiver: { name: "CICRANA RECEBEDORA" } };
    expect(descricaoDaTransacao(t({ description: "PIX RECEBIDO", type: "CREDIT", amount: 76.25, paymentData: pd }))).toBe("Pix recebido de FULANO PAGADOR");
    expect(descricaoDaTransacao(t({ description: "Pix enviado", type: "DEBIT", paymentData: pd }))).toBe("Pix enviado para CICRANA RECEBEDORA");
    expect(descricaoDaTransacao(t({ description: "PIX RECEBIDO", type: "CREDIT" }))).toBe("PIX RECEBIDO"); // sem paymentData
    expect(descricaoDaTransacao(t({ description: "Pix recebido de JOSE", type: "CREDIT", paymentData: pd }))).toBe("Pix recebido de JOSE");
  });

  it("compra no débito sem a loja: usa o texto bruto ou o estabelecimento", () => {
    expect(descricaoDaTransacao(t({ description: "DEBITO DE CARTAO", descriptionRaw: "PADARIA FICTICIA FORTALEZA BRA" }))).toBe("Compra no débito - PADARIA FICTICIA FORTALEZA BRA");
    expect(descricaoDaTransacao(t({ description: "DEBITO DE CARTAO", descriptionRaw: "DEBITO DE CARTAO", merchant: { businessName: "PADARIA FICTICIA LTDA" } }))).toBe("Compra no débito - PADARIA FICTICIA LTDA");
    expect(descricaoDaTransacao(t({ description: "DEBITO DE CARTAO" }))).toBe("DEBITO DE CARTAO"); // sem a loja em lugar nenhum
  });

  it("reconhece o texto gravado pela versão anterior (para trocar só o que ninguém editou)", () => {
    expect(descricaoDaVersaoAnterior(t({ description: "PIX ENVIADO  - DES FULANO 26/11 - DOCTO: 1" }))).toBe("PIX ENVIADO - DES FULANO 26/11 - DOCTO: 1");
    expect(descricaoDaVersaoAnterior(t({ description: "LOJA  X", creditCardMetadata: { installmentNumber: 2, totalInstallments: 3 } }))).toBe("LOJA X (2/3)");
  });
});

describe("contas conectadas", () => {
  const contas = [
    { nome: "Nubank · Débito", banco: "nubank", tipo: "corrente" },
    { nome: "Nubank · Crédito", banco: "nubank", tipo: "cartao" },
    { nome: "Itaú · Crédito", banco: "itau", tipo: "cartao" },
    { nome: "Itaú · Crédito · Black", banco: "itau", tipo: "cartao" },
  ];

  it("sugere a única conta do mesmo banco e tipo, uma nova quando não há, e nada quando há várias", () => {
    expect(sugerirContaDestino(corrente, "Nubank", contas)).toMatchObject({ conta: "Nubank · Débito", nova: false });
    expect(sugerirContaDestino(cartao, "Nubank", contas)).toMatchObject({ conta: "Nubank · Crédito", nova: false });
    expect(sugerirContaDestino(cartao, "Banco Inter", contas)).toMatchObject({ conta: "Inter · Crédito", nova: true });
    expect(sugerirContaDestino(cartao, "Itaú", contas)).toBeNull();
    expect(sugerirContaDestino(corrente, "MeuPluggy", contas)).toBeNull(); // banco desconhecido: o usuário escolhe
  });

  it("nome com final do número", () => {
    expect(nomeDaContaPluggy(corrente)).toBe("Conta Corrente · final 2345");
    expect(nomeDaContaPluggy({ ...cartao, marketingName: "Nubank Ultravioleta" })).toBe("Nubank Ultravioleta · final 5555");
    // corrente e poupança com o mesmo número: o tipo diferencia
    const bradesco = { id: "b", type: "BANK", name: "Banco Bradesco", number: "1234/3798-0" };
    expect(nomeDaContaPluggy({ ...bradesco, subtype: "CHECKING_ACCOUNT" })).toBe("Banco Bradesco · Conta corrente · final 3798");
    expect(nomeDaContaPluggy({ ...bradesco, subtype: "SAVINGS_ACCOUNT" })).toBe("Banco Bradesco · Poupança · final 3798");
  });

  it("desde: dia seguinte ao último lançamento, ou os últimos 12 meses", () => {
    const hoje = new Date("2026-12-15T12:00:00Z");
    expect(desdeSugerido(new Date("2026-12-03T00:00:00Z"), hoje).toISOString()).toBe("2026-12-04T00:00:00.000Z");
    expect(desdeSugerido(null, hoje).toISOString()).toBe("2026-01-01T00:00:00.000Z");
    expect(desdeSugerido(new Date("2026-12-28T00:00:00Z"), hoje).toISOString()).toBe("2026-12-16T00:00:00.000Z");
  });

  it("busca: desde a data escolhida na primeira vez; depois, 35 dias antes da última, nunca antes da data", () => {
    const desde = new Date("2026-06-01T00:00:00Z");
    expect(inicioDaBusca(desde, null)).toBe(desde);
    expect(inicioDaBusca(desde, new Date("2026-12-15T10:00:00Z")).toISOString()).toBe("2026-11-10T00:00:00.000Z");
    expect(inicioDaBusca(desde, new Date("2026-06-10T00:00:00Z"))).toBe(desde);
  });
});

describe("identidade e situação", () => {
  it("clientUserId: estável por pessoa, diferente entre pessoas, sem o e-mail", () => {
    const a = idDoClienteNaPluggy("ana@exemplo.com", "s"), a2 = idDoClienteNaPluggy(" ANA@exemplo.com", "s");
    expect(a).toBe(a2);
    expect(a).not.toBe(idDoClienteNaPluggy("bruno@exemplo.com", "s"));
    expect(a).not.toBe(idDoClienteNaPluggy("ana@exemplo.com", "outro"));
    expect(a).not.toContain("ana");
  });

  it("situação do item em português", () => {
    expect(situacaoDoItem({ status: "UPDATED" })).toEqual({ texto: "Conectado", problema: false });
    expect(situacaoDoItem({ status: "LOGIN_ERROR" }).problema).toBe(true);
    expect(situacaoDoItem({ status: "WAITING_USER_ACTION" }).texto).toMatch(/reconecte/);
  });

  it("próxima página da /v2: URL, caminho, query ou só o cursor", () => {
    const ini = "/v2/transactions?accountId=a&dateFrom=2026-01-01";
    expect(proximaPagina(ini, null)).toBeNull();
    expect(proximaPagina(ini, "/v2/transactions?after=x")).toBe("/v2/transactions?after=x");
    expect(proximaPagina(ini, "?accountId=a&after=x")).toBe("/v2/transactions?accountId=a&after=x");
    expect(proximaPagina(ini, "cur123")).toBe("/v2/transactions?accountId=a&dateFrom=2026-01-01&after=cur123");
  });
});

describe("conciliação com o extrato", () => {
  const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
  const extrato = [
    { conta: "Bradesco · Débito", data: d("2026-11-05"), valor: -3553.12 },
    { conta: "Bradesco · Débito", data: d("2026-11-21"), valor: -40 },
    { conta: "Bradesco · Débito", data: d("2026-11-23"), valor: 10 },
  ];
  it("mesmo valor com até 3 dias de diferença, cada um só uma vez", () => {
    const conciliar = criarConciliador(extrato);
    const ja = (l: Parameters<typeof conciliar>[0]) => !!conciliar(l);
    expect(ja({ conta: "Bradesco · Débito", data: d("2026-11-05"), valor: -3553.12 })).toBe(true);
    expect(ja({ conta: "Bradesco · Débito", data: d("2026-11-19"), valor: -40 })).toBe(true); // fim de semana
    expect(ja({ conta: "Bradesco · Débito", data: d("2026-11-20"), valor: -40 })).toBe(false); // o par já foi usado
    expect(ja({ conta: "Nubank · Débito", data: d("2026-11-05"), valor: -3553.12 })).toBe(false); // outra conta
    expect(ja({ conta: "Bradesco · Débito", data: d("2026-11-10"), valor: -99 })).toBe(false); // não está no extrato
  });
  it("depois do período do extrato, mesmo valor é lançamento novo", () => {
    const conciliar = criarConciliador(extrato);
    const ja = (l: Parameters<typeof conciliar>[0]) => !!conciliar(l);
    expect(ja({ conta: "Bradesco · Débito", data: d("2026-11-23"), valor: 10 })).toBe(true);
    expect(ja({ conta: "Bradesco · Débito", data: d("2026-12-01"), valor: -40 })).toBe(false);
    expect(ja({ conta: "Bradesco · Débito", data: d("2026-11-24"), valor: -40 })).toBe(false); // o dia seguinte já é novo
  });
  it("devolve o lançamento que casou (a importação de arquivo completa o que veio pelo Open Finance)", () => {
    const conciliar = criarConciliador(extrato);
    expect(conciliar({ conta: "Bradesco · Débito", data: d("2026-11-04"), valor: -3553.12 })).toBe(extrato[0]);
    expect(conciliar({ conta: "Bradesco · Débito", data: d("2026-11-04"), valor: -3553.12 })).toBeNull();
  });
  it("no cartão, a parcela da mesma fatura é a mesma, mesmo com a data da compra no extrato", () => {
    const fatura = [
      { conta: "C6 · Crédito", data: d("2026-03-12"), valor: -54.9, mesReferencia: d("2026-11-01") }, // GRAN (8/12)
      { conta: "C6 · Crédito", data: d("2026-10-22"), valor: -431.54, mesReferencia: d("2026-11-01") },
      { conta: "C6 · Débito", data: d("2026-11-01"), valor: -20, mesReferencia: d("2026-11-01") },
    ];
    const conciliar = criarConciliador(fatura);
    const ja = (l: Parameters<typeof conciliar>[0]) => !!conciliar(l);
    expect(ja({ conta: "C6 · Crédito", data: d("2026-10-13"), valor: -54.9, fatura: d("2026-11-01") })).toBe(true);
    expect(ja({ conta: "C6 · Crédito", data: d("2026-10-13"), valor: -54.9, fatura: d("2026-11-01") })).toBe(false); // já usada
    expect(ja({ conta: "C6 · Crédito", data: d("2026-10-13"), valor: -431.54, fatura: d("2026-10-01") })).toBe(false); // outra fatura
    // fora do cartão, o mês não basta: precisa da data perto
    expect(ja({ conta: "C6 · Débito", data: d("2026-10-15"), valor: -20 })).toBe(false);
  });
});

describe("arquivo importado depois do Open Finance", () => {
  const d = (x: string) => new Date(`${x}T00:00:00.000Z`);
  const mes = d("2026-12-01");
  const of = [
    { id: 1, conta: "C6 · Débito", data: d("2026-12-03"), valor: -14.83, descricao: "DEBITO DE CARTAO", categoria: null, mesReferencia: mes },
    { id: 2, conta: "C6 · Débito", data: d("2026-12-05"), valor: 76.25, descricao: "Pix recebido de FULANO", categoria: "Reembolso", mesReferencia: mes },
    { id: 3, conta: "C6 · Débito", data: d("2026-12-10"), valor: -20, descricao: "DEBITO DE CARTAO", categoria: "Transporte por App", mesReferencia: mes },
  ];
  const linha = (data: string, valor: number, descricao: string, categoria = "") =>
    ({ conta: "C6 · Débito", data: d(data), valor, descricao, categoria, mesReferencia: mes, tipo: valor > 0 ? "Entrada" : "Saída", fonte: "Importado C6" });

  it("não repete o que veio pelo Open Finance: completa texto genérico e categoria vazia", () => {
    const r = completarComArquivo(of, [
      linha("2026-12-02", -14.83, "Uber UBER *TRIP HELP.U SP            BRA", "Transporte por App"),
      linha("2026-12-05", 76.25, "Pix recebido de FULANO DE TAL", "Transferência Recebida"),
      linha("2026-12-10", -20, "99 POP 10Dez 10h20min SP            BRA", "Lazer"),
      linha("2026-12-08", -9.9, "PADARIA FICTICIA       FORTALEZA     BRA", "Padaria"),
      linha("2026-12-20", -14.83, "DEPOIS DO OPEN FINANCE", "Compras"),
    ], false);
    expect(r.jaVieram).toBe(3);
    expect(r.completar).toEqual([
      { id: 1, descricao: "Uber UBER *TRIP HELP.U SP            BRA", categoria: "Transporte por App" },
      // texto com nome e categoria escolhida ficam
      { id: 3, descricao: "99 POP 10Dez 10h20min SP            BRA" },
    ]);
    expect(r.novas.map((l) => l.descricao)).toEqual(["PADARIA FICTICIA       FORTALEZA     BRA", "DEPOIS DO OPEN FINANCE"]);
  });
});
