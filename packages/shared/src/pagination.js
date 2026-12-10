// Pagination helpers — docs/API_DOCUMENTATION.md §1.5.
// ?page=1&limit=20&sort=-createdAt (max limit 100, clamped not an error).

export function parsePagination(query = {}) {
  const page = Math.max(1, Number.parseInt(query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(query.limit, 10) || 20));
  return { page, limit, skip: (page - 1) * limit };
}

export function buildMeta({ page, limit, total }) {
  const totalPages = Math.max(1, Math.ceil(total / limit));
  return { page, limit, total, totalPages, hasNext: page < totalPages, hasPrev: page > 1 };
}

export async function paginate(model, filter, { page, limit, skip, sort = { createdAt: -1 } }) {
  const [items, total] = await Promise.all([
    model.find(filter).sort(sort).skip(skip).limit(limit).lean(),
    model.countDocuments(filter),
  ]);
  return { items, meta: buildMeta({ page, limit, total }) };
}

export default { parsePagination, buildMeta, paginate };
