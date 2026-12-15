-- Open Finance pela Pluggy: conexões, contas conectadas e o id externo do lançamento.
ALTER TABLE "Lancamento" ADD COLUMN "idExterno" TEXT;
CREATE UNIQUE INDEX "Lancamento_userId_idExterno_key" ON "Lancamento"("userId", "idExterno");

CREATE TABLE "ConexaoBancaria" (
    "id" SERIAL NOT NULL,
    "userId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL DEFAULT '',
    "instituicao" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT '',
    "erro" TEXT,
    "sincronizadaEm" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ConexaoBancaria_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ConexaoBancaria_itemId_key" ON "ConexaoBancaria"("itemId");
CREATE INDEX "ConexaoBancaria_userId_idx" ON "ConexaoBancaria"("userId");

CREATE TABLE "ContaConectada" (
    "id" SERIAL NOT NULL,
    "userId" TEXT NOT NULL,
    "conexaoId" INTEGER NOT NULL,
    "accountId" TEXT NOT NULL,
    "nomeOrigem" TEXT NOT NULL DEFAULT '',
    "tipoOrigem" TEXT NOT NULL DEFAULT '',
    "conta" TEXT,
    "desde" TIMESTAMP(3),
    "ignorar" BOOLEAN NOT NULL DEFAULT false,
    "saldo" DOUBLE PRECISION,
    "sincronizadaEm" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ContaConectada_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ContaConectada_conexaoId_accountId_key" ON "ContaConectada"("conexaoId", "accountId");
CREATE INDEX "ContaConectada_userId_idx" ON "ContaConectada"("userId");
ALTER TABLE "ContaConectada" ADD CONSTRAINT "ContaConectada_conexaoId_fkey" FOREIGN KEY ("conexaoId") REFERENCES "ConexaoBancaria"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A Pluggy de cada pessoa: CLIENT_ID e o secret cifrado (AES-256-GCM, chave em OPEN_FINANCE_CHAVE).
CREATE TABLE "CredencialPluggy" (
    "userId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "segredo" TEXT NOT NULL,
    "final" TEXT NOT NULL DEFAULT '',
    "criadaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadaEm" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CredencialPluggy_pkey" PRIMARY KEY ("userId")
);
