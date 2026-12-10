// Moroccan phone normalisation — DATABASE_SCHEMA.md §0.3.
// 06… / 07… / +2126… / 2126… (spaces/dashes/dots/parens stripped)
// → E.164 +2126… / +2127… (mobile), +2125… accepted for landlines.

export function normalizeMoroccanPhone(raw) {
  if (typeof raw !== 'string') return null;
  let p = raw.replace(/[\s\-().]/g, '');
  if (p.startsWith('00')) p = `+${p.slice(2)}`;
  if (p.startsWith('0')) p = `+212${p.slice(1)}`;
  else if (p.startsWith('212')) p = `+${p}`;
  if (!/^\+212[567]\d{8}$/.test(p)) return null;
  return p;
}

export function isMoroccanMobile(normalized) {
  return typeof normalized === 'string' && /^\+212[67]\d{8}$/.test(normalized);
}

export default { normalizeMoroccanPhone, isMoroccanMobile };
