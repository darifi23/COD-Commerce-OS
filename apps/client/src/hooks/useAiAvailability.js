import { useQuery } from '@tanstack/react-query'
import { useWorkspace } from '../contexts/WorkspaceContext'
import { aiService } from '../services/ai'
import { billingService } from '../services/billing'
import { canUseAiInsights } from '../lib/permissions'

// useAiAvailability — Q3. The free plan has a monthly AI call limit of 0,
// so firing ai/summary or ai/order-risk on every Dashboard/OrderDetail
// visit always 429s. The limit lives in TWO places and BOTH must be
// checked:
//   1. GET /ai/settings — `enabled` and the workspace call cap
//      (`monthlyCallLimit`, null = no cap). Same query key as AiUsage, so
//      it shares the cache — no extra request.
//   2. GET /billing/subscription — the PLAN limit
//      (`subscription.limits.maxAiCallsPerMonth`, free = 0) against this
//      month's usage (`subscription.usage.aiCalls`). This is the one the
//      server's gateway actually enforces first
//      (billingService.checkAiLimit), and /ai/settings alone reports no
//      cap on a fresh workspace (null), so gating on settings only still
//      fired the request and 429'd. Same query key as the Billing page, so
//      it shares that cache.
//      Limitation: /billing/subscription needs the billing:read permission
//      (Owner/Admin). A Manager can use AI insights but cannot read the
//      plan, so for that role a failed billing read is treated as unknown
//      and calls stay allowed — the gate is then settings-only and a
//      free-plan Manager still 429s once per panel visit. Fixing that
//      properly needs a backend change (expose the effective AI call limit
//      in GET /ai/settings or /ai/usage, which Managers can read), so it
//      is documented in docs/DESIGN_IMPROVEMENTS.md rather than worked
//      around here.
// While either read is loading, `available` is true so panels do not flash
// the unavailable state; callers must also check `loading` before firing.
// If a read fails, that source is treated as unknown (calls stay allowed)
// — only a KNOWN limit of 0 / disabled AI suppresses the request. Other
// errors are never swallowed: a gated-off panel shows a neutral
// "AI unavailable on this plan" state, not an error.
export function useAiAvailability() {
  const { currentWorkspaceId, role } = useWorkspace()
  const canView = canUseAiInsights(role)
  const settingsQuery = useQuery({
    queryKey: ['ai-settings', currentWorkspaceId],
    queryFn: () => aiService.getSettings(),
    enabled: Boolean(currentWorkspaceId) && canView,
    retry: false,
    staleTime: 60 * 1000,
  })
  const billingQuery = useQuery({
    queryKey: ['billing-subscription', currentWorkspaceId],
    queryFn: () => billingService.getSubscription(),
    enabled: Boolean(currentWorkspaceId) && canView,
    retry: false,
    staleTime: 60 * 1000,
  })
  const settings = settingsQuery.data ?? null
  const settingsOk =
    settings == null
      ? true
      : settings.enabled !== false && (settings.monthlyCallLimit == null || settings.monthlyCallLimit > 0)
  const billing = billingQuery.data ?? null
  const planLimit = billing?.subscription?.limits?.maxAiCallsPerMonth
  // Note: publicSubscription nests this month's usage INSIDE the
  // subscription object (GET /billing/subscription returns
  // { subscription: { limits, usage: { aiCalls, ... } } }).
  const usedCalls = billing?.subscription?.usage?.aiCalls
  const planOk =
    planLimit == null || usedCalls == null ? true : usedCalls < planLimit
  return {
    available: settingsOk && planOk,
    loading: settingsQuery.isPending || billingQuery.isPending,
    settings,
  }
}

export default useAiAvailability
