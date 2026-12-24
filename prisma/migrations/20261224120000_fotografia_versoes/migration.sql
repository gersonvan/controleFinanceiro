-- AlterTable
ALTER TABLE "UserProfile" ADD COLUMN     "fotografiaInicio" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "FotografiaVersao" (
    "id" SERIAL NOT NULL,
    "userId" TEXT NOT NULL,
    "inicio" TIMESTAMP(3),
    "referencia" TIMESTAMP(3) NOT NULL,
    "margemPercentual" DOUBLE PRECISION NOT NULL,
    "itens" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FotografiaVersao_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FotografiaVersao_userId_inicio_idx" ON "FotografiaVersao"("userId", "inicio");
