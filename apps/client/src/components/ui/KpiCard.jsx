import { Card, CardContent } from './Card'
import { cn } from '../../lib/utils'

// KpiCard (DIAG-27): one KPI pattern — label + value + ONE consistent
// optional affordance (`caption` text or an `action` node, not both).
// Replaces the three patterns in the same card shell (plain label +
// value; Finance's "Show breakdown" link on every card; Analytics'
// formula captions). `value` is already-formatted text (e.g. via
// formatMoney); `icon` is an optional node rendered before the label.
export function KpiCard({ label, value, caption, action, icon, className, valueClassName }) {
  return (
    <Card className={cn('min-w-0', className)}>
      <CardContent>
        <p className="flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400">
          {icon}
          {label}
        </p>
        <p
          className={cn(
            'mt-1 text-2xl font-semibold text-slate-900 dark:text-slate-100',
            valueClassName,
          )}
        >
          {value}
        </p>
        {caption ? (
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{caption}</p>
        ) : null}
        {action ? <div className="mt-2 text-sm">{action}</div> : null}
      </CardContent>
    </Card>
  )
}

export default KpiCard
