import {
  Injectable,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  Logger,
} from '@nestjs/common';
import { PaymentMethod, Prisma, PurchaseStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreatePurchaseDto } from './dto/create-purchase.dto';
import {
  AbacatePayService,
  normalizeTaxId,
} from '../payments/abacatepay.service';
import { PurchaseCleanupService } from './purchase-cleanup.service';

@Injectable()
export class PurchasesService {
  private readonly logger = new Logger(PurchasesService.name);

  /** Default PIX expiration: 15 minutes (AbacatePay requires >= 300s). */
  private readonly pixExpirationSeconds = Math.max(
    300,
    Number(process.env.PURCHASE_PIX_EXPIRATION_SECONDS) || 900,
  );

  /** Default Card checkout reservation expiration: 30 minutes. */
  private readonly cardExpirationSeconds = Math.max(
    300,
    Number(process.env.PURCHASE_CARD_EXPIRATION_SECONDS) || 1800,
  );

  constructor(
    private prisma: PrismaService,
    private abacatePayService: AbacatePayService,
    private purchaseCleanupService: PurchaseCleanupService,
  ) {}

  async create(createPurchaseDto: CreatePurchaseDto, buyerId: string) {
    await this.cleanExpiredPurchases();

    const product = await this.prisma.product.findUnique({
      where: { id: createPurchaseDto.productId },
    });

    if (!product) {
      throw new NotFoundException('Produto não encontrado.');
    }

    if (product.sellerId === buyerId) {
      throw new BadRequestException(
        'Você não pode comprar seu próprio produto.',
      );
    }

    if (!product.isAvailable || product.isReserved || product.isSold) {
      throw new ConflictException(
        product.isSold
          ? 'Este produto já foi vendido.'
          : 'Este produto já está reservado por outro comprador.',
      );
    }

    const buyer = await this.prisma.user.findUnique({
      where: { id: buyerId },
    });

    if (!buyer) {
      throw new NotFoundException('Comprador não encontrado.');
    }

    const paymentMethod = createPurchaseDto.paymentMethod;
    const priceInCents = Math.round(Number(product.price) * 100);
    const resolvedTaxId =
      normalizeTaxId(createPurchaseDto.taxId) || normalizeTaxId(buyer.taxId);

    // Pre-validate gateway constraints before reserving the product
    if (paymentMethod === PaymentMethod.BOLETO) {
      if (priceInCents < 300) {
        throw new BadRequestException(
          'O valor mínimo para pagamento via boleto é R$ 3,00.',
        );
      }
      if (!resolvedTaxId) {
        throw new BadRequestException(
          'Informe um CPF ou CNPJ válido para gerar o boleto bancário.',
        );
      }
    } else if (
      paymentMethod === PaymentMethod.PIX ||
      paymentMethod === PaymentMethod.CARD
    ) {
      if (priceInCents < 100) {
        throw new BadRequestException(
          'O valor mínimo para pagamento online é R$ 1,00.',
        );
      }
    }

    // 1. Atomic reservation & purchase creation inside DB transaction (prevents double-buy race condition)
    const purchase = await this.prisma.$transaction(async (prisma) => {
      const locked = await prisma.product.updateMany({
        where: {
          id: product.id,
          isAvailable: true,
          isReserved: false,
          isSold: false,
        },
        data: {
          isAvailable: false,
          isReserved: true,
        },
      });

      if (locked.count === 0) {
        throw new ConflictException(
          'Este produto já foi reservado ou vendido.',
        );
      }

      if (resolvedTaxId && !buyer.taxId) {
        await prisma.user.update({
          where: { id: buyerId },
          data: { taxId: resolvedTaxId },
        });
      }

      return prisma.purchase.create({
        data: {
          productId: product.id,
          buyerId,
          sellerId: product.sellerId,
          price: product.price,
          currency: product.currency,
          paymentMethod,
          notes: createPurchaseDto.notes,
          status: PurchaseStatus.PENDING,
          qrCodeScanned: true,
        },
      });
    });

    // 2. Cash payment: no gateway call, stays reserved (PENDING) until seller confirms or reverts
    if (paymentMethod === PaymentMethod.CASH) {
      return {
        ...purchase,
        paymentUrl: null,
        qrCode: null,
        pixKey: null,
        chargeId: null,
        boletoBarcode: null,
        boletoDigitableLine: null,
        expiresInSeconds: null,
      };
    }

    // 3. Digital payments (PIX, BOLETO, CARD) via AbacatePay v2 — OUTSIDE DB transaction
    try {
      let paymentUrl: string | null = null;
      let qrCode: string | null = null;
      let pixKey: string | null = null;
      let chargeId: string | null = null;
      let boletoBarcode: string | null = null;
      let boletoDigitableLine: string | null = null;
      let paymentExpiresAt: Date | null = null;
      let expiresInSeconds: number | null = null;

      if (paymentMethod === PaymentMethod.PIX) {
        expiresInSeconds = this.pixExpirationSeconds;
        const transparentPix =
          await this.abacatePayService.createTransparentPix({
            purchaseId: purchase.id,
            amountInCents: priceInCents,
            description: `Compra ${product.name}`,
            buyer: {
              email: buyer.email,
              name: buyer.name,
              phone: buyer.phone || undefined,
              taxId: resolvedTaxId,
            },
            expiresInSeconds,
          });
        qrCode = transparentPix.brCodeBase64;
        pixKey = transparentPix.brCode;
        chargeId = transparentPix.chargeId;
        paymentExpiresAt = transparentPix.expiresAt
          ? new Date(transparentPix.expiresAt)
          : new Date(Date.now() + expiresInSeconds * 1000);
      } else if (paymentMethod === PaymentMethod.BOLETO) {
        const transparentBoleto =
          await this.abacatePayService.createTransparentBoleto({
            purchaseId: purchase.id,
            amountInCents: priceInCents,
            description: `Compra ${product.name}`,
            buyer: {
              email: buyer.email,
              name: buyer.name,
              phone: buyer.phone || undefined,
              taxId: resolvedTaxId,
            },
          });
        chargeId = transparentBoleto.chargeId;
        paymentUrl = transparentBoleto.url;
        boletoBarcode = transparentBoleto.barCode;
        boletoDigitableLine = transparentBoleto.identificationNumber;
        pixKey = transparentBoleto.brCode || null;
        qrCode = transparentBoleto.brCodeBase64 || null;
        // Default boleto expiration: AbacatePay expiresAt (~3 business days) or 4 days fallback
        paymentExpiresAt = transparentBoleto.expiresAt
          ? new Date(transparentBoleto.expiresAt)
          : new Date(Date.now() + 4 * 24 * 60 * 60 * 1000);
        expiresInSeconds = Math.max(
          300,
          Math.floor((paymentExpiresAt.getTime() - Date.now()) / 1000),
        );
      } else if (paymentMethod === PaymentMethod.CARD) {
        expiresInSeconds = this.cardExpirationSeconds;
        const customerId = await this.abacatePayService.getOrCreateCustomer({
          email: buyer.email,
          name: buyer.name,
          phone: buyer.phone || undefined,
          taxId: resolvedTaxId,
        });

        const apProductId = await this.abacatePayService.createProduct({
          externalId: purchase.id,
          name: product.name,
          description: product.description,
          priceInCents,
          currency: product.currency,
          imageUrl: product.imageUrl,
        });

        const checkout = await this.abacatePayService.createCardCheckout({
          customerId,
          purchaseId: purchase.id,
          productId: product.id,
          apProductId,
          amountInCents: priceInCents,
        });

        paymentUrl = checkout.url;
        chargeId = checkout.id;
        paymentExpiresAt = new Date(Date.now() + expiresInSeconds * 1000);
      }

      const updatedPurchase = await this.prisma.purchase.update({
        where: { id: purchase.id },
        data: {
          paymentChargeId: chargeId,
          paymentUrl,
          pixCode: pixKey,
          pixQrCode: qrCode,
          boletoBarcode,
          boletoDigitableLine,
          paymentExpiresAt,
        },
      });

      if (
        paymentMethod === PaymentMethod.PIX ||
        paymentMethod === PaymentMethod.CARD
      ) {
        this.purchaseCleanupService.schedulePurchaseTimeout(
          purchase.id,
          (expiresInSeconds || this.pixExpirationSeconds) * 1000,
        );
      }

      return {
        ...updatedPurchase,
        paymentUrl,
        qrCode,
        pixKey,
        chargeId,
        boletoBarcode,
        boletoDigitableLine,
        expiresInSeconds,
      };
    } catch (gatewayError) {
      // Compensation rollback: cancel purchase and immediately release the reserved product
      this.logger.error(
        `Falha ao criar cobrança AbacatePay para compra ${purchase.id}. Revertendo reserva do produto ${product.id}.`,
      );
      await this.prisma.$transaction(async (prisma) => {
        await prisma.purchase.update({
          where: { id: purchase.id },
          data: { status: PurchaseStatus.CANCELLED },
        });
        await prisma.product.update({
          where: { id: product.id },
          data: {
            isAvailable: true,
            isReserved: false,
            isSold: false,
          },
        });
      });
      throw gatewayError;
    }
  }

