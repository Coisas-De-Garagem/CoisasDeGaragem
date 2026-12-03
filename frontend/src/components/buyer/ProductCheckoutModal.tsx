import { useEffect, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faQrcode,
  faStore,
  faCircleCheck,
  faCreditCard,
  faClock,
  faCopy,
  faCheck,
  faBagShopping,
} from '@fortawesome/free-solid-svg-icons';
import { Modal } from '@/components/common/Modal';
import { Button } from '@/components/common/Button';
import { Badge } from '@/components/common/Badge';
import { Select } from '@/components/common/Select';
import { Alert } from '@/components/common/Alert';
import { Spinner } from '@/components/common/Spinner';
import { ProductImageGallery } from '@/components/common/ProductImageGallery';
import type { Product, PaymentMethod } from '@/types';
import { api } from '@/services/api';
import { useUIStore } from '@/store/uiStore';
import { formatProductCondition, getConditionVariant } from '@/utils/formatters';

interface CheckoutData {
  purchaseId: string;
  paymentMethod: string;
  qrCode?: string;
  pixKey?: string;
  chargeId?: string;
  paymentUrl?: string;
  expiresInSeconds: number;
  price: number;
  currency: string;
  productName: string;
}

export interface ProductCheckoutModalProps {
  isOpen: boolean;
  product: Product | null;
  sellerName?: string;
  canPurchase?: boolean;
  onClose: () => void;
  onPurchaseComplete?: () => void;
  onCheckoutExpired?: () => void;
}

const currency = (value: number, curr = 'BRL') =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: curr }).format(value);

const paymentOptions = [
  { value: 'pix', label: 'PIX (Instantâneo)' },
  { value: 'card', label: 'Cartão de Crédito / Débito' },
  { value: 'cash', label: 'Dinheiro (No local)' },
  { value: 'other', label: 'Outro' },
];

