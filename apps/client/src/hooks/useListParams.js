import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'

// useListParams — UX-03. ONE shared hook syncing serialisable list state
// (search, status filters, sort, page, tab, date range) to the URL search
// params, so refresh and back-navigation preserve the list state.
//
// Usage:
//   const [params, setParams] = useListParams({ page: '1', search: '', status: 'all' })
// `params` is an object of strings (defaults filled in). `setParams` takes
// a patch object or an updater function; values equal to the default (or
// empty) are dropped from the URL so links stay short. Page resets to the
// default whenever any other key changes, unless the patch sets `page`
// itself. Updates use `replace` so typing in a filter does not spam the
// history. Back/forward navigation re-reads the URL into state.
function serialize(state, defaults) {
  const next = new URLSearchParams()
  Object.keys(defaults).forEach((key) => {
    const value = state[key]
    if (value === undefined || value === null || value === '' || String(value) === String(defaults[key])) return
    next.set(key, String(value))
  })
  return next.toString()
}

function read(searchParams, defaults) {
  const state = {}
  Object.keys(defaults).forEach((key) => {
    state[key] = searchParams.get(key) ?? defaults[key]
  })
  return state
}

export function useListParams(defaults) {
  const [searchParams, setSearchParams] = useSearchParams()
  const defaultsRef = useRef(defaults)
  const [state, setState] = useState(() => read(searchParams, defaults))

  // URL -> state (back/forward navigation).
  useEffect(() => {
    const fromUrl = read(searchParams, defaultsRef.current)
    setState((prev) => {
      const changed = Object.keys(fromUrl).some((k) => String(prev[k] ?? '') !== String(fromUrl[k] ?? ''))
      return changed ? fromUrl : prev
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams])

  // State -> URL (replace, so filter typing does not spam history).
  useEffect(() => {
    const next = serialize(state, defaultsRef.current)
    if (next !== searchParams.toString()) setSearchParams(next ? `?${next}` : '', { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state])

  const setParams = useCallback((patch) => {
    setState((prev) => {
      const update = typeof patch === 'function' ? patch(prev) : patch
      const next = { ...prev, ...update }
      // Any non-page change resets the page, unless the patch sets it.
      if (!('page' in update) && Object.keys(update).some((k) => k !== 'page' && String(prev[k] ?? '') !== String(update[k] ?? ''))) {
        next.page = defaultsRef.current.page ?? '1'
      }
      return next
    })
  }, [])

  const value = useMemo(() => state, [state])
  return [value, setParams]
}

export default useListParams
