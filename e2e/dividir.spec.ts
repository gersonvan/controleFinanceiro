// Dividir: o gasto que o padrão sugere vem marcado e fica no topo da lista,
// mesmo quando há gastos mais perto da data do Pix.
import { expect, test } from "@playwright/test";
import { entrar, vigiarErros } from "./ajuda";

const dia = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

test("o gasto sugerido pelo padrão aparece primeiro e marcado", async ({ page }) => {
  const erros = vigiarErros(page);
  await entrar(page, "Ana");
  const criados: number[] = [];
  const criar = async (data: string, descricao: string, valor: number) => {
    const r = await page.request.post("/api/lancamentos", {
      data: { data, descricao, valor, tipo: valor < 0 ? "Saída" : "Entrada", conta: "Nubank · Débito" },
    });
    expect(r.status()).toBe(201);
    const { id } = await r.json();
    criados.push(id);
    return id as number;
  };

  try {
    // mês passado: a Fulana devolveu a parte dela da operadora (ensina o padrão)
    const contaAntiga = await criar(dia(-75), "Pix enviado para OPERADORA FICTICIA TELECOM", -300);
    const pixAntigo = await criar(dia(-70), "Pix recebido de FULANA DE TESTE DIVIDIR", 60);
    expect((await page.request.put("/api/reembolsos", { data: { entradaId: pixAntigo, saidaIds: [contaAntiga] } })).ok()).toBe(true);

    // este mês: a conta é bem antes do Pix e vários gastos ficam mais perto da data dele
    await criar(dia(-38), "Pix enviado para OPERADORA FICTICIA TELECOM", -300);
    for (let i = 0; i < 6; i++) await criar(dia(-2 - i), `PADARIA DIVIDIR E2E ${i}`, -10 - i);
    await criar(dia(-2), "Pix recebido de FULANA DE TESTE DIVIDIR", 60);

    await page.goto("/lancamentos");
    const inicio = page.locator("input[type=date]").first();
    await expect(async () => {
      await page.getByRole("button", { name: "Limpar datas" }).click();
      await expect(inicio).toHaveValue("", { timeout: 1000 });
    }).toPass();
    await page.getByPlaceholder("Buscar descrição…").fill("FULANA DE TESTE DIVIDIR");
    const linha = page.locator("table tbody tr").filter({ hasText: dia(-2).split("-").reverse().join("/") });
    await linha.getByRole("button", { name: "Dividir", exact: true }).click();

    const painel = page.getByRole("dialog", { name: "Dividir" });
    await expect(painel.locator("[data-dividir=selecionados]")).toContainText("Vai abater:");
    await expect(painel.locator("[data-dividir=selecionados]")).toContainText("OPERADORA FICTICIA TELECOM");
    const primeiro = painel.locator("ul li").first();
    await expect(primeiro).toContainText("OPERADORA FICTICIA TELECOM");
    await expect(primeiro).toContainText("Sugerido pelo seu padrão");
    await expect(primeiro.getByRole("checkbox")).toBeChecked();
    // não aparece de novo mais abaixo, e os gastos perto da data continuam na lista
    await expect(painel.locator("ul li").filter({ hasText: "OPERADORA FICTICIA TELECOM" })).toHaveCount(1);
    await expect(painel.locator("ul li").filter({ hasText: "PADARIA DIVIDIR E2E" })).toHaveCount(6);
    if (process.env.PRINT_DIVIDIR) await page.screenshot({ path: process.env.PRINT_DIVIDIR });

    // desmarcar não tira o sugerido do lugar: dá para marcar de novo ali mesmo
    await primeiro.getByRole("checkbox").uncheck();
    await expect(painel.locator("[data-dividir=selecionados]")).toHaveCount(0);
    await expect(painel.locator("ul li").first()).toContainText("OPERADORA FICTICIA TELECOM");
    await painel.locator("ul li").first().getByRole("checkbox").check();
    await expect(painel.locator("[data-dividir=selecionados]")).toContainText("OPERADORA FICTICIA TELECOM");
    await painel.getByRole("button", { name: "Cancelar" }).click();
  } finally {
    for (const id of criados.reverse()) await page.request.delete(`/api/lancamentos?id=${id}`);
  }
  expect(erros).toEqual([]);
});
