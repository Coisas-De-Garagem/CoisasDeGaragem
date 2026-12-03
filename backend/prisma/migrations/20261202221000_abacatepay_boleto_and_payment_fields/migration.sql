-- AlterEnum: Replace OTHER with BOLETO in PaymentMethod (preserving legacy rows as CASH)
BEGIN;
CREATE TYPE "PaymentMethod_new" AS ENUM ('PIX', 'BOLETO', 'CARD', 'CASH');
ALTER TABLE "Purchase" ALTER COLUMN "paymentMethod" TYPE "PaymentMethod_new" USING (
    CASE
        WHEN "paymentMethod"::text = 'OTHER' THEN 'CASH'::"PaymentMethod_new"
        ELSE "paymentMethod"::text::"PaymentMethod_new"
    END
);
ALTER TYPE "PaymentMethod" RENAME TO "PaymentMethod_old";
ALTER TYPE "PaymentMethod_new" RENAME TO "PaymentMethod";
DROP TYPE "PaymentMethod_old";
COMMIT;

-- AlterTable: Add optional taxId (CPF/CNPJ) to User for AbacatePay Boleto/Checkout
ALTER TABLE "User" ADD COLUMN "taxId" TEXT;

-- AlterTable: Persist AbacatePay charge details and expiration on Purchase
ALTER TABLE "Purchase"
  ADD COLUMN "paymentChargeId" TEXT,
  ADD COLUMN "paymentUrl" TEXT,
  ADD COLUMN "pixCode" TEXT,
  ADD COLUMN "pixQrCode" TEXT,
  ADD COLUMN "boletoBarcode" TEXT,
  ADD COLUMN "boletoDigitableLine" TEXT,
  ADD COLUMN "paymentExpiresAt" TIMESTAMP(3),
  ADD COLUMN "lastWebhookEventId" TEXT;

-- Index to speed up webhook/status lookups by gateway charge ID
CREATE INDEX "Purchase_paymentChargeId_idx" ON "Purchase"("paymentChargeId");
