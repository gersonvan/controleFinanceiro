// Fotografia com data de início: mudar a Fotografia não reescreve o planejado dos
// meses que já passaram. A versão atual vale a partir de um mês; as anteriores
// ficam guardadas, cada uma com o mês em que começou a valer. Funções puras —
// a leitura e a gravação ficam em fotografia-dados.ts.
import type { ItemPlanejado } from "./planejamento";

/** Dia 1 do mês, em UTC (como mesReferencia). `mes` de 1 a 12. */
export const inicioDoMes = (ano: number, mes: number) => new Date(Date.UTC(ano, mes - 1, 1));

/** Meses de `de` até `ate` (os dois no dia 1): positivo se `ate` é depois. */
export const mesesEntre = (de: Date, ate: Date) =>
  (ate.getUTCFullYear() - de.getUTCFullYear()) * 12 + (ate.getUTCMonth() - de.getUTCMonth());

export type APartirDe = "atual" | "proximo";

/** Mês em que uma Fotografia salva agora começa a valer. */
export function inicioEscolhido(aPartirDe: APartirDe, hoje = new Date()): Date {
  return inicioDoMes(hoje.getFullYear(), hoje.getMonth() + 1 + (aPartirDe === "proximo" ? 1 : 0));
}

const tempo = (d: Date | null) => (d ? d.getTime() : -Infinity); // null = desde sempre

/**
 * A versão que vale no mês: a de início mais recente que já tinha começado.
 * Mês anterior a todas: a mais antiga (antes da primeira Fotografia, o plano
 * que existe é o primeiro que a pessoa fez).
 */
export function versaoDoMes<V extends { inicio: Date | null }>(versoes: V[], mes: Date): V | null {
  if (versoes.length === 0) return null;
  const ordenadas = [...versoes].sort((a, b) => tempo(a.inicio) - tempo(b.inicio));
  const valendo = ordenadas.filter((v) => tempo(v.inicio) <= mes.getTime());
  return valendo.at(-1) ?? ordenadas[0];
}

/**
 * O que fazer com as versões ao salvar uma Fotografia que começa em `novoInicio`:
 * guardar a atual (se ela começou antes e havia um plano) e apagar as guardadas
 * que começariam junto ou depois da nova (ela passa a valer no lugar delas).
 */
export function aoSalvar(p: {
  inicioAtual: Date | null;
  atualTemItens: boolean;
  guardadas: { id: number; inicio: Date | null }[];
  novoInicio: Date;
}): { guardarAtual: boolean; apagar: number[] } {
  const apagar = p.guardadas.filter((v) => tempo(v.inicio) >= p.novoInicio.getTime()).map((v) => v.id);
  const restam = p.guardadas.length - apagar.length;
  // primeira Fotografia (nada antes): não há o que guardar. Atual vazia depois de
  // outras versões: guarda, para os meses dela continuarem sem plano.
  const guardarAtual = (p.atualTemItens || restam > 0) && tempo(p.inicioAtual) < p.novoInicio.getTime();
  return { guardarAtual, apagar };
}

const CAMPOS = ["grupo", "descricao", "categoria", "valor", "periodicidade", "parcelaAtual", "parcelaTotal"] as const;

/** Só os campos do plano (sem id, ordem, datas), para guardar e comparar. */
export function soPlano(item: ItemPlanejado): ItemPlanejado {
  return {
    grupo: item.grupo, descricao: item.descricao, categoria: item.categoria, valor: item.valor,
    periodicidade: item.periodicidade, parcelaAtual: item.parcelaAtual ?? null, parcelaTotal: item.parcelaTotal ?? null,
  };
}

/** Salvar sem mudar nada (abrir e clicar em Salvar) não cria versão. */
export function mesmoPlano(a: ItemPlanejado[], b: ItemPlanejado[], margemA: number, margemB: number): boolean {
  if (margemA !== margemB || a.length !== b.length) return false;
  return a.every((x, i) => CAMPOS.every((c) => (soPlano(x)[c] ?? null) === (soPlano(b[i])[c] ?? null)));
}
