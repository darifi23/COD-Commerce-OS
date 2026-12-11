import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Download, Wallet } from 'lucide-react';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { useLanguage } from '../i18n/LanguageContext';
import { financeService, defaultFinanceRange } from '../services/finance';
import { orderService } from '../services/orders';
import { storeService } from '../services/stores';
import { canDelete, canManageFinance, canViewFinance } from '../lib/permissions';
import {
  ProfitBreakdown,
  grossProfitLines,
  netProfitLines,
  orderProfitLines,
  revenueLines,
} from '../components/finance/ProfitBreakdown';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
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
  formatDate,
  formatMoney,
  madToMinor,
  minorToMad,
  formatPercent,
} from '../lib/utils';
import { useListParams } from '../hooks/useListParams';
import { dateRangeError, dateStringInTimezone } from '../lib/dates';

// Finance (Phase 3) — docs/API_DOCUMENTATION.md §10.
// Tabs: Profit report | Expenses | Ledger. Every figure comes from the
// backend; an empty workspace shows empty states, never invented
// numbers. Every profit figure expands to its calculation lines
// (PRD §9.4) via ProfitBreakdown. Money is integer centimes on the
// wire; MAD amounts typed in the expense modal are converted in the
// service layer (services/finance.js).

const EXPENSE_CATEGORIES = [
  'advertising',
  'packaging',
  'shipping',
  'return_shipping',
  'fees',
  'rent',
  'salaries',
  'software',
  'tools',
  'other',
];
const AD_ALLOCATION_MODES = ['per_delivered', 'per_delivered_order', 'per_order', 'revenue_based'];

function expenseList(data) {
  if (!data) return [];
  if (Array.isArray(data)) return data;
  if (Array.isArray(data.expenses)) return data.expenses;
  return [];
}

function ledgerList(data) {
  if (!data) return [];
  if (Array.isArray(data)) return data;
  if (Array.isArray(data.entries)) return data.entries;
  return [];
}

