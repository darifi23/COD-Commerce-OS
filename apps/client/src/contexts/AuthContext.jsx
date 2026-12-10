import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { authService } from '../services/auth'

// Auth state: the user + the workspaces they belong to, from GET /auth/me.
// The session lives in HTTP-only cookies; nothing auth-related is stored
// in localStorage. A 401 from /auth/me simply means "not logged in".
const AuthContext = createContext({
  user: null,
  workspaces: [],
  loading: true,
  login: async () => {},
  register: async () => {},
  logout: async () => {},
  refreshMe: async () => {},
})

function normaliseMe(data) {
  const user = data?.user || null
  const rawWorkspaces = Array.isArray(data?.workspaces) ? data.workspaces : []
  const workspaces = rawWorkspaces.map((w) => ({
    id: w.workspaceId || w.id,
    name: w.name,
    role: (w.role || '').toLowerCase(),
    currency: w.currency,
    timezone: w.timezone,
    language: w.language,
    plan: w.plan,
  }))
  return { user, workspaces }
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [workspaces, setWorkspaces] = useState([])
  const [loading, setLoading] = useState(true)

  const refreshMe = useCallback(async () => {
    try {
      const data = await authService.me()
      const { user: u, workspaces: ws } = normaliseMe(data)
      setUser(u)
      setWorkspaces(ws)
      return { user: u, workspaces: ws }
    } catch {
      setUser(null)
      setWorkspaces([])
      return { user: null, workspaces: [] }
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    refreshMe().finally(() => {
      if (!cancelled) setLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [refreshMe])

  const login = useCallback(
    async (credentials) => {
      const data = await authService.login(credentials)
      const { user: u, workspaces: ws } = normaliseMe(data)
      setUser(u)
      setWorkspaces(ws)
      return data
    },
    [],
  )

  const register = useCallback(async (payload) => {
    const data = await authService.register(payload)
    const u = data?.user || null
    // Register creates the user + first workspace in a single call (the
    // server creates them sequentially, not in a transaction); reflect it
    // immediately.
    // (data.workspace is the full public workspace record: id, name,
    // defaultCurrency, locale, timezone.)
    const w = data?.workspace || null
    const ws = w
      ? [{ id: w.id, name: w.name, role: 'owner', currency: w.defaultCurrency, timezone: w.timezone }]
      : []
    setUser(u)
    setWorkspaces(ws)
    return data
  }, [])

  const logout = useCallback(async () => {
    try {
      await authService.logout()
    } catch {
      // Logout is best-effort client-side: the cookie is cleared server-side
      // when reachable; locally we always drop the session state.
    } finally {
      setUser(null)
      setWorkspaces([])
    }
  }, [])

  const value = useMemo(
    () => ({ user, workspaces, loading, login, register, logout, refreshMe }),
    [user, workspaces, loading, login, register, logout, refreshMe],
  )
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  return useContext(AuthContext)
}
