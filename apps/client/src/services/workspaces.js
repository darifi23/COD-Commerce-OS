import { api, unwrap } from './api'

// Workspace endpoints — docs/API_DOCUMENTATION.md §4.
// Responses are envelopes; list endpoints carry pagination in `meta`.
// Callers use the raw envelope for lists so they can read meta.total.
export const workspaceService = {
  list: async () => unwrap(await api.get('/workspaces')),
  create: async (payload) => unwrap(await api.post('/workspaces', payload)),
  get: async (id) => unwrap(await api.get(`/workspaces/${id}`)),
  update: async (id, payload) => unwrap(await api.patch(`/workspaces/${id}`, payload)),
  listMembers: async (id, { page = 1, limit = 20 } = {}) =>
    api.get(`/workspaces/${id}/members?page=${page}&limit=${limit}`),
  inviteMember: async (id, payload) => unwrap(await api.post(`/workspaces/${id}/members/invite`, payload)),
  updateMember: async (id, userId, payload) =>
    unwrap(await api.patch(`/workspaces/${id}/members/${userId}`, payload)),
  removeMember: async (id, userId) => unwrap(await api.delete(`/workspaces/${id}/members/${userId}`)),
  /** Accept an invite from an emailed link: POST /api/v1/invites/:token/accept. */
  acceptInviteByToken: async (token) =>
    unwrap(await api.post(`/invites/${encodeURIComponent(token)}/accept`)),
}
