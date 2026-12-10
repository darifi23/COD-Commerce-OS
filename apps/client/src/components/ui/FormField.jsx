import { cn } from '../../lib/utils'
import { Label } from './Input'

// FormField: label + control + hint/error, wired for React Hook Form.
// `error` is the field's RHF error message (string) — shown in red with
// aria-invalid on the child control via cloneElement-free props.
export function FormField({ label, htmlFor, error, hint, required, children, className }) {
  return (
    <div className={cn('space-y-1', className)}>
      {label ? (
        <Label htmlFor={htmlFor}>
          {label}
          {required ? <span className="ms-1 text-red-500" aria-hidden="true">*</span> : null}
        </Label>
      ) : null}
      {children}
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
