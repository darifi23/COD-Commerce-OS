import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, History, Pencil } from 'lucide-react';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { useLanguage } from '../i18n/LanguageContext';
import { orderService } from '../services/orders';
import { canCancelOrders, canManageOrders, canMarkDelivered } from '../lib/permissions';
import {
  ORDER_STATUS_VARIANTS,
  PAYMENT_STATUS_VARIANTS,
  SHIPPING_STATUS_VARIANTS,
  isOrderEditable,
  nextStatuses,
} from '../lib/orderStatus';
import {
  Badge,
  Button,
  Card,
  FormField,
  Input,
  Modal,
  Pagination,
  Spinner,
  StatusBadge,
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
import { OrderAiPanel } from '../components/ai/OrderAiPanel';

// Order detail (Phase 2) — docs/API_DOCUMENTATION.md §8.2.
// Transition buttons offer only the documented next states (PRD §6.3);
// the backend is the source of truth and a rejected transition surfaces
// its 409 INVALID_TRANSITION message verbatim. Editing is only possible
// while the order is new / pending_confirmation / confirmed.

const EVENT_TYPE_KEYS = {
  created: 'orderDetail.eventCreated',
  status_changed: 'orderDetail.eventStatusChanged',
  note_added: 'orderDetail.eventNoteAdded',
  manual_edit: 'orderDetail.eventManualEdit',
  imported: 'orderDetail.eventImported',
  exported: 'orderDetail.eventExported',
};

export function OrderDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { currentWorkspaceId, role } = useWorkspace();
  const { t, locale } = useLanguage();
  const queryClient = useQueryClient();
  const [eventsPage, setEventsPage] = useState(1);
  const [transitionTarget, setTransitionTarget] = useState(null); // status string
  const [transitionError, setTransitionError] = useState('');
  const [transitionNotice, setTransitionNotice] = useState('');
  const [noteError, setNoteError] = useState('');
  const [noteNotice, setNoteNotice] = useState('');
  const [editOpen, setEditOpen] = useState(false);
  const [editError, setEditError] = useState('');

  const canManage = canManageOrders(role);
  const canDeliver = canMarkDelivered(role);
  const canCancel = canCancelOrders(role);

  const orderQuery = useQuery({
    queryKey: ['order', currentWorkspaceId, id],
    queryFn: () => orderService.get(id),
    enabled: Boolean(currentWorkspaceId && id),
    retry: false,
    staleTime: 10 * 1000,
  });
  const order = orderQuery.data?.order || orderQuery.data || null;
  // GET /orders/:id embeds the latest events; the paginated endpoint is
  // the full history (used as the timeline source when it answers).
  const embeddedEvents = orderQuery.data?.events || [];

  const eventsQuery = useQuery({
    queryKey: ['order-events', currentWorkspaceId, id, eventsPage],
    queryFn: () => orderService.listEvents(id, { page: eventsPage, limit: 50 }),
    enabled: Boolean(currentWorkspaceId && id),
    retry: false,
    staleTime: 10 * 1000,
  });
  // Events endpoint `data` is the bare array (§1.5); fall back to the
  // events embedded in GET /orders/:id on page 1.
  const events = eventsQuery.data?.data ?? (eventsPage === 1 ? embeddedEvents : []);
  const eventsMeta = eventsQuery.data?.meta || null;

  const dateLocale = uiDateLocale(locale);
  const money = (minor, currency) => formatMoney(minor, currency || order?.currency || 'MAD', locale);

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['order', currentWorkspaceId, id] });
    queryClient.invalidateQueries({ queryKey: ['order-events', currentWorkspaceId, id] });
    queryClient.invalidateQueries({ queryKey: ['orders', currentWorkspaceId] });
  };

  // --- Status transitions -------------------------------------------------
  // The backend requires a note when moving to `delivered` or `cancelled`
  // (transitionOrderSchema) — the form enforces the same rule so the user
  // gets the message before the 422.
  const transitionSchema = useMemo(
    () =>
      z.object({
        note:
          transitionTarget === 'delivered' || transitionTarget === 'cancelled'
            ? z.string().min(1, t('validation.required'))
            : z.string().optional(),
      }),
    [t, transitionTarget],
  );
  const transitionForm = useForm({ resolver: zodResolver(transitionSchema), defaultValues: { note: '' } });

  const transitionMutation = useMutation({
    mutationFn: ({ to, note }) => orderService.transition(id, to, note?.trim() || undefined),
    onSuccess: (data) => {
      const newStatus = data?.order?.status || transitionTarget;
      setTransitionNotice(t('orderDetail.transitioned', { status: t(`orderStatuses.${newStatus}`) }));
      setTransitionError('');
      setTransitionTarget(null);
      transitionForm.reset();
      invalidate();
    },
    onError: (err) => {
      // The backend validates the transition table and answers 409
      // INVALID_TRANSITION with the allowed states in `details`.
      const details = (err.details || [])
        .map((d) => d.message)
        .filter(Boolean)
        .join(' ');
      setTransitionError(
        err.code === 'INVALID_TRANSITION'
          ? `${apiErrorMessage(err, t('orderDetail.invalidTransition'))}${details ? ` ${details}` : ''}`
          : apiErrorMessage(err, t('errors.serverError')),
      );
    },
  });

  const offeredTransitions = useMemo(() => {
    if (!order?.status) return [];
    return nextStatuses(order.status).filter((to) => {
      if (to === 'delivered') return canDeliver;
      if (to === 'cancelled') return canCancel;
      return canManage;
    });
  }, [order?.status, canDeliver, canCancel, canManage]);

  // --- Notes ---------------------------------------------------------------
  const noteSchema = useMemo(() => z.object({ text: z.string().min(1, t('validation.required')) }), [t]);
  const noteForm = useForm({ resolver: zodResolver(noteSchema), defaultValues: { text: '' } });
  const noteMutation = useMutation({
    mutationFn: (text) => orderService.addNote(id, text),
    onSuccess: () => {
      setNoteNotice(t('orderDetail.noteAdded'));
      setNoteError('');
      noteForm.reset();
      invalidate();
    },
    onError: (err) => setNoteError(apiErrorMessage(err, t('errors.serverError'))),
  });

  // --- Edit (only while editable) ------------------------------------------
  const editable = isOrderEditable(order?.status);
  const editSchema = useMemo(
    () =>
      z.object({
        customerName: z.string().min(2, t('validation.nameMin')),
        customerPhone: z.string().min(6, t('validation.phoneInvalid')),
        city: z.string().optional(),
        address: z.string().optional(),
        notes: z.string().optional(),
        tags: z.string().optional(),
        items: z
          .array(z.object({ variantId: z.string(), quantity: z.coerce.number().int().min(0) }))
          .optional(),
      }),
    [t],
  );
  const editForm = useForm({ resolver: zodResolver(editSchema) });

  const updateMutation = useMutation({
    mutationFn: (values) => {
      const items = (values.items || [])
        .filter((item) => item.quantity > 0)
        .map((item) => ({ variantId: item.variantId, quantity: item.quantity }));
      return orderService.update(id, {
        customer: { name: values.customerName.trim(), phone: values.customerPhone.trim() },
        address: values.address?.trim() || undefined,
        city: values.city?.trim() || undefined,
        notes: values.notes?.trim(),
        tags: values.tags
          ? values.tags
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : undefined,
        items: items.length ? items : undefined,
      });
    },
    onSuccess: () => {
      setEditError('');
      setEditOpen(false);
      invalidate();
    },
    onError: (err) => setEditError(apiErrorMessage(err, t('errors.serverError'))),
  });

  const openEdit = () => {
    const customer = order.customer || order.customerSnapshot || {};
    const name = customerDisplayName(customer) === '—' ? '' : customerDisplayName(customer);
    editForm.reset({
      customerName: name,
      customerPhone: customer.phone || '',
      city: order.city || customer.city || '',
      address: order.address || customer.address || '',
      notes: order.notes || '',
      tags: (order.tags || []).join(', '),
      items: (order.items || []).map((item) => ({
        variantId: item.variantId,
        quantity: item.quantity ?? 1,
      })),
    });
    setEditError('');
    setEditOpen(true);
  };

  if (orderQuery.isPending) {
    return (
      <div className="flex justify-center px-4 py-12">
        <Spinner label={t('common.loading')} />
      </div>
    );
  }

  if (orderQuery.isError || !order) {
    return (
      <div className="space-y-6">
        <Button variant="ghost" size="sm" onClick={() => navigate('/orders')}>
          <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" /> {t('orderDetail.backToOrders')}
        </Button>
        <p
          role="alert"
          className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300"
        >
          {orderQuery.isError
            ? apiErrorMessage(orderQuery.error, t('orderDetail.orderNotFound'))
            : t('orderDetail.orderNotFound')}
        </p>
      </div>
    );
  }

  const customer = order.customer || order.customerSnapshot || {};
  const customerName = customerDisplayName(customer);
  const items = order.items || [];
  // Wire money names are the `*Minor` fields (publicOrder serializer).
  const codAmount = order.codAmountMinor ?? order.totalMinor;
  const subtotal = order.subtotalMinor;
  const discount = order.discountMinor ?? 0;
  const shipping = order.shippingFeeMinor ?? 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Button variant="ghost" size="sm" onClick={() => navigate('/orders')} className="mb-2 -ms-2">
            <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />{' '}
            {t('orderDetail.backToOrders')}
          </Button>
          <h1 className="page-title" dir="ltr">
            {order.orderNumber || order.id}
          </h1>
          <p className="page-subtitle">
            {order.createdAt ? formatDateTime(order.createdAt, { locale: dateLocale }) : ''}
            {order.source ? ` · ${t(`orderSources.${order.source}`) || order.source}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canManage && editable ? (
            <Button variant="outline" onClick={openEdit}>
              <Pencil className="h-4 w-4" aria-hidden="true" /> {t('orderDetail.editOrder')}
            </Button>
          ) : null}
        </div>
      </div>

      {transitionNotice ? (
        <p
          role="status"
          className="rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-700 dark:bg-brand-500/10 dark:text-brand-300"
        >
          {transitionNotice}
        </p>
      ) : null}
      {noteNotice ? (
        <p
          role="status"
          className="rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-700 dark:bg-brand-500/10 dark:text-brand-300"
        >
          {noteNotice}
        </p>
      ) : null}

      {order.duplicateOfOrderId ? (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">
          {t('orderDetail.possibleDuplicate', { order: order.duplicateOfOrderId })}
        </p>
      ) : null}

      {/* Status badges */}
      <div className="flex flex-wrap gap-2">
        <StatusBadge
          value={order.status}
          label={`${t('orderDetail.status')}: ${t(`orderStatuses.${order.status}`)}`}
          map={ORDER_STATUS_VARIANTS}
        />
        <StatusBadge
          value={order.paymentStatus}
          label={`${t('orderDetail.paymentStatus')}: ${t(`paymentStatuses.${order.paymentStatus}`)}`}
          map={PAYMENT_STATUS_VARIANTS}
        />
        <StatusBadge
          value={order.shippingStatus}
          label={`${t('orderDetail.shippingStatus')}: ${t(`shippingStatuses.${order.shippingStatus}`)}`}
          map={SHIPPING_STATUS_VARIANTS}
        />
        {order.settlementStatus ? (
          <Badge variant="outline">{t(`settlementStatuses.${order.settlementStatus}`)}</Badge>
        ) : null}
        {(order.tags || []).map((tag) => (
          <Badge key={tag} variant="default">
            {tag}
          </Badge>
        ))}
      </div>

      {/* Transitions */}
      {canManage && offeredTransitions.length > 0 ? (
        <Card>
          <div className="flex flex-wrap gap-2 px-4 py-3">
            {offeredTransitions.map((to) => (
              <Button
                key={to}
                size="sm"
                variant={to === 'cancelled' ? 'destructive' : 'outline'}
                onClick={() => {
                  setTransitionError('');
                  setTransitionTarget(to);
                }}
              >
                {t('orderDetail.transitionTo', { status: t(`orderStatuses.${to}`) })}
              </Button>
            ))}
          </div>
        </Card>
      ) : null}
      {!editable && canManage ? (
        <p className="text-sm text-slate-500 dark:text-slate-400">{t('orderDetail.notEditable')}</p>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Customer snapshot */}
        <Card>
          <div className="px-4 pt-4">
            <h2 className="section-title">{t('orderDetail.customerSnapshot')}</h2>
          </div>
          <dl className="space-y-2 px-4 py-3 text-sm">
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500">{t('orders.customer')}</dt>
              <dd className="font-medium text-slate-900 dark:text-slate-100">{customerName}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500">{t('customers.phone')}</dt>
              <dd dir="ltr" className="font-medium">
                {customer.phone || '—'}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500">{t('customers.city')}</dt>
              <dd>{order.city || customer.city || '—'}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500">{t('orderDetail.address')}</dt>
              <dd className="text-end">{order.address || customer.address || '—'}</dd>
            </div>
            {customer.notes ? (
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">{t('customers.notes')}</dt>
                <dd className="text-end">{customer.notes}</dd>
              </div>
            ) : null}
            {order.externalOrderId ? (
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">{t('orderDetail.externalOrderId')}</dt>
                <dd dir="ltr">{order.externalOrderId}</dd>
              </div>
            ) : null}
            {order.carrierId ? (
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">{t('orderDetail.carrier')}</dt>
                <dd dir="ltr">{order.carrierId}</dd>
              </div>
            ) : null}
            {order.trackingNumber ? (
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">{t('orderDetail.trackingNumber')}</dt>
                <dd dir="ltr">{order.trackingNumber}</dd>
              </div>
            ) : null}
            {Number.isInteger(order.confirmationAttempts) ? (
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">{t('orderDetail.confirmationAttempts')}</dt>
                <dd>{order.confirmationAttempts}</dd>
              </div>
            ) : null}
          </dl>
        </Card>

        {/* Totals */}
        <Card>
          <div className="px-4 pt-4">
            <h2 className="section-title">{t('orderDetail.totals')}</h2>
          </div>
          <dl className="space-y-2 px-4 py-3 text-sm">
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500">{t('orderDetail.subtotal')}</dt>
              <dd dir="ltr">{Number.isInteger(subtotal) ? money(subtotal) : '—'}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500">{t('orderDetail.discount')}</dt>
              {/* DIAG-29: the minus sign belongs to a real discount only —
                  a zero discount previously rendered "−MAD 0.00" because
                  the sign was hardcoded. formatMoney itself now places
                  the sign locale-correctly for any genuinely negative value. */}
              <dd dir="ltr">{discount > 0 ? `−${money(discount)}` : money(discount)}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500">{t('orderDetail.shipping')}</dt>
              <dd dir="ltr">{money(shipping)}</dd>
            </div>
            <div className="flex justify-between gap-2 border-t border-slate-100 pt-2 font-semibold text-slate-900 dark:border-ink-800 dark:text-white">
              <dt>{t('orderDetail.codAmount')}</dt>
              <dd dir="ltr">{Number.isInteger(codAmount) ? money(codAmount) : '—'}</dd>
            </div>
            {Number.isInteger(order.productCostMinor) ? (
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">{t('orderDetail.productCost')}</dt>
                <dd dir="ltr">{money(order.productCostMinor)}</dd>
              </div>
            ) : null}
          </dl>
          {(order.notes || order.customerNotes) && (
            <div className="space-y-2 border-t border-slate-100 px-4 py-3 text-sm dark:border-ink-800">
              {order.notes ? (
                <p>
                  <span className="font-medium text-slate-900 dark:text-slate-100">
                    {t('orderDetail.notes')}:{' '}
                  </span>
                  <span className="text-slate-600 dark:text-slate-300">{order.notes}</span>
                </p>
              ) : null}
              {order.customerNotes ? (
                <p>
                  <span className="font-medium text-slate-900 dark:text-slate-100">
                    {t('orderDetail.customerNotes')}:{' '}
                  </span>
                  <span className="text-slate-600 dark:text-slate-300">{order.customerNotes}</span>
                </p>
              ) : null}
            </div>
          )}
        </Card>
      </div>

      {/* Items (snapshotted prices) */}
      <Card>
        <div className="px-4 pt-4">
          <h2 className="section-title">{t('orderDetail.items')}</h2>
        </div>
        {items.length === 0 ? (
          <p className="px-4 py-6 text-sm text-slate-500 dark:text-slate-400">{t('common.notAvailable')}</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('orderDetail.variant')}</TableHead>
                <TableHead>{t('orderDetail.sku')}</TableHead>
                <TableHead>{t('orderDetail.quantity')}</TableHead>
                <TableHead>{t('orderDetail.unitPrice')}</TableHead>
                <TableHead>{t('orderDetail.lineTotal')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item, i) => (
                <TableRow key={item.variantId || item.id || i}>
                  <TableCell>
                    <span className="block font-medium text-slate-900 dark:text-slate-100">
                      {orderItemLabel(item)}
                    </span>
                    {item.name && orderItemLabel(item) !== item.name ? (
                      <span className="block text-xs text-slate-500">{item.name}</span>
                    ) : null}
                  </TableCell>
                  <TableCell dir="ltr">{item.sku || '—'}</TableCell>
                  <TableCell dir="ltr">{item.quantity ?? '—'}</TableCell>
                  <TableCell dir="ltr" className="whitespace-nowrap">
                    {Number.isInteger(item.unitPriceMinor) ? money(item.unitPriceMinor) : '—'}
                  </TableCell>
                  <TableCell dir="ltr" className="whitespace-nowrap font-medium">
                    {Number.isInteger(item.lineTotalMinor) ? money(item.lineTotalMinor) : '—'}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>

      {/* AI panel (Phase 5, task 5.5): risk insight + message suggestion.
          "Apply" only copies the draft into the note composer below — it
          never sends anything itself. */}
      <OrderAiPanel
        order={order}
        customerId={order.customerId || customer?.id || null}
        onApplySuggestion={(text) => {
          noteForm.setValue('text', text);
          setNoteNotice(t('ai.appliedToComposer'));
        }}
      />

      {/* History timeline */}
      <Card>
        <div className="flex items-center gap-2 px-4 pt-4">
          <History className="h-4 w-4 text-brand-700" aria-hidden="true" />
          <h2 className="section-title">{t('orderDetail.history')}</h2>
        </div>
        {eventsQuery.isPending ? (
          <div className="flex justify-center px-4 py-8">
            <Spinner label={t('common.loading')} />
          </div>
        ) : events.length === 0 ? (
          <p className="px-4 py-6 text-sm text-slate-500 dark:text-slate-400">{t('orderDetail.noEvents')}</p>
        ) : (
          <>
            <ol className="relative space-y-4 px-4 py-4">
              {events.map((e) => (
                <li key={e.id} className="relative border-s-2 border-slate-200 ps-4 dark:border-ink-700">
                  <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    {e.type && EVENT_TYPE_KEYS[e.type] ? t(EVENT_TYPE_KEYS[e.type]) : e.type || '—'}
                    {(e.previousStatus || e.fromStatus) && (e.newStatus || e.toStatus) ? (
                      <span className="ms-2 inline-flex items-center gap-1">
                        <StatusBadge
                          value={e.previousStatus || e.fromStatus}
                          label={t(`orderStatuses.${e.previousStatus || e.fromStatus}`)}
                          map={ORDER_STATUS_VARIANTS}
                        />
                        <span aria-hidden="true">→</span>
                        <StatusBadge
                          value={e.newStatus || e.toStatus}
                          label={t(`orderStatuses.${e.newStatus || e.toStatus}`)}
                          map={ORDER_STATUS_VARIANTS}
                        />
                      </span>
                    ) : null}
                  </p>
                  {e.note ? (
                    <p className="mt-0.5 text-sm text-slate-600 dark:text-slate-300">{e.note}</p>
                  ) : null}
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {e.createdAt ? formatDateTime(e.createdAt, { locale: dateLocale }) : ''}
                    {e.actorName
                      ? ` · ${t('orderDetail.by')} ${e.actorName}`
                      : e.actor
                        ? ` · ${t('orderDetail.by')} ${e.actor}`
                        : ` · ${t('orderDetail.system')}`}
                    {e.source ? ` · ${e.source}` : ''}
                  </p>
                </li>
              ))}
            </ol>
            <Pagination meta={eventsMeta} onPageChange={setEventsPage} t={t} />
          </>
        )}
      </Card>

      {/* Internal notes */}
      {canManage ? (
        <Card>
          <div className="px-4 pt-4">
            <h2 className="section-title">{t('orderDetail.addNote')}</h2>
          </div>
          <form
            onSubmit={noteForm.handleSubmit((values) => noteMutation.mutate(values.text))}
            className="space-y-3 px-4 py-3"
            noValidate
          >
            {noteError ? (
              <p
                role="alert"
                className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300"
              >
                {noteError}
              </p>
            ) : null}
            <FormField
              label={t('orderDetail.addNote')}
              htmlFor="order-note"
              error={noteForm.formState.errors.text?.message}
            >
              <Textarea
                id="order-note"
                rows={2}
                placeholder={t('orderDetail.notePlaceholder')}
                {...noteForm.register('text')}
              />
            </FormField>
            <div className="flex justify-end">
              <Button type="submit" size="sm" disabled={noteMutation.isPending}>
                {noteMutation.isPending ? <Spinner label={t('common.loading')} /> : t('orderDetail.addNote')}
              </Button>
            </div>
          </form>
        </Card>
      ) : null}

      {/* Transition confirm modal */}
      <Modal
        open={Boolean(transitionTarget)}
        onClose={() => setTransitionTarget(null)}
        title={
          transitionTarget
            ? t('orderDetail.transitionTo', { status: t(`orderStatuses.${transitionTarget}`) })
            : ''
        }
      >
        <form
          onSubmit={transitionForm.handleSubmit((values) =>
            transitionMutation.mutate({ to: transitionTarget, note: values.note }),
          )}
          className="space-y-4"
          noValidate
        >
          {transitionError ? (
            <p
              role="alert"
              className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300"
            >
              {transitionError}
            </p>
          ) : null}
          <FormField
            label={t('orderDetail.transitionNote')}
            htmlFor="transition-note"
            error={transitionForm.formState.errors.note?.message}
            required={transitionTarget === 'delivered' || transitionTarget === 'cancelled'}
          >
            <Textarea
              id="transition-note"
              rows={2}
              placeholder={t('orderDetail.transitionNotePlaceholder')}
              {...transitionForm.register('note')}
            />
          </FormField>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setTransitionTarget(null)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={transitionMutation.isPending}>
              {transitionMutation.isPending ? <Spinner label={t('common.loading')} /> : t('common.confirm')}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Edit modal (editable statuses only) */}
      <Modal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title={t('orderDetail.editOrder')}
        description={t('orderDetail.editHint')}
        className="max-w-2xl"
      >
        <form
          onSubmit={editForm.handleSubmit((values) => updateMutation.mutate(values))}
          className="space-y-4"
          noValidate
        >
          {editError ? (
            <p
              role="alert"
              className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300"
            >
              {editError}
            </p>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField
              label={t('customers.name')}
              htmlFor="edit-order-name"
              error={editForm.formState.errors.customerName?.message}
              required
            >
              <Input id="edit-order-name" {...editForm.register('customerName')} />
            </FormField>
            <FormField
              label={t('customers.phone')}
              htmlFor="edit-order-phone"
              error={editForm.formState.errors.customerPhone?.message}
              required
            >
              <Input id="edit-order-phone" dir="ltr" {...editForm.register('customerPhone')} />
            </FormField>
            <FormField label={t('customers.city')} htmlFor="edit-order-city">
              <Input id="edit-order-city" {...editForm.register('city')} />
            </FormField>
            <FormField label={t('orderDetail.address')} htmlFor="edit-order-address">
              <Input id="edit-order-address" {...editForm.register('address')} />
            </FormField>
          </div>
          <FormField label={t('orderDetail.notes')} htmlFor="edit-order-notes">
            <Textarea id="edit-order-notes" rows={2} {...editForm.register('notes')} />
          </FormField>
          <FormField label={t('orderDetail.tags')} htmlFor="edit-order-tags">
            <Input id="edit-order-tags" placeholder="vip" {...editForm.register('tags')} />
          </FormField>
          {(editForm.watch('items') || []).length > 0 ? (
            <div className="space-y-2">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {t('orderDetail.items')}
              </h3>
              {(editForm.watch('items') || []).map((item, index) => {
                const original = items[index] || {};
                return (
                  <div
                    key={item.variantId || index}
                    className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 px-3 py-2 dark:border-ink-700"
                  >
                    <span className="text-sm">
                      <span className="font-medium">{orderItemLabel(original)}</span>
                      <span className="block text-xs text-slate-500" dir="ltr">
                        {original.sku || ''}
                      </span>
                    </span>
                    <FormField label={t('orderDetail.quantity')} htmlFor={`edit-item-${index}-qty`}>
                      <Input
                        id={`edit-item-${index}-qty`}
                        type="number"
                        min="0"
                        className="h-9 w-20"
                        {...editForm.register(`items.${index}.quantity`)}
                      />
                    </FormField>
                  </div>
                );
              })}
              <p className="text-xs text-slate-500 dark:text-slate-400">{t('orderDetail.editHint')}</p>
            </div>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setEditOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={updateMutation.isPending}>
              {updateMutation.isPending ? (
                <Spinner label={t('common.loading')} />
              ) : (
                t('orderDetail.saveChanges')
              )}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export default OrderDetail;
