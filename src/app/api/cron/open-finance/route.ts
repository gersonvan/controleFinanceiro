// Rotina diária do Open Finance (Vercel Cron, vercel.json): sincroniza todas as
// conexões, cada pessoa com a própria Pluggy. Sem sessão: só entra quem manda o CRON_SECRET (a Vercel manda sozinha
// em "Authorization: Bearer …" quando a variável existe).
import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { sincronizarTodas } from "@/lib/open-finance-sync";
import { cofreConfigurado } from "@/lib/cofre";

export const maxDuration = 300;

function autorizado(req: NextRequest): boolean {
  const segredo = process.env.CRON_SECRET;
  if (!segredo) return false;
  const recebido = Buffer.from(req.headers.get("authorization") ?? "");
  const esperado = Buffer.from(`Bearer ${segredo}`);
  return recebido.length === esperado.length && timingSafeEqual(recebido, esperado);
}

export async function GET(req: NextRequest) {
  if (!autorizado(req)) return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  if (!cofreConfigurado()) return NextResponse.json({ ok: true, conexoes: 0, aviso: "Open Finance não ativado (falta OPEN_FINANCE_CHAVE)" });
  const resultados = await sincronizarTodas();
  // sem nomes nem valores no log: só contagens
  const resumo = {
    ok: true,
    conexoes: resultados.length,
    novos: resultados.reduce((a, r) => a + r.novos, 0),
    comErro: resultados.filter((r) => r.erro).length,
  };
  console.log("Open Finance: rotina diária", resumo);
  return NextResponse.json(resumo);
}
