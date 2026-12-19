"use client";
// Configurações → Open Finance: cadastrar a própria Pluggy (CLIENT_ID e CLIENT_SECRET,
// o secret fica cifrado e nunca volta para a tela), conectar bancos pelo MeuPluggy
// (widget da Pluggy), escolher para qual conta do Prumo vai cada conta/cartão e a
// partir de quando, e sincronizar. A rotina diária (7h) também sincroniza.
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { CircleAlert, KeyRound, RefreshCw, Unplug } from "lucide-react";
import { fmt } from "@/components/financas/comum";

interface ContaConectada {
  id: number; nome: string; tipo: "corrente" | "cartao"; saldo: number | null;
  conta: string | null; ignorar: boolean; desde: string | null; sincronizadaEm: string | null;
  sugestao: { conta: string; nova: boolean } | null; desdeSugerido: string;
  jaVemDe: string | null; ultimoDeExtrato: string | null;
}
interface Conexao {
  id: number; instituicao: string; status: string; erro: string | null;
  sincronizadaEm: string | null; criadaEm: string; contas: ContaConectada[];
}
interface Credencial { clientId: string; final: string; atualizadaEm: string }
interface Estado {
  ativado: boolean;
  credencial: Credencial | null;
  contasDoUsuario: { nome: string; banco: string; tipo: string }[];
  conexoes: Conexao[];
}
interface Resultado { conexaoId: number; instituicao: string; novos: number; repetidos: number; atualizados?: number; removidos?: number; anotados?: number; erro: string | null }

// os erros do widget vêm como códigos da Pluggy
function mensagemDoWidget(codigo?: string): string {
  if (codigo?.includes("ITEM_USER_ALREADY_EXISTS")) {
    return "Essa conexão já existe na sua Pluggy. Para trazer outro banco, conecte-o primeiro em meu.pluggy.ai e depois use \"+ Conectar banco\" de novo, autorizando esse banco.";
  }
  return codigo || "A conexão não foi concluída.";
}

const dataCurta = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { timeZone: "UTC" });
const quando = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

