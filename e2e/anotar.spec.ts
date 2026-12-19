// Anotar gasto (celular): a anotação dá a categoria ao lançamento que chega depois
// pelo extrato (ou pelo Open Finance), e liga na hora se ele já chegou. E o app
// instalável: manifesto e ícones abertos, sem login.
import { expect, test, type APIRequestContext } from "@playwright/test";
import { entrar, vigiarErros } from "./ajuda";

const hoje = () => new Date().toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" });

async function importar(api: APIRequestContext, linhas: [string, number][]) {
  const perfil = await (await api.post("/api/perfis", { data: {
    nome: `Extrato CSV (teste anotar ${Math.random().toString(36).slice(2, 7)})`, conta: "Bradesco · Débito", formato: "csv", delimitador: ";", linhasPular: 1,
    modoValor: "separadas", colData: 0, colDescricao: 1, colEntrada: 2, colSaida: 3,
  } })).json();
  const csv = ["Data;Descrição;Entrada;Saída", ...linhas.map(([d, v]) => `${hoje()};${d};;${Math.abs(v).toFixed(2).replace(".", ",")}`)].join("\n");
  const r = await api.post("/api/importar", { multipart: {
    perfilId: String(perfil.id), file: { name: "extrato-anotar.csv", mimeType: "text/csv", buffer: Buffer.from(csv) },
  } });
  expect(r.status()).toBe(200);
  return r.json() as Promise<{ novos: number; anotados: number }>;
}
const categoriaDe = async (api: APIRequestContext, texto: string) =>
  ((await (await api.get(`/api/lancamentos?limit=5&busca=${encodeURIComponent(texto)}`)).json()).lancamentos as { categoria: string | null }[])
    .map((l) => l.categoria);

test("o app instala: manifesto e ícones sem login", async ({ browser }) => {
  const ctx = await browser.newContext();
  const m = await ctx.request.get("/manifest.webmanifest");
  expect(m.status()).toBe(200);
  const manifesto = await m.json();
  expect(manifesto).toMatchObject({ short_name: "Prumo", display: "standalone", start_url: "/" });
  expect(manifesto.shortcuts[0]).toMatchObject({ url: "/anotar" });
  for (const icone of manifesto.icons as { src: string }[]) {
    const r = await ctx.request.get(icone.src);
    expect(r.status(), icone.src).toBe(200);
    expect(r.headers()["content-type"]).toContain("image/png");
  }
  await ctx.close();
});

test("anotado no celular, o lançamento chega na categoria anotada", async ({ page }) => {
  const erros = vigiarErros(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await entrar(page, "Ana");
  const api = page.request;

  // pelo botão do cabeçalho do celular
  await page.goto("/");
  await page.getByRole("link", { name: "Anotar gasto" }).first().click();
  await expect(page.getByRole("heading", { name: "Anotar gasto" })).toBeVisible();

  await page.getByLabel("Valor", { exact: true }).fill("23,45");
  await page.getByLabel("Categoria", { exact: true }).selectOption("Restaurantes e Lanches");
  await page.getByLabel("Nota", { exact: true }).fill("pastel na feira");
  await page.getByRole("button", { name: "Anotar", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Anotado: R$ 23,45 em Restaurantes e Lanches");
  const esperando = page.locator('[data-anotacoes="esperando"]');
  await expect(esperando).toContainText("pastel na feira");

  // o Pix chega pelo extrato (cairia no coringa do Pix): fica na categoria anotada
  const imp = await importar(api, [["PIX QR CODE ANOTAR TESTE", -23.45], ["OUTRO GASTO ANOTAR TESTE", -9.99]]);
  expect(imp).toMatchObject({ novos: 2, anotados: 1 });
  expect(await categoriaDe(api, "PIX QR CODE ANOTAR TESTE")).toEqual(["Restaurantes e Lanches"]);

  await page.reload();
  await expect(page.locator('[data-anotacoes="encontradas"]')).toContainText("PIX QR CODE ANOTAR TESTE");
  await expect(page.locator('[data-anotacoes="esperando"]')).toHaveCount(0);

  // já tinha chegado: liga na hora
  await importar(api, [["PIX ENVIADO ANOTAR DEPOIS TESTE", -31.2]]);
  await page.getByLabel("Valor", { exact: true }).fill("31,20");
  await page.getByLabel("Categoria", { exact: true }).selectOption("Supermercado e Mercearia");
  await page.getByRole("button", { name: "Anotar", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("já estava no Prumo (PIX ENVIADO ANOTAR DEPOIS TESTE)");
  expect(await categoriaDe(api, "PIX ENVIADO ANOTAR DEPOIS TESTE")).toEqual(["Supermercado e Mercearia"]);

  // a categoria precisa ser de gasto
  const r = await api.post("/api/anotacoes", { data: { valor: 10, categoria: "Salário", data: new Date().toISOString().slice(0, 10) } });
  expect(r.status()).toBe(400);
  expect(erros).toEqual([]);
});

test("cada um só vê as próprias anotações", async ({ page }) => {
  await entrar(page, "Bruno");
  const r = await page.request.get("/api/anotacoes");
  expect(r.status()).toBe(200);
  const { pendentes, encontradas } = await r.json();
  expect([...pendentes, ...encontradas].some((a: { nota: string | null }) => a.nota === "pastel na feira")).toBe(false);
});
