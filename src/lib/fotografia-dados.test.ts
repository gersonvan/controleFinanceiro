import { describe, expect, it, vi } from "vitest";

vi.mock("./db", () => ({ prisma: {} }));
import { trocarCategoriaNasVersoes } from "./fotografia-dados";
import type { Prisma } from "@prisma/client";

describe("versões guardadas acompanham a troca de categoria", () => {
  it("troca só os itens da categoria, dentro do tenant", async () => {
    const updateMany = vi.fn();
    const tx = {
      fotografiaVersao: {
        findMany: vi.fn().mockResolvedValue([
          { id: 1, itens: [
            { grupo: "fixo", descricao: "Academia", categoria: "Minha Academia", valor: 100, periodicidade: "mensal" },
            { grupo: "fixo", descricao: "Aluguel", categoria: "Aluguel", valor: 1800, periodicidade: "mensal" },
          ] },
          { id: 2, itens: [{ grupo: "fixo", descricao: "Aluguel", categoria: "Aluguel", valor: 1700, periodicidade: "mensal" }] },
        ]),
        updateMany,
      },
    } as unknown as Prisma.TransactionClient;

    await trocarCategoriaNasVersoes(tx, "ana@example.com", "Minha Academia", () => "Academia e Esportes");

    expect(updateMany).toHaveBeenCalledTimes(1); // a versão 2 não tinha a categoria
    const { where, data } = updateMany.mock.calls[0][0];
    expect(where).toEqual({ userId: "ana@example.com", id: 1 });
    expect(data.itens.map((i: { categoria: string }) => i.categoria)).toEqual(["Academia e Esportes", "Aluguel"]);
  });
});
