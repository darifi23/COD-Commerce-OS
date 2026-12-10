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
export function useFocusTrap(active, onEscape) {
  const containerRef = useRef(null)
  const triggerRef = useRef(null)
  const onEscapeRef = useRef(onEscape)
  onEscapeRef.current = onEscape

  useEffect(() => {
    if (!active) return undefined
    triggerRef.current = document.activeElement
    const container = containerRef.current
    if (!container) return undefined

    // Move focus in: first focusable element, else the container itself.
    const targets = focusableIn(container)
    if (targets.length > 0) targets[0].focus()
    else if (!container.contains(document.activeElement)) container.focus()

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
