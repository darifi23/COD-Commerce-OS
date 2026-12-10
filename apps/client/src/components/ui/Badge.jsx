import { cn } from '../../lib/utils'

const variants = {
  default: 'bg-slate-100 text-slate-700 dark:bg-ink-700 dark:text-slate-300',
  success: 'bg-brand-100 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300',
  warning: 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
  danger: 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300',
  info: 'bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300',
  outline: 'border border-slate-300 text-slate-600 dark:border-ink-600 dark:text-slate-400',
}

export function Badge({ className, variant = 'default', ...props }) {
  return (
    <span
      className={cn('inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium', variants[variant], className)}
      {...props}
    />
  )
}

// Role badge: one colour per workspace role (owner/admin/manager/operator/viewer).
const roleVariants = {
  owner: 'success',
  admin: 'info',
  manager: 'warning',
  operator: 'default',
  viewer: 'outline',
}

export function RoleBadge({ role, label }) {
  const key = (role || '').toLowerCase()
  return (
    <Badge variant={roleVariants[key] || 'default'}>{label || role || '—'}</Badge>
  )
}

// Generic status badge driven by a value → variant map supplied by the caller.
// Phase 1 has no order statuses in the UI; this is the reusable primitive
// Phase 2 status badges will build on.
export function StatusBadge({ value, label, map = {} }) {
  const variant = map[(value || '').toLowerCase()] || 'default'
  return <Badge variant={variant}>{label || value || '—'}</Badge>
}

export default Badge
