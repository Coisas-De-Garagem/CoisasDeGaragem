import { useCallback, useEffect, useMemo, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faTags,
  faDownload,
  faReceipt,
  faMoneyBillWave,
  faClock,
  faCircleCheck,
  faRotateLeft,
  faCheck,
} from '@fortawesome/free-solid-svg-icons';
import { usePurchases } from '@/hooks/usePurchases';
import { useAuthStore } from '@/store/authStore';
import { useUIStore } from '@/store/uiStore';
import { api } from '@/services/api';
import { makeNotifier } from '@/utils/notifications';
import { exportPurchasesToCSV } from '@/utils/export';
import { Card } from '@/components/common/Card';
import { Badge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import { Modal } from '@/components/common/Modal';
import { Alert } from '@/components/common/Alert';
import { DropdownSelect } from '@/components/common/DropdownSelect';
import { Skeleton } from '@/components/common/Skeleton';
import { StatCard } from '@/components/common/StatCard';
import { SearchInput } from '@/components/common/SearchInput';
import { EmptyState } from '@/components/common/EmptyState';
import {
  PageHeaderSkeleton,
  StatGridSkeleton,
  TableSkeleton,
} from '@/components/common/PageSkeletons';
import type { Purchase } from '@/types';

const currency = (value: number | string, curr = 'BRL') =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: curr }).format(Number(value));

const STATUS_LABEL: Record<string, string> = {
  COMPLETED: 'Concluído',
  PENDING: 'Pendente',
  CANCELLED: 'Cancelado',
  REFUNDED: 'Reembolsado',
};

const PAYMENT_LABEL: Record<string, string> = {
  PIX: 'PIX',
  BOLETO: 'Boleto',
  CARD: 'Cartão',
  CASH: 'Dinheiro',
};

function statusVariant(status: string): 'success' | 'warning' | 'error' | 'gray' {
  const upperStatus = status.toUpperCase();
  if (upperStatus === 'COMPLETED') return 'success';
  if (upperStatus === 'PENDING') return 'warning';
  if (upperStatus === 'CANCELLED' || upperStatus === 'REFUNDED') return 'error';
  return 'gray';
}

