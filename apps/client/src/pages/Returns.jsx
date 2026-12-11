import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRightLeft, Plus, Undo2 } from 'lucide-react';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { useLanguage } from '../i18n/LanguageContext';
import { RETURN_REASONS, RETURN_STATUSES, returnsService } from '../services/returns';
import { orderService } from '../services/orders';
import { canManageReturns } from '../lib/permissions';
import {
  Badge,
  Button,
  Card,
  CardContent,
  EmptyState,
  FormField,
  Input,
  Modal,
  Pagination,
  Select,
  Spinner,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
} from '../components/ui';
import {
  apiErrorMessage,
  customerDisplayName,
  formatDateTime,
  formatMoney,
  orderItemLabel,
  dateLocale as uiDateLocale,
} from '../lib/utils';
import { useListParams } from '../hooks/useListParams';

// Returns (Phase 5, tasks 5.3 + 5.7) — implemented backend contract
// (services/returns.js). A return is requested for a delivered order
// (otherwise the backend answers 422), then moves requested ->
// approved -> received/restocked -> exchanged/refunded (or rejected).
// Restock is requested at creation and applied at receive (approved
// + restock=true); refund/exchange apply the finance effect exactly
// once. There is no `resolve` endpoint and no disposition/resolution.

function returnsList(data) {
  if (!data) return [];
  if (Array.isArray(data)) return data;
  if (Array.isArray(data.returns)) return data.returns;
  return [];
}

function statusLabel(t, status) {
  if (!status) return '—';
  const key = `returns.statuses.${status}`;
  const label = t(key);
  return label === key ? status : label;
}