  /**
   * Confirms a pending CASH purchase (seller received payment in person at the event).
   * Marks Purchase as COMPLETED and Product as SOLD so Analytics/Charts reflect it immediately.
   */
  async confirmCashPurchase(purchaseId: string, sellerId: string) {
    return this.prisma.$transaction(async (prisma) => {
      const purchase = await prisma.purchase.findUnique({
        where: { id: purchaseId },
        include: { product: true },
      });

      if (!purchase) {
        throw new NotFoundException('Venda não encontrada.');
      }

      if (purchase.sellerId !== sellerId) {
        throw new ForbiddenException(
          'Você não tem permissão para confirmar esta venda.',
        );
      }

      if (purchase.paymentMethod !== PaymentMethod.CASH) {
        throw new BadRequestException(
          'Apenas vendas em dinheiro podem ser confirmadas manualmente. Pagamentos digitais são confirmados automaticamente pela AbacatePay.',
        );
      }

      if (purchase.status === PurchaseStatus.COMPLETED) {
        return purchase;
      }

      if (purchase.status !== PurchaseStatus.PENDING) {
        throw new BadRequestException(
          `Não é possível confirmar uma venda com status ${purchase.status}.`,
        );
      }

      const updatedPurchase = await prisma.purchase.update({
        where: { id: purchase.id },
        data: { status: PurchaseStatus.COMPLETED },
        include: {
          product: true,
          buyer: { select: { id: true, name: true, email: true } },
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

      return updatedPurchase;
    });
  }

  /**
   * Reverts a CASH purchase back to either:
   * - `available`: cancels the purchase (CANCELLED) and makes the product available again.
   * - `reserved`: reverts a COMPLETED cash purchase back to PENDING and marks the product as reserved.
   * Online AbacatePay completed purchases cannot be manually reverted without refund.
   */
  async revertCashPurchase(
    purchaseId: string,
    sellerId: string,
    targetStatus: 'available' | 'reserved' = 'available',
  ) {
    return this.prisma.$transaction(async (prisma) => {
      const purchase = await prisma.purchase.findUnique({
        where: { id: purchaseId },
        include: { product: true },
      });

      if (!purchase) {
        throw new NotFoundException('Venda não encontrada.');
      }

      if (purchase.sellerId !== sellerId) {
        throw new ForbiddenException(
          'Você não tem permissão para alterar esta venda.',
        );
      }

      if (
        purchase.paymentMethod !== PaymentMethod.CASH &&
        purchase.status === PurchaseStatus.COMPLETED
      ) {
        throw new BadRequestException(
          'Vendas pagas online via AbacatePay não podem ser revertidas manualmente. Faça o estorno pelo gateway.',
        );
      }

      if (targetStatus === 'reserved') {
        if (purchase.paymentMethod !== PaymentMethod.CASH) {
          throw new BadRequestException(
            'Apenas vendas em dinheiro podem retornar para o status reservado.',
          );
        }
        if (purchase.status !== PurchaseStatus.COMPLETED) {
          throw new BadRequestException(
            'Apenas vendas concluídas em dinheiro podem voltar para reservado.',
          );
        }

        const updatedPurchase = await prisma.purchase.update({
          where: { id: purchase.id },
          data: { status: PurchaseStatus.PENDING },
          include: {
            product: true,
            buyer: { select: { id: true, name: true, email: true } },
          },
        });

        await prisma.product.update({
          where: { id: purchase.productId },
          data: {
            isAvailable: false,
            isReserved: true,
            isSold: false,
          },
        });

        return updatedPurchase;
      }

      // targetStatus === 'available'
      if (
        purchase.status !== PurchaseStatus.PENDING &&
        purchase.status !== PurchaseStatus.COMPLETED
      ) {
        throw new BadRequestException(
          `Esta venda já está com status ${purchase.status}.`,
        );
      }

      const updatedPurchase = await prisma.purchase.update({
        where: { id: purchase.id },
        data: { status: PurchaseStatus.CANCELLED },
        include: {
          product: true,
          buyer: { select: { id: true, name: true, email: true } },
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

      return updatedPurchase;
    });
  }

  async findAllByBuyer(
    buyerId?: string,
    page: number = 1,
    limit: number = 20,
    status?: string,
  ) {
    if (!buyerId) {
      return {
        purchases: [],
        pagination: {
          page: 1,
          limit: 20,
          total: 0,
          totalPages: 0,
        },
      };
    }

    const safePage = Math.max(1, isNaN(Number(page)) ? 1 : Number(page));
    const safeLimit = Math.max(
      1,
      Math.min(100, isNaN(Number(limit)) ? 20 : Number(limit)),
    );
    const skip = (safePage - 1) * safeLimit;
    // Exclude walk-in manual sales recorded by the seller themselves (buyerId === sellerId)
    const where: Prisma.PurchaseWhereInput = {
      buyerId,
      sellerId: { not: buyerId },
    };

    if (status) {
      const upperStatus = status.toUpperCase();
      if (
        Object.values(PurchaseStatus).includes(upperStatus as PurchaseStatus)
      ) {
        where.status = upperStatus as PurchaseStatus;
      }
    }

    try {
      await this.cleanExpiredPurchases();
    } catch {
      // Non-blocking cleanup
    }

    const [purchases, total] = await Promise.all([
      this.prisma.purchase.findMany({
        where,
        include: {
          product: true,
          seller: { select: { id: true, name: true, email: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: safeLimit,
      }),
      this.prisma.purchase.count({ where }),
    ]);

    return {
      purchases,
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.ceil(total / safeLimit),
      },
    };
  }

  async findAllBySeller(
    sellerId?: string,
    page: number = 1,
    limit: number = 20,
    status?: string,
  ) {
    if (!sellerId) {
      return {
        purchases: [],
        pagination: {
          page: 1,
          limit: 20,
          total: 0,
          totalPages: 0,
        },
      };
    }

    const safePage = Math.max(1, isNaN(Number(page)) ? 1 : Number(page));
    const safeLimit = Math.max(
      1,
      Math.min(100, isNaN(Number(limit)) ? 20 : Number(limit)),
    );
    const skip = (safePage - 1) * safeLimit;
    const where: Prisma.PurchaseWhereInput = { sellerId };

    if (status) {
      const upperStatus = status.toUpperCase();
      if (
        Object.values(PurchaseStatus).includes(upperStatus as PurchaseStatus)
      ) {
        where.status = upperStatus as PurchaseStatus;
      }
    }

    try {
      await this.cleanExpiredPurchases();
    } catch {
      // Non-blocking cleanup
    }

    const [purchases, total] = await Promise.all([
      this.prisma.purchase.findMany({
        where,
        include: {
          product: true,
          buyer: { select: { id: true, name: true, email: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: safeLimit,
      }),
      this.prisma.purchase.count({ where }),
    ]);

    return {
      purchases,
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.ceil(total / safeLimit),
      },
    };
  }

  async findOne(id: string, userId: string) {
    await this.cleanExpiredPurchases();

    let purchase = await this.prisma.purchase.findUnique({
      where: { id },
      include: { product: true },
    });
    if (!purchase) throw new NotFoundException('Purchase not found');

    if (purchase.buyerId !== userId && purchase.sellerId !== userId) {
      throw new NotFoundException('Purchase not found');
    }

    // Active reconciliation with AbacatePay for pending digital charges (handles webhook delays)
    if (
      purchase.status === PurchaseStatus.PENDING &&
      purchase.paymentChargeId &&
      this.abacatePayService.isConfigured()
    ) {
      let gatewayStatus: string | null = null;
      if (
        purchase.paymentMethod === PaymentMethod.PIX &&
        purchase.paymentChargeId.startsWith('pix_char_')
      ) {
        const check = await this.abacatePayService.checkTransparentPix(
          purchase.paymentChargeId,
        );
        gatewayStatus = check?.status?.toUpperCase() || null;
      } else if (
        purchase.paymentMethod === PaymentMethod.CARD &&
        purchase.paymentChargeId.startsWith('bill_')
      ) {
        const checkout = await this.abacatePayService.getCheckout(
          purchase.paymentChargeId,
        );
        gatewayStatus = checkout?.status?.toUpperCase() || null;
      }

      if (
        gatewayStatus === 'PAID' ||
        gatewayStatus === 'APPROVED' ||
        gatewayStatus === 'COMPLETED' ||
        gatewayStatus === 'REDEEMED'
      ) {
        purchase = await this.prisma.$transaction(async (prisma) => {
          const updated = await prisma.purchase.update({
            where: { id: purchase!.id },
            data: { status: PurchaseStatus.COMPLETED },
            include: { product: true },
          });
          await prisma.product.update({
            where: { id: purchase!.productId },
            data: {
              isAvailable: false,
              isReserved: false,
              isSold: true,
            },
          });
          return updated;
        });
      } else if (gatewayStatus === 'EXPIRED' || gatewayStatus === 'CANCELLED') {
        purchase = await this.prisma.$transaction(async (prisma) => {
          const updated = await prisma.purchase.update({
            where: { id: purchase!.id },
            data: { status: PurchaseStatus.CANCELLED },
            include: { product: true },
          });
          await prisma.product.update({
            where: { id: purchase!.productId },
            data: {
              isAvailable: true,
              isReserved: false,
              isSold: false,
            },
          });
          return updated;
        });
      }
    }

    return purchase;
  }

  async cleanExpiredPurchases() {
    await this.purchaseCleanupService.cleanupExpiredPurchases();
  }
}
