import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { NotFoundException, UnauthorizedException } from '@nestjs/common';
import * as crypto from 'crypto';
import type { Request, Response } from 'express';
import { PurchaseStatus } from '@prisma/client';
import {
  DEFAULT_ABACATEPAY_PUBLIC_KEY,
  PaymentsController,
} from './payments.controller';
import { AbacatePayService } from './abacatepay.service';
import { PrismaService } from '../prisma/prisma.service';

function signPayload(rawBody: Buffer, key = DEFAULT_ABACATEPAY_PUBLIC_KEY) {
  return crypto.createHmac('sha256', key).update(rawBody).digest('base64');
}

describe('PaymentsController', () => {
  let controller: PaymentsController;

  const WEBHOOK_SECRET = 'super-strong-abacatepay-webhook-secret-32chars';

  const mockPurchaseFindUnique = jest.fn();
  const mockPurchaseFindFirst = jest.fn();
  const mockPurchaseUpdate = jest.fn();
  const mockProductUpdate = jest.fn();
  const mockTransaction = jest.fn();

  const prismaStub = {
    purchase: {
      findUnique: mockPurchaseFindUnique,
      findFirst: mockPurchaseFindFirst,
      update: mockPurchaseUpdate,
    },
    product: {
      update: mockProductUpdate,
    },
    $transaction: mockTransaction,
  };

  const abacatePayStub = {
    simulateTransparentPix: jest.fn(),
  };

  const configStub = {
    get: jest.fn((key: string) => {
      if (key === 'ABACATEPAY_WEBHOOK_SECRET') return WEBHOOK_SECRET;
      return undefined;
    }),
  };

  const createRes = () => {
    const res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
    };
    return res as unknown as Response & {
      status: jest.Mock;
      json: jest.Mock;
    };
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockTransaction.mockImplementation(
      (cb: (tx: typeof prismaStub) => Promise<unknown>) => cb(prismaStub),
    );

    const module: TestingModule = await Test.createTestingModule({
      controllers: [PaymentsController],
      providers: [
        { provide: PrismaService, useValue: prismaStub },
        { provide: ConfigService, useValue: configStub },
        { provide: AbacatePayService, useValue: abacatePayStub },
      ],
    }).compile();

    controller = module.get<PaymentsController>(PaymentsController);
  });

  it('rejects webhook when secret is missing or invalid', async () => {
    const body = Buffer.from(JSON.stringify({ event: 'checkout.completed' }));
    const sig = signPayload(body);

    await expect(
      controller.handleWebhook(
        'wrong-secret',
        undefined,
        sig,
        { rawBody: body } as Request,
        createRes(),
      ),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('rejects webhook when HMAC signature is invalid', async () => {
    const body = Buffer.from(JSON.stringify({ event: 'checkout.completed' }));

    await expect(
      controller.handleWebhook(
        WEBHOOK_SECRET,
        undefined,
        'invalid-base64-sig',
        { rawBody: body } as Request,
        createRes(),
      ),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('completes purchase on transparent.completed (PIX/Boleto via metadata.purchaseId)', async () => {
    const payload = {
      id: 'log_event_1',
      event: 'transparent.completed',
      apiVersion: 2,
      data: {
        transparent: {
          id: 'pix_char_123',
          externalId: null,
          status: 'PAID',
          metadata: { purchaseId: 'purchase-pix-1' },
        },
      },
    };
    const rawBody = Buffer.from(JSON.stringify(payload));
    const sig = signPayload(rawBody);
    const statusMock = jest.fn().mockReturnThis();
    const res = {
      status: statusMock,
      json: jest.fn().mockReturnThis(),
    } as unknown as Response;

    mockPurchaseFindUnique.mockResolvedValue({
      id: 'purchase-pix-1',
      productId: 'prod-1',
      status: PurchaseStatus.PENDING,
      paymentChargeId: 'pix_char_123',
      lastWebhookEventId: null,
    });

    await controller.handleWebhook(
      undefined,
      WEBHOOK_SECRET,
      sig,
      { rawBody } as Request,
      res,
    );

    expect(mockPurchaseUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'purchase-pix-1' },
        data: expect.objectContaining({
          status: PurchaseStatus.COMPLETED,
          lastWebhookEventId: 'log_event_1',
        }) as Record<string, unknown>,
      }),
    );
    expect(mockProductUpdate).toHaveBeenCalledWith({
      where: { id: 'prod-1' },
      data: { isAvailable: false, isReserved: false, isSold: true },
    });
    expect(statusMock).toHaveBeenCalledWith(200);
  });

  it('completes purchase on checkout.completed (CARD via data.checkout.externalId)', async () => {
    const payload = {
      id: 'log_event_2',
      event: 'checkout.completed',
      apiVersion: 2,
      data: {
        checkout: {
          id: 'bill_card_999',
          externalId: 'purchase-card-1',
          status: 'PAID',
        },
      },
    };
    const rawBody = Buffer.from(JSON.stringify(payload));
    const sig = signPayload(rawBody);
    const res = createRes();

    mockPurchaseFindUnique.mockResolvedValue({
      id: 'purchase-card-1',
      productId: 'prod-2',
      status: PurchaseStatus.PENDING,
      paymentChargeId: 'bill_card_999',
      lastWebhookEventId: null,
    });

    await controller.handleWebhook(
      WEBHOOK_SECRET,
      undefined,
      sig,
      { rawBody } as Request,
      res,
    );

    expect(mockPurchaseUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'purchase-card-1' },
        data: expect.objectContaining({
          status: PurchaseStatus.COMPLETED,
        }) as Record<string, unknown>,
      }),
    );
    expect(mockProductUpdate).toHaveBeenCalledWith({
      where: { id: 'prod-2' },
      data: { isAvailable: false, isReserved: false, isSold: true },
    });
  });

  it('handles transparent.refunded on COMPLETED purchase and reopens product', async () => {
    const payload = {
      id: 'log_refund_1',
      event: 'transparent.refunded',
      apiVersion: 2,
      data: {
        transparent: {
          id: 'bole_123',
          externalId: 'purchase-boleto-1',
          status: 'REFUNDED',
        },
      },
    };
    const rawBody = Buffer.from(JSON.stringify(payload));
    const sig = signPayload(rawBody);
    const res = createRes();

    mockPurchaseFindUnique.mockResolvedValue({
      id: 'purchase-boleto-1',
      productId: 'prod-3',
      status: PurchaseStatus.COMPLETED,
      lastWebhookEventId: 'log_paid_1',
    });

    await controller.handleWebhook(
      WEBHOOK_SECRET,
      undefined,
      sig,
      { rawBody } as Request,
      res,
    );

    expect(mockPurchaseUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'purchase-boleto-1' },
        data: expect.objectContaining({
          status: PurchaseStatus.REFUNDED,
          lastWebhookEventId: 'log_refund_1',
        }) as Record<string, unknown>,
      }),
    );
    expect(mockProductUpdate).toHaveBeenCalledWith({
      where: { id: 'prod-3' },
      data: { isAvailable: true, isReserved: false, isSold: false },
    });
  });

  it('ignores duplicate webhook deliveries with same event id', async () => {
    const payload = {
      id: 'log_dup_1',
      event: 'transparent.completed',
      apiVersion: 2,
      data: {
        transparent: {
          id: 'pix_char_dup',
          externalId: 'purchase-dup',
          status: 'PAID',
        },
      },
    };
    const rawBody = Buffer.from(JSON.stringify(payload));
    const sig = signPayload(rawBody);
    const res = createRes();

    mockPurchaseFindUnique.mockResolvedValue({
      id: 'purchase-dup',
      productId: 'prod-dup',
      status: PurchaseStatus.PENDING,
      lastWebhookEventId: 'log_dup_1',
    });

    await controller.handleWebhook(
      WEBHOOK_SECRET,
      undefined,
      sig,
      { rawBody } as Request,
      res,
    );

    expect(mockPurchaseUpdate).not.toHaveBeenCalled();
    expect(mockProductUpdate).not.toHaveBeenCalled();
  });

  it('blocks /simulate in production', async () => {
    const originalEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      await expect(
        controller.simulatePayment('pix_char_123', 'purchase-1'),
      ).rejects.toThrow(NotFoundException);
    } finally {
      process.env.NODE_ENV = originalEnv;
    }
  });
});
