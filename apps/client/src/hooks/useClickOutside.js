import { useEffect, useRef } from 'react'

// Calls `handler` when a pointer-down happens outside the referenced element.
// Used by dropdown menus (workspace switcher, user menu, language switcher).
export function useClickOutside(handler) {
  const ref = useRef(null)

  useEffect(() => {
    function onPointerDown(event) {
      if (ref.current && !ref.current.contains(event.target)) handler(event)
    }
    function onKeyDown(event) {
      if (event.key === 'Escape') handler(event)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [handler])

  return ref
}

export default useClickOutside
