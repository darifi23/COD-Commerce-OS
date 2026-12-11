import { cn } from '../../lib/utils'

export function Card({ className, ...props }) {
  return (
    <div
      className={cn(
        // DIAG-35: `min-w-0` is part of Card, so a grid child containing a
        // wide table can never leak into page-level horizontal scroll
        // (the Finance Q2 containment, now everywhere).
        'min-w-0 rounded-xl border border-slate-200 bg-white shadow-card',
        'dark:border-ink-700 dark:bg-ink-900',
        className,
      )}
      {...props}
    />
  )
}

export function CardHeader({ className, ...props }) {
  return <div className={cn('border-b border-slate-100 px-5 py-4 dark:border-ink-800', className)} {...props} />
}

export function CardTitle({ size = 'md', className, ...props }) {
  return (
    <h3
      className={cn(
        // `size="sm"` replaces the `className="text-sm"` overrides on
        // Dashboard / Analytics card titles (DIAG-17); default stays
        // `text-base` per the heading scale.
        size === 'sm' ? 'text-sm' : 'text-base',
        'font-semibold text-slate-900 dark:text-slate-100',
        className,
      )}
      {...props}
    />
  )
}

export function CardDescription({ className, ...props }) {
  return <p className={cn('mt-1 text-sm text-slate-500 dark:text-slate-400', className)} {...props} />
}

export function CardContent({ className, ...props }) {
  return <div className={cn('px-5 py-4', className)} {...props} />
}

export default Card
