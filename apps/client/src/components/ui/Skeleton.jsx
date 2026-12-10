import { cn } from '../../lib/utils'

export function Skeleton({ className, ...props }) {
  return (
    <div
      className={cn('animate-pulse rounded-lg bg-slate-200 dark:bg-ink-700', className)}
      aria-hidden="true"
      {...props}
    />
  )
}

export default Skeleton