function ExpenseModal({ open, onClose, expense, onSaved }) {
  const { t } = useLanguage();
  const [formError, setFormError] = useState('');
  const queryClient = useQueryClient();

  const schema = useMemo(
    () =>
      z.object({
        date: z.string().min(1, t('validation.required')),
        category: z.string().min(1, t('validation.required')),
        amountMad: z
          .string()
          .min(1, t('validation.required'))
          .refine((v) => {
            const minor = madToMinor(v);
            return minor !== null && minor > 0;
          }, t('validation.amountInvalid')),
        note: z.string().max(500).optional().or(z.literal('')),
        campaignRef: z.string().max(200).optional().or(z.literal('')),
        orderId: z.string().optional().or(z.literal('')),
      }),
    [t],
  );

  const form = useForm({
    resolver: zodResolver(schema),
    defaultValues: {
      date: expense?.date ? String(expense.date).slice(0, 10) : dateStringInTimezone(new Date()),
      category: expense?.category || 'advertising',
      amountMad: expense?.amount != null ? minorToMad(expense.amount) : '',
      note: expense?.description || expense?.note || '',
      campaignRef: expense?.campaignRef || '',
      orderId: expense?.orderId || '',
    },
  });

  // Recent orders for the optional order link. The link is stored on the
  // expense when the backend supports `orderId` (§10.1 documents no such
  // field — the service sends it only when set, and the server strips
  // unknown fields if unsupported).
  const ordersQuery = useQuery({
    queryKey: ['finance-expense-orders'],
    queryFn: () => orderService.list({ page: 1, limit: 50, sort: '-createdAt' }),
    enabled: open,
    retry: false,
    staleTime: 60 * 1000,
  });
  const recentOrders = ordersQuery.data?.data ?? [];

  const saveExpense = useMutation({
    mutationFn: (values) =>
      expense ? financeService.updateExpense(expense.id, values) : financeService.createExpense(values),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['finance-expenses'] });
      queryClient.invalidateQueries({ queryKey: ['finance-profit'] });
      onSaved();
    },
    onError: (err) => setFormError(apiErrorMessage(err, t('errors.serverError'))),
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={expense ? t('finance.editExpense') : t('finance.addExpense')}
      description={t('finance.expenseModalHint')}
    >
      <form
        onSubmit={form.handleSubmit((values) => {
          setFormError('');
          saveExpense.mutate({
            date: values.date,
            category: values.category,
            amountMad: values.amountMad,
            note: values.note || undefined,
            campaignRef: values.campaignRef || undefined,
            orderId: values.orderId || undefined,
          });
        })}
        className="space-y-4"
        noValidate
      >
        {formError ? <Notice tone="error">{formError}</Notice> : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            label={t('finance.expenseDate')}
            htmlFor="expense-date"
            error={form.formState.errors.date?.message}
            required
          >
            <Input id="expense-date" type="date" {...form.register('date')} />
          </FormField>
          <FormField
            label={t('finance.category')}
            htmlFor="expense-category"
            error={form.formState.errors.category?.message}
            required
          >
            <Select id="expense-category" {...form.register('category')}>
              {EXPENSE_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {t(`finance.categories.${c}`)}
                </option>
              ))}
            </Select>
          </FormField>
        </div>
        <FormField
          label={t('finance.amountMad')}
          htmlFor="expense-amount"
          error={form.formState.errors.amountMad?.message}
          required
        >
          <Input
            id="expense-amount"
            inputMode="decimal"
            placeholder="249.00"
            {...form.register('amountMad')}
          />
        </FormField>
        <FormField
          label={t('finance.campaignRef')}
          htmlFor="expense-campaign"
          error={form.formState.errors.campaignRef?.message}
        >
          <Input
            id="expense-campaign"
            placeholder={t('finance.campaignRefPlaceholder')}
            {...form.register('campaignRef')}
          />
        </FormField>
        <FormField label={t('finance.orderLink')} htmlFor="expense-order">
          <Select id="expense-order" {...form.register('orderId')}>
            <option value="">{t('finance.noOrder')}</option>
            {recentOrders.map((o) => (
              <option key={o.id} value={o.id}>
                {o.orderNumber || o.id}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField
          label={t('finance.note')}
          htmlFor="expense-note"
          error={form.formState.errors.note?.message}
        >
          <Input id="expense-note" placeholder={t('finance.notePlaceholder')} {...form.register('note')} />
        </FormField>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" disabled={saveExpense.isPending}>
            {saveExpense.isPending ? <Spinner label={t('common.loading')} /> : t('common.save')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

const SETTINGS_AD_MODES = ['per_order', 'per_delivered_order', 'revenue_based', 'manual'];

// Workspace finance defaults (GET/PATCH /finance/settings). Editing is
// Owner/Admin only — the backend returns 403 for everyone else.
function FinanceSettingsForm() {
  const { currentWorkspaceId, role } = useWorkspace();
  const { t } = useLanguage();
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState('');
  const [saved, setSaved] = useState(false);
  const canEdit = canDelete(role);

  const settingsQuery = useQuery({
    queryKey: ['finance-settings', currentWorkspaceId],
    queryFn: () => financeService.getSettings(),
    enabled: Boolean(currentWorkspaceId),
    retry: false,
    staleTime: 60 * 1000,
  });
  const settings = settingsQuery.data?.settings ?? null;

  if (settingsQuery.isPending) return <Spinner label={t('common.loading')} />;
  if (settingsQuery.isError || !settings) {
    return (
      <EmptyState
        icon={Wallet}
        title={t('finance.loadErrorTitle')}
        description={apiErrorMessage(settingsQuery.error, t('errors.serverError'))}
        action={<Button onClick={() => settingsQuery.refetch()}>{t('common.retry')}</Button>}
      />
    );
  }
  return (
    <FinanceSettingsFields
      key={currentWorkspaceId}
      settings={settings}
      canEdit={canEdit}
      onSaved={() => {
        setSaved(true);
        queryClient.invalidateQueries({ queryKey: ['finance-profit'] });
      }}
      formError={formError}
      setFormError={setFormError}
      saved={saved}
    />
  );
}

function FinanceSettingsFields({ settings, canEdit, onSaved, formError, setFormError, saved }) {
  const { t } = useLanguage();
  const queryClient = useQueryClient();

  const schema = useMemo(
    () =>
      z.object({
        adsAllocation: z.string().min(1, t('validation.required')),
        packagingMinorMad: z
          .string()
          .refine((v) => v === '' || madToMinor(v) !== null, t('validation.amountInvalid')),
        outboundShippingMinorMad: z
          .string()
          .refine((v) => v === '' || madToMinor(v) !== null, t('validation.amountInvalid')),
        returnShippingMinorMad: z
          .string()
          .refine((v) => v === '' || madToMinor(v) !== null, t('validation.amountInvalid')),
        feeFlatMinorMad: z
          .string()
          .refine((v) => v === '' || madToMinor(v) !== null, t('validation.amountInvalid')),
        feePercentage: z.string().refine((v) => {
          if (v === '') return true;
          const n = Number(v.trim().replace(',', '.'));
          return Number.isFinite(n) && n >= 0;
        }, t('validation.amountInvalid')),
      }),
    [t],
  );

  const form = useForm({
    resolver: zodResolver(schema),
    defaultValues: {
      adsAllocation: settings.adsAllocation || 'per_delivered_order',
      packagingMinorMad: settings.packagingMinor != null ? minorToMad(settings.packagingMinor) : '',
      outboundShippingMinorMad:
        settings.outboundShippingMinor != null ? minorToMad(settings.outboundShippingMinor) : '',
      returnShippingMinorMad:
        settings.returnShippingMinor != null ? minorToMad(settings.returnShippingMinor) : '',
      feeFlatMinorMad: settings.feeFlatMinor != null ? minorToMad(settings.feeFlatMinor) : '',
      feePercentage: settings.feePercentageBps ? String(settings.feePercentageBps / 100) : '',
    },
  });

  const saveSettings = useMutation({
    mutationFn: (values) => financeService.updateSettings(values),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['finance-settings'] });
      onSaved();
    },
    onError: (err) => setFormError(apiErrorMessage(err, t('errors.serverError'))),
  });

  return (
    <form
      onSubmit={form.handleSubmit((values) => {
        setFormError('');
        saveSettings.mutate(values);
      })}
      className="space-y-4"
      noValidate
    >
      {formError ? <Notice tone="error">{formError}</Notice> : null}
      {saved ? <Notice tone="success">{t('finance.settingsSaved')}</Notice> : null}
      {!canEdit ? (
        <p className="text-sm text-slate-500 dark:text-slate-400">{t('finance.settingsReadOnlyHint')}</p>
      ) : null}
      <FormField
        label={t('finance.adsAllocation')}
        htmlFor="settings-ads"
        error={form.formState.errors.adsAllocation?.message}
        required
      >
        <Select id="settings-ads" disabled={!canEdit} {...form.register('adsAllocation')}>
          {SETTINGS_AD_MODES.map((m) => (
            <option key={m} value={m}>
              {t(`finance.adModes.${m}`)}
            </option>
          ))}
        </Select>
      </FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          label={t('finance.packagingDefault')}
          htmlFor="settings-packaging"
          error={form.formState.errors.packagingMinorMad?.message}
        >
          <Input
            id="settings-packaging"
            inputMode="decimal"
            disabled={!canEdit}
            {...form.register('packagingMinorMad')}
          />
        </FormField>
        <FormField
          label={t('finance.outboundShippingDefault')}
          htmlFor="settings-outbound"
          error={form.formState.errors.outboundShippingMinorMad?.message}
        >
          <Input
            id="settings-outbound"
            inputMode="decimal"
            disabled={!canEdit}
            {...form.register('outboundShippingMinorMad')}
          />
        </FormField>
        <FormField
          label={t('finance.returnShippingDefault')}
          htmlFor="settings-return"
          error={form.formState.errors.returnShippingMinorMad?.message}
        >
          <Input
            id="settings-return"
            inputMode="decimal"
            disabled={!canEdit}
            {...form.register('returnShippingMinorMad')}
          />
        </FormField>
        <FormField
          label={t('finance.feeFlat')}
          htmlFor="settings-feeflat"
          error={form.formState.errors.feeFlatMinorMad?.message}
        >
          <Input
            id="settings-feeflat"
            inputMode="decimal"
            disabled={!canEdit}
            {...form.register('feeFlatMinorMad')}
          />
        </FormField>
      </div>
      <FormField
        label={t('finance.feePercentage')}
        htmlFor="settings-feepercent"
        error={form.formState.errors.feePercentage?.message}
      >
        <Input
          id="settings-feepercent"
          inputMode="decimal"
          placeholder="2.5"
          disabled={!canEdit}
          {...form.register('feePercentage')}
        />
      </FormField>
      {canEdit ? (
        <div className="flex justify-end">
          <Button type="submit" disabled={saveSettings.isPending}>
            {saveSettings.isPending ? <Spinner label={t('common.loading')} /> : t('common.save')}
          </Button>
        </div>
      ) : null}
    </form>
  );
}

export function Finance() {
  const { currentWorkspaceId, role } = useWorkspace();
  const { t, locale } = useLanguage();
  const queryClient = useQueryClient();
  // UX-03: tab, date range and list pages in the URL. Defaults come from
  // defaultFinanceRange() (workspace timezone, D6).
  const defaultRange = defaultFinanceRange();
  const [params, setParams] = useListParams({
    tab: 'profit',
    startDate: defaultRange.startDate,
    endDate: defaultRange.endDate,
    expensePage: '1',
    ledgerPage: '1',
  });
  const tab = ['profit', 'expenses', 'ledger', 'settings'].includes(params.tab) ? params.tab : 'profit';
  const setTab = (next) => setParams({ tab: next });
  const range = { startDate: params.startDate, endDate: params.endDate };
  const setRange = (patch) => setParams(typeof patch === 'function' ? patch(range) : patch);
  const [storeId, setStoreId] = useState('all');
  const [adMode, setAdMode] = useState('default');
  const expensePage = Number(params.expensePage) || 1;
  const setExpensePage = (value) => setParams({ expensePage: String(value) });
  const ledgerPage = Number(params.ledgerPage) || 1;
  const setLedgerPage = (value) => setParams({ ledgerPage: String(value) });
  const rangeError = dateRangeError(range.startDate, range.endDate);
  const [expenseModalOpen, setExpenseModalOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState(null);
  const [deletingExpense, setDeletingExpense] = useState(null);
  const [actionError, setActionError] = useState('');
  const [exporting, setExporting] = useState(false);

  const canView = canViewFinance(role);
  const canManage = canManageFinance(role);
  const canEditExpenses = canDelete(role); // expense edits are Owner/Admin only (§10.1)

  const filters = {
    startDate: range.startDate || undefined,
    endDate: range.endDate || undefined,
    storeId: storeId === 'all' ? undefined : storeId,
    adAllocationMode: adMode === 'default' ? undefined : adMode,
  };

  const profitQuery = useQuery({
    queryKey: ['finance-profit', currentWorkspaceId, filters],
    queryFn: () => financeService.getProfit(filters),
    enabled: Boolean(currentWorkspaceId) && canView,
    retry: false,
    staleTime: 60 * 1000,
  });
  const report = profitQuery.data?.data ?? null;
  const profitMeta = profitQuery.data?.meta ?? {};
  const perOrderRows = Array.isArray(report?.orders) ? report.orders : [];

  const byProductQuery = useQuery({
    queryKey: ['finance-profit-by-product', currentWorkspaceId, range],
    queryFn: () => financeService.getProfitByProduct({ startDate: range.startDate, endDate: range.endDate }),
    enabled: Boolean(currentWorkspaceId) && canView && tab === 'profit',
    retry: false,
    staleTime: 60 * 1000,
  });
  const byCarrierQuery = useQuery({
    queryKey: ['finance-profit-by-carrier', currentWorkspaceId, range],
    queryFn: () => financeService.getProfitByCarrier({ startDate: range.startDate, endDate: range.endDate }),
    enabled: Boolean(currentWorkspaceId) && canView && tab === 'profit',
    retry: false,
    staleTime: 60 * 1000,
  });

  const storesQuery = useQuery({
    queryKey: ['stores', currentWorkspaceId],
    queryFn: () => storeService.list({ page: 1, limit: 50 }),
    enabled: Boolean(currentWorkspaceId) && canView,
    retry: false,
    staleTime: 5 * 60 * 1000,
  });
  const stores = storesQuery.data?.data ?? [];

  const expensesQuery = useQuery({
    queryKey: ['finance-expenses', currentWorkspaceId, expensePage, range],
    queryFn: () =>
      financeService.listExpenses({
        page: expensePage,
        limit: 20,
        startDate: range.startDate,
        endDate: range.endDate,
      }),
    enabled: Boolean(currentWorkspaceId) && canView && tab === 'expenses',
    retry: false,
    staleTime: 30 * 1000,
  });
  const expenses = expenseList(expensesQuery.data?.data);
  const expensesMeta = expensesQuery.data?.meta;

  const ledgerQuery = useQuery({
    queryKey: ['finance-ledger', currentWorkspaceId, ledgerPage, range],
    queryFn: () =>
      financeService.listLedger({
        page: ledgerPage,
        limit: 20,
        startDate: range.startDate,
        endDate: range.endDate,
      }),
    enabled: Boolean(currentWorkspaceId) && canView && tab === 'ledger',
    retry: false,
    staleTime: 30 * 1000,
  });
  const ledgerEntries = ledgerList(ledgerQuery.data?.data);
  const ledgerMeta = ledgerQuery.data?.meta;

  const deleteExpense = useMutation({
    mutationFn: (id) => financeService.removeExpense(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['finance-expenses'] });
      queryClient.invalidateQueries({ queryKey: ['finance-profit'] });
      setDeletingExpense(null);
    },
    onError: (err) => {
      setActionError(apiErrorMessage(err, t('errors.serverError')));
      setDeletingExpense(null);
    },
  });

  const exportLedger = async () => {
    setExporting(true);
    setActionError('');
    try {
      await financeService.exportLedger({ startDate: range.startDate, endDate: range.endDate });
    } catch (err) {
      setActionError(apiErrorMessage(err, t('errors.serverError')));
    } finally {
      setExporting(false);
    }
  };

  if (!canView) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="page-title">{t('finance.title')}</h1>
          <p className="page-subtitle">{t('finance.subtitle')}</p>
        </div>
        <Card>
          <CardContent>
            <EmptyState
              icon={Wallet}
              title={t('finance.forbiddenTitle')}
              description={t('finance.forbiddenHint')}
            />
          </CardContent>
        </Card>
      </div>
    );
  }

  const revenue = report?.revenue || {};
  const profit = report?.profit || {};
  const costs = report?.costs || {};
  const advertising = report?.advertising || {};
  const expensesTotalMinor = (advertising.totalSpend ?? 0) + (costs.otherExpenses ?? 0);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="page-title">{t('finance.title')}</h1>
        <p className="page-subtitle">{t('finance.subtitle')}</p>
      </div>

      {/* Filters — DIAG-04: one shared FilterBar (the date-range /
          store / ad-mode controls are FilterBar entries, so Finance
          stops hand-rolling its filter row). */}
      <Card>
        <CardContent>
          <FilterBar
            filters={[
              {
                key: 'startDate',
                label: t('finance.startDate'),
                type: 'date',
                value: range.startDate,
                onChange: (value) => setRange((r) => ({ ...r, startDate: value })),
                max: range.endDate || undefined,
              },
              {
                key: 'endDate',
                label: t('finance.endDate'),
                type: 'date',
                value: range.endDate,
                onChange: (value) => setRange((r) => ({ ...r, endDate: value })),
                min: range.startDate || undefined,
              },
              {
                key: 'store',
                label: t('finance.store'),
                value: storeId,
                onChange: setStoreId,
                options: [
                  { value: 'all', label: t('finance.allStores') },
                  ...stores.map((s) => ({ value: s.id, label: s.name })),
                ],
              },
              {
                key: 'adMode',
                label: t('finance.adAllocation'),
                value: adMode,
                onChange: setAdMode,
                options: [
                  { value: 'default', label: t('finance.adAllocationDefault') },
                  ...AD_ALLOCATION_MODES.map((m) => ({ value: m, label: t(`finance.adModes.${m}`) })),
                ],
              },
            ]}
          />
        </CardContent>
        {rangeError ? (
          <p role="alert" className="px-4 pb-3 text-xs text-red-600 dark:text-red-400">
            {t(rangeError)}
          </p>
        ) : null}
      </Card>

      {/* Tabs — DIAG-03: one shared Tabs primitive. This replaces the
          hand-rolled buttons, whose `aria-controls` all pointed at the
          *active* tab's panel instead of each button's own panel, and
          whose 36px height missed the 44px touch target. Tab/panel ids
          are unchanged, so the URL-synced `tab` param (UX-03) keeps
          working. */}
      <Tabs
        tabs={['profit', 'expenses', 'ledger', 'settings'].map((key) => ({
          key,
          label: t(`finance.tabs.${key}`),
        }))}
        value={tab}
        onChange={setTab}
        ariaLabel={t('finance.title')}
        idPrefix="finance"
      />

      {actionError ? <Notice tone="error">{actionError}</Notice> : null}

      <TabPanel idPrefix="finance" tabKey={tab}>
        {tab === 'profit' ? (
          <div className="space-y-6">
            {profitQuery.isPending ? (
              <Card>
                <CardContent>
                  <LoadingState label={t('common.loading')} />
                </CardContent>
              </Card>
            ) : profitQuery.isError ? (
              <Card>
                <CardContent>
                  <EmptyState
                    icon={Wallet}
                    title={t('finance.loadErrorTitle')}
                    description={apiErrorMessage(profitQuery.error, t('errors.serverError'))}
                    action={<Button onClick={() => profitQuery.refetch()}>{t('common.retry')}</Button>}
                  />
                </CardContent>
              </Card>
            ) : !report ? (
              <Card>
                <CardContent>
                  <EmptyState
                    icon={Wallet}
                    title={t('finance.noProfitData')}
                    description={t('finance.noProfitDataHint')}
                  />
                </CardContent>
              </Card>
            ) : (
              <>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <ProfitBreakdown
                    totalLabel={t('finance.deliveredRevenue')}
                    totalMinor={revenue.totalDelivered}
                    lines={revenueLines(report, t)}
                  >
                    {t('finance.deliveredRevenueNote')}
                  </ProfitBreakdown>
                  <ProfitBreakdown
                    totalLabel={t('finance.collectedRevenue')}
                    totalMinor={revenue.settled}
                    lines={[{ label: t('finance.lineSettledRevenue'), amountMinor: revenue.settled }]}
                  >
                    {t('finance.collectedNote')}
                  </ProfitBreakdown>
                  <ProfitBreakdown
                    totalLabel={t('finance.outstandingCod')}
                    totalMinor={revenue.expected}
                    lines={[
                      {
                        label: t('finance.lineExpectedRevenue'),
                        amountMinor: revenue.expected,
                        note: t('finance.lineExpectedRevenueNote'),
                      },
                    ]}
                  >
                    {t('finance.outstandingNote')}
                  </ProfitBreakdown>
                  <ProfitBreakdown
                    totalLabel={t('finance.grossProfit')}
                    totalMinor={profit.grossProfit}
                    lines={grossProfitLines(report, t)}
                  >
                    {t('finance.grossProfitNote')}
                  </ProfitBreakdown>
                  <ProfitBreakdown
                    totalLabel={t('finance.netProfit')}
                    totalMinor={profit.netProfit}
                    lines={netProfitLines(report, t)}
                  >
                    {report?.breakdown?.note ? <p>{report.breakdown.note}</p> : null}
                    {profitMeta.adAllocationMode ? (
                      <p>{t('finance.adModeUsed', { mode: profitMeta.adAllocationMode })}</p>
                    ) : null}
                    {profit.netMargin != null ? (
                      <p>{t('finance.netMargin', { margin: formatPercent(profit.netMargin, 1, locale) })}</p>
                    ) : null}
                  </ProfitBreakdown>
                  <ProfitBreakdown
                    totalLabel={t('finance.expensesTotal')}
                    totalMinor={expensesTotalMinor}
                    lines={[
                      { label: t('finance.lineAdSpend'), amountMinor: advertising.totalSpend },
                      { label: t('finance.lineOtherExpenses'), amountMinor: costs.otherExpenses },
                    ]}
                  >
                    {t('finance.expensesTotalNote')}
                  </ProfitBreakdown>
                </div>

                <dl className="flex flex-wrap gap-x-3 gap-y-1 text-sm text-slate-500 dark:text-slate-400 [&>div+div]:border-s [&>div+div]:border-slate-200 [&>div+div]:ps-3 dark:[&>div+div]:border-ink-700">
                  <div className="flex gap-1">
                    <dt>{t('finance.basis')}:</dt>
                    <dd className="font-medium text-slate-700 dark:text-slate-200">{report.basis ? t(`finance.basisValues.${report.basis}`) : '—'}</dd>
                  </div>
                  <div className="flex gap-1">
                    <dt>{t('finance.deliveredOrders')}:</dt>
                    <dd className="font-medium text-slate-700 dark:text-slate-200">
                      {report.deliveredOrders ?? '—'}
                    </dd>
                  </div>
                  <div className="flex gap-1">
                    <dt>{t('finance.returnRate')}:</dt>
                    <dd className="font-medium text-slate-700 dark:text-slate-200">
                      {report.returnRate != null ? formatPercent(report.returnRate, 1, locale) : '—'}
                    </dd>
                  </div>
                  {report.breakdown?.expectedProfit != null ? (
                    <div className="flex gap-1">
                      <dt>{t('finance.expectedProfit')}:</dt>
                      <dd className="font-medium text-slate-700 dark:text-slate-200">
                        {formatMoney(report.breakdown.expectedProfit, 'MAD', locale)}
                      </dd>
                    </div>
                  ) : null}
                  {report.breakdown?.settledNetProfit != null ? (
                    <div className="flex gap-1">
                      <dt>{t('finance.settledNetProfit')}:</dt>
                      <dd className="font-medium text-slate-700 dark:text-slate-200">
                        {formatMoney(report.breakdown.settledNetProfit, 'MAD', locale)}
                      </dd>
                    </div>
                  ) : null}
                </dl>

                {/* Per-order profit table */}
                <Card>
                  <CardHeader>
                    <CardTitle>{t('finance.profitTableTitle')}</CardTitle>
                    <CardDescription>{t('finance.profitTableHint')}</CardDescription>
                  </CardHeader>
                  <CardContent className="p-0">
                    {perOrderRows.length === 0 ? (
                      <EmptyState
                        icon={Wallet}
                        title={t('finance.noPerOrderData')}
                        description={t('finance.noPerOrderDataHint')}
                      />
                    ) : (
                      <div className="overflow-x-auto">
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>{t('finance.orderNumber')}</TableHead>
                              <TableHead>{t('finance.orderStatus')}</TableHead>
                              <TableHead>{t('finance.settlement')}</TableHead>
                              <TableHead className="text-end">{t('finance.revenue')}</TableHead>
                              <TableHead className="text-end">{t('finance.netProfitCol')}</TableHead>
                              <TableHead>
                                <span className="sr-only">{t('common.details')}</span>
                              </TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {perOrderRows.map((row) => (
                              <ProfitOrderRow key={row.orderId || row.orderNumber} row={row} />
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                    )}
                  </CardContent>
                </Card>

                {/* Profit by product / by carrier */}
                <div className="grid min-w-0 gap-4 lg:grid-cols-2">
                  <Card className="min-w-0">
                    <CardHeader>
                      <CardTitle>{t('finance.byProduct')}</CardTitle>
                    </CardHeader>
                    <CardContent className="p-0">
                      {byProductQuery.isPending ? (
                        <div className="p-4">
                          <Spinner label={t('common.loading')} />
                        </div>
                      ) : !byProductQuery.data?.data?.rows?.length ? (
                        <EmptyState
                          icon={Wallet}
                          title={t('finance.noProfitData')}
                          description={t('finance.noProfitDataHint')}
                        />
                      ) : (
                        <div className="overflow-x-auto">
                          <Table>
                            <TableHeader>
                              <TableRow>
                                <TableHead>{t('finance.product')}</TableHead>
                                <TableHead className="text-end">{t('finance.deliveredOrders')}</TableHead>
                                <TableHead className="text-end">{t('finance.revenue')}</TableHead>
                                <TableHead className="text-end">{t('finance.netProfitCol')}</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {(byProductQuery.data.data.rows || []).map((r) => (
                                <TableRow key={r.productId || r.name}>
                                  <TableCell className="font-medium">{r.name || '—'}</TableCell>
                                  <TableCell className="text-end">{r.deliveredOrders ?? '—'}</TableCell>
                                  <TableCell className="text-end">
                                    {formatMoney(r.deliveredRevenue, 'MAD', locale)}
                                  </TableCell>
                                  <TableCell className="text-end">
                                    {formatMoney(r.netProfit, 'MAD', locale)}
                                  </TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        </div>
                      )}
                    </CardContent>
                  </Card>
                  <Card className="min-w-0">
                    <CardHeader>
                      <CardTitle>{t('finance.byCarrier')}</CardTitle>
                    </CardHeader>
                    <CardContent className="p-0">
                      {byCarrierQuery.isPending ? (
                        <div className="p-4">
                          <Spinner label={t('common.loading')} />
                        </div>
                      ) : !byCarrierQuery.data?.data?.rows?.length ? (
                        <EmptyState
                          icon={Wallet}
                          title={t('finance.noProfitData')}
                          description={t('finance.noProfitDataHint')}
                        />
                      ) : (
                        <div className="overflow-x-auto">
                          <Table>
                            <TableHeader>
                              <TableRow>
                                <TableHead>{t('finance.carrier')}</TableHead>
                                <TableHead className="text-end">{t('finance.deliveredOrders')}</TableHead>
                                <TableHead className="text-end">{t('finance.returnRate')}</TableHead>
                                <TableHead className="text-end">{t('finance.netProfitCol')}</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {(byCarrierQuery.data.data.rows || []).map((r) => (
                                <TableRow key={r.carrierId || r.name}>
                                  <TableCell className="font-medium">{r.name || '—'}</TableCell>
                                  <TableCell className="text-end">{r.deliveredOrders ?? '—'}</TableCell>
                                  <TableCell className="text-end">
                                    {r.returnRate != null ? formatPercent(r.returnRate, 1, locale) : '—'}
                                  </TableCell>
                                  <TableCell className="text-end">
                                    {formatMoney(r.netProfit, 'MAD', locale)}
                                  </TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        </div>
                      )}
                    </CardContent>
                  </Card>
                </div>
              </>
            )}
          </div>
        ) : null}

        {tab === 'expenses' ? (
          <Card>
            <CardHeader>
              <CardTitle>{t('finance.expensesTitle')}</CardTitle>
              <CardDescription>{t('finance.expensesHint')}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {canManage ? (
                <div className="flex justify-end">
                  <Button
                    size="lg"
                    onClick={() => {
                      setEditingExpense(null);
                      setExpenseModalOpen(true);
                    }}
                  >
                    {t('finance.addExpense')}
                  </Button>
                </div>
              ) : null}
              {expensesQuery.isPending ? (
                <TableSkeleton rows={4} label={t('common.loading')} className="py-2" />
              ) : expensesQuery.isError ? (
                <EmptyState
                  icon={Wallet}
                  title={t('finance.loadErrorTitle')}
                  description={apiErrorMessage(expensesQuery.error, t('errors.serverError'))}
                />
              ) : expenses.length === 0 ? (
                <EmptyState
                  icon={Wallet}
                  title={t('finance.noExpenses')}
                  description={t('finance.noExpensesHint')}
                  action={
                    canManage ? (
                      <Button
                        size="lg"
                        onClick={() => {
                          setEditingExpense(null);
                          setExpenseModalOpen(true);
                        }}
                        aria-label={t('finance.addExpenseEmptyLabel')}
                      >
                        {t('finance.addExpense')}
                      </Button>
                    ) : undefined
                  }
                />
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>{t('finance.expenseDate')}</TableHead>
                          <TableHead>{t('finance.category')}</TableHead>
                          <TableHead className="text-end">{t('finance.amountMad')}</TableHead>
                          <TableHead>{t('finance.note')}</TableHead>
                          {canEditExpenses ? <TableHead>{t('common.actions')}</TableHead> : null}
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {expenses.map((e) => (
                          <TableRow key={e.id}>
                            <TableCell>{formatDate(e.date, { locale })}</TableCell>
                            <TableCell>{t(`finance.categories.${e.category}`)}</TableCell>
                            <TableCell className="text-end">{formatMoney(e.amount, 'MAD', locale)}</TableCell>
                            <TableCell className="max-w-48 truncate">
                              {e.description || e.note || '—'}
                            </TableCell>
                            {canEditExpenses ? (
                              <TableCell>
                                <div className="flex gap-2">
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => {
                                      setEditingExpense(e);
                                      setExpenseModalOpen(true);
                                    }}
                                  >
                                    {t('common.edit')}
                                  </Button>
                                  <Button variant="outline" size="sm" onClick={() => setDeletingExpense(e)}>
                                    {t('common.delete')}
                                  </Button>
                                </div>
                              </TableCell>
                            ) : null}
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                  <Pagination meta={expensesMeta} onPageChange={setExpensePage} t={t} />
                </>
              )}
            </CardContent>
          </Card>
        ) : null}

        {tab === 'ledger' ? (
          <Card>
            <CardHeader>
              <CardTitle>{t('finance.ledgerTitle')}</CardTitle>
              <CardDescription>{t('finance.ledgerHint')}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex justify-end">
                <Button variant="outline" onClick={exportLedger} disabled={exporting}>
                  <Download className="me-2 h-4 w-4" aria-hidden="true" />
                  {exporting ? t('common.loading') : t('finance.ledgerExport')}
                </Button>
              </div>
              {ledgerQuery.isPending ? (
                <Spinner label={t('common.loading')} />
              ) : ledgerQuery.isError ? (
                <EmptyState
                  icon={Wallet}
                  title={t('finance.loadErrorTitle')}
                  description={apiErrorMessage(ledgerQuery.error, t('errors.serverError'))}
                />
              ) : ledgerEntries.length === 0 ? (
                <EmptyState
                  icon={Wallet}
                  title={t('finance.noLedger')}
                  description={t('finance.noLedgerHint')}
                />
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>{t('finance.ledgerDate')}</TableHead>
                          <TableHead>{t('finance.ledgerType')}</TableHead>
                          <TableHead>{t('finance.ledgerReference')}</TableHead>
                          <TableHead>{t('finance.ledgerDirection')}</TableHead>
                          <TableHead className="text-end">{t('finance.amountMad')}</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {ledgerEntries.map((entry) => (
                          <TableRow key={entry.id}>
                            <TableCell>{formatDate(entry.date || entry.createdAt, { locale })}</TableCell>
                            <TableCell>
                              <Badge variant="outline">{t(`enumLabels.ledgerTypes.${entry.type}`)}</Badge>
                            </TableCell>
                            <TableCell className="max-w-48 truncate">
                              {entry.reference || entry.orderId || '—'}
                            </TableCell>
                            <TableCell>{entry.direction || '—'}</TableCell>
                            <TableCell className="text-end">
                              {formatMoney(entry.amount, 'MAD', locale)}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                  <Pagination meta={ledgerMeta} onPageChange={setLedgerPage} t={t} />
                </>
              )}
            </CardContent>
          </Card>
        ) : null}

        {tab === 'settings' ? (
          <Card>
            <CardHeader>
              <CardTitle>{t('finance.settingsTitle')}</CardTitle>
              <CardDescription>{t('finance.settingsHint')}</CardDescription>
            </CardHeader>
            <CardContent>
              <FinanceSettingsForm />
            </CardContent>
          </Card>
        ) : null}
      </TabPanel>

      <ExpenseModal
        open={expenseModalOpen}
        onClose={() => setExpenseModalOpen(false)}
        expense={editingExpense}
        onSaved={() => setExpenseModalOpen(false)}
      />

      <Modal
        open={Boolean(deletingExpense)}
        onClose={() => setDeletingExpense(null)}
        title={t('finance.deleteExpense')}
        description={t('finance.deleteExpenseHint')}
      >
        <ModalFooter>
          <Button type="button" variant="secondary" onClick={() => setDeletingExpense(null)}>
            {t('common.cancel')}
          </Button>
          <Button
            type="button"
            disabled={deleteExpense.isPending}
            onClick={() => deletingExpense && deleteExpense.mutate(deletingExpense.id)}
          >
            {deleteExpense.isPending ? <Spinner label={t('common.loading')} /> : t('common.delete')}
          </Button>
        </ModalFooter>
      </Modal>

      <p className="text-sm">
        <Link to="/reconciliation" className="font-medium text-brand-700 hover:text-brand-800">
          {t('finance.openReconciliation')}
        </Link>
      </p>
    </div>
  );
}

// The profit rows carry no `settlementStatus` (the orders serializer
// has none either) — derive it from `paymentStatus`, which the backend
// does maintain: 'settled' only after a matched payout, 'collected'
// while delivered COD is still waiting for the carrier. A delivered
// order is never shown as settled on the strength of `status` alone.
function settlementFromRow(row) {
  if (row.settlementStatus) return row.settlementStatus;
  if (row.paymentStatus === 'settled') return 'settled';
  if (row.paymentStatus === 'collected' && row.status === 'delivered') return 'awaiting_settlement';
  return 'not_due';
}

// One per-order profit row, expandable to its calculation lines.
function ProfitOrderRow({ row }) {
  const { t, locale } = useLanguage();
  const [open, setOpen] = useState(false);
  const lines =
    Array.isArray(row.breakdown) && row.breakdown.length > 0
      ? row.breakdown.map((l) => ({ label: l.label, amountMinor: l.amountMinor, note: l.note }))
      : orderProfitLines(row, t);
  const netProfit = row.netProfit ?? row.profit;
  const settlement = settlementFromRow(row);

  return (
    <>
      <TableRow>
        <TableCell className="font-medium">
          {row.orderId ? (
            <Link to={`/orders/${row.orderId}`} className="text-brand-700 hover:text-brand-800">
              {row.orderNumber || row.orderId}
            </Link>
          ) : (
            row.orderNumber || '—'
          )}
        </TableCell>
        <TableCell>{row.status ? t(`orderStatuses.${row.status}`) : '—'}</TableCell>
        <TableCell>
          <Badge variant={settlement === 'settled' ? 'success' : 'outline'}>
            {t(`settlementStatuses.${settlement}`)}
          </Badge>
        </TableCell>
        <TableCell className="text-end">
          {formatMoney(row.revenue ?? row.codAmountMinor, 'MAD', locale)}
        </TableCell>
        <TableCell className="text-end">{formatMoney(netProfit, 'MAD', locale)}</TableCell>
        <TableCell>
          <Button variant="outline" size="sm" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
            {open ? t('finance.hideBreakdown') : t('finance.showBreakdown')}
          </Button>
        </TableCell>
      </TableRow>
      {open ? (
        <TableRow>
          <TableCell colSpan={6} className="bg-slate-50 dark:bg-ink-800">
            <ProfitBreakdown
              totalLabel={t('finance.netProfitCol')}
              totalMinor={netProfit}
              lines={lines}
              defaultOpen
            >
              {settlement === 'awaiting_settlement' ? <p>{t('finance.awaitingSettlementNote')}</p> : null}
            </ProfitBreakdown>
          </TableCell>
        </TableRow>
      ) : null}
    </>
  );
}

export default Finance;
