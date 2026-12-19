import { documentoDeOutraPessoa, nomeParaConferir } from "@/lib/importacao/titular";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getSessionUserId } from "@/lib/session";
import { escopoDoUsuario } from "@/lib/tenant";
import { corpoGrandeDemais, lerArquivo } from "@/lib/validacao";
import { chaveDataValor, chaveLancamento, decodificarTexto, ehParcela, ehPDF, extrairTextoPDF } from "@/lib/importacao/arquivo";
import { detectarBancoOFX, detectarFormato, detectarPerfilCSV, ehOFXCartao } from "@/lib/importacao/detectar";
import { importar, type PerfilCompleto } from "@/lib/importacao/engine";
import { sugerirMesReferencia } from "@/lib/importacao/mes-referencia";
import { detectarBancoPDF } from "@/lib/importacao/pdf";
import { ensureBuiltinPerfis } from "@/lib/importacao/perfis-nativos";
import { conferirFatura, type ConferenciaFatura } from "@/lib/importacao/conferencia";
import { bancoTipoDoPerfil, resolverConta } from "@/lib/contas";
import { completarComArquivo } from "@/lib/open-finance";
import { semGenericosRepetidos } from "@/lib/importacao/genericos";

export interface AnaliseArquivo {
  formato: "ofx" | "pdf" | "csv";
  reconhecido: boolean;
  banco: string;
  motivo?: string; // por que precisa de configuração manual
  perfil?: { id: number; nome: string; conta: string; usaMesReferencia: boolean };
  total?: number;
  novos?: number;
  duplicados?: number;
  // Novos que batem em data e valor com lançamentos já gravados com outra
  // descrição: provável mesmo extrato em outro formato (ex.: OFX depois do CSV).
  suspeitos?: number;
  // já vieram pelo Open Finance (mesma conta e valor, data perto): a importação completa, não repete
  doOpenFinance?: number;
  periodo?: { inicio: string; fim: string };
  mesReferenciaSugerido?: string | null;
  // o titular do documento não bate com o nome do usuário (nome = titular, quando o documento diz)
  outraPessoa?: { nome: string | null } | null;
  // soma lida × resumo impresso na fatura (PDF); null quando a fatura não traz um resumo conhecido
  conferencia?: ConferenciaFatura | null;
}

const diaISO = (d: Date) => d.toISOString().slice(0, 10);

