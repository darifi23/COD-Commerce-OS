import { Suspense, lazy, useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { BarChart3, MessageCircleQuestion } from 'lucide-react';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { useLanguage } from '../i18n/LanguageContext';
import { financeService, defaultFinanceRange } from '../services/finance';
import { analyticsAdvancedService } from '../services/analyticsAdvanced';
import { AnalyticsAiPanel } from '../components/ai/AnalyticsAiPanel';
import { AiModeBadge } from '../components/ai/AiBadge';
import { canViewFinance } from '../lib/permissions';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
  EmptyState,
  FormField,
  Input,
  KpiCard,
  Select,
  Spinner,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../components/ui';
import { apiErrorMessage, dateLocale, formatDate, formatMoney, formatNumber, formatPercent } from '../lib/utils';
import { useListParams } from '../hooks/useListParams';
import { dateRangeError } from '../lib/dates';

// Analytics (Phase 3) — docs/API_DOCUMENTATION.md §11.
// Every chart is fed by a backend endpoint; an empty workspace shows
// empty states, never hard-coded series. Money in chart tooltips is
// shown in MAD (centimes ÷ 100) because Recharts plots plain numbers.

const GROUP_BY = ['day', 'week', 'month'];

// UX-16: the Recharts section is lazy-loaded (its own chunk) so the
// Analytics route chunk no longer carries the whole recharts bundle.
const AnalyticsCharts = lazy(() => import('../components/analytics/AnalyticsCharts'));

function toMad(minor) {
  const n = Number(minor);
  return Number.isFinite(n) ? n / 100 : 0;
}

function shortDate(value, locale) {
  return formatDate(value, { locale: dateLocale(locale), month: 'short', day: 'numeric' });
}

export function Analytics() {
  const { currentWorkspaceId, role } = useWorkspace();
  const { t, locale } = useLanguage();
  // UX-03: date range + group-by in the URL.
  const defaultRange = defaultFinanceRange();
  const [params, setParams] = useListParams({
    startDate: defaultRange.startDate,
    endDate: defaultRange.endDate,
    groupBy: 'day',
  });
  const range = { startDate: params.startDate, endDate: params.endDate };
  const setRange = (patch) => setParams(typeof patch === 'function' ? patch(range) : patch);
  const groupBy = GROUP_BY.includes(params.groupBy) ? params.groupBy : 'day';
  const setGroupBy = (value) => setParams({ groupBy: value });
  const rangeError = dateRangeError(range.startDate, range.endDate);

  const canView = canViewFinance(role);
  const queryArgs = { startDate: range.startDate, endDate: range.endDate };

  const revenueQuery = useQuery({
    queryKey: ['analytics-revenue', currentWorkspaceId, range, groupBy],
    queryFn: () => financeService.getAnalyticsRevenue({ ...queryArgs, groupBy }),
    enabled: Boolean(currentWorkspaceId) && canView,
    retry: false,
    staleTime: 60 * 1000,
  });
  const revenueSeries = useMemo(() => {
    const series = revenueQuery.data?.data?.series ?? [];
    return series.map((p) => ({
      date: shortDate(p.date, locale),
      settled: toMad(p.settledRevenue),
      expected: toMad(p.expectedRevenue),
      netProfit: toMad(p.netProfit),
    }));
  }, [revenueQuery.data, locale]);

  const ordersQuery = useQuery({
    queryKey: ['analytics-orders', currentWorkspaceId, range, groupBy],
    queryFn: () => financeService.getAnalyticsOrders({ ...queryArgs, groupBy }),
    enabled: Boolean(currentWorkspaceId) && canView,
    retry: false,
    staleTime: 60 * 1000,
  });
  const ordersSeries = useMemo(() => {
    const series = ordersQuery.data?.data?.series ?? [];
    return series.map((p) => ({
      date: shortDate(p.date, locale),
      delivered: p.delivered ?? 0,
      returned: p.returned ?? 0,
      cancelled: p.cancelled ?? 0,
    }));
  }, [ordersQuery.data, locale]);

  const profitQuery = useQuery({
    queryKey: ['finance-profit', currentWorkspaceId, queryArgs],
    queryFn: () => financeService.getProfit(queryArgs),
    enabled: Boolean(currentWorkspaceId) && canView,
    retry: false,
    staleTime: 60 * 1000,
  });
  const report = profitQuery.data?.data ?? null;

  const byCarrierQuery = useQuery({
    queryKey: ['finance-profit-by-carrier', currentWorkspaceId, range],
    queryFn: () => financeService.getProfitByCarrier(queryArgs),
    enabled: Boolean(currentWorkspaceId) && canView,
    retry: false,
    staleTime: 60 * 1000,
  });
  const byCarrier = byCarrierQuery.data?.data?.rows ?? [];

  const deliveryQuery = useQuery({
    queryKey: ['analytics-delivery-performance', currentWorkspaceId, range],
    queryFn: () => financeService.getDeliveryPerformance(queryArgs),
    enabled: Boolean(currentWorkspaceId) && canView,
    retry: false,
    staleTime: 60 * 1000,
  });
  const delivery = deliveryQuery.data?.data ?? null;

  // -- Advanced analytics (Phase 5, task 5.6) -----------------------------
  // Cohort / city / product / carrier breakdowns, all from the
  // implemented backend endpoints GET /analytics/cohorts|cities|
  // products|carriers (services/analyticsAdvanced.js). Money is
  // integer centimes (`*Minor` fields).
  const cohortsQuery = useQuery({
    queryKey: ['analytics-cohorts', currentWorkspaceId, range],
    queryFn: () => analyticsAdvancedService.getCohorts(queryArgs),
    enabled: Boolean(currentWorkspaceId) && canView,
    retry: false,
    staleTime: 60 * 1000,
  });
  const cohortRows = cohortsQuery.data?.cohorts ?? [];

  const byCityQuery = useQuery({
    queryKey: ['finance-profit-by-city-advanced', currentWorkspaceId, range],
    queryFn: () => analyticsAdvancedService.getCityBreakdown(queryArgs),
    enabled: Boolean(currentWorkspaceId) && canView,
    retry: false,
    staleTime: 60 * 1000,
  });
  const byCity = byCityQuery.data?.cities ?? [];

  const byProductQuery = useQuery({
    queryKey: ['finance-profit-by-product-advanced', currentWorkspaceId, range],
    queryFn: () => analyticsAdvancedService.getProductBreakdown(queryArgs),
    enabled: Boolean(currentWorkspaceId) && canView,
    retry: false,
    staleTime: 60 * 1000,
  });
  const byProduct = byProductQuery.data?.products ?? [];

  const byCarrierAdvancedQuery = useQuery({
    queryKey: ['finance-profit-by-carrier-advanced', currentWorkspaceId, range],
    queryFn: () => analyticsAdvancedService.getCarrierBreakdown(queryArgs),
    enabled: Boolean(currentWorkspaceId) && canView,
    retry: false,
    staleTime: 60 * 1000,
  });
  const byCarrierAdvanced = byCarrierAdvancedQuery.data?.carriers ?? [];

  // Natural-language analytics — POST /analytics/natural-language,
  // answered from real aggregates only, read-only. An unparseable
  // question (or a write request) comes back 422 and its message is
  // shown honestly.
  const [nlQuestion, setNlQuestion] = useState('');
  const [nlAnswer, setNlAnswer] = useState(null);
  const [nlError, setNlError] = useState('');
  const nlMutation = useMutation({
    mutationFn: (question) => analyticsAdvancedService.askNaturalLanguage(question),
    onSuccess: (data) => {
      setNlAnswer(data);
      setNlError('');
    },
    onError: (err) => {
      setNlAnswer(null);
      setNlError(apiErrorMessage(err, t('errors.serverError')));
    },
  });

  // Hooks must all run before any early return (rules-of-hooks): the
  // cost breakdown memo used to sit below the !canView return.
  const revenue = report?.revenue || {};
  const profit = report?.profit || {};
  const costs = report?.costs || {};
  const ads = report?.advertising || {};
  const collectionRate = revenue.totalDelivered > 0 ? revenue.settled / revenue.totalDelivered : null;

  const costBreakdown = useMemo(() => {
    if (!report) return [];
    return [
      { name: t('finance.lineProductCost'), value: toMad(costs.productCost) },
      { name: t('finance.linePackagingCost'), value: toMad(costs.packagingCost) },
      { name: t('finance.lineShippingCost'), value: toMad(costs.shippingCost) },
      { name: t('finance.lineReturnShippingCost'), value: toMad(costs.returnShippingCost) },
      { name: t('finance.lineFees'), value: toMad(costs.fees) },
      { name: t('finance.lineOtherExpenses'), value: toMad(costs.otherExpenses) },
      { name: t('finance.lineAdSpend'), value: toMad(ads.allocated) },
    ].filter((c) => c.value > 0);
  }, [report, costs, ads, t]);

  if (!canView) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="page-title">{t('analytics.title')}</h1>
          <p className="page-subtitle">{t('analytics.subtitle')}</p>
        </div>
        <Card className="min-w-0">
          <CardContent>
            <EmptyState
              icon={BarChart3}
              title={t('common.forbiddenTitle')}
              description={t('common.forbiddenHint')}
            />
          </CardContent>
        </Card>
      </div>
    );
  }

  const loading = revenueQuery.isPending || ordersQuery.isPending || profitQuery.isPending;
  const loadError = revenueQuery.error || ordersQuery.error || profitQuery.error;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="page-title">{t('analytics.title')}</h1>
        <p className="page-subtitle">{t('analytics.subtitle')}</p>
      </div>

      <Card className="min-w-0">
        <CardContent className="grid min-w-0 gap-3 pt-6 sm:grid-cols-2 lg:grid-cols-3">
          <FormField label={t('finance.startDate')} htmlFor="analytics-start">
            <Input
              id="analytics-start"
              type="date"
              value={range.startDate}
              max={range.endDate || undefined}
              onChange={(e) => setRange((r) => ({ ...r, startDate: e.target.value }))}
            />
          </FormField>
          <FormField label={t('finance.endDate')} htmlFor="analytics-end">
            <Input
              id="analytics-end"
              type="date"
              value={range.endDate}
              min={range.startDate || undefined}
              onChange={(e) => setRange((r) => ({ ...r, endDate: e.target.value }))}
            />
          </FormField>
          <FormField label={t('analytics.groupBy')} htmlFor="analytics-groupby">
            <Select id="analytics-groupby" value={groupBy} onChange={(e) => setGroupBy(e.target.value)}>
              {GROUP_BY.map((g) => (
                <option key={g} value={g}>
                  {t(`analytics.groupByOptions.${g}`)}
                </option>
              ))}
            </Select>
          </FormField>
          {rangeError ? (
            <p role="alert" className="text-xs text-red-600 dark:text-red-400">
              {t(rangeError)}
            </p>
          ) : null}
        </CardContent>
      </Card>

      {loading ? (
        <Card className="min-w-0">
          <CardContent>
            <Spinner label={t('common.loading')} />
          </CardContent>
        </Card>
      ) : loadError ? (
        <Card className="min-w-0">
          <CardContent>
            <EmptyState
              icon={BarChart3}
              title={t('finance.loadErrorTitle')}
              description={apiErrorMessage(loadError, t('errors.serverError'))}
              action={
                <Button
                  onClick={() => {
                    revenueQuery.refetch();
                    ordersQuery.refetch();
                    profitQuery.refetch();
                  }}
                >
                  {t('common.retry')}
                </Button>
              }
            />
          </CardContent>
        </Card>
      ) : (
        <>
          {/* KPI cards — all from the backend profit report */}
          <div className="grid min-w-0 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <KpiCard
              label={t('analytics.collectionRate')}
              value={collectionRate != null ? formatPercent(collectionRate, 1, locale) : '—'}
              caption={t('analytics.collectionRateHint')}
            />
            <KpiCard
              label={t('analytics.returnRate')}
              value={report?.returnRate != null ? formatPercent(report.returnRate, 1, locale) : '—'}
              caption={t('analytics.returnRateHint')}
            />
            <KpiCard
              label={t('analytics.netMargin')}
              value={profit.netMargin != null ? formatPercent(profit.netMargin, 1, locale) : '—'}
              caption={t('analytics.netMarginHint')}
            />
            <KpiCard
              label={t('analytics.deliveredOrders')}
              value={report?.deliveredOrders ?? '—'}
              caption={`${t('analytics.avgDaysToDeliver')}: ${delivery?.avgDaysToDeliver != null ? formatNumber(delivery.avgDaysToDeliver, locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : '—'}`}
            />
          </div>

          <Suspense
            fallback={
              <Card className="min-w-0">
                <CardContent className="space-y-3 py-4" aria-label={t('common.loading')}>
                  <div
                    className="h-72 w-full animate-pulse rounded-lg bg-slate-200 dark:bg-ink-700"
                    aria-hidden="true"
                  />
                </CardContent>
              </Card>
            }
          >
            <AnalyticsCharts
              revenueSeries={revenueSeries}
              ordersSeries={ordersSeries}
              costBreakdown={costBreakdown}
              byCarrier={byCarrier}
              byCarrierPending={byCarrierQuery.isPending}
              t={t}
              locale={locale}
            />
          </Suspense>

          {/* Advanced analytics (Phase 5, task 5.6) */}
          <div className="space-y-4">
            <h2 className="section-title">{t('advancedAnalytics.title')}</h2>

            {/* Natural-language query */}
            <Card className="min-w-0">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <MessageCircleQuestion className="h-5 w-5 text-brand-700" aria-hidden="true" />
                  {t('advancedAnalytics.nlTitle')}
                </CardTitle>
                <CardDescription>{t('advancedAnalytics.nlHint')}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!nlQuestion.trim()) return;
                    nlMutation.mutate(nlQuestion.trim());
                  }}
                  className="flex flex-wrap gap-2"
                >
                  <FormField
                    label={t('advancedAnalytics.nlQuestion')}
                    htmlFor="nl-question"
                    className="min-w-64 flex-1"
                  >
                    <Input
                      id="nl-question"
                      value={nlQuestion}
                      onChange={(e) => setNlQuestion(e.target.value)}
                      placeholder={t('advancedAnalytics.nlPlaceholder')}
                    />
                  </FormField>
                  <Button
                    type="submit"
                    disabled={nlMutation.isPending || !nlQuestion.trim()}
                    className="self-end"
                  >
                    {nlMutation.isPending ? (
                      <Spinner label={t('common.loading')} />
                    ) : (
                      t('advancedAnalytics.nlAsk')
                    )}
                  </Button>
                </form>
                {nlError ? (
                  <p
                    role="alert"
                    className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300"
                  >
                    {nlError}
                  </p>
                ) : null}
                {nlAnswer ? (
                  <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 dark:border-ink-700 dark:bg-ink-800/50">
                    {nlAnswer.understood ? (
                      <dl className="text-xs text-slate-500 dark:text-slate-400">
                        <dt className="font-medium text-slate-700 dark:text-slate-200">
                          {t('advancedAnalytics.understoodQuery')}
                        </dt>
                        {Object.entries(nlAnswer.understood).map(([key, value]) => (
                          <div key={key} className="flex justify-between gap-2">
                            <dt>{key}</dt>
                            <dd dir="ltr">
                              {typeof value === 'object' ? JSON.stringify(value) : String(value)}
                            </dd>
                          </div>
                        ))}
                      </dl>
                    ) : (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {t('advancedAnalytics.understoodQuery')}: {nlQuestion}
                      </p>
                    )}
                    <p className="whitespace-pre-wrap text-sm text-slate-800 dark:text-slate-100">
                      {nlAnswer.answer || '—'}
                    </p>
                  </div>
                ) : null}
              </CardContent>
            </Card>

            {/* Cohorts */}
            <Card className="min-w-0">
              <CardHeader>
                <CardTitle>{t('advancedAnalytics.cohortsTitle')}</CardTitle>
                <CardDescription>{t('advancedAnalytics.cohortsHint')}</CardDescription>
              </CardHeader>
              <CardContent className="p-0">
                {cohortsQuery.isPending ? (
                  <div className="p-4">
                    <Spinner label={t('common.loading')} />
                  </div>
                ) : cohortsQuery.isError ? (
                  <p role="alert" className="px-4 py-6 text-sm text-red-700 dark:text-red-300">
                    {apiErrorMessage(cohortsQuery.error, t('errors.serverError'))}
                  </p>
                ) : cohortRows.length === 0 ? (
                  <EmptyState
                    icon={BarChart3}
                    title={t('analytics.noData')}
                    description={t('analytics.noDataHint')}
                  />
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t('advancedAnalytics.cohort')}</TableHead>
                        <TableHead className="text-end">{t('advancedAnalytics.customers')}</TableHead>
                        <TableHead className="text-end">{t('analytics.orders')}</TableHead>
                        <TableHead className="text-end">{t('analytics.deliveredOrders')}</TableHead>
                        <TableHead className="text-end">{t('analytics.returnedOrders')}</TableHead>
                        <TableHead className="text-end">{t('finance.revenue')}</TableHead>
                        <TableHead className="text-end">{t('analytics.returnRate')}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {cohortRows.map((row, i) => (
                        <TableRow key={row.cohortMonth || i}>
                          <TableCell className="font-medium" dir="ltr">
                            {row.cohortMonth || '—'}
                          </TableCell>
                          <TableCell className="text-end">{row.customers ?? '—'}</TableCell>
                          <TableCell className="text-end">{row.orders ?? '—'}</TableCell>
                          <TableCell className="text-end">{row.deliveredOrders ?? '—'}</TableCell>
                          <TableCell className="text-end">{row.returnedOrders ?? '—'}</TableCell>
                          <TableCell className="text-end">
                            {formatMoney(row.deliveredRevenueMinor ?? 0, 'MAD', locale)}
                          </TableCell>
                          <TableCell className="text-end">
                            {row.returnRate != null ? formatPercent(row.returnRate, 1, locale) : '—'}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                    </Table>
                )}
              </CardContent>
            </Card>

            <div className="grid min-w-0 gap-4 lg:grid-cols-2">
              {/* City breakdown */}
              <Card className="min-w-0">
                <CardHeader>
                  <CardTitle>{t('advancedAnalytics.cityTitle')}</CardTitle>
                  <CardDescription>{t('advancedAnalytics.cityHint')}</CardDescription>
                </CardHeader>
                <CardContent className="p-0">
                  {byCityQuery.isPending ? (
                    <div className="p-4">
                      <Spinner label={t('common.loading')} />
                    </div>
                  ) : byCity.length === 0 ? (
                    <EmptyState
                      icon={BarChart3}
                      title={t('analytics.noData')}
                      description={t('analytics.noDataHint')}
                    />
                  ) : (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>{t('customers.city')}</TableHead>
                          <TableHead className="text-end">{t('analytics.deliveredOrders')}</TableHead>
                          <TableHead className="text-end">{t('analytics.returnRate')}</TableHead>
                          <TableHead className="text-end">{t('analytics.netProfit')}</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {byCity.map((r) => (
                          <TableRow key={r.city || r.name}>
                            <TableCell className="font-medium">{r.city || r.name || '—'}</TableCell>
                            <TableCell className="text-end">
                              {r.deliveredOrders ?? r.totalOrders ?? '—'}
                            </TableCell>
                            <TableCell className="text-end">
                              {r.returnRate != null ? formatPercent(r.returnRate, 1, locale) : '—'}
                            </TableCell>
                            <TableCell className="text-end">
                              {formatMoney(r.netProfitMinor ?? 0, 'MAD', locale)}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                      </Table>
                  )}
                </CardContent>
              </Card>

              {/* Product breakdown */}
              <Card className="min-w-0">
                <CardHeader>
                  <CardTitle>{t('advancedAnalytics.productTitle')}</CardTitle>
                  <CardDescription>{t('advancedAnalytics.productHint')}</CardDescription>
                </CardHeader>
                <CardContent className="p-0">
                  {byProductQuery.isPending ? (
                    <div className="p-4">
                      <Spinner label={t('common.loading')} />
                    </div>
                  ) : byProduct.length === 0 ? (
                    <EmptyState
                      icon={BarChart3}
                      title={t('analytics.noData')}
                      description={t('analytics.noDataHint')}
                    />
                  ) : (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>{t('finance.product')}</TableHead>
                          <TableHead className="text-end">{t('analytics.deliveredOrders')}</TableHead>
                          <TableHead className="text-end">{t('finance.revenue')}</TableHead>
                          <TableHead className="text-end">{t('analytics.deliveredQuantity')}</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {byProduct.map((r) => (
                          <TableRow key={r.productId || r.name}>
                            <TableCell className="font-medium">{r.name || '—'}</TableCell>
                            <TableCell className="text-end">{r.deliveredOrders ?? '—'}</TableCell>
                            <TableCell className="text-end">
                              {formatMoney(r.deliveredRevenueMinor ?? 0, 'MAD', locale)}
                            </TableCell>
                            <TableCell className="text-end">{r.deliveredQuantity ?? '—'}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                      </Table>
                  )}
                </CardContent>
              </Card>
            </div>

            {/* Carrier breakdown (advanced) */}
            <Card className="min-w-0">
              <CardHeader>
                <CardTitle>{t('advancedAnalytics.carrierTitle')}</CardTitle>
                <CardDescription>{t('advancedAnalytics.carrierHint')}</CardDescription>
              </CardHeader>
              <CardContent className="p-0">
                {byCarrierAdvancedQuery.isPending ? (
                  <div className="p-4">
                    <Spinner label={t('common.loading')} />
                  </div>
                ) : byCarrierAdvanced.length === 0 ? (
                  <EmptyState
                    icon={BarChart3}
                    title={t('analytics.noData')}
                    description={t('analytics.noDataHint')}
                  />
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t('finance.carrier')}</TableHead>
                        <TableHead className="text-end">{t('analytics.deliveredOrders')}</TableHead>
                        <TableHead className="text-end">{t('analytics.returnRate')}</TableHead>
                        <TableHead className="text-end">{t('analytics.netProfit')}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {byCarrierAdvanced.map((r) => (
                        <TableRow key={r.carrierId || r.name}>
                          <TableCell className="font-medium">{r.name || '—'}</TableCell>
                          <TableCell className="text-end">{r.deliveredOrders ?? '—'}</TableCell>
                          <TableCell className="text-end">
                            {r.returnRate != null ? formatPercent(r.returnRate, 1, locale) : '—'}
                          </TableCell>
                          <TableCell className="text-end">
                            {formatMoney(r.netProfitMinor ?? 0, 'MAD', locale)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                    </Table>
                )}
              </CardContent>
            </Card>
          </div>

          {/* AI panel (Phase 5, task 5.5): operational summary + performance explanation + usage */}
          <AnalyticsAiPanel range={queryArgs} />
        </>
      )}
    </div>
  );
}

export default Analytics;
