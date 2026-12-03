import { useEffect, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faQrcode,
  faLightbulb,
  faBoxOpen,
  faXmark,
} from '@fortawesome/free-solid-svg-icons';
import { QRScanner } from '@/components/buyer/QRScanner';
import { ProductCheckoutModal } from '@/components/buyer/ProductCheckoutModal';
import { Modal } from '@/components/common/Modal';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { Select } from '@/components/common/Select';
import type { Product, User } from '@/types';
import { api } from '@/services/api';
import { SearchInput } from '@/components/common/SearchInput';
import { ProductCard } from '@/components/seller/ProductCard';
import { CardGridSkeleton } from '@/components/common/PageSkeletons';
import { EmptyState } from '@/components/common/EmptyState';

export default function BuyerDashboard() {
  const [scannedProduct, setScannedProduct] = useState<Product | null>(null);
  const [sellerInfo, setSellerInfo] = useState<User | null>(null);
  const [isScannedViaQR, setIsScannedViaQR] = useState(false);
  const [showTimeoutAlert, setShowTimeoutAlert] = useState(false);

  // Estados de Exploração
  const [searchStr, setSearchStr] = useState('');
  const [debouncedSearchStr, setDebouncedSearchStr] = useState('');
  const [category, setCategory] = useState('');
  const [minPrice, setMinPrice] = useState('');
  const [maxPrice, setMaxPrice] = useState('');

  const [exploreProducts, setExploreProducts] = useState<Product[]>([]);
  const [isLoadingProducts, setIsLoadingProducts] = useState(true);
  const [refreshTick, setRefreshTick] = useState(0);

  // Debounce da busca
  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedSearchStr(searchStr);
    }, 500);
    return () => clearTimeout(handler);
  }, [searchStr]);

  // Fetch de produtos do catálogo
  useEffect(() => {
    let active = true;
    async function fetchExplore() {
      setIsLoadingProducts(true);
      try {
        const result = await api.getProducts({
          search: debouncedSearchStr || undefined,
          category: category || undefined,
          minPrice: minPrice ? Number(minPrice) : undefined,
          maxPrice: maxPrice ? Number(maxPrice) : undefined,
        });
        if (active && result.success) {
          const fetched = Array.isArray(result.data) ? result.data : (result.data?.products || []);
          setExploreProducts(fetched);
        }
      } catch (err) {
        console.error(err);
      } finally {
        if (active) setIsLoadingProducts(false);
      }
    }
    void fetchExplore();
    return () => {
      active = false;
    };
  }, [debouncedSearchStr, category, minPrice, maxPrice, refreshTick]);

  const handleCloseModal = () => {
    setScannedProduct(null);
    setSellerInfo(null);
    setIsScannedViaQR(false);
  };

  // Quando o produto é escaneado via câmera QR Code (Habilita arremate!)
  const handleScanSuccess = (product: Product, seller: User) => {
    setScannedProduct(product);
    setSellerInfo(seller);
    setIsScannedViaQR(true);
  };

  // Quando o produto é clicado da lista de exploração (Apenas visualização!)
  const handleExploreProductClick = (product: Product) => {
    setScannedProduct(product);
    setSellerInfo(product.seller || null);
    setIsScannedViaQR(false);
  };

  const handleCheckoutExpired = () => {
    setShowTimeoutAlert(true);
    setRefreshTick((t) => t + 1);
  };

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
              { n: 3, title: 'Arrematar', text: 'Escolha o pagamento (PIX, cartão ou dinheiro) e confirme.' },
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
          <p className="text-sm text-text-muted mt-1">Busque, filtre e confira os itens antes de ir ao evento.</p>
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
                <Button variant="outline" onClick={() => { setSearchStr(''); setCategory(''); setMinPrice(''); setMaxPrice(''); }}>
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

      {/* Modal compartilhado: detalhes / arremate / checkout AbacatePay */}
      <ProductCheckoutModal
        key={scannedProduct?.id ?? 'none'}
        isOpen={!!scannedProduct}
        product={scannedProduct}
        sellerName={sellerInfo?.name}
        canPurchase={isScannedViaQR}
        onClose={handleCloseModal}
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
            O tempo para pagamento expirou. O produto voltou ao catálogo e está disponível para outros compradores.
          </p>
        </div>
      </Modal>
    </div>
  );
}