async function enviar(metodo: string, corpo?: unknown, query = "") {
  const r = await fetch(`/api/open-finance${query}`, {
    method: metodo,
    headers: corpo ? { "Content-Type": "application/json" } : undefined,
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? "Algo deu errado. Tente de novo.");
  return j;
}

export default function OpenFinance() {
  const [estado, setEstado] = useState<Estado | null>(null);
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  const [ocupado, setOcupado] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    const r = await fetch("/api/open-finance");
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { setErro(j.error ?? "Não foi possível carregar o Open Finance."); return; }
    setEstado(j);
  }, []);
  useEffect(() => {
    let ativo = true;
    void fetch("/api/open-finance").then(async (r) => {
      const j = await r.json().catch(() => ({}));
      if (!ativo) return;
      if (!r.ok) setErro(j.error ?? "Não foi possível carregar o Open Finance.");
      else setEstado(j);
    });
    return () => { ativo = false; };
  }, []);

  async function fazer(chave: string, acao: () => Promise<void>) {
    setOcupado(chave); setErro(""); setAviso("");
    try { await acao(); } catch (e) { setErro(e instanceof Error ? e.message : String(e)); }
    finally { setOcupado(null); }
  }

  // abre o widget da Pluggy; ao conectar, registra o item aqui
  const conectar = (conexaoId?: number) => fazer(conexaoId ? `reconectar-${conexaoId}` : "conectar", async () => {
    const { accessToken } = await enviar("POST", { acao: "token", ...(conexaoId ? { conexaoId } : {}) });
    const { PluggyConnect } = await import("pluggy-connect-sdk");
    await new Promise<void>((resolve, reject) => {
      const widget = new PluggyConnect({
        connectToken: accessToken,
        includeSandbox: false,
        language: "pt",
        onSuccess: async ({ item }: { item: { id: string } }) => {
          try {
            const r = await enviar("POST", { acao: "conectar", itemId: item.id });
            setAviso(r.nova ? "Banco conectado. Agora escolha para onde vão os lançamentos de cada conta e sincronize." : "Conexão atualizada.");
            await carregar();
            resolve();
          } catch (e) { reject(e); }
        },
        onError: (e: { message?: string }) => reject(new Error(mensagemDoWidget(e?.message))),
        onClose: () => resolve(),
      });
      void widget.init().catch(reject);
    });
  });

  const sincronizar = (conexaoId?: number) => fazer(conexaoId ? `sinc-${conexaoId}` : "sinc", async () => {
    const { resultados } = (await enviar("POST", { acao: "sincronizar", ...(conexaoId ? { conexaoId } : {}) })) as { resultados: Resultado[] };
    const novos = resultados.reduce((a, r) => a + r.novos, 0);
    const atualizados = resultados.reduce((a, r) => a + (r.atualizados ?? 0), 0);
    const removidos = resultados.reduce((a, r) => a + (r.removidos ?? 0), 0);
    const anotados = resultados.reduce((a, r) => a + (r.anotados ?? 0), 0);
    const extra = [
      anotados && `${anotados} com a categoria que você anotou`,
      atualizados && `${atualizados} atualizado(s)`,
      removidos && `${removidos} compra(s) pendente(s) cancelada(s) no banco, removida(s)`,
    ].filter(Boolean).map((t) => ` ${t}.`).join("");
    const comErro = resultados.filter((r) => r.erro);
    setAviso(comErro.length
      ? `${novos} lançamento(s) novo(s).${extra} ${comErro.map((r) => `${r.instituicao || "Conexão"}: ${r.erro}`).join(" ")}`
      : (novos ? `${novos} lançamento(s) novo(s) trazido(s).` : "Tudo em dia: nenhum lançamento novo.") + extra);
    await carregar();
  });

  const desconectar = (c: Conexao) => {
    if (!confirm(`Desconectar ${c.instituicao || "este banco"}? O Prumo deixa de receber os lançamentos dele; os que já vieram ficam.`)) return;
    void fazer(`del-${c.id}`, async () => {
      await enviar("DELETE", undefined, `?conexao=${c.id}`);
      setAviso("Banco desconectado.");
      await carregar();
    });
  };

  const salvarConta = (cc: ContaConectada, dados: { conta?: string | null; desde?: string; ignorar?: boolean }) =>
    fazer(`conta-${cc.id}`, async () => { await enviar("PATCH", { id: cc.id, ...dados }); await carregar(); });

  if (erro && !estado) return <p className="card text-sm text-red-700 bg-red-50 border-red-200" role="alert">{erro}</p>;
  if (!estado) return <div className="flex justify-center py-16"><div className="spinner" /></div>;

  if (!estado.ativado) {
    return (
      <div className="card text-sm text-slate-600 space-y-2" data-open-finance-desligado>
        <p className="font-medium text-slate-800">O Open Finance ainda não está ativado neste servidor.</p>
        <p>Falta a chave que protege as chaves da Pluggy de cada pessoa (OPEN_FINANCE_CHAVE).</p>
      </div>
    );
  }

  const salvarCredencial = (clientId: string, clientSecret: string) => fazer("credencial", async () => {
    await enviar("POST", { acao: "credencial", clientId, clientSecret });
    setAviso("Sua Pluggy foi conferida e salva. Agora conecte seus bancos.");
    await carregar();
  });
  const removerCredencial = () => {
    if (!confirm("Remover as chaves da sua Pluggy? As conexões param de sincronizar até você cadastrar de novo.")) return;
    void fazer("credencial", async () => {
      await enviar("POST", { acao: "removerCredencial" });
      setAviso("Chaves removidas.");
      await carregar();
    });
  };

  if (!estado.credencial) {
    return (
      <div className="space-y-4" data-open-finance>
        {erro && <p className="card text-sm text-red-700 bg-red-50 border-red-200" role="alert">{erro}</p>}
        <SuaPluggy credencial={null} ocupado={ocupado === "credencial"} onSalvar={salvarCredencial} onRemover={removerCredencial} />
      </div>
    );
  }

  const pendentes = estado.conexoes.flatMap((c) => c.contas).filter((cc) => !cc.conta && !cc.ignorar).length;

  return (
    <div className="space-y-4" data-open-finance>
      {erro && <p className="card text-sm text-red-700 bg-red-50 border-red-200" role="alert">{erro}</p>}
      {aviso && <p className="card text-sm text-emerald-800 bg-emerald-50 border-emerald-200" role="status">{aviso}</p>}

      {/* a key remonta o cartão depois de trocar as chaves: volta ao resumo */}
      <SuaPluggy key={estado.credencial.atualizadaEm} credencial={estado.credencial} ocupado={ocupado === "credencial"} onSalvar={salvarCredencial} onRemover={removerCredencial} />

      <div className="flex gap-2 flex-wrap">
        <button className="btn btn-primary" onClick={() => void conectar()} disabled={!!ocupado}>
          {ocupado === "conectar" ? "Abrindo…" : "+ Conectar banco"}
        </button>
        {estado.conexoes.length > 0 && (
          <button className="btn btn-secondary" onClick={() => void sincronizar()} disabled={!!ocupado}>
            <RefreshCw size={14} className={ocupado === "sinc" ? "animate-spin" : ""} aria-hidden /> Sincronizar tudo agora
          </button>
        )}
      </div>

      {estado.conexoes.length === 0 && (
        <div className="card text-sm text-slate-600 space-y-2">
          <p className="font-medium text-slate-800">Nenhum banco conectado.</p>
          <p>
            Conecte pelo <strong>MeuPluggy</strong> (gratuito): na janela que abrir, escolha MeuPluggy e autorize.
            Se ainda não tem conta lá, crie em meu.pluggy.ai e conecte seus bancos pelo Open Finance primeiro.
          </p>
        </div>
      )}

      {pendentes > 0 && (
        <p className="card text-sm text-amber-800 bg-amber-50 border-amber-200 flex items-center gap-2" data-pendentes>
          <CircleAlert size={16} aria-hidden /> {pendentes === 1 ? "1 conta espera" : `${pendentes} contas esperam`} você escolher para onde vão os lançamentos.
        </p>
      )}

      {estado.conexoes.map((c) => (
        <section key={c.id} className="card !p-0" data-conexao={c.id}>
          <div className="px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100">
            <div>
              <h2 className="font-semibold text-slate-800">{c.instituicao || "Banco conectado"}</h2>
              <p className="text-xs text-slate-500">
                {c.sincronizadaEm ? `Última sincronização: ${quando(c.sincronizadaEm)}` : "Ainda não sincronizado"}
              </p>
            </div>
            <div className="flex gap-2 flex-wrap">
              <button className="btn btn-secondary text-sm" onClick={() => void sincronizar(c.id)} disabled={!!ocupado}>
                <RefreshCw size={14} className={ocupado === `sinc-${c.id}` ? "animate-spin" : ""} aria-hidden /> Sincronizar
              </button>
              {c.erro && (
                <button className="btn btn-secondary text-sm" onClick={() => void conectar(c.id)} disabled={!!ocupado}>Reconectar</button>
              )}
              <button className="btn btn-secondary text-sm" onClick={() => desconectar(c)} disabled={!!ocupado} aria-label={`Desconectar ${c.instituicao}`}>
                <Unplug size={14} aria-hidden /> Desconectar
              </button>
            </div>
          </div>
          {c.erro && <p className="px-4 sm:px-6 py-2 text-sm text-red-700 bg-red-50" role="alert" data-erro-conexao>{c.erro}</p>}
          <ul>
            {c.contas.length === 0 && (
              <li className="px-4 sm:px-6 py-3 text-sm text-slate-500" data-conexao-vazia>
                A Pluggy ainda não mandou as contas desta conexão. Elas costumam chegar em alguns minutos: clique em Sincronizar
                daqui a pouco. Se continuar vazia, confira em meu.pluggy.ai se esse banco está conectado lá e autorize-o de novo.
              </li>
            )}
            {c.contas.map((cc) => (
              <LinhaConta key={cc.id} cc={cc} contasDoUsuario={estado.contasDoUsuario} ocupado={ocupado === `conta-${cc.id}`} onSalvar={salvarConta} />
            ))}
          </ul>
        </section>
      ))}

      <p className="text-xs text-slate-500">
        Só leitura: o Prumo lê contas, cartões e transações; não movimenta dinheiro. Todo dia às 7h os bancos
        conectados são sincronizados. A categoria vem da sua <Link href="/configuracoes/memoria" className="text-blue-600 hover:underline">Memória Local</Link> e
        das regras de sempre; o que ela não souber fica sem categoria, para você revisar.
      </p>
    </div>
  );
}

