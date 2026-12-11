import { useEffect, useRef } from 'react'

// Focus helpers shared by Modal (UX-05) and the mobile nav drawer (UX-08).
const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

function focusableIn(container) {
  return Array.from(container.querySelectorAll(FOCUSABLE)).filter(
    (el) => !el.hasAttribute('disabled') && el.offsetParent !== null,
  )
}

// useFocusTrap — when `active`, moves focus into the container on open,
// traps Tab inside it, closes on Escape, and returns focus to the element
// that was focused before opening. Pass `onEscape` to close; omit it and
// Escape is still swallowed (trap only).
//
// `options.initialFocus` (DIAG-08) controls where focus lands on open:
// - 'first' (default): the first focusable element — the drawer's behaviour
//   and the previous behaviour for every caller.
// - 'first-field': the first form field (input/select/textarea); falls back
//   to the first focusable element, then the container. Modal default: the
//   Close (X) button must stay reachable by Tab, but it must not be the
//   first stop — focusing it scrolled tall panels and hid the first field.
// - 'container': the container itself (it needs tabIndex={-1}).
// - a CSS selector string, or an element: focus that target when found
//   inside the container, else fall back to 'first'.
export function useFocusTrap(active, onEscape, options = {}) {
  const containerRef = useRef(null)
  const triggerRef = useRef(null)
  const onEscapeRef = useRef(onEscape)
  onEscapeRef.current = onEscape
  const initialFocusRef = useRef(options.initialFocus || 'first')
  initialFocusRef.current = options.initialFocus || 'first'

  useEffect(() => {
    if (!active) return undefined
    triggerRef.current = document.activeElement
    const container = containerRef.current
    if (!container) return undefined

    // Move focus in.
    const initialFocus = initialFocusRef.current
    let target = null
    if (initialFocus === 'container') {
      target = container
    } else if (initialFocus === 'first-field') {
      const fields = focusableIn(container).filter((el) =>
        ['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName),
      )
      target = fields[0] || null
    } else if (typeof initialFocus === 'string') {
      target = container.querySelector(initialFocus)
    } else if (initialFocus instanceof HTMLElement) {
      target = container.contains(initialFocus) ? initialFocus : null
    }
    if (!target) {
      const targets = focusableIn(container)
      if (targets.length > 0) target = targets[0]
      else if (!container.contains(document.activeElement)) target = container
    }
    if (target) target.focus()

    function onKeyDown(event) {
      if (event.key === 'Escape') {
        event.stopPropagation()
        if (onEscapeRef.current) onEscapeRef.current()
        return
      }
      if (event.key !== 'Tab') return
      const items = focusableIn(container)
      if (items.length === 0) {
        event.preventDefault()
        return
      }
      const first = items[0]
      const last = items[items.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
      // Focus return on close.
      const trigger = triggerRef.current
      if (trigger && typeof trigger.focus === 'function') trigger.focus()
    }
  }, [active])

  return containerRef
}

export default useFocusTrap
