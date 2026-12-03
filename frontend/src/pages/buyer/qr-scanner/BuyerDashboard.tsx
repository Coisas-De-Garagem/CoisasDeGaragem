import { useEffect, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faQrcode,
  faLightbulb,
  faStore,
  faBoxOpen,
} from '@fortawesome/free-solid-svg-icons';
import { QRScanner } from '@/components/buyer/QRScanner';
import { PurchaseCheckoutFlow } from '@/components/buyer/PurchaseCheckoutFlow';
import { Modal } from '@/components/common/Modal';
import { Button } from '@/components/common/Button';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { Select } from '@/components/common/Select';
import { Alert } from '@/components/common/Alert';
import { ProductImageGallery } from '@/components/common/ProductImageGallery';
import type { Product, User } from '@/types';
import { api } from '@/services/api';
import { useAuthStore } from '@/store/authStore';
import { SearchInput } from '@/components/common/SearchInput';
import { ProductCard } from '@/components/seller/ProductCard';
import { CardGridSkeleton } from '@/components/common/PageSkeletons';
import { EmptyState } from '@/components/common/EmptyState';
import { formatProductCondition, getConditionVariant } from '@/utils/formatters';

const currency = (value: number | string, curr = 'BRL') =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: curr }).format(Number(value));

export default function BuyerDashboard() {
  const { user } = useAuthStore();
  const [scannedProduct, setScannedProduct] = useState<Product | null>(null);
  const [sellerInfo, setSellerInfo] = useState<User | null>(null);
  const [isScannedViaQR, setIsScannedViaQR] = useState(false);

  // Estados de Exploração
  const [searchStr, setSearchStr] = useState('');
  const [debouncedSearchStr, setDebouncedSearchStr] = useState('');
  const [category, setCategory] = useState('');
  const [minPrice, setMinPrice] = useState('');
  const [maxPrice, setMaxPrice] = useState('');

  const [exploreProducts, setExploreProducts] = useState<Product[]>([]);
  const [isLoadingProducts, setIsLoadingProducts] = useState(true);

  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedSearchStr(searchStr);
    }, 500);
    return () => clearTimeout(handler);
  }, [searchStr]);

  useEffect(() => {
    async function fetchExplore() {
      setIsLoadingProducts(true);
      try {
        const result = await api.getProducts({
          search: debouncedSearchStr || undefined,
          category: category || undefined,
          minPrice: minPrice ? Number(minPrice) : undefined,
          maxPrice: maxPrice ? Number(maxPrice) : undefined,
        });
        if (result.success) {
          const fetched = Array.isArray(result.data) ? result.data : (result.data?.products || []);
          setExploreProducts(fetched);
        }
      } catch (err) {
        console.error(err);
      } finally {
        setIsLoadingProducts(false);
      }
    }
    fetchExplore();
  }, [debouncedSearchStr, category, minPrice, maxPrice]);

  const handleCloseModal = () => {
    setScannedProduct(null);
    setIsScannedViaQR(false);
  };

  const handleScanSuccess = (product: Product, seller: User) => {
    setScannedProduct(product);
    setSellerInfo(seller);
    setIsScannedViaQR(true);
  };

  const handleExploreProductClick = (product: Product) => {
    setScannedProduct(product);
    setSellerInfo(product.seller || null);
    setIsScannedViaQR(false);
  };

  const handleProductStatusUpdated = (updates: Partial<Product>) => {
    setScannedProduct((prev) => (prev ? { ...prev, ...updates } : prev));
    if (scannedProduct) {
      setExploreProducts((prev) =>
        updates.isAvailable === false
          ? prev.filter((p) => p.id !== scannedProduct.id)
          : prev.map((p) => (p.id === scannedProduct.id ? { ...p, ...updates } : p)),
      );
    }
  };

  const isSold = Boolean(scannedProduct?.isSold);
  const isReserved = Boolean(scannedProduct?.isReserved);
  const isAvailable = Boolean(scannedProduct?.isAvailable && !isReserved && !isSold);
  const isOwnProduct = Boolean(user && scannedProduct && user.id === scannedProduct.sellerId);

  return (
    <div className="space-y-6">
      {/* Cabeçalho */}
      <div>
        <h1 className="text-2xl lg:text-3xl font-bold text-text-main">Explorar garage sales</h1>
        <p className="text-text-muted mt-1">
          Escaneie o QR code de um produto no local do evento para arrematar.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
        {/* Scanner */}
        <Card className="lg:col-span-3">
          <div className="px-5 py-4 border-b border-border">
            <h2 className="text-base font-semibold text-text-main flex items-center gap-2">
              <span className="flex items-center justify-center w-9 h-9 rounded-lg bg-primary/10 text-primary [&_svg]:w-5 [&_svg]:h-5">
                <FontAwesomeIcon icon={faQrcode} />
              </span>
              Escanear QR code
            </h2>
          </div>
          <div className="p-4 sm:p-5">
            <QRScanner onScanSuccess={handleScanSuccess} />
          </div>
        </Card>

        {/* Como começar */}
        <Card className="lg:col-span-2">
          <div className="px-5 py-4 border-b border-border">
            <h2 className="text-base font-semibold text-text-main flex items-center gap-2">
              <span className="flex items-center justify-center w-9 h-9 rounded-lg bg-accent/15 text-accent-600 dark:text-accent-300 [&_svg]:w-5 [&_svg]:h-5">
                <FontAwesomeIcon icon={faLightbulb} />
              </span>
              Como funciona
            </h2>
          </div>
          <ol className="p-5 space-y-4">
            {[
              { n: 1, title: 'Escanear no local', text: 'Aponte a câmera para o QR code físico do produto.' },
              { n: 2, title: 'Conferir detalhes', text: 'Veja fotos, preço e condição do item.' },
              {
                n: 3,
                title: 'Arrematar',
                text: 'Escolha o pagamento (PIX, Boleto, Cartão de Crédito ou Dinheiro no evento) e confirme.',
              },
            ].map((step) => (
              <li key={step.n} className="flex items-start gap-3">
                <span className="flex-shrink-0 flex items-center justify-center w-7 h-7 rounded-full bg-primary text-white text-sm font-bold">
                  {step.n}
                </span>
                <div>
                  <p className="text-sm font-semibold text-text-main">{step.title}</p>
                  <p className="text-sm text-text-muted">{step.text}</p>
                </div>
              </li>
            ))}
          </ol>
        </Card>
      </div>

      {/* Grade de Exploração de Produtos */}
      <div className="pt-8 mt-8 border-t border-border space-y-6">
        <div>
          <h2 className="text-xl font-bold text-text-main">Todos os produtos disponíveis</h2>
          <p className="text-sm text-text-muted mt-1">
            Busque, filtre e confira os itens antes de ir ao evento.
          </p>
        </div>

        {/* Filtros */}
        <Card flush>
          <div className="p-4 grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="md:col-span-2">
              <SearchInput
                placeholder="Buscar produtos..."
                value={searchStr}
                onChange={(e) => setSearchStr(e.target.value)}
                onClear={() => setSearchStr('')}
              />
            </div>
            <div>
              <Select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                options={[
                  { value: '', label: 'Todas categorias' },
                  { value: 'Eletrônicos', label: 'Eletrônicos' },
                  { value: 'Móveis', label: 'Móveis' },
                  { value: 'Roupas', label: 'Roupas' },
                  { value: 'Livros', label: 'Livros' },
                  { value: 'Esportes', label: 'Esportes' },
                  { value: 'Brinquedos', label: 'Brinquedos' },
                  { value: 'Outros', label: 'Outros' },
                ]}
                aria-label="Categoria"
              />
            </div>
            <div className="flex gap-2">
              <input
                type="number"
                placeholder="Min R$"
                value={minPrice}
                onChange={(e) => setMinPrice(e.target.value)}
                className="w-full bg-surface border border-border-strong rounded-lg px-3 py-2 text-sm text-text-main placeholder:text-text-subtle focus:border-primary focus:ring-1 focus:ring-primary outline-none"
              />
              <input
                type="number"
                placeholder="Max R$"
                value={maxPrice}
                onChange={(e) => setMaxPrice(e.target.value)}
                className="w-full bg-surface border border-border-strong rounded-lg px-3 py-2 text-sm text-text-main placeholder:text-text-subtle focus:border-primary focus:ring-1 focus:ring-primary outline-none"
              />
            </div>
          </div>
        </Card>

        {/* Lista de Produtos */}
        {isLoadingProducts ? (
          <CardGridSkeleton count={6} />
        ) : exploreProducts.length === 0 ? (
          <Card>
            <EmptyState
              icon={<FontAwesomeIcon icon={faBoxOpen} />}
              title="Nenhum produto encontrado"
              description="Não encontramos resultados para a sua busca ou filtros."
              action={
                <Button
                  variant="outline"
                  onClick={() => {
                    setSearchStr('');
                    setCategory('');
                    setMinPrice('');
                    setMaxPrice('');
                  }}
                >
                  Limpar filtros
                </Button>
              }
            />
          </Card>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6">
            {exploreProducts.map((product) => (
              <ProductCard
                key={product.id}
                product={product}
                showActions={false}
                onClick={handleExploreProductClick}
              />
            ))}
          </div>
        )}
      </div>

      {/* Modal: detalhes / arremate */}
      <Modal
        isOpen={!!scannedProduct}
        onClose={handleCloseModal}
        title={isScannedViaQR ? 'Arrematar Produto' : 'Detalhes do Produto'}
        size="md"
      >
        {scannedProduct && (
          <div className="space-y-5">
            {/* Galeria de Fotos */}
            <ProductImageGallery
              images={scannedProduct.images}
              imageUrl={scannedProduct.imageUrl}
              alt={scannedProduct.name}
              aspectRatio="aspect-video"
              showThumbnails={true}
              showIndicators={true}
              allowFullscreen={true}
            />

            <div>
              <div className="flex justify-between items-start gap-3 mb-1">
                <h3 className="text-xl font-bold text-text-main">{scannedProduct.name}</h3>
                <div className="text-xl font-bold text-text-main whitespace-nowrap">
                  {currency(scannedProduct.price, scannedProduct.currency)}
                </div>
              </div>
              <p className="text-text-muted text-sm">{scannedProduct.description}</p>
            </div>

            {/* Condição, Vendedor e Local */}
            <div className="grid grid-cols-2 gap-3">
              <div className="bg-surface-sunken/60 p-3 rounded-lg text-center">
                <div className="text-xs text-text-subtle uppercase font-semibold mb-1.5">
                  Condição
                </div>
                <Badge variant={getConditionVariant(scannedProduct.condition)}>
                  {formatProductCondition(scannedProduct.condition)}
                </Badge>
              </div>
              <div className="bg-surface-sunken/60 p-3 rounded-lg text-center">
                <div className="text-xs text-text-subtle uppercase font-semibold mb-1.5">
                  Vendedor
                </div>
                <div className="flex items-center justify-center gap-1.5 text-sm font-medium text-text-main">
                  <FontAwesomeIcon icon={faStore} className="w-4 h-4 text-primary" />
                  {sellerInfo?.name || 'Vendedor'}
                </div>
              </div>

              {scannedProduct.location && (
                <div className="bg-surface-sunken/60 p-3 rounded-lg text-center col-span-2">
                  <div className="text-xs text-text-subtle uppercase font-semibold mb-1.5">
                    Local
                  </div>
                  <div className="text-sm font-medium text-text-main">
                    {scannedProduct.location.name}
                  </div>
                  <div className="text-xs text-text-subtle mt-0.5">
                    {scannedProduct.location.address}
                  </div>
                </div>
              )}
            </div>

            {/* MODO ESCANEADO VIA QR CODE: Fluxo unificado de pagamento (PIX, Boleto, Cartão, Dinheiro) */}
            {isScannedViaQR ? (
              isOwnProduct ? (
                <Alert variant="info" title="Este produto é seu">
                  Você não pode arrematar o próprio item. Gerencie-o em Meus Produtos.
                </Alert>
              ) : isAvailable ? (
                <PurchaseCheckoutFlow
                  product={scannedProduct}
                  onProductStatusUpdated={handleProductStatusUpdated}
                  onClose={handleCloseModal}
                />
              ) : isSold ? (
                <Alert variant="info" title="Produto Vendido">
                  Este item já encontrou um novo dono e não está mais disponível.
                </Alert>
              ) : isReserved ? (
                <Alert variant="warning" title="Produto Reservado">
                  Outro comprador já reservou este produto.
                </Alert>
              ) : (
                <Alert variant="warning" title="Indisponível">
                  Este item não está disponível para arremate no momento.
                </Alert>
              )
            ) : (
              /* MODO APENAS EXPLORAÇÃO (NÃO ESCANEADO) */
              <>
                <div className="bg-surface-sunken/60 border border-border rounded-lg p-3.5 flex items-start gap-3 text-sm">
                  <span className="flex items-center justify-center w-8 h-8 rounded-lg bg-primary/10 text-primary flex-shrink-0 mt-0.5">
                    <FontAwesomeIcon icon={faQrcode} className="w-4 h-4" />
                  </span>
                  <div>
                    <p className="font-semibold text-text-main">Como arrematar este item?</p>
                    <p className="text-text-muted text-xs mt-0.5">
                      Para comprar este produto, compareça ao garage sale e aponte a câmera do
                      scanner para o QR code físico afixado no item.
                    </p>
                  </div>
                </div>

                <div className="pt-2">
                  <Button variant="ghost" onClick={handleCloseModal} fullWidth>
                    Fechar Detalhes
                  </Button>
                </div>
              </>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
