import { Search } from 'lucide-react'
import { Input } from './Input'

// FilterBar: generic search + filter controls row for list pages.
// `filters` is an array of { key, label, value, onChange, options: [{ value, label }] }.
// `search` is { value, onChange, placeholder }. All optional — the bar
// renders only what the page passes.
export function FilterBar({ search, filters = [], children, className }) {
  return (
    <div className={`flex flex-wrap items-center gap-3 ${className || ''}`}>
      {search ? (
        <div className="relative min-w-52 flex-1">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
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
      {filters.map((f) => (
        <label key={f.key} className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
          <span className="whitespace-nowrap">{f.label}</span>
          <select
            value={f.value}
            onChange={(e) => f.onChange(e.target.value)}
            className="h-9 rounded-lg border border-slate-300 bg-white px-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500 dark:border-ink-600 dark:bg-ink-800 dark:text-slate-100"
            aria-label={f.label}
          >
            {f.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      ))}
      {children}
    </div>
  )
}

export default FilterBar
