import { useEffect, useState } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faStore,
  faCircleExclamation,
  faRightToBracket,
  faUserPlus,
  faBoxesStacked,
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
import { PurchaseCheckoutFlow } from '@/components/buyer/PurchaseCheckoutFlow';
import { useAuthStore } from '@/store/authStore';
import type { Product } from '@/types';
import { formatProductCondition, getConditionVariant } from '@/utils/formatters';

const currency = (value: number | string, curr = 'BRL') =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: curr }).format(Number(value));

export default function ProductPublicPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const { user, token, isAuthenticated } = useAuthStore();

  const [product, setProduct] = useState<Product | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showCheckoutModal, setShowCheckoutModal] = useState(false);

  const hasValidSession = Boolean(
    isAuthenticated && (token || localStorage.getItem('token')),
  );
  const redirectParam = encodeURIComponent(`${location.pathname}${location.search}`);

  useEffect(() => {
    const fetchProduct = async () => {
      if (!id) return;
      try {
        const result = await api.getProduct(id);
        if (result.success) setProduct(result.data);
        else setError(result.error?.message || 'Produto não encontrado');
      } catch {
        setError('Erro ao carregar produto');
      } finally {
        setLoading(false);
      }
    };
    fetchProduct();
  }, [id]);

  if (loading) {
    return (
      <div className="max-w-5xl mx-auto px-4 py-8 sm:py-12">
        <Card flush className="overflow-hidden">
          <div className="grid grid-cols-1 md:grid-cols-2">
            <div className="h-72 sm:h-96 md:h-[28rem] bg-surface-2 p-4">
              <Skeleton height="h-full" rounded="rounded-xl" />
            </div>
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
            action={
              <Button variant="primary" onClick={() => navigate('/')}>
                Voltar ao início
              </Button>
            }
          />
        </Card>
      </div>
    );
  }

  const isSold = product.isSold;
  const isReserved = product.isReserved;
  const isAvailable = product.isAvailable && !isReserved && !isSold;
  const isOwnProduct = Boolean(hasValidSession && user && user.id === product.sellerId);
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
                  <Badge variant="success" dot>
                    Disponível
                  </Badge>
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

            <div className="mt-auto pt-6 space-y-3">
              {isOwnProduct ? (
                <>
                  <Alert variant="info" title="Este produto é seu">
                    Você pode gerenciar o status, confirmar recebimento em dinheiro ou reverter
                    reservas no painel de vendedor.
                  </Alert>
                  <Button
                    variant="outline"
                    size="lg"
                    fullWidth
                    leftIcon={<FontAwesomeIcon icon={faBoxesStacked} />}
                    onClick={() => navigate('/seller/products')}
                  >
                    Gerenciar em Meus Produtos
                  </Button>
                </>
              ) : isAvailable ? (
                hasValidSession ? (
                  <>
                    <Button
                      variant="primary"
                      size="lg"
                      fullWidth
                      onClick={() => setShowCheckoutModal(true)}
                    >
                      Arrematar agora
                    </Button>
                    <p className="text-xs text-text-muted text-center">
                      Pague com PIX, Boleto, Cartão de Crédito ou reserve para pagar em dinheiro no
                      evento.
                    </p>
                  </>
                ) : (
                  <div className="space-y-3">
                    <Alert variant="info" title="Entre na sua conta para arrematar">
                      Faça login ou crie uma conta rápida para pagar via PIX, Boleto, Cartão ou
                      reservar em dinheiro no evento.
                    </Alert>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <Button
                        variant="primary"
                        size="lg"
                        fullWidth
                        leftIcon={<FontAwesomeIcon icon={faRightToBracket} />}
                        onClick={() => navigate(`/auth/login?redirect=${redirectParam}`)}
                      >
                        Entrar para arrematar
                      </Button>
                      <Button
                        variant="outline"
                        size="lg"
                        fullWidth
                        leftIcon={<FontAwesomeIcon icon={faUserPlus} />}
                        onClick={() => navigate(`/auth/register?redirect=${redirectParam}`)}
                      >
                        Criar conta
                      </Button>
                    </div>
                  </div>
                )
              ) : isReserved ? (
                <Alert variant="warning" title="Produto reservado">
                  Alguém chegou antes. Este item já está reservado.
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

      {/* Modal de Arremate / Pagamento */}
      <Modal
        isOpen={showCheckoutModal}
        onClose={() => setShowCheckoutModal(false)}
        title="Arrematar produto"
        size="md"
      >
        <PurchaseCheckoutFlow
          product={product}
          onProductStatusUpdated={(updates) =>
            setProduct((prev) => (prev ? { ...prev, ...updates } : prev))
          }
          onClose={() => setShowCheckoutModal(false)}
        />
      </Modal>
    </div>
  );
}
