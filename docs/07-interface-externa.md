# Interface externa — Catálogo de API

Todas as rotas são Next.js API Routes (App Router). A autenticação é obrigatória em todas as rotas: `getSessionUserId()` retorna `null` se a sessão for inválida e a rota responde `401`. Os dados de todos os endpoints são sempre filtrados pelo `userId` da sessão.

## Catálogo completo de endpoints

| Método | Rota | Descrição | Evidência |
|---|---|---|---|
| `GET` | `/api/lancamentos` | Lista lançamentos com filtros e paginação | `src/app/api/lancamentos/route.ts:348` |
| `POST` | `/api/lancamentos` | Cria um lançamento individual | `src/app/api/lancamentos/route.ts:393` |
| `PATCH` | `/api/lancamentos` | Atualiza campos de um lançamento por `id` | `src/app/api/lancamentos/route.ts:413` |
| `PUT` | `/api/lancamentos` | Recategorização em lote (por `ids`, `descricaoContem` ou `categoriaErrada`) | `src/app/api/lancamentos/route.ts:427` |
| `DELETE` | `/api/lancamentos` | Remove um lançamento por `id` (query param) | `src/app/api/lancamentos/route.ts:402` |
| `GET` | `/api/resumo` | Totais de entradas/saídas/saldo e breakdown por categoria com filtros | `src/app/api/resumo/route.ts:975` |
| `GET` | `/api/dashboard?ano=&mes=` | Totais do período (mês ou ano: entradas, saídas, saldo, investido), saídas por categoria (todas, "Sem categoria" inclusive) e por conta, e entradas × saídas mês a mês (no mês: os 6 meses até ele; no ano: janeiro até o mês atual), pelo mês de referência (`agregarDashboard`, `src/lib/dashboard.ts`) | `src/app/api/dashboard/route.ts` |
| `GET` | `/api/matriz` | Matriz de gastos por categoria e descrição normalizada, agrupada por mês | `src/app/api/matriz/route.ts:517` |
| `GET` | `/api/emprestimos` | Resumo de empréstimos agrupados por pessoa com status (aberto/parcial/quitado) | `src/app/api/emprestimos/route.ts:275` |
| `GET` | `/api/previsao` | Previsões de despesas para os próximos 12 meses (parcelamentos + gastos fixos) | `src/app/api/previsao/route.ts:825` |
| `GET` | `/api/memoria-ia` | Lista todas as regras de memória de IA do usuário | `src/app/api/memoria-ia/route.ts:591` |
| `POST` | `/api/memoria-ia` | Cria ou atualiza uma regra de memória (upsert por `descricao + userId`) | `src/app/api/memoria-ia/route.ts:602` |
| `DELETE` | `/api/memoria-ia` | Remove uma regra de memória por `id` (query param) | `src/app/api/memoria-ia/route.ts:618` |
| `POST` | `/api/categorizar` | Executa categorização automática em lançamentos sem categoria | `src/app/api/categorizar/route.ts:7` |
| `GET` | `/api/perfis` | Lista perfis de importação (ativos por padrão; `?todos=true` inclui inativos) | `src/app/api/perfis/route.ts:723` |
| `POST` | `/api/perfis` | Cria um perfil de importação personalizado | `src/app/api/perfis/route.ts:739` |
| `PATCH` | `/api/perfis` | Alterna o campo `ativo` de um perfil por `id` | `src/app/api/perfis/route.ts:767` |
| `DELETE` | `/api/perfis` | Remove um perfil personalizado (`builtin: null`) por `id` | `src/app/api/perfis/route.ts:781` |
| `GET` | `/api/lancamentos/agrupados` | Lançamentos de uma categoria (ou `__sem__`) agrupados pela descrição exata | `src/app/api/lancamentos/agrupados/route.ts:22` |
| `GET` | `/api/familia?plano=` | Planos da família de quem está logado (não das finanças abertas): `eu`, `planos`, `convites` e o plano pedido (ou o primeiro) com `dados` (sem a renda e as contas pessoais que os outros membros mantêm privadas), `ocultas`, `versao`, membros, categorias aceitas (nativas + personalizadas dos membros) e `vistos` | `src/app/api/familia/route.ts` |
| `POST` | `/api/familia` | Cria um plano (`nome`); quem cria entra como membro e pessoa adulta | `src/app/api/familia/route.ts` |
| `PUT` | `/api/familia` | Grava o plano inteiro (`plano`, `dados`, `versao`, `vistos?`); 409 traz o plano atual (na visão de quem salva) para o app juntar as edições; repõe os itens privados dos outros; 400 se incluir renda ou conta pessoal privada de outro membro; categoria que não existe mais vira vazia; item novo sem autor recebe quem salvou | `src/app/api/familia/route.ts` |
| `PATCH` | `/api/familia` | `acao`: renomear, convidar, remover (quem criou); aceitar, recusar, sair (leva os itens privados), pessoa ("quem sou eu na casa"; os privados vão junto), privacidade (`mostrarRenda`, `mostrarPessoais`), vistos (o membro) | `src/app/api/familia/route.ts` |
| `DELETE` | `/api/familia?plano=` | Exclui o plano (só quem criou) | `src/app/api/familia/route.ts` |
| `GET` | `/api/familia/fotografia` | A Fotografia do mês de quem está logado (sempre a própria), para trazer ao plano | `src/app/api/familia/fotografia/route.ts` |
| `GET` | `/api/financas/fatias` | 50/30/20 do mês (`ano`, `mes`): renda, necessidades, desejos, futuro (aplicado + ficou na conta) e o que ficou sem fatia, com as categorias de cada parte | `src/app/api/financas/fatias/route.ts` |
| `GET` | `/api/categorias` | Categorias do usuário (nativas ocultas com destino, personalizadas), lançamentos por categoria e as do sistema | `src/app/api/categorias/route.ts` |
| `POST` | `/api/categorias` | Cria uma categoria personalizada (`nome`, `grupo`) | `src/app/api/categorias/route.ts` |
| `PATCH` | `/api/categorias` | `acao`: `ocultar` (nativa, com `destino` ou null), `mostrar`, `renomear` (personalizada, `novoNome`), `excluir` (personalizada, com `destino` ou null), `fatia` (personalizada de gasto: necessidades/desejos/futuro); move lançamentos, Memória, Fotografia e Previsão numa transação | `src/app/api/categorias/route.ts` |
| `POST` | `/api/importar` | Importa um arquivo com um perfil (`perfilId`, `mesReferencia` da fatura, `conta`, `confirmarTitular`); `ajustes` opcional com a revisão das linhas da prévia (excluir/alterar/incluir por índice; 409 se a leitura não for a mesma). Resposta: `novos`, `duplicados` (mesma chave ou linha sem nome já gravada no mesmo dia e valor), `doOpenFinance` (já vieram pelo Open Finance: não entram) e `completados` (desses, os que ganharam texto ou categoria do arquivo) | `src/app/api/importar/route.ts` |
| `POST` | `/api/importar/pdf-preview` | Lê um PDF sem gravar (mesmo motor da importação): banco, perfil nativo, todas as linhas lidas, conferência com o resumo da fatura, mês de referência sugerido e aviso de documento de outra pessoa | `src/app/api/importar/pdf-preview/route.ts:15` |
| `POST` | `/api/importar/analisar` | Analisa um arquivo sem gravar (formato, banco, perfil, total/novos/duplicados, `doOpenFinance`, período, mês de referência sugerido, conferência com o resumo da fatura em PDF) | `src/app/api/importar/analisar/route.ts:30` |
| `PATCH` | `/api/onboarding` | Marca o onboarding como completo e salva o nome do usuário | `src/app/api/onboarding/route.ts:634` |
| `GET` | `/api/planejamento` | Fotografia do mês do usuário: itens, `margemPercentual`, `fotografiaConcluidaEm` e totais mensalizados | `src/app/api/planejamento/route.ts:63` |
| `PUT` | `/api/planejamento` | Substitui a fotografia inteira (`itens[]`, `margemPercentual`, `concluir`) numa transação; validação zod por grupo/periodicidade/parcelas | `src/app/api/planejamento/route.ts:71` |
| `GET` | `/api/contas` | Contas do usuário com tipo e nº de lançamentos; cria as que faltam com tipo sugerido pelo nome | `src/app/api/contas/route.ts` |
| `PATCH` | `/api/contas` | Muda o tipo (`corrente`/`cartao`) de uma conta do usuário por `id`; 404 se não for dele | `src/app/api/contas/route.ts` |
| `GET` | `/api/financas/meios` | Gasto por meio de pagamento no mês (`ano`/`mes`, padrão mês atual) e nos 5 anteriores, com a média deles e o investido | `src/app/api/financas/meios/route.ts` |
| `GET` | `/api/financas/ritmo` | Gasto acumulado dia a dia das contas correntes × média dos 5 meses anteriores; projeção quando o mês está em andamento | `src/app/api/financas/ritmo/route.ts` |
| `GET` | `/api/financas/divida` | Juros, IOF e multas nos 12 meses até o mês; maiores lançamentos, total por origem e a principal | `src/app/api/financas/divida/route.ts` |
| `GET` | `/api/reembolsos` | Gastos vinculados a um Pix de reembolso (`entradaId`) com a parte de cada um | `src/app/api/reembolsos/route.ts` |
| `PUT` | `/api/reembolsos` | Define os gastos que um Pix reembolsa (`{entradaId, saidaIds}`; vazio desfaz); distribui o valor, marca "Reembolso" e recalcula `valorReembolsado` | `src/app/api/reembolsos/route.ts` |
| `GET` | `/api/reembolsos/candidatos` | `{gastos, sugerido}`: sem `busca`, de 45 dias antes a 15 depois do Pix; com `busca`, pela descrição; `sugerido` = gasto do padrão aprendido | `src/app/api/reembolsos/candidatos/route.ts` |
| `GET` | `/api/reembolsos/parecidos` | Pix do mesmo pagador ainda sem divisão com o gasto que o padrão sugere para cada um | `src/app/api/reembolsos/parecidos/route.ts` |
| `POST` | `/api/reembolsos/aplicar` | Divide pelos padrões os Pix informados (`entradaIds`); devolve `vinculados` | `src/app/api/reembolsos/aplicar/route.ts` |
| `GET` | `/api/planejamento/historico` | Resumo do histórico por categoria (12 meses fechados; médias sobre os 6 últimos) para sugerir valores na Fotografia do mês | `src/app/api/planejamento/historico/route.ts` |
| `GET` | `/api/anotacoes` | Anotações de gasto: pendentes (`atrasada` depois de 7 dias), as que já casaram com o lançamento e as categorias de atalho | `src/app/api/anotacoes/route.ts` |
| `POST` | `/api/anotacoes` | Anota um gasto (`valor`, `categoria` de gasto, `nota?`, `data` AAAA-MM-DD dos últimos 60 dias); liga na hora ao lançamento que já chegou (`lancamento` na resposta) | `src/app/api/anotacoes/route.ts` |
| `DELETE` | `/api/anotacoes?id=` | Apaga a anotação (a categoria que ela deu fica) | `src/app/api/anotacoes/route.ts` |
| `GET` | `/manifest.webmanifest` | Manifesto do app instalável (sem login, como os ícones em `/icones/`) | `src/app/manifest.ts` |
| `GET` | `/api/open-finance` | Conexões Open Finance (Pluggy) do dono das finanças, contas conectadas com destino, data e sugestões; `ativado` (há `OPEN_FINANCE_CHAVE`) e `credencial` (CLIENT_ID e 4 últimos do secret, nunca o secret) | `src/app/api/open-finance/route.ts` |
| `POST` | `/api/open-finance` | `acao`: `credencial` (`clientId`, `clientSecret` da própria Pluggy; conferidas e guardadas com o secret cifrado), `removerCredencial`, `token` (connect token do widget; 409 sem a própria Pluggy), `conectar` (`itemId`; 403 se o item não foi criado para a pessoa), `sincronizar` (`conexaoId?`; por conexão: `novos`, `repetidos` — já estavam no extrato —, `atualizados`, `removidos` — compras pendentes canceladas no banco —, `erro`) | `src/app/api/open-finance/route.ts` |
| `PATCH` | `/api/open-finance` | Destino de uma conta conectada (`id`, `conta`, `desde` AAAA-MM-DD, `ignorar`) | `src/app/api/open-finance/route.ts` |
| `DELETE` | `/api/open-finance?conexao=` | Desconecta: apaga o item na Pluggy e a conexão (lançamentos ficam) | `src/app/api/open-finance/route.ts` |
| `GET` | `/api/cron/open-finance` | Rotina diária (Vercel Cron); exige `Authorization: Bearer CRON_SECRET`; devolve só contagens | `src/app/api/cron/open-finance/route.ts` |
| `GET` | `/api/planejamento/realizado` | Planejado × realizado por categoria para `ano`/`mes` (padrão: mês atual); exclui `CATEGORIAS_NEUTRAS`; lista gastos não planejados | `src/app/api/planejamento/realizado/route.ts:37` |

