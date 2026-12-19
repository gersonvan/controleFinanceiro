// Pluggy falsa para os testes de ponta a ponta (porta 3199, PLUGGY_API_URL no .env.test).
// Imita só o que o Prumo usa: /auth, /connect_token, /items, /accounts, /bills e
// /v2/transactions, com dados fictícios e datas relativas a hoje. Cada pessoa tem a
// própria aplicação (APPS): um item só é visto pela aplicação que o criou. O widget de verdade
// não roda nos testes: POST /__teste/item faz o papel dele (cria o item com o
// clientUserId do connect token, como a Pluggy faz).
import { createServer } from "node:http";

const PORTA = 3199;
// aplicações fictícias de teste (clientId → clientSecret)
const APPS = { "teste-ana-client": "teste-ana-segredo", "teste-bruno-client": "teste-bruno-segredo" };
const tokens = new Map(); // accessToken → { clientUserId, clientId }
const itens = new Map();  // itemId → { clientUserId, clientId }
let seq = 0;
// fatura do cartão: "aberta" (compras pendentes) ou "fechada" (a academia confirmou com outro
// id, a farmácia foi cancelada). POST /__teste/cenario troca.
let fatura = "aberta";

const dia = (deslocamento) => {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() + deslocamento);
  return d.toISOString();
};
const proximoMes = () => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 10)).toISOString().slice(0, 10); };

const contas = (itemId) => [
  { id: `${itemId}-cc`, itemId, type: "BANK", subtype: "CHECKING_ACCOUNT", name: "Conta Corrente", number: "0001/99887-1", balance: 4321.5 },
  { id: `${itemId}-cartao`, itemId, type: "CREDIT", subtype: "CREDIT_CARD", name: "Ultravioleta", number: "7777", balance: 300, creditData: { balanceDueDate: proximoMes() } },
];

const transacoes = (accountId) => accountId.endsWith("-cc") ? [
  { id: `${accountId}-t1`, description: "PADARIA OPEN FINANCE TESTE", amount: -25.5, date: dia(-3), type: "DEBIT", status: "POSTED" },
  { id: `${accountId}-t2`, description: "PIX RECEBIDO OPEN FINANCE TESTE", amount: 100, date: dia(-2), type: "CREDIT", status: "POSTED" },
  { id: `${accountId}-t3`, description: "PENDENTE OPEN FINANCE TESTE", amount: -9, date: dia(-1), type: "DEBIT", status: "PENDING" },
  { id: `${accountId}-t4`, description: "ANTIGA OPEN FINANCE TESTE", amount: -50, date: dia(-40), type: "DEBIT", status: "POSTED" },
  { id: `${accountId}-t5`, description: "OUTRA ANTIGA OPEN FINANCE TESTE", amount: -75, date: dia(-45), type: "DEBIT", status: "POSTED" },
  // como o Bradesco manda: vira "Pix enviado para …", sem o DOCTO
  { id: `${accountId}-t6`, description: "PIX ENVIADO - DES FULANA OPEN FINANCE TESTE 01/12 - DOCTO: 123", amount: -40, date: dia(-4), type: "DEBIT", status: "POSTED" },
  // compra no débito sem a loja (como o C6 manda): o extrato em arquivo completa
  { id: `${accountId}-t7`, description: "DEBITO DE CARTAO", amount: -17.49, date: dia(-5), type: "DEBIT", status: "POSTED" },
] : [
  { id: `${accountId}-t1`, description: "LOJA OPEN FINANCE TESTE", amount: -120, date: dia(-2), type: "DEBIT", status: "POSTED", creditCardMetadata: { installmentNumber: 2, totalInstallments: 3 } },
  ...(fatura === "aberta" ? [
    { id: `${accountId}-p1`, description: "ACADEMIA OPEN FINANCE TESTE", amount: -89.9, date: dia(-1), type: "DEBIT", status: "PENDING" },
    { id: `${accountId}-p2`, description: "FARMACIA OPEN FINANCE TESTE", amount: -30, date: dia(-1), type: "DEBIT", status: "PENDING" },
  ] : [
    { id: `${accountId}-p1-ok`, description: "ACADEMIA OPEN FINANCE TESTE", amount: -89.9, date: dia(-1), type: "DEBIT", status: "POSTED" },
  ]),
];

function responder(res, status, corpo) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(corpo === undefined ? "" : JSON.stringify(corpo));
}

const pagina = (results) => ({ page: 1, total: results.length, totalPages: 1, results });

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORTA}`);
  let corpo = {};
  if (req.method === "POST") {
    let texto = "";
    for await (const parte of req) texto += parte;
    try { corpo = texto ? JSON.parse(texto) : {}; } catch { return responder(res, 400, { message: "JSON inválido" }); }
  }
  const p = url.pathname;

  if (p === "/saude") return responder(res, 200, { ok: true });
  if (p === "/auth" && req.method === "POST") {
    if (!APPS[corpo.clientId] || APPS[corpo.clientId] !== corpo.clientSecret) return responder(res, 401, { code: 401, codeDescription: "CLIENT_KEYS_UNAUTHORIZED", message: "Unauthorized" });
    return responder(res, 200, { apiKey: `chave-${corpo.clientId}` });
  }
  if (p === "/__teste/cenario" && req.method === "POST") {
    fatura = corpo.fatura === "fechada" ? "fechada" : "aberta";
    return responder(res, 200, { fatura });
  }
  if (p === "/__teste/item" && req.method === "POST") {
    const token = tokens.get(corpo.accessToken);
    if (!token) return responder(res, 400, { message: "token desconhecido" });
    const id = `item-${++seq}`;
    itens.set(id, token);
    return responder(res, 200, { id });
  }
  const app = String(req.headers["x-api-key"] ?? "").replace(/^chave-/, "");
  if (!APPS[app]) return responder(res, 403, { message: "Forbidden" });
  const doApp = (id) => { const item = itens.get(id); return item && item.clientId === app ? item : undefined; };

  if (p === "/connect_token" && req.method === "POST") {
    const accessToken = `tok-${++seq}`;
    tokens.set(accessToken, { clientUserId: corpo.options?.clientUserId ?? null, clientId: app });
    return responder(res, 200, { accessToken });
  }
  const mItem = p.match(/^\/items\/([^/]+)$/);
  if (mItem) {
    const item = doApp(mItem[1]);
    if (!item) return responder(res, 404, { message: "Item not found" });
    if (req.method === "DELETE") { itens.delete(mItem[1]); return responder(res, 200, {}); }
    return responder(res, 200, { id: mItem[1], clientUserId: item.clientUserId, status: "UPDATED", executionStatus: "SUCCESS", connector: { id: 1, name: "Nubank" } });
  }
  if (p === "/accounts") {
    const itemId = url.searchParams.get("itemId");
    return doApp(itemId) ? responder(res, 200, pagina(contas(itemId))) : responder(res, 404, { message: "Item not found" });
  }
  if (p === "/bills") return responder(res, 200, pagina([]));
  if (p === "/v2/transactions") {
    const de = url.searchParams.get("dateFrom"), ate = url.searchParams.get("dateTo");
    const results = transacoes(url.searchParams.get("accountId") ?? "")
      .filter((t) => (!de || t.date.slice(0, 10) >= de) && (!ate || t.date.slice(0, 10) <= ate));
    return responder(res, 200, { results, next: null });
  }
  responder(res, 404, { message: "Not found" });
}).listen(PORTA, () => console.log(`Pluggy falsa em http://localhost:${PORTA}`));
