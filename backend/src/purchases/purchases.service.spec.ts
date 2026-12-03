import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { PaymentMethod, PurchaseStatus } from '@prisma/client';
import { PurchasesService } from './purchases.service';
import { PrismaService } from '../prisma/prisma.service';
import { AbacatePayService } from '../payments/abacatepay.service';
import { PurchaseCleanupService } from './purchase-cleanup.service';

describe('PurchasesService', () => {
  let service: PurchasesService;

  const mockProductFindUnique = jest.fn();
  const mockProductUpdateMany = jest.fn();
  const mockProductUpdate = jest.fn();
  const mockUserFindUnique = jest.fn();
  const mockUserUpdate = jest.fn();
  const mockPurchaseCreate = jest.fn();
  const mockPurchaseUpdate = jest.fn();
  const mockPurchaseFindUnique = jest.fn();
  const mockTransaction = jest.fn();

  const prismaStub = {
    product: {
      findUnique: mockProductFindUnique,
      updateMany: mockProductUpdateMany,
      update: mockProductUpdate,
    },
    user: {
      findUnique: mockUserFindUnique,
      update: mockUserUpdate,
    },
    purchase: {
      create: mockPurchaseCreate,
      update: mockPurchaseUpdate,
      findUnique: mockPurchaseFindUnique,
    },
    $transaction: mockTransaction,
  };

  const abacatePayServiceMock = {
    isConfigured: jest.fn().mockReturnValue(true),
    getOrCreateCustomer: jest.fn().mockResolvedValue('cust_123'),
    createProduct: jest.fn().mockResolvedValue('prod_ap_123'),
    createTransparentPix: jest.fn().mockResolvedValue({
      chargeId: 'pix_char_123',
      brCode: '000201...',
      brCodeBase64: 'data:image/png;base64,abc',
      expiresAt: '2026-12-03T00:15:00.000Z',
    }),
    createTransparentBoleto: jest.fn().mockResolvedValue({
      chargeId: 'bole_123',
      url: 'https://app.abacatepay.com/pay/bole_123/boleto',
      barCode: '00191878900000050000',
      identificationNumber: '00190.00009 02759.288000',
      brCode: '000201...boleto-pix',
      brCodeBase64: 'data:image/png;base64,boletopix',
      expiresAt: '2026-12-07T02:58:59.000Z',
    }),
    createCardCheckout: jest.fn().mockResolvedValue({
      id: 'bill_card_123',
      url: 'https://app.abacatepay.com/pay/bill_card_123',
    }),
    checkTransparentPix: jest.fn(),
    getCheckout: jest.fn(),
  };

  const purchaseCleanupServiceMock = {
    schedulePurchaseTimeout: jest.fn(),
    cleanupExpiredPurchases: jest.fn().mockResolvedValue(undefined),
    cancelPurchaseIfPending: jest.fn().mockResolvedValue(undefined),
  };

  const baseProduct = {
    id: 'prod-1',
    sellerId: 'seller-1',
    name: 'Bicicleta Aro 29',
    description: 'Em ótimo estado',
    price: 1290,
    currency: 'BRL',
    imageUrl: 'https://example.com/bike.jpg',
    isAvailable: true,
    isReserved: false,
    isSold: false,
  };

  const baseBuyer = {
    id: 'buyer-1',
    email: 'comprador@example.com',
    name: 'João Comprador',
    phone: '11999999999',
    taxId: null,
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockTransaction.mockImplementation(
      (cb: (tx: typeof prismaStub) => Promise<unknown>) => cb(prismaStub),
    );
    mockProductFindUnique.mockResolvedValue(baseProduct);
    mockUserFindUnique.mockResolvedValue(baseBuyer);
    mockProductUpdateMany.mockResolvedValue({ count: 1 });
    mockPurchaseCreate.mockImplementation(
      ({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve({
          id: 'purchase-1',
          ...data,
        }),
    );
    mockPurchaseUpdate.mockImplementation(
      ({
        where,
        data,
      }: {
        where: { id: string };
        data: Record<string, unknown>;
      }) =>
        Promise.resolve({
          id: where.id,
          ...data,
        }),
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PurchasesService,
        { provide: PrismaService, useValue: prismaStub },
        { provide: AbacatePayService, useValue: abacatePayServiceMock },
        {
          provide: PurchaseCleanupService,
          useValue: purchaseCleanupServiceMock,
        },
      ],
    }).compile();

    service = module.get<PurchasesService>(PurchasesService);
  });

  it('creates a CASH purchase without calling AbacatePay or scheduling timeout', async () => {
    const result = await service.create(
      { productId: 'prod-1', paymentMethod: PaymentMethod.CASH },
      'buyer-1',
    );

    expect(result.paymentMethod).toBe(PaymentMethod.CASH);
    expect(result.status).toBe(PurchaseStatus.PENDING);
    expect(abacatePayServiceMock.createTransparentPix).not.toHaveBeenCalled();
    expect(
      abacatePayServiceMock.createTransparentBoleto,
    ).not.toHaveBeenCalled();
    expect(abacatePayServiceMock.createCardCheckout).not.toHaveBeenCalled();
    expect(
      purchaseCleanupServiceMock.schedulePurchaseTimeout,
    ).not.toHaveBeenCalled();
  });

  it('prevents double-arremate via atomic lock (ConflictException)', async () => {
    mockProductUpdateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.create(
        { productId: 'prod-1', paymentMethod: PaymentMethod.CASH },
        'buyer-1',
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('prevents seller from buying their own product', async () => {
    await expect(
      service.create(
        { productId: 'prod-1', paymentMethod: PaymentMethod.PIX },
        'seller-1',
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('creates PIX transparent charge and schedules timeout', async () => {
    const result = await service.create(
      { productId: 'prod-1', paymentMethod: PaymentMethod.PIX },
      'buyer-1',
    );

    expect(abacatePayServiceMock.createTransparentPix).toHaveBeenCalledTimes(1);
    expect(result.chargeId).toBe('pix_char_123');
    expect(result.pixKey).toBe('000201...');
    expect(
      purchaseCleanupServiceMock.schedulePurchaseTimeout,
    ).toHaveBeenCalledTimes(1);
  });

  it('requires valid CPF/CNPJ for BOLETO and creates transparent boleto', async () => {
    await expect(
      service.create(
        { productId: 'prod-1', paymentMethod: PaymentMethod.BOLETO },
        'buyer-1',
      ),
    ).rejects.toThrow(BadRequestException);

    const result = await service.create(
      {
        productId: 'prod-1',
        paymentMethod: PaymentMethod.BOLETO,
        taxId: '123.456.789-09',
      },
      'buyer-1',
    );

    expect(abacatePayServiceMock.createTransparentBoleto).toHaveBeenCalledTimes(
      1,
    );
    expect(result.chargeId).toBe('bole_123');
    expect(result.boletoDigitableLine).toBe('00190.00009 02759.288000');
    expect(result.paymentUrl).toContain('bole_123');
    expect(
      purchaseCleanupServiceMock.schedulePurchaseTimeout,
    ).not.toHaveBeenCalled();
  });

  it('creates CARD hosted checkout via AbacatePay', async () => {
    const result = await service.create(
      { productId: 'prod-1', paymentMethod: PaymentMethod.CARD },
      'buyer-1',
    );

    expect(abacatePayServiceMock.getOrCreateCustomer).toHaveBeenCalledTimes(1);
    expect(abacatePayServiceMock.createProduct).toHaveBeenCalledTimes(1);
    expect(abacatePayServiceMock.createCardCheckout).toHaveBeenCalledTimes(1);
    expect(result.paymentUrl).toBe(
      'https://app.abacatepay.com/pay/bill_card_123',
    );
  });

  it('rolls back reservation and cancels purchase if AbacatePay fails', async () => {
    abacatePayServiceMock.createTransparentPix.mockRejectedValueOnce(
      new Error('Gateway indisponível'),
    );

    await expect(
      service.create(
        { productId: 'prod-1', paymentMethod: PaymentMethod.PIX },
        'buyer-1',
      ),
    ).rejects.toThrow('Gateway indisponível');

    expect(mockPurchaseUpdate).toHaveBeenCalledWith({
      where: { id: 'purchase-1' },
      data: { status: PurchaseStatus.CANCELLED },
    });
    expect(mockProductUpdate).toHaveBeenCalledWith({
      where: { id: 'prod-1' },
      data: { isAvailable: true, isReserved: false, isSold: false },
    });
  });

  it('allows seller to confirm CASH purchase and marks product as sold', async () => {
    mockPurchaseFindUnique.mockResolvedValue({
      id: 'purchase-cash-1',
      productId: 'prod-1',
      sellerId: 'seller-1',
      paymentMethod: PaymentMethod.CASH,
      status: PurchaseStatus.PENDING,
    });

    await service.confirmCashPurchase('purchase-cash-1', 'seller-1');

    expect(mockPurchaseUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'purchase-cash-1' },
        data: { status: PurchaseStatus.COMPLETED },
      }),
    );
    expect(mockProductUpdate).toHaveBeenCalledWith({
      where: { id: 'prod-1' },
      data: { isAvailable: false, isReserved: false, isSold: true },
    });
  });

  it('allows seller to revert COMPLETED CASH purchase to available or reserved, but blocks reverting online sales', async () => {
    mockPurchaseFindUnique.mockResolvedValue({
      id: 'purchase-cash-2',
      productId: 'prod-1',
      sellerId: 'seller-1',
      paymentMethod: PaymentMethod.CASH,
      status: PurchaseStatus.COMPLETED,
    });

    await service.revertCashPurchase('purchase-cash-2', 'seller-1', 'reserved');
    expect(mockPurchaseUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'purchase-cash-2' },
        data: { status: PurchaseStatus.PENDING },
      }),
    );
    expect(mockProductUpdate).toHaveBeenCalledWith({
      where: { id: 'prod-1' },
      data: { isAvailable: false, isReserved: true, isSold: false },
    });

    await service.revertCashPurchase(
      'purchase-cash-2',
      'seller-1',
      'available',
    );
    expect(mockPurchaseUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'purchase-cash-2' },
        data: { status: PurchaseStatus.CANCELLED },
      }),
    );
    expect(mockProductUpdate).toHaveBeenCalledWith({
      where: { id: 'prod-1' },
      data: { isAvailable: true, isReserved: false, isSold: false },
    });

    // Online sale cannot be reverted manually
    mockPurchaseFindUnique.mockResolvedValue({
      id: 'purchase-pix-paid',
      productId: 'prod-1',
      sellerId: 'seller-1',
      paymentMethod: PaymentMethod.PIX,
      status: PurchaseStatus.COMPLETED,
    });
    await expect(
      service.revertCashPurchase('purchase-pix-paid', 'seller-1', 'available'),
    ).rejects.toThrow(BadRequestException);

    // Non-seller cannot revert
    await expect(
      service.revertCashPurchase(
        'purchase-pix-paid',
        'other-user',
        'available',
      ),
    ).rejects.toThrow(ForbiddenException);
  });
});
