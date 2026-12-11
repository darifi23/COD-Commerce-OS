import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Eye, UserPlus, Users, X } from 'lucide-react';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { useLanguage } from '../i18n/LanguageContext';
import { customerService } from '../services/customers';
import { canManageCustomers } from '../lib/permissions';
import { ORDER_STATUS_VARIANTS } from '../lib/orderStatus';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  FilterBar,
  FormField,
  Input,
  Modal,
  Pagination,
  Select,
  Skeleton,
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
  formatDate,
  formatDateTime,
  formatMoney,
  dateLocale as uiDateLocale,
  formatPercent,
} from '../lib/utils';
import { useListParams } from '../hooks/useListParams';
import { useDebouncedValue } from '../hooks/useDebouncedValue';

// Customers (Phase 2) — docs/API_DOCUMENTATION.md §7.
// Keyed by workspace + normalised phone. Metrics are computed server-side
// from order history and shown exactly as returned — never typed in.
// NOTE: the documented `search` matches name or phone only; there is no
// server-side city search in §7, so city matching is client-side on the
// loaded page (see the `visibleCustomers` filter below).

const RETURN_RATE_BANDS = ['low', 'medium', 'high'];

export function Customers() {
  const { currentWorkspaceId, role } = useWorkspace();
  const { t, locale } = useLanguage();
  const queryClient = useQueryClient();
  // UX-03: list state in the URL. UX-04: search debounced before the query key.
  const [params, setParams] = useListParams({ page: '1', search: '', tag: '', band: 'all' });
  const page = Number(params.page) || 1;
  const search = params.search;
  const tagFilter = params.tag;
  const bandFilter = params.band;
  const debouncedSearch = useDebouncedValue(search);
  const [createOpen, setCreateOpen] = useState(false);
  const [detailId, setDetailId] = useState(null);
  const [actionError, setActionError] = useState('');
  const [actionNotice, setActionNotice] = useState('');

  const canManage = canManageCustomers(role);

  const customersQuery = useQuery({
    queryKey: ['customers', currentWorkspaceId, page, debouncedSearch, tagFilter, bandFilter],
    queryFn: () =>
      customerService.list({
        page,
        limit: 20,
        search: debouncedSearch.trim() || undefined,
        tag: tagFilter.trim() || undefined,
        returnRateBand: bandFilter === 'all' ? undefined : bandFilter,
      }),
    enabled: Boolean(currentWorkspaceId),
    staleTime: 30 * 1000,
  });

  // List envelopes carry the bare array in `data` (§1.5).
  const customers = customersQuery.data?.data ?? [];
  const meta = customersQuery.data?.meta || null;

  // City is not searchable server-side (§7): match it on the loaded page.
  const visibleCustomers = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        customerDisplayName(c).toLowerCase().includes(q) ||
        (c.phone || '').toLowerCase().includes(q) ||
        (c.city || '').toLowerCase().includes(q),
    );
  }, [customers, debouncedSearch]);

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['customers', currentWorkspaceId] });

  const createSchema = useMemo(
    () =>
      z.object({
        name: z.string().min(2, t('validation.nameMin')),
        phone: z.string().min(6, t('validation.phoneInvalid')),
        city: z.string().optional(),
        address: z.string().optional(),
        tags: z.string().optional(),
        notes: z.string().optional(),
      }),
    [t],
  );
  const createForm = useForm({
    resolver: zodResolver(createSchema),
    defaultValues: { name: '', phone: '', city: '', address: '', tags: '', notes: '' },
  });

  const createMutation = useMutation({
    mutationFn: (values) =>
      customerService.create({
        name: values.name.trim(),
        phone: values.phone.trim(),
        city: values.city?.trim() || undefined,
        address: values.address?.trim() || undefined,
        tags: values.tags
          ? values.tags
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : undefined,
        notes: values.notes?.trim() || undefined,
      }),
    onSuccess: () => {
      setActionNotice(t('customers.created'));
      setActionError('');
      setCreateOpen(false);
      createForm.reset();
      invalidate();
    },
    onError: (err) => setActionError(apiErrorMessage(err, t('errors.serverError'))),
  });

  const dateLocale = uiDateLocale(locale);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="page-title">{t('customers.title')}</h1>
          <p className="page-subtitle">{t('customers.subtitle')}</p>
        </div>
        {canManage ? (
          <Button
            onClick={() => {
              setActionError('');
              setCreateOpen(true);
            }}
          >
            <UserPlus className="h-4 w-4" aria-hidden="true" />
            {t('customers.createCustomer')}
          </Button>
        ) : null}
      </div>

      {!canManage ? (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">
          {t('customers.cannotManage')}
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
      {actionNotice ? (
        <p
          role="status"
          className="rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-700 dark:bg-brand-500/10 dark:text-brand-300"
        >
          {actionNotice}
        </p>
      ) : null}

      <Card>
        <div className="border-b border-slate-100 px-4 py-3 dark:border-ink-800">
          <FilterBar
            search={{
              value: search,
              onChange: (v) => setParams({ search: v }),
              placeholder: t('customers.searchPlaceholder'),
            }}
            filters={[
              {
                key: 'band',
                label: t('customers.returnRateBand'),
                value: bandFilter,
                onChange: (v) => setParams({ band: v }),
                options: [
                  { value: 'all', label: t('common.all') },
                  ...RETURN_RATE_BANDS.map((b) => ({
                    value: b,
                    label: t(`customers.band${b[0].toUpperCase()}${b.slice(1)}`),
                  })),
                ],
              },
            ]}
          >
            <label className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
              <span className="whitespace-nowrap">{t('customers.tags')}</span>
              <Input
                value={tagFilter}
                onChange={(e) => setParams({ tag: e.target.value })}
                placeholder={t('customers.tagPlaceholder')}
                className="h-9 w-32"
                aria-label={t('customers.tags')}
              />
            </label>
          </FilterBar>
        </div>

        {customersQuery.isPending ? (
          <div className="space-y-3 px-4 py-4" aria-label={t('common.loading')}>
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-2/3" />
          </div>
        ) : customersQuery.isError ? (
          <div className="px-4 py-12 text-center">
            <p role="alert" className="text-sm text-red-600 dark:text-red-400">
              {apiErrorMessage(customersQuery.error, t('errors.serverError'))}
            </p>
            <Button variant="outline" size="sm" className="mt-4" onClick={() => customersQuery.refetch()}>
              {t('common.retry')}
            </Button>
          </div>
        ) : visibleCustomers.length === 0 ? (
          <EmptyState
            icon={Users}
            title={t('customers.noCustomers')}
            description={t('customers.noCustomersHint')}
            action={
              canManage ? (
                <Button
                  onClick={() => setCreateOpen(true)}
                  aria-label={t('customers.createCustomerEmptyLabel')}
                >
                  {t('customers.createCustomer')}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('customers.name')}</TableHead>
                  <TableHead>{t('customers.phone')}</TableHead>
                  <TableHead>{t('customers.city')}</TableHead>
                  <TableHead>{t('customers.tags')}</TableHead>
                  <TableHead>{t('customers.totalOrders')}</TableHead>
                  <TableHead>{t('customers.deliveredRevenue')}</TableHead>
                  <TableHead>{t('customers.returnRate')}</TableHead>
                  <TableHead>{t('common.actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibleCustomers.map((c) => {
                  const m = c.metrics || {};
                  const returnRate = typeof m.returnRate === 'number' ? m.returnRate : null;
                  const deliveredRevenue = m.totalDeliveredRevenueMinor;
                  return (
                    <TableRow key={c.id}>
                      <TableCell className="whitespace-nowrap">
                        <span className="block font-medium text-slate-900 dark:text-slate-100">
                          {customerDisplayName(c)}
                        </span>
                        {m.lastOrderAt ? (
                          <span className="block whitespace-nowrap text-xs text-slate-500">
                            {t('customers.lastOrderAt')}: {formatDate(m.lastOrderAt, { locale: dateLocale })}
                          </span>
                        ) : null}
                      </TableCell>
                      <TableCell dir="ltr" className="whitespace-nowrap">
                        {c.phone || '—'}
                      </TableCell>
                      <TableCell>{c.city || '—'}</TableCell>
                      <TableCell>
                        <span className="flex flex-wrap gap-1">
                          {(c.tags || []).map((tag) => (
                            <Badge key={tag} variant="default">
                              {tag}
                            </Badge>
                          ))}
                        </span>
                      </TableCell>
                      <TableCell>{m.totalOrders ?? '—'}</TableCell>
                      <TableCell dir="ltr" className="whitespace-nowrap">
                        {Number.isInteger(deliveredRevenue)
                          ? formatMoney(deliveredRevenue, c.currency || 'MAD', locale)
                          : '—'}
                      </TableCell>
                      <TableCell dir="ltr">{returnRate === null ? '—' : formatPercent(returnRate, 1, locale)}</TableCell>
                      <TableCell>
                        <Button variant="ghost" size="sm" onClick={() => setDetailId(c.id)}>
                          <Eye className="h-4 w-4" aria-hidden="true" /> {t('customers.viewDetails')}
                        </Button>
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

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title={t('customers.createCustomer')}>
        <form
          onSubmit={createForm.handleSubmit((values) => createMutation.mutate(values))}
          className="space-y-4"
          noValidate
        >
          {actionError ? (
            <p
              role="alert"
              className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300"
            >
              {actionError}
            </p>
          ) : null}
          <FormField
            label={t('customers.name')}
            htmlFor="customer-name"
            error={createForm.formState.errors.name?.message}
            required
          >
            <Input id="customer-name" {...createForm.register('name')} />
          </FormField>
          <FormField
            label={t('customers.phone')}
            htmlFor="customer-phone"
            error={createForm.formState.errors.phone?.message}
            required
          >
            <Input id="customer-phone" dir="ltr" placeholder="0612345678" {...createForm.register('phone')} />
          </FormField>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label={t('customers.city')} htmlFor="customer-city">
              <Input id="customer-city" {...createForm.register('city')} />
            </FormField>
            <FormField label={t('customers.tags')} htmlFor="customer-tags" hint="vip, …">
              <Input id="customer-tags" placeholder="vip" {...createForm.register('tags')} />
            </FormField>
          </div>
          <FormField label={t('customers.address')} htmlFor="customer-address">
            <Input id="customer-address" {...createForm.register('address')} />
          </FormField>
          <FormField label={t('customers.notes')} htmlFor="customer-notes">
            <Textarea id="customer-notes" rows={3} {...createForm.register('notes')} />
          </FormField>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={createMutation.isPending}>
              {createMutation.isPending ? <Spinner label={t('common.loading')} /> : t('common.create')}
            </Button>
          </div>
        </form>
      </Modal>

      {detailId ? (
        <CustomerDetail customerId={detailId} onClose={() => setDetailId(null)} onChanged={invalidate} />
      ) : null}
    </div>
  );
}

// Detail modal: server-computed metrics, latest 20 orders, append-only
// notes and tag editing (Operator+).
function CustomerDetail({ customerId, onClose, onChanged }) {
  const { currentWorkspaceId, role } = useWorkspace();
  const { t, locale } = useLanguage();
  const queryClient = useQueryClient();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState(false);
  const [newTag, setNewTag] = useState('');

  const canManage = canManageCustomers(role);
  const dateLocale = uiDateLocale(locale);

  const detailQuery = useQuery({
    queryKey: ['customer', currentWorkspaceId, customerId],
    queryFn: () => customerService.get(customerId),
    enabled: Boolean(currentWorkspaceId && customerId),
    staleTime: 10 * 1000,
  });
  // GET /customers/:id returns `{ customer }` only (metrics live on
  // customer.metrics); order history is a separate endpoint.
  const customer = detailQuery.data?.customer || null;
  const metrics = customer?.metrics || {};

  const ordersQuery = useQuery({
    queryKey: ['customer-orders', currentWorkspaceId, customerId],
    queryFn: () => customerService.listOrders(customerId, { page: 1, limit: 20 }),
    enabled: Boolean(currentWorkspaceId && customerId),
    staleTime: 10 * 1000,
  });
  const orders = ordersQuery.data?.data ?? [];

  const invalidateDetail = () => {
    queryClient.invalidateQueries({ queryKey: ['customer', currentWorkspaceId, customerId] });
    queryClient.invalidateQueries({ queryKey: ['customer-orders', currentWorkspaceId, customerId] });
    onChanged();
  };

  const editSchema = useMemo(
    () =>
      z.object({
        name: z.string().min(2, t('validation.nameMin')),
        city: z.string().optional(),
        address: z.string().optional(),
        notes: z.string().optional(),
        // Schema name is `whatsappConsent` (granted/denied/unknown).
        whatsappConsent: z.string().optional(),
      }),
    [t],
  );
  const editForm = useForm({ resolver: zodResolver(editSchema) });

  const updateMutation = useMutation({
    mutationFn: (values) =>
      customerService.update(customerId, {
        name: values.name.trim(),
        city: values.city?.trim() || undefined,
        address: values.address?.trim() || undefined,
        notes: values.notes?.trim(),
        whatsappConsent: values.whatsappConsent || undefined,
      }),
    onSuccess: () => {
      setNotice(t('customers.updated'));
      setError('');
      setEditing(false);
      invalidateDetail();
    },
    onError: (err) => setError(apiErrorMessage(err, t('errors.serverError'))),
  });

  const noteSchema = useMemo(() => z.object({ text: z.string().min(1, t('validation.required')) }), [t]);
  const noteForm = useForm({ resolver: zodResolver(noteSchema), defaultValues: { text: '' } });
  const noteMutation = useMutation({
    mutationFn: (text) => customerService.addNote(customerId, text),
    onSuccess: () => {
      setNotice(t('customers.noteAdded'));
      setError('');
      noteForm.reset();
      invalidateDetail();
    },
    onError: (err) => setError(apiErrorMessage(err, t('errors.serverError'))),
  });

  const addTagMutation = useMutation({
    mutationFn: (tag) => customerService.addTags(customerId, [tag]),
    onSuccess: () => {
      setNotice(t('customers.tagAdded'));
      setError('');
      setNewTag('');
      invalidateDetail();
    },
    onError: (err) => setError(apiErrorMessage(err, t('errors.serverError'))),
  });

  const removeTagMutation = useMutation({
    mutationFn: (tag) => customerService.removeTag(customerId, tag),
    onSuccess: () => {
      setNotice(t('customers.tagRemoved'));
      setError('');
      invalidateDetail();
    },
    onError: (err) => setError(apiErrorMessage(err, t('errors.serverError'))),
  });

  const startEdit = () => {
    editForm.reset({
      name: customerDisplayName(customer) === '—' ? '' : customerDisplayName(customer),
      city: customer?.city || '',
      address: customer?.address || '',
      notes: customer?.notes || '',
      whatsappConsent: customer?.whatsappConsent || '',
    });
    setEditing(true);
  };

  const deliveredRevenue = metrics.totalDeliveredRevenueMinor;
  const totalSpent = metrics.totalSpentMinor;
  const metricCards = [
    { label: t('customers.totalOrders'), value: metrics.totalOrders ?? '—' },
    { label: t('customers.deliveredOrders'), value: metrics.deliveredOrders ?? '—' },
    { label: t('customers.cancelledOrders'), value: metrics.cancelledOrders ?? '—' },
    { label: t('customers.returnedOrders'), value: metrics.returnedOrders ?? '—' },
    {
      label: t('customers.returnRate'),
      value: typeof metrics.returnRate === 'number' ? formatPercent(metrics.returnRate, 1, locale) : '—',
    },
    {
      label: t('customers.deliveredRevenue'),
      value: Number.isInteger(deliveredRevenue)
        ? formatMoney(deliveredRevenue, customer?.currency || 'MAD', locale)
        : '—',
    },
    {
      label: t('customers.totalSpent'),
      value: Number.isInteger(totalSpent)
        ? formatMoney(totalSpent, customer?.currency || 'MAD', locale)
        : '—',
    },
    {
      label: t('customers.firstOrderAt'),
      value: metrics.firstOrderAt ? formatDate(metrics.firstOrderAt, { locale: dateLocale }) : '—',
    },
    {
      label: t('customers.lastOrderAt'),
      value: metrics.lastOrderAt ? formatDate(metrics.lastOrderAt, { locale: dateLocale }) : '—',
    },
  ];

  return (
    <Modal
      open
      onClose={onClose}
      title={t('customers.detailsTitle')}
      description={customerDisplayName(customer)}
      className="max-w-2xl"
    >
      {detailQuery.isPending ? (
        <div className="flex justify-center py-8">
          <Spinner label={t('common.loading')} />
        </div>
      ) : detailQuery.isError || !customer ? (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {apiErrorMessage(detailQuery.error, t('errors.serverError'))}
        </p>
      ) : (
        <div className="space-y-5">
          {error ? (
            <p
              role="alert"
              className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300"
            >
              {error}
            </p>
          ) : null}
          {notice ? (
            <p
              role="status"
              className="rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-700 dark:bg-brand-500/10 dark:text-brand-300"
            >
              {notice}
            </p>
          ) : null}

          {editing ? (
            <form
              onSubmit={editForm.handleSubmit((values) => updateMutation.mutate(values))}
              className="space-y-3"
              noValidate
            >
              <FormField
                label={t('customers.name')}
                htmlFor="edit-customer-name"
                error={editForm.formState.errors.name?.message}
                required
              >
                <Input id="edit-customer-name" {...editForm.register('name')} />
              </FormField>
              <div className="grid gap-3 sm:grid-cols-2">
                <FormField label={t('customers.city')} htmlFor="edit-customer-city">
                  <Input id="edit-customer-city" {...editForm.register('city')} />
                </FormField>
                <FormField label={t('customers.whatsappOptIn')} htmlFor="edit-customer-whatsapp">
                  <Select id="edit-customer-whatsapp" {...editForm.register('whatsappConsent')}>
                    <option value="">{t('customers.unknown')}</option>
                    <option value="granted">{t('customers.optedIn')}</option>
                    <option value="denied">{t('customers.optedOut')}</option>
                  </Select>
                </FormField>
              </div>
              <FormField label={t('customers.address')} htmlFor="edit-customer-address">
                <Input id="edit-customer-address" {...editForm.register('address')} />
              </FormField>
              <FormField label={t('customers.notes')} htmlFor="edit-customer-notes">
                <Textarea id="edit-customer-notes" rows={3} {...editForm.register('notes')} />
              </FormField>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="secondary" size="sm" onClick={() => setEditing(false)}>
                  {t('common.cancel')}
                </Button>
                <Button type="submit" size="sm" disabled={updateMutation.isPending}>
                  {updateMutation.isPending ? <Spinner label={t('common.loading')} /> : t('common.save')}
                </Button>
              </div>
            </form>
          ) : (
            <div className="space-y-2 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <dl className="space-y-1">
                  <div className="flex gap-2">
                    <dt className="text-slate-500">{t('customers.phone')}:</dt>
                    <dd dir="ltr" className="font-medium">
                      {customer.phone || '—'}
                    </dd>
                  </div>
                  <div className="flex gap-2">
                    <dt className="text-slate-500">{t('customers.city')}:</dt>
                    <dd>{customer.city || '—'}</dd>
                  </div>
                  <div className="flex gap-2">
                    <dt className="text-slate-500">{t('customers.address')}:</dt>
                    <dd>{customer.address || '—'}</dd>
                  </div>
                  <div className="flex gap-2">
                    <dt className="text-slate-500">{t('customers.whatsappOptIn')}:</dt>
                    <dd>
                      {customer.whatsappConsent
                        ? t(
                            `customers.${customer.whatsappConsent === 'granted' ? 'optedIn' : customer.whatsappConsent === 'denied' ? 'optedOut' : 'unknown'}`,
                          )
                        : t('customers.unknown')}
                    </dd>
                  </div>
                </dl>
                {canManage ? (
                  <Button variant="outline" size="sm" onClick={startEdit}>
                    {t('common.edit')}
                  </Button>
                ) : null}
              </div>
              {customer.notes ? (
                <p className="rounded-lg bg-slate-50 px-3 py-2 text-slate-600 dark:bg-ink-800 dark:text-slate-300">
                  {customer.notes}
                </p>
              ) : null}
              <div className="flex flex-wrap items-center gap-1 pt-1">
                {(customer.tags || []).map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700 dark:bg-ink-700 dark:text-slate-300"
                  >
                    {tag}
                    {canManage ? (
                      <button
                        type="button"
                        onClick={() => removeTagMutation.mutate(tag)}
                        aria-label={`${t('common.remove')} ${tag}`}
                        className="rounded-full p-0.5 hover:bg-slate-200 dark:hover:bg-ink-600"
                      >
                        <X className="h-3 w-3" aria-hidden="true" />
                      </button>
                    ) : null}
                  </span>
                ))}
                {canManage ? (
                  <span className="inline-flex items-center gap-1">
                    <Input
                      value={newTag}
                      onChange={(e) => setNewTag(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && newTag.trim()) {
                          e.preventDefault();
                          addTagMutation.mutate(newTag.trim());
                        }
                      }}
                      placeholder={t('customers.tagPlaceholder')}
                      className="h-7 w-28 text-xs"
                      aria-label={t('customers.addTag')}
                    />
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={!newTag.trim() || addTagMutation.isPending}
                      onClick={() => addTagMutation.mutate(newTag.trim())}
                    >
                      {t('customers.addTag')}
                    </Button>
                  </span>
                ) : null}
              </div>
            </div>
          )}

          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {t('customers.metrics')}
            </h3>
            <dl className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
              {metricCards.map((m) => (
                <div key={m.label} className="rounded-lg bg-slate-50 px-3 py-2 dark:bg-ink-800">
                  <dt className="text-xs text-slate-500">{m.label}</dt>
                  <dd className="mt-0.5 font-semibold text-slate-900 dark:text-white" dir="ltr">
                    {m.value}
                  </dd>
                </div>
              ))}
            </dl>
          </div>

          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {t('customers.orderHistory')}
            </h3>
            {orders.length === 0 ? (
              <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">{t('customers.noOrdersHint')}</p>
            ) : (
              <ul className="mt-2 divide-y divide-slate-100 dark:divide-ink-800">
                {orders.map((o) => (
                  <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                    <Link
                      to={`/orders/${o.id}`}
                      className="font-medium text-brand-700 hover:text-brand-800"
                      onClick={onClose}
                    >
                      {o.orderNumber || o.id}
                    </Link>
                    <span className="flex items-center gap-2">
                      <StatusBadge
                        value={o.status}
                        label={t(`orderStatuses.${o.status}`)}
                        map={ORDER_STATUS_VARIANTS}
                      />
                      <span dir="ltr" className="font-medium">
                        {formatMoney(o.codAmountMinor ?? o.totalMinor, o.currency || 'MAD', locale)}
                      </span>
                      <span className="text-xs text-slate-500">
                        {o.createdAt ? formatDateTime(o.createdAt, { locale: dateLocale }) : ''}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {canManage ? (
            <form
              onSubmit={noteForm.handleSubmit((values) => noteMutation.mutate(values.text))}
              className="space-y-2"
              noValidate
            >
              <p className="text-xs text-slate-500 dark:text-slate-400">{t('customers.notesHint')}</p>
              <FormField
                label={t('customers.addNote')}
                htmlFor="customer-note"
                error={noteForm.formState.errors.text?.message}
              >
                <Textarea
                  id="customer-note"
                  rows={2}
                  placeholder={t('customers.notePlaceholder')}
                  {...noteForm.register('text')}
                />
              </FormField>
              <div className="flex justify-end">
                <Button type="submit" size="sm" disabled={noteMutation.isPending}>
                  {noteMutation.isPending ? <Spinner label={t('common.loading')} /> : t('customers.addNote')}
                </Button>
              </div>
            </form>
          ) : null}

          <div className="flex justify-end">
            <Button variant="secondary" onClick={onClose}>
              {t('common.close')}
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

export default Customers;
