import { Badge } from '../ui'

// AI mode label (Phase 5, task 5.5) — every AI output is labelled so it
// is never presented as fact:
// - mode `deterministic` → "Deterministic" (computed from real data)
// - mode `llm` with a mock provider → "Mock LLM" (clearly not a real model)
// - mode `llm` with a real provider → "LLM · <provider>"
// The provider is always shown next to the label.
export function aiModeLabel(mode, provider) {
  if (mode === 'llm') {
    return provider && provider !== 'mock' ? `LLM · ${provider}` : 'Mock LLM'
  }
  return 'Deterministic'
}

export function AiModeBadge({ mode, provider, t }) {
  const label = aiModeLabel(mode, provider)
  const variant = mode === 'llm' ? 'warning' : 'info'
  const title = t ? t('ai.modeHint', { mode: label, provider: provider || '—' }) : label
  return (
    <Badge variant={variant} title={title}>
      {label}
    </Badge>
  )
}

export default AiModeBadge
