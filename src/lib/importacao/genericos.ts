// Extrato do mesmo banco em outro formato: o PDF do Bradesco traz "Pix enviado para FULANO",
// o CSV só "PIX ENVIADO". A chave da importação (data, descrição e valor) não pega; esta pega
// a linha sem nome que bate com um lançamento já gravado na mesma conta, no mesmo dia e com o
// mesmo valor. Cada lançamento gravado serve de par a uma linha só: dois Pix iguais no mesmo
// dia, se forem dois de verdade, entram os dois.
import { descricaoGenerica } from "../categorias";

type Basico = { conta: string; data: Date; valor: number };
const chave = (l: Basico) => `${l.conta}|${l.data.toISOString().slice(0, 10)}|${Math.round(l.valor * 100)}`;

/**
 * `existentes`: o que já está gravado (fora do Open Finance, que tem a própria conciliação);
 * `jaRepetidas`: linhas do arquivo que a chave da importação já reconheceu (usam o par delas);
 * `linhas`: as que sobraram. Devolve as que entram e quantas eram repetidas sem nome.
 */
export function semGenericosRepetidos<L extends Basico & { descricao: string }>(
  existentes: Basico[],
  jaRepetidas: Basico[],
  linhas: L[],
): { novas: L[]; repetidas: number } {
  const livres = new Map<string, number>();
  for (const e of existentes) livres.set(chave(e), (livres.get(chave(e)) ?? 0) + 1);
  for (const r of jaRepetidas) if (livres.get(chave(r))) livres.set(chave(r), livres.get(chave(r))! - 1);
  const novas: L[] = [];
  let repetidas = 0;
  for (const l of linhas) {
    const k = chave(l);
    if (descricaoGenerica(l.descricao) && livres.get(k)) {
      livres.set(k, livres.get(k)! - 1);
      repetidas++;
    } else novas.push(l);
  }
  return { novas, repetidas };
}
