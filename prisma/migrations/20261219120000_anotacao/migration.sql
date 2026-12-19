-- Gasto anotado na hora (tela Anotar): dá a categoria ao lançamento quando ele chega.
CREATE TABLE "Anotacao" (
    "id" SERIAL NOT NULL,
    "userId" TEXT NOT NULL,
    "data" TIMESTAMP(3) NOT NULL,
    "valor" DOUBLE PRECISION NOT NULL,
    "categoria" TEXT NOT NULL,
    "nota" TEXT,
    "lancamentoId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Anotacao_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Anotacao_lancamentoId_key" ON "Anotacao"("lancamentoId");
CREATE INDEX "Anotacao_userId_lancamentoId_idx" ON "Anotacao"("userId", "lancamentoId");
ALTER TABLE "Anotacao" ADD CONSTRAINT "Anotacao_lancamentoId_fkey" FOREIGN KEY ("lancamentoId") REFERENCES "Lancamento"("id") ON DELETE SET NULL ON UPDATE CASCADE;