// Analisa um arquivo sem gravar nada: identifica formato, banco e perfil do
// usuário, conta os lançamentos e quantos já existem. Base da importação de
// vários arquivos de uma vez; a gravação continua em POST /api/importar.
export async function POST(req: NextRequest) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "Não autorizado" }, { status: 401 });

  const grande = corpoGrandeDemais(req);
  if (grande) return grande;
  const arquivo = lerArquivo(await req.formData());
  if (!arquivo.ok) return arquivo.resposta;
  const file = arquivo.dados;

  const buffer = Buffer.from(await file.arrayBuffer());
  const pdf = ehPDF(buffer);

  let texto: string;
  if (pdf) {
    try {
      texto = await extrairTextoPDF(buffer);
    } catch (e) {
      console.error("Erro ao ler PDF na análise", e);
      return NextResponse.json({
        formato: "pdf", reconhecido: false, banco: "PDF",
        motivo: "Não foi possível ler o PDF. Ele precisa ser o PDF digital do banco, não escaneado.",
      } satisfies AnaliseArquivo);
    }
  } else {
    texto = decodificarTexto(buffer);
  }

  const formato = pdf ? "pdf" : detectarFormato(texto, file.name);

  let builtinKey: string | null;
  let banco: string;
  if (formato === "ofx") {
    const r = detectarBancoOFX(texto);
    builtinKey = r.builtinKey;
    banco = r.orgName;
  } else if (formato === "pdf") {
    const r = detectarBancoPDF(texto);
    builtinKey = r.builtinKey;
    banco = r.bancoNome;
  } else {
    const r = detectarPerfilCSV(texto);
    builtinKey = r.builtinKey;
    banco = r.nome;
  }

  if (builtinKey) await ensureBuiltinPerfis(userId); // perfis nativos novos (ex.: fatura em OFX)
  const perfil = builtinKey
    ? await prisma.perfilImportacao.findFirst({ where: escopoDoUsuario(userId, { builtin: builtinKey }) })
    : null;

  if (!perfil) {
    return NextResponse.json({
      formato, reconhecido: false, banco,
      motivo: formato === "csv"
        ? "Planilha sem layout conhecido: indique quais colunas são data, descrição e valor."
        : formato === "ofx" && ehOFXCartao(texto)
        ? "Fatura de cartão em OFX deste banco ainda não tem perfil — use o PDF ou o CSV da fatura."
        : "Banco não identificado automaticamente.",
    } satisfies AnaliseArquivo);
  }

  let lancamentos: ReturnType<typeof importar>;
  try {
    lancamentos = importar(texto, file.name, perfil as PerfilCompleto, new Map(), null);
  } catch (e) {
    console.error("Erro ao processar arquivo na análise", e);
    lancamentos = [];
  }

  if (lancamentos.length === 0) {
    return NextResponse.json({
      formato, reconhecido: false, banco,
      motivo: "O banco foi identificado, mas nenhum lançamento foi encontrado no arquivo.",
    } satisfies AnaliseArquivo);
  }

  // Quantos já estão gravados (mesma chave usada na importação). Consulta só o
  // intervalo de datas do arquivo, com folga para o fuso e para os 3 dias da conciliação
  // com o Open Finance.
  const datas = lancamentos.map((l) => l.data);
  const inicio = new Date(Math.min(...datas.map((d) => d.getTime())));
  const fim = new Date(Math.max(...datas.map((d) => d.getTime())));
  const umDia = 4 * 24 * 60 * 60 * 1000;
  const existentes = await prisma.lancamento.findMany({
    where: escopoDoUsuario(userId, {
      data: { gte: new Date(inicio.getTime() - umDia), lte: new Date(fim.getTime() + umDia) },
    }),
    select: { id: true, data: true, descricao: true, valor: true, conta: true, mesReferencia: true, categoria: true, idExterno: true },
  });
  const chaves = new Set(existentes.map(chaveLancamento));
  const exatos = lancamentos.filter((l) => chaves.has(chaveLancamento(l)));
  // o que o Open Finance já trouxe para a conta de destino (quando ela é uma só)
  const { banco: idBanco, tipo } = bancoTipoDoPerfil(perfil);
  const destino = existentes.length ? await resolverConta(userId, idBanco, tipo, undefined) : null;
  const conta = destino?.ok ? destino.nome : null; // mais de uma conta do banco: a prévia não sabe qual
  const restantes = lancamentos.filter((l) => !chaves.has(chaveLancamento(l))).map((l) => ({ ...l, conta: conta ?? l.conta }));
  const comOpenFinance = conta
    ? completarComArquivo(existentes.filter((e) => e.idExterno && e.conta === conta), restantes, perfil.usaMesReferencia)
    : { novas: restantes, jaVieram: 0 };
  const doOpenFinance = comOpenFinance.jaVieram;
  const genericas = semGenericosRepetidos(existentes.filter((e) => !e.idExterno), exatos, comOpenFinance.novas).repetidas;
  const duplicados = exatos.length + genericas;
  const dataValor = new Set(existentes.filter((e) => !e.idExterno).map(chaveDataValor));
  const suspeitos = lancamentos.filter(
    (l) => !chaves.has(chaveLancamento(l)) && !ehParcela(l.descricao) && dataValor.has(chaveDataValor(l))
  ).length;

  return NextResponse.json({
    formato,
    reconhecido: true,
    banco,
    perfil: { id: perfil.id, nome: perfil.nome, conta: perfil.conta, usaMesReferencia: perfil.usaMesReferencia },
    total: lancamentos.length,
    novos: lancamentos.length - duplicados - doOpenFinance,
    duplicados,
    suspeitos,
    doOpenFinance,
    periodo: { inicio: diaISO(inicio), fim: diaISO(fim) },
    mesReferenciaSugerido: perfil.usaMesReferencia
      ? sugerirMesReferencia(datas, formato === "pdf" ? texto : undefined, file.name)
      : null,
    outraPessoa: documentoDeOutraPessoa(
      texto, formato,
      nomeParaConferir(await prisma.userProfile.findUnique({ where: { userId }, select: { nomeCompleto: true, nome: true } })),
    ),
    conferencia: formato === "pdf" ? conferirFatura(texto, lancamentos) : null,
  } satisfies AnaliseArquivo);
}
