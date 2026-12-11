import { cn } from '../../lib/utils'
import { Spinner } from './Spinner'

export function Skeleton({ className, ...props }) {
  return (
    <div
      className={cn('animate-pulse rounded-lg bg-slate-200 dark:bg-ink-700', className)}
      aria-hidden="true"
      {...props}
    />
  )
}

// TableSkeleton (DIAG-23): the identical 5-row `h-10` block every list
// page copy-pasted (Orders, Products, Customers, Finance expenses),
// extracted once. The last row is shorter, as in the original blocks.
export function TableSkeleton({ rows = 5, label, className }) {
  return (
    <div role="status" aria-label={label || 'Loading'} className={cn('space-y-3', className)}>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className={i === rows - 1 ? 'h-10 w-2/3' : 'h-10 w-full'} />
      ))}
    </div>
  )
}

// LoadingState (DIAG-23): one centred loading state with fixed padding.
// Pages used `py-6` / `py-8` / `py-12` inconsistently; the standard is
// the Orders pattern: centred spinner, `px-4 py-12`.
export function LoadingState({ label, className }) {
  return (
    <div className={cn('flex justify-center px-4 py-12', className)}>
      <Spinner label={label} />
    </div>
  )
}

export default Skeleton
