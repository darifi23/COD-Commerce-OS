import { workspaceService } from './workspaces'

// Locale persistence.
//
// The API has no user-locale endpoint (no PATCH /auth/me or profile route);
// the only locale the client may write is the WORKSPACE locale via
// PATCH /workspaces/:id { locale }, which requires the Owner-only
// `workspace:manage` permission. So persisting a language choice is
// best-effort by design: it must never block or fail the UI switch, and
// for non-Owner members it will 403 until a user-locale endpoint exists
// (flagged in the i18n fix report). The UI switch itself is instant and
// local (LanguageContext.setLocale + localStorage cache).

/**
 * Persist `locale` to the workspace, swallowing every failure.
 * Returns true when the PATCH succeeded.
 */
export async function persistLocaleToWorkspace(workspaceId, locale) {
  if (!workspaceId || !['en', 'fr', 'ar'].includes(locale)) return false
  try {
    await workspaceService.update(workspaceId, { locale })
    return true
  } catch {
    return false
  }
}
