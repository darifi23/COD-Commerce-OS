import { cn } from '../../lib/utils'

// UX-06: the primary action colour is brand-700 (#047857, ~5.0:1 white on
// brand-700) — brand-600 (#059669, ~3.8:1) failed WCAG AA for normal text.
// UX-20: every variant carries the brand focus ring (secondary/outline/
// ghost used to fall back to Tailwind's default blue ring).
// UX-14: touch targets are >= 44px on phones (min-h-11) and shrink to the
// compact desktop sizes from `sm:` up. DIAG-26: page-level primaries use
// `md` (36px desktop); `sm` only for in-table row actions; `lg` is not a
// page-level primary size.
const variants = {
  default: 'bg-brand-700 text-white hover:bg-brand-800 focus-visible:ring-brand-500',
  secondary:
    'bg-slate-100 text-slate-900 hover:bg-slate-200 focus-visible:ring-brand-500 dark:bg-ink-700 dark:text-slate-100 dark:hover:bg-ink-600',
  outline:
    'border border-slate-300 bg-transparent hover:bg-slate-100 focus-visible:ring-brand-500 dark:border-ink-600 dark:hover:bg-ink-800',
  ghost: 'hover:bg-slate-100 focus-visible:ring-brand-500 dark:hover:bg-ink-800',
  destructive: 'bg-red-600 text-white hover:bg-red-700 focus-visible:ring-red-500',
  // danger-ghost (design system §4): replaces the `text-red-600` class
  // overrides on delete buttons — no other text-button style is added
  // (in particular, no `tertiary` variant: `ghost` already covers it).
  'danger-ghost':
    'text-red-600 hover:bg-red-50 focus-visible:ring-red-500 dark:text-red-400 dark:hover:bg-red-500/10',
}

const sizes = {
  sm: 'min-h-11 min-w-11 px-3 text-xs sm:min-h-0 sm:h-8',
  md: 'h-11 px-4 text-sm sm:h-9',
  lg: 'h-11 px-5 text-base',
  icon: 'h-11 w-11 sm:h-9 sm:w-9',
}

export function Button({ className, variant = 'default', size = 'md', type = 'button', disabled, ...props }) {
  return (
    <button
      type={type}
      disabled={disabled}
      className={cn(
        'inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-all',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2',
        'active:scale-[0.98]',
        'disabled:pointer-events-none disabled:opacity-50',
        variants[variant],
        sizes[size],
        className,
      )}
      {...props}
    />
  )
}

export default Button
