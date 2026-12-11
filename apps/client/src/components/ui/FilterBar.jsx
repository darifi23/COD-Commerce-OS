import { Search } from 'lucide-react'
import { Input, Select } from './Input'
import { cn } from '../../lib/utils'

// FilterBar: generic search + filter controls row for list pages (DIAG-04).
// `search` is { value, onChange, placeholder }.
// `filters` entries are { key, label, value, onChange, ... }:
//   - type 'select' (default): { options: [{ value, label }] }
//   - type 'text' | 'date': a text/date Input; date honours `min`/`max`,
//     text honours `placeholder` and `inputClassName` (e.g. 'w-32').
//   - type 'custom': { node } rendered as-is.
// All optional — the bar renders only what the page passes. Extra rows
// (a second filter row, a Clear button) go in `children`.
// DIAG-11: the select is the shared `Select` — same height, ring, disabled
// style and mobile text size as every form select — not a hand-rolled one.
export function FilterBar({ search, filters = [], children, className }) {
  return (
    <div className={cn('flex flex-wrap items-center gap-3', className)}>
      {search ? (
        <div className="relative min-w-52 flex-1">
          <Search
            className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
          <Input
            type="search"
            value={search.value}
            onChange={(e) => search.onChange(e.target.value)}
            placeholder={search.placeholder}
            className="ps-9"
            aria-label={search.placeholder || 'Search'}
          />
        </div>
      ) : null}
      {filters.map((f) => {
        if (f.type === 'custom') {
          return <div key={f.key}>{f.node}</div>
        }
        if (f.type === 'text' || f.type === 'date') {
          return (
            <label
              key={f.key}
              className="flex min-w-0 max-w-full items-center gap-2 text-sm text-slate-600 dark:text-slate-300"
            >
              <span className="whitespace-nowrap">{f.label}</span>
              <Input
                type={f.type}
                value={f.value}
                onChange={(e) => f.onChange(e.target.value)}
                placeholder={f.placeholder}
                min={f.min}
                max={f.max}
                disabled={f.disabled}
                aria-label={f.label}
                className={cn('h-9 w-auto min-w-0', f.inputClassName)}
              />
            </label>
          )
        }
        return (
          <label
            key={f.key}
            className="flex min-w-0 max-w-full items-center gap-2 text-sm text-slate-600 dark:text-slate-300"
          >
            <span className="whitespace-nowrap">{f.label}</span>
            <Select
              value={f.value}
              onChange={(e) => f.onChange(e.target.value)}
              disabled={f.disabled}
              aria-label={f.label}
              className="w-auto min-w-0"
            >
              {f.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          </label>
        )
      })}
      {children}
    </div>
  )
}

export default FilterBar
