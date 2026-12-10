import { useMemo } from 'react'

// Date helpers in the workspace timezone (Africa/Casablanca by default)
// — D6. `new Date().toISOString()` is UTC, so near local midnight the
// default range could be off by one day; these use Intl with the
// workspace timezone instead.
export function dateStringInTimezone(date = new Date(), timeZone = 'Africa/Casablanca') {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const get = (type) => parts.find((p) => p.type === type)?.value
  return `${get('year')}-${get('month')}-${get('day')}`
}

export function addDaysToDateString(dateString, days, timeZone = 'Africa/Casablanca') {
  const [y, m, d] = dateString.split('-').map(Number)
  // Noon UTC avoids any DST edge when shifting the calendar day.
  const date = new Date(Date.UTC(y, m - 1, d + days, 12))
  return dateStringInTimezone(date, timeZone)
}

// Validate a start/end date pair — UX-17. Returns an error key (or '')
// when the range is inverted; empty dates are valid (unbounded).
export function dateRangeError(startDate, endDate) {
  if (!startDate || !endDate) return ''
  return endDate < startDate ? 'common.dateRangeInvalid' : ''
}

export function useDateRangeError(startDate, endDate) {
  return useMemo(() => dateRangeError(startDate, endDate), [startDate, endDate])
}
