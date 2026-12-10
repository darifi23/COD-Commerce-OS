import { api, unwrap } from './api'

// Auth endpoints — docs/API_DOCUMENTATION.md §2.
// All responses are envelopes { success, data, meta, error }.
export const authService = {
  login: async (credentials) => unwrap(await api.post('/auth/login', credentials)),
  register: async (payload) => unwrap(await api.post('/auth/register', payload)),
  logout: async () => unwrap(await api.post('/auth/logout')),
  me: async () => unwrap(await api.get('/auth/me')),
  forgotPassword: async (email) => unwrap(await api.post('/auth/forgot-password', { email })),
  resetPassword: async (payload) => unwrap(await api.post('/auth/reset-password', payload)),
  changePassword: async (payload) => unwrap(await api.post('/auth/change-password', payload)),
  sessions: async () => unwrap(await api.get('/auth/sessions')),
}
