import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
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
import { BarChart3 } from 'lucide-react'
import { useWorkspace } from '../contexts/WorkspaceContext'
import { useLanguage } from '../i18n/LanguageContext'
import { financeService, defaultFinanceRange } from '../services/finance'
import { canViewFinance } from '../lib/permissions'
import {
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
                            <TableCell className="text-end">{formatMoney(r.netProfit, 'MAD', locale)}</TableCell>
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
  )
}

export default Analytics
