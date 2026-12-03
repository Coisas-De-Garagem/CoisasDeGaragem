import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getErrorMessage } from '../common/error.util';
import { resolveFrontendUrl } from '../common/frontend-url.util';

/** Standard envelope returned by the AbacatePay API v2. */
export interface AbacatePayResponse<T = unknown> {
  data?: T;
  success?: boolean;
  error?: string | null;
  message?: string;
}

export interface TransparentPixResult {
  chargeId: string;
  brCode: string;
  brCodeBase64: string;
  expiresAt?: string;
}

export interface TransparentBoletoResult {
  chargeId: string;
  url: string;
  barCode: string;
  identificationNumber: string;
  brCode?: string;
  brCodeBase64?: string;
  expiresAt?: string;
}

export interface CardCheckoutResult {
  id: string;
  url: string;
}

/** Extracts a readable error message from an AbacatePay response envelope. */
function responseError(result: AbacatePayResponse): string {
  return result.error || result.message || 'Erro desconhecido';
}

/**
 * Sanitizes description strings for AbacatePay transparent charges,
 * which reject emojis and certain special symbols.
 */
export function sanitizeDescription(text: string, maxLength = 140): string {
  const cleaned = text
    .replace(/[^\p{L}\p{N}\s.,\-:/()#]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  const safe = cleaned || 'Compra CoisasDeGaragem';
  return safe.slice(0, maxLength);
}

/** Normalizes CPF/CNPJ to digits only. */
export function normalizeTaxId(taxId?: string | null): string | undefined {
  if (!taxId) return undefined;
  const digits = taxId.replace(/\D/g, '');
  if (digits.length === 11 || digits.length === 14) {
    return digits;
  }
  return undefined;
}

@Injectable()
export class AbacatePayService {
  private readonly logger = new Logger(AbacatePayService.name);
  private readonly apiKey: string;
  private readonly apiUrl: string;

  constructor(private configService: ConfigService) {
    this.apiKey = this.configService.get<string>('ABACATEPAY_API_KEY') || '';
    this.apiUrl = (
      this.configService.get<string>('ABACATEPAY_API_URL') ||
      'https://api.abacatepay.com/v2'
    ).replace(/\/+$/, '');

    if (!this.apiKey) {
      this.logger.warn(
        'ABACATEPAY_API_KEY não configurada. Pagamentos digitais (PIX, Boleto, Cartão) ficarão indisponíveis até a chave ser definida.',
      );
    }
  }

  isConfigured(): boolean {
    return Boolean(this.apiKey);
  }

  private assertConfigured(): void {
    if (!this.apiKey) {
      throw new InternalServerErrorException(
        'Gateway de pagamento AbacatePay não configurado (ABACATEPAY_API_KEY ausente).',
      );
    }
  }

  private authHeaders(withJson = true): Record<string, string> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.apiKey}`,
    };
    if (withJson) {
      headers['Content-Type'] = 'application/json';
    }
    return headers;
  }

  /**
   * Creates a customer in AbacatePay v2 or retrieves/updates existing one.
   * Only email is required by the API.
   */
  async getOrCreateCustomer(buyer: {
    email: string;
    name?: string;
    phone?: string;
    taxId?: string;
  }): Promise<string> {
    this.assertConfigured();
    try {
      this.logger.log(
        `Gerenciando cliente no AbacatePay para o email: ${buyer.email}`,
      );
      const cleanTaxId = normalizeTaxId(buyer.taxId);
      const body: Record<string, unknown> = {
        email: buyer.email,
      };
      if (buyer.name) body.name = buyer.name;
      if (buyer.phone) body.cellphone = buyer.phone;
      if (cleanTaxId) body.taxId = cleanTaxId;

      const response = await fetch(`${this.apiUrl}/customers/create`, {
        method: 'POST',
        headers: this.authHeaders(),
        body: JSON.stringify(body),
      });

      const result = (await response.json()) as AbacatePayResponse<{
        id: string;
      }>;
      if (!response.ok || !result.data?.id) {
        this.logger.error(
          `Erro da API AbacatePay ao criar cliente: ${JSON.stringify(result)}`,
        );
        throw new Error(responseError(result));
      }

      this.logger.log(`Cliente gerenciado com sucesso. ID: ${result.data.id}`);
      return result.data.id;
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      const message = getErrorMessage(error);
      this.logger.error(
        `Falha ao criar/recuperar cliente no AbacatePay: ${message}`,
      );
      throw new InternalServerErrorException(
        `Erro no gateway de pagamento: ${message}`,
      );
    }
  }

  /**
   * Creates a product in AbacatePay v2 (used for hosted Card Checkout).
   */
  async createProduct(params: {
    externalId: string;
    name: string;
    description?: string;
    priceInCents: number;
    currency?: string;
    imageUrl?: string | null;
  }): Promise<string> {
    this.assertConfigured();
    if (params.priceInCents < 100) {
      throw new BadRequestException(
        'O valor mínimo para pagamento online é R$ 1,00.',
      );
    }

    try {
      this.logger.log(
        `Criando produto no AbacatePay: externalId=${params.externalId}`,
      );
      const body: Record<string, unknown> = {
        externalId: params.externalId,
        name: sanitizeDescription(params.name, 100),
        price: params.priceInCents,
        currency: params.currency || 'BRL',
      };
      if (params.description) {
        body.description = sanitizeDescription(params.description, 250);
      }
      if (params.imageUrl && /^https?:\/\//i.test(params.imageUrl)) {
        body.imageUrl = params.imageUrl;
      }

      const response = await fetch(`${this.apiUrl}/products/create`, {
        method: 'POST',
        headers: this.authHeaders(),
        body: JSON.stringify(body),
      });

      const result = (await response.json()) as AbacatePayResponse<{
        id: string;
      }>;
      if (!response.ok || !result.data?.id) {
        this.logger.error(
          `Erro da API AbacatePay ao criar produto: ${JSON.stringify(result)}`,
        );
        throw new Error(responseError(result));
      }

      this.logger.log(
        `Produto criado com sucesso no AbacatePay. ID: ${result.data.id}`,
      );
      return result.data.id;
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      const message = getErrorMessage(error);
      this.logger.error(`Falha ao criar produto no AbacatePay: ${message}`);
      throw new InternalServerErrorException(
        `Erro ao registrar produto no gateway: ${message}`,
      );
    }
  }

  /**
   * Creates a transparent PIX charge (`POST /transparents/create`, method: PIX).
   * AbacatePay requires expiresIn >= 300 seconds and amount >= 100 cents.
   */
  async createTransparentPix(params: {
    purchaseId: string;
    amountInCents: number;
    description: string;
    buyer: { email: string; name: string; phone?: string; taxId?: string };
    expiresInSeconds: number;
  }): Promise<TransparentPixResult> {
    this.assertConfigured();
    if (params.amountInCents < 100) {
      throw new BadRequestException(
        'O valor mínimo para pagamento via PIX é R$ 1,00.',
      );
    }

    // AbacatePay v2 enforces a minimum of 300 seconds (5 minutes) for PIX QR Codes.
    const safeExpiresIn = Math.max(300, Math.round(params.expiresInSeconds));

    try {
      this.logger.log(
        `Criando PIX transparente para a compra: ${params.purchaseId}`,
      );

      const cleanTaxId = normalizeTaxId(params.buyer.taxId);
      // AbacatePay v2 makes `data.customer` optional for PIX, but if sent it requires `taxId` (and `cellphone`).
      const data: Record<string, unknown> = {
        amount: params.amountInCents,
        expiresIn: safeExpiresIn,
        description: sanitizeDescription(params.description),
        externalId: params.purchaseId,
        metadata: {
          purchaseId: params.purchaseId,
          buyerEmail: params.buyer.email,
          buyerName: params.buyer.name,
        },
      };

      if (cleanTaxId && params.buyer.phone) {
        data.customer = {
          name: params.buyer.name,
          email: params.buyer.email,
          cellphone: params.buyer.phone,
          taxId: cleanTaxId,
        };
      }

      const payload = {
        method: 'PIX',
        data,
      };

      const response = await fetch(`${this.apiUrl}/transparents/create`, {
        method: 'POST',
        headers: this.authHeaders(),
        body: JSON.stringify(payload),
      });

      const result = (await response.json()) as AbacatePayResponse<{
        id: string;
        brCode: string;
        brCodeBase64: string;
        expiresAt?: string;
      }>;
      if (!response.ok || !result.data?.id) {
        this.logger.error(
          `Erro da API AbacatePay ao criar PIX transparente: ${JSON.stringify(result)}`,
        );
        throw new Error(responseError(result));
      }

      this.logger.log(
        `PIX transparente criado com sucesso para compra ${params.purchaseId} (chargeId=${result.data.id})`,
      );
      return {
        chargeId: result.data.id,
        brCode: result.data.brCode,
        brCodeBase64: result.data.brCodeBase64,
        expiresAt: result.data.expiresAt,
      };
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      const message = getErrorMessage(error);
      this.logger.error(
        `Falha ao criar PIX transparente no AbacatePay: ${message}`,
      );
      throw new InternalServerErrorException(
        `Erro ao gerar PIX transparente: ${message}`,
      );
    }
  }

  /**
   * Creates a transparent Boleto charge (`POST /transparents/create`, method: BOLETO).
   * AbacatePay requires amount >= 300 cents (R$ 3,00), customer.name and valid customer.taxId (CPF/CNPJ).
   * Returns barcode, digitable line, printable URL and alternative PIX QR Code.
   */
  async createTransparentBoleto(params: {
    purchaseId: string;
    amountInCents: number;
    description: string;
    buyer: { email: string; name: string; phone?: string; taxId?: string };
    dueDate?: string;
  }): Promise<TransparentBoletoResult> {
    this.assertConfigured();
    if (params.amountInCents < 300) {
      throw new BadRequestException(
        'O valor mínimo para pagamento via boleto é R$ 3,00.',
      );
    }

    const cleanTaxId = normalizeTaxId(params.buyer.taxId);
    if (!cleanTaxId) {
      throw new BadRequestException(
        'Informe um CPF ou CNPJ válido para gerar o boleto bancário.',
      );
    }

    try {
      this.logger.log(
        `Criando Boleto transparente para a compra: ${params.purchaseId}`,
      );

      const customer: Record<string, string> = {
        name: params.buyer.name,
        taxId: cleanTaxId,
        email: params.buyer.email,
      };
      if (params.buyer.phone) customer.cellphone = params.buyer.phone;

      const data: Record<string, unknown> = {
        amount: params.amountInCents,
        description: sanitizeDescription(params.description),
        externalId: params.purchaseId,
        customer,
        metadata: {
          purchaseId: params.purchaseId,
        },
      };
      if (params.dueDate) {
        data.dueDate = params.dueDate;
      }

      const payload = {
        method: 'BOLETO',
        data,
      };

      const response = await fetch(`${this.apiUrl}/transparents/create`, {
        method: 'POST',
        headers: this.authHeaders(),
        body: JSON.stringify(payload),
      });

      const result = (await response.json()) as AbacatePayResponse<{
        id: string;
        url: string;
        barCode: string;
        identificationNumber: string;
        brCode?: string;
        brCodeBase64?: string;
        expiresAt?: string;
      }>;
      if (!response.ok || !result.data?.id) {
        this.logger.error(
          `Erro da API AbacatePay ao criar boleto transparente: ${JSON.stringify(result)}`,
        );
        throw new Error(responseError(result));
      }

      this.logger.log(
        `Boleto criado com sucesso para compra ${params.purchaseId} (chargeId=${result.data.id})`,
      );
      return {
        chargeId: result.data.id,
        url: result.data.url,
        barCode: result.data.barCode,
        identificationNumber: result.data.identificationNumber,
        brCode: result.data.brCode,
        brCodeBase64: result.data.brCodeBase64,
        expiresAt: result.data.expiresAt,
      };
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      const message = getErrorMessage(error);
      this.logger.error(
        `Falha ao criar boleto transparente no AbacatePay: ${message}`,
      );
      throw new InternalServerErrorException(
        `Erro ao gerar boleto bancário: ${message}`,
      );
    }
  }

  /**
   * Creates a hosted Credit Card Checkout session (`POST /checkouts/create`).
   * Uses methods: ['CARD'] and automatically calculates maxInstallments (min R$ 10/installment, up to 12x).
   */
  async createCardCheckout(params: {
    customerId: string;
    purchaseId: string;
    productId: string;
    apProductId: string;
    amountInCents: number;
  }): Promise<CardCheckoutResult> {
    this.assertConfigured();
    if (params.amountInCents < 100) {
      throw new BadRequestException(
        'O valor mínimo para pagamento com cartão de crédito é R$ 1,00.',
      );
    }

    try {
      this.logger.log(
        `Criando checkout de cartão de crédito para a compra: ${params.purchaseId}`,
      );
      const frontendUrl = resolveFrontendUrl(
        undefined,
        this.configService.get<string>('FRONTEND_URL'),
      );

      // AbacatePay allows up to 12 installments with minimum R$ 10,00 (1000 cents) per installment.
      const maxInstallments = Math.min(
        12,
        Math.floor(params.amountInCents / 1000),
      );

      const payload: Record<string, unknown> = {
        items: [
          {
            id: params.apProductId,
            quantity: 1,
          },
        ],
        customerId: params.customerId,
        externalId: params.purchaseId,
        methods: ['CARD'],
        returnUrl: `${frontendUrl}/product/${params.productId}`,
        completionUrl: `${frontendUrl}/buyer/purchases?success=true&purchaseId=${params.purchaseId}`,
        metadata: {
          purchaseId: params.purchaseId,
        },
      };

      if (maxInstallments >= 2) {
        payload.card = { maxInstallments };
      }

      const response = await fetch(`${this.apiUrl}/checkouts/create`, {
        method: 'POST',
        headers: this.authHeaders(),
        body: JSON.stringify(payload),
      });

      const result = (await response.json()) as AbacatePayResponse<{
        url: string;
        id: string;
      }>;
      if (!response.ok || !result.data?.id || !result.data?.url) {
        this.logger.error(
          `Erro da API AbacatePay ao criar checkout de cartão: ${JSON.stringify(result)}`,
        );
        throw new Error(responseError(result));
      }

      this.logger.log(
        `Checkout de cartão criado com sucesso. ID=${result.data.id}, URL=${result.data.url}`,
      );
      return {
        url: result.data.url,
        id: result.data.id,
      };
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      const message = getErrorMessage(error);
      this.logger.error(
        `Falha ao criar checkout de cartão no AbacatePay: ${message}`,
      );
      throw new InternalServerErrorException(
        `Erro ao gerar link de pagamento com cartão: ${message}`,
      );
    }
  }

  /**
   * Checks the status of a transparent PIX charge (`GET /transparents/check`).
   */
  async checkTransparentPix(
    chargeId: string,
  ): Promise<{ id: string; status: string; expiresAt?: string } | null> {
    if (!this.apiKey || !chargeId) return null;
    try {
      const response = await fetch(
        `${this.apiUrl}/transparents/check?id=${encodeURIComponent(chargeId)}`,
        {
          method: 'GET',
          headers: this.authHeaders(false),
        },
      );
      if (!response.ok) return null;
      const result = (await response.json()) as AbacatePayResponse<{
        id: string;
        status: string;
        expiresAt?: string;
      }>;
      return result.data ?? null;
    } catch {
      return null;
    }
  }

  /**
   * Retrieves a hosted checkout by ID (`GET /checkouts/get`).
   */
  async getCheckout(
    checkoutId: string,
  ): Promise<{ id: string; status: string; url?: string } | null> {
    if (!this.apiKey || !checkoutId) return null;
    try {
      const response = await fetch(
        `${this.apiUrl}/checkouts/get?id=${encodeURIComponent(checkoutId)}`,
        {
          method: 'GET',
          headers: this.authHeaders(false),
        },
      );
      if (!response.ok) return null;
      const result = (await response.json()) as AbacatePayResponse<{
        id: string;
        status: string;
        url?: string;
      }>;
      return result.data ?? null;
    } catch {
      return null;
    }
  }

  /**
   * Deletes a pending hosted checkout (`POST /checkouts/delete`). Best-effort.
   */
  async deleteCheckout(checkoutId: string): Promise<void> {
    if (!this.apiKey || !checkoutId) return;
    try {
      await fetch(`${this.apiUrl}/checkouts/delete`, {
        method: 'POST',
        headers: this.authHeaders(),
        body: JSON.stringify({ id: checkoutId }),
      });
    } catch (error) {
      this.logger.warn(
        `Não foi possível excluir checkout pendente ${checkoutId}: ${getErrorMessage(error)}`,
      );
    }
  }

  /**
   * Simulates payment for a transparent PIX charge (AbacatePay Dev Mode only).
   */
  async simulateTransparentPix(
    chargeId: string,
  ): Promise<AbacatePayResponse<unknown>> {
    this.assertConfigured();
    try {
      this.logger.log(
        `Simulando pagamento no AbacatePay para cobrança: ${chargeId}`,
      );
      const response = await fetch(
        `${this.apiUrl}/transparents/simulate-payment?id=${encodeURIComponent(chargeId)}`,
        {
          method: 'POST',
          headers: this.authHeaders(false),
        },
      );

      const result = (await response.json()) as AbacatePayResponse;
      if (!response.ok) {
        this.logger.error(
          `Erro da API AbacatePay ao simular pagamento: ${JSON.stringify(result)}`,
        );
        throw new Error(responseError(result));
      }

      this.logger.log(
        `Simulação de pagamento enviada com sucesso para cobrança ${chargeId}`,
      );
      return result;
    } catch (error) {
      const message = getErrorMessage(error);
      this.logger.error(`Falha ao simular pagamento no AbacatePay: ${message}`);
      throw new InternalServerErrorException(
        `Erro ao simular pagamento: ${message}`,
      );
    }
  }
}
