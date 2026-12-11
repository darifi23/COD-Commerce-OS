import { forwardRef } from 'react'
import { cn } from '../../lib/utils'

// Checkbox (DIAG-20): one 44px label hit-area + `accent-brand-700` box,
// replacing the three patterns in the app (Orders' labelled accent box,
// Automation's browser-default blue toggle, Returns/Integrations' bare
// `h-4 w-4` with no hit-area). `label` renders text beside the box;
// without it, pass an `aria-label` (e.g. table row selection).
// `indeterminate` renders the dash state (select-all, partial selection).
export const Checkbox = forwardRef(function Checkbox(
  { label, indeterminate, className, inputClassName, ...props },
  ref,
) {
  return (
    <label
      className={cn(
        'flex min-h-11 min-w-11 cursor-pointer items-center gap-2',
        !label && 'justify-center',
        className,
      )}
    >
      <input
        type="checkbox"
        ref={(node) => {
          if (node) node.indeterminate = Boolean(indeterminate)
          if (typeof ref === 'function') ref(node)
          else if (ref) ref.current = node
        }}
        className={cn('h-4 w-4 shrink-0 accent-brand-700', inputClassName)}
        {...props}
      />
      {label ? <span className="text-sm text-slate-700 dark:text-slate-300">{label}</span> : null}
    </label>
  )
})

export default Checkbox
