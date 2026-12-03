import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faBarcode,
  faCheck,
  faCircleCheck,
  faClock,
  faCopy,
  faCreditCard,
  faMoneyBillWave,
  faQrcode,
  faArrowUpRightFromSquare,
  faRightToBracket,
} from '@fortawesome/free-solid-svg-icons';
import { api } from '@/services/api';
import { Button } from '@/components/common/Button';
import { Alert } from '@/components/common/Alert';
import { Spinner } from '@/components/common/Spinner';
import { Input } from '@/components/common/Input';
import { useAuthStore } from '@/store/authStore';
import { useUIStore } from '@/store/uiStore';
import { formatTaxIdInput, isValidTaxId } from '@/utils/validators';
import type { CreatePurchaseResponse, PaymentMethod, Product } from '@/types';

const currency = (value: number | string, curr = 'BRL') =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: curr }).format(Number(value));

function formatCountdown(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

interface PurchaseCheckoutFlowProps {
  product: Product;
  onProductStatusUpdated?: (updates: Partial<Product>) => void;
  onSuccess?: () => void;
  onClose?: () => void;
}

interface ActiveCheckout {
  purchaseId: string;
  paymentMethod: 'PIX' | 'BOLETO' | 'CARD';
  qrCode?: string | null;
  pixKey?: string | null;
  chargeId?: string | null;
  paymentUrl?: string | null;
  boletoBarcode?: string | null;
  boletoDigitableLine?: string | null;
  paymentExpiresAt?: string | null;
  expiresInSeconds?: number | null;
}

const PAYMENT_OPTIONS: Array<{
  value: PaymentMethod;
  label: string;
  description: string;
  icon: typeof faQrcode;
}> = [
  {
    value: 'pix',
    label: 'PIX',
    description: 'Instantâneo via QR Code ou Copia e Cola',
    icon: faQrcode,
  },
  {
    value: 'boleto',
    label: 'Boleto Bancário',
    description: 'Linha digitável, PDF e PIX alternativo',
    icon: faBarcode,
  },
  {
    value: 'card',
    label: 'Cartão de Crédito',
    description: 'Checkout seguro AbacatePay (parcelamento disponível)',
    icon: faCreditCard,
  },
  {
    value: 'cash',
    label: 'Dinheiro (no evento)',
    description: 'Reserve agora e pague presencialmente ao vendedor',
    icon: faMoneyBillWave,
  },
];

export function PurchaseCheckoutFlow({
  product,
  onProductStatusUpdated,
  onSuccess,
  onClose,
}: PurchaseCheckoutFlowProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, updateUser } = useAuthStore();
  const { addNotification } = useUIStore();

  const priceNum = Number(product.price);
  const boletoEligible = priceNum >= 3;
  const maxInstallments = Math.min(12, Math.floor(priceNum / 10));

  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('pix');
  const [taxId, setTaxId] = useState<string>(() =>
    user?.taxId ? formatTaxIdInput(user.taxId) : '',
  );
  const [taxIdError, setTaxIdError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [authExpired, setAuthExpired] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const [activeCheckout, setActiveCheckout] = useState<ActiveCheckout | null>(null);
  const [cashSuccess, setCashSuccess] = useState(false);
  const [digitalSuccess, setDigitalSuccess] = useState(false);
  const [timeLeft, setTimeLeft] = useState<number>(0);
  const [iframeLoading, setIframeLoading] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [isSimulating, setIsSimulating] = useState(false);

  const redirectParam = encodeURIComponent(`${location.pathname}${location.search}`);

  const copyText = (value: string, field: string) => {
    navigator.clipboard.writeText(value);
    setCopiedField(field);
    setTimeout(() => setCopiedField((curr) => (curr === field ? null : curr)), 2000);
  };

  // Countdown + status polling while a digital checkout (PIX, CARD, BOLETO) is active
  useEffect(() => {
    if (!activeCheckout) return;

    const shouldCountdown =
      activeCheckout.paymentMethod === 'PIX' || activeCheckout.paymentMethod === 'CARD';

    const timer = shouldCountdown
      ? setInterval(() => {
          setTimeLeft((prev) => {
            if (prev <= 1) {
              if (timer !== null) clearInterval(timer);
              setActiveCheckout(null);
              setErrorMsg(
                'O tempo limite para pagamento expirou e o produto voltou a ficar disponível.',
              );
              onProductStatusUpdated?.({ isAvailable: true, isReserved: false, isSold: false });
              return 0;
            }
            return prev - 1;
          });
        }, 1000)
      : null;

    let subscribed = true;
    const pollInterval = setInterval(async () => {
      try {
        const res = await api.getPurchase(activeCheckout.purchaseId);
        if (!subscribed || !res.success || !res.data) return;

        const status = String(res.data.status || '').toUpperCase();
        if (status === 'COMPLETED' || status === 'APPROVED') {
          if (timer !== null) clearInterval(timer);
          clearInterval(pollInterval);
          setActiveCheckout(null);
          setDigitalSuccess(true);
          onProductStatusUpdated?.({ isAvailable: false, isReserved: false, isSold: true });
          onSuccess?.();
          addNotification({
            id: Date.now().toString(),
            type: 'success',
            title: 'Pagamento confirmado!',
            message: `Sua compra de "${product.name}" foi concluída com sucesso.`,
            createdAt: new Date().toISOString(),
            userId: '',
            isRead: false,
          });
        } else if (status === 'CANCELLED' || status === 'REFUNDED') {
          if (timer !== null) clearInterval(timer);
          clearInterval(pollInterval);
          setActiveCheckout(null);
          setErrorMsg('A cobrança foi cancelada ou expirou.');
          onProductStatusUpdated?.({ isAvailable: true, isReserved: false, isSold: false });
        }
      } catch {
        // Non-blocking poll error
      }
    }, 2500);

    return () => {
      subscribed = false;
      if (timer !== null) clearInterval(timer);
      clearInterval(pollInterval);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCheckout]);

  const handleConfirmPurchase = async () => {
    setErrorMsg('');
    setTaxIdError('');
    setAuthExpired(false);

    if (paymentMethod === 'boleto') {
      if (!boletoEligible) {
        setErrorMsg('O valor mínimo para pagamento via boleto bancário é R$ 3,00.');
        return;
      }
      if (!isValidTaxId(taxId)) {
        setTaxIdError('Informe um CPF (11 dígitos) ou CNPJ (14 dígitos) válido.');
        return;
      }
    }

    setIsSubmitting(true);
    try {
      const result = await api.createPurchase({
        productId: product.id,
        qrCode: product.qrCode,
        paymentMethod,
        taxId: paymentMethod === 'boleto' ? taxId.replace(/\D/g, '') : undefined,
      });

      if (!result.success) {
        const rawMsg = result.error?.message || '';
        const code = String(result.error?.code || '');
        if (code === '401' || rawMsg.toLowerCase().includes('unauthorized')) {
          setAuthExpired(true);
          return;
        }
        if (code === '409' || rawMsg.toLowerCase().includes('reservado') || rawMsg.toLowerCase().includes('vendido')) {
          onProductStatusUpdated?.({ isAvailable: false, isReserved: true });
        }
        setErrorMsg(rawMsg || 'Não foi possível concluir o arremate. Tente novamente.');
        return;
      }

      const data: CreatePurchaseResponse = result.data;

      if (paymentMethod === 'boleto' && taxId && !user?.taxId) {
        updateUser({ taxId: taxId.replace(/\D/g, '') });
      }

      if (paymentMethod === 'cash') {
        setCashSuccess(true);
        onProductStatusUpdated?.({ isAvailable: false, isReserved: true, isSold: false });
        onSuccess?.();
        addNotification({
          id: Date.now().toString(),
          type: 'success',
          title: 'Item reservado!',
          message: 'Procure o vendedor no evento para pagar em dinheiro e retirar o produto.',
          createdAt: new Date().toISOString(),
          userId: '',
          isRead: false,
        });
        return;
      }

      onProductStatusUpdated?.({ isAvailable: false, isReserved: true, isSold: false });

      if (paymentMethod === 'card') {
        setIframeLoading(true);
      }

      const methodUpper = paymentMethod.toUpperCase() as 'PIX' | 'BOLETO' | 'CARD';
      setActiveCheckout({
        purchaseId: data.id,
        paymentMethod: methodUpper,
        qrCode: data.qrCode ?? data.pixQrCode,
        pixKey: data.pixKey ?? data.pixCode,
        chargeId: data.chargeId ?? data.paymentChargeId,
        paymentUrl: data.paymentUrl,
        boletoBarcode: data.boletoBarcode,
        boletoDigitableLine: data.boletoDigitableLine,
        paymentExpiresAt: data.paymentExpiresAt,
        expiresInSeconds: data.expiresInSeconds,
      });
      if (data.expiresInSeconds && (methodUpper === 'PIX' || methodUpper === 'CARD')) {
        setTimeLeft(data.expiresInSeconds);
      }
    } catch {
      setErrorMsg('Erro inesperado de conexão ao iniciar o pagamento.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSimulatePayment = async () => {
    if (!activeCheckout?.chargeId) return;
    setIsSimulating(true);
    try {
      const res = await api.simulatePayment(activeCheckout.chargeId, activeCheckout.purchaseId);
      if (res.success) {
        addNotification({
          id: Date.now().toString(),
          type: 'success',
          title: 'Simulação enviada',
          message: 'Aguardando confirmação automática...',
          createdAt: new Date().toISOString(),
          userId: '',
          isRead: false,
        });
      } else {
        setErrorMsg(res.error?.message || 'Falha ao simular pagamento.');
      }
    } finally {
      setIsSimulating(false);
    }
  };

  // 1. Expired session prompt
  if (authExpired) {
    return (
      <div className="space-y-4 text-center py-2">
        <Alert variant="warning" title="Sessão necessária para arrematar">
          Sua sessão expirou ou você ainda não entrou na sua conta. Faça login para finalizar o
          arremate deste produto.
        </Alert>
        <div className="flex flex-col sm:flex-row gap-2">
          <Button
            variant="primary"
            fullWidth
            leftIcon={<FontAwesomeIcon icon={faRightToBracket} />}
            onClick={() => navigate(`/auth/login?redirect=${redirectParam}`)}
          >
            Entrar na conta
          </Button>
          <Button
            variant="outline"
            fullWidth
            onClick={() => navigate(`/auth/register?redirect=${redirectParam}`)}
          >
            Criar conta
          </Button>
        </div>
      </div>
    );
  }

  // 2. Digital Payment Confirmed
  if (digitalSuccess) {
    return (
      <div className="text-center py-4 space-y-4">
        <span className="inline-flex items-center justify-center w-14 h-14 rounded-full bg-success/15 text-success [&_svg]:w-7 [&_svg]:h-7">
          <FontAwesomeIcon icon={faCircleCheck} />
        </span>
        <div>
          <h3 className="text-lg font-bold text-text-main">Pagamento confirmado!</h3>
          <p className="text-sm text-text-muted mt-1">
            Você arrematou <strong>{product.name}</strong> com sucesso.
          </p>
        </div>
        <div className="flex flex-col sm:flex-row gap-2 pt-2">
          <Button variant="primary" fullWidth onClick={() => navigate('/buyer/purchases')}>
            Ver minhas compras
          </Button>
          {onClose && (
            <Button variant="outline" fullWidth onClick={onClose}>
              Fechar
            </Button>
          )}
        </div>
      </div>
    );
  }

  // 3. Cash Reservation Confirmed
  if (cashSuccess) {
    return (
      <div className="text-center py-2 space-y-4">
        <span className="inline-flex items-center justify-center w-14 h-14 rounded-full bg-success/15 text-success [&_svg]:w-7 [&_svg]:h-7">
          <FontAwesomeIcon icon={faCircleCheck} />
        </span>
        <div>
          <h3 className="text-lg font-bold text-text-main">Item reservado!</h3>
          <p className="text-sm text-text-muted mt-1">
            <strong>{product.name}</strong> está reservado exclusivamente para você.
          </p>
        </div>

        <div className="bg-surface-sunken/70 p-4 rounded-lg text-left">
          <h4 className="font-semibold text-text-main mb-2 text-sm">
            Próximos passos (Pagamento em dinheiro)
          </h4>
          <ol className="space-y-1.5 text-sm text-text-muted list-decimal list-inside">
            <li>Procure o vendedor no local do garage sale</li>
            <li>Informe seu nome ({user?.name}) e que arrematou pelo site</li>
            <li>Pague {currency(product.price, product.currency)} em dinheiro e retire o item</li>
            <li>O vendedor confirmará o recebimento no painel dele</li>
          </ol>
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <Button variant="primary" fullWidth onClick={() => navigate('/buyer/purchases')}>
            Ver minhas compras
          </Button>
          {onClose && (
            <Button variant="outline" fullWidth onClick={onClose}>
              Entendido
            </Button>
          )}
        </div>
      </div>
    );
  }

  // 4. Active AbacatePay Checkout (PIX / BOLETO / CARD)
  if (activeCheckout) {
    return (
      <div className="space-y-4">
        {/* Header summary */}
        <div className="bg-surface-sunken/60 rounded-lg p-3.5 flex justify-between items-center gap-3">
          <div className="min-w-0">
            <h4 className="font-semibold text-text-main text-sm truncate">{product.name}</h4>
            <p className="text-xs text-text-muted">
              {activeCheckout.paymentMethod === 'PIX'
                ? 'Pagamento via PIX (AbacatePay)'
                : activeCheckout.paymentMethod === 'BOLETO'
                  ? 'Boleto Bancário (AbacatePay)'
                  : 'Cartão de Crédito (AbacatePay)'}
            </p>
          </div>
          <div className="text-right flex-shrink-0">
            <div className="text-base font-bold text-text-main">
              {currency(product.price, product.currency)}
            </div>
            {(activeCheckout.paymentMethod === 'PIX' ||
              activeCheckout.paymentMethod === 'CARD') &&
              timeLeft > 0 && (
                <div className="inline-flex items-center gap-1 text-xs font-mono font-semibold text-warning mt-0.5">
                  <FontAwesomeIcon icon={faClock} className="w-3 h-3" />
                  {formatCountdown(timeLeft)}
                </div>
              )}
          </div>
        </div>

        {errorMsg && <Alert variant="error">{errorMsg}</Alert>}

        {/* PIX */}
        {activeCheckout.paymentMethod === 'PIX' && (
          <div className="space-y-4">
            <div className="flex flex-col items-center p-4 bg-surface border border-border rounded-lg">
              {activeCheckout.qrCode ? (
                <div className="w-48 h-48 bg-white rounded-lg flex items-center justify-center p-2 border border-border shadow-sm">
                  <img
                    src={activeCheckout.qrCode}
                    alt="PIX QR Code"
                    className="w-full h-full object-contain"
                  />
                </div>
              ) : (
                <div className="w-48 h-48 bg-surface-sunken rounded-lg flex items-center justify-center text-primary">
                  <Spinner size="lg" />
                </div>
              )}
              <p className="text-sm font-medium text-text-main mt-3 text-center">
                Escaneie o QR Code com o app do seu banco
              </p>
              <p className="text-xs text-text-muted mt-1">
                Aguardando confirmação automática do pagamento...
              </p>
            </div>

            {activeCheckout.pixKey && (
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-text-muted uppercase tracking-wider">
                  Código PIX Copia e Cola
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    readOnly
                    value={activeCheckout.pixKey}
                    className="flex-1 bg-surface border border-border-strong rounded-lg px-3 py-2 text-sm font-mono text-text-muted truncate"
                  />
                  <Button
                    variant={copiedField === 'pix' ? 'success' : 'outline'}
                    onClick={() => copyText(activeCheckout.pixKey!, 'pix')}
                    leftIcon={
                      <FontAwesomeIcon icon={copiedField === 'pix' ? faCheck : faCopy} />
                    }
                  >
                    {copiedField === 'pix' ? 'Copiado' : 'Copiar'}
                  </Button>
                </div>
              </div>
            )}

            {import.meta.env.DEV &&
              String(user?.role || '').toUpperCase() === 'ADMIN' &&
              activeCheckout.chargeId && (
              <div className="pt-3 border-t border-dashed border-border">
                <Button
                  variant="accent"
                  fullWidth
                  onClick={handleSimulatePayment}
                  isLoading={isSimulating}
                  leftIcon={<FontAwesomeIcon icon={faCheck} />}
                >
                  Simular pagamento PIX (dev/admin)
                </Button>
              </div>
            )}
          </div>
        )}

        {/* BOLETO */}
        {activeCheckout.paymentMethod === 'BOLETO' && (
          <div className="space-y-4">
            <Alert variant="info" title="Boleto gerado com sucesso!">
              O item está reservado enquanto o boleto estiver dentro do vencimento
              {activeCheckout.paymentExpiresAt
                ? ` (${new Date(activeCheckout.paymentExpiresAt).toLocaleDateString('pt-BR')})`
                : ''}
              . Você também pode pagar instantaneamente usando o PIX alternativo abaixo.
            </Alert>

            {activeCheckout.boletoDigitableLine && (
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-text-muted uppercase tracking-wider">
                  Linha Digitável do Boleto
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    readOnly
                    value={activeCheckout.boletoDigitableLine}
                    className="flex-1 bg-surface border border-border-strong rounded-lg px-3 py-2 text-xs sm:text-sm font-mono text-text-main truncate"
                  />
                  <Button
                    variant={copiedField === 'boleto' ? 'success' : 'outline'}
                    onClick={() => copyText(activeCheckout.boletoDigitableLine!, 'boleto')}
                    leftIcon={
                      <FontAwesomeIcon icon={copiedField === 'boleto' ? faCheck : faCopy} />
                    }
                  >
                    {copiedField === 'boleto' ? 'Copiado' : 'Copiar'}
                  </Button>
                </div>
              </div>
            )}

            {activeCheckout.paymentUrl && (
              <a
                href={activeCheckout.paymentUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="block"
              >
                <Button
                  type="button"
                  variant="primary"
                  fullWidth
                  leftIcon={<FontAwesomeIcon icon={faArrowUpRightFromSquare} />}
                >
                  Abrir / Imprimir Boleto
                </Button>
              </a>
            )}

            {/* Alternative PIX included in AbacatePay Boleto */}
            {(activeCheckout.qrCode || activeCheckout.pixKey) && (
              <div className="pt-3 border-t border-border space-y-3">
                <p className="text-xs font-semibold text-text-muted uppercase tracking-wider text-center">
                  Ou pague na hora com o PIX do boleto
                </p>
                {activeCheckout.qrCode && (
                  <div className="flex justify-center">
                    <div className="w-40 h-40 bg-white rounded-lg p-2 border border-border shadow-sm">
                      <img
                        src={activeCheckout.qrCode}
                        alt="PIX do Boleto"
                        className="w-full h-full object-contain"
                      />
                    </div>
                  </div>
                )}
                {activeCheckout.pixKey && (
                  <div className="flex gap-2">
                    <input
                      type="text"
                      readOnly
                      value={activeCheckout.pixKey}
                      className="flex-1 bg-surface border border-border-strong rounded-lg px-3 py-2 text-xs font-mono text-text-muted truncate"
                    />
                    <Button
                      variant={copiedField === 'boleto-pix' ? 'success' : 'outline'}
                      size="sm"
                      onClick={() => copyText(activeCheckout.pixKey!, 'boleto-pix')}
                      leftIcon={
                        <FontAwesomeIcon
                          icon={copiedField === 'boleto-pix' ? faCheck : faCopy}
                        />
                      }
                    >
                      {copiedField === 'boleto-pix' ? 'Copiado' : 'Copiar PIX'}
                    </Button>
                  </div>
                )}
              </div>
            )}

            <Button
              variant="outline"
              fullWidth
              onClick={() => navigate('/buyer/purchases')}
            >
              Acompanhar em Minhas Compras
            </Button>
          </div>
        )}

        {/* CARTÃO DE CRÉDITO */}
        {activeCheckout.paymentMethod === 'CARD' && (
          <div className="space-y-3">
            {activeCheckout.paymentUrl && (
              <a
                href={activeCheckout.paymentUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="block"
              >
                <Button
                  type="button"
                  variant="primary"
                  fullWidth
                  leftIcon={<FontAwesomeIcon icon={faArrowUpRightFromSquare} />}
                >
                  Pagar com Cartão no AbacatePay
                </Button>
              </a>
            )}
            <div className="bg-surface-sunken rounded-lg overflow-hidden border border-border h-[420px] relative flex items-center justify-center">
              {iframeLoading && (
                <div className="absolute inset-0 flex flex-col items-center justify-center bg-surface-sunken z-10 text-primary">
                  <Spinner size="lg" />
                  <span className="text-sm text-text-muted mt-2">
                    Carregando checkout seguro...
                  </span>
                </div>
              )}
              {activeCheckout.paymentUrl && (
                <iframe
                  src={activeCheckout.paymentUrl}
                  className="w-full h-full border-none"
                  title="Pagamento Cartão de Crédito"
                  allow="payment"
                  onLoad={() => setIframeLoading(false)}
                />
              )}
            </div>
            <p className="text-xs text-text-muted text-center">
              Se o banco solicitar verificação 3DS ou o iframe não carregar no celular, clique no
              botão acima para abrir em nova aba.
            </p>
          </div>
        )}
      </div>
    );
  }

  // 5. Initial Selection Screen (4 methods ONLY: PIX, BOLETO, CARD, CASH)
  return (
    <div className="space-y-4">
      <div className="bg-surface-sunken/60 rounded-lg p-3.5 flex justify-between items-center gap-3">
        <div className="min-w-0">
          <p className="font-semibold text-text-main text-sm truncate">{product.name}</p>
          <p className="text-xs text-text-muted">Escolha como deseja pagar</p>
        </div>
        <span className="text-base font-bold text-primary flex-shrink-0">
          {currency(product.price, product.currency)}
        </span>
      </div>

      {errorMsg && <Alert variant="error">{errorMsg}</Alert>}

      <div className="grid grid-cols-1 gap-2.5" role="radiogroup" aria-label="Forma de pagamento">
        {PAYMENT_OPTIONS.map((option) => {
          const disabled = option.value === 'boleto' && !boletoEligible;
          const selected = paymentMethod === option.value;
          const extraDesc =
            option.value === 'card' && maxInstallments >= 2
              ? `Em até ${maxInstallments}x no cartão (AbacatePay)`
              : option.value === 'boleto' && !boletoEligible
                ? 'Disponível apenas para itens a partir de R$ 3,00'
                : option.description;

          return (
            <button
              key={option.value}
              type="button"
              disabled={disabled}
              onClick={() => {
                setPaymentMethod(option.value);
                setErrorMsg('');
                setTaxIdError('');
              }}
              className={`w-full flex items-center gap-3 p-3.5 rounded-xl border text-left transition-all ${
                disabled
                  ? 'opacity-50 cursor-not-allowed border-border bg-surface-sunken/40'
                  : selected
                    ? 'border-primary bg-primary/10 ring-1 ring-primary'
                    : 'border-border bg-surface hover:bg-surface-hover cursor-pointer'
              }`}
            >
              <span
                className={`flex-shrink-0 w-10 h-10 rounded-lg flex items-center justify-center ${
                  selected ? 'bg-primary text-white' : 'bg-surface-sunken text-text-muted'
                }`}
              >
                <FontAwesomeIcon icon={option.icon} className="w-4 h-4" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-text-main">{option.label}</p>
                <p className="text-xs text-text-muted">{extraDesc}</p>
              </div>
              <span
                className={`w-4 h-4 rounded-full border-2 flex-shrink-0 ${
                  selected ? 'border-primary bg-primary' : 'border-border-strong'
                }`}
              />
            </button>
          );
        })}
      </div>

      {/* CPF/CNPJ required for AbacatePay Boleto */}
      {paymentMethod === 'boleto' && boletoEligible && (
        <div className="pt-1">
          <Input
            label="CPF ou CNPJ do pagador (obrigatório para boleto)"
            placeholder="000.000.000-00"
            value={taxId}
            onChange={(e) => {
              setTaxId(formatTaxIdInput(e.target.value));
              setTaxIdError('');
            }}
            error={taxIdError}
            inputMode="numeric"
          />
        </div>
      )}

      {/* Cash explanation */}
      {paymentMethod === 'cash' && (
        <Alert variant="info">
          Ao confirmar, este produto ficará reservado exclusivamente para você. Procure o vendedor
          no evento para pagar em dinheiro e retirar o item.
        </Alert>
      )}

      <div className="flex flex-col sm:flex-row gap-2 pt-2">
        {onClose && (
          <Button variant="ghost" onClick={onClose} className="sm:w-auto">
            Cancelar
          </Button>
        )}
        <Button
          variant="primary"
          size="lg"
          fullWidth
          onClick={handleConfirmPurchase}
          isLoading={isSubmitting}
        >
          {paymentMethod === 'cash'
            ? 'Confirmar reserva (Dinheiro)'
            : paymentMethod === 'pix'
              ? 'Gerar QR Code PIX'
              : paymentMethod === 'boleto'
                ? 'Gerar Boleto Bancário'
                : 'Continuar para Cartão de Crédito'}
        </Button>
      </div>
    </div>
  );
}
