import { Fragment, useEffect, useState } from 'react';
import { CheckCheck, Download, Pencil, Plus, RefreshCw, Search, Trash2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { useAppSelector } from '@/app/hooks';
import { Badge } from '@/components/ui/Badge';
import { hasPointsPayment } from '@/lib/pointsPayment';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/ToastProvider';
import { Pagination } from '@/components/ui/Pagination';
import { SearchableSelect } from '@/components/ui/SearchableSelect';
import { useListBusinessesQuery } from '@/features/businesses/businessesApi';
import { useListDeliverersQuery } from '@/features/deliverers/deliverersApi';
import { ORDER_STATUS_LABEL, orderDisplayStatus } from '@/lib/labels';
import { scheduledDeliveryLabel } from '@/lib/scheduledDelivery';
import { exportReportPdf } from '@/lib/pdfExport';
import { ACTIVE_ORDER_STATUSES, OrderStatus, type OrderDTO } from '@/lib/types';
import type { DateRangePreset, ListOrdersParams } from './ordersApi';
import {
  useBulkCompleteOrdersMutation,
  useDeleteOrderMutation,
  useLazyListOrdersQuery,
  useListOrdersQuery,
} from './ordersApi';
import {
  EXPORT_PAGE_SIZE,
  ORDERS_PDF_COLUMNS,
  TooManyOrdersError,
  fetchAllOrders,
  ordersPdfSubtitle,
  ordersPdfTotals,
} from './ordersListPdf';
import { BUSINESS_TIMEZONE } from '@/lib/businessTimezone';

const PAGE_SIZE = 15;
/** La lista se vuelve a pedir sola cada 5 minutos (además del botón de refrescar). */
const AUTO_REFRESH_MS = 5 * 60_000;

type RangeTab = DateRangePreset | 'all';

const RANGE_TABS: { value: RangeTab; label: string }[] = [
  { value: 'today', label: 'Hoy' },
  { value: 'week', label: 'Semana' },
  { value: 'month', label: 'Mes' },
  { value: '6months', label: 'Semestre' },
  { value: 'year', label: 'Año' },
  { value: 'custom', label: 'Fecha' },
  { value: 'all', label: 'Todos' },
];

// Día calendario de hoy en La Habana (YYYY-MM-DD): el negocio opera allá, no en la zona del navegador.
function todayInHavana(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: BUSINESS_TIMEZONE }).format(new Date());
}

