// Chart palette — UX-23. These hex values mirror the `chart` tokens in
// tailwind.config.js (single source of truth for the hues; Recharts needs
// hex strings, Tailwind classes cannot be passed as fills). Derived from
// the brand/ink family plus the hues the cost breakdown needs.
export const CHART_COLORS = [
  '#7c3aed', // chart.violet — settled revenue
  '#0ea5e9', // chart.sky
  '#f59e0b', // chart.amber — expected revenue / returned
  '#ef4444', // chart.red — cancelled
  '#22c55e', // chart.green — net profit / delivered
  '#64748b', // chart.slate
  '#ec4899', // chart.pink
]

// Recharts Tooltip/Legend styling for both themes (UX-23). The chart
// section is lazy-loaded (UX-16), so this lives with the charts.
export function chartTooltipStyle(resolvedTheme) {
  const dark = resolvedTheme === 'dark'
  return {
    backgroundColor: dark ? '#131c31' : '#ffffff',
    border: dark ? '1px solid #243145' : '1px solid #e2e8f0',
    borderRadius: '0.5rem',
    color: dark ? '#f1f5f9' : '#0f172a',
    fontSize: '12px',
  }
}

export function chartLegendStyle(resolvedTheme) {
  return { color: resolvedTheme === 'dark' ? '#cbd5e1' : '#475569', fontSize: '12px' }
}
