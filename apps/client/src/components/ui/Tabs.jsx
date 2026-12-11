import { useId } from 'react'
import { Button } from './Button'
import { cn } from '../../lib/utils'

// Tabs — one shared tablist (DIAG-03). Controlled: `value` is the active
// tab key, `onChange(key)` selects it. `tabs` is [{ key, label, icon? }]
// where `icon` is an optional Lucide component.
// Each button's `aria-controls` points at ITS OWN panel
// (`${idPrefix}-panel-${key}`) — Finance's hand-rolled tabs all pointed
// at the *active* tab's panel. Keyboard: ArrowLeft/Right move + select,
// Home/End jump; roving tabindex (active tab 0, the rest -1), and focus
// follows the newly selected tab. Tab buttons are the shared Button
// size="sm" (44px touch target on phones, compact from `sm:` up), so tabs
// match Orders' old pills and fix Finance's 36px hand-rolled buttons.
// The list scrolls horizontally on phones (`overflow-x-auto`,
// `whitespace-nowrap` labels).
//
// Panels stay the page's job — render one `TabPanel` per tab (or a plain
// div with role="tabpanel", id={`${idPrefix}-panel-${key}`},
// aria-labelledby={`${idPrefix}-tab-${key}`}). Keep the existing
// conditional rendering (mount only the active panel) where the panel
// fetches data on mount.
export function Tabs({ tabs, value, onChange, ariaLabel, idPrefix, className }) {
  const fallbackId = useId()
  const prefix = idPrefix || `tabs-${fallbackId.replace(/:/g, '')}`
  const keys = tabs.map((tab) => tab.key)

  const onKeyDown = (event) => {
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const current = keys.indexOf(value)
    let next
    if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = keys.length - 1
    else next = (current + (event.key === 'ArrowRight' ? 1 : -1) + keys.length) % keys.length
    onChange(keys[next])
    document.getElementById(`${prefix}-tab-${keys[next]}`)?.focus()
  }

  return (
    <div
      className={cn('flex gap-2 overflow-x-auto', className)}
      role="tablist"
      aria-label={ariaLabel}
      onKeyDown={onKeyDown}
    >
      {tabs.map((tab) => {
        const selected = value === tab.key
        const Icon = tab.icon
        return (
          <Button
            key={tab.key}
            id={`${prefix}-tab-${tab.key}`}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={`${prefix}-panel-${tab.key}`}
            tabIndex={selected ? 0 : -1}
            variant={selected ? 'default' : 'outline'}
            size="sm"
            onClick={() => onChange(tab.key)}
            className="shrink-0 whitespace-nowrap"
          >
            {Icon ? <Icon className="h-4 w-4" aria-hidden="true" /> : null}
            {tab.label}
          </Button>
        )
      })}
    </div>
  )
}

export function TabPanel({ idPrefix, tabKey, children, className }) {
  return (
    <div
      role="tabpanel"
      id={`${idPrefix}-panel-${tabKey}`}
      aria-labelledby={`${idPrefix}-tab-${tabKey}`}
      className={className}
    >
      {children}
    </div>
  )
}

export default Tabs