function RequestModal({ open, onClose, onCreated }) {
  const { currentWorkspaceId } = useWorkspace();
  const { t } = useLanguage();
  const [searchTerm, setSearchTerm] = useState('');
  const [submittedSearch, setSubmittedSearch] = useState('');
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [reason, setReason] = useState('customer_refused');
  const [items, setItems] = useState([]); // [{ variantId, qty, maxQty, label, sku }]
  const [restock, setRestock] = useState(true);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  const searchQuery = useQuery({
    queryKey: ['returns-order-search', currentWorkspaceId, submittedSearch],
    queryFn: () => orderService.list({ search: submittedSearch, limit: 10 }),
    enabled: Boolean(currentWorkspaceId && submittedSearch.length >= 2),
    retry: false,
    staleTime: 10 * 1000,
  });
  const searchResults = useMemo(() => {
    const data = searchQuery.data?.data;
    return Array.isArray(data) ? data : [];
  }, [searchQuery.data]);

  const createMutation = useMutation({
    mutationFn: (payload) => returnsService.createReturn(payload),
    onSuccess: () => {
      onCreated();
      reset();
      onClose();
    },
    onError: (err) => setError(apiErrorMessage(err, t('errors.serverError'))),
  });

  const reset = () => {
    setSearchTerm('');
    setSubmittedSearch('');
    setSelectedOrder(null);
    setReason('customer_refused');
    setItems([]);
    setRestock(true);
    setNote('');
    setError('');
  };

  const pickOrder = (order) => {
    setSelectedOrder(order);
    setItems(
      (order.items || []).map((item) => ({
        variantId: item.variantId,
        qty: item.quantity ?? 1,
        maxQty: item.quantity ?? 1,
        label: orderItemLabel(item),
        sku: item.sku,
      })),
    );
  };

  const submit = (e) => {
    e.preventDefault();
    if (!selectedOrder) {
      setError(t('returns.pickOrderFirst'));
      return;
    }
    const picked = items.filter((item) => item.qty > 0);
    if (picked.length === 0) {
      setError(t('returns.pickItemsFirst'));
      return;
    }
    createMutation.mutate({
      orderId: selectedOrder.id,
      reason,
      items: picked.map(({ variantId, qty }) => ({ variantId, quantity: qty })),
      notes: note.trim() || undefined,
      restock,
    });
  };

  if (!open) return null;
  return (
    <Modal
      open={open}
      onClose={() => {
        reset();
        onClose();
      }}
      title={t('returns.requestReturn')}
      description={t('returns.requestHint')}
      className="max-w-2xl"
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        {error ? (
          <p
            role="alert"
            className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300"
          >
            {error}
          </p>
        ) : null}

        <div className="space-y-2">
          <FormField label={t('returns.orderLookup')} htmlFor="return-order-search">
            <div className="flex gap-2">
              <Input
                id="return-order-search"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder={t('returns.orderLookupPlaceholder')}
                dir="ltr"
                className="min-w-0 flex-1"
              />
              <Button type="button" variant="outline" onClick={() => setSubmittedSearch(searchTerm.trim())}>
                {t('common.search')}
              </Button>
            </div>
          </FormField>
          {searchQuery.isPending ? (
            <Spinner label={t('common.loading')} />
          ) : submittedSearch && searchResults.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">{t('returns.noOrderFound')}</p>
          ) : (
            <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-ink-800 dark:border-ink-700">
              {searchResults.map((order) => (
                <li key={order.id}>
                  <button
                    type="button"
                    onClick={() => pickOrder(order)}
                    className="flex w-full items-center justify-between gap-2 px-3 py-2 text-start text-sm hover:bg-slate-50 dark:hover:bg-ink-800"
                  >
                    <span dir="ltr" className="font-medium">
                      {order.orderNumber || order.id}
                    </span>
                    <span className="text-slate-500">
                      {customerDisplayName(order.customer || order.customerSnapshot || {})}
                    </span>
                    <span className="text-slate-500">
                      {t(`orderStatuses.${order.status}`) || order.status}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {selectedOrder ? (
            <p className="text-sm font-medium text-slate-900 dark:text-slate-100" dir="ltr">
              {t('returns.selectedOrder', { order: selectedOrder.orderNumber || selectedOrder.id })}
            </p>
          ) : null}
        </div>

        {selectedOrder && items.length > 0 ? (
          <div className="space-y-2">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{t('returns.items')}</h3>
            {items.map((item, index) => (
              <div
                key={item.variantId || index}
                className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 px-3 py-2 dark:border-ink-700"
              >
                <span className="text-sm">
                  <span className="font-medium">{item.label}</span>
                  <span className="block text-xs text-slate-500" dir="ltr">
                    {item.sku || ''}
                  </span>
                </span>
                <FormField label={t('orderDetail.quantity')} htmlFor={`return-item-${index}-qty`}>
                  <Input
                    id={`return-item-${index}-qty`}
                    type="number"
                    min="0"
                    max={item.maxQty}
                    className="h-9 w-20"
                    value={item.qty}
                    onChange={(e) =>
                      setItems((list) =>
                        list.map((it, i) =>
                          i === index
                            ? { ...it, qty: Math.max(0, Math.min(item.maxQty, Number(e.target.value) || 0)) }
                            : it,
                        ),
                      )
                    }
                  />
                </FormField>
              </div>
            ))}
          </div>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label={t('returns.reason')} htmlFor="return-reason" required>
            <Select id="return-reason" value={reason} onChange={(e) => setReason(e.target.value)}>
              {RETURN_REASONS.map((value) => (
                <option key={value} value={value}>
                  {t(`returns.reasons.${value}`)}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label={t('returns.restock')} htmlFor="return-restock">
            <label className="flex h-10 items-center gap-2 text-sm">
              <input
                id="return-restock"
                type="checkbox"
                checked={restock}
                onChange={(e) => setRestock(e.target.checked)}
                className="h-4 w-4"
              />
              {t('returns.restockHint')}
            </label>
          </FormField>
        </div>

        <FormField label={t('returns.note')} htmlFor="return-note">
          <Textarea
            id="return-note"
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={t('returns.notePlaceholder')}
          />
        </FormField>

        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              reset();
              onClose();
            }}
          >
            {t('common.cancel')}
          </Button>
          <Button type="submit" disabled={createMutation.isPending}>
            {createMutation.isPending ? <Spinner label={t('common.loading')} /> : t('returns.createReturn')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function ReturnDetail({ returnId, onChanged }) {
  const { currentWorkspaceId } = useWorkspace();
  const { t, locale } = useLanguage();
  const queryClient = useQueryClient();
  const [actionNote, setActionNote] = useState('');
  const [actionError, setActionError] = useState('');
  const [actionNotice, setActionNotice] = useState('');
  const dateLocale = uiDateLocale(locale);

  const detailQuery = useQuery({
    queryKey: ['return', currentWorkspaceId, returnId],
    queryFn: () => returnsService.getReturn(returnId),
    enabled: Boolean(currentWorkspaceId && returnId),
    retry: false,
    staleTime: 10 * 1000,
  });
  const ret = detailQuery.data?.return || detailQuery.data || null;

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['return', currentWorkspaceId, returnId] });
    queryClient.invalidateQueries({ queryKey: ['returns', currentWorkspaceId] });
    onChanged?.();
  };

  // Custom hook (was `makeMutation`): one useMutation per action, called
  // unconditionally in a fixed order — the rename only satisfies the
  // rules-of-hooks lint rule; behaviour is unchanged.
  const useMakeReturnMutation = (fn, noticeKey) =>
    useMutation({
      mutationFn: fn,
      onSuccess: (data) => {
        setActionNotice(t(noticeKey));
        setActionError('');
        setActionNote('');
        refresh();
        if (data?.replacementOrder)
          setActionNotice(`${t(noticeKey)} ${data.replacementOrder.orderNumber || ''}`.trim());
      },
      onError: (err) => setActionError(apiErrorMessage(err, t('errors.serverError'))),
    });

  const approveMutation = useMakeReturnMutation(
    () => returnsService.approveReturn(returnId),
    'returns.approved',
  );
  const rejectMutation = useMakeReturnMutation(
    () => returnsService.rejectReturn(returnId, { notes: actionNote.trim() || undefined }),
    'returns.rejected',
  );
  const receiveMutation = useMakeReturnMutation(
    () => returnsService.receiveReturn(returnId, { notes: actionNote.trim() || undefined }),
    'returns.received',
  );
  const refundMutation = useMakeReturnMutation(
    () => returnsService.refundReturn(returnId),
    'returns.refunded',
  );
  const exchangeMutation = useMakeReturnMutation(
    () => returnsService.exchangeReturn(returnId),
    'returns.exchanged',
  );

  if (detailQuery.isPending) {
    return (
      <div className="flex justify-center py-8">
        <Spinner label={t('common.loading')} />
      </div>
    );
  }
  if (detailQuery.isError || !ret) {
    return (
      <p
        role="alert"
        className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300"
      >
        {detailQuery.isError
          ? apiErrorMessage(detailQuery.error, t('returns.notFound'))
          : t('returns.notFound')}
      </p>
    );
  }

  const items = ret.items || [];
  const history = ret.history || [];
  const pending =
    approveMutation.isPending ||
    rejectMutation.isPending ||
    receiveMutation.isPending ||
    refundMutation.isPending ||
    exchangeMutation.isPending;

  return (
    <div className="space-y-5">
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        <div className="flex justify-between gap-2">
          <dt className="text-slate-500">{t('returns.order')}</dt>
          <dd dir="ltr" className="font-medium">
            {ret.orderId}
          </dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-slate-500">{t('returns.reason')}</dt>
          <dd>{t(`returns.reasons.${ret.reason}`) || ret.reason}</dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-slate-500">{t('returns.status')}</dt>
          <dd>
            <Badge>{statusLabel(t, ret.status)}</Badge>
          </dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-slate-500">{t('returns.restock')}</dt>
          <dd>{ret.restock ? t('returns.restockRequested') : t('common.no')}</dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-slate-500">{t('returns.returnShippingCost')}</dt>
          <dd dir="ltr">{formatMoney(ret.returnShippingMinor ?? 0, 'MAD', locale)}</dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-slate-500">{t('returns.financeApplied')}</dt>
          <dd>{ret.financeApplied ? t('common.yes') : t('common.no')}</dd>
        </div>
        {ret.replacementOrderId ? (
          <div className="flex justify-between gap-2">
            <dt className="text-slate-500">{t('returns.replacementOrder')}</dt>
            <dd dir="ltr">
              <Link
                to={`/orders/${ret.replacementOrderId}`}
                className="font-medium text-brand-700 hover:underline"
              >
                {ret.replacementOrderId}
              </Link>
            </dd>
          </div>
        ) : null}
      </dl>

      {ret.notes ? <p className="text-sm text-slate-600 dark:text-slate-300">{ret.notes}</p> : null}

      {/* Status timeline — from the backend history, never invented */}
      {history.length > 0 ? (
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {t('returns.timeline')}
          </h3>
          <ol className="relative mt-2 space-y-3">
            {history.map((step, i) => (
              <li
                key={`${step.status}-${i}`}
                className="relative border-s-2 border-slate-200 ps-4 dark:border-ink-700"
              >
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  {statusLabel(t, step.status)}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {step.at ? formatDateTime(step.at, { locale: dateLocale }) : ''}
                  {step.note ? ` — ${step.note}` : ''}
                </p>
              </li>
            ))}
          </ol>
        </div>
      ) : null}

      {items.length > 0 ? (
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{t('returns.items')}</h3>
          <ul className="mt-2 space-y-1 text-sm">
            {items.map((item, i) => (
              <li key={item.variantId || i} className="flex justify-between gap-2">
                <span>
                  {orderItemLabel(item)}{' '}
                  <span className="text-slate-500" dir="ltr">
                    {item.sku || ''}
                  </span>
                </span>
                <span dir="ltr">× {item.quantity ?? '—'}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {actionNotice ? (
        <p
          role="status"
          className="rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-700 dark:bg-brand-500/10 dark:text-brand-300"
        >
          {actionNotice}
        </p>
      ) : null}
      {actionError ? (
        <p
          role="alert"
          className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300"
        >
          {actionError}
        </p>
      ) : null}

      {/* Workflow actions — the backend's approve / receive / reject /
          refund / exchange flow. Restock is requested at creation and
          applied at receive (only when approved and restock=true);
          refund/exchange apply the finance effect exactly once. */}
      <div className="space-y-3 rounded-lg border border-slate-200 p-3 dark:border-ink-700">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          {t('returns.workflowTitle')}
        </h3>
        <p className="text-xs text-slate-500 dark:text-slate-400">{t('returns.workflowHint')}</p>
        {ret.status === 'requested' || ret.status === 'approved' ? (
          <FormField label={t('returns.note')} htmlFor="return-action-note">
            <Input
              id="return-action-note"
              value={actionNote}
              onChange={(e) => setActionNote(e.target.value)}
              placeholder={t('returns.notePlaceholder')}
            />
          </FormField>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {ret.status === 'requested' ? (
            <Button type="button" disabled={pending} onClick={() => approveMutation.mutate()}>
              {t('returns.approve')}
            </Button>
          ) : null}
          {ret.status === 'requested' || ret.status === 'approved' ? (
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => rejectMutation.mutate()}
            >
              {t('returns.reject')}
            </Button>
          ) : null}
          {ret.status === 'approved' ? (
            <Button type="button" disabled={pending} onClick={() => receiveMutation.mutate()}>
              {ret.restock ? t('returns.receiveAndRestock') : t('returns.receive')}
            </Button>
          ) : null}
          {ret.status === 'received' || ret.status === 'restocked' ? (
            <>
              <Button type="button" disabled={pending} onClick={() => refundMutation.mutate()}>
                {t('returns.refund')}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => exchangeMutation.mutate()}
              >
                <ArrowRightLeft className="h-4 w-4" aria-hidden="true" /> {t('returns.exchange')}
              </Button>
            </>
          ) : null}
          {ret.status === 'exchanged' || ret.status === 'refunded' || ret.status === 'rejected' ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">{t('returns.terminalHint')}</p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function Returns() {
  const { currentWorkspaceId, role } = useWorkspace();
  const { t, locale } = useLanguage();
  const queryClient = useQueryClient();
  // UX-03: list state in the URL (refresh/back keep it).
  const [params, setParams] = useListParams({ page: '1', status: '', reason: '' });
  const page = Number(params.page) || 1;
  const statusFilter = params.status;
  const reasonFilter = params.reason;
  const [requestOpen, setRequestOpen] = useState(false);
  const [detailId, setDetailId] = useState(null);
  const [notice, setNotice] = useState('');
  const dateLocale = uiDateLocale(locale);

  const canManage = canManageReturns(role);

  const returnsQuery = useQuery({
    queryKey: ['returns', currentWorkspaceId, page, statusFilter, reasonFilter],
    queryFn: () =>
      returnsService.listReturns({
        page,
        limit: 20,
        ...(statusFilter ? { status: statusFilter } : {}),
        ...(reasonFilter ? { reason: reasonFilter } : {}),
      }),
    enabled: Boolean(currentWorkspaceId) && canManage,
    retry: false,
    staleTime: 30 * 1000,
  });
  const returns = returnsList(returnsQuery.data?.data);
  const returnsMeta = returnsQuery.data?.meta || null;

  if (!canManage) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="page-title">{t('returns.title')}</h1>
          <p className="page-subtitle">{t('returns.subtitle')}</p>
        </div>
        <Card>
          <CardContent>
            <EmptyState
              icon={Undo2}
              title={t('returns.forbiddenTitle')}
              description={t('returns.forbiddenHint')}
            />
          </CardContent>
        </Card>
      </div>
    );
  }

  const backendPending = returnsQuery.isError && returnsQuery.error?.status === 404;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="page-title">{t('returns.title')}</h1>
          <p className="page-subtitle">{t('returns.subtitle')}</p>
        </div>
        <Button onClick={() => setRequestOpen(true)}>
          <Plus className="h-4 w-4" aria-hidden="true" /> {t('returns.requestReturn')}
        </Button>
      </div>

      {notice ? (
        <p
          role="status"
          className="rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-700 dark:bg-brand-500/10 dark:text-brand-300"
        >
          {notice}
        </p>
      ) : null}

      {backendPending ? (
        <Card>
          <CardContent>
            <EmptyState
              icon={Undo2}
              title={t('returns.backendPendingTitle')}
              description={t('returns.backendPendingHint')}
            />
          </CardContent>
        </Card>
      ) : returnsQuery.isPending ? (
        <Card>
          <CardContent>
            <Spinner label={t('common.loading')} />
          </CardContent>
        </Card>
      ) : returnsQuery.isError ? (
        <Card>
          <CardContent>
            <EmptyState
              icon={Undo2}
              title={t('returns.loadErrorTitle')}
              description={apiErrorMessage(returnsQuery.error, t('errors.serverError'))}
              action={<Button onClick={() => returnsQuery.refetch()}>{t('common.retry')}</Button>}
            />
          </CardContent>
        </Card>
      ) : (
        <Card>
          <div className="flex flex-wrap gap-3 px-4 pt-4">
            <FormField label={t('returns.status')} htmlFor="returns-status-filter">
              <Select
                id="returns-status-filter"
                value={statusFilter}
                onChange={(e) => setParams({ status: e.target.value })}
              >
                <option value="">{t('common.all')}</option>
                {RETURN_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {statusLabel(t, s)}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField label={t('returns.reason')} htmlFor="returns-reason-filter">
              <Select
                id="returns-reason-filter"
                value={reasonFilter}
                onChange={(e) => setParams({ reason: e.target.value })}
              >
                <option value="">{t('common.all')}</option>
                {RETURN_REASONS.map((value) => (
                  <option key={value} value={value}>
                    {t(`returns.reasons.${value}`)}
                  </option>
                ))}
              </Select>
            </FormField>
          </div>
          {returns.length === 0 ? (
            <EmptyState
              icon={Undo2}
              title={t('returns.noReturns')}
              description={t('returns.noReturnsHint')}
            />
          ) : (
            <>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('returns.order')}</TableHead>
                      <TableHead>{t('returns.customer')}</TableHead>
                      <TableHead>{t('returns.reason')}</TableHead>
                      <TableHead>{t('returns.status')}</TableHead>
                      <TableHead>{t('returns.restock')}</TableHead>
                      <TableHead>{t('returns.createdAt')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {returns.map((ret) => (
                      <TableRow key={ret.id}>
                        <TableCell>
                          <button
                            type="button"
                            onClick={() => setDetailId(ret.id)}
                            className="focus-ring rounded text-start font-medium text-brand-700 hover:underline"
                            dir="ltr"
                          >
                            {ret.orderNumber || ret.orderId}
                          </button>
                        </TableCell>
                        <TableCell>
                          {ret.customerName || customerDisplayName(ret.customer || {}) || '—'}
                        </TableCell>
                        <TableCell>{t(`returns.reasons.${ret.reason}`) || ret.reason}</TableCell>
                        <TableCell>
                          <Badge>{statusLabel(t, ret.status)}</Badge>
                        </TableCell>
                        <TableCell>{ret.restock ? t('common.yes') : t('common.no')}</TableCell>
                        <TableCell>
                          {ret.createdAt ? formatDateTime(ret.createdAt, { locale: dateLocale }) : '—'}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <Pagination meta={returnsMeta} onPageChange={(p) => setParams({ page: String(p) })} t={t} />
            </>
          )}
        </Card>
      )}

      <RequestModal
        open={requestOpen}
        onClose={() => setRequestOpen(false)}
        onCreated={() => {
          setNotice(t('returns.created'));
          queryClient.invalidateQueries({ queryKey: ['returns', currentWorkspaceId] });
        }}
      />

      <Modal
        open={Boolean(detailId)}
        onClose={() => setDetailId(null)}
        title={t('returns.detailTitle')}
        description={t('returns.detailHint')}
        className="max-w-2xl"
      >
        {detailId ? (
          <ReturnDetail
            returnId={detailId}
            onChanged={() => queryClient.invalidateQueries({ queryKey: ['returns', currentWorkspaceId] })}
          />
        ) : null}
      </Modal>
    </div>
  );
}

export default Returns;
