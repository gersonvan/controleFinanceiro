// Fotografia com data de início: mudar a Fotografia não reescreve o planejado dos
// meses que já passaram no Planejado × Realizado.
import { expect, test } from "@playwright/test";
import { entrar, vigiarErros } from "./ajuda";

type Item = { grupo: string; descricao: string; categoria: string; valor: number; periodicidade: string };

test("mudar a Fotografia mantém o plano dos meses anteriores", async ({ page }) => {
  const erros = vigiarErros(page);
  await entrar(page, "Ana");
  const hoje = new Date();
  const esteMes = { ano: hoje.getFullYear(), mes: hoje.getMonth() + 1 };
  const antes = new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1);
  const mesPassado = { ano: antes.getFullYear(), mes: antes.getMonth() + 1 };
  const realizado = async ({ ano, mes }: { ano: number; mes: number }) =>
    (await page.request.get(`/api/planejamento/realizado?ano=${ano}&mes=${mes}`)).json();
  const aluguel = (r: { linhas: { categoria: string; planejado: number }[] }) =>
    r.linhas.find((l) => l.categoria === "Aluguel")?.planejado;

  const original = await (await page.request.get("/api/planejamento")).json();
  const itens: Item[] = original.itens.map(({ grupo, descricao, categoria, valor, periodicidade }: Item) => ({ grupo, descricao, categoria, valor, periodicidade }));
  expect(aluguel(await realizado(mesPassado))).toBe(1800);

  // quem já tem Fotografia escolhe de quando a mudança vale
  await page.goto("/planejamento");
  const inicio = page.locator("[data-fotografia=inicio]");
  await expect(inicio).toContainText("Mudanças valem a partir de");
  await expect(inicio.getByRole("combobox")).toHaveValue("atual");

  try {
    // o aluguel sobe a partir deste mês
    const novo = itens.map((i) => (i.categoria === "Aluguel" ? { ...i, valor: 2100 } : i));
    const r = await page.request.put("/api/planejamento", { data: { itens: novo, margemPercentual: original.margemPercentual, aPartirDe: "atual" } });
    expect(r.ok()).toBe(true);

    const passado = await realizado(mesPassado);
    expect(passado.fotografiaAtual).toBe(false);
    expect(aluguel(passado)).toBe(1800);
    const atual = await realizado(esteMes);
    expect(atual.fotografiaAtual).toBe(true);
    expect(aluguel(atual)).toBe(2100);

    // salvar de novo no mesmo mês não cria outra versão: o mês passado segue com a original
    await page.request.put("/api/planejamento", { data: { itens: novo.map((i) => (i.categoria === "Aluguel" ? { ...i, valor: 2200 } : i)), margemPercentual: original.margemPercentual } });
    expect(aluguel(await realizado(mesPassado))).toBe(1800);
    expect(aluguel(await realizado(esteMes))).toBe(2200);

    // na tela, o mês passado avisa que compara com a Fotografia da época
    await page.goto("/planejamento?aba=comparacao");
    const [selMes, selAno] = [page.locator("select").nth(0), page.locator("select").nth(1)];
    await selAno.selectOption(String(mesPassado.ano));
    await selMes.selectOption(String(mesPassado.mes));
    await expect(page.locator("[data-fotografia=anterior]")).toContainText("compara com a Fotografia que valia na época");
    await selAno.selectOption(String(esteMes.ano));
    await selMes.selectOption(String(esteMes.mes));
    await expect(page.locator("[data-fotografia=anterior]")).toHaveCount(0);
  } finally {
    // volta a Fotografia de antes (mesmo mês: substitui a atual; o passado já era igual)
    await page.request.put("/api/planejamento", { data: { itens, margemPercentual: original.margemPercentual } });
  }
  expect(aluguel(await realizado(esteMes))).toBe(1800);
  expect(erros).toEqual([]);
});
