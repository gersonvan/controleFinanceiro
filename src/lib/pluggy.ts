// Cliente da API da Pluggy (https://docs.pluggy.ai). Só leitura de dados: contas,
// transações, faturas e itens; o único "escrever" é o connect token (abre o widget)
// e apagar o item ao desconectar. Nada aqui movimenta dinheiro.
//
// Cada pessoa usa a própria aplicação da Pluggy: o cliente é criado com as chaves
// dela (lib/open-finance-dados.ts decifra o secret guardado). PLUGGY_API_URL troca o
// endereço (os testes usam uma Pluggy falsa local).
import type { ContaPluggy, FaturaPluggy, ItemPluggy, TransacaoPluggy } from "./open-finance";

const base = () => (process.env.PLUGGY_API_URL || "https://api.pluggy.ai").replace(/\/$/, "");

export interface ChavesPluggy { clientId: string; clientSecret: string }

export class ErroPluggy extends Error {
  constructor(public status: number, public codigo: string | undefined, mensagem: string) {
    super(mensagem);
  }
}

// a apiKey vale 2 h e o POST /auth tem limite próprio: reaproveita por 100 min,
// por aplicação (e pelo secret: trocar o secret pede outra chave)
const chaves = new Map<string, { valor: string; expira: number }>();

async function erroDaResposta(r: Response, contexto: string): Promise<ErroPluggy> {
  let codigo: string | undefined, msg = "";
  try {
    const j = (await r.json()) as { code?: string | number; codeDescription?: string; message?: string };
    codigo = j.codeDescription ?? (j.code !== undefined ? String(j.code) : undefined);
    msg = j.message ?? "";
  } catch { /* corpo sem JSON */ }
  if (codigo === "CLIENT_SECRET_EXPIRED") msg = "a chave (CLIENT_SECRET) expirou: gere outra no painel da Pluggy e troque em Configurações → Open Finance";
  if (codigo === "CLIENT_KEYS_UNAUTHORIZED") msg = "o CLIENT_ID ou o CLIENT_SECRET não foram aceitos";
  return new ErroPluggy(r.status, codigo, `${contexto} (${r.status}${msg ? `: ${msg}` : ""}).`);
}

export function clientePluggy(cred: ChavesPluggy) {
  const cacheKey = `${cred.clientId}:${cred.clientSecret.slice(-6)}`;

  async function apiKey(renovar = false): Promise<string> {
    const atual = chaves.get(cacheKey);
    if (!renovar && atual && atual.expira > Date.now()) return atual.valor;
    const r = await fetch(`${base()}/auth`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clientId: cred.clientId, clientSecret: cred.clientSecret }),
      cache: "no-store",
    });
    if (!r.ok) throw await erroDaResposta(r, "A Pluggy recusou as chaves");
    const j = (await r.json()) as { apiKey?: string };
    if (!j.apiKey) throw new ErroPluggy(502, undefined, "A Pluggy não devolveu a chave de acesso.");
    chaves.set(cacheKey, { valor: j.apiKey, expira: Date.now() + 100 * 60_000 });
    return j.apiKey;
  }

  async function chamar<T>(caminho: string, init: RequestInit = {}, contexto = "Erro na Pluggy"): Promise<T> {
    const url = caminho.startsWith("http") ? caminho : `${base()}${caminho}`;
    const fazer = async (renovar: boolean) => fetch(url, {
      ...init,
      headers: { "Content-Type": "application/json", ...init.headers, "X-API-KEY": await apiKey(renovar) },
      cache: "no-store",
    });
    let r = await fazer(false);
    if (r.status === 401 || r.status === 403) r = await fazer(true); // chave vencida antes da hora
    if (!r.ok) throw await erroDaResposta(r, contexto);
    return (r.status === 204 ? undefined : await r.json()) as T;
  }

  async function todasAsPaginas<T>(caminho: string, contexto: string): Promise<T[]> {
    const itens: T[] = [];
    for (let pagina = 1; pagina <= 50; pagina++) {
      const sep = caminho.includes("?") ? "&" : "?";
      const j = await chamar<{ results: T[]; totalPages?: number }>(`${caminho}${sep}pageSize=500&page=${pagina}`, {}, contexto);
      itens.push(...(j.results ?? []));
      if (!j.totalPages || pagina >= j.totalPages) break;
    }
    return itens;
  }

  return {
    clientId: cred.clientId,

    /** Confere as chaves (POST /auth). */
    testar: async () => { await apiKey(true); },

    /** Token de 30 min para abrir o widget; o item criado carrega o clientUserId. Sem
     *  avoidDuplicates: no MeuPluggy cada banco é uma autorização (um item) própria, e
     *  com ele a segunda dava ITEM_USER_ALREADY_EXISTS; conta repetida é barrada no Prumo. */
    async connectToken(clientUserId: string, itemId?: string): Promise<string> {
      const j = await chamar<{ accessToken: string }>("/connect_token", {
        method: "POST",
        body: JSON.stringify({ ...(itemId ? { itemId } : {}), options: { clientUserId } }),
      }, "Não foi possível abrir a conexão com a Pluggy");
      return j.accessToken;
    },

    item: (id: string) => chamar<ItemPluggy>(`/items/${encodeURIComponent(id)}`, {}, "Não foi possível ler a conexão na Pluggy"),

    apagarItem: (id: string) => chamar<void>(`/items/${encodeURIComponent(id)}`, { method: "DELETE" }, "Não foi possível desconectar na Pluggy"),

    contas: (itemId: string) => todasAsPaginas<ContaPluggy>(`/accounts?itemId=${encodeURIComponent(itemId)}`, "Não foi possível ler as contas na Pluggy"),

    faturas: (accountId: string) => todasAsPaginas<FaturaPluggy>(`/bills?accountId=${encodeURIComponent(accountId)}`, "Não foi possível ler as faturas na Pluggy"),

    /** Transações de uma conta entre duas datas (AAAA-MM-DD), pela paginação por cursor (/v2). */
    async transacoes(accountId: string, de: string, ate: string): Promise<TransacaoPluggy[]> {
      const inicial = `/v2/transactions?${new URLSearchParams({ accountId, dateFrom: de, dateTo: ate })}`;
      const itens: TransacaoPluggy[] = [];
      let caminho: string | null = inicial;
      for (let i = 0; caminho && i < 100; i++) {
        const j: { results: TransacaoPluggy[]; next?: string | null } = await chamar(caminho, {}, "Não foi possível ler as transações na Pluggy");
        itens.push(...(j.results ?? []));
        caminho = proximaPagina(inicial, j.next);
      }
      return itens;
    },
  };
}

export type ClientePluggy = ReturnType<typeof clientePluggy>;

/** O "next" da /v2 pode vir como URL, caminho, query ("?after=…") ou só o cursor. */
export function proximaPagina(inicial: string, next: string | null | undefined): string | null {
  if (!next) return null;
  if (next.startsWith("http") || next.startsWith("/")) return next;
  const [caminho] = inicial.split("?");
  if (next.startsWith("?")) return `${caminho}${next}`;
  const p = new URLSearchParams(inicial.split("?")[1] ?? "");
  p.set("after", next);
  return `${caminho}?${p}`;
}
