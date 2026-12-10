import { useCallback, useEffect, useRef } from 'react'

// useMenuKeyboard — UX-10. Keyboard behaviour shared by the header
// dropdowns (UserMenu, LanguageSwitcher, WorkspaceSwitcher): on open,
// focus moves to the first item (or the selected option); ArrowUp/Down
// move between items, Home/End jump to the ends, Escape closes and
// returns focus to the trigger. The menu container ref must wrap the
// items; items are the buttons inside it.
export function useMenuKeyboard(open, onClose) {
  const menuRef = useRef(null)
  const triggerRef = useRef(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  const focusItem = useCallback((index) => {
    const menu = menuRef.current
    if (!menu) return
    const items = Array.from(menu.querySelectorAll('button:not([disabled])'))
    if (items.length === 0) return
    const clamped = Math.max(0, Math.min(index, items.length - 1))
    items[clamped].focus()
  }, [])

  useEffect(() => {
    if (!open) return undefined
    const menu = menuRef.current
    if (!menu) return undefined
    // Focus the selected option, else the first item.
    const items = Array.from(menu.querySelectorAll('button:not([disabled])'))
    const selected = items.findIndex((el) => el.getAttribute('aria-selected') === 'true')
    if (items.length > 0) items[selected >= 0 ? selected : 0].focus()

    function onKeyDown(event) {
      const items = Array.from(menu.querySelectorAll('button:not([disabled])'))
      const current = items.indexOf(document.activeElement)
      if (event.key === 'Escape') {
        event.stopPropagation()
        onCloseRef.current?.()
        triggerRef.current?.focus()
      } else if (event.key === 'ArrowDown') {
        event.preventDefault()
        focusItem(current < 0 ? 0 : current + 1 === items.length ? 0 : current + 1)
      } else if (event.key === 'ArrowUp') {
        event.preventDefault()
        focusItem(current <= 0 ? items.length - 1 : current - 1)
      } else if (event.key === 'Home') {
        event.preventDefault()
        focusItem(0)
      } else if (event.key === 'End') {
        event.preventDefault()
        focusItem(items.length - 1)
      }
    }

    menu.addEventListener('keydown', onKeyDown)
    return () => menu.removeEventListener('keydown', onKeyDown)
  }, [open, focusItem])

  return { menuRef, triggerRef }
}

export default useMenuKeyboard
