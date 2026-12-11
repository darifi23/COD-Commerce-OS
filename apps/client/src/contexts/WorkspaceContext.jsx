import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useAuth } from './AuthContext'
import { setWorkspaceId as setApiWorkspaceId } from '../services/api'
import { workspaceService } from '../services/workspaces'
import { queryClient } from '../lib/queryClient'
import { useLanguage } from '../i18n/LanguageContext'
import { persistLocaleToWorkspace } from '../services/locale'

// Workspace (tenant) state. The active workspace id is the ONLY tenant
// identifier kept client-side (localStorage, 'cco.workspaceId') — it is
// not a credential; the server re-verifies membership on every request
// and rejects tenant-scoped calls without a resolvable workspace
// (NO_WORKSPACE / NOT_A_MEMBER). No silent default workspace.
const WorkspaceContext = createContext({
  workspaces: [],
  currentWorkspaceId: null,
  currentWorkspace: null,
  workspaceDetail: null,
  workspaceLoading: false,
  role: null,
  hasWorkspace: false,
  canManageTeam: false,
  canManageSettings: false,
  setWorkspace: () => {},
})

const STORAGE_KEY = 'cco.workspaceId'

function storedWorkspaceId() {
  try {
    return localStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
}

export function WorkspaceProvider({ children }) {
  const { user, workspaces } = useAuth()
  const { applyAccountLocale, authLocaleChoice, clearAuthLocaleChoice } = useLanguage()
  const [currentWorkspaceId, setCurrentWorkspaceId] = useState(storedWorkspaceId)

  const currentWorkspace = useMemo(
    () => workspaces.find((w) => w.id === currentWorkspaceId) || null,
    [workspaces, currentWorkspaceId],
  )

  // If the stored workspace is not one the user belongs to (removed,
  // or a stale id from another account), fall back to the first workspace
  // the user actually belongs to — never to an arbitrary workspace.
  // The API client's x-workspace-id is set HERE, synchronously, not only
  // in the sync effect below: child query effects (e.g. the dashboard AI
  // panel) run before parent effects, so a query enabled by this very
  // commit would otherwise fire with a null workspace id and fail with
  // WORKSPACE_REQUIRED — and with retry:false the error alert stuck on
  // the dashboard on every fresh login (found by the Phase 6 E2E suite).
  useEffect(() => {
    if (!user) {
      if (currentWorkspaceId) setCurrentWorkspaceId(null)
      setApiWorkspaceId(null)
      return
    }
    if (workspaces.length === 0) {
      if (currentWorkspaceId) setCurrentWorkspaceId(null)
      setApiWorkspaceId(null)
      return
    }
    if (!currentWorkspaceId || !workspaces.some((w) => w.id === currentWorkspaceId)) {
      setCurrentWorkspaceId(workspaces[0].id)
      setApiWorkspaceId(workspaces[0].id)
    }
  }, [user, workspaces, currentWorkspaceId])

  // Keep the API client's x-workspace-id header in sync.
  useEffect(() => {
    setApiWorkspaceId(currentWorkspaceId)
  }, [currentWorkspaceId])

  const setWorkspace = useCallback((id) => {
    setCurrentWorkspaceId(id || null)
    // Sync the API client immediately (same reason as the fallback
    // effect above): invalidated queries refetch before the sync effect
    // below would run, and must carry the new workspace id.
    setApiWorkspaceId(id || null)
    // Tenant data must never leak across a switch: drop cached queries.
    queryClient.invalidateQueries()
  }, [])

  // Full workspace record (settings summary) for the active workspace.
  const { data: workspaceDetail, isLoading: workspaceLoading } = useQuery({
    queryKey: ['workspace', currentWorkspaceId],
    queryFn: () => workspaceService.get(currentWorkspaceId),
    enabled: Boolean(user && currentWorkspaceId),
    staleTime: 60 * 1000,
  })

  const detail = workspaceDetail?.workspace || workspaceDetail || null

  // Account-locale application (LanguageContext conflict rule): once per
  // (user, workspace) — i.e. on login/bootstrap and on every workspace
  // switch — the workspace locale becomes the UI language, so a fresh
  // device gets the language chosen elsewhere. Applied once per workspace
  // so a later explicit globe/Settings switch in this session is never
  // reverted by a detail refetch. The one exception is an explicit
  // auth-page choice this session: it wins, is pushed back to the
  // workspace (best-effort), and the flag is then cleared.
  const localeAppliedForRef = useRef(null)
  useEffect(() => {
    if (!user || !currentWorkspaceId || !detail?.locale) return
    const key = `${user.id}:${currentWorkspaceId}`
    if (localeAppliedForRef.current === key) return
    localeAppliedForRef.current = key
    if (authLocaleChoice) {
      if (detail.locale !== authLocaleChoice) {
        persistLocaleToWorkspace(currentWorkspaceId, authLocaleChoice).then((ok) => {
          if (ok) queryClient.invalidateQueries({ queryKey: ['workspace', currentWorkspaceId] })
        })
      }
      clearAuthLocaleChoice()
      return
    }
    applyAccountLocale(detail.locale)
  }, [user, currentWorkspaceId, detail?.locale, authLocaleChoice, applyAccountLocale, clearAuthLocaleChoice])

  // Keep the tracker honest across logout/login as a different user.
  useEffect(() => {
    if (!user) localeAppliedForRef.current = null
  }, [user])

  const role = (currentWorkspace?.role || '').toLowerCase() || null
  // PATCH /workspaces/:id requires `workspace:manage`, which the §6.3
  // matrix grants to Owner only (Admin gets 403 from the backend), so only
  // the Owner sees the editable settings form. Team management is
  // Owner/Admin (`team:manage`).
  const canManageTeam = role === 'owner' || role === 'admin'
  const canManageSettings = role === 'owner'

  const value = useMemo(
    () => ({
      workspaces,
      currentWorkspaceId,
      currentWorkspace: detail
        ? { ...currentWorkspace, ...detail, id: detail.id || currentWorkspace?.id }
        : currentWorkspace,
      workspaceDetail: detail,
      workspaceLoading,
      role,
      hasWorkspace: Boolean(currentWorkspaceId && currentWorkspace),
      canManageTeam,
      canManageSettings,
      setWorkspace,
    }),
    [
      workspaces,
      currentWorkspaceId,
      currentWorkspace,
      detail,
      workspaceLoading,
      role,
      canManageTeam,
      canManageSettings,
      setWorkspace,
    ],
  )
  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>
}

export function useWorkspace() {
  return useContext(WorkspaceContext)
}