export function ProductCheckoutModal({
  isOpen,
  product,
  sellerName,
  canPurchase = true,
  onClose,
  onPurchaseComplete,
  onCheckoutExpired,
}: ProductCheckoutModalProps) {
  const [isBuying, setIsBuying] = useState(false);
  const [purchaseSuccess, setPurchaseSuccess] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('pix');
  const [checkoutData, setCheckoutData] = useState<CheckoutData | null>(null);
  const [timeLeft, setTimeLeft] = useState<number>(0);
  const [copied, setCopied] = useState<boolean>(false);
  const [iframeLoading, setIframeLoading] = useState(true);
  const [isSimulating, setIsSimulating] = useState(false);

  const { addNotification } = useUIStore();

  const onPurchaseCompleteRef = useRef(onPurchaseComplete);
  const onCheckoutExpiredRef = useRef(onCheckoutExpired);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onPurchaseCompleteRef.current = onPurchaseComplete;
    onCheckoutExpiredRef.current = onCheckoutExpired;
    onCloseRef.current = onClose;
  }, [onPurchaseComplete, onCheckoutExpired, onClose]);

  const resetInternalState = () => {
    setCheckoutData(null);
    setPurchaseSuccess(false);
    setTimeLeft(0);
    setCopied(false);
    setIframeLoading(true);
    setIsBuying(false);
    setIsSimulating(false);
    setPaymentMethod('pix');
  };

  const handleClose = () => {
    resetInternalState();
    onClose();
  };

  // Poll de status + countdown quando o checkout digital (PIX/CARD) está ativo.
  useEffect(() => {
    if (!isOpen || !checkoutData) return;

    let isSubscribed = true;

    const triggerTimeout = () => {
      if (!isSubscribed) return;
      isSubscribed = false;
      setCheckoutData(null);
      setPurchaseSuccess(false);
      setTimeLeft(0);
      addNotification({
        id: Date.now().toString(),
        type: 'error',
        title: 'Tempo expirado',
        message: 'O tempo limite para pagamento expirou e o produto está disponível novamente.',
        createdAt: new Date().toISOString(),
        userId: '',
        isRead: false,
      });
      onCheckoutExpiredRef.current?.();
      onCloseRef.current();
    };

    const timer = window.setInterval(() => {
      setTimeLeft((prev) => {
        if (prev <= 1) {
          window.clearInterval(timer);
          window.clearInterval(pollInterval);
          triggerTimeout();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    const pollInterval = window.setInterval(async () => {
      try {
        const result = await api.getPurchase(checkoutData.purchaseId);
        if (!isSubscribed) return;
        if (result.success && result.data) {
          const status = String(result.data.status).toUpperCase();
          if (status === 'COMPLETED' || status === 'APPROVED') {
            isSubscribed = false;
            window.clearInterval(timer);
            window.clearInterval(pollInterval);
            setCheckoutData(null);
            setPurchaseSuccess(true);
            addNotification({
              id: Date.now().toString(),
              type: 'success',
              title: 'Sucesso',
              message: 'Pagamento confirmado! Compra realizada com sucesso.',
              createdAt: new Date().toISOString(),
              userId: '',
              isRead: false,
            });
            onPurchaseCompleteRef.current?.();
          } else if (status === 'CANCELLED' || status === 'FAILED') {
            window.clearInterval(timer);
            window.clearInterval(pollInterval);
            triggerTimeout();
          }
        }
      } catch (err) {
        console.error('Error polling purchase status:', err);
      }
    }, 2000);

    return () => {
      isSubscribed = false;
      window.clearInterval(timer);
      window.clearInterval(pollInterval);
    };
  }, [isOpen, checkoutData, addNotification]);

  const handleBuy = async () => {
    if (!product || !canPurchase) return;
    setIsBuying(true);
    try {
      const result = await api.createPurchase({
        productId: product.id,
        qrCode: product.qrCode,
        paymentMethod,
      });

      if (result.success) {
        if (paymentMethod === 'pix' || paymentMethod === 'card') {
          if (paymentMethod === 'card') setIframeLoading(true);
          const expiresInSeconds = result.data.expiresInSeconds || 300;
          setCheckoutData({
            purchaseId: result.data.id,
            paymentMethod: paymentMethod.toUpperCase(),
            qrCode: result.data.qrCode,
            pixKey: result.data.pixKey,
            chargeId: result.data.chargeId,
            paymentUrl: result.data.paymentUrl,
            expiresInSeconds,
            price: product.price,
            currency: product.currency,
            productName: product.name,
          });
          setTimeLeft(expiresInSeconds);
          return;
        }
        setPurchaseSuccess(true);
        addNotification({
          id: Date.now().toString(),
          type: 'success',
          title: 'Sucesso',
          message: 'Compra realizada com sucesso!',
          createdAt: new Date().toISOString(),
          userId: '',
          isRead: false,
        });
        onPurchaseComplete?.();
      } else {
        const errorMsg = result.error?.message || '';
        let translatedMsg = errorMsg;
        if (errorMsg.includes('paymentMethod')) translatedMsg = 'Método de pagamento inválido ou faltando.';
        else if (errorMsg.toLowerCase().includes('product not found')) translatedMsg = 'Produto não encontrado.';
        else if (errorMsg.toLowerCase().includes('not available')) translatedMsg = 'Este produto não está mais disponível.';
        else if (errorMsg.toLowerCase().includes('own product')) translatedMsg = 'Você não pode comprar seu próprio produto.';

        addNotification({
          id: Date.now().toString(),
          type: 'error',
          title: 'Atenção',
          message: translatedMsg || 'Erro ao realizar a compra.',
          createdAt: new Date().toISOString(),
          userId: '',
          isRead: false,
        });
      }
    } catch {
      addNotification({
        id: Date.now().toString(),
        type: 'error',
        title: 'Erro',
        message: 'Ocorreu um erro inesperado ao realizar a compra.',
        createdAt: new Date().toISOString(),
        userId: '',
        isRead: false,
      });
    } finally {
      setIsBuying(false);
    }
  };

  const handleSimulatePayment = async () => {
    if (!import.meta.env.DEV || !checkoutData?.chargeId) return;
    setIsSimulating(true);
    try {
      const result = await api.simulatePayment(checkoutData.chargeId, checkoutData.purchaseId);
      if (result.success) {
        addNotification({
          id: Date.now().toString(),
          type: 'success',
          title: 'Simulação enviada',
          message: 'Simulação de pagamento enviada! Aguarde a confirmação.',
          createdAt: new Date().toISOString(),
          userId: '',
          isRead: false,
        });
      } else {
        addNotification({
          id: Date.now().toString(),
          type: 'error',
          title: 'Erro de simulação',
          message: result.error?.message || 'Falha ao simular pagamento.',
          createdAt: new Date().toISOString(),
          userId: '',
          isRead: false,
        });
      }
    } catch {
      addNotification({
        id: Date.now().toString(),
        type: 'error',
        title: 'Erro',
        message: 'Ocorreu um erro ao simular o pagamento.',
        createdAt: new Date().toISOString(),
        userId: '',
        isRead: false,
      });
    } finally {
      setIsSimulating(false);
    }
  };

  const isSold = product?.isSold;
  const isReserved = product?.isReserved;
  const isAvailable = Boolean(product?.isAvailable && !isReserved && !isSold);
  const resolvedSellerName = sellerName || product?.seller?.name || 'Vendedor';

  return (
    <Modal
      isOpen={isOpen && !!product}
      onClose={handleClose}
      title={
        purchaseSuccess
          ? 'Compra realizada!'
          : checkoutData
            ? 'Finalizar pagamento'
            : canPurchase
              ? 'Arrematar Produto'
              : 'Detalhes do Produto'
      }
      size={checkoutData ? 'xl' : 'md'}
    >
      {product && (
        <div className="space-y-5">
          {purchaseSuccess ? (
            <div className="text-center py-6">
              <div className="w-16 h-16 bg-success/15 text-success rounded-full flex items-center justify-center mx-auto mb-4 [&_svg]:w-8 [&_svg]:h-8">
                <FontAwesomeIcon icon={faCircleCheck} />
              </div>
              <h3 className="text-xl font-bold text-text-main mb-1">Produto Arrematado!</h3>
              <p className="text-text-muted">
                Você comprou <strong>{product.name}</strong> com sucesso.
              </p>
              <Button variant="primary" onClick={handleClose} fullWidth className="mt-6">
                Concluir
              </Button>
            </div>
          ) : checkoutData ? (
            <div className="space-y-5">
              {/* Timer */}
              <div className="bg-warning-soft/60 border border-warning/40 rounded-lg p-4 flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <FontAwesomeIcon icon={faClock} className="w-5 h-5 text-amber-600 animate-pulse" />
                  <div>
                    <p className="text-sm font-semibold text-amber-900 dark:text-amber-300">Aguardando pagamento</p>
                    <p className="text-xs text-amber-700 dark:text-amber-400">Pague antes que o tempo expire.</p>
                  </div>
                </div>
                <div className="bg-amber-100 dark:bg-amber-900/40 text-amber-900 dark:text-amber-200 px-3 py-1.5 rounded-md font-mono font-bold text-lg tabular-nums">
                  {Math.floor(timeLeft / 60)}:{(timeLeft % 60).toString().padStart(2, '0')}
                </div>
              </div>

              {/* Resumo do item */}
              <div className="bg-surface-sunken/60 rounded-lg p-4 flex justify-between items-center">
                <div className="min-w-0">
                  <h4 className="font-semibold text-text-main truncate">{checkoutData.productName}</h4>
                  <p className="text-xs text-text-muted">Valor do item</p>
                </div>
                <div className="text-lg font-bold text-text-main">
                  {currency(checkoutData.price, checkoutData.currency)}
                </div>
              </div>

              {/* PIX */}
              {checkoutData.paymentMethod === 'PIX' && (
                <div className="space-y-4">
                  <div className="flex flex-col items-center p-4 bg-surface border border-border rounded-lg">
                    {checkoutData.qrCode ? (
                      <div className="w-48 h-48 bg-white rounded-lg flex items-center justify-center p-2 border border-border shadow-sm">
                        <img src={checkoutData.qrCode} alt="PIX QR Code" className="w-full h-full object-contain" />
                      </div>
                    ) : (
                      <div className="w-48 h-48 bg-surface-sunken rounded-lg flex items-center justify-center text-primary">
                        <Spinner size="lg" />
                      </div>
                    )}
                    <p className="text-sm font-medium text-text-main mt-3">Escaneie o QR code PIX com o app do seu banco</p>
                  </div>

                  {/* Copia e cola */}
                  {checkoutData.pixKey && (
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-text-muted uppercase tracking-wider">
                        Código PIX copia e cola
                      </label>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          readOnly
                          value={checkoutData.pixKey}
                          className="flex-1 bg-surface border border-border-strong rounded-lg px-3 py-2.5 text-sm font-mono text-text-muted truncate"
                        />
                        <Button
                          variant={copied ? 'success' : 'outline'}
                          onClick={() => {
                            if (checkoutData.pixKey) {
                              navigator.clipboard.writeText(checkoutData.pixKey);
                              setCopied(true);
                              setTimeout(() => setCopied(false), 2000);
                            }
                          }}
                          leftIcon={<FontAwesomeIcon icon={copied ? faCheck : faCopy} />}
                        >
                          {copied ? 'Copiado' : 'Copiar'}
                        </Button>
                      </div>
                    </div>
                  )}

                  {import.meta.env.DEV && checkoutData.chargeId && (
                    <div className="pt-3 border-t border-dashed border-border">
                      <Button
                        variant="accent"
                        fullWidth
                        onClick={handleSimulatePayment}
                        isLoading={isSimulating}
                        leftIcon={<FontAwesomeIcon icon={isSimulating ? faClock : faCheck} className={isSimulating ? 'animate-spin' : ''} />}
                      >
                        {isSimulating ? 'Simulando aprovação...' : 'Simular pagamento (dev)'}
                      </Button>
                    </div>
                  )}
                </div>
              )}

              {/* CARTÃO */}
              {checkoutData.paymentMethod === 'CARD' && (
                <div className="space-y-3">
                  <div className="bg-surface-sunken rounded-lg overflow-hidden border border-border h-[460px] relative flex items-center justify-center">
                    {iframeLoading && (
                      <div className="absolute inset-0 flex flex-col items-center justify-center bg-surface-sunken z-10 text-primary">
                        <Spinner size="lg" />
                        <span className="text-sm text-text-muted mt-2">Carregando portal de pagamento...</span>
                      </div>
                    )}
                    <iframe
                      src={checkoutData.paymentUrl}
                      className="w-full h-full border-none"
                      title="Pagamento Cartão"
                      allow="payment"
                      onLoad={() => setIframeLoading(false)}
                    />
                  </div>
                  {checkoutData.paymentUrl && (
                    <div className="text-center">
                      <a
                        href={checkoutData.paymentUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs text-primary hover:underline font-medium"
                      >
                        Problemas com a visualização? Abra em uma nova aba
                      </a>
                    </div>
                  )}
                </div>
              )}

              <Button variant="ghost" fullWidth onClick={handleClose}>
                Voltar para detalhes
              </Button>
            </div>
          ) : (
            <>
              <ProductImageGallery
                images={product.images}
                imageUrl={product.imageUrl}
                alt={product.name}
                aspectRatio="aspect-video"
                showThumbnails={true}
                showIndicators={true}
                allowFullscreen={true}
              />

              <div>
                <div className="flex justify-between items-start gap-3 mb-1">
                  <h3 className="text-xl font-bold text-text-main">{product.name}</h3>
                  <div className="text-xl font-bold text-text-main whitespace-nowrap">
                    {currency(product.price, product.currency)}
                  </div>
                </div>
                <p className="text-text-muted text-sm">{product.description}</p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="bg-surface-sunken/60 p-3 rounded-lg text-center">
                  <div className="text-xs text-text-subtle uppercase font-semibold mb-1.5">Condição</div>
                  <Badge variant={getConditionVariant(product.condition)}>
                    {formatProductCondition(product.condition)}
                  </Badge>
                </div>
                <div className="bg-surface-sunken/60 p-3 rounded-lg text-center">
                  <div className="text-xs text-text-subtle uppercase font-semibold mb-1.5">Vendedor</div>
                  <div className="flex items-center justify-center gap-1.5 text-sm font-medium text-text-main">
                    <FontAwesomeIcon icon={faStore} className="w-4 h-4 text-primary" />
                    {resolvedSellerName}
                  </div>
                </div>

                {product.location && (
                  <div className="bg-surface-sunken/60 p-3 rounded-lg text-center col-span-2">
                    <div className="text-xs text-text-subtle uppercase font-semibold mb-1.5">Local</div>
                    <div className="text-sm font-medium text-text-main">
                      {product.location.name}
                    </div>
                    <div className="text-xs text-text-subtle mt-0.5">
                      {product.location.address}
                    </div>
                  </div>
                )}
              </div>

              {canPurchase ? (
                <>
                  {isAvailable ? (
                    <div className="bg-primary/5 p-4 rounded-lg border border-primary/20 space-y-3">
                      <div className="flex items-center gap-2 text-primary">
                        <FontAwesomeIcon icon={faCreditCard} className="w-4 h-4" />
                        <h4 className="font-semibold text-sm">Forma de pagamento</h4>
                      </div>
                      <Select
                        options={paymentOptions}
                        value={paymentMethod}
                        onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                        aria-label="Método de pagamento"
                      />
                      <p className="text-xs text-text-muted">
                        Com PIX ou Cartão você conclui na hora pelo app. Para Dinheiro, pague diretamente ao vendedor no local.
                      </p>
                    </div>
                  ) : isSold ? (
                    <Alert variant="info" title="Produto Vendido">
                      Este item já encontrou um novo dono e não está mais disponível.
                    </Alert>
                  ) : isReserved ? (
                    <Alert variant="warning" title="Produto Reservado">
                      Outro comprador já iniciou o processo de pagamento deste produto.
                    </Alert>
                  ) : (
                    <Alert variant="warning" title="Indisponível">
                      Este item não está disponível para arremate no momento.
                    </Alert>
                  )}

                  <div className="flex gap-3 pt-2">
                    <Button variant="ghost" onClick={handleClose} className="flex-1">
                      Cancelar
                    </Button>
                    {isAvailable && (
                      <Button
                        variant="primary"
                        onClick={handleBuy}
                        isLoading={isBuying}
                        leftIcon={<FontAwesomeIcon icon={faBagShopping} />}
                        className="flex-[2]"
                      >
                        Arrematar produto
                      </Button>
                    )}
                  </div>
                </>
              ) : (
                <>
                  <div className="bg-surface-sunken/60 border border-border rounded-lg p-3.5 flex items-start gap-3 text-sm">
                    <span className="flex items-center justify-center w-8 h-8 rounded-lg bg-primary/10 text-primary flex-shrink-0 mt-0.5">
                      <FontAwesomeIcon icon={faQrcode} className="w-4 h-4" />
                    </span>
                    <div>
                      <p className="font-semibold text-text-main">Como arrematar este item?</p>
                      <p className="text-text-muted text-xs mt-0.5">
                        Para comprar este produto, compareça ao garage sale e aponte a câmera do scanner para o QR code físico afixado no item.
                      </p>
                    </div>
                  </div>

                  <div className="pt-2">
                    <Button variant="ghost" onClick={handleClose} fullWidth>
                      Fechar Detalhes
                    </Button>
                  </div>
                </>
              )}
            </>
          )}
        </div>
      )}
    </Modal>
  );
}
