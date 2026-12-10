// Money — integer minor units (centimes for MAD). SYSTEM_ARCHITECTURE.md §7.
// 24900 = 249.00 MAD. No floats. No Decimal128. No money strings.
// Rounding: half-up, per line first, then summed.

export function roundHalfUp(numerator, denominator = 1) {
  // Exact integer half-up rounding for non-negative integers.
  // floor((2n + d) / 2d) — no floating point anywhere in the money path.
  if (!Number.isInteger(numerator) || !Number.isInteger(denominator) || denominator <= 0) {
    throw new Error('roundHalfUp requires integer numerator and positive integer denominator');
  }
  if (numerator < 0) throw new Error('roundHalfUp requires a non-negative numerator');
  return Math.floor((2 * numerator + denominator) / (2 * denominator));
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

/** Sum integer minor amounts. Throws on a non-integer input (never silently coerce). */
export function sumMinor(values) {
  let total = 0;
  for (const v of values) {
    if (!Number.isInteger(v)) throw new Error('Money must be integer minor units');
    total += v;
  }
  return total;
}

/**
 * Split `totalMinor` across weighted lines, half-up per line, then summed.
 * Remainder (total − Σ rounded lines) goes entirely to the largest line
 * (largest `weight`, ties broken by the caller's order — pass lines already
 * sorted deterministically). The result always sums exactly to `totalMinor`.
 * Returns an array of integers aligned with `lines`.
 */
export function allocateProportional(totalMinor, lines) {
  if (!Number.isInteger(totalMinor) || totalMinor < 0) {
    throw new Error('allocateProportional requires a non-negative integer total');
  }
  if (!Array.isArray(lines) || lines.length === 0) return [];
  const totalWeight = lines.reduce((s, l) => s + l.weight, 0);
  if (totalWeight <= 0) return lines.map(() => 0);
  const shares = lines.map((l) => roundHalfUp(totalMinor * l.weight, totalWeight));
  const remainder = totalMinor - shares.reduce((s, v) => s + v, 0);
  if (remainder !== 0) {
    // Largest line = first line (caller sorts largest-first, ties broken
    // deterministically). Remainder may be negative after half-up rounding.
    shares[0] += remainder;
  }
  return shares;
}

/**
 * Split `totalMinor` equally across N lines: floor(total / N) each, remainder
 * (total mod N) entirely to the largest line (first line — caller sorts
 * largest-first). Always sums exactly to `totalMinor`.
 */
export function allocateEqual(totalMinor, count) {
  if (!Number.isInteger(totalMinor) || totalMinor < 0) {
    throw new Error('allocateEqual requires a non-negative integer total');
  }
  if (!Number.isInteger(count) || count <= 0) return [];
  const base = Math.floor(totalMinor / count);
  const shares = new Array(count).fill(base);
  shares[0] += totalMinor - base * count;
  return shares;
}

export default { roundHalfUp, toMinor, formatMinor, sumMinor, allocateProportional, allocateEqual };