// A Pluggy da pessoa: o passo a passo e o formulário (sem chaves) ou o resumo (com chaves).
function SuaPluggy({ credencial, ocupado, onSalvar, onRemover }: {
  credencial: Credencial | null; ocupado: boolean;
  onSalvar: (clientId: string, clientSecret: string) => void; onRemover: () => void;
}) {
  const [editando, setEditando] = useState(!credencial);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");

  if (credencial && !editando) {
    return (
      <section className="card flex flex-wrap items-center justify-between gap-3" data-sua-pluggy="configurada">
        <div className="flex items-center gap-3 min-w-0">
          <span className="shrink-0 w-8 h-8 rounded-full bg-emerald-50 text-emerald-700 flex items-center justify-center"><KeyRound size={16} aria-hidden /></span>
          <div className="min-w-0">
            <p className="text-sm font-medium text-slate-800">Sua Pluggy está configurada</p>
            <p className="text-xs text-slate-500 break-words">
              CLIENT_ID {credencial.clientId.slice(0, 8)}… · secret terminando em {credencial.final} · salva em {dataCurta(credencial.atualizadaEm)}
            </p>
          </div>
        </div>
        <div className="flex gap-2">
          <button className="btn btn-secondary text-sm" onClick={() => setEditando(true)} disabled={ocupado}>Trocar chaves</button>
          <button className="btn btn-secondary text-sm" onClick={onRemover} disabled={ocupado}>Remover</button>
        </div>
      </section>
    );
  }

  return (
    <section className="card space-y-4" data-sua-pluggy="formulario">
      <div>
        <h2 className="font-semibold text-slate-800">{credencial ? "Trocar as chaves da sua Pluggy" : "Primeiro, cadastre a sua Pluggy"}</h2>
        <p className="text-sm text-slate-600 mt-1">
          Cada pessoa usa a própria conta na Pluggy (gratuita para uso pessoal): seus dados bancários ficam com você, não com quem administra o Prumo.
        </p>
      </div>
      {!credencial && (
        <ol className="text-sm text-slate-600 list-decimal pl-5 space-y-1">
          <li>Em <strong>meu.pluggy.ai</strong>, crie sua conta e conecte seus bancos pelo Open Finance.</li>
          <li>Em <strong>dashboard.pluggy.ai</strong>, crie a conta de desenvolvedor e inclua o conector <strong>MeuPluggy</strong> na lista de conectores.</li>
          <li>Ainda no painel, crie uma <strong>Development Application</strong> e copie o CLIENT_ID e o CLIENT_SECRET para cá.</li>
        </ol>
      )}
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); onSalvar(clientId.trim(), clientSecret.trim()); }}>
        <label className="text-xs text-slate-600 flex flex-col gap-1">
          CLIENT_ID
          <input value={clientId} onChange={(e) => setClientId(e.target.value)} autoComplete="off" spellCheck={false} required />
        </label>
        <label className="text-xs text-slate-600 flex flex-col gap-1">
          CLIENT_SECRET
          <input type="password" value={clientSecret} onChange={(e) => setClientSecret(e.target.value)} autoComplete="new-password" spellCheck={false} required />
        </label>
        <p className="sm:col-span-2 text-xs text-slate-500">
          O Prumo confere as chaves na Pluggy antes de salvar. O CLIENT_SECRET fica guardado cifrado e não aparece mais na tela;
          ele vence em 180 dias, e aí é só gerar outro no painel da Pluggy e trocar aqui.
        </p>
        <div className="sm:col-span-2 flex gap-2">
          <button type="submit" className="btn btn-primary" disabled={ocupado || !clientId.trim() || !clientSecret.trim()}>
            {ocupado ? "Conferindo…" : "Salvar e conferir"}
          </button>
          {credencial && <button type="button" className="btn btn-secondary" onClick={() => setEditando(false)} disabled={ocupado}>Cancelar</button>}
        </div>
      </form>
    </section>
  );
}

