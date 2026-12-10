import { Children, cloneElement, isValidElement } from 'react'
import { cn } from '../../lib/utils'
import { Label } from './Input'

// FormField: label + control + hint/error, wired for React Hook Form.
// `error` is the field's RHF error message (string) — shown in red with
// `role="alert"`. UX-12: the child control also gets
// `aria-invalid={Boolean(error)}` and `aria-required={required}` via
// cloneElement, so screen readers get the state before submit.
export function FormField({ label, htmlFor, error, hint, required, children, className }) {
  const controls = Children.map(children, (child) => {
    if (!isValidElement(child)) return child
    const extra = {}
    if (child.props['aria-invalid'] === undefined) extra['aria-invalid'] = Boolean(error)
    if (required && child.props['aria-required'] === undefined) extra['aria-required'] = true
    return Object.keys(extra).length > 0 ? cloneElement(child, extra) : child
  })
  return (
    <div className={cn('space-y-1', className)}>
      {label ? (
        <Label htmlFor={htmlFor}>
          {label}
          {required ? (
            <span className="ms-1 text-red-500" aria-hidden="true">
              *
            </span>
          ) : null}
        </Label>
      ) : null}
      {controls}
      {error ? (
        <p role="alert" className="text-xs text-red-600 dark:text-red-400">
          {error}
        </p>
      ) : hint ? (
        <p className="text-xs text-slate-500 dark:text-slate-400">{hint}</p>
      ) : null}
    </div>
  )
}

export default FormField
