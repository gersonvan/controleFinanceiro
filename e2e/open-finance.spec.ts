// Open Finance contra a Pluggy falsa (e2e/pluggy-falso.mjs): cada pessoa cadastra a
// própria Pluggy, conecta, escolhe para onde vai cada conta, sincroniza sem repetir; a
// rotina diária pede segredo; desconectar mantém os lançamentos. O widget da Pluggy
// não roda aqui: o teste pede o token e cria o item na Pluggy falsa, como o widget faria.
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { entrar, vigiarErros } from "./ajuda";

const PLUGGY = "http://localhost:3199";
// aplicações fictícias da Pluggy falsa
const APP = {
  Ana: { clientId: "teste-ana-client", clientSecret: "teste-ana-segredo" },
  Bruno: { clientId: "teste-bruno-client", clientSecret: "teste-bruno-segredo" },
};

async function cadastrarPluggy(page: Page, quem: "Ana" | "Bruno") {
  const r = await page.request.post("/api/open-finance", { data: { acao: "credencial", ...APP[quem] } });
  expect(r.ok()).toBe(true);
}

async function criarItem(request: APIRequestContext): Promise<string> {
  const r = await request.post("/api/open-finance", { data: { acao: "token" } });
  expect(r.ok()).toBe(true);
  const { accessToken } = await r.json();
  const { id } = await (await request.post(`${PLUGGY}/__teste/item`, { data: { accessToken } })).json();
  return id;
}

const doOpenFinance = async (request: APIRequestContext) => {
  const j = await (await request.get("/api/lancamentos?busca=OPEN FINANCE TESTE&page=1&limit=50")).json();
  return (j.lancamentos as { descricao: string; valor: number; tipo: string; conta: string }[])
    .sort((a, b) => a.descricao.localeCompare(b.descricao));
};