function LinhaConta({ cc, contasDoUsuario, ocupado, onSalvar }: {
  cc: ContaConectada; contasDoUsuario: Estado["contasDoUsuario"]; ocupado: boolean;
  onSalvar: (cc: ContaConectada, dados: { conta?: string | null; desde?: string; ignorar?: boolean }) => void;
}) {
  const compativeis = contasDoUsuario.filter((u) => (u.tipo === "cartao") === (cc.tipo === "cartao"));
  const desde = (cc.desde ?? cc.desdeSugerido).slice(0, 10);
  const [rascunho, setRascunho] = useState<{ conta: string; desde: string }>({
    conta: cc.conta ?? cc.sugestao?.conta ?? "", desde,
  });
  const valor = cc.ignorar ? "__ignorar__" : cc.conta ?? "";
  const pendente = !cc.conta && !cc.ignorar;

  return (
    <li className={`px-4 sm:px-6 py-3 border-t border-slate-100 first:border-0 space-y-2 ${pendente ? "bg-amber-50/40" : ""}`} data-conta-conectada={cc.nome}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-sm text-slate-800">
          {cc.nome} <span className="text-xs text-slate-500">· {cc.tipo === "cartao" ? "Crédito" : "Débito"}</span>
        </span>
        {cc.saldo !== null && cc.tipo === "corrente" && <span className="text-sm text-slate-600">saldo {fmt(cc.saldo)}</span>}
      </div>

      {pendente && cc.jaVemDe && (
        <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-2" data-ja-vem-de>
          Parece a mesma conta que já vem pela conexão {cc.jaVemDe}. Escolha &quot;Não trazer&quot; para não duplicar os lançamentos.
        </p>
      )}
      {pendente ? (
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs text-slate-600 flex flex-col gap-1">
            Lançamentos vão para
            <select value={rascunho.conta} onChange={(e) => setRascunho((r) => ({ ...r, conta: e.target.value }))} aria-label={`Conta do Prumo para ${cc.nome}`}>
              <option value="">Escolha…</option>
              {cc.sugestao?.nova && <option value={cc.sugestao.conta}>{cc.sugestao.conta} (nova)</option>}
              {compativeis.map((u) => <option key={u.nome} value={u.nome}>{u.nome}</option>)}
            </select>
          </label>
          <label className="text-xs text-slate-600 flex flex-col gap-1">
            A partir de
            <input type="date" value={rascunho.desde} onChange={(e) => setRascunho((r) => ({ ...r, desde: e.target.value }))} aria-label={`Sincronizar ${cc.nome} a partir de`} />
          </label>
          <button className="btn btn-primary text-sm" disabled={ocupado || !rascunho.conta || !rascunho.desde}
            onClick={() => onSalvar(cc, { conta: rascunho.conta, desde: rascunho.desde, ignorar: false })}>
            Confirmar
          </button>
          <button className="btn btn-secondary text-sm" disabled={ocupado} onClick={() => onSalvar(cc, { ignorar: true })}>Não trazer</button>
          <p className="basis-full text-xs text-slate-500">
            A data evita repetir o que já veio por extrato: a sugestão é o dia seguinte ao último lançamento dessa conta.
          </p>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
          <select value={valor} disabled={ocupado} aria-label={`Conta do Prumo para ${cc.nome}`}
            onChange={(e) => onSalvar(cc, e.target.value === "__ignorar__" ? { ignorar: true } : { conta: e.target.value, ignorar: false, desde })}>
            <option value="__ignorar__">Não trazer</option>
            {cc.ignorar && cc.sugestao?.nova && <option value={cc.sugestao.conta}>{cc.sugestao.conta} (nova)</option>}
            {compativeis.map((u) => <option key={u.nome} value={u.nome}>{u.nome}</option>)}
          </select>
          {!cc.ignorar && cc.desde && (
            <>
              <label className="text-xs text-slate-500 flex items-center gap-1">
                desde
                <input type="date" value={rascunho.desde} disabled={ocupado} className="text-xs py-1"
                  onChange={(e) => setRascunho((r) => ({ ...r, desde: e.target.value }))} aria-label={`Sincronizar ${cc.nome} a partir de`} />
              </label>
              {rascunho.desde && rascunho.desde !== desde ? (
                <>
                  <button className="btn btn-primary text-xs py-1" disabled={ocupado} onClick={() => onSalvar(cc, { desde: rascunho.desde })}>Salvar data</button>
                  <button className="btn btn-secondary text-xs py-1" disabled={ocupado} onClick={() => setRascunho((r) => ({ ...r, desde }))}>Cancelar</button>
                </>
              ) : cc.sincronizadaEm && <span className="text-xs text-slate-500">sincronizada {quando(cc.sincronizadaEm)}</span>}
            </>
          )}
          {rascunho.desde && rascunho.desde !== desde && (
            <p className="basis-full text-xs text-slate-500">
              {rascunho.desde < desde
                ? "Na próxima sincronização o Prumo busca a partir desta data; o que já veio pelo Open Finance não se repete."
                : "Daqui em diante só entra o que for desta data em diante; o que já veio antes continua lá."}
              {rascunho.desde < desde && cc.ultimoDeExtrato && rascunho.desde <= cc.ultimoDeExtrato.slice(0, 10) && (
                <strong className="block text-amber-800" data-aviso-extrato>
                  {cc.conta} já tem lançamentos de extrato ou feitos à mão até {dataCurta(cc.ultimoDeExtrato)}. Até essa data, o Prumo
                  só traz o que não achar lá (mesmo valor, até 3 dias de diferença); confira depois de sincronizar.
                </strong>
              )}
            </p>
          )}
        </div>
      )}
    </li>
  );
}
