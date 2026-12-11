import { Children, isValidElement, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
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
// DIAG-01 — the overlay is portalled to `document.body`, so no ancestor
// can ever become a containing block for its `position: fixed` wrapper
// again (the old `.page-enter` retained transform positioned the overlay
// to the page box, not the viewport, and the title/X rendered above the
// viewport on short pages). `.page-enter` also lost its `both` fill in
// `index.css` — belt and braces; either fix alone would do.
// Backdrop: a light dim (slate-950 at 30% + a 2px blur) with a short fade-in,
// so the page behind stays faintly visible and the overlay never reads as a
// heavy grey "shadow" swallowing the page — the form stays the focus without
// the app feeling blocked. Same treatment on the mobile nav drawer.
//
// DIAG-02 — the panel is a flex column: a fixed header (title + X, always
// visible, with a bottom border once the body has scrolled), a scrollable
// body (the ONLY scroll region), and a fixed footer (see `ModalFooter`).
// The body scrolls to the top on open; the page behind never scrolls
// (body scroll is locked while the dialog is open).
//
// DIAG-15 — `size`: 'md' (default, max-w-lg, simple confirms), 'lg'
// (max-w-xl), 'xl' (max-w-2xl, wide multi-column forms: create/edit
// product, customer detail, import CSV, request return, order edit).
// max-w-2xl is the widest modal in the app. A `className="max-w-2xl"`
// passed by an older caller still wins (tailwind-merge keeps the last
// width class) — migrate those call sites to `size="xl"` when touched.
//
// DIAG-08 — `initialFocus`: 'first-field' by default (the first form
// field; the Close button stays reachable by Tab but is no longer the
// first stop). Pass 'dialog' to focus the panel itself, 'first' for the
// old first-focusable behaviour, a selector, or an element.
//
// DIAG-33 — footers: put the action row in a `ModalFooter` child (or the
// `footer` prop) and it renders in the fixed footer slot, always visible,
// instead of each page hand-rolling `<div className="flex justify-end
// gap-2">` inside the scrollable body. NOTE: a `ModalFooter` is moved out
// of the body — it must NOT wrap a form's submit button. Form modals keep
// their submit row inside the `<form>` in the body; only confirm /
// non-form modals use the footer slot.
//
// Mobile behaviour (390px phones): the panel docks to the bottom like a
// sheet and is capped at the viewport height with its own scroll, so a
// tall form (e.g. "Record carrier payout" with its order list) can never
// be cut off at the bottom with its submit button unreachable — the page
// behind never scrolls, the panel does. Safe-area inset keeps the panel
// off the home-indicator strip.
const SIZES = {
  sm: 'max-w-md',
  md: 'max-w-lg',
  lg: 'max-w-xl',
  xl: 'max-w-2xl',
}

export function ModalFooter({ children, className }) {
  return (
    <div className={cn('flex flex-wrap items-center justify-end gap-2', className)}>{children}</div>
  )
}

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = 'md',
  initialFocus = 'first-field',
  className,
}) {
  const titleId = useId()
  const descriptionId = useId()
  const { t } = useLanguage()
  const dialogRef = useFocusTrap(open, onClose, { initialFocus })
  const bodyRef = useRef(null)
  const [scrolled, setScrolled] = useState(false)

  useEffect(() => {
    if (!open) return undefined
    // Lock the page behind the dialog; restore on close/unmount.
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    // Focusing the first field can scroll the body (tall forms); the
    // header must be visible on open, so reset after focus has landed.
    // This effect runs after useFocusTrap's (hook call order), on purpose.
    if (bodyRef.current) bodyRef.current.scrollTop = 0
    setScrolled(false)
    return () => {
      document.body.style.overflow = prevOverflow
    }
  }, [open ])

  if (!open) return null

  // A ModalFooter child is lifted into the fixed footer slot; everything
  // else stays in the scrollable body. `footer` (a node) wins if both
  // are given.
  const childArray = Children.toArray(children)
  const isFooterChild = (child) => isValidElement(child) && child.type === ModalFooter
  const footerChildren = childArray.filter(isFooterChild)
  const bodyChildren = childArray.filter((child) => !isFooterChild(child))
  const footerNode = footer ?? (footerChildren.length > 0 ? footerChildren : null)

  const node = (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center p-4 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby={title ? titleId : undefined}
      aria-describedby={description ? descriptionId : undefined}
    >
      <div
        className="animate-fade absolute inset-0 bg-slate-950/30 backdrop-blur-[2px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        ref={dialogRef}
        tabIndex={-1}
        className={cn(
          'animate-pop relative mb-[env(safe-area-inset-bottom)] flex max-h-[calc(100dvh-2rem)] w-full flex-col overflow-hidden rounded-t-xl rounded-b-none border border-slate-200 bg-white shadow-modal',
          'dark:border-ink-700 dark:bg-ink-850',
          'sm:mb-0 sm:rounded-xl',
          SIZES[size] || SIZES.md,
          className,
        )}
      >
        <div
          className={cn(
            'flex flex-none items-start justify-between gap-4 px-6 pb-4 pt-5',
            scrolled && 'border-b border-slate-100 dark:border-ink-800',
          )}
        >
          <div className="min-w-0">
            {title && (
              <h2 id={titleId} className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                {title}
              </h2>
            )}
            {description && (
              <p id={descriptionId} className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                {description}
              </p>
            )}
          </div>
          <button
            onClick={onClose}
            className="focus-ring flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-ink-700"
            aria-label={t('common.closeDialog')}
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        <div
          ref={bodyRef}
          onScroll={(event) => setScrolled(event.currentTarget.scrollTop > 0)}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-4"
        >
          {bodyChildren}
        </div>
        {footerNode ? (
          <div className="flex-none border-t border-slate-100 px-6 py-4 dark:border-ink-800">
            {footerNode}
          </div>
        ) : null}
      </div>
    </div>
  )

  return createPortal(node, document.body)
}

export default Modal