export default function SalesPage() {
  const { user } = useAuthStore();
  const { purchases, fetchSales } = usePurchases();
  const { addNotification } = useUIStore();
  const notify = useMemo(() => makeNotifier(addNotification), [addNotification]);

  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [dateRange, setDateRange] = useState('all');
  const [selectedSale, setSelectedSale] = useState<Purchase | null>(null);
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);

  const loadSales = useCallback(async () => {
    try {
      await fetchSales({ limit: 100 });
    } catch (error) {
      console.error('Falha ao carregar vendas:', error);
    } finally {
      setLoading(false);
    }
  }, [fetchSales]);

  useEffect(() => {
    loadSales();
  }, [loadSales]);

  const filteredSales = useMemo(() => {
    if (!user) return [];
    const term = searchTerm.trim().toLowerCase();
    return purchases.filter((purchase) => {
      if (purchase.sellerId !== user.id) return false;
      if (term) {
        const matchesId = purchase.id.toLowerCase().includes(term);
        const matchesProduct = (purchase.product?.name || '').toLowerCase().includes(term);
        const matchesBuyer = (purchase.buyer?.name || '').toLowerCase().includes(term);
        if (!matchesId && !matchesProduct && !matchesBuyer) return false;
      }
      if (statusFilter !== 'all' && purchase.status.toUpperCase() !== statusFilter.toUpperCase()) {
        return false;
      }

      if (dateRange !== 'all') {
        const date = new Date(purchase.purchaseDate || purchase.createdAt);
        const now = new Date();
        if (dateRange === 'today' && date.toDateString() !== now.toDateString()) return false;
        else if (dateRange === 'week') {
          const weekAgo = new Date(now);
          weekAgo.setDate(now.getDate() - 7);
          if (date < weekAgo) return false;
        } else if (dateRange === 'month') {
          const monthAgo = new Date(now);
          monthAgo.setMonth(now.getMonth() - 1);
          if (date < monthAgo) return false;
        }
      }
      return true;
    });
  }, [purchases, user, searchTerm, statusFilter, dateRange]);

  const stats = useMemo(() => {
    const completedSales = filteredSales.filter((s) => s.status.toUpperCase() === 'COMPLETED');
    const pending = filteredSales.filter((s) => s.status.toUpperCase() === 'PENDING').length;
    const revenue = completedSales.reduce((acc, curr) => acc + (Number(curr.price) || 0), 0);
    return {
      total: filteredSales.length,
      revenue,
      pending,
      completed: completedSales.length,
    };
  }, [filteredSales]);

  const handleConfirmCash = async (sale: Purchase) => {
    setActionLoadingId(sale.id);
    try {
      const res = await api.confirmCashPurchase(sale.id);
      if (res.success) {
        notify(
          'success',
          'Pagamento confirmado',
          'Venda em dinheiro concluída e contabilizada nos gráficos e métricas.',
        );
        await loadSales();
        if (selectedSale?.id === sale.id) {
          setSelectedSale(res.data);
        }
      } else {
        notify('error', 'Erro', res.error?.message || 'Não foi possível confirmar a venda.');
      }
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleRevertCash = async (sale: Purchase, targetStatus: 'available' | 'reserved') => {
    setActionLoadingId(sale.id);
    try {
      const res = await api.revertCashPurchase(sale.id, targetStatus);
      if (res.success) {
        notify(
          'success',
          'Status revertido',
          targetStatus === 'available'
            ? 'Venda cancelada e produto disponibilizado novamente no catálogo.'
            : 'Produto voltou para reservado (aguardando pagamento em dinheiro).',
        );
        await loadSales();
        if (selectedSale?.id === sale.id) {
          setSelectedSale(res.data);
        }
      } else {
        notify('error', 'Erro', res.error?.message || 'Não foi possível reverter a venda.');
      }
    } finally {
      setActionLoadingId(null);
    }
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <PageHeaderSkeleton />
        <StatGridSkeleton count={4} />
        <Card flush>
          <div className="p-4 flex flex-col md:flex-row gap-3 md:items-center">
            <div className="flex-1">
              <Skeleton height="h-10" rounded="rounded-md" />
            </div>
            <div className="flex flex-col sm:flex-row gap-3">
              <Skeleton height="h-10" width="w-44" rounded="rounded-md" />
              <Skeleton height="h-10" width="w-44" rounded="rounded-md" />
            </div>
          </div>
        </Card>
        <TableSkeleton />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Cabeçalho */}
      <div>
        <h1 className="text-2xl lg:text-3xl font-bold text-text-main">Minhas vendas</h1>
        <p className="text-text-muted mt-1">
          Gerencie vendas online (PIX, Boleto, Cartão) e confirme ou reverta reservas em dinheiro
        </p>
      </div>

      {/* Métricas */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <StatCard
          label="Registros totais"
          value={stats.total}
          tone="primary"
          icon={<FontAwesomeIcon icon={faTags} />}
        />
        <StatCard
          label="Receita confirmada"
          value={currency(stats.revenue)}
          tone="success"
          icon={<FontAwesomeIcon icon={faMoneyBillWave} />}
        />
        <StatCard
          label="Pendentes"
          value={stats.pending}
          tone="warning"
          icon={<FontAwesomeIcon icon={faClock} />}
        />
        <StatCard
          label="Concluídas"
          value={stats.completed}
          tone="info"
          icon={<FontAwesomeIcon icon={faCircleCheck} />}
        />
      </div>

      {/* Filtros */}
      <Card flush overflowVisible className="relative z-40">
        <div className="p-4 flex flex-col md:flex-row gap-3 md:items-center">
          <div className="flex-1">
            <SearchInput
              placeholder="Buscar por produto, comprador ou ID da venda..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              onClear={() => setSearchTerm('')}
            />
          </div>
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="w-full sm:w-48 z-20">
              <DropdownSelect
                value={statusFilter}
                onChange={(v) => setStatusFilter(v)}
                options={[
                  { value: 'all', label: 'Todos os status' },
                  { value: 'COMPLETED', label: 'Concluído' },
                  { value: 'PENDING', label: 'Pendente' },
                  { value: 'CANCELLED', label: 'Cancelado' },
                  { value: 'REFUNDED', label: 'Reembolsado' },
                ]}
              />
            </div>
            <div className="w-full sm:w-48 z-10">
              <DropdownSelect
                value={dateRange}
                onChange={(v) => setDateRange(v)}
                options={[
                  { value: 'all', label: 'Todo o período' },
                  { value: 'today', label: 'Hoje' },
                  { value: 'week', label: 'Última semana' },
                  { value: 'month', label: 'Último mês' },
                ]}
              />
            </div>
            <Button
              variant="outline"
              disabled={filteredSales.length === 0}
              onClick={() => exportPurchasesToCSV(filteredSales)}
              leftIcon={<FontAwesomeIcon icon={faDownload} />}
            >
              Exportar CSV
            </Button>
          </div>
        </div>
      </Card>

      {/* Tabela / lista */}
      <Card flush>
        {filteredSales.length === 0 ? (
          <EmptyState
            icon={<FontAwesomeIcon icon={faReceipt} />}
            title="Nenhuma venda encontrada"
            description="Ainda não há vendas com os filtros selecionados."
          />
        ) : (
          <>
            {/* Desktop: tabela */}
            <div className="hidden md:block overflow-x-auto">
              <table className="min-w-full divide-y divide-border">
                <thead className="bg-surface-sunken/60">
                  <tr>
                    {['Produto', 'Comprador', 'Pagamento', 'Data', 'Valor', 'Status', 'Ações'].map(
                      (h) => (
                        <th
                          key={h}
                          className="px-5 py-3 text-left text-xs font-semibold uppercase tracking-wider text-text-muted"
                        >
                          {h}
                        </th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredSales.map((sale) => {
                    const statusUpper = sale.status.toUpperCase();
                    const methodUpper = (sale.paymentMethod || '').toUpperCase();
                    const isCash = methodUpper === 'CASH';
                    const isWalkIn = sale.buyerId === sale.sellerId;

                    return (
                      <tr key={sale.id} className="hover:bg-surface-hover transition-colors">
                        <td className="px-5 py-3.5 text-sm font-medium text-text-main">
                          <div className="max-w-[200px] truncate">
                            {sale.product?.name || `#${sale.id.slice(-6)}`}
                          </div>
                        </td>
                        <td className="px-5 py-3.5 text-sm text-text-muted whitespace-nowrap">
                          {isWalkIn ? 'Venda presencial' : sale.buyer?.name || 'Comprador'}
                        </td>
                        <td className="px-5 py-3.5 text-sm text-text-main whitespace-nowrap">
                          {PAYMENT_LABEL[methodUpper] || sale.paymentMethod || '—'}
                        </td>
                        <td className="px-5 py-3.5 text-sm text-text-muted whitespace-nowrap">
                          {new Date(sale.purchaseDate || sale.createdAt).toLocaleDateString('pt-BR')}
                        </td>
                        <td className="px-5 py-3.5 text-sm font-semibold text-text-main whitespace-nowrap">
                          {currency(sale.price, sale.currency)}
                        </td>
                        <td className="px-5 py-3.5 whitespace-nowrap">
                          <Badge variant={statusVariant(sale.status)} dot>
                            {STATUS_LABEL[statusUpper] ?? sale.status}
                          </Badge>
                        </td>
                        <td className="px-5 py-3.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {isCash && statusUpper === 'PENDING' && (
                              <Button
                                variant="primary"
                                size="sm"
                                isLoading={actionLoadingId === sale.id}
                                onClick={() => handleConfirmCash(sale)}
                                leftIcon={<FontAwesomeIcon icon={faCheck} />}
                              >
                                Confirmar
                              </Button>
                            )}
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setSelectedSale(sale)}
                            >
                              Detalhes
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile: cards */}
            <ul className="md:hidden divide-y divide-border">
              {filteredSales.map((sale) => {
                const statusUpper = sale.status.toUpperCase();
                const methodUpper = (sale.paymentMethod || '').toUpperCase();
                const isCash = methodUpper === 'CASH';
                const isWalkIn = sale.buyerId === sale.sellerId;

                return (
                  <li key={sale.id} className="p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-text-main truncate">
                          {sale.product?.name || `#${sale.id.slice(-6)}`}
                        </p>
                        <p className="text-xs text-text-muted">
                          {isWalkIn ? 'Venda presencial' : sale.buyer?.name || 'Comprador'} ·{' '}
                          {PAYMENT_LABEL[methodUpper] || sale.paymentMethod || '—'}
                        </p>
                      </div>
                      <Badge variant={statusVariant(sale.status)} dot>
                        {STATUS_LABEL[statusUpper] ?? sale.status}
                      </Badge>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-text-muted">
                        {new Date(sale.purchaseDate || sale.createdAt).toLocaleDateString('pt-BR')}
                      </span>
                      <span className="text-sm font-bold text-text-main">
                        {currency(sale.price, sale.currency)}
                      </span>
                    </div>
                    <div className="flex gap-2 pt-1">
                      {isCash && statusUpper === 'PENDING' && (
                        <Button
                          variant="primary"
                          size="sm"
                          fullWidth
                          isLoading={actionLoadingId === sale.id}
                          onClick={() => handleConfirmCash(sale)}
                          leftIcon={<FontAwesomeIcon icon={faCheck} />}
                        >
                          Confirmar recebimento
                        </Button>
                      )}
                      <Button
                        variant="outline"
                        size="sm"
                        fullWidth
                        onClick={() => setSelectedSale(sale)}
                      >
                        Detalhes
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </Card>

      {/* Modal de Detalhes e Gerenciamento de Status (Dinheiro) */}
      <Modal
        isOpen={Boolean(selectedSale)}
        onClose={() => setSelectedSale(null)}
        title={selectedSale?.product?.name || 'Detalhes da venda'}
        description={
          selectedSale ? `Venda #${selectedSale.id.slice(-8)}` : undefined
        }
        size="md"
      >
        {selectedSale && (() => {
          const statusUpper = selectedSale.status.toUpperCase();
          const methodUpper = (selectedSale.paymentMethod || '').toUpperCase();
          const isCash = methodUpper === 'CASH';
          const isWalkIn = selectedSale.buyerId === selectedSale.sellerId;

          return (
            <div className="space-y-4">
              <div className="rounded-xl bg-surface-sunken/60 border border-border p-4 grid grid-cols-2 gap-3 text-sm">
                <div>
                  <span className="text-xs text-text-muted block">Valor</span>
                  <span className="font-bold text-text-main text-base">
                    {currency(selectedSale.price, selectedSale.currency)}
                  </span>
                </div>
                <div>
                  <span className="text-xs text-text-muted block">Status</span>
                  <Badge variant={statusVariant(selectedSale.status)} dot>
                    {STATUS_LABEL[statusUpper] ?? selectedSale.status}
                  </Badge>
                </div>
                <div>
                  <span className="text-xs text-text-muted block">Forma de pagamento</span>
                  <span className="font-medium text-text-main">
                    {PAYMENT_LABEL[methodUpper] || selectedSale.paymentMethod || '—'}
                  </span>
                </div>
                <div>
                  <span className="text-xs text-text-muted block">Data</span>
                  <span className="font-medium text-text-main">
                    {new Date(selectedSale.purchaseDate || selectedSale.createdAt).toLocaleString(
                      'pt-BR',
                    )}
                  </span>
                </div>
                <div className="col-span-2">
                  <span className="text-xs text-text-muted block">Comprador</span>
                  <span className="font-medium text-text-main">
                    {isWalkIn
                      ? 'Venda presencial registrada pelo vendedor'
                      : `${selectedSale.buyer?.name || 'Comprador'}${
                          selectedSale.buyer?.email ? ` (${selectedSale.buyer.email})` : ''
                        }`}
                  </span>
                </div>
              </div>

              {isCash ? (
                <div className="space-y-2.5 pt-2 border-t border-border">
                  <p className="text-xs font-semibold uppercase tracking-wider text-text-muted">
                    Controle da venda em dinheiro
                  </p>

                  {statusUpper === 'PENDING' && (
                    <div className="flex flex-col sm:flex-row gap-2">
                      <Button
                        variant="primary"
                        fullWidth
                        isLoading={actionLoadingId === selectedSale.id}
                        onClick={() => handleConfirmCash(selectedSale)}
                        leftIcon={<FontAwesomeIcon icon={faCheck} />}
                      >
                        Confirmar recebimento
                      </Button>
                      <Button
                        variant="outline"
                        fullWidth
                        isLoading={actionLoadingId === selectedSale.id}
                        onClick={() => handleRevertCash(selectedSale, 'available')}
                        leftIcon={<FontAwesomeIcon icon={faRotateLeft} />}
                      >
                        Cancelar e disponibilizar
                      </Button>
                    </div>
                  )}

                  {statusUpper === 'COMPLETED' && (
                    <div className="flex flex-col sm:flex-row gap-2">
                      <Button
                        variant="outline"
                        fullWidth
                        isLoading={actionLoadingId === selectedSale.id}
                        onClick={() => handleRevertCash(selectedSale, 'reserved')}
                        leftIcon={<FontAwesomeIcon icon={faRotateLeft} />}
                      >
                        Voltar p/ Reservado
                      </Button>
                      <Button
                        variant="danger"
                        fullWidth
                        isLoading={actionLoadingId === selectedSale.id}
                        onClick={() => handleRevertCash(selectedSale, 'available')}
                        leftIcon={<FontAwesomeIcon icon={faRotateLeft} />}
                      >
                        Voltar p/ Disponível
                      </Button>
                    </div>
                  )}

                  {(statusUpper === 'CANCELLED' || statusUpper === 'REFUNDED') && (
                    <Alert variant="info">
                      Esta venda foi cancelada/reembolsada e não entra nos gráficos de receita.
                    </Alert>
                  )}
                </div>
              ) : (
                <Alert variant="info">
                  Pagamentos via {PAYMENT_LABEL[methodUpper] || methodUpper} são gerenciados
                  automaticamente pela integração AbacatePay (confirmação e estorno via webhook).
                </Alert>
              )}
            </div>
          );
        })()}
      </Modal>
    </div>
  );
}
