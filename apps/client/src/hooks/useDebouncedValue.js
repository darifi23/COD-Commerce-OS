import { useEffect, useState } from 'react'

// useDebouncedValue — UX-04. Returns `value` delayed by `delay` ms after
// the last change, so a fast typist's search only enters the React Query
// key (and fires a request) once they pause.
export function useDebouncedValue(value, delay = 300) {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), delay)
    return () => clearTimeout(id)
  }, [value, delay])
  return debounced
}

export default useDebouncedValue
