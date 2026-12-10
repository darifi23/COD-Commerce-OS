// Serializers — the public shape of each resource. Password hashes, token
// hashes, and internal fields never leave the server.
export function publicUser(user) {
  if (!user) return null;
  const u = typeof user.toObject === 'function' ? user.toObject() : user;
  return {
    id: String(u._id),
    name: u.name,
    email: u.email,
    locale: u.locale,
    timezone: u.timezone,
    role: u.role,
    status: u.status,
    createdAt: u.createdAt,
  };
}

export function publicWorkspace(ws) {
  if (!ws) return null;
  const w = typeof ws.toObject === 'function' ? ws.toObject() : ws;
  return {
    id: String(w._id),
    name: w.name,
    slug: w.slug,
    ownerId: String(w.ownerId),
    status: w.status,
    defaultCurrency: w.defaultCurrency,
    locale: w.locale,
    timezone: w.timezone,
    contactEmail: w.contactEmail ?? null,
    contactPhone: w.contactPhone ?? null,
    settings: w.settings ?? {},
    createdAt: w.createdAt,
    updatedAt: w.updatedAt,
  };
}

export function publicMember(membership, user) {
  const m = typeof membership.toObject === 'function' ? membership.toObject() : membership;
  return {
    userId: String(m.userId),
    name: user ? user.name : null,
    email: user ? user.email : null,
    role: m.role,
    status: m.status,
    invitedBy: m.invitedBy ? String(m.invitedBy) : null,
    invitedAt: m.invitedAt ?? null,
    joinedAt: m.joinedAt ?? null,
    createdAt: m.createdAt,
  };
}

export function publicStore(store) {
  if (!store) return null;
  const s = typeof store.toObject === 'function' ? store.toObject() : store;
  return {
    id: String(s._id),
    workspaceId: String(s.workspaceId),
    name: s.name,
    slug: s.slug,
    type: s.type,
    url: s.url ?? null,
    currency: s.currency,
    isDefault: s.isDefault,
    status: s.status,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
  };
}

export function publicSession(entry, isCurrent = false) {
  return {
    id: String(entry._id),
    deviceLabel: entry.deviceLabel || '',
    ip: entry.ip || '',
    createdAt: entry.createdAt,
    expiresAt: entry.expiresAt,
    revokedAt: entry.revokedAt ?? null,
    current: Boolean(isCurrent),
  };
}

export function publicInvitation(invitation, rawToken = undefined) {
  const inv = typeof invitation.toObject === 'function' ? invitation.toObject() : invitation;
  return {
    id: String(inv._id),
    workspaceId: String(inv.workspaceId),
    email: inv.email,
    role: inv.role,
    status: inv.status,
    expiresAt: inv.expiresAt,
    createdAt: inv.createdAt,
    ...(rawToken ? { token: rawToken } : {}),
  };
}

export default { publicUser, publicWorkspace, publicMember, publicStore, publicSession, publicInvitation };
