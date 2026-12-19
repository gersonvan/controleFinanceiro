"use client";
// Anotar gasto: no celular, logo depois de pagar — valor e categoria. Quando o
// lançamento chega (Open Finance ou extrato), ele já entra na categoria anotada,
// em vez de cair em "Transferência para Terceiros" (src/lib/anotacoes.ts).
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Trash2 } from "lucide-react";
import { useCategorias } from "@/components/Categorias";
import { useEspaco } from "@/components/Espaco";
import { lerValor } from "@/lib/anotacoes";

const fmt = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const fmtDia = (d: string) => new Date(d).toLocaleDateString("pt-BR", { timeZone: "UTC", day: "2-digit", month: "2-digit" });
const DIA = 86_400_000;
/** O dia no celular (fuso de quem usa), como AAAA-MM-DD. */
const diaLocal = (atras = 0) => {
  const d = new Date(Date.now() - atras * DIA);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

interface Anotacao { id: number; data: string; valor: number; categoria: string; nota: string | null; atrasada?: boolean }
interface Encontrada extends Anotacao { lancamento: { descricao: string; conta: string; data: string } | null }

export default function AnotarPage() {
  const catalogo = useCategorias();
  const { papel } = useEspaco();
  const [valor, setValor] = useState("");
  const [categoria, setCategoria] = useState("");
  const [nota, setNota] = useState("");
  const [ontem, setOntem] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [aviso, setAviso] = useState<{ texto: string; erro?: boolean } | null>(null);
  const [dados, setDados] = useState<{ pendentes: Anotacao[]; encontradas: Encontrada[]; sugestoes: string[] } | null>(null);

  const carregar = useCallback(async () => {
    const r = await fetch("/api/anotacoes");
    if (r.ok) setDados(await r.json());
  }, []);
  useEffect(() => {
    let ativo = true;
    fetch("/api/anotacoes").then((r) => (r.ok ? r.json() : null)).then((d) => { if (ativo && d) setDados(d); });
    return () => { ativo = false; };
  }, []);

  const gastos = useMemo(() => catalogo.grupos.filter((g) => g.grupo !== "Entradas"), [catalogo]);
  const atalhos = dados?.sugestoes ?? [];
  const valorLido = lerValor(valor);
  const pronto = valorLido !== null && !!categoria && !salvando;
  const soVer = papel === "ver";

  async function anotar(e: React.FormEvent) {
    e.preventDefault();
    if (!pronto) return;
    setSalvando(true);
    setAviso(null);
    try {
      const r = await fetch("/api/anotacoes", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ valor: valorLido, categoria, nota: nota.trim() || null, data: diaLocal(ontem ? 1 : 0) }),
      });
      const j = await r.json();
      if (!r.ok) { setAviso({ texto: j.detalhes?.join(" ") || j.error || "Não foi possível anotar.", erro: true }); return; }
      setAviso({ texto: j.lancamento
        ? `${fmt(valorLido!)} em ${categoria}: já estava no Prumo (${j.lancamento.descricao}) e ficou nessa categoria.`
        : `Anotado: ${fmt(valorLido!)} em ${categoria}. Quando chegar do banco, entra nessa categoria.` });
      setValor(""); setNota(""); setCategoria(""); setOntem(false);
      await carregar();
    } finally { setSalvando(false); }
  }

  async function apagar(id: number) {
    await fetch(`/api/anotacoes?id=${id}`, { method: "DELETE" });
    await carregar();
  }

  return (
    <div className="max-w-md mx-auto space-y-4">
      <div>
        <h1 className="text-xl font-bold text-slate-800">Anotar gasto</h1>
        <p className="text-sm text-slate-500">Logo depois de pagar. Quando o Pix ou a compra chegar do banco, já entra na categoria certa.</p>
      </div>

      {soVer ? (
        <p className="card text-sm text-slate-600">Você só pode ver estas finanças.</p>
      ) : (
        <form onSubmit={anotar} className="card space-y-4" aria-label="Anotar gasto">
          <label className="block">
            <span className="text-sm font-medium text-slate-700">Quanto</span>
            <div className="mt-1 flex items-center gap-2">
              <span className="text-slate-400 text-lg">R$</span>
              {/* estilo no próprio campo: a regra global de input (globals.css) vence as classes */}
              <input
                value={valor} onChange={(e) => setValor(e.target.value)} inputMode="decimal" autoFocus enterKeyHint="next"
                placeholder="0,00" aria-label="Valor" className="flex-1 min-w-0"
                style={{ fontSize: "1.5rem", fontWeight: 600, padding: "0.6rem 0.75rem", borderRadius: "0.75rem" }}
              />
            </div>
          </label>

          <div className="flex gap-2" role="group" aria-label="Quando">
            {[["Hoje", false], ["Ontem", true]].map(([rotulo, v]) => (
              <button key={String(rotulo)} type="button" onClick={() => setOntem(v as boolean)} aria-pressed={ontem === v}
                className={`flex-1 py-2 rounded-lg text-sm border ${ontem === v ? "bg-blue-50 border-blue-300 text-blue-700 font-medium" : "border-slate-200 text-slate-600"}`}>
                {rotulo as string}
              </button>
            ))}
          </div>

          <div>
            <span className="text-sm font-medium text-slate-700">Em quê</span>
            {atalhos.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-2">
                {atalhos.map((c) => (
                  <button key={c} type="button" onClick={() => setCategoria(c)} aria-pressed={categoria === c}
                    className={`px-3 py-2 rounded-full text-sm border ${categoria === c ? "bg-blue-600 border-blue-600 text-white" : "border-slate-200 text-slate-700 bg-white"}`}>
                    {c}
                  </button>
                ))}
              </div>
            )}
            <select value={categoria} onChange={(e) => setCategoria(e.target.value)} aria-label="Categoria"
              className="mt-2 w-full">
              <option value="">{atalhos.length ? "Outra categoria…" : "Escolha a categoria…"}</option>
              {gastos.map((g) => (
                <optgroup key={g.grupo} label={g.grupo}>
                  {g.categorias.map((c) => <option key={c} value={c}>{c}</option>)}
                </optgroup>
              ))}
            </select>
          </div>

          <input value={nota} onChange={(e) => setNota(e.target.value)} maxLength={120} placeholder="O que foi (opcional): feira, presente da Ana…"
            aria-label="Nota" className="w-full" />

          <button type="submit" disabled={!pronto}
            className="w-full py-3 rounded-xl bg-blue-600 text-white font-semibold disabled:opacity-40">
            {salvando ? "Anotando…" : "Anotar"}
          </button>
        </form>
      )}

      {aviso && (
        <p role="status" className={`card text-sm ${aviso.erro ? "text-rose-800 bg-rose-50 border-rose-200" : "text-emerald-800 bg-emerald-50 border-emerald-200"}`}>{aviso.texto}</p>
      )}

      {!!dados?.pendentes.length && (
        <section className="card" data-anotacoes="esperando">
          <h2 className="text-sm font-semibold text-slate-700 mb-2">Esperando o banco</h2>
          <ul className="divide-y divide-slate-100">
            {dados.pendentes.map((a) => (
              <li key={a.id} className="py-2 flex items-start gap-2 text-sm">
                <div className="flex-1 min-w-0">
                  <div className="flex justify-between gap-2"><span className="text-slate-700">{a.categoria}</span><span className="font-medium">{fmt(a.valor)}</span></div>
                  <div className="text-xs text-slate-500">{fmtDia(a.data)}{a.nota ? ` · ${a.nota}` : ""}</div>
                  {a.atrasada && (
                    <div className="text-xs text-amber-700 mt-0.5">
                      Ainda não apareceu no banco. Foi em dinheiro? <Link href="/lancamentos?novo=1" className="underline">Lance à mão</Link> e apague a anotação.
                    </div>
                  )}
                </div>
                {!soVer && (
                  <button onClick={() => apagar(a.id)} aria-label={`Apagar anotação de ${fmt(a.valor)}`} className="p-1.5 text-slate-400 hover:text-rose-600">
                    <Trash2 size={16} aria-hidden />
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {!!dados?.encontradas.length && (
        <section className="card" data-anotacoes="encontradas">
          <h2 className="text-sm font-semibold text-slate-700 mb-2">Já chegaram do banco</h2>
          <ul className="divide-y divide-slate-100">
            {dados.encontradas.map((a) => (
              <li key={a.id} className="py-2 text-sm">
                <div className="flex justify-between gap-2"><span className="text-slate-700">{a.categoria}</span><span className="font-medium">{fmt(a.valor)}</span></div>
                <div className="text-xs text-slate-500 truncate">
                  {a.lancamento ? `${fmtDia(a.lancamento.data)} · ${a.lancamento.descricao} · ${a.lancamento.conta}` : fmtDia(a.data)}{a.nota ? ` · ${a.nota}` : ""}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
