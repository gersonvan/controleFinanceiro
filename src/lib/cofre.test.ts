import { afterEach, describe, expect, it } from "vitest";
import { cifrar, cofreConfigurado, decifrar } from "./cofre";

const original = process.env.OPEN_FINANCE_CHAVE;
afterEach(() => { process.env.OPEN_FINANCE_CHAVE = original; });

describe("cofre", () => {
  it("cifra e decifra; o texto não aparece e cada cifra é diferente", () => {
    process.env.OPEN_FINANCE_CHAVE = "chave-de-teste-com-mais-de-32-caracteres";
    const a = cifrar("segredo-ficticio"), b = cifrar("segredo-ficticio");
    expect(a).not.toContain("segredo");
    expect(a).not.toBe(b);
    expect(decifrar(a)).toBe("segredo-ficticio");
  });

  it("outra chave ou texto adulterado não decifram", () => {
    process.env.OPEN_FINANCE_CHAVE = "chave-de-teste-com-mais-de-32-caracteres";
    const guardado = cifrar("segredo-ficticio");
    const adulterado = guardado.slice(0, -4) + (guardado.endsWith("AAAA") ? "BBBB" : "AAAA");
    expect(() => decifrar(adulterado)).toThrow();
    process.env.OPEN_FINANCE_CHAVE = "outra-chave-de-teste-com-mais-de-32-caracteres";
    expect(() => decifrar(guardado)).toThrow();
  });

  it("sem chave (ou curta) o cofre fica desligado", () => {
    process.env.OPEN_FINANCE_CHAVE = "curta";
    expect(cofreConfigurado()).toBe(false);
    expect(() => cifrar("x")).toThrow();
  });
});
