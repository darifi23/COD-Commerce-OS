// Money — integer minor units (centimes for MAD). SYSTEM_ARCHITECTURE.md §7.
// 24900 = 249.00 MAD. No floats. No Decimal128. No money strings.
// Rounding: half-up, per line first, then summed.

export function roundHalfUp(numerator, denominator = 1) {
  // Exact rational half-up rounding for non-negative integers.
  // Math.round on a float is only used on the exact rational value.
  return Math.floor(numerator / denominator + 0.5);
}

export function toMinor(major, minorPerMajor = 100) {
  // "249.99" | 249.99 -> 24999. Parses once at the boundary; throws on bad input.
  if (typeof major === 'number') {
    if (!Number.isFinite(major)) throw new Error('Invalid money value');
    return Math.round(major * minorPerMajor);
  }
  if (typeof major === 'string') {
    const trimmed = major.trim();
    if (!/^-?\d+(\.\d+)?$/.test(trimmed)) throw new Error('Invalid money value');
    const [whole, frac = ''] = trimmed.split('.');
    const sign = whole.startsWith('-') ? -1 : 1;
    const absWhole = Math.abs(Number.parseInt(whole, 10));
    const fracPadded = (frac + '00').slice(0, 2);
    const fracValue = Number.parseInt(fracPadded, 10);
    const thirdDigit = frac.length > 2 ? Number.parseInt(frac[2], 10) : 0;
    let minor = absWhole * 100 + fracValue;
    if (thirdDigit >= 5) minor += 1; // half-up on the third decimal
    return sign * minor;
  }
  throw new Error('Invalid money value');
}

export function formatMinor(minor, currency = 'MAD', locale = 'fr-MA') {
  if (!Number.isInteger(minor)) throw new Error('Money must be integer minor units');
  const major = minor / 100;
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(major);
  } catch {
    return `${(minor / 100).toFixed(2)} ${currency}`;
  }
}

export default { roundHalfUp, toMinor, formatMinor };
