import { cn } from '../../lib/utils'

// Notice — the one inline banner (DIAG-10, DIAG-13). Tones:
// - success: the single success green (brand-50/700) — replaces the three
//   colour families (brand / emerald / green) used for the same meaning.
// - error, warning, info: the existing red / amber / sky pairs.
// Success and info use role="status"; error and warning role="alert".
// Placement: directly above the list / form it refers to. There is no
// floating Toast component and none is added — the inline banner is the
// app's notification pattern (design system §10, deliberate).
const TONES = {
  success: {
    role: 'status',
    cls: 'bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300',
  },
  error: {
    role: 'alert',
    cls: 'bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300',
  },
  warning: {
    role: 'alert',
    cls: 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300',
  },
  info: {
    role: 'status',
    cls: 'bg-sky-50 text-sky-700 dark:bg-sky-500/10 dark:text-sky-300',
  },
}

export function Notice({ tone = 'info', role, children, className, ...props }) {
  const config = TONES[tone] || TONES.info
  return (
    <div
      role={role || config.role}
      className={cn('rounded-lg px-3 py-2 text-sm', config.cls, className)}
      {...props}
    >
      {children}
    </div>
  )
}

export default Notice
