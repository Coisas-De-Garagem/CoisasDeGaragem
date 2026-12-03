import { Injectable, OnApplicationBootstrap, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentMethod, PurchaseStatus } from '@prisma/client';
import { getErrorMessage } from '../common/error.util';

/**
 * Serviço responsável pelo cancelamento de compras digitais (PIX/CARD/BOLETO) expiradas
 * e liberação de produtos de volta ao catálogo.
 *
 * IMPORTANTE:
 * - Compras em DINHEIRO (CASH) NÃO expiram automaticamente: o vendedor controla
 *   a confirmação ou reversão da reserva presencialmente.
 * - Compras digitais usam `paymentExpiresAt` (definido conforme o método: PIX >= 15 min,
 *   Cartão ~30 min, Boleto ~3 dias úteis conforme vencimento da AbacatePay).
 * - Por padrão, o cancelamento funciona sob demanda (lazy) + timeout pontual em memória,
 *   preservando a cota serverless do banco de dados.
 */
@Injectable()
export class PurchaseCleanupService implements OnApplicationBootstrap {
  private readonly logger = new Logger(PurchaseCleanupService.name);

  private readonly intervalMs =
    Number(process.env.PURCHASE_CLEANUP_INTERVAL_MS) || 60_000;
  /** Fallback para compras antigas sem paymentExpiresAt (padrão: 15 min). */
  private readonly fallbackExpirationMs =
    Number(process.env.PURCHASE_EXPIRATION_MS) || 15 * 60 * 1000;

  constructor(private prisma: PrismaService) {}

  async onApplicationBootstrap() {
    if (process.env.NODE_ENV === 'test') return;

    try {
      await this.cleanupExpiredPurchases();
    } catch (err) {
      this.logger.error(
        `Erro na varredura inicial de compras expiradas: ${getErrorMessage(err)}`,
      );
    }

    if (process.env.ENABLE_BACKGROUND_CLEANUP === 'true') {
      setInterval(() => {
        void this.cleanupExpiredPurchases();
      }, this.intervalMs);

      this.logger.debug(
        `Serviço de limpeza periódica em background ativo (intervalo=${this.intervalMs}ms).`,
      );
    } else {
      this.logger.log(
        'Limpeza periódica em background desativada por padrão para preservação de cota serverless. Utilizando expiração pontual por evento e sob demanda.',
      );
    }
  }

  /**
   * Agenda o cancelamento pontual de uma compra digital específica após o tempo de expiração.
   * Não agenda timeouts maiores que 24h em memória (boletos são limpos sob demanda via paymentExpiresAt).
   */
  schedulePurchaseTimeout(purchaseId: string, delayMs: number) {
    if (!Number.isFinite(delayMs) || delayMs <= 0) return;
    const maxSafeDelay = 24 * 60 * 60 * 1000;
    if (delayMs > maxSafeDelay) return;

    setTimeout(() => {
      void this.cancelPurchaseIfPending(purchaseId);
    }, delayMs);
  }

  /**
   * Cancela uma compra digital específica caso ela ainda esteja PENDING após o timeout.
   * Nunca cancela compras em CASH.
   */
  async cancelPurchaseIfPending(purchaseId: string) {
    try {
      await this.prisma.$transaction(async (prisma) => {
        const p = await prisma.purchase.findUnique({
          where: { id: purchaseId },
        });

        if (
          p &&
          p.status === PurchaseStatus.PENDING &&
          p.paymentMethod !== PaymentMethod.CASH
        ) {
          await prisma.purchase.update({
            where: { id: p.id },
            data: { status: PurchaseStatus.CANCELLED },
          });

          await prisma.product.update({
            where: { id: p.productId },
            data: {
              isAvailable: true,
              isReserved: false,
              isSold: false,
            },
          });
          this.logger.log(
            `Compra ${p.id} expirada e cancelada via timeout. Produto ${p.productId} liberado de volta ao catálogo.`,
          );
        }
      });
    } catch (error) {
      this.logger.error(
        `Erro ao cancelar compra ${purchaseId} expirada: ${getErrorMessage(error)}`,
      );
    }
  }

  /**
   * Varredura sob demanda para cancelar compras digitais (PIX/CARD/BOLETO) expiradas.
   * Nunca cancela compras em CASH.
   */
  async cleanupExpiredPurchases() {
    try {
      const now = new Date();
      const fallbackLimit = new Date(now.getTime() - this.fallbackExpirationMs);

      const expiredPurchases = await this.prisma.purchase.findMany({
        where: {
          status: PurchaseStatus.PENDING,
          paymentMethod: {
            in: [PaymentMethod.PIX, PaymentMethod.CARD, PaymentMethod.BOLETO],
          },
          OR: [
            { paymentExpiresAt: { lt: now } },
            {
              paymentExpiresAt: null,
              paymentMethod: { in: [PaymentMethod.PIX, PaymentMethod.CARD] },
              createdAt: { lt: fallbackLimit },
            },
          ],
        },
      });

      if (expiredPurchases.length === 0) {
        return;
      }

      this.logger.log(
        `Encontradas ${expiredPurchases.length} compras digitais expiradas. Iniciando liberação...`,
      );

      for (const purchase of expiredPurchases) {
        await this.prisma.$transaction(async (prisma) => {
          const p = await prisma.purchase.findUnique({
            where: { id: purchase.id },
          });

          if (
            p &&
            p.status === PurchaseStatus.PENDING &&
            p.paymentMethod !== PaymentMethod.CASH
          ) {
            await prisma.purchase.update({
              where: { id: p.id },
              data: { status: PurchaseStatus.CANCELLED },
            });

            await prisma.product.update({
              where: { id: p.productId },
              data: {
                isAvailable: true,
                isReserved: false,
                isSold: false,
              },
            });
            this.logger.log(
              `Compra ${p.id} cancelada por expiração. Produto ${p.productId} disponível novamente.`,
            );
          }
        });
      }
    } catch (error) {
      this.logger.error(
        `Erro ao limpar compras expiradas: ${getErrorMessage(error)}`,
      );
    }
  }
}
