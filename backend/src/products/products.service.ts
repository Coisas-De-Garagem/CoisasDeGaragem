import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { PaymentMethod, Prisma, PurchaseStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { randomUUID } from 'crypto';

const SELLER_PRODUCT_INCLUDE = {
  location: true,
  purchases: {
    where: {
      status: { in: [PurchaseStatus.PENDING, PurchaseStatus.COMPLETED] },
    },
    orderBy: { createdAt: 'desc' as const },
    take: 1,
    select: {
      id: true,
      status: true,
      paymentMethod: true,
      price: true,
      purchaseDate: true,
      buyerId: true,
      buyer: { select: { id: true, name: true, email: true } },
    },
  },
};

@Injectable()
export class ProductsService {
  private readonly fallbackExpirationMs =
    Number(process.env.PURCHASE_EXPIRATION_MS) || 15 * 60 * 1000;

  constructor(private prisma: PrismaService) {}

  async create(createProductDto: CreateProductDto, sellerId: string) {
    const images =
      createProductDto.images ||
      (createProductDto.imageUrl ? [createProductDto.imageUrl] : []);
    const imageUrl =
      createProductDto.imageUrl || (images.length > 0 ? images[0] : null);

    return this.prisma.product.create({
      data: {
        ...createProductDto,
        images,
        imageUrl,
        sellerId,
        qrCode: randomUUID(),
      },
    });
  }

  async findAll(filters?: {
    search?: string;
    category?: string;
    minPrice?: number;
    maxPrice?: number;
  }) {
    const where: Prisma.ProductWhereInput = { isAvailable: true };

    if (filters?.search) {
      where.OR = [
        { name: { contains: filters.search, mode: 'insensitive' } },
        { description: { contains: filters.search, mode: 'insensitive' } },
      ];
    }

    if (filters?.category) {
      where.category = filters.category;
    }

    if (filters?.minPrice !== undefined || filters?.maxPrice !== undefined) {
      where.price = {};
      if (filters.minPrice !== undefined) where.price.gte = filters.minPrice;
      if (filters.maxPrice !== undefined) where.price.lte = filters.maxPrice;
    }

    return this.prisma.product.findMany({
      where,
      include: {
        seller: { select: { id: true, name: true, email: true } },
        location: true,
      },
    });
  }

  async findOne(id: string) {
    let product = await this.prisma.product.findUnique({
      where: { id },
      include: {
        seller: { select: { id: true, name: true, email: true } },
        location: true,
      },
    });
    if (!product) {
      throw new NotFoundException('Product not found');
    }

    // Auto-healing sob demanda: cancela apenas compras DIGITAIS (PIX/CARD/BOLETO)
    // cujo prazo expirou. Compras em DINHEIRO (CASH) nunca expiram automaticamente.
    if (product.isReserved && !product.isSold) {
      const now = new Date();
      const fallbackLimit = new Date(now.getTime() - this.fallbackExpirationMs);

      const expiredDigital = await this.prisma.purchase.findMany({
        where: {
          productId: product.id,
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
        select: { id: true },
      });

      if (expiredDigital.length > 0) {
        await this.prisma.purchase.updateMany({
          where: { id: { in: expiredDigital.map((p) => p.id) } },
          data: { status: PurchaseStatus.CANCELLED },
        });

        const remainingActive = await this.prisma.purchase.findFirst({
          where: {
            productId: product.id,
            status: PurchaseStatus.PENDING,
          },
        });

        if (!remainingActive) {
          product = await this.prisma.product.update({
            where: { id: product.id },
            data: { isAvailable: true, isReserved: false },
            include: {
              seller: { select: { id: true, name: true, email: true } },
              location: true,
            },
          });
        }
      }
    }

    return product;
  }

  async update(id: string, updateProductDto: UpdateProductDto, userId: string) {
    const product = await this.findOne(id);
    if (product.sellerId !== userId) {
      throw new ForbiddenException('Você não pode editar este produto');
    }

    const data: Prisma.ProductUpdateInput = {
      ...updateProductDto,
    };

    if (updateProductDto.images !== undefined) {
      data.images = updateProductDto.images;
      if (!updateProductDto.imageUrl) {
        data.imageUrl =
          updateProductDto.images.length > 0
            ? updateProductDto.images[0]
            : null;
      }
    } else if (
      updateProductDto.imageUrl !== undefined &&
      !product.images?.length
    ) {
      data.images = updateProductDto.imageUrl
        ? [updateProductDto.imageUrl]
        : [];
    }

    return this.prisma.product.update({
      where: { id },
      data,
    });
  }

  async remove(id: string, userId: string) {
    const product = await this.findOne(id);
    if (product.sellerId !== userId) {
      throw new ForbiddenException('Você não pode excluir este produto');
    }
    return this.prisma.product.delete({
      where: { id },
    });
  }

  async getSellerProducts(sellerId: string) {
    return this.prisma.product.findMany({
      where: { sellerId },
      include: SELLER_PRODUCT_INCLUDE,
    });
  }

  /**
   * Reserves a product for in-person CASH payment atomically, creating a PENDING CASH purchase
   * so the product cannot be reserved twice and appears in the seller's sales panel.
   */
  async reserve(id: string, buyerId: string) {
    const product = await this.findOne(id);
    if (product.sellerId === buyerId) {
      throw new BadRequestException(
        'Você não pode reservar seu próprio produto.',
      );
    }

    return this.prisma.$transaction(async (prisma) => {
      const locked = await prisma.product.updateMany({
        where: {
          id,
          isAvailable: true,
          isReserved: false,
          isSold: false,
        },
        data: { isAvailable: false, isReserved: true },
      });

      if (locked.count === 0) {
        throw new ConflictException(
          'Este produto já está reservado ou vendido.',
        );
      }

      await prisma.purchase.create({
        data: {
          productId: product.id,
          buyerId,
          sellerId: product.sellerId,
          price: product.price,
          currency: product.currency,
          paymentMethod: PaymentMethod.CASH,
          status: PurchaseStatus.PENDING,
          qrCodeScanned: true,
        },
      });

      return prisma.product.findUniqueOrThrow({
        where: { id },
        include: {
          seller: { select: { id: true, name: true, email: true } },
          location: true,
        },
      });
    });
  }

  /**
   * Reverts a product back to Available (cancels pending/completed CASH purchase).
   * Blocks manual reversion if the product was paid online via AbacatePay (PIX/BOLETO/CARD).
   */
  async unreserve(id: string, sellerId: string) {
    const product = await this.findOne(id);
    if (product.sellerId !== sellerId) {
      throw new ForbiddenException(
        'Você não tem permissão para alterar este produto.',
      );
    }

    return this.prisma.$transaction(async (prisma) => {
      const completedOnline = await prisma.purchase.findFirst({
        where: {
          productId: id,
          status: PurchaseStatus.COMPLETED,
          paymentMethod: {
            in: [PaymentMethod.PIX, PaymentMethod.BOLETO, PaymentMethod.CARD],
          },
        },
      });

      if (completedOnline) {
        throw new BadRequestException(
          'Este produto foi pago online via AbacatePay e não pode voltar para disponível manualmente sem estorno.',
        );
      }

      // Cancel any active PENDING or CASH COMPLETED purchase so sales/analytics stay in sync
      await prisma.purchase.updateMany({
        where: {
          productId: id,
          OR: [
            { status: PurchaseStatus.PENDING },
            {
              status: PurchaseStatus.COMPLETED,
              paymentMethod: PaymentMethod.CASH,
            },
          ],
        },
        data: { status: PurchaseStatus.CANCELLED },
      });

      return prisma.product.update({
        where: { id },
        data: { isAvailable: true, isReserved: false, isSold: false },
        include: SELLER_PRODUCT_INCLUDE,
      });
    });
  }

  /**
   * Reverts a CASH-sold product back to Reserved (Purchase: COMPLETED -> PENDING).
   */
  async revertToReserved(id: string, sellerId: string) {
    const product = await this.findOne(id);
    if (product.sellerId !== sellerId) {
      throw new ForbiddenException(
        'Você não tem permissão para alterar este produto.',
      );
    }

    if (!product.isSold) {
      throw new BadRequestException(
        'Apenas produtos vendidos em dinheiro podem voltar para o status reservado.',
      );
    }

    return this.prisma.$transaction(async (prisma) => {
      const completedOnline = await prisma.purchase.findFirst({
        where: {
          productId: id,
          status: PurchaseStatus.COMPLETED,
          paymentMethod: {
            in: [PaymentMethod.PIX, PaymentMethod.BOLETO, PaymentMethod.CARD],
          },
        },
      });

      if (completedOnline) {
        throw new BadRequestException(
          'Vendas pagas online via AbacatePay não podem voltar para reservado.',
        );
      }

      const latestCashCompleted = await prisma.purchase.findFirst({
        where: {
          productId: id,
          status: PurchaseStatus.COMPLETED,
          paymentMethod: PaymentMethod.CASH,
        },
        orderBy: { createdAt: 'desc' },
      });

      if (latestCashCompleted) {
        await prisma.purchase.update({
          where: { id: latestCashCompleted.id },
          data: { status: PurchaseStatus.PENDING },
        });
      }

      return prisma.product.update({
        where: { id },
        data: { isAvailable: false, isReserved: true, isSold: false },
        include: SELLER_PRODUCT_INCLUDE,
      });
    });
  }

  /**
   * Marks a product as SOLD (cash payment confirmed by seller).
   * - If there is a PENDING CASH purchase, completes it so buyer + analytics stay accurate.
   * - If the product was available with no pending purchase (walk-in sale), creates a COMPLETED CASH purchase.
   */
  async markAsSold(id: string, sellerId: string) {
    const product = await this.findOne(id);
    if (product.sellerId !== sellerId) {
      throw new ForbiddenException(
        'Você não tem permissão para marcar este produto como vendido.',
      );
    }

    return this.prisma.$transaction(async (prisma) => {
      if (product.isSold) {
        return prisma.product.findUniqueOrThrow({
          where: { id },
          include: SELLER_PRODUCT_INCLUDE,
        });
      }

      const activeDigitalPending = await prisma.purchase.findFirst({
        where: {
          productId: id,
          status: PurchaseStatus.PENDING,
          paymentMethod: {
            in: [PaymentMethod.PIX, PaymentMethod.BOLETO, PaymentMethod.CARD],
          },
        },
      });

      if (activeDigitalPending) {
        throw new ConflictException(
          'Existe um pagamento online pendente para este produto. Aguarde a confirmação ou expiração antes de marcar como vendido manualmente.',
        );
      }

      const pendingCash = await prisma.purchase.findFirst({
        where: {
          productId: id,
          status: PurchaseStatus.PENDING,
          paymentMethod: PaymentMethod.CASH,
        },
        orderBy: { createdAt: 'desc' },
      });

      if (pendingCash) {
        await prisma.purchase.update({
          where: { id: pendingCash.id },
          data: { status: PurchaseStatus.COMPLETED },
        });
      } else {
        // Walk-in sale directly at the event without buyer app scan
        await prisma.purchase.create({
          data: {
            productId: product.id,
            buyerId: sellerId,
            sellerId,
            price: product.price,
            currency: product.currency,
            paymentMethod: PaymentMethod.CASH,
            status: PurchaseStatus.COMPLETED,
            notes: 'Venda presencial em dinheiro registrada pelo vendedor',
          },
        });
      }

      return prisma.product.update({
        where: { id },
        data: { isAvailable: false, isReserved: false, isSold: true },
        include: SELLER_PRODUCT_INCLUDE,
      });
    });
  }
}
