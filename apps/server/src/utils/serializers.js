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

// ---- Phase 2 serializers ----
// Cost fields (costPriceMinor, unitCostMinor, productCostMinor) are only
// included when `showCosts` is true — see utils/costs.js. Callers pass the
// result of canViewCosts(workspaceId, role).

export function publicVariant(variant, showCosts = false) {
  if (!variant) return null;
  const v = typeof variant.toObject === 'function' ? variant.toObject() : variant;
  const out = {
    id: String(v._id),
    workspaceId: String(v.workspaceId),
    productId: String(v.productId),
    sku: v.sku,
    name: v.name,
    attributes: v.attributes ?? {},
    sellingPriceMinor: v.sellingPriceMinor,
    currency: v.currency,
    stockQuantity: v.stockQuantity,
    lowStockThreshold: v.lowStockThreshold ?? null,
    barcode: v.barcode ?? null,
    weightGrams: v.weightGrams ?? null,
    status: v.status,
    createdAt: v.createdAt,
    updatedAt: v.updatedAt,
  };
  if (showCosts) out.costPriceMinor = v.costPriceMinor;
  return out;
}

export function publicProduct(product, { showCosts = false, variants = null } = {}) {
  if (!product) return null;
  const p = typeof product.toObject === 'function' ? product.toObject() : product;
  return {
    id: String(p._id),
    workspaceId: String(p.workspaceId),
    storeId: p.storeId ? String(p.storeId) : null,
    name: p.name,
    slug: p.slug,
    description: p.description ?? '',
    category: p.category ?? null,
    images: p.images ?? [],
    status: p.status,
    tags: p.tags ?? [],
    ...(variants !== null ? { variants: variants.map((v) => publicVariant(v, showCosts)) } : {}),
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}

export function publicCustomer(customer) {
  if (!customer) return null;
  const c = typeof customer.toObject === 'function' ? customer.toObject() : customer;
  return {
    id: String(c._id),
    workspaceId: String(c.workspaceId),
    firstName: c.firstName,
    lastName: c.lastName ?? '',
    fullName: `${c.firstName} ${c.lastName ?? ''}`.trim(),
    phone: c.phone,
    phoneRaw: c.phoneRaw ?? null,
    phoneSecondary: c.phoneSecondary ?? null,
    email: c.email ?? null,
    city: c.city ?? null,
    address: c.address ?? null,
    notes: c.notes ?? '',
    tags: c.tags ?? [],
    whatsappConsent: c.whatsappConsent,
    consentedAt: c.consentedAt ?? null,
    consentSource: c.consentSource ?? null,
    metrics: c.metrics ?? {},
    metricsUpdatedAt: c.metricsUpdatedAt ?? null,
    anonymisedAt: c.anonymisedAt ?? null,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}

export function publicOrder(order, showCosts = false) {
  if (!order) return null;
  const o = typeof order.toObject === 'function' ? order.toObject() : order;
  const items = (o.items ?? []).map((item) => {
    const line = {
      productId: String(item.productId),
      variantId: String(item.variantId),
      sku: item.sku,
      name: item.name,
      attributesSnapshot: item.attributesSnapshot ?? {},
      quantity: item.quantity,
      unitPriceMinor: item.unitPriceMinor,
      discountMinor: item.discountMinor ?? 0,
      lineTotalMinor: item.lineTotalMinor,
      currency: item.currency ?? 'MAD',
      returnedQuantity: item.returnedQuantity ?? 0,
    };
    if (showCosts) line.unitCostMinor = item.unitCostMinor;
    return line;
  });
  const out = {
    id: String(o._id),
    workspaceId: String(o.workspaceId),
    storeId: String(o.storeId),
    customerId: String(o.customerId),
    orderNumber: o.orderNumber,
    externalOrderId: o.externalOrderId ?? null,
    source: o.source,
    status: o.status,
    paymentStatus: o.paymentStatus,
    shippingStatus: o.shippingStatus,
    customerSnapshot: o.customerSnapshot,
    city: o.city,
    address: o.address,
    notes: o.notes ?? '',
    customerNotes: o.customerNotes ?? '',
    items,
    subtotalMinor: o.subtotalMinor,
    discountMinor: o.discountMinor ?? 0,
    shippingFeeMinor: o.shippingFeeMinor ?? 0,
    totalMinor: o.totalMinor,
    currency: o.currency,
    codAmountMinor: o.codAmountMinor,
    packagingCostMinor: o.packagingCostMinor ?? 0,
    outboundShippingCostMinor: o.outboundShippingCostMinor ?? 0,
    returnShippingCostMinor: o.returnShippingCostMinor ?? 0,
    expectedCodMinor: o.expectedCodMinor,
    deliveredCodMinor: o.deliveredCodMinor ?? 0,
    settledMinor: o.settledMinor ?? 0,
    duplicateKey: o.duplicateKey,
    duplicateOfOrderId: o.duplicateOfOrderId ? String(o.duplicateOfOrderId) : null,
    duplicateResolution: o.duplicateResolution ?? null,
    importId: o.importId ? String(o.importId) : null,
    importRowNumber: o.importRowNumber ?? null,
    tags: o.tags ?? [],
    carrierId: o.carrierId ? String(o.carrierId) : null,
    confirmationAttempts: o.confirmationAttempts ?? 0,
    confirmedAt: o.confirmedAt ?? null,
    shippedAt: o.shippedAt ?? null,
    deliveredAt: o.deliveredAt ?? null,
    cancelledAt: o.cancelledAt ?? null,
    returnedAt: o.returnedAt ?? null,
    confirmedBy: o.confirmedBy ? String(o.confirmedBy) : null,
    deliveredBy: o.deliveredBy ? String(o.deliveredBy) : null,
    createdAt: o.createdAt,
    updatedAt: o.updatedAt,
  };
  if (showCosts) out.productCostMinor = o.productCostMinor ?? 0;
  return out;
}

export function publicOrderEvent(event) {
  if (!event) return null;
  const e = typeof event.toObject === 'function' ? event.toObject() : event;
  return {
    id: String(e._id),
    workspaceId: String(e.workspaceId),
    orderId: String(e.orderId),
    type: e.type,
    fromStatus: e.fromStatus ?? null,
    toStatus: e.toStatus ?? null,
    actorId: e.actorId ? String(e.actorId) : null,
    actorName: e.actorName ?? '',
    source: e.source,
    note: e.note ?? '',
    metadata: e.metadata ?? {},
    createdAt: e.createdAt,
  };
}

export function publicStockMovement(movement) {
  if (!movement) return null;
  const m = typeof movement.toObject === 'function' ? movement.toObject() : movement;
  return {
    id: String(m._id),
    workspaceId: String(m.workspaceId),
    variantId: String(m.variantId),
    productId: String(m.productId),
    delta: m.delta,
    quantityAfter: m.quantityAfter,
    reason: m.reason,
    referenceType: m.referenceType ?? null,
    referenceId: m.referenceId ? String(m.referenceId) : null,
    actorId: m.actorId ? String(m.actorId) : null,
    note: m.note ?? '',
    createdAt: m.createdAt,
  };
}

export function publicImportJob(job) {
  if (!job) return null;
  const j = typeof job.toObject === 'function' ? job.toObject() : job;
  return {
    id: String(j._id),
    workspaceId: String(j.workspaceId),
    kind: j.kind,
    fileName: j.fileName,
    status: j.status,
    totalRows: j.totalRows,
    createdCount: j.createdCount,
    importedRows: j.createdCount,
    duplicateCount: j.duplicateCount,
    duplicateRows: j.duplicateCount,
    errorCount: j.errorCount,
    errorRows: j.errorCount,
    skippedRows: j.duplicateCount,
    errors: j.errors ?? [],
    storeId: j.storeId ? String(j.storeId) : null,
    defaultSource: j.defaultSource,
    completedAt: j.completedAt ?? null,
    createdAt: j.createdAt,
    updatedAt: j.updatedAt,
  };
}
