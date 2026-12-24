import { describe, expect, it } from "vitest";
import { aoSalvar, inicioDoMes, inicioEscolhido, mesesEntre, mesmoPlano, versaoDoMes } from "./fotografia-versoes";
import type { ItemPlanejado } from "./planejamento";

const mes = inicioDoMes;
const mercado = (valor: number): ItemPlanejado => ({ grupo: "variavel", descricao: "Mercado", categoria: "Supermercado e Mercearia", valor, periodicidade: "mensal" });

describe("Fotografia com data de início", () => {
  it("cada mês usa a versão que já tinha começado", () => {
    const versoes = [
      { nome: "primeira", inicio: null },
      { nome: "outubro", inicio: mes(2026, 10) },
      { nome: "atual", inicio: mes(2026, 12) },
    ];
    expect(versaoDoMes(versoes, mes(2026, 8))?.nome).toBe("primeira");
    expect(versaoDoMes(versoes, mes(2026, 10))?.nome).toBe("outubro");
    expect(versaoDoMes(versoes, mes(2026, 11))?.nome).toBe("outubro");
    expect(versaoDoMes(versoes, mes(2026, 12))?.nome).toBe("atual");
    expect(versaoDoMes(versoes, mes(2027, 3))?.nome).toBe("atual");
    expect(versaoDoMes([], mes(2026, 12))).toBeNull();
  });

  it("antes da primeira versão vale a mais antiga", () => {
    const versoes = [{ nome: "dezembro", inicio: mes(2026, 12) }, { nome: "janeiro", inicio: mes(2027, 1) }];
    expect(versaoDoMes(versoes, mes(2026, 6))?.nome).toBe("dezembro");
  });

  it("ao salvar, guarda a atual que começou antes", () => {
    // Fotografia de sempre (sem início) mudada em dezembro: a antiga fica para os meses anteriores
    expect(aoSalvar({ inicioAtual: null, atualTemItens: true, guardadas: [], novoInicio: mes(2026, 12) }))
      .toEqual({ guardarAtual: true, apagar: [] });
    // mudar de novo no mesmo mês só substitui a atual
    expect(aoSalvar({ inicioAtual: mes(2026, 12), atualTemItens: true, guardadas: [{ id: 1, inicio: null }], novoInicio: mes(2026, 12) }))
      .toEqual({ guardarAtual: false, apagar: [] });
    // primeira Fotografia: nada a guardar
    expect(aoSalvar({ inicioAtual: null, atualTemItens: false, guardadas: [], novoInicio: mes(2026, 12) }))
      .toEqual({ guardarAtual: false, apagar: [] });
  });

  it("uma mudança que começa antes substitui as que começariam depois", () => {
    // tinha marcado para janeiro; agora quer que valha já em dezembro
    expect(aoSalvar({
      inicioAtual: mes(2027, 1), atualTemItens: true,
      guardadas: [{ id: 1, inicio: null }, { id: 2, inicio: mes(2026, 12) }],
      novoInicio: mes(2026, 12),
    })).toEqual({ guardarAtual: false, apagar: [2] });
  });

  it("Fotografia esvaziada depois de outras versões também é guardada", () => {
    expect(aoSalvar({ inicioAtual: mes(2026, 11), atualTemItens: false, guardadas: [{ id: 1, inicio: null }], novoInicio: mes(2026, 12) }))
      .toEqual({ guardarAtual: true, apagar: [] });
  });

  it("este mês ou o próximo", () => {
    const hoje = new Date(2026, 11, 24); // 24/12/2026
    expect(inicioEscolhido("atual", hoje)).toEqual(mes(2026, 12));
    expect(inicioEscolhido("proximo", hoje)).toEqual(mes(2027, 1));
    expect(mesesEntre(mes(2026, 10), mes(2027, 1))).toBe(3);
    expect(mesesEntre(mes(2026, 12), mes(2026, 9))).toBe(-3);
  });

  it("salvar sem mudar nada não conta como mudança", () => {
    const comBanco = { ...mercado(1500), id: 7, ordem: 0, parcelaAtual: null, parcelaTotal: null };
    expect(mesmoPlano([comBanco], [mercado(1500)], 20, 20)).toBe(true);
    expect(mesmoPlano([comBanco], [mercado(2000)], 20, 20)).toBe(false);
    expect(mesmoPlano([comBanco], [mercado(1500)], 20, 15)).toBe(false);
    expect(mesmoPlano([comBanco], [], 20, 20)).toBe(false);
  });
});
