import { useId } from 'react'
import { X } from 'lucide-react'
import { cn } from '../../lib/utils'
import { useFocusTrap } from '../../hooks/useFocusTrap'
import { useLanguage } from '../../i18n/LanguageContext'

// Modal (Dialog): generic overlay used by invite / create / confirm flows.
// Renders nothing when closed. Escape / backdrop click / the close button
// close it (UX-05: Escape is now really wired, via useFocusTrap — the old
// header comment claimed it worked, but no keydown handler existed).
// Focus moves into the dialog on open, Tab is trapped inside, and focus
// returns to the trigger on close. `aria-labelledby` links the dialog to
// its title.
//
// Backdrop: a light dim (slate-950 at 30% + a 2px blur) with a short fade-in,
// so the page behind stays faintly visible and the overlay never reads as a
// heavy grey "shadow" swallowing the page — the form stays the focus without
// the app feeling blocked. Same treatment on the mobile nav drawer.
//
// Mobile behaviour (390px phones): the panel docks to the bottom like a
// sheet and is capped at the viewport height with its own scroll, so a
// tall form (e.g. "Record carrier payout" with its order list) can never
// be cut off at the bottom with its submit button unreachable — the page
// behind never scrolls, the panel does. Safe-area inset keeps the panel
// off the home-indicator strip.
export function Modal({ open, onClose, title, description, children, className }) {
  const titleId = useId()
  const { t } = useLanguage()
  const dialogRef = useFocusTrap(open, onClose)
  if (!open) return null
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center p-4 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby={title ? titleId : undefined}
    >
      <div className="animate-fade absolute inset-0 bg-slate-950/30 backdrop-blur-[2px]" onClick={onClose} aria-hidden="true" />
      <div
        ref={dialogRef}
        tabIndex={-1}
        className={cn(
          'animate-pop relative mb-[env(safe-area-inset-bottom)] max-h-[calc(100dvh-2rem)] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-xl rounded-b-none border border-slate-200 bg-white p-6 shadow-xl',
          'dark:border-ink-700 dark:bg-ink-850',
          'sm:mb-0 sm:rounded-xl',
          className,
        )}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            {title && (
              <h2 id={titleId} className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                {title}
              </h2>
            )}
            {description && (
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{description}</p>
            )}
          </div>
          <button
            onClick={onClose}
            className="focus-ring flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-ink-700"
            aria-label={t('common.closeDialog')}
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