test("cadastra a própria Pluggy, conecta, sincroniza sem repetir e desconecta", async ({ page }) => {
  const erros = vigiarErros(page);
  await page.request.post(`${PLUGGY}/__teste/cenario`, { data: { fatura: "aberta" } });
  await entrar(page, "Ana");
  await page.goto("/configuracoes/open-finance");

  // sem chaves: só o passo a passo; chave errada é recusada pela Pluggy
  const form = page.locator('[data-sua-pluggy="formulario"]');
  await expect(form).toContainText("Primeiro, cadastre a sua Pluggy");
  await expect(page.getByRole("button", { name: "+ Conectar banco" })).toHaveCount(0);
  await form.getByLabel("CLIENT_ID").fill(APP.Ana.clientId);
  await form.getByLabel("CLIENT_SECRET").fill("segredo-errado");
  await form.getByRole("button", { name: "Salvar e conferir" }).click();
  await expect(page.locator("[data-open-finance] [role=alert]")).toContainText("não foram aceitos");
  await form.getByLabel("CLIENT_SECRET").fill(APP.Ana.clientSecret);
  await form.getByRole("button", { name: "Salvar e conferir" }).click();
  await expect(page.locator('[data-sua-pluggy="configurada"]')).toContainText("secret terminando em redo");
  // o secret nunca volta da API
  expect(await (await page.request.get("/api/open-finance")).text()).not.toContain(APP.Ana.clientSecret);

  const itemId = await criarItem(page.request);
  expect((await page.request.post("/api/open-finance", { data: { acao: "conectar", itemId } })).ok()).toBe(true);
  await page.reload();
  await expect(page.locator("[data-pendentes]")).toContainText("2 contas esperam");
  // só o que veio depois desta data entra (a transação de 40 dias atrás fica de fora)
  const desde = new Date(Date.now() - 10 * 86_400_000).toISOString().slice(0, 10);

  // escolha explícita: outros testes podem criar uma segunda conta do Nubank, e aí não há sugestão
  // (a sugestão é coberta em src/lib/open-finance.test.ts)
  const corrente = page.locator('[data-conta-conectada^="Conta Corrente"]');
  await corrente.getByRole("combobox").selectOption("Nubank · Débito");
  await corrente.getByLabel(/a partir de/).fill(desde);
  await corrente.getByRole("button", { name: "Confirmar" }).click();
  const cartao = page.locator('[data-conta-conectada^="Ultravioleta"]');
  await cartao.getByRole("combobox").selectOption("Nubank · Crédito");
  await cartao.getByLabel(/a partir de/).fill(desde);
  await cartao.getByRole("button", { name: "Confirmar" }).click();
  await expect(page.locator("[data-pendentes]")).toHaveCount(0);

  // gasto anotado no celular antes de o banco mandar: chega na categoria anotada
  const cincoDiasAtras = new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10);
  expect((await page.request.post("/api/anotacoes", { data: { valor: 17.49, categoria: "Lazer e Entretenimento", data: cincoDiasAtras } })).status()).toBe(201);

  await page.getByRole("button", { name: "Sincronizar tudo agora" }).click();
  await expect(page.getByRole("status")).toContainText("7 lançamento(s) novo(s)");
  await expect(page.getByRole("status")).toContainText("1 com a categoria que você anotou");
  // pendente da conta corrente e antiga não entram; a do cartão (fatura aberta) entra;
  // parcela e texto no formato do extrato; cartão na conta de crédito
  const primeiros = await doOpenFinance(page.request);
  expect(primeiros).toHaveLength(6);
  expect(primeiros).toEqual(expect.arrayContaining([
    expect.objectContaining({ descricao: "LOJA OPEN FINANCE TESTE (2/3)", valor: -120, tipo: "Saída", conta: "Nubank · Crédito" }),
    expect.objectContaining({ descricao: "ACADEMIA OPEN FINANCE TESTE", valor: -89.9, conta: "Nubank · Crédito" }),
    expect.objectContaining({ descricao: "FARMACIA OPEN FINANCE TESTE", valor: -30, conta: "Nubank · Crédito" }),
    expect.objectContaining({ descricao: "PADARIA OPEN FINANCE TESTE", valor: -25.5, tipo: "Saída", conta: "Nubank · Débito" }),
    expect.objectContaining({ descricao: "PIX RECEBIDO OPEN FINANCE TESTE", valor: 100, tipo: "Entrada", conta: "Nubank · Débito" }),
    expect.objectContaining({ descricao: "Pix enviado para FULANA OPEN FINANCE TESTE", valor: -40, conta: "Nubank · Débito" }),
  ]));

  // de novo: nada se repete
  await page.getByRole("button", { name: "Sincronizar tudo agora" }).click();
  await expect(page.getByRole("status")).toContainText("Tudo em dia");

  // a data continua editável: mais para trás, a próxima sincronização busca o que faltou,
  // menos o que já veio por extrato (outra descrição, um dia de diferença: mesmo valor basta)
  const diaDoExtrato = new Date(Date.now() - 41 * 86_400_000).toISOString().slice(0, 10);
  expect((await page.request.post("/api/lancamentos", { data: { data: diaDoExtrato, descricao: "COMPRA LOJA X (extrato)", valor: -50, tipo: "Saída", conta: "Nubank · Débito" } })).status()).toBe(201);
  const maisAntes = new Date(Date.now() - 50 * 86_400_000).toISOString().slice(0, 10);
  await corrente.getByLabel(/a partir de/).fill(maisAntes);
  await expect(corrente).toContainText("busca a partir desta data");
  await corrente.getByRole("button", { name: "Salvar data" }).click();
  await expect(corrente.getByRole("button", { name: "Salvar data" })).toHaveCount(0);
  await expect(corrente.getByLabel(/a partir de/)).toHaveValue(maisAntes);
  await page.getByRole("button", { name: "Sincronizar tudo agora" }).click();
  await expect(page.getByRole("status")).toContainText("1 lançamento(s) novo(s)");
  const descricoes = (await doOpenFinance(page.request)).map((l) => l.descricao);
  expect(descricoes).toContain("OUTRA ANTIGA OPEN FINANCE TESTE");
  expect(descricoes).not.toContain("ANTIGA OPEN FINANCE TESTE");

  // rotina diária: só com o segredo, e cada pessoa com a própria Pluggy
  expect((await page.request.get("/api/cron/open-finance")).status()).toBe(401);
  const rotina = await page.request.get("/api/cron/open-finance", { headers: { Authorization: "Bearer teste-cron" } });
  expect(rotina.ok()).toBe(true);
  expect(await rotina.json()).toMatchObject({ ok: true, novos: 0, comErro: 0 });

  // a fatura fechou: a academia confirmou (com outro id) e continua uma só; a farmácia foi cancelada e sai
  await page.request.post(`${PLUGGY}/__teste/cenario`, { data: { fatura: "fechada" } });
  await page.getByRole("button", { name: "Sincronizar tudo agora" }).click();
  await expect(page.getByRole("status")).toContainText("1 atualizado(s)");
  await expect(page.getByRole("status")).toContainText("1 compra(s) pendente(s) cancelada(s)");
  const depois = (await doOpenFinance(page.request)).map((l) => l.descricao);
  expect(depois.filter((d) => d === "ACADEMIA OPEN FINANCE TESTE")).toHaveLength(1);
  expect(depois).not.toContain("FARMACIA OPEN FINANCE TESTE");

  // extrato em arquivo depois do Open Finance: o que já veio não se repete; o texto genérico
  // ("DEBITO DE CARTAO") ganha o do extrato; o resto entra normal
  const perfil = await (await page.request.post("/api/perfis", { data: {
    nome: "Extrato CSV (teste Open Finance)", conta: "Nubank · Débito", formato: "csv", delimitador: ";", linhasPular: 1,
    modoValor: "separadas", colData: 0, colDescricao: 1, colEntrada: 2, colSaida: 3,
  } })).json();
  const br = (dias: number) => new Date(Date.now() + dias * 86_400_000).toISOString().slice(0, 10).split("-").reverse().join("/");
  const extrato = ["Data;Descrição;Entrada;Saída",
    `${br(-5)};SORVETERIA DO EXTRATO TESTE;;17,49`,     // = "DEBITO DE CARTAO" do Open Finance
    `${br(-3)};PADARIA COM OUTRO TEXTO NO EXTRATO;;25,50`, // = PADARIA do Open Finance (texto com informação fica)
    `${br(-30)};SO NO EXTRATO TESTE;;11,11`,               // não veio pelo Open Finance
    `${br(-41)};PIX ENVIADO;;50,00`,                       // sem nome, = lançamento já gravado (outro formato do extrato)
  ].join("\n");
  const imp = await page.request.post("/api/importar", { multipart: {
    perfilId: String(perfil.id), file: { name: "extrato-of.csv", mimeType: "text/csv", buffer: Buffer.from(extrato) },
  } });
  expect(imp.status()).toBe(200);
  expect(await imp.json()).toMatchObject({ novos: 1, doOpenFinance: 2, completados: 1, duplicados: 1 });
  const buscar = async (texto: string) =>
    ((await (await page.request.get(`/api/lancamentos?limit=50&busca=${encodeURIComponent(texto)}`)).json()).lancamentos as { descricao: string; idExterno?: string }[]);
  expect(await buscar("SORVETERIA DO EXTRATO TESTE")).toHaveLength(1);
  expect(await buscar("PADARIA COM OUTRO TEXTO")).toHaveLength(0);
  expect(await buscar("SO NO EXTRATO TESTE")).toHaveLength(1);

  // desconectar: a conexão sai, os lançamentos ficam
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: /^Desconectar/ }).click();
  await expect(page.getByRole("status")).toContainText("Banco desconectado");
  await expect(page.locator("[data-conexao]")).toHaveCount(0);
  expect(await doOpenFinance(page.request)).toHaveLength(6);
  // o 400 da chave errada é esperado (o navegador o registra no console)
  expect(erros.filter((e) => !e.includes("status of 400"))).toEqual([]);
});

