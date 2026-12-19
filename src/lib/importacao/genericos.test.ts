import { describe, expect, it } from "vitest";
import { semGenericosRepetidos } from "./genericos";

const d = (x: string) => new Date(`${x}T00:00:00.000Z`);
const l = (data: string, valor: number, descricao: string, conta = "Bradesco · Débito") => ({ conta, data: d(data), valor, descricao });

describe("linha sem nome de extrato em outro formato", () => {
  const gravados = [
    l("2026-11-23", -929.83, "Pix enviado para PONTO DO FRANGO"),
    l("2026-11-23", -40, "Pix enviado para LOJA FICTICIA"),
    l("2026-11-23", -320, "PIX ENVIADO"),
  ];
  it("sem nome, mesma conta, dia e valor: já estava", () => {
    const r = semGenericosRepetidos(gravados, [], [
      l("2026-11-23", -929.83, "PIX QR CODE DINAMICO"),
      l("2026-11-23", -40, "PIX QR CODE ESTATICO"),
      l("2026-11-23", -40, "PIX QR CODE ESTATICO"),           // o segundo é outro Pix: entra
      l("2026-11-24", -929.83, "PIX QR CODE DINAMICO"),       // outro dia: entra
      l("2026-11-23", -929.83, "PIX QR CODE DINAMICO", "C6 · Débito"), // outra conta: entra
      l("2026-11-23", -12.5, "PIX ENVIADO"),                   // sem par: entra
    ]);
    expect(r.repetidas).toBe(2);
    expect(r.novas).toHaveLength(4);
  });
  it("texto com nome nunca é descartado por esta regra", () => {
    expect(semGenericosRepetidos(gravados, [], [l("2026-11-23", -40, "Pix enviado para OUTRA LOJA")]).novas).toHaveLength(1);
  });
  it("o par já usado pela chave da importação não serve de novo", () => {
    // o arquivo traz "PIX ENVIADO" -320 duas vezes; a primeira é a mesma gravada (chave igual)
    const r = semGenericosRepetidos(gravados, [l("2026-11-23", -320, "PIX ENVIADO")], [l("2026-11-23", -320, "PIX ENVIADO")]);
    expect(r).toMatchObject({ repetidas: 0, novas: [expect.objectContaining({ valor: -320 })] });
  });
});
