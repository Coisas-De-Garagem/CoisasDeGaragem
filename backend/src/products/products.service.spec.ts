import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { PaymentMethod, PurchaseStatus } from '@prisma/client';
import { ProductsService } from './products.service';
import { PrismaService } from '../prisma/prisma.service';

describe('ProductsService', () => {
  let service: ProductsService;

  const mockProductFindUnique = jest.fn();
  const mockProductFindUniqueOrThrow = jest.fn();
  const mockProductUpdate = jest.fn();
  const mockProductUpdateMany = jest.fn();
  const mockPurchaseFindMany = jest.fn();
  const mockPurchaseFindFirst = jest.fn();
  const mockPurchaseUpdateMany = jest.fn();
  const mockPurchaseUpdate = jest.fn();
  const mockPurchaseCreate = jest.fn();
  const mockTransaction = jest.fn();

  const prismaStub = {
    product: {
      findUnique: mockProductFindUnique,
      findUniqueOrThrow: mockProductFindUniqueOrThrow,
      update: mockProductUpdate,
      updateMany: mockProductUpdateMany,
    },
    purchase: {
      findMany: mockPurchaseFindMany,
      findFirst: mockPurchaseFindFirst,
      updateMany: mockPurchaseUpdateMany,
      update: mockPurchaseUpdate,
      create: mockPurchaseCreate,
    },
    $transaction: mockTransaction,
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockTransaction.mockImplementation(
      (cb: (tx: typeof prismaStub) => Promise<unknown>) => cb(prismaStub),
    );
    mockPurchaseFindMany.mockResolvedValue([]);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProductsService,
        { provide: PrismaService, useValue: prismaStub },
      ],
    }).compile();

    service = module.get<ProductsService>(ProductsService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('never expires CASH reservations during findOne auto-healing', async () => {
    mockProductFindUnique.mockResolvedValue({
      id: 'prod-cash',
      sellerId: 'seller-1',
      isAvailable: false,
      isReserved: true,
      isSold: false,
    });
    mockPurchaseFindMany.mockResolvedValue([]);

    const result = await service.findOne('prod-cash');

    expect(result.isReserved).toBe(true);
    expect(mockProductUpdate).not.toHaveBeenCalled();
  });

  it('unreserve cancels CASH sale and reopens product, but blocks online-paid products', async () => {
    mockProductFindUnique.mockResolvedValue({
      id: 'prod-1',
      sellerId: 'seller-1',
      isAvailable: false,
      isReserved: false,
      isSold: true,
    });
    mockPurchaseFindFirst.mockResolvedValueOnce(null); // no online paid purchase
    mockProductUpdate.mockResolvedValue({
      id: 'prod-1',
      isAvailable: true,
      isReserved: false,
      isSold: false,
    });

    await service.unreserve('prod-1', 'seller-1');

    expect(mockPurchaseUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { status: PurchaseStatus.CANCELLED },
      }),
    );
    expect(mockProductUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'prod-1' },
        data: { isAvailable: true, isReserved: false, isSold: false },
      }),
    );

    // Online paid product must fail
    mockPurchaseFindFirst.mockResolvedValueOnce({
      id: 'purchase-online',
      paymentMethod: PaymentMethod.PIX,
      status: PurchaseStatus.COMPLETED,
    });
    await expect(service.unreserve('prod-1', 'seller-1')).rejects.toThrow(
      BadRequestException,
    );
  });

  it('revertToReserved moves CASH-sold product back to reserved and purchase to PENDING', async () => {
    mockProductFindUnique.mockResolvedValue({
      id: 'prod-1',
      sellerId: 'seller-1',
      isAvailable: false,
      isReserved: false,
      isSold: true,
    });
    mockPurchaseFindFirst
      .mockResolvedValueOnce(null) // no online paid purchase
      .mockResolvedValueOnce({
        id: 'purchase-cash-1',
        paymentMethod: PaymentMethod.CASH,
        status: PurchaseStatus.COMPLETED,
      });
    mockProductUpdate.mockResolvedValue({
      id: 'prod-1',
      isAvailable: false,
      isReserved: true,
      isSold: false,
    });

    await service.revertToReserved('prod-1', 'seller-1');

    expect(mockPurchaseUpdate).toHaveBeenCalledWith({
      where: { id: 'purchase-cash-1' },
      data: { status: PurchaseStatus.PENDING },
    });
    expect(mockProductUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'prod-1' },
        data: { isAvailable: false, isReserved: true, isSold: false },
      }),
    );
  });

  it('markAsSold completes pending CASH purchase and updates analytics source', async () => {
    mockProductFindUnique.mockResolvedValue({
      id: 'prod-1',
      sellerId: 'seller-1',
      price: 200,
      currency: 'BRL',
      isAvailable: false,
      isReserved: true,
      isSold: false,
    });
    mockPurchaseFindFirst
      .mockResolvedValueOnce(null) // no digital pending
      .mockResolvedValueOnce({
        id: 'purchase-cash-pending',
        paymentMethod: PaymentMethod.CASH,
        status: PurchaseStatus.PENDING,
      });
    mockProductUpdate.mockResolvedValue({
      id: 'prod-1',
      isAvailable: false,
      isReserved: false,
      isSold: true,
    });

    await service.markAsSold('prod-1', 'seller-1');

    expect(mockPurchaseUpdate).toHaveBeenCalledWith({
      where: { id: 'purchase-cash-pending' },
      data: { status: PurchaseStatus.COMPLETED },
    });
    expect(mockProductUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'prod-1' },
        data: { isAvailable: false, isReserved: false, isSold: true },
      }),
    );
  });

  it('markAsSold rejects when an active digital payment is pending', async () => {
    mockProductFindUnique.mockResolvedValue({
      id: 'prod-1',
      sellerId: 'seller-1',
      price: 200,
      currency: 'BRL',
      isAvailable: false,
      isReserved: true,
      isSold: false,
    });
    mockPurchaseFindFirst.mockResolvedValueOnce({
      id: 'purchase-pix-pending',
      paymentMethod: PaymentMethod.PIX,
      status: PurchaseStatus.PENDING,
    });

    await expect(service.markAsSold('prod-1', 'seller-1')).rejects.toThrow(
      ConflictException,
    );
  });
});
