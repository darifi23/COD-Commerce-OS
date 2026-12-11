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
} from 'recharts';
import { BarChart3 } from 'lucide-react';
import { useTheme } from '../../contexts/ThemeContext';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  Spinner,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../ui';
import { formatMoney, formatPercent } from '../../lib/utils';
import { CHART_COLORS, chartLegendStyle, chartTooltipStyle } from '../../lib/chartPalette';

// AnalyticsCharts — UX-16. The Recharts section of Analytics, split into
// its own chunk and lazy-loaded by the page, so the 466 KB recharts bundle
// is not part of the Analytics route chunk itself. UX-23: fills come from
// the shared chart palette (mirroring the Tailwind `chart` tokens) and the
// Tooltip/Legend are styled for both themes.
export function AnalyticsCharts({
  revenueSeries,
  ordersSeries,
  costBreakdown,
  byCarrier,
  byCarrierPending,
  t,
  locale,
}) {
  const { resolvedTheme } = useTheme();
  const tooltipStyle = chartTooltipStyle(resolvedTheme);
  const legendStyle = chartLegendStyle(resolvedTheme);
  const gridStroke = resolvedTheme === 'dark' ? '#243145' : '#e2e8f0';
  const tickFill = resolvedTheme === 'dark' ? '#94a3b8' : '#64748b';

  return (
    <>
      {/* Delivered profit over time */}
      <Card className="min-w-0">
        <CardHeader>
          <CardTitle>{t('analytics.revenueOverTime')}</CardTitle>
          <CardDescription>{t('analytics.revenueOverTimeHint')}</CardDescription>
        </CardHeader>
        <CardContent>
          {revenueSeries.length === 0 ? (
            <EmptyState
              icon={BarChart3}
              title={t('analytics.noData')}
              description={t('analytics.noDataHint')}
            />
          ) : (
            <div className="h-72 w-full" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={revenueSeries} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                  <XAxis dataKey="date" tick={{ fontSize: 12, fill: tickFill }} />
                  <YAxis tick={{ fontSize: 12, fill: tickFill }} tickFormatter={(v) => `${v}`} />
                  <Tooltip
                    contentStyle={tooltipStyle}
                    formatter={(value, name) => [formatMoney(Math.round(Number(value) * 100), 'MAD', locale), name]}
                  />
                  <Legend wrapperStyle={legendStyle} />
                  <Bar dataKey="settled" name={t('analytics.settledRevenue')} fill={CHART_COLORS[0]} />
                  <Bar dataKey="expected" name={t('analytics.expectedRevenue')} fill={CHART_COLORS[2]} />
                  <Line
                    type="monotone"
                    dataKey="netProfit"
                    name={t('analytics.netProfit')}
                    stroke={CHART_COLORS[4]}
                    strokeWidth={2}
                    dot={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Orders over time */}
      <Card className="min-w-0">
        <CardHeader>
          <CardTitle>{t('analytics.ordersOverTime')}</CardTitle>
          <CardDescription>{t('analytics.ordersOverTimeHint')}</CardDescription>
        </CardHeader>
        <CardContent>
          {ordersSeries.length === 0 ? (
            <EmptyState
              icon={BarChart3}
              title={t('analytics.noData')}
              description={t('analytics.noDataHint')}
            />
          ) : (
            <div className="h-72 w-full" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={ordersSeries} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                  <XAxis dataKey="date" tick={{ fontSize: 12, fill: tickFill }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: tickFill }} />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Legend wrapperStyle={legendStyle} />
                  <Bar
                    dataKey="delivered"
                    name={t('analytics.delivered')}
                    stackId="orders"
                    fill={CHART_COLORS[4]}
                  />
                  <Bar
                    dataKey="returned"
                    name={t('analytics.returned')}
                    stackId="orders"
                    fill={CHART_COLORS[2]}
                  />
                  <Bar
                    dataKey="cancelled"
                    name={t('analytics.cancelled')}
                    stackId="orders"
                    fill={CHART_COLORS[3]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid min-w-0 gap-4 lg:grid-cols-2">
        {/* Cost breakdown */}
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>{t('analytics.costBreakdown')}</CardTitle>
            <CardDescription>{t('analytics.costBreakdownHint')}</CardDescription>
          </CardHeader>
          <CardContent>
            {costBreakdown.length === 0 ? (
              <EmptyState
                icon={BarChart3}
                title={t('analytics.noData')}
                description={t('analytics.noDataHint')}
              />
            ) : (
              <div className="h-72 w-full" dir="ltr">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={costBreakdown}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      outerRadius={90}
                      label
                    >
                      {costBreakdown.map((entry, i) => (
                        <Cell key={entry.name} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip
                      contentStyle={tooltipStyle}
                      formatter={(value) => formatMoney(Math.round(Number(value) * 100), 'MAD', locale)}
                    />
                    <Legend wrapperStyle={legendStyle} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Carrier performance */}
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>{t('analytics.carrierPerformance')}</CardTitle>
            <CardDescription>{t('analytics.carrierPerformanceHint')}</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {byCarrierPending ? (
              <div className="p-4">
                <Spinner label={t('common.loading')} />
              </div>
            ) : byCarrier.length === 0 ? (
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
                  {byCarrier.map((r) => (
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
    </>
  );
}

export default AnalyticsCharts;