## Parâmetros de filtro — GET /api/lancamentos

| Parâmetro | Tipo | Comportamento | Evidência |
|---|---|---|---|
| `page` | number | Página para paginação (padrão: 1) | `src/app/api/lancamentos/route.ts:354` |
| `limit` | number | Itens por página (padrão: 50) | `src/app/api/lancamentos/route.ts:355` |
| `conta` | string | Filtra por conta exata | `src/app/api/lancamentos/route.ts:356` |
| `categoria` | string | Filtra por categoria; `__sem__` filtra `categoria = null` | `src/app/api/lancamentos/route.ts:365` |
| `tipo` | string | `"Entrada"` ou `"Saída"` | `src/app/api/lancamentos/route.ts:358` |
| `busca` | string | Busca por `descricao` (case-insensitive, contains) | `src/app/api/lancamentos/route.ts:360` |
| `pessoa` | string | Busca por `pessoa` (case-insensitive, contains) | `src/app/api/lancamentos/route.ts:359` |
| `dataInicio` | ISO date string | Início do intervalo de data (por `mesReferencia` ou `data`) | `src/app/api/lancamentos/route.ts:361` |
| `dataFim` | ISO date string | Fim do intervalo de data | `src/app/api/lancamentos/route.ts:362` |

## Contrato POST /api/categorizar

