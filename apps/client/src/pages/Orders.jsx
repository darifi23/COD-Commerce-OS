import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Copy, Download, FileUp, ShoppingCart, Upload } from 'lucide-react';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { useLanguage } from '../i18n/LanguageContext';
import { orderService } from '../services/orders';
import { importService, isImportTerminal } from '../services/imports';
import { storeService } from '../services/stores';
import { canBulk, canManageImports, canManageOrders } from '../lib/permissions';
import {
  ORDER_SORTS,
  ORDER_STATUSES,
  ORDER_STATUS_VARIANTS,
  PAYMENT_STATUSES,
  PAYMENT_STATUS_VARIANTS,
  SHIPPING_STATUSES,
  SHIPPING_STATUS_VARIANTS,
} from '../lib/orderStatus';
import {
  Badge,
  Button,
  Card,
  Checkbox,
  EmptyState,
  FilterBar,
  FormField,
  Input,
  LoadingState,
  Modal,
  ModalFooter,
  Notice,
  Pagination,
  Select,
  Spinner,
  StatusBadge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableSkeleton,
  TabPanel,
  Tabs,
} from '../components/ui';
import {
  apiErrorMessage,
  customerDisplayName,
  formatDate,
  formatDateTime,
  formatMoney,
  cn,
  dateLocale as uiDateLocale, localizedServerText } from '../lib/utils';
import { useListParams } from '../hooks/useListParams';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { dateRangeError } from '../lib/dates';

// Orders (Phase 2) — docs/API_DOCUMENTATION.md §8.
// Filters map 1:1 to the documented query params; export honours the same
// filters; bulk actions are Manager+ and report per-order results; the CSV
// import is a background job polled until it reaches a terminal status.

const ORDER_SOURCES = ['manual', 'website', 'youcan', 'shopify', 'whatsapp', 'instagram', 'csv'];

const SORT_OPTIONS = [
  { value: '-createdAt', labelKey: 'orders.sortNewest' },
  { value: 'createdAt', labelKey: 'orders.sortOldest' },
  { value: '-totalMinor', labelKey: 'orders.sortAmountDesc' },
  { value: 'totalMinor', labelKey: 'orders.sortAmountAsc' },
  { value: 'status', labelKey: 'orders.sortStatus' },
  { value: '-updatedAt', labelKey: 'orders.sortUpdated' },
];

function emptyFilters() {
  return {
    search: '',
    status: 'all',
    paymentStatus: 'all',
    shippingStatus: 'all',
    city: '',
    storeId: 'all',
    source: 'all',
    customerId: '',
    startDate: '',
    endDate: '',
    sort: '-createdAt',
  };
}