// El backend resuelve el día en hora de La Habana a partir de un instante. Se manda el mediodía UTC
// del día elegido para que caiga en ese mismo día calendario sea cual sea la zona del navegador.
function dayToInstant(day: string): string {
  return `${day}T12:00:00.000Z`;
}

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString('es', {
    timeZone: BUSINESS_TIMEZONE,
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function OrdersPage() {
  const currentUser = useAppSelector((state) => state.auth.user);
  const canManage =
    currentUser?.role === 'OWNER' || currentUser?.role === 'ADMIN' || currentUser?.role === 'EMPLOYEE' ||
    currentUser?.role === 'COMMERCIAL';
  const canDelete = currentUser?.role === 'OWNER' || currentUser?.role === 'ADMIN';

  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState<OrderStatus | 'UNACCEPTED' | 'ACCEPTED' | 'ALL'>('ALL');
  const [delivererFilter, setDelivererFilter] = useState<string | null>(null);
  const [businessFilter, setBusinessFilter] = useState<string | null>(null);
  // Por defecto "Hoy" para no ver pedidos viejos mientras se cargan los del día.
  const [rangeTab, setRangeTab] = useState<RangeTab>('today');
  // Rango libre (pestaña "Fecha"): un día, o de "Desde" a "Hasta" (vacío = solo ese día).
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [deletingOrder, setDeletingOrder] = useState<OrderDTO | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkConfirmOpen, setBulkConfirmOpen] = useState(false);
  const [bulkMessage, setBulkMessage] = useState<string | null>(null);

  useEffect(() => {
    const timeout = setTimeout(() => setSearch(searchInput.trim()), 350);
    return () => clearTimeout(timeout);
  }, [searchInput]);

  useEffect(() => {
    setPage(1);
    setSelectedIds(new Set());
    setBulkMessage(null);
  }, [statusFilter, delivererFilter, businessFilter, rangeTab, dateFrom, dateTo, search]);

  const { data: deliverersData } = useListDeliverersQuery(
    { pageSize: 100, active: true },
    { skip: !canManage },
  );
  const delivererOptions = (deliverersData?.data ?? []).map((d) => ({
    value: d.id,
    label: d.name,
  }));

  // Todos los negocios (también los inactivos: un pedido viejo puede ser de uno que ya no está activo).
  const { data: businessesData } = useListBusinessesQuery({ pageSize: 100 }, { skip: !canManage });
  const businessOptions = (businessesData?.data ?? []).map((b) => ({
    value: b.id,
    label: b.name,
  }));

  // Los filtros activos, sin paginación: los usa la lista y también el PDF de todos los pedidos filtrados.
  const filterParams: ListOrdersParams = {
    status:
      statusFilter === 'ALL' || statusFilter === 'UNACCEPTED' || statusFilter === 'ACCEPTED'
        ? undefined
        : statusFilter,
    acceptance:
      statusFilter === 'UNACCEPTED' || statusFilter === 'ACCEPTED' ? statusFilter : undefined,
    delivererId: canManage ? (delivererFilter ?? undefined) : undefined,
    businessId: canManage ? (businessFilter ?? undefined) : undefined,
    range: rangeTab === 'all' ? undefined : rangeTab,
    ...(rangeTab === 'custom' && dateFrom
      ? { from: dayToInstant(dateFrom), to: dayToInstant(dateTo || dateFrom) }
      : {}),
    search: search || undefined,
  };

  const { data, isLoading, isFetching, refetch } = useListOrdersQuery(
    { page, pageSize: PAGE_SIZE, ...filterParams },
    { pollingInterval: AUTO_REFRESH_MS },
  );

  // Contador de pedidos del día (independiente de los filtros de la lista): una consulta de una sola
  // fila, solo se usa su total. El backend ya acota por las ciudades del usuario.
  const { data: todayData } = useListOrdersQuery(
    { page: 1, pageSize: 1, range: 'today' },
    { pollingInterval: AUTO_REFRESH_MS },
  );

  const { showToast } = useToast();
  const [fetchOrdersPage] = useLazyListOrdersQuery();
  const [isExportingPdf, setIsExportingPdf] = useState(false);

  async function handleExportPdf() {
    setIsExportingPdf(true);
    try {
      const rows = await fetchAllOrders((p) =>
        fetchOrdersPage({ ...filterParams, page: p, pageSize: EXPORT_PAGE_SIZE }).unwrap(),
      );
      const rangeLabel =
        rangeTab === 'custom'
          ? dateFrom
            ? `Fecha: ${dateFrom}${dateTo && dateTo !== dateFrom ? ` a ${dateTo}` : ''}`
            : 'Todos los pedidos'
          : rangeTab === 'all'
            ? 'Todos los pedidos'
            : (RANGE_TABS.find((tab) => tab.value === rangeTab)?.label ?? '');
      await exportReportPdf({
        title: 'Pedidos',
        subtitle: ordersPdfSubtitle({
          rangeLabel,
          status:
            statusFilter === 'ALL'
              ? null
              : statusFilter === 'UNACCEPTED'
                ? 'Por aceptar'
                : statusFilter === 'ACCEPTED'
                  ? 'Por confirmar'
                  : ORDER_STATUS_LABEL[statusFilter],
          businessName: businessOptions.find((b) => b.value === businessFilter)?.label,
          delivererName: delivererOptions.find((d) => d.value === delivererFilter)?.label,
          search,
        }),
        fileName: `traelo-pedidos-${todayInHavana()}`,
        columns: ORDERS_PDF_COLUMNS,
        rows,
        totals: rows.length > 0 ? ordersPdfTotals(rows) : undefined,
        emptyMessage: 'No hay pedidos con estos filtros.',
      });
    } catch (error) {
      showToast(
        error instanceof TooManyOrdersError ? error.message : 'No se pudo generar el PDF. Intenta de nuevo.',
        'error',
      );
    } finally {
      setIsExportingPdf(false);
    }
  }

  const [deleteOrder, { isLoading: isDeleting }] = useDeleteOrderMutation();
  const [bulkCompleteOrders, { isLoading: isBulkCompleting }] = useBulkCompleteOrdersMutation();

  async function handleConfirmDelete() {
    if (!deletingOrder) return;
    await deleteOrder(deletingOrder.id).unwrap();
    setDeletingOrder(null);
  }

  const rowsForBulk = data?.data ?? [];
  // Cualquier estado activo previo a COMPLETED/CANCELLED puede marcarse como completado, en
  // bulto o individualmente (ver ACTIVE_ORDER_STATUSES / bulkCompleteOrders en el backend).
  const eligibleIds = rowsForBulk
    .filter((o) => ACTIVE_ORDER_STATUSES.includes(o.status))
    .map((o) => o.id);
  const selectedEligibleCount = eligibleIds.filter((id) => selectedIds.has(id)).length;
  const allEligibleSelected = eligibleIds.length > 0 && selectedEligibleCount === eligibleIds.length;

  function toggleSelectAll() {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allEligibleSelected) {
        eligibleIds.forEach((id) => next.delete(id));
      } else {
        eligibleIds.forEach((id) => next.add(id));
      }
      return next;
    });
  }

  function toggleSelectOne(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  async function handleConfirmBulkComplete() {
    const ids = Array.from(selectedIds);
    const { data: result } = await bulkCompleteOrders(ids).unwrap();
    setSelectedIds(new Set());
    setBulkConfirmOpen(false);
    setBulkMessage(
      result.skipped.length === 0
        ? `${result.completed.length} pedido(s) completado(s).`
        : `${result.completed.length} completado(s), ${result.skipped.length} no estaban en estado Asignado.`,
    );
  }

  const columnCount = canManage ? 10 : 9;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h1 className="text-xl font-semibold text-slate-900">Pedidos</h1>
          {todayData && (
            <span
              title="Pedidos de hoy (según las ciudades a las que tienes acceso)"
              className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700"
            >
              Hoy: {todayData.meta.total}
            </span>
          )}
          <button
            type="button"
            onClick={() => void refetch()}
            disabled={isFetching}
            title="Refrescar pedidos"
            aria-label="Refrescar pedidos"
            className="rounded-lg border border-slate-200 bg-white p-2 text-slate-600 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RefreshCw className={clsx('h-4 w-4', isFetching && 'animate-spin')} />
          </button>
        </div>
        <div className="flex items-center gap-2">
          {canManage && selectedIds.size > 0 && (
            <Button type="button" variant="secondary" onClick={() => setBulkConfirmOpen(true)}>
              <CheckCheck className="h-4 w-4" />
              Completar seleccionados ({selectedIds.size})
            </Button>
          )}
          {canManage && (
            <Button type="button" variant="secondary" isLoading={isExportingPdf} onClick={handleExportPdf}>
              <Download className="h-4 w-4" />
              PDF
            </Button>
          )}
          {canManage && (
            <Link to="/orders/new">
              <Button type="button">
                <Plus className="h-4 w-4" />
                Nuevo pedido
              </Button>
            </Link>
          )}
        </div>
      </div>

      {bulkMessage && (
        <div className="flex items-center justify-between rounded-lg border border-brand-200 bg-brand-50 px-4 py-2 text-sm text-brand-700">
          <span>{bulkMessage}</span>
          <button type="button" onClick={() => setBulkMessage(null)} className="text-brand-500 hover:text-brand-700">
            ✕
          </button>
        </div>
      )}

      <div className="flex w-fit gap-1 rounded-lg border border-slate-200 bg-white p-1">
        {RANGE_TABS.map((tab) => (
          <button
            key={tab.value}
            type="button"
            onClick={() => {
              setRangeTab(tab.value);
              if (tab.value === 'custom' && !dateFrom) setDateFrom(todayInHavana());
            }}
            className={clsx(
              'rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
              rangeTab === tab.value
                ? 'bg-brand-600 text-white'
                : 'text-slate-600 hover:bg-slate-100',
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {rangeTab === 'custom' && (
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1.5 text-sm font-medium text-slate-700">
            Desde
            <input
              type="date"
              value={dateFrom}
              max={todayInHavana()}
              onChange={(e) => {
                setDateFrom(e.target.value);
                // "Hasta" nunca puede quedar antes que "Desde".
                if (dateTo && e.target.value > dateTo) setDateTo(e.target.value);
              }}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
            />
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-medium text-slate-700">
            Hasta (opcional)
            <input
              type="date"
              value={dateTo}
              min={dateFrom || undefined}
              max={todayInHavana()}
              onChange={(e) => setDateTo(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
            />
          </label>
          <p className="pb-2 text-sm text-slate-500">
            {dateFrom
              ? dateTo && dateTo !== dateFrom
                ? 'Pedidos de ese rango de días.'
                : 'Pedidos de ese día.'
              : 'Elegí un día para ver sus pedidos.'}
          </p>
        </div>
      )}

      <div className="flex flex-wrap items-end gap-3">
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Buscar por cliente…"
            className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-sm text-slate-700 focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
        >
          <option value="ALL">Todos los estados</option>
          {Object.values(OrderStatus).map((status) =>
            status === 'ASSIGNED' ? (
              <Fragment key={status}>
                <option value="UNACCEPTED">Por aceptar</option>
                <option value="ACCEPTED">Por confirmar</option>
              </Fragment>
            ) : (
              <option key={status} value={status}>
                {ORDER_STATUS_LABEL[status]}
              </option>
            ),
          )}
        </select>
        {canManage && (
          <div className="w-56">
            <SearchableSelect
              label=""
              value={delivererFilter}
              onChange={setDelivererFilter}
              options={delivererOptions}
              placeholder="Todos los mensajeros"
            />
          </div>
        )}
        {canManage && (
          <div className="w-56">
            <SearchableSelect
              label=""
              value={businessFilter}
              onChange={setBusinessFilter}
              options={businessOptions}
              placeholder="Todos los negocios"
            />
          </div>
        )}
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
            <tr>
              {canManage && (
                <th className="px-4 py-3 font-medium">
                  <input
                    type="checkbox"
                    className="accent-brand-600"
                    checked={allEligibleSelected}
                    disabled={eligibleIds.length === 0}
                    onChange={toggleSelectAll}
                    aria-label="Seleccionar todos los pedidos asignados de esta página"
                  />
                </th>
              )}
              <th className="px-4 py-3 font-medium">#</th>
              <th className="px-4 py-3 font-medium">Cliente</th>
              <th className="px-4 py-3 font-medium">Dirección</th>
              <th className="px-4 py-3 font-medium">Mensajero</th>
              <th className="px-4 py-3 font-medium">Estado</th>
              <th className="px-4 py-3 font-medium">Mensajería</th>
              <th className="px-4 py-3 font-medium">Total</th>
              <th className="px-4 py-3 font-medium">Fecha</th>
              {canManage && <th className="px-4 py-3 font-medium">Acciones</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {isLoading && (
              <tr>
                <td colSpan={columnCount} className="px-4 py-8 text-center text-slate-400">
                  Cargando…
                </td>
              </tr>
            )}
            {!isLoading && (data?.data.length ?? 0) === 0 && (
              <tr>
                <td colSpan={columnCount} className="px-4 py-8 text-center text-slate-400">
                  No hay pedidos que coincidan con los filtros.
                </td>
              </tr>
            )}
            {data?.data.map((order) => (
              <tr key={order.id} className="text-slate-700">
                {canManage && (
                  <td className="px-4 py-3">
                    {ACTIVE_ORDER_STATUSES.includes(order.status) && (
                      <input
                        type="checkbox"
                        className="accent-brand-600"
                        checked={selectedIds.has(order.id)}
                        onChange={() => toggleSelectOne(order.id)}
                        aria-label={`Seleccionar pedido #${order.orderNumber}`}
                      />
                    )}
                  </td>
                )}
                <td className="px-4 py-3">
                  <Link
                    to={`/orders/${order.id}`}
                    className="font-medium text-slate-900 hover:text-brand-700 hover:underline"
                  >
                    #{order.orderNumber}
                  </Link>
                </td>
                <td className="px-4 py-3">{order.customerName}</td>
                <td className="max-w-xs truncate px-4 py-3" title={order.customerAddress}>
                  {order.customerAddress}
                </td>
                <td className="px-4 py-3">{order.delivererName ?? '—'}</td>
                <td className="px-4 py-3">
                  <div className="flex flex-wrap items-center gap-1">
                    <Badge tone={orderDisplayStatus(order).tone}>
                      {orderDisplayStatus(order).label}
                    </Badge>
                    {order.pausedAt && <Badge tone="amber">Pausado</Badge>}
                    {hasPointsPayment(order) && (
                      <Badge tone="amber">Puntos: -{order.pointsDiscount ?? 0} CUP</Badge>
                    )}
                    {scheduledDeliveryLabel(order.scheduledFor) && (
                      <Badge tone="brand">Para: {scheduledDeliveryLabel(order.scheduledFor)}</Badge>
                    )}
                  </div>
                </td>
                <td className="px-4 py-3">{order.deliveryFee} CUP</td>
                <td className="px-4 py-3 font-medium text-slate-900">{order.total} CUP</td>
                <td className="px-4 py-3 text-slate-500">{formatDateTime(order.orderDate)}</td>
                {canManage && (
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1">
                      <Link to={`/orders/${order.id}/edit`}>
                        <Button type="button" variant="ghost">
                          <Pencil className="h-4 w-4" />
                          Editar
                        </Button>
                      </Link>
                      {canDelete && order.status !== 'COMPLETED' && (
                        <Button
                          type="button"
                          variant="ghost"
                          onClick={() => setDeletingOrder(order)}
                        >
                          <Trash2 className="h-4 w-4" />
                          Eliminar
                        </Button>
                      )}
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        {data && <Pagination meta={data.meta} onPageChange={setPage} />}
      </div>
      {isFetching && !isLoading && <p className="text-xs text-slate-400">Actualizando…</p>}

      {deletingOrder && (
        <ConfirmDialog
          title="Eliminar pedido"
          description={`El pedido #${deletingOrder.orderNumber} de ${deletingOrder.customerName} se va a eliminar para siempre. ¿Confirmás?`}
          confirmLabel="Eliminar"
          isLoading={isDeleting}
          onConfirm={handleConfirmDelete}
          onCancel={() => setDeletingOrder(null)}
        />
      )}

      {bulkConfirmOpen && (
        <ConfirmDialog
          title="Completar pedidos"
          description={`Se van a marcar ${selectedIds.size} pedido(s) como completados. ¿Confirmás?`}
          confirmLabel="Completar"
          variant="primary"
          isLoading={isBulkCompleting}
          onConfirm={handleConfirmBulkComplete}
          onCancel={() => setBulkConfirmOpen(false)}
        />
      )}
    </div>
  );
}
