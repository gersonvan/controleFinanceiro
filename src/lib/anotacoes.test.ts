import { describe, expect, it } from "vitest";
import { casarAnotacoes, lerValor } from "./anotacoes";

const d = (x: string) => new Date(`${x}T12:00:00.000Z`);
const anot = (id: number, data: string, valor: number, criada = data) => ({ id, data: d(data), valor, createdAt: d(criada) });
const lanc = (id: number, data: string, valor: number, categoria: string | null, chegou = data) => ({ id, data: d(data), valor, categoria, createdAt: d(chegou) });

describe("anotação casa com o lançamento que chega depois", () => {
  it("mesmo valor de saída, perto da data; o mais perto vence", () => {
    expect(casarAnotacoes([anot(1, "2026-12-10", 12.5)], [
      lanc(10, "2026-12-13", -12.5, null, "2026-12-14"),
      lanc(11, "2026-12-10", -12.5, "Transferência para Terceiros", "2026-12-11"),
    ])).toEqual([{ anotacaoId: 1, lancamentoId: 11 }]);
  });
  it("fora da janela, entrada ou outro valor: não casa", () => {
    expect(casarAnotacoes([anot(1, "2026-12-10", 12.5)], [
      lanc(10, "2026-12-15", -12.5, null),
      lanc(11, "2026-12-08", -12.5, null),
      lanc(12, "2026-12-10", 12.5, null),
      lanc(13, "2026-12-10", -12.51, null),
    ])).toEqual([]);
  });
  it("categoria escolhida antes da anotação fica; a dada na chegada (depois) é trocada", () => {
    expect(casarAnotacoes([anot(1, "2026-12-10", 30)], [lanc(10, "2026-12-10", -30, "Farmácia", "2026-12-09")])).toEqual([]);
    expect(casarAnotacoes([anot(1, "2026-12-10", 30, "2026-12-10")], [lanc(10, "2026-12-11", -30, "Farmácia", "2026-12-11")]))
      .toEqual([{ anotacaoId: 1, lancamentoId: 10 }]);
  });
  it("pagamento da fatura ou transferência entre contas nunca é o gasto anotado", () => {
    expect(casarAnotacoes([anot(1, "2026-12-10", 500)], [lanc(10, "2026-12-10", -500, "Pagamento de Cartão de Crédito", "2026-12-11")])).toEqual([]);
  });
  it("duas anotações iguais pegam dois lançamentos; cada lançamento uma vez só", () => {
    const r = casarAnotacoes([anot(1, "2026-12-10", 8), anot(2, "2026-12-10", 8), anot(3, "2026-12-10", 8)],
      [lanc(10, "2026-12-10", -8, null), lanc(11, "2026-12-11", -8, null)]);
    expect(r).toEqual([{ anotacaoId: 1, lancamentoId: 10 }, { anotacaoId: 2, lancamentoId: 11 }]);
  });
});

describe("valor digitado", () => {
  it.each([["12,50", 12.5], ["12.5", 12.5], ["1.234,56", 1234.56], ["R$ 8", 8], ["1.234", 1234], ["0,99", 0.99]])("%s", (t, v) => expect(lerValor(t)).toBe(v));
  it.each(["", "0", "abc", "-5", "1,234"])("%s não é valor", (t) => expect(lerValor(t)).toBeNull());
});
