import {
  Controller,
  Post,
  Headers,
  Query,
  Req,
  Res,
  HttpStatus,
  UnauthorizedException,
  NotFoundException,
  Logger,
  Body,
  BadRequestException,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { Request, Response } from 'express';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { PurchaseStatus, UserRole } from '@prisma/client';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import * as crypto from 'crypto';
import { AbacatePayService, AbacatePayResponse } from './abacatepay.service';
import { getErrorMessage } from '../common/error.util';

/**
 * Official AbacatePay public HMAC key used to verify the X-Webhook-Signature
 * header (integrity proof), per https://docs.abacatepay.com/pages/notificacoes/seguranca.
 * Origin authenticity is verified via ABACATEPAY_WEBHOOK_SECRET (header/query).
 */
export const DEFAULT_ABACATEPAY_PUBLIC_KEY =
  't9dXRhHHo3yDEj5pVDYz0frf7q6bMKyMRmxxCPIPp3RCplBfXRxqlC6ZpiWmOqj4L63qEaeUOtrCI8P0VMUgo6iIga2ri9ogaHFs0WIIywSMg0q7RmBfybe1E5XJcfC4IW3alNqym0tXoAKkzvfEjZxV6bE0oG2zJrNNYmUCKZyV0KZ3JS8Votf9EAWWYdiDkMkpbMdPggfh1EqHlVkMiTady6jOR3hyzGEHrIz2Ret0xHKMbiqkr9HS1JhNHDX9';

interface WebhookEntity {
  id?: string;
  externalId?: string | null;
  status?: string;
  metadata?: Record<string, unknown> | null;
}

/** Flexible payload envelope delivered by AbacatePay v2 webhooks. */
interface AbacatePayWebhook {
  id?: string;
  event?: string;
  apiVersion?: number;
  devMode?: boolean;
  data?: {
    checkout?: WebhookEntity;
    transparent?: WebhookEntity;
    externalId?: string | null;
    id?: string;
    status?: string;
    metadata?: Record<string, unknown> | null;
  };
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

@Controller('payments')
export class PaymentsController {
  private readonly logger = new Logger(PaymentsController.name);
  private readonly webhookSecret: string;
  private readonly webhookPublicKey: string;

  constructor(
    private prisma: PrismaService,
    private configService: ConfigService,
    private abacatePayService: AbacatePayService,
  ) {
    const webhookSecret = this.configService.get<string>(
      'ABACATEPAY_WEBHOOK_SECRET',
    );
    if (!webhookSecret) {
      throw new Error(
        'ABACATEPAY_WEBHOOK_SECRET não configurado. Defina o segredo do webhook antes de iniciar a aplicação.',
      );
    }
    this.webhookSecret = webhookSecret;
    this.webhookPublicKey =
      this.configService.get<string>('ABACATEPAY_WEBHOOK_PUBLIC_KEY') ||
      DEFAULT_ABACATEPAY_PUBLIC_KEY;
  }

  /**
   * AbacatePay v2 Webhook endpoint.
   * Verifies BOTH:
   * 1. Origin secret via `X-Webhook-Secret` header or `?webhookSecret=` query param (timing-safe).
   * 2. Payload integrity via `X-Webhook-Signature` (base64 HMAC-SHA256 over rawBody with AbacatePay public key).
   */
  @Post('webhook')
  async handleWebhook(
    @Headers('x-webhook-secret') headerSecret: string | undefined,
    @Query('webhookSecret') querySecret: string | undefined,
    @Headers('x-webhook-signature') signature: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const receivedSecret = headerSecret || querySecret || '';
    if (!receivedSecret || !safeEqual(receivedSecret, this.webhookSecret)) {
      this.logger.warn('Requisição de webhook com segredo ausente ou inválido');
      throw new UnauthorizedException('Invalid webhook secret');
    }

    if (!signature) {
      this.logger.warn('Requisição de webhook sem header x-webhook-signature');
      throw new UnauthorizedException('Missing signature header');
    }

    const rawBody = req.rawBody;
    if (!rawBody) {
      this.logger.warn('Requisição de webhook com corpo vazio');
      throw new UnauthorizedException('Empty body');
    }

    const computedSignature = crypto
      .createHmac('sha256', this.webhookPublicKey)
      .update(rawBody)
      .digest('base64');

    if (!safeEqual(signature.trim(), computedSignature)) {
      this.logger.error('Assinatura HMAC do webhook inválida');
      throw new UnauthorizedException('Invalid signature');
    }

    let payload: AbacatePayWebhook;
    try {
      payload = JSON.parse(rawBody.toString('utf8')) as AbacatePayWebhook;
    } catch {
      this.logger.error('Erro ao analisar JSON do webhook');
      return res.status(HttpStatus.BAD_REQUEST).json({ error: 'Invalid JSON' });
    }

    const event = payload.event || '';
    const webhookId = payload.id || null;
    const entity: WebhookEntity | undefined =
      payload.data?.checkout ?? payload.data?.transparent ?? payload.data;

    const metadataPurchaseId =
      typeof entity?.metadata?.purchaseId === 'string'
        ? entity.metadata.purchaseId
        : undefined;
    const purchaseId =
      entity?.externalId ||
      metadataPurchaseId ||
      payload.data?.externalId ||
      undefined;
    const chargeId = entity?.id || payload.data?.id || undefined;
    const status = (entity?.status || payload.data?.status || '').toUpperCase();

    this.logger.log(
      `Webhook recebido: evento=${event}, deliveryId=${webhookId ?? 'n/a'}, purchaseId=${purchaseId ?? 'n/a'}, chargeId=${chargeId ?? 'n/a'}, status=${status || 'n/a'}`,
    );

    if (!purchaseId && !chargeId) {
      this.logger.warn(
        `Webhook ${event} ignorado: sem externalId, metadata.purchaseId ou chargeId`,
      );
      return res.status(HttpStatus.OK).json({ received: true });
    }

    if (event === 'checkout.completed' || event === 'transparent.completed') {
      const paidStatuses = new Set([
        'PAID',
        'APPROVED',
        'COMPLETED',
        'REDEEMED',
        '',
      ]);
      if (paidStatuses.has(status)) {
        await this.prisma.$transaction(async (prisma) => {
          const purchase = purchaseId
            ? await prisma.purchase.findUnique({ where: { id: purchaseId } })
            : await prisma.purchase.findFirst({
                where: { paymentChargeId: chargeId },
              });

          if (!purchase) {
            this.logger.error(
              `Compra não encontrada no banco (purchaseId=${purchaseId}, chargeId=${chargeId})`,
            );
            return;
          }

          if (webhookId && purchase.lastWebhookEventId === webhookId) {
            this.logger.log(
              `Entrega duplicada ${webhookId} ignorada para compra ${purchase.id}`,
            );
            return;
          }

          if (purchase.status === PurchaseStatus.PENDING) {
            await prisma.purchase.update({
              where: { id: purchase.id },
              data: {
                status: PurchaseStatus.COMPLETED,
                ...(webhookId ? { lastWebhookEventId: webhookId } : {}),
                ...(chargeId && !purchase.paymentChargeId
                  ? { paymentChargeId: chargeId }
                  : {}),
              },
            });

            await prisma.product.update({
              where: { id: purchase.productId },
              data: {
                isAvailable: false,
                isReserved: false,
                isSold: true,
              },
            });
            this.logger.log(`Compra ${purchase.id} concluída via webhook.`);
          } else {
            this.logger.warn(
              `Compra ${purchase.id} já possui status ${purchase.status}. Nenhuma ação tomada.`,
            );
          }
        });
      }
    } else if (
      event === 'checkout.refunded' ||
      event === 'transparent.refunded' ||
      event === 'checkout.lost' ||
      event === 'transparent.lost' ||
      event === 'checkout.expired' ||
      event === 'transparent.expired'
    ) {
      const isRefundEvent =
        event === 'checkout.refunded' || event === 'transparent.refunded';
      const isLostEvent =
        event === 'checkout.lost' || event === 'transparent.lost';

      await this.prisma.$transaction(async (prisma) => {
        const purchase = purchaseId
          ? await prisma.purchase.findUnique({ where: { id: purchaseId } })
          : await prisma.purchase.findFirst({
              where: { paymentChargeId: chargeId },
            });

        if (!purchase) {
          this.logger.error(
            `Compra não encontrada para evento ${event} (purchaseId=${purchaseId}, chargeId=${chargeId})`,
          );
          return;
        }

        if (webhookId && purchase.lastWebhookEventId === webhookId) {
          this.logger.log(
            `Entrega duplicada ${webhookId} ignorada para compra ${purchase.id}`,
          );
          return;
        }

        const canTransition =
          purchase.status === PurchaseStatus.PENDING ||
          ((isRefundEvent || isLostEvent) &&
            purchase.status === PurchaseStatus.COMPLETED);

        if (canTransition) {
          const newStatus =
            isRefundEvent ||
            (isLostEvent && purchase.status === PurchaseStatus.COMPLETED)
              ? PurchaseStatus.REFUNDED
              : PurchaseStatus.CANCELLED;

          await prisma.purchase.update({
            where: { id: purchase.id },
            data: {
              status: newStatus,
              ...(webhookId ? { lastWebhookEventId: webhookId } : {}),
            },
          });

          await prisma.product.update({
            where: { id: purchase.productId },
            data: {
              isAvailable: true,
              isReserved: false,
              isSold: false,
            },
          });
          this.logger.log(
            `Compra ${purchase.id} atualizada para ${newStatus} (evento ${event}) e produto reaberto.`,
          );
        }
      });
    }

    return res.status(HttpStatus.OK).json({ received: true });
  }

  @Post('simulate')
  @UseGuards(AuthGuard('jwt'), RolesGuard)
  @Roles(UserRole.ADMIN)
  async simulatePayment(
    @Body('chargeId') chargeId: string,
    @Body('purchaseId') purchaseId?: string,
  ) {
    // Atalho de desenvolvimento: nunca disponível em produção.
    if (process.env.NODE_ENV === 'production') {
      throw new NotFoundException();
    }

    if (!chargeId) {
      throw new BadRequestException('Missing chargeId');
    }

    let result: AbacatePayResponse<unknown> | null = null;
    let apiError: string | null = null;

    try {
      // AbacatePay's simulate-payment API is only for transparent Pix charges (pix_char_)
      if (chargeId.startsWith('pix_char_')) {
        result = await this.abacatePayService.simulateTransparentPix(chargeId);
      }
    } catch (err) {
      apiError = getErrorMessage(err);
      this.logger.warn(
        `Gateway simulation error: ${apiError}. Proceeding with local sync.`,
      );
    }

    if (purchaseId) {
      this.logger.log(
        `[Dev Mode] Sincronizando localmente a compra ${purchaseId} após simulação.`,
      );
      await this.prisma.$transaction(async (prisma) => {
        const purchase = await prisma.purchase.findUnique({
          where: { id: purchaseId },
        });

        if (purchase && purchase.status === PurchaseStatus.PENDING) {
          await prisma.purchase.update({
            where: { id: purchaseId },
            data: { status: PurchaseStatus.COMPLETED },
          });

          await prisma.product.update({
            where: { id: purchase.productId },
            data: {
              isAvailable: false,
              isReserved: false,
              isSold: true,
            },
          });
          this.logger.log(
            `[Dev Mode] Compra ${purchaseId} concluída localmente com sucesso.`,
          );
        }
      });
    }

    if (!result && apiError && !purchaseId) {
      throw new BadRequestException(`Erro ao simular no gateway: ${apiError}`);
    }

    return result || { success: true, localSync: true };
  }
}