export function Orders() {
  const { currentWorkspaceId, role } = useWorkspace();
  const { t, tn, locale } = useLanguage();
  const queryClient = useQueryClient();
  // UX-03: list state (filters, page, tab) lives in the URL, so refresh
  // and back-navigation preserve it. The Customers page still links here
  // with ?customerId= — useListParams reads it as the initial value.
  const [params, setParams] = useListParams({ ...emptyFilters(), page: '1', view: 'list' });
  const filters = params;
  const page = Number(params.page) || 1;
  const view = params.view === 'duplicates' ? 'duplicates' : 'list';
  const setView = (next) => setParams({ view: next });
  const [selected, setSelected] = useState(() => new Set());
  const [bulkAction, setBulkAction] = useState(null); // 'confirm' | 'cancel' | 'add_tag'
  const [bulkResults, setBulkResults] = useState(null);
  const [importOpen, setImportOpen] = useState(false);
  // DIAG-45: on phones the 9 filter controls stack ~2 viewports tall
  // before the table; they hide behind a disclosure below sm and are
  // always visible on larger screens.
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [importJobId, setImportJobId] = useState(null);
  const [actionError, setActionError] = useState('');
  const [actionNotice, setActionNotice] = useState('');
  const [exporting, setExporting] = useState(false);

  const canManage = canManageOrders(role);
  const canDoBulk = canBulk(role);
  const canImport = canManageImports(role);

  const setFilter = (key, value) => setParams({ [key]: value });

  // UX-04: the search value is debounced ~300ms before it enters the
  // query key, so typing does not fire one request per keystroke.
  const debouncedSearch = useDebouncedValue(filters.search);
  const rangeError = dateRangeError(filters.startDate, filters.endDate);

  const activeFilters = useMemo(() => {
    const f = filters;
    return {
      search: debouncedSearch.trim() || undefined,
      status: f.status === 'all' ? undefined : f.status,
      paymentStatus: f.paymentStatus === 'all' ? undefined : f.paymentStatus,
      shippingStatus: f.shippingStatus === 'all' ? undefined : f.shippingStatus,
      city: f.city.trim() || undefined,
      storeId: f.storeId === 'all' ? undefined : f.storeId,
      source: f.source === 'all' ? undefined : f.source,
      customerId: f.customerId.trim() || undefined,
      startDate: f.startDate || undefined,
      endDate: f.endDate || undefined,
      sort: ORDER_SORTS.includes(f.sort) ? f.sort : '-createdAt',
    };
  }, [filters, debouncedSearch]);

  // A filtered-empty list is not the same as a truly empty workspace:
  // the empty state must not say "No orders yet" when filters are active.
  const hasActiveFilters = Object.entries(activeFilters).some(
    ([key, value]) => key !== 'sort' && value !== undefined,
  );

  const ordersQuery = useQuery({
    queryKey: ['orders', currentWorkspaceId, page, activeFilters],
    queryFn: () => orderService.list({ page, limit: 20, ...activeFilters }),
    enabled: Boolean(currentWorkspaceId) && view === 'list',
    staleTime: 15 * 1000,
  });
  // List envelopes carry the bare array in `data` (§1.5).
  const orders = ordersQuery.data?.data ?? [];
  const meta = ordersQuery.data?.meta || null;

  const storesQuery = useQuery({
    queryKey: ['stores', currentWorkspaceId],
    queryFn: () => storeService.list({ page: 1, limit: 100 }),
    enabled: Boolean(currentWorkspaceId),
    retry: false,
    staleTime: 60 * 1000,
  });
  // Stores list envelope also carries the bare array in `data`.
  const stores = storesQuery.data?.data ?? [];

  const orderById = useMemo(() => {
    const map = new Map();
    for (const o of orders) map.set(o.id, o);
    return map;
  }, [orders]);

  const toggleSelect = (id) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const toggleSelectAll = () => {
    setSelected((prev) => {
      const allSelected = orders.length > 0 && orders.every((o) => prev.has(o.id));
      if (allSelected) return new Set();
      return new Set(orders.map((o) => o.id));
    });
  };
  const selectedIds = [...selected];

  const tagSchema = useMemo(
    () => z.object({ tag: z.string().min(1, t('validation.required')).max(50) }),
    [t],
  );
  const tagForm = useForm({ resolver: zodResolver(tagSchema), defaultValues: { tag: '' } });

  const bulkMutation = useMutation({
    mutationFn: ({ action, params }) => orderService.bulk(action, selectedIds, params),
    onSuccess: (data) => {
      const results = data?.results || [];
      const summary = data?.summary || {
        succeeded: results.filter((r) => r.success).length,
        failed: results.filter((r) => !r.success).length,
      };
      setBulkResults({ results, summary });
      setActionNotice(t('orders.bulkDone', { succeeded: summary.succeeded, failed: summary.failed }));
      setActionError('');
      setBulkAction(null);
      setSelected(new Set());
      tagForm.reset();
      queryClient.invalidateQueries({ queryKey: ['orders', currentWorkspaceId] });
    },
    onError: (err) => {
      setActionError(apiErrorMessage(err, t('errors.serverError')));
      setBulkAction(null);
    },
  });

  const runBulk = (action, params) => bulkMutation.mutate({ action, params });

  const exportMutation = useMutation({
    mutationFn: () => orderService.exportCsv(activeFilters),
    onSuccess: () => setActionError(''),
    onError: (err) => setActionError(apiErrorMessage(err, t('errors.serverError'))),
  });
  const handleExport = async () => {
    setExporting(true);
    try {
      await exportMutation.mutateAsync();
    } finally {
      setExporting(false);
    }
  };

  const clearFilters = () => setParams({ ...emptyFilters(), page: '1' });

  const dateLocale = uiDateLocale(locale);
  const allSelected = orders.length > 0 && orders.every((o) => selected.has(o.id));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="page-title">{t('orders.title')}</h1>
          <p className="page-subtitle">{t('orders.subtitle')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canImport ? (
            <Button variant="outline" onClick={() => setImportOpen(true)}>
              <Upload className="h-4 w-4" aria-hidden="true" />
              {t('orders.importCsv')}
            </Button>
          ) : null}
          {canDoBulk ? (
            <Button variant="outline" onClick={handleExport} disabled={exporting || exportMutation.isPending}>
              <Download className="h-4 w-4" aria-hidden="true" />
              {exporting ? t('orders.exporting') : t('orders.exportCsv')}
            </Button>
          ) : null}
        </div>
      </div>

      {/* DIAG-03: one shared Tabs primitive (proper tab/tabpanel ARIA,
          keyboard nav, 44px touch targets on phones). Tab/panel ids are
          unchanged, so the URL-synced `view` param (UX-03) keeps working. */}
      <Tabs
        tabs={[
          { key: 'list', label: t('orders.title') },
          { key: 'duplicates', label: t('orders.duplicates'), icon: Copy },
        ]}
        value={view}
        onChange={setView}
        ariaLabel={t('orders.title')}
        idPrefix="orders"
      />

      {!canManage ? <Notice tone="warning">{t('orders.cannotManage')}</Notice> : null}
      {actionError ? <Notice tone="error">{actionError}</Notice> : null}
      {actionNotice ? <Notice tone="success">{actionNotice}</Notice> : null}

      {view === 'duplicates' ? (
        <TabPanel idPrefix="orders" tabKey="duplicates">
          <DuplicateReview
            onResolved={() => queryClient.invalidateQueries({ queryKey: ['orders', currentWorkspaceId] })}
          />
        </TabPanel>
      ) : (
        <TabPanel idPrefix="orders" tabKey="list">
          <Card>
            {/* Filters — collapsible on phones (DIAG-45) */}
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3 sm:hidden dark:border-ink-800">
              <span className="text-sm font-medium text-slate-900 dark:text-slate-100">{t('orders.filters')}</span>
              <Button variant="outline" size="sm" aria-expanded={filtersOpen} aria-controls="orders-filters" onClick={() => setFiltersOpen((v) => !v)}>
                {filtersOpen ? t('orders.hideFilters') : t('orders.showFilters')}
              </Button>
            </div>
            <div id="orders-filters" className={cn('space-y-3 border-b border-slate-100 px-4 py-3 dark:border-ink-800', !filtersOpen && 'hidden sm:block')}>
              {/* DIAG-04: one shared FilterBar (search + selects use the
                  shared Select; dates/text are FilterBar entries). The
                  DIAG-45 collapsible wrapper above is untouched. */}
              <FilterBar
                search={{
                  value: filters.search,
                  onChange: (value) => setFilter('search', value),
                  placeholder: t('orders.searchPlaceholder'),
                }}
                filters={[
                  {
                    key: 'status',
                    label: t('orders.status'),
                    value: filters.status,
                    onChange: (value) => setFilter('status', value),
                    options: [
                      { value: 'all', label: t('orders.allStatuses') },
                      ...ORDER_STATUSES.map((s) => ({ value: s, label: t(`orderStatuses.${s}`) })),
                    ],
                  },
                  {
                    key: 'paymentStatus',
                    label: t('orders.paymentStatus'),
                    value: filters.paymentStatus,
                    onChange: (value) => setFilter('paymentStatus', value),
                    options: [
                      { value: 'all', label: t('common.all') },
                      ...PAYMENT_STATUSES.map((s) => ({ value: s, label: t(`paymentStatuses.${s}`) })),
                    ],
                  },
                  {
                    key: 'sort',
                    label: t('orders.sortBy'),
                    value: filters.sort,
                    onChange: (value) => setFilter('sort', value),
                    options: SORT_OPTIONS.map((o) => ({ value: o.value, label: t(o.labelKey) })),
                  },
                  {
                    key: 'city',
                    label: t('orders.city'),
                    type: 'text',
                    value: filters.city,
                    onChange: (value) => setFilter('city', value),
                    placeholder: t('orders.allCities'),
                    inputClassName: 'w-32',
                  },
                  {
                    key: 'store',
                    label: t('orders.store'),
                    value: filters.storeId,
                    onChange: (value) => setFilter('storeId', value),
                    options: [
                      { value: 'all', label: t('orders.allStores') },
                      ...stores.map((s) => ({ value: s.id, label: s.name })),
                    ],
                  },
                  {
                    key: 'source',
                    label: t('orders.source'),
                    value: filters.source,
                    onChange: (value) => setFilter('source', value),
                    options: [
                      { value: 'all', label: t('orders.allSources') },
                      ...ORDER_SOURCES.map((s) => ({ value: s, label: t(`orderSources.${s}`) })),
                    ],
                  },
                  {
                    key: 'shippingStatus',
                    label: t('orders.shippingStatus'),
                    value: filters.shippingStatus,
                    onChange: (value) => setFilter('shippingStatus', value),
                    options: [
                      { value: 'all', label: t('common.all') },
                      ...SHIPPING_STATUSES.map((s) => ({ value: s, label: t(`shippingStatuses.${s}`) })),
                    ],
                  },
                  {
                    key: 'startDate',
                    label: t('orders.from'),
                    type: 'date',
                    value: filters.startDate,
                    onChange: (value) => setFilter('startDate', value),
                    max: filters.endDate || undefined,
                  },
                  {
                    key: 'endDate',
                    label: t('orders.to'),
                    type: 'date',
                    value: filters.endDate,
                    onChange: (value) => setFilter('endDate', value),
                    min: filters.startDate || undefined,
                  },
                ]}
              >
                <Button variant="ghost" size="sm" onClick={clearFilters}>
                  {t('orders.clearFilters')}
                </Button>
              </FilterBar>
              {rangeError ? <Notice tone="error">{t(rangeError)}</Notice> : null}
            </div>

            {/* Bulk bar */}
            {canDoBulk && selectedIds.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 bg-brand-50/50 px-4 py-2 dark:border-ink-800 dark:bg-brand-500/5">
                <span className="text-sm font-medium text-slate-700 dark:text-slate-200">
                  {tn('orders.selected', selectedIds.length)}
                </span>
                <Button size="sm" onClick={() => setBulkAction('confirm')}>
                  {t('orders.confirmSelected')}
                </Button>
                <Button size="sm" variant="outline" onClick={() => setBulkAction('cancel')}>
                  {t('orders.cancelSelected')}
                </Button>
                <Button size="sm" variant="outline" onClick={() => setBulkAction('add_tag')}>
                  {t('orders.addTagSelected')}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
                  {t('common.clear')}
                </Button>
              </div>
            ) : null}
            {canManage && !canDoBulk ? (
              <p className="border-b border-slate-100 px-4 py-2 text-xs text-slate-500 dark:border-ink-800 dark:text-slate-400">
                {t('orders.cannotBulk')}
              </p>
            ) : null}

            {/* Bulk results */}
            {bulkResults ? (
              <div className="border-b border-slate-100 px-4 py-3 dark:border-ink-800" role="status">
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {t('orders.bulkResults')} — {t('orders.succeeded')}: {bulkResults.summary.succeeded} ·{' '}
                  {t('orders.failed')}: {bulkResults.summary.failed}
                </p>
                <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto text-sm">
                  {bulkResults.results.map((r) => {
                    const order = orderById.get(r.orderId);
                    return (
                      <li key={r.orderId} className="flex flex-wrap items-center gap-2">
                        <Badge variant={r.success ? 'success' : 'danger'}>
                          {r.success ? t('orders.succeeded') : t('orders.failed')}
                        </Badge>
                        <span className="font-medium">{order?.orderNumber || r.orderId}</span>
                        {!r.success && r.error ? (
                          <span className="text-red-600 dark:text-red-400">{apiErrorMessage(typeof r.error === 'object' ? r.error : { message: r.error }, t('errors.serverError'))}</span>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
                <Button variant="ghost" size="sm" className="mt-2" onClick={() => setBulkResults(null)}>
                  {t('common.close')}
                </Button>
              </div>
            ) : null}

            {ordersQuery.isPending ? (
              <TableSkeleton label={t('common.loading')} className="px-4 py-4" />
            ) : ordersQuery.isError ? (
              <div className="px-4 py-12 text-center">
                <p role="alert" className="text-sm text-red-600 dark:text-red-400">
                  {apiErrorMessage(ordersQuery.error, t('errors.serverError'))}
                </p>
                <Button variant="outline" size="sm" className="mt-4" onClick={() => ordersQuery.refetch()}>
                  {t('common.retry')}
                </Button>
              </div>
            ) : orders.length === 0 ? (
              <EmptyState
                icon={ShoppingCart}
                title={t(hasActiveFilters ? 'orders.noMatchingOrders' : 'orders.noOrders')}
                description={t(hasActiveFilters ? 'orders.noMatchingOrdersHint' : 'orders.noOrdersHint')}
                action={
                  !hasActiveFilters && canImport ? (
                    <Button onClick={() => setImportOpen(true)} aria-label={t('orders.importCsvEmptyLabel')}>
                      {t('orders.importCsv')}
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <>
                <Table>
                  <TableHeader>
                    <TableRow>
                      {canDoBulk ? (
                        <TableHead>
                          <Checkbox
                            checked={allSelected}
                            onChange={toggleSelectAll}
                            aria-label={t('orders.selectAll')}
                          />
                        </TableHead>
                      ) : null}
                      <TableHead>{t('orders.orderNumber')}</TableHead>
                      <TableHead>{t('orders.customer')}</TableHead>
                      <TableHead>{t('orders.city')}</TableHead>
                      <TableHead>{t('orders.status')}</TableHead>
                      <TableHead>{t('orders.paymentStatus')}</TableHead>
                      <TableHead>{t('orders.total')}</TableHead>
                      <TableHead>{t('orders.createdAt')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {orders.map((o) => {
                      const customer = o.customer || o.customerSnapshot || {};
                      const name = customerDisplayName(customer);
                      const codAmount = o.codAmountMinor ?? o.totalMinor;
                      return (
                        <TableRow key={o.id}>
                          {canDoBulk ? (
                            <TableCell>
                              <Checkbox
                                checked={selected.has(o.id)}
                                onChange={() => toggleSelect(o.id)}
                                aria-label={`${t('orders.orderNumber')} ${o.orderNumber || o.id}`}
                              />
                            </TableCell>
                          ) : null}
                          <TableCell>
                            <Link
                              to={`/orders/${o.id}`}
                              className="focus-ring rounded font-medium text-brand-700 hover:text-brand-800"
                            >
                              {o.orderNumber || o.id}
                            </Link>
                            {o.duplicateOfOrderId ? (
                              <Badge variant="warning" className="ms-2">
                                {t('orders.possibleDuplicate')}
                              </Badge>
                            ) : null}
                          </TableCell>
                          <TableCell>
                            <span className="block font-medium text-slate-900 dark:text-slate-100">
                              {name}
                            </span>
                            <span className="block text-xs text-slate-500" dir="ltr">
                              {customer.phone || ''}
                            </span>
                          </TableCell>
                          <TableCell>{o.city || customer.city || '—'}</TableCell>
                          <TableCell>
                            <StatusBadge
                              value={o.status}
                              label={t(`orderStatuses.${o.status}`)}
                              map={ORDER_STATUS_VARIANTS}
                            />
                          </TableCell>
                          <TableCell>
                            <StatusBadge
                              value={o.paymentStatus}
                              label={t(`paymentStatuses.${o.paymentStatus}`)}
                              map={PAYMENT_STATUS_VARIANTS}
                            />
                          </TableCell>
                          <TableCell dir="ltr" className="whitespace-nowrap font-medium">
                            {Number.isInteger(codAmount)
                              ? formatMoney(codAmount, o.currency || 'MAD', locale)
                              : '—'}
                          </TableCell>
                          <TableCell className="whitespace-nowrap">
                            {o.createdAt ? formatDateTime(o.createdAt, { locale: dateLocale }) : '—'}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
                <Pagination meta={meta} onPageChange={(p) => setParams({ page: String(p) })} t={t} />
              </>
            )}
          </Card>
        </TabPanel>
      )}

      {/* Bulk confirm / cancel */}
      <Modal
        open={bulkAction === 'confirm' || bulkAction === 'cancel'}
        onClose={() => setBulkAction(null)}
        title={bulkAction === 'confirm' ? t('orders.bulkConfirmTitle') : t('orders.bulkCancelTitle')}
      >
        <p className="text-sm text-slate-600 dark:text-slate-300">
          {bulkAction === 'confirm'
            ? tn('orders.bulkConfirmText', selectedIds.length)
            : tn('orders.bulkCancelText', selectedIds.length)}
        </p>
        <ModalFooter>
          <Button variant="secondary" onClick={() => setBulkAction(null)}>
            {t('common.cancel')}
          </Button>
          <Button
            variant={bulkAction === 'cancel' ? 'destructive' : 'default'}
            disabled={bulkMutation.isPending}
            onClick={() => runBulk(bulkAction, undefined)}
          >
            {bulkMutation.isPending ? <Spinner label={t('common.loading')} /> : t('common.confirm')}
          </Button>
        </ModalFooter>
      </Modal>

      {/* Bulk add tag */}
      <Modal
        open={bulkAction === 'add_tag'}
        onClose={() => setBulkAction(null)}
        title={t('orders.addTagTitle')}
      >
        <form
          onSubmit={tagForm.handleSubmit((values) => runBulk('add_tag', { tag: values.tag.trim() }))}
          className="space-y-4"
          noValidate
        >
          <p className="text-sm text-slate-600 dark:text-slate-300">
            {tn('orders.addTagText', selectedIds.length)}
          </p>
          <FormField
            label={t('orders.tag')}
            htmlFor="bulk-tag"
            error={tagForm.formState.errors.tag?.message}
            required
          >
            <Input id="bulk-tag" {...tagForm.register('tag')} />
          </FormField>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setBulkAction(null)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={bulkMutation.isPending}>
              {bulkMutation.isPending ? <Spinner label={t('common.loading')} /> : t('common.confirm')}
            </Button>
          </div>
        </form>
      </Modal>

      {/* CSV import */}
      {importOpen ? (
        <ImportModal
          onClose={() => {
            setImportOpen(false);
            setImportJobId(null);
          }}
          onJobStarted={(job) => setImportJobId(job?.id || null)}
          jobId={importJobId}
        />
      ) : null}
    </div>
  );
}

// Possible-duplicates review (Manager+): GET /orders/duplicates, resolve
// as not-a-duplicate or duplicate-cancel (API §8.2).
function DuplicateReview({ onResolved }) {
  const { currentWorkspaceId } = useWorkspace();
  const { t, tn, locale } = useLanguage();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [resolveTarget, setResolveTarget] = useState(null); // { order, resolution }
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const duplicatesQuery = useQuery({
    queryKey: ['order-duplicates', currentWorkspaceId, page],
    queryFn: () => orderService.listDuplicates({ page, limit: 20 }),
    enabled: Boolean(currentWorkspaceId),
    staleTime: 15 * 1000,
  });
  // Duplicates are flagged via `duplicateOfOrderId` + resolution 'pending'.
  const duplicates = duplicatesQuery.data?.data ?? [];
  const meta = duplicatesQuery.data?.meta || null;

  const resolveMutation = useMutation({
    mutationFn: ({ order, resolution }) =>
      orderService.resolveDuplicate(order.id, resolution, order.duplicateOfOrderId || undefined),
    onSuccess: () => {
      setNotice(t('orders.resolved'));
      setError('');
      setResolveTarget(null);
      queryClient.invalidateQueries({ queryKey: ['order-duplicates', currentWorkspaceId] });
      onResolved();
    },
    onError: (err) => setError(apiErrorMessage(err, t('errors.serverError'))),
  });

  return (
    <Card>
      {error ? (
        <Notice tone="error" className="mx-4 mt-4">
          {error}
        </Notice>
      ) : null}
      {notice ? (
        <Notice tone="success" className="mx-4 mt-4">
          {notice}
        </Notice>
      ) : null}
      {duplicatesQuery.isPending ? (
        <LoadingState label={t('common.loading')} />
      ) : duplicatesQuery.isError ? (
        <div className="px-4 py-12 text-center">
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            {apiErrorMessage(duplicatesQuery.error, t('errors.serverError'))}
          </p>
          <Button variant="outline" size="sm" className="mt-4" onClick={() => duplicatesQuery.refetch()}>
            {t('common.retry')}
          </Button>
        </div>
      ) : duplicates.length === 0 ? (
        <EmptyState icon={Copy} title={t('orders.noDuplicates')} description={t('orders.noDuplicatesHint')} />
      ) : (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('orders.orderNumber')}</TableHead>
                <TableHead>{t('orders.customer')}</TableHead>
                <TableHead>{t('orders.duplicateOf')}</TableHead>
                <TableHead>{t('orders.total')}</TableHead>
                <TableHead>{t('orders.createdAt')}</TableHead>
                <TableHead>{t('common.actions')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {duplicates.map((o) => {
                const customer = o.customer || o.customerSnapshot || {};
                const name = customerDisplayName(customer);
                return (
                  <TableRow key={o.id}>
                    <TableCell>
                      <Link
                        to={`/orders/${o.id}`}
                        className="font-medium text-brand-700 hover:text-brand-800"
                      >
                        {o.orderNumber || o.id}
                      </Link>
                    </TableCell>
                    <TableCell>
                      <span className="block font-medium text-slate-900 dark:text-slate-100">{name}</span>
                      <span className="block text-xs text-slate-500" dir="ltr">
                        {customer.phone || ''}
                      </span>
                    </TableCell>
                    <TableCell>{o.duplicateOfOrderId || '—'}</TableCell>
                    <TableCell dir="ltr" className="whitespace-nowrap">
                      {Number.isInteger(o.codAmountMinor ?? o.totalMinor)
                        ? formatMoney(o.codAmountMinor ?? o.totalMinor, o.currency || 'MAD', locale)
                        : '—'}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {o.createdAt ? formatDate(o.createdAt, { locale: uiDateLocale(locale) }) : '—'}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setResolveTarget({ order: o, resolution: 'not_duplicate' })}
                        >
                          {t('orders.notDuplicate')}
                        </Button>
                        <Button
                          variant="destructive"
                          size="sm"
                          onClick={() => setResolveTarget({ order: o, resolution: 'duplicate_cancel' })}
                        >
                          {t('orders.duplicateCancel')}
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          <Pagination meta={meta} onPageChange={setPage} t={t} />
        </>
      )}

      <Modal
        open={Boolean(resolveTarget)}
        onClose={() => setResolveTarget(null)}
        title={resolveTarget ? t('orders.resolve') : ''}
      >
        <p className="text-sm text-slate-600 dark:text-slate-300">
          {resolveTarget?.resolution === 'not_duplicate'
            ? t('orders.notDuplicate')
            : t('orders.duplicateCancel')}
          {resolveTarget ? ` — ${resolveTarget.order.orderNumber || resolveTarget.order.id}` : ''}
        </p>
        <ModalFooter>
          <Button variant="secondary" onClick={() => setResolveTarget(null)}>
            {t('common.cancel')}
          </Button>
          <Button
            variant={resolveTarget?.resolution === 'duplicate_cancel' ? 'destructive' : 'default'}
            disabled={resolveMutation.isPending}
            onClick={() => resolveTarget && resolveMutation.mutate(resolveTarget)}
          >
            {resolveMutation.isPending ? <Spinner label={t('common.loading')} /> : t('common.confirm')}
          </Button>
        </ModalFooter>
      </Modal>
    </Card>
  );
}

// CSV import modal: upload → 202 job → poll GET /imports/:id until terminal,
// then show counts and the per-row error report (API §8.5).
function ImportModal({ onClose, onJobStarted, jobId }) {
  const { currentWorkspaceId } = useWorkspace();
  const { t } = useLanguage();
  const queryClient = useQueryClient();
  const [file, setFile] = useState(null);
  const [storeId, setStoreId] = useState('');
  const [defaultSource, setDefaultSource] = useState('csv');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const storesQuery = useQuery({
    queryKey: ['stores', currentWorkspaceId],
    queryFn: () => storeService.list({ page: 1, limit: 100 }),
    enabled: Boolean(currentWorkspaceId),
    retry: false,
    staleTime: 60 * 1000,
  });
  const stores = storesQuery.data?.data ?? [];

  const jobQuery = useQuery({
    queryKey: ['import-job', currentWorkspaceId, jobId],
    queryFn: () => importService.get(jobId),
    enabled: Boolean(jobId),
    // Poll every 2 s while the job is running; stop on terminal status.
    // (TanStack Query v5 passes the latest data to the interval function.)
    refetchInterval: (data) => {
      const latestJob = data?.importJob || data;
      return latestJob && !isImportTerminal(latestJob.status) ? 2000 : false;
    },
    staleTime: 0,
  });
  const job = jobQuery.data?.importJob || jobQuery.data || null;
  const jobDone = job ? isImportTerminal(job.status) : false;

  const uploadMutation = useMutation({
    mutationFn: () => orderService.importCsv(file, { storeId: storeId || undefined, defaultSource }),
    onSuccess: (data) => {
      const jobData = data?.importJob || data;
      setNotice(t('orders.importStarted'));
      setError('');
      onJobStarted(jobData);
    },
    onError: (err) => setError(apiErrorMessage(err, t('errors.serverError'))),
  });

  const reprocessMutation = useMutation({
    mutationFn: () => importService.reprocess(jobId),
    onSuccess: () => {
      setNotice(t('orders.reprocessed'));
      setError('');
      queryClient.invalidateQueries({ queryKey: ['import-job', currentWorkspaceId, jobId] });
    },
    onError: (err) => setError(apiErrorMessage(err, t('errors.serverError'))),
  });

  const downloadTemplate = async () => {
    try {
      await orderService.importTemplate();
    } catch (err) {
      setError(apiErrorMessage(err, t('errors.serverError')));
    }
  };

  const counts = job
    ? [
        { label: t('orders.totalRows'), value: job.totalRows ?? '—' },
        { label: t('orders.importedRows'), value: job.importedRows ?? '—' },
        { label: t('orders.skippedRows'), value: job.skippedRows ?? '—' },
        { label: t('orders.errorRows'), value: job.errorRows ?? '—' },
        { label: t('orders.duplicateRows'), value: job.duplicateRows ?? '—' },
      ]
    : [];

  return (
    <Modal
      open
      onClose={onClose}
      title={t('orders.importTitle')}
      description={t('orders.importHint')}
      size="xl"
    >
      <div className="space-y-4">
        {error ? <Notice tone="error">{error}</Notice> : null}
        {notice ? <Notice tone="success">{notice}</Notice> : null}

        {!job ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="outline" size="sm" onClick={downloadTemplate}>
                <FileUp className="h-4 w-4" aria-hidden="true" /> {t('orders.importTemplate')}
              </Button>
            </div>
            <FormField label={t('orders.chooseFile')} htmlFor="import-file" required>
              <Input
                id="import-file"
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => setFile(e.target.files?.[0] || null)}
              />
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{file ? file.name : t('orders.importFileFormatHint')}</p>
            </FormField>
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label={t('orders.store')} htmlFor="import-store">
                <Select id="import-store" value={storeId} onChange={(e) => setStoreId(e.target.value)}>
                  <option value="">{t('orders.allStores')}</option>
                  {stores.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label={t('orders.source')} htmlFor="import-source">
                <Select
                  id="import-source"
                  value={defaultSource}
                  onChange={(e) => setDefaultSource(e.target.value)}
                >
                  {ORDER_SOURCES.map((s) => (
                    <option key={s} value={s}>
                      {t(`orderSources.${s}`)}
                    </option>
                  ))}
                </Select>
              </FormField>
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={onClose}>
                {t('common.cancel')}
              </Button>
              <Button
                type="button"
                disabled={!file || uploadMutation.isPending}
                onClick={() => uploadMutation.mutate()}
              >
                {uploadMutation.isPending ? <Spinner label={t('common.loading')} /> : t('orders.uploading')}
              </Button>
            </div>
          </>
        ) : (
          <>
            <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <div className="rounded-lg bg-slate-50 px-3 py-2 dark:bg-ink-800">
                <dt className="text-xs text-slate-500">{t('imports.job')}</dt>
                <dd className="mt-0.5 truncate font-semibold" dir="ltr">
                  {job.fileName || job.id}
                </dd>
              </div>
              <div className="rounded-lg bg-slate-50 px-3 py-2 dark:bg-ink-800">
                <dt className="text-xs text-slate-500">{t('orders.importStatus')}</dt>
                <dd className="mt-0.5 font-semibold">
                  <Badge
                    variant={
                      job.status === 'completed' ? 'success' : job.status === 'failed' ? 'danger' : 'info'
                    }
                  >
                    {t(`imports.${job.status}`)}
                  </Badge>
                  {!jobDone ? <Spinner label={t('common.loading')} className="ms-2 inline-block" /> : null}
                </dd>
              </div>
              {counts.map((c) => (
                <div key={c.label} className="rounded-lg bg-slate-50 px-3 py-2 dark:bg-ink-800">
                  <dt className="text-xs text-slate-500">{c.label}</dt>
                  <dd className="mt-0.5 font-semibold" dir="ltr">
                    {c.value}
                  </dd>
                </div>
              ))}
            </dl>
            {!jobDone ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">{t('imports.pollHint')}</p>
            ) : null}
            {jobDone && job.errors && job.errors.length > 0 ? (
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {t('orders.rowErrors')}
                </h3>
                <ul className="mt-2 max-h-56 space-y-1 overflow-y-auto text-sm">
                  {job.errors.map((e, i) => (
                    <li
                      key={i}
                      className="rounded-lg bg-red-50 px-3 py-2 text-red-700 dark:bg-red-500/10 dark:text-red-300"
                    >
                      <span className="font-medium">
                        {t('orders.rowNumber')} {e.rowNumber ?? '—'}
                      </span>
                      {e.field ? <span className="text-red-500"> · {e.field}</span> : null}
                      <span className="block text-xs">{localizedServerText(e.reason || e.message || '')}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <div className="flex flex-wrap justify-end gap-2">
              {jobDone && job.status === 'failed' ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={reprocessMutation.isPending}
                  onClick={() => reprocessMutation.mutate()}
                >
                  {reprocessMutation.isPending ? (
                    <Spinner label={t('common.loading')} />
                  ) : (
                    t('orders.reprocess')
                  )}
                </Button>
              ) : null}
              <Button type="button" variant="secondary" onClick={onClose}>
                {t('common.close')}
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

export default Orders;
