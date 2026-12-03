import { useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faPenToSquare,
  faTrashCan,
  faQrcode,
  faImage,
  faCalendarDay,
  faFilePdf,
  faChevronLeft,
  faChevronRight,
  faCamera,
  faCircleCheck,
  faRotateLeft,
  faMagnifyingGlassPlus,
} from '@fortawesome/free-solid-svg-icons';
import { Card } from '@/components/common/Card';
import { Button } from '@/components/common/Button';
import { Badge } from '@/components/common/Badge';
import { IconButton } from '@/components/common/IconButton';
import { Tooltip } from '@/components/common/Tooltip';
import { ImageLightboxModal } from '@/components/common/ImageLightboxModal';
import type { Product } from '@/types';
import { formatProductCondition, getConditionVariant } from '@/utils/formatters';

interface ProductCardProps {
  product: Product;
  onEdit?: (product: Product) => void;
  onDelete?: (productId: string) => void;
  onGenerateQR?: (product: Product) => void;
  onDownloadPDF?: (product: Product) => void;
  onStatusChange?: (productId: string, status: 'available' | 'reserved' | 'sold') => void;
  showActions?: boolean;
  onClick?: (product: Product) => void;
}

export function ProductCard({
  product,
  onEdit,
  onDelete,
  onGenerateQR,
  onDownloadPDF,
  onStatusChange,
  showActions = true,
  onClick,
}: ProductCardProps) {
  const images = (
    product.images && product.images.length > 0
      ? product.images
      : product.imageUrl
        ? [product.imageUrl]
        : []
  ).filter((img): img is string => Boolean(img && img.trim().length > 0));

  const [activeImgIndex, setActiveImgIndex] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  const conditionLabel = formatProductCondition(product.condition);
  const conditionVariant = getConditionVariant(product.condition);
  const price = new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: product.currency,
  }).format(Number(product.price));

  const handleNextImage = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (images.length > 1) {
      setActiveImgIndex((prev) => (prev + 1) % images.length);
    }
  };

  const handlePrevImage = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (images.length > 1) {
      setActiveImgIndex((prev) => (prev - 1 + images.length) % images.length);
    }
  };

  const handleOpenLightbox = (e: React.MouseEvent) => {
    if (images.length === 0) return;
    e.stopPropagation();
    setLightboxOpen(true);
  };

  const currentImg = images[activeImgIndex];

  return (
    <>
      <Card
        hoverable={Boolean(onClick)}
        flush
        className="h-full flex flex-col group"
        onClick={() => onClick?.(product)}
      >
        {/* Imagem / Carrossel clicável para abrir Lightbox */}
        <div
          className={`relative h-48 bg-surface-sunken overflow-hidden select-none ${
            currentImg ? 'cursor-zoom-in' : ''
          }`}
          onClick={handleOpenLightbox}
          role={currentImg ? 'button' : undefined}
          tabIndex={currentImg ? 0 : undefined}
          aria-label={currentImg ? `Ampliar fotos de ${product.name}` : undefined}
          onKeyDown={(e) => {
            if (currentImg && (e.key === 'Enter' || e.key === ' ')) {
              e.preventDefault();
              setLightboxOpen(true);
            }
          }}
        >
          {currentImg ? (
            <img
              src={currentImg}
              alt={product.name}
              className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
              onError={(e) => {
                const target = e.target as HTMLImageElement;
                target.style.display = 'none';
                target.parentElement!.classList.add(
                  'flex',
                  'items-center',
                  'justify-center',
                  'text-text-subtle',
                );
              }}
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-text-subtle">
              <FontAwesomeIcon icon={faImage} className="w-10 h-10 opacity-40" />
            </div>
          )}

          {/* Status Badge */}
          <div className="absolute top-3 right-3 z-10 pointer-events-none">
            {product.isSold ? (
              <Badge variant="error" className="shadow-sm backdrop-blur-sm">
                Vendido
              </Badge>
            ) : product.isReserved ? (
              <Badge variant="warning" className="shadow-sm backdrop-blur-sm">
                Reservado
              </Badge>
            ) : (
              <Badge variant="success" dot className="shadow-sm backdrop-blur-sm">
                Disponível
              </Badge>
            )}
          </div>

          {/* Badge de Quantidade de Fotos */}
          {images.length > 1 && (
            <div className="absolute top-3 left-3 z-10 pointer-events-none">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-neutral-950/70 text-white backdrop-blur-md border border-white/10 shadow-sm">
                <FontAwesomeIcon icon={faCamera} className="w-2.5 h-2.5" />
                {activeImgIndex + 1}/{images.length}
              </span>
            </div>
          )}

          {/* Condition Badge */}
          <div className="absolute bottom-3 left-3 z-10 pointer-events-none">
            <Badge variant={conditionVariant} className="shadow-sm backdrop-blur-sm">
              {conditionLabel}
            </Badge>
          </div>

          {/* Indicador visual de zoom */}
          {currentImg && (
            <div className="absolute bottom-3 right-3 z-10 pointer-events-none opacity-85 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
              <span className="inline-flex items-center justify-center w-7 h-7 rounded-full bg-neutral-950/70 text-white backdrop-blur-md border border-white/15 shadow-sm">
                <FontAwesomeIcon icon={faMagnifyingGlassPlus} className="w-3 h-3" />
              </span>
            </div>
          )}

          {/* Setas de navegação rápida no card */}
          {images.length > 1 && (
            <div className="absolute inset-y-0 inset-x-1.5 flex items-center justify-between pointer-events-none opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity z-10">
              <button
                type="button"
                onClick={handlePrevImage}
                className="w-7 h-7 rounded-full bg-neutral-950/70 hover:bg-neutral-900 text-white flex items-center justify-center pointer-events-auto backdrop-blur-sm transition-transform active:scale-90 cursor-pointer"
                aria-label="Foto anterior"
              >
                <FontAwesomeIcon icon={faChevronLeft} className="w-2.5 h-2.5" />
              </button>
              <button
                type="button"
                onClick={handleNextImage}
                className="w-7 h-7 rounded-full bg-neutral-950/70 hover:bg-neutral-900 text-white flex items-center justify-center pointer-events-auto backdrop-blur-sm transition-transform active:scale-90 cursor-pointer"
                aria-label="Próxima foto"
              >
                <FontAwesomeIcon icon={faChevronRight} className="w-2.5 h-2.5" />
              </button>
            </div>
          )}
        </div>

        {/* Info */}
        <div className="flex-1 p-4 flex flex-col">
          {product.category && (
            <span className="text-xs font-semibold text-primary bg-primary/10 px-2.5 py-0.5 rounded-full inline-block mb-1.5 w-fit">
              {product.category}
            </span>
          )}
          <h3 className="text-base font-semibold text-text-main leading-snug line-clamp-2">
            {product.name}
          </h3>
          <p className="text-text-muted text-sm line-clamp-2 mt-1 flex-1">
            {product.description}
          </p>

          <div className="flex items-center justify-between mt-3">
            <p className="text-xl font-bold text-text-main">{price}</p>
            {product.qrCodeUrl && (
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-primary bg-primary/10 px-2 py-1 rounded-md">
                <FontAwesomeIcon icon={faQrcode} className="w-3.5 h-3.5" />
                QR ativo
              </span>
            )}
          </div>

          {/* Ações de status */}
          {showActions && onStatusChange && (() => {
            const latestPurchase = product.purchases?.[0];
            const method = (latestPurchase?.paymentMethod || '').toUpperCase();
            const isOnlinePaid =
              product.isSold &&
              (method === 'PIX' || method === 'BOLETO' || method === 'CARD');
            const paymentBadgeLabel: Record<string, string> = {
              PIX: 'PIX',
              BOLETO: 'Boleto',
              CARD: 'Cartão',
              CASH: 'Dinheiro',
            };

            return (
              <div className="mt-4 space-y-2">
                {latestPurchase && (product.isReserved || product.isSold) && (
                  <p className="text-xs text-text-muted">
                    {product.isSold ? 'Vendido' : 'Reservado'} via{' '}
                    <span className="font-semibold text-text-main">
                      {paymentBadgeLabel[method] || 'Dinheiro'}
                    </span>
                    {latestPurchase.buyer?.name &&
                    latestPurchase.buyerId !== product.sellerId
                      ? ` · ${latestPurchase.buyer.name}`
                      : ''}
                  </p>
                )}

                {isOnlinePaid ? (
                  <div className="text-xs text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded-md px-2.5 py-1.5 font-medium">
                    Pago online via AbacatePay ({paymentBadgeLabel[method]})
                  </div>
                ) : product.isSold ? (
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="flex-1"
                      leftIcon={<FontAwesomeIcon icon={faRotateLeft} className="w-3.5 h-3.5" />}
                      onClick={(e) => {
                        e.stopPropagation();
                        onStatusChange(product.id, 'available');
                      }}
                    >
                      Disponibilizar
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="flex-1"
                      leftIcon={<FontAwesomeIcon icon={faRotateLeft} className="w-3.5 h-3.5" />}
                      onClick={(e) => {
                        e.stopPropagation();
                        onStatusChange(product.id, 'reserved');
                      }}
                    >
                      Voltar p/ Reservado
                    </Button>
                  </div>
                ) : (
                  <div className="flex gap-2">
                    {!product.isAvailable && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="flex-1"
                        leftIcon={<FontAwesomeIcon icon={faRotateLeft} className="w-3.5 h-3.5" />}
                        onClick={(e) => {
                          e.stopPropagation();
                          onStatusChange(product.id, 'available');
                        }}
                      >
                        Disponibilizar
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="flex-1 !border-emerald-500/40 !bg-emerald-500/10 !text-emerald-700 dark:!text-emerald-300 hover:!bg-emerald-500/20 hover:!border-emerald-500/60 font-semibold"
                      leftIcon={<FontAwesomeIcon icon={faCircleCheck} className="w-3.5 h-3.5" />}
                      onClick={(e) => {
                        e.stopPropagation();
                        onStatusChange(product.id, 'sold');
                      }}
                    >
                      {product.isReserved ? 'Confirmar venda' : 'Marcar como vendido'}
                    </Button>
                  </div>
                )}
              </div>
            );
          })()}

          {/* Meta */}
          <div className="flex items-center gap-1.5 mt-4 pt-3 border-t border-border text-xs text-text-subtle">
            <FontAwesomeIcon icon={faCalendarDay} className="w-3.5 h-3.5" />
            {new Date(product.createdAt).toLocaleDateString('pt-BR', {
              day: '2-digit',
              month: 'short',
            })}
          </div>
        </div>

        {/* Ações rápidas */}
        {showActions && (
          <div
            className="grid grid-cols-4 gap-1 p-3 bg-surface-sunken/50 border-t border-border"
            onClick={(e) => e.stopPropagation()}
          >
            {onEdit && (
              <Tooltip content="Editar" side="top">
                <IconButton variant="ghost" label="Editar produto" onClick={() => onEdit(product)}>
                  <FontAwesomeIcon icon={faPenToSquare} />
                </IconButton>
              </Tooltip>
            )}
            {onGenerateQR && (
              <Tooltip content={product.qrCodeUrl ? 'Ver QR code' : 'Gerar QR code'} side="top">
                <IconButton
                  variant={product.qrCodeUrl ? 'ghost' : 'primary'}
                  label={product.qrCodeUrl ? 'Ver QR code' : 'Gerar QR code'}
                  onClick={() => onGenerateQR(product)}
                >
                  <FontAwesomeIcon icon={faQrcode} />
                </IconButton>
              </Tooltip>
            )}
            {onDownloadPDF && (
              <Tooltip content="Baixar etiqueta PDF" side="top">
                <IconButton
                  variant="ghost"
                  label="Baixar PDF"
                  onClick={() => onDownloadPDF(product)}
                  disabled={!product.qrCodeUrl}
                >
                  <FontAwesomeIcon icon={faFilePdf} />
                </IconButton>
              </Tooltip>
            )}
            {onDelete && (
              <Tooltip content="Excluir" side="top">
                <IconButton
                  variant="danger"
                  label="Excluir produto"
                  onClick={() => onDelete(product.id)}
                >
                  <FontAwesomeIcon icon={faTrashCan} />
                </IconButton>
              </Tooltip>
            )}
          </div>
        )}
      </Card>

      {lightboxOpen && (
        <ImageLightboxModal
          key={`${product.id}-${activeImgIndex}`}
          isOpen={lightboxOpen}
          images={images}
          initialIndex={activeImgIndex}
          title={product.name}
          onClose={() => setLightboxOpen(false)}
        />
      )}
    </>
  );
}
