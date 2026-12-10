import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { useLanguage } from '../../i18n/LanguageContext'
import { cn, formatMoney } from '../../lib/utils'

// ProfitBreakdown — expandable line-item breakdown for any profit figure.
// Every profit figure in the UI must expand to its calculation lines
// (PRD §9.8 / PRODUCT_REQUIREMENTS.md: "A profit number without a
// breakdown is a black box"). Lines are backend-reported values only —
// this component never recomputes a total from the lines: the `total`
// shown is the backend's figure, and the lines explain how it is built.
// A line's `amountMinor` is signed: positive lines add, negative lines
// subtract. Lines with `amountMinor` null/undefined render as '—' and
// lines with `note` show the note under the label (e.g. the allocation
// rule or the rounding rule that produced the figure).
//
// `lines`: [{ label, amountMinor, note? }]
// `totalMinor`: the backend figure this breakdown explains.
// `totalLabel`: heading shown above the toggle (e.g. "Net profit").
// `children`: optional extra content rendered inside the expanded panel
// (e.g. the basis note from the profit report).
export function ProfitBreakdown({ lines = [], totalMinor, totalLabel, children, defaultOpen = false, className }) {
  const { t, locale } = useLanguage()
  const [open, setOpen] = useState(defaultOpen)

  return (
    <div className={cn('rounded-lg border border-slate-200 dark:border-ink-700', className)}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-start hover:bg-slate-50 dark:hover:bg-ink-800"
      >
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium text-slate-700 dark:text-slate-200">
            {totalLabel}
          </span>
          <span className="block text-lg font-bold text-slate-900 dark:text-white">
            {formatMoney(totalMinor, 'MAD', locale)}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-1 text-xs font-medium text-brand-600 dark:text-brand-300">
          {open ? t('finance.hideBreakdown') : t('finance.showBreakdown')}
          <ChevronDown className={cn('h-4 w-4 transition-transform', open && 'rotate-180')} aria-hidden="true" />
        </span>
      </button>
      {open ? (
        <div className="border-t border-slate-200 px-4 py-3 dark:border-ink-700">
          <dl className="space-y-2">
            {lines.map((line, i) => (
              <div key={`${line.label}-${i}`} className="text-sm">
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-slate-600 dark:text-slate-300">{line.label}</dt>
                  <dd
                    className={cn(
                      'shrink-0 font-medium tabular-nums',
                      line.amountMinor != null && line.amountMinor < 0
                        ? 'text-red-600 dark:text-red-400'
                        : 'text-slate-900 dark:text-slate-100',
                    )}
                  >
                    {line.amountMinor == null
                      ? '—'
                      : `${line.amountMinor < 0 ? '− ' : '+ '}${formatMoney(Math.abs(line.amountMinor), 'MAD', locale)}`}
                  </dd>
                </div>
                {line.note ? (
                  <p className="mt-0.5 text-xs text-slate-400 dark:text-slate-500">{line.note}</p>
                ) : null}
              </div>
            ))}
          </dl>
          {children ? <div className="mt-3 border-t border-slate-100 pt-3 text-xs text-slate-500 dark:border-ink-700 dark:text-slate-400">{children}</div> : null}
        </div>
      ) : null}
    </div>
  )
}

/**
 * Build the aggregate breakdown lines for a profit report (`data` from
 * GET /finance/profit), per the implemented backend
 * (apps/server/src/services/profitService.js, which is normative over
 * the API doc's §10.6 example):
 *   grossProfit = delivered revenue − product − packaging − shipping
 *                 − return shipping        (fees are NOT in gross)
 *   netProfit   = grossProfit − allocated ad spend − fees − other expenses
 * The lines explain the backend's total; they do not re-derive it.
 */
export function grossProfitLines(report, t) {
  if (!report) return []
  const revenue = report.revenue || {}
  const costs = report.costs || {}
  return [
    { label: t('finance.lineDeliveredRevenue'), amountMinor: revenue.totalDelivered ?? revenue.delivered },
    { label: t('finance.lineProductCost'), amountMinor: negate(costs.productCost) },
    { label: t('finance.linePackagingCost'), amountMinor: negate(costs.packagingCost) },
    { label: t('finance.lineShippingCost'), amountMinor: negate(costs.shippingCost) },
    { label: t('finance.lineReturnShippingCost'), amountMinor: negate(costs.returnShippingCost) },
  ]
}

export function netProfitLines(report, t) {
  if (!report) return []
  const profit = report.profit || {}
  const costs = report.costs || {}
  const ads = report.advertising || {}
  return [
    { label: t('finance.lineGrossProfit'), amountMinor: profit.grossProfit },
    {
      label: t('finance.lineAdSpend'),
      amountMinor: negate(ads.allocated),
      note: ads.allocationMode ? t('finance.lineAdSpendNote', { mode: ads.allocationMode }) : undefined,
    },
    { label: t('finance.lineFees'), amountMinor: negate(costs.fees) },
    { label: t('finance.lineOtherExpenses'), amountMinor: negate(costs.otherExpenses) },
  ]
}

/** Delivered-revenue lines: settled (collected) + expected (outstanding). */
export function revenueLines(report, t) {
  if (!report) return []
  const revenue = report.revenue || {}
  return [
    { label: t('finance.lineSettledRevenue'), amountMinor: revenue.settled },
    {
      label: t('finance.lineExpectedRevenue'),
      amountMinor: revenue.expected,
      note: t('finance.lineExpectedRevenueNote'),
    },
  ]
}

/**
 * Build the per-order breakdown lines for one profit-report row (a
 * `computeOrderProfit` row: `revenue, productCost, packagingCost,
 * outboundShippingCost, returnShippingCost, fees, allocatedAds,
 * grossProfit, netProfit`). Same rule as the aggregate: backend values
 * only, signed lines, backend total.
 *   gross = revenue − product − packaging − outbound shipping − return shipping
 *   net   = gross − allocated ads − fees
 */
export function orderProfitLines(row, t) {
  if (!row) return []
  return [
    { label: t('finance.lineRevenue'), amountMinor: row.revenue ?? row.codAmountMinor },
    { label: t('finance.lineProductCost'), amountMinor: negate(row.productCost) },
    { label: t('finance.linePackagingCost'), amountMinor: negate(row.packagingCost) },
    { label: t('finance.lineShippingCost'), amountMinor: negate(row.outboundShippingCost ?? row.shippingCost) },
    { label: t('finance.lineReturnShippingCost'), amountMinor: negate(row.returnShippingCost) },
    { label: t('finance.lineAdAllocation'), amountMinor: negate(row.allocatedAds ?? row.adAllocation) },
    { label: t('finance.lineFees'), amountMinor: negate(row.fees) },
  ]
}

function negate(value) {
  return value == null ? null : -value
}

export default ProfitBreakdown
