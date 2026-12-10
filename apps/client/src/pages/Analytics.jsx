import { useMemo, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { BarChart3, MessageCircleQuestion } from 'lucide-react'
import { useWorkspace } from '../contexts/WorkspaceContext'
import { useLanguage } from '../i18n/LanguageContext'
import { financeService, defaultFinanceRange } from '../services/finance'
import { analyticsAdvancedService } from '../services/analyticsAdvanced'
import { AnalyticsAiPanel } from '../components/ai/AnalyticsAiPanel'
import { AiModeBadge } from '../components/ai/AiBadge'
import { canViewFinance } from '../lib/permissions'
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
  Select,
  Spinner,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../components/ui'
import { apiErrorMessage, formatDate, formatMoney } from '../lib/utils'

// Analytics (Phase 3) — docs/API_DOCUMENTATION.md §11.
// Every chart is fed by a backend endpoint; an empty workspace shows
// empty states, never hard-coded series. Money in chart tooltips is
// shown in MAD (centimes ÷ 100) because Recharts plots plain numbers.

const GROUP_BY = ['day', 'week', 'month']
const PIE_COLORS = ['#7c3aed', '#0ea5e9', '#f59e0b', '#ef4444', '#22c55e', '#64748b', '#ec4899']

function toMad(minor) {
  const n = Number(minor)
  return Number.isFinite(n) ? n / 100 : 0
}

function shortDate(value, locale) {
  return formatDate(value, { locale, month: 'short', day: 'numeric' })
}

export function Analytics() {
  const { currentWorkspaceId, role } = useWorkspace()
  const { t, locale } = useLanguage()
  const [range, setRange] = useState(() => defaultFinanceRange())
  const [groupBy, setGroupBy] = useState('day')

  const canView = canViewFinance(role)
  const queryArgs = { startDate: range.startDate, endDate: range.endDate }

  const revenueQuery = useQuery({
    queryKey: ['analytics-revenue', currentWorkspaceId, range, groupBy],
    queryFn: () => financeService.getAnalyticsRevenue({ ...queryArgs, groupBy }),
    enabled: Boolean(currentWorkspaceId) && canView,
    retry: false,
    staleTime: 60 * 1000,
  })
  const revenueSeries = useMemo(() => {
    const series = revenueQuery.data?.data?.series ?? []
    return series.map((p) => ({
      date: shortDate(p.date, locale),
      settled: toMad(p.settledRevenue),
      expected: toMad(p.expectedRevenue),
      netProfit: toMad(p.netProfit),
    }))
  }, [revenueQuery.data, locale])

  const ordersQuery = useQuery({
    queryKey: ['analytics-orders', currentWorkspaceId, range, groupBy],
    queryFn: () => financeService.getAnalyticsOrders({ ...queryArgs, groupBy }),
    enabled: Boolean(currentWorkspaceId) && canView,
    retry: false,
    staleTime: 60 * 1000,
  })
  const ordersSeries = useMemo(() => {
    const series = ordersQuery.data?.data?.series ?? []
    return series.map((p) => ({
      date: shortDate(p.date, locale),
      delivered: p.delivered ?? 0,
      returned: p.returned ?? 0,
      cancelled: p.cancelled ?? 0,
    }))
  }, [ordersQuery.data, locale])

  const profitQuery = useQuery({
    queryKey: ['finance-profit', currentWorkspaceId, queryArgs],
    queryFn: () => financeService.getProfit(queryArgs),
    enabled: Boolean(currentWorkspaceId) && canView,
    retry: false,
    staleTime: 60 * 1000,
  })
  const report = profitQuery.data?.data ?? null

  const byCarrierQuery = useQuery({
    queryKey: ['finance-profit-by-carrier', currentWorkspaceId, range],
    queryFn: () => financeService.getProfitByCarrier(queryArgs),
    enabled: Boolean(currentWorkspaceId) && canView,
    retry: false,
    staleTime: 60 * 1000,
  })
  const byCarrier = byCarrierQuery.data?.data?.rows ?? []

  const deliveryQuery = useQuery({
    queryKey: ['analytics-delivery-performance', currentWorkspaceId, range],
    queryFn: () => financeService.getDeliveryPerformance(queryArgs),
    enabled: Boolean(currentWorkspaceId) && canView,
    retry: false,
    staleTime: 60 * 1000,
  })
  const delivery = deliveryQuery.data?.data ?? null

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
  })
  const cohortRows = cohortsQuery.data?.cohorts ?? []

  const byCityQuery = useQuery({
    queryKey: ['finance-profit-by-city-advanced', currentWorkspaceId, range],
    queryFn: () => analyticsAdvancedService.getCityBreakdown(queryArgs),
    enabled: Boolean(currentWorkspaceId) && canView,
    retry: false,
    staleTime: 60 * 1000,
  })
  const byCity = byCityQuery.data?.cities ?? []

  const byProductQuery = useQuery({
    queryKey: ['finance-profit-by-product-advanced', currentWorkspaceId, range],
    queryFn: () => analyticsAdvancedService.getProductBreakdown(queryArgs),
    enabled: Boolean(currentWorkspaceId) && canView,
    retry: false,
    staleTime: 60 * 1000,
  })
  const byProduct = byProductQuery.data?.products ?? []

  const byCarrierAdvancedQuery = useQuery({
    queryKey: ['finance-profit-by-carrier-advanced', currentWorkspaceId, range],
    queryFn: () => analyticsAdvancedService.getCarrierBreakdown(queryArgs),
    enabled: Boolean(currentWorkspaceId) && canView,
    retry: false,
    staleTime: 60 * 1000,
  })
  const byCarrierAdvanced = byCarrierAdvancedQuery.data?.carriers ?? []

  // Natural-language analytics — POST /analytics/natural-language,
  // answered from real aggregates only, read-only. An unparseable
  // question (or a write request) comes back 422 and its message is
  // shown honestly.
  const [nlQuestion, setNlQuestion] = useState('')
  const [nlAnswer, setNlAnswer] = useState(null)
  const [nlError, setNlError] = useState('')
  const nlMutation = useMutation({
    mutationFn: (question) => analyticsAdvancedService.askNaturalLanguage(question),
    onSuccess: (data) => {
      setNlAnswer(data)
      setNlError('')
    },
    onError: (err) => {
      setNlAnswer(null)
      setNlError(apiErrorMessage(err, t('errors.serverError')))
    },
  })

  if (!canView) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="page-title">{t('analytics.title')}</h1>
          <p className="page-subtitle">{t('analytics.subtitle')}</p>
        </div>
        <Card>
          <CardContent>
            <EmptyState icon={BarChart3} title={t('finance.forbiddenTitle')} description={t('finance.forbiddenHint')} />
          </CardContent>
        </Card>
      </div>
    )
  }

  const revenue = report?.revenue || {}
  const profit = report?.profit || {}
  const costs = report?.costs || {}
  const ads = report?.advertising || {}
  const collectionRate =
    revenue.totalDelivered > 0 ? revenue.settled / revenue.totalDelivered : null

  const costBreakdown = useMemo(() => {
    if (!report) return []
    return [
      { name: t('finance.lineProductCost'), value: toMad(costs.productCost) },
      { name: t('finance.linePackagingCost'), value: toMad(costs.packagingCost) },
      { name: t('finance.lineShippingCost'), value: toMad(costs.shippingCost) },
      { name: t('finance.lineReturnShippingCost'), value: toMad(costs.returnShippingCost) },
      { name: t('finance.lineFees'), value: toMad(costs.fees) },
      { name: t('finance.lineOtherExpenses'), value: toMad(costs.otherExpenses) },
      { name: t('finance.lineAdSpend'), value: toMad(ads.allocated) },
    ].filter((c) => c.value > 0)
  }, [report, costs, ads, t])

  const loading = revenueQuery.isPending || ordersQuery.isPending || profitQuery.isPending
  const loadError = revenueQuery.error || ordersQuery.error || profitQuery.error

  return (
    <div className="space-y-6">
      <div>
        <h1 className="page-title">{t('analytics.title')}</h1>
        <p className="page-subtitle">{t('analytics.subtitle')}</p>
      </div>

      <Card>
        <CardContent className="grid gap-3 pt-6 sm:grid-cols-2 lg:grid-cols-3">
          <FormField label={t('finance.startDate')} htmlFor="analytics-start">
            <Input id="analytics-start" type="date" value={range.startDate} onChange={(e) => setRange((r) => ({ ...r, startDate: e.target.value }))} />
          </FormField>
          <FormField label={t('finance.endDate')} htmlFor="analytics-end">
            <Input id="analytics-end" type="date" value={range.endDate} onChange={(e) => setRange((r) => ({ ...r, endDate: e.target.value }))} />
          </FormField>
          <FormField label={t('analytics.groupBy')} htmlFor="analytics-groupby">
            <Select id="analytics-groupby" value={groupBy} onChange={(e) => setGroupBy(e.target.value)}>
              {GROUP_BY.map((g) => (
                <option key={g} value={g}>{t(`analytics.groupByOptions.${g}`)}</option>
              ))}
            </Select>
          </FormField>
        </CardContent>
      </Card>

      {loading ? (
        <Card><CardContent><Spinner label={t('common.loading')} /></CardContent></Card>
      ) : loadError ? (
        <Card>
          <CardContent>
            <EmptyState
              icon={BarChart3}
              title={t('finance.loadErrorTitle')}
              description={apiErrorMessage(loadError, t('errors.serverError'))}
              action={
                <Button onClick={() => { revenueQuery.refetch(); ordersQuery.refetch(); profitQuery.refetch() }}>
                  {t('common.retry')}
                </Button>
              }
            />
          </CardContent>
        </Card>
      ) : (
        <>
          {/* KPI cards — all from the backend profit report */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <CardHeader><CardTitle className="text-sm">{t('analytics.collectionRate')}</CardTitle></CardHeader>
              <CardContent>
                <p className="text-2xl font-bold text-slate-900 dark:text-white">
                  {collectionRate != null ? `${(collectionRate * 100).toFixed(1)}%` : '—'}
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{t('analytics.collectionRateHint')}</p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle className="text-sm">{t('analytics.returnRate')}</CardTitle></CardHeader>
              <CardContent>
                <p className="text-2xl font-bold text-slate-900 dark:text-white">
                  {report?.returnRate != null ? `${(report.returnRate * 100).toFixed(1)}%` : '—'}
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{t('analytics.returnRateHint')}</p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle className="text-sm">{t('analytics.netMargin')}</CardTitle></CardHeader>
              <CardContent>
                <p className="text-2xl font-bold text-slate-900 dark:text-white">
                  {profit.netMargin != null ? `${(profit.netMargin * 100).toFixed(1)}%` : '—'}
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{t('analytics.netMarginHint')}</p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle className="text-sm">{t('analytics.deliveredOrders')}</CardTitle></CardHeader>
              <CardContent>
                <p className="text-2xl font-bold text-slate-900 dark:text-white">{report?.deliveredOrders ?? '—'}</p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {t('analytics.avgDaysToDeliver')}: {delivery?.avgDaysToDeliver != null ? delivery.avgDaysToDeliver.toFixed(1) : '—'}
                </p>
              </CardContent>
            </Card>
          </div>

          {/* Delivered profit over time */}
          <Card>
            <CardHeader>
              <CardTitle>{t('analytics.revenueOverTime')}</CardTitle>
              <CardDescription>{t('analytics.revenueOverTimeHint')}</CardDescription>
            </CardHeader>
            <CardContent>
              {revenueSeries.length === 0 ? (
                <EmptyState icon={BarChart3} title={t('analytics.noData')} description={t('analytics.noDataHint')} />
              ) : (
                <div className="h-72 w-full" dir="ltr">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={revenueSeries} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="date" tick={{ fontSize: 12 }} />
                      <YAxis tick={{ fontSize: 12 }} tickFormatter={(v) => `${v}`} />
                      <Tooltip formatter={(value, name) => [`${Number(value).toFixed(2)} MAD`, name]} />
                      <Legend />
                      <Bar dataKey="settled" name={t('analytics.settledRevenue')} fill="#7c3aed" />
                      <Bar dataKey="expected" name={t('analytics.expectedRevenue')} fill="#f59e0b" />
                      <Line type="monotone" dataKey="netProfit" name={t('analytics.netProfit')} stroke="#22c55e" strokeWidth={2} dot={false} />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Orders over time */}
          <Card>
            <CardHeader>
              <CardTitle>{t('analytics.ordersOverTime')}</CardTitle>
              <CardDescription>{t('analytics.ordersOverTimeHint')}</CardDescription>
            </CardHeader>
            <CardContent>
              {ordersSeries.length === 0 ? (
                <EmptyState icon={BarChart3} title={t('analytics.noData')} description={t('analytics.noDataHint')} />
              ) : (
                <div className="h-72 w-full" dir="ltr">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={ordersSeries} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="date" tick={{ fontSize: 12 }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                      <Tooltip />
                      <Legend />
                      <Bar dataKey="delivered" name={t('analytics.delivered')} stackId="orders" fill="#22c55e" />
                      <Bar dataKey="returned" name={t('analytics.returned')} stackId="orders" fill="#f59e0b" />
                      <Bar dataKey="cancelled" name={t('analytics.cancelled')} stackId="orders" fill="#ef4444" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </CardContent>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            {/* Cost breakdown */}
            <Card>
              <CardHeader>
                <CardTitle>{t('analytics.costBreakdown')}</CardTitle>
                <CardDescription>{t('analytics.costBreakdownHint')}</CardDescription>
              </CardHeader>
              <CardContent>
                {costBreakdown.length === 0 ? (
                  <EmptyState icon={BarChart3} title={t('analytics.noData')} description={t('analytics.noDataHint')} />
                ) : (
                  <div className="h-72 w-full" dir="ltr">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie data={costBreakdown} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={90} label>
                          {costBreakdown.map((entry, i) => (
                            <Cell key={entry.name} fill={PIE_COLORS[i % PIE_COLORS.length]} />
                          ))}
                        </Pie>
                        <Tooltip formatter={(value) => `${Number(value).toFixed(2)} MAD`} />
                        <Legend />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Carrier performance */}
            <Card>
              <CardHeader>
                <CardTitle>{t('analytics.carrierPerformance')}</CardTitle>
                <CardDescription>{t('analytics.carrierPerformanceHint')}</CardDescription>
              </CardHeader>
              <CardContent className="p-0">
                {byCarrierQuery.isPending ? (
                  <div className="p-4"><Spinner label={t('common.loading')} /></div>
                ) : byCarrier.length === 0 ? (
                  <EmptyState icon={BarChart3} title={t('analytics.noData')} description={t('analytics.noDataHint')} />
                ) : (
                  <div className="overflow-x-auto">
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
                        {byCarrier.map((r) => (
                          <TableRow key={r.carrierId || r.name}>
                            <TableCell className="font-medium">{r.name || '—'}</TableCell>
                            <TableCell className="text-end">{r.deliveredOrders ?? '—'}</TableCell>
                            <TableCell className="text-end">{r.returnRate != null ? `${(r.returnRate * 100).toFixed(1)}%` : '—'}</TableCell>
                            <TableCell className="text-end">{formatMoney(r.netProfitMinor ?? 0, 'MAD', locale)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Advanced analytics (Phase 5, task 5.6) */}
          <div className="space-y-4">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-white">{t('advancedAnalytics.title')}</h2>

            {/* Natural-language query */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <MessageCircleQuestion className="h-5 w-5 text-brand-600" aria-hidden="true" />
                  {t('advancedAnalytics.nlTitle')}
                </CardTitle>
                <CardDescription>{t('advancedAnalytics.nlHint')}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    if (!nlQuestion.trim()) return
                    nlMutation.mutate(nlQuestion.trim())
                  }}
                  className="flex flex-wrap gap-2"
                >
                  <FormField label={t('advancedAnalytics.nlQuestion')} htmlFor="nl-question" className="min-w-64 flex-1">
                    <Input
                      id="nl-question"
                      value={nlQuestion}
                      onChange={(e) => setNlQuestion(e.target.value)}
                      placeholder={t('advancedAnalytics.nlPlaceholder')}
                    />
                  </FormField>
                  <Button type="submit" disabled={nlMutation.isPending || !nlQuestion.trim()} className="self-end">
                    {nlMutation.isPending ? <Spinner label={t('common.loading')} /> : t('advancedAnalytics.nlAsk')}
                  </Button>
                </form>
                {nlError ? (
                  <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">
                    {nlError}
                  </p>
                ) : null}
                {nlAnswer ? (
                  <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 dark:border-ink-700 dark:bg-ink-800/50">
                    {nlAnswer.understood ? (
                      <dl className="text-xs text-slate-500 dark:text-slate-400">
                        <dt className="font-medium text-slate-700 dark:text-slate-200">{t('advancedAnalytics.understoodQuery')}</dt>
                        {Object.entries(nlAnswer.understood).map(([key, value]) => (
                          <div key={key} className="flex justify-between gap-2">
                            <dt>{key}</dt>
                            <dd dir="ltr">{typeof value === 'object' ? JSON.stringify(value) : String(value)}</dd>
                          </div>
                        ))}
                      </dl>
                    ) : (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {t('advancedAnalytics.understoodQuery')}: {nlQuestion}
                      </p>
                    )}
                    <p className="whitespace-pre-wrap text-sm text-slate-800 dark:text-slate-100">{nlAnswer.answer || '—'}</p>
                  </div>
                ) : null}
              </CardContent>
            </Card>

            {/* Cohorts */}
            <Card>
              <CardHeader>
                <CardTitle>{t('advancedAnalytics.cohortsTitle')}</CardTitle>
                <CardDescription>{t('advancedAnalytics.cohortsHint')}</CardDescription>
              </CardHeader>
              <CardContent className="p-0">
                {cohortsQuery.isPending ? (
                  <div className="p-4"><Spinner label={t('common.loading')} /></div>
                ) : cohortsQuery.isError ? (
                  <p role="alert" className="px-4 py-6 text-sm text-red-700 dark:text-red-300">
                    {apiErrorMessage(cohortsQuery.error, t('errors.serverError'))}
                  </p>
                ) : cohortRows.length === 0 ? (
                  <EmptyState icon={BarChart3} title={t('analytics.noData')} description={t('analytics.noDataHint')} />
                ) : (
                  <div className="overflow-x-auto">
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
                            <TableCell className="font-medium" dir="ltr">{row.cohortMonth || '—'}</TableCell>
                            <TableCell className="text-end">{row.customers ?? '—'}</TableCell>
                            <TableCell className="text-end">{row.orders ?? '—'}</TableCell>
                            <TableCell className="text-end">{row.deliveredOrders ?? '—'}</TableCell>
                            <TableCell className="text-end">{row.returnedOrders ?? '—'}</TableCell>
                            <TableCell className="text-end">{formatMoney(row.deliveredRevenueMinor ?? 0, 'MAD', locale)}</TableCell>
                            <TableCell className="text-end">{row.returnRate != null ? `${(row.returnRate * 100).toFixed(1)}%` : '—'}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </CardContent>
            </Card>

            <div className="grid gap-4 lg:grid-cols-2">
              {/* City breakdown */}
              <Card>
                <CardHeader>
                  <CardTitle>{t('advancedAnalytics.cityTitle')}</CardTitle>
                  <CardDescription>{t('advancedAnalytics.cityHint')}</CardDescription>
                </CardHeader>
                <CardContent className="p-0">
                  {byCityQuery.isPending ? (
                    <div className="p-4"><Spinner label={t('common.loading')} /></div>
                  ) : byCity.length === 0 ? (
                    <EmptyState icon={BarChart3} title={t('analytics.noData')} description={t('analytics.noDataHint')} />
                  ) : (
                    <div className="overflow-x-auto">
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
                              <TableCell className="text-end">{r.deliveredOrders ?? r.totalOrders ?? '—'}</TableCell>
                              <TableCell className="text-end">{r.returnRate != null ? `${(r.returnRate * 100).toFixed(1)}%` : '—'}</TableCell>
                              <TableCell className="text-end">{formatMoney(r.netProfitMinor ?? 0, 'MAD', locale)}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* Product breakdown */}
              <Card>
                <CardHeader>
                  <CardTitle>{t('advancedAnalytics.productTitle')}</CardTitle>
                  <CardDescription>{t('advancedAnalytics.productHint')}</CardDescription>
                </CardHeader>
                <CardContent className="p-0">
                  {byProductQuery.isPending ? (
                    <div className="p-4"><Spinner label={t('common.loading')} /></div>
                  ) : byProduct.length === 0 ? (
                    <EmptyState icon={BarChart3} title={t('analytics.noData')} description={t('analytics.noDataHint')} />
                  ) : (
                    <div className="overflow-x-auto">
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
                              <TableCell className="text-end">{formatMoney(r.deliveredRevenueMinor ?? 0, 'MAD', locale)}</TableCell>
                              <TableCell className="text-end">{r.deliveredQuantity ?? '—'}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>

            {/* Carrier breakdown (advanced) */}
            <Card>
              <CardHeader>
                <CardTitle>{t('advancedAnalytics.carrierTitle')}</CardTitle>
                <CardDescription>{t('advancedAnalytics.carrierHint')}</CardDescription>
              </CardHeader>
              <CardContent className="p-0">
                {byCarrierAdvancedQuery.isPending ? (
                  <div className="p-4"><Spinner label={t('common.loading')} /></div>
                ) : byCarrierAdvanced.length === 0 ? (
                  <EmptyState icon={BarChart3} title={t('analytics.noData')} description={t('analytics.noDataHint')} />
                ) : (
                  <div className="overflow-x-auto">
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
                            <TableCell className="text-end">{r.returnRate != null ? `${(r.returnRate * 100).toFixed(1)}%` : '—'}</TableCell>
                            <TableCell className="text-end">{formatMoney(r.netProfitMinor ?? 0, 'MAD', locale)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {/* AI panel (Phase 5, task 5.5): operational summary + performance explanation + usage */}
          <AnalyticsAiPanel range={queryArgs} />
        </>
      )}
    </div>
  )
}

export default Analytics
