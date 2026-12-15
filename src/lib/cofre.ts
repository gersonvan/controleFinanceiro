// Cofre: cifra segredos guardados no banco (hoje, o CLIENT_SECRET da Pluggy de cada
// pessoa) com AES-256-GCM. A chave vem de OPEN_FINANCE_CHAVE (variável de ambiente,
// nunca no código nem no banco); sem ela, nada é cifrado nem decifrado.
// Formato: "v1:" + base64(iv 12 bytes | tag 16 bytes | texto cifrado).
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const VERSAO = "v1:";

function chave(): Buffer {
  const bruta = process.env.OPEN_FINANCE_CHAVE;
  if (!bruta || bruta.length < 32) throw new Error("OPEN_FINANCE_CHAVE ausente ou curta (mínimo 32 caracteres)");
  return createHash("sha256").update(bruta).digest(); // 32 bytes, qualquer formato de entrada
}

export const cofreConfigurado = () => (process.env.OPEN_FINANCE_CHAVE ?? "").length >= 32;

export function cifrar(texto: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", chave(), iv);
  const cifrado = Buffer.concat([c.update(texto, "utf8"), c.final()]);
  return VERSAO + Buffer.concat([iv, c.getAuthTag(), cifrado]).toString("base64");
}

export function decifrar(guardado: string): string {
  if (!guardado.startsWith(VERSAO)) throw new Error("Formato de segredo desconhecido");
  const bruto = Buffer.from(guardado.slice(VERSAO.length), "base64");
  const d = createDecipheriv("aes-256-gcm", chave(), bruto.subarray(0, 12));
  d.setAuthTag(bruto.subarray(12, 28));
  return Buffer.concat([d.update(bruto.subarray(28)), d.final()]).toString("utf8");
}