test("cada um só usa a própria Pluggy e ninguém registra a conexão de outra pessoa", async ({ browser }) => {
  const ana = await browser.newPage();
  await entrar(ana, "Ana");
  await cadastrarPluggy(ana, "Ana");
  const itemDaAna = await criarItem(ana.request);

  const bruno = await browser.newPage();
  await entrar(bruno, "Bruno");
  // sem a própria Pluggy, o Bruno não conecta nada (nem pela Pluggy da Ana)
  expect((await bruno.request.post("/api/open-finance", { data: { acao: "token" } })).status()).toBe(409);
  // com a dele, o item da Ana não existe para ele
  await cadastrarPluggy(bruno, "Bruno");
  const r = await bruno.request.post("/api/open-finance", { data: { acao: "conectar", itemId: itemDaAna } });
  expect(r.status()).toBe(403);
  expect((await (await bruno.request.get("/api/open-finance")).json()).conexoes).toEqual([]);

  // a Ana registra a dela normalmente; o Bruno não a vê
  expect((await ana.request.post("/api/open-finance", { data: { acao: "conectar", itemId: itemDaAna } })).ok()).toBe(true);
  expect((await (await bruno.request.get("/api/open-finance")).json()).conexoes).toEqual([]);

  // a mesma conta por uma segunda conexão (o banco autorizado de novo): avisa e não deixa duplicar
  type Cc = { id: number; nome: string; jaVemDe: string | null; sugestao: unknown };
  const correnteDe = async (i: number): Promise<Cc> => {
    const j = await (await ana.request.get("/api/open-finance")).json();
    return (j.conexoes.at(i).contas as Cc[]).find((c) => c.nome.startsWith("Conta Corrente"))!;
  };
  const hoje = new Date().toISOString().slice(0, 10);
  const primeira = await correnteDe(-1);
  expect((await ana.request.patch("/api/open-finance", { data: { id: primeira.id, conta: "Nubank · Débito", desde: hoje } })).ok()).toBe(true);
  const outroItem = await criarItem(ana.request);
  expect((await ana.request.post("/api/open-finance", { data: { acao: "conectar", itemId: outroItem } })).ok()).toBe(true);
  const repetida = await correnteDe(-1);
  expect(repetida.id).not.toBe(primeira.id);
  expect(repetida.jaVemDe).toBeTruthy();
  expect(repetida.sugestao).toBeNull();
  const r2 = await ana.request.patch("/api/open-finance", { data: { id: repetida.id, conta: "Nubank · Débito", desde: hoje } });
  expect(r2.status()).toBe(409);
  expect((await r2.json()).error).toContain("Não trazer");

  // limpa as conexões da Ana
  for (const c of (await (await ana.request.get("/api/open-finance")).json()).conexoes) {
    expect((await ana.request.delete(`/api/open-finance?conexao=${c.id}`)).ok()).toBe(true);
  }
  await ana.close();
  await bruno.close();
});
