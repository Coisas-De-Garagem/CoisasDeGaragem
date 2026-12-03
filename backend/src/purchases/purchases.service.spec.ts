import { Test, TestingModule } from '@nestjs/testing';
import { PurchasesService } from './purchases.service';
import { PrismaService } from '../prisma/prisma.service';
import { prismaMock } from '../prisma/__mocks__/prisma.service';
import { AbacatePayService } from '../payments/abacatepay.service';
import { PurchaseCleanupService } from './purchase-cleanup.service';
import {
  DEFAULT_CHECKOUT_EXPIRES_IN_SECONDS,
  MAX_CHECKOUT_EXPIRES_IN_SECONDS,
  MIN_CHECKOUT_EXPIRES_IN_SECONDS,
  resolveCheckoutExpiresInSeconds,
} from './checkout-expiration.util';

const abacatePayServiceMock = {
  getOrCreateCustomer: jest.fn(),
  createCheckout: jest.fn(),
  createProduct: jest.fn().mockResolvedValue('ap-prod-id'),
  createTransparentPix: jest
    .fn()
    .mockResolvedValue({ brCode: 'pix-code', brCodeBase64: 'pix-base64' }),
};

const purchaseCleanupServiceMock = {
  schedulePurchaseTimeout: jest.fn(),
  cleanupExpiredPurchases: jest.fn().mockResolvedValue(undefined),
  cancelPurchaseIfPending: jest.fn().mockResolvedValue(undefined),
};

describe('PurchasesService', () => {
  let service: PurchasesService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PurchasesService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: AbacatePayService, useValue: abacatePayServiceMock },
        {
          provide: PurchaseCleanupService,
          useValue: purchaseCleanupServiceMock,
        },
      ],
    }).compile();

    service = module.get<PurchasesService>(PurchasesService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('resolveCheckoutExpiresInSeconds', () => {
    it('defaults to 300 seconds when no env vars are configured', () => {
      expect(resolveCheckoutExpiresInSeconds({})).toBe(
        DEFAULT_CHECKOUT_EXPIRES_IN_SECONDS,
      );
    });

    it('uses CHECKOUT_EXPIRES_IN_SECONDS when valid', () => {
      expect(
        resolveCheckoutExpiresInSeconds({ CHECKOUT_EXPIRES_IN_SECONDS: '600' }),
      ).toBe(600);
    });

    it('falls back to legacy PURCHASE_EXPIRATION_MS when CHECKOUT_EXPIRES_IN_SECONDS is unset', () => {
      expect(
        resolveCheckoutExpiresInSeconds({ PURCHASE_EXPIRATION_MS: '120000' }),
      ).toBe(120);
    });

    it('clamps extreme values to safe bounds', () => {
      expect(
        resolveCheckoutExpiresInSeconds({ CHECKOUT_EXPIRES_IN_SECONDS: '5' }),
      ).toBe(MIN_CHECKOUT_EXPIRES_IN_SECONDS);
      expect(
        resolveCheckoutExpiresInSeconds({
          CHECKOUT_EXPIRES_IN_SECONDS: '999999',
        }),
      ).toBe(MAX_CHECKOUT_EXPIRES_IN_SECONDS);
    });
  });
});