```json
{
  "ids": [1, 2, 3],
  "inteligente": false
}
```

- `ids` (opcional): restringe a categorização a IDs específicos. Se ausente, processa todos sem categoria.
- `inteligente` (padrão `false`): depois das regras, pede ao Claude sugestões para o que sobrou (até 200). As sugestões **não** são gravadas.

Resposta:
```json
{
  "total": 10,
  "porMemoria": 3,
  "porHistorico": 2,
  "porRegras": 4,
  "semCategoria": 1,
  "inteligente": "ok",
  "sugestoes": [{ "id": 7, "categoria": "Farmácia", "certeza": "alta", "descricao": "DROGASIL 2460", "data": "2026-10-03T00:00:00.000Z", "valor": -58.9, "conta": "Nubank · Crédito" }]
}
```

`inteligente` só aparece quando pedido: `"ok"`, `"sem-chave"` ou `"erro"` (com `inteligenteErro`, ex.: "o serviço respondeu HTTP 529").

## Contrato PUT /api/categorizar

Grava as sugestões confirmadas na revisão: `{ "itens": [{ "id": 7, "categoria": "Farmácia" }] }` (1 a 200; categoria da lista). Só altera lançamentos do usuário que continuam sem categoria. Resposta: `{ "aplicados": 1 }`.

`GET /api/categorizar` → `{ "inteligente": true }` quando há `ANTHROPIC_API_KEY` (o botão "✨ Inteligente" só aparece assim).

## Tratamento de erros padrão

| Condição | Status | Corpo |
|---|---|---|
| Sessão inválida ou ausente | `401` | `{ "error": "Não autorizado" }` |
| Parâmetro `id` ausente onde obrigatório | `400` | `{ "error": "id required" }` |
| Campos obrigatórios ausentes no POST de perfil | `400` | `{ "error": "Nome e conta são obrigatórios" }` |
| Sucesso em DELETE/PATCH | `200` | `{ "ok": true }` |
| Criação bem-sucedida (POST) | `201` | Objeto criado |
