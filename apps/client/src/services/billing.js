import { api, unwrap } from './api'

// Billing — docs/API_DOCUMENTATION.md §12.5 (Phase 6 §6.6).
//
// The backend is the enforcement point: plan limits are checked in the
// services, so this page only DISPLAYS real subscription + usage data
// and offers the Owner-only manual plan change. No payment provider is
// connected: every plan reports priceMinor null and
// paymentStatus 'payment_not_configured', and invoices are always [].
// The page never invents a price, a payment state, or an invoice.
export const billingService = {
  getSubscription: async () => unwrap(await api.get('/billing/subscription')),
  getPlans: async () => unwrap(await api.get('/billing/plans')),
  getUsage: async () => unwrap(await api.get('/billing/usage')),
  getInvoices: async () => unwrap(await api.get('/billing/invoices')),
  changePlan: async (planId) => unwrap(await api.post('/billing/subscription/change-plan', { planId })),
}

export const pilotFeedbackService = {
  list: async ({ status, category } = {}) => {
    const params = new URLSearchParams()
    if (status) params.set('status', status)
    if (category) params.set('category', category)
    const query = params.toString()
    return api.get(`/pilot-feedback${query ? `?${query}` : ''}`)
  },
  submit: async (body) => unwrap(await api.post('/pilot-feedback', body)),
  updateStatus: async (id, status) => unwrap(await api.patch(`/pilot-feedback/${id}`, { status })),
}
