import { forwardRef } from 'react'
import { cn } from '../../lib/utils'

// Ref-forwarding matters: every form in the app wires react-hook-form
// with `{...register('field')}`, and RHF registers a field through the
// `ref` callback it returns. Without forwardRef, React drops the ref at
// these function components (React 18: "Function components cannot be
// given refs"), the field is never registered, and the form submits empty
// values — every field fails validation even though the user typed into
// it. Found by the Phase 6 Playwright suite (register form); fixed here
// once for Input, Select and Textarea instead of per page.
export const Input = forwardRef(function Input({ className, ...props }, ref) {
  return (
    <input
      ref={ref}
      className={cn(
        'h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-base text-slate-900 sm:text-sm',
        'placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-brand-500',
        // Invalid-input border (design system §5): an errored field shows
        // a red border, not just the red message below it. `aria-invalid`
        // is set by FormField, so no new prop is needed.
        'aria-[invalid=true]:border-red-500 aria-[invalid=true]:ring-red-500 dark:aria-[invalid=true]:border-red-400',
        'disabled:cursor-not-allowed disabled:opacity-50',
        'dark:border-ink-600 dark:bg-ink-800 dark:text-slate-100 dark:placeholder:text-slate-500',
        className,
      )}
      {...props}
    />
  )
})

export function Label({ className, ...props }) {
  return (
    <label
      className={cn('mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300', className)}
      {...props}
    />
  )
}

export const Select = forwardRef(function Select({ className, children, ...props }, ref) {
  return (
    <select
      ref={ref}
      className={cn(
        'h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-base text-slate-900 sm:text-sm',
        'focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-brand-500',
        'aria-[invalid=true]:border-red-500 aria-[invalid=true]:ring-red-500 dark:aria-[invalid=true]:border-red-400',
        'disabled:cursor-not-allowed disabled:opacity-50',
        'dark:border-ink-600 dark:bg-ink-800 dark:text-slate-100',
        className,
      )}
      {...props}
    >
      {children}
    </select>
  )
})

export const Textarea = forwardRef(function Textarea({ className, ...props }, ref) {
  return (
    <textarea
      ref={ref}
      className={cn(
        'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 sm:text-sm',
        'placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-brand-500',
        'aria-[invalid=true]:border-red-500 aria-[invalid=true]:ring-red-500 dark:aria-[invalid=true]:border-red-400',
        'disabled:cursor-not-allowed disabled:opacity-50',
        'dark:border-ink-600 dark:bg-ink-800 dark:text-slate-100 dark:placeholder:text-slate-500',
        className,
      )}
      {...props}
    />
  )
})
