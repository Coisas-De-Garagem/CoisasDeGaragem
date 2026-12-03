import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faStore,
  faCircleExclamation,
  faXmark,
} from '@fortawesome/free-solid-svg-icons';
import { api } from '@/services/api';
import { Button } from '@/components/common/Button';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { Modal } from '@/components/common/Modal';
import { Skeleton } from '@/components/common/Skeleton';
import { Alert } from '@/components/common/Alert';
import { EmptyState } from '@/components/common/EmptyState';
import { ProductImageGallery } from '@/components/common/ProductImageGallery';
import { ProductCheckoutModal } from '@/components/buyer/ProductCheckoutModal';
import { LoginModal } from '@/components/auth/LoginModal';
import type { Product } from '@/types';
import { useAuthStore } from '@/store/authStore';
import { formatProductCondition, getConditionVariant } from '@/utils/formatters';

const currency = (value: number, curr = 'BRL') =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: curr }).format(value);

export default function ProductPublicPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { isAuthenticated, user } = useAuthStore();

  const [product, setProduct] = useState<Product | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [showCheckoutModal, setShowCheckoutModal] = useState(false);
  const [showTimeoutAlert, setShowTimeoutAlert] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    if (!id) return;
    let active = true;
    const fetchProduct = async () => {
      try {
        const result = await api.getProduct(id);
        if (!active) return;
        if (result.success) {
          setProduct(result.data);
          setError('');
        } else {
          setError(result.error?.message || 'Produto não encontrado');
        }
      } catch {
        if (active) setError('Erro ao carregar produto');
      } finally {
        if (active) setLoading(false);
      }
    };
    void fetchProduct();
    return () => {
      active = false;
    };
  }, [id, refreshTick]);

  const handleBuyClick = () => {
    if (!product) return;
    if (!isAuthenticated) {
      setShowLoginModal(true);
      return;
    }
    setShowCheckoutModal(true);
  };

  const handleLoginSuccess = () => {
    const loggedInUser = useAuthStore.getState().user;
    if (product && loggedInUser?.id !== product.sellerId) {
      setShowCheckoutModal(true);
    }
  };

  const handleCheckoutExpired = () => {
    setShowTimeoutAlert(true);
    setRefreshTick((t) => t + 1);
  };

  if (loading) {
    return (
      <div className="max-w-5xl mx-auto px-4 py-8 sm:py-12">
        <Card flush className="overflow-hidden">
          <div className="grid grid-cols-1 md:grid-cols-2">
            {/* Imagem */}
            <div className="h-72 sm:h-96 md:h-[28rem] bg-surface-2 p-4">
              <Skeleton height="h-full" rounded="rounded-xl" />
            </div>
            {/* Detalhes */}
            <div className="p-6 sm:p-8 flex flex-col gap-4">
              <Skeleton height="h-3" width="w-24" />
              <Skeleton height="h-8" width="w-3/4" />
              <Skeleton height="h-8" width="w-32" />
              <div className="space-y-2 pt-2">
                <Skeleton height="h-3" width="w-20" />
                <Skeleton height="h-3" width="w-full" />
                <Skeleton height="h-3" width="w-5/6" />
                <Skeleton height="h-3" width="w-2/3" />
              </div>
              <div className="space-y-3 pt-2">
                <Skeleton height="h-12" rounded="rounded-md" />
                <Skeleton height="h-12" rounded="rounded-md" />
              </div>
              <div className="mt-auto pt-6">
                <Skeleton height="h-12" rounded="rounded-md" />
              </div>
            </div>
          </div>
        </Card>
      </div>
    );
  }

  if (error || !product) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center px-4">
        <Card className="max-w-md w-full">
          <EmptyState
            icon={<FontAwesomeIcon icon={faCircleExclamation} />}
            title="Ops! Algo deu errado"
            description={error || 'Não conseguimos encontrar o produto solicitado.'}
            action={<Button variant="primary" onClick={() => navigate('/')}>Voltar ao início</Button>}
          />
        </Card>
      </div>
    );
  }

  const isSold = product.isSold;
  const isReserved = product.isReserved;
  const isAvailable = product.isAvailable && !isReserved && !isSold;
  const isOwnProduct = Boolean(user?.id && user.id === product.sellerId);
  const sellerName = (product as Product & { seller?: { name?: string } }).seller?.name;

  return (
    <div className="max-w-5xl mx-auto px-4 py-8 sm:py-12">
      <Card flush className="overflow-hidden shadow-lg border-border">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-0">
          {/* Galeria de Imagens Touch / Swipe */}
          <div className="p-4 sm:p-6 bg-surface-sunken/30 flex flex-col justify-center">
            <ProductImageGallery
              images={product.images}
              imageUrl={product.imageUrl}
              alt={product.name}
              aspectRatio="aspect-square"
              showThumbnails={true}
              showIndicators={true}
              allowFullscreen={true}
              badge={
                isSold ? (
                  <Badge variant="error">Vendido</Badge>
                ) : isReserved ? (
                  <Badge variant="warning">Reservado</Badge>
                ) : (
                  <Badge variant="success" dot>Disponível</Badge>
                )
              }
            />
          </div>

          {/* Detalhes */}
          <div className="p-6 sm:p-8 flex flex-col">
            {product.category && (
              <span className="text-xs font-medium text-primary uppercase tracking-wide mb-1">
                {product.category}
              </span>
            )}
            <h1 className="text-2xl font-semibold text-text-main leading-tight">
              {product.name}
            </h1>
            <p className="text-2xl font-semibold text-text-main mt-2">
              {currency(product.price, product.currency)}
            </p>

            <div className="mt-5">
              <p className="text-xs font-medium text-text-subtle uppercase tracking-wide mb-1">
                Descrição
              </p>
              <p className="text-text-muted leading-relaxed text-sm">{product.description}</p>
            </div>

            <div className="mt-4 space-y-2">
              <div className="flex items-center justify-between py-2 border-b border-border">
                <span className="text-sm text-text-muted">Condição</span>
                <Badge variant={getConditionVariant(product.condition)}>
                  {formatProductCondition(product.condition)}
                </Badge>
              </div>
              {sellerName && (
                <div className="flex items-center justify-between py-2 border-b border-border">
                  <span className="text-sm text-text-muted">Vendedor</span>
                  <span className="flex items-center gap-1.5 text-sm font-medium text-text-main">
                    <FontAwesomeIcon icon={faStore} className="w-3.5 h-3.5 text-primary" />
                    {sellerName}
                  </span>
                </div>
              )}
            </div>

            <div className="mt-auto pt-6">
              {isOwnProduct ? (
                <Alert variant="info" title="Seu produto">
                  Este produto pertence a você.
                </Alert>
              ) : isAvailable ? (
                <Button variant="primary" size="lg" fullWidth onClick={handleBuyClick}>
                  Arrematar agora
                </Button>
              ) : isReserved ? (
                <Alert variant="warning" title="Produto reservado">
                  Alguém chegou antes. Este item já está em processo de pagamento.
                </Alert>
              ) : (
                <Alert variant="info" title="Vendido">
                  Este item já encontrou um novo lar.
                </Alert>
              )}
            </div>
          </div>
        </div>
      </Card>

      <p className="mt-6 text-center text-text-subtle text-xs">
        Produto de um garage sale organizado via CoisasDeGaragem
      </p>

      {/* Login inline caso o comprador escaneie o QR sem estar logado */}
      <LoginModal
        isOpen={showLoginModal}
        onClose={() => setShowLoginModal(false)}
        onSuccess={handleLoginSuccess}
      />

      {/* Checkout real (AbacatePay PIX / Cartão / Dinheiro) */}
      <ProductCheckoutModal
        key={product.id}
        isOpen={showCheckoutModal}
        product={product}
        sellerName={sellerName}
        canPurchase={!isOwnProduct}
        onClose={() => setShowCheckoutModal(false)}
        onPurchaseComplete={() => {
          setRefreshTick((t) => t + 1);
        }}
        onCheckoutExpired={handleCheckoutExpired}
      />

      {/* Modal: Timeout */}
      <Modal
        isOpen={showTimeoutAlert}
        onClose={() => setShowTimeoutAlert(false)}
        title="Tempo limite expirado"
        size="sm"
        footer={
          <Button variant="primary" onClick={() => setShowTimeoutAlert(false)} fullWidth>
            Entendi
          </Button>
        }
      >
        <div className="text-center py-2">
          <div className="w-14 h-14 bg-error/10 text-error rounded-full flex items-center justify-center mx-auto mb-4 [&_svg]:w-7 [&_svg]:h-7">
            <FontAwesomeIcon icon={faXmark} />
          </div>
          <h3 className="text-lg font-bold text-text-main mb-1">Tempo limite expirado</h3>
          <p className="text-text-muted text-sm">
            O tempo para pagamento expirou. O produto voltou a ficar disponível.
          </p>
        </div>
      </Modal>
    </div>
  );
}
