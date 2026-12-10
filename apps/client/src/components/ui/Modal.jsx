import { X } from 'lucide-react'
import { cn } from '../../lib/utils'

// Modal (Dialog): generic overlay used by invite / create / confirm flows.
// Renders nothing when closed. Escape / backdrop click closes it.
export function Modal({ open, onClose, title, description, children, className }) {
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} aria-hidden="true" />
      <div
        className={cn(
          'animate-pop relative w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-xl',
          'dark:border-ink-700 dark:bg-ink-850',
          className,
        )}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            {title && <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">{title}</h2>}
            {description && (
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{description}</p>
            )}
          </div>
          <button
            onClick={onClose}
            className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-ink-700"
            aria-label="Close dialog"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="mt-4">{children}</div>
      </div>
    </div>
  )
}

export default Modal
