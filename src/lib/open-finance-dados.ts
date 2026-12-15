// A Pluggy de cada pessoa: guardar as chaves (secret cifrado pelo cofre) e montar o
// cliente da API com elas. O secret só é decifrado aqui, no servidor, para chamar a
// Pluggy; nunca vai para o navegador nem para o log.
import { prisma } from "./db";
import { escopoDoUsuario } from "./tenant";
import { cifrar, decifrar } from "./cofre";
import { clientePluggy, ErroPluggy, type ClientePluggy } from "./pluggy";

export interface CredencialPublica { clientId: string; final: string; atualizadaEm: Date }

export async function credencialPublica(userId: string): Promise<CredencialPublica | null> {
  const c = await prisma.credencialPluggy.findUnique({ where: escopoDoUsuario(userId), select: { clientId: true, final: true, atualizadaEm: true } });
  return c ?? null;
}

/** O cliente da Pluggy desta pessoa; sem chaves cadastradas, erro com o que fazer. */
export async function pluggyDoUsuario(userId: string): Promise<ClientePluggy> {
  const c = await prisma.credencialPluggy.findUnique({ where: escopoDoUsuario(userId) });
  if (!c) throw new ErroPluggy(409, "SEM_CREDENCIAL", "Cadastre a sua Pluggy (CLIENT_ID e CLIENT_SECRET) em Configurações → Open Finance.");
  let clientSecret: string;
  try {
    clientSecret = decifrar(c.segredo);
  } catch {
    throw new ErroPluggy(409, "CREDENCIAL_ILEGIVEL", "Não foi possível ler a chave da sua Pluggy guardada: cadastre-a de novo em Configurações → Open Finance.");
  }
  return clientePluggy({ clientId: c.clientId, clientSecret });
}

/** Confere as chaves na Pluggy e guarda (o secret cifrado). Lança ErroPluggy se a Pluggy recusar. */
export async function salvarCredencial(userId: string, clientId: string, clientSecret: string) {
  await clientePluggy({ clientId, clientSecret }).testar();
  const dados = { clientId, segredo: cifrar(clientSecret), final: clientSecret.slice(-4) };
  await prisma.credencialPluggy.upsert({
    where: escopoDoUsuario(userId),
    create: { ...dados, userId },
    update: dados,
  });
}

export async function removerCredencial(userId: string) {
  await prisma.credencialPluggy.deleteMany({ where: escopoDoUsuario(userId) });
}
