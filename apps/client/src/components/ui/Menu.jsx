import { cloneElement, createContext, isValidElement, useContext, useState } from 'react'
import { Check } from 'lucide-react'
import { cn } from '../../lib/utils'
import { useClickOutside } from '../../hooks/useClickOutside'
import { useMenuKeyboard } from '../../hooks/useMenuKeyboard'

// Menu / Dropdown (DIAG-09): one primitive built from the existing
// `useClickOutside` + `useMenuKeyboard` hooks. The three header menus
// (workspace / language / user) hand-rolled trigger + panel + roles with
// different widths (`w-64` vs `w-44`) and different roles
// (`menu`/`menuitem` vs `listbox`/`option`); they migrate onto this
// primitive instead of reimplementing the behaviour.
//
// Usage:
//   <Menu trigger={<button type="button">…</button>} width="w-64" ariaLabel="…">
//     <MenuItem onClick={…} selected>…</MenuItem>
//   </Menu>
// The trigger is cloned with `aria-haspopup="menu"`, `aria-expanded` and
// the toggle handler — it must be a DOM element (or a forwardRef
// component). The panel is `role="menu"` with the `shadow-dropdown`
// token. Items close the menu on click. Keyboard: ArrowUp/Down,
// Home/End, Escape (focus returns to the trigger) via `useMenuKeyboard`,
// which focuses the selected item (or the first) on open.
const MenuContext = createContext({ close: () => {} })

export function Menu({ trigger, children, width = 'w-64', align = 'end', ariaLabel, className }) {
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)
  const outsideRef = useClickOutside(close)
  const { menuRef, triggerRef } = useMenuKeyboard(open, close)

  return (
    <div ref={outsideRef} className="relative">
      {isValidElement(trigger)
        ? cloneElement(trigger, {
            ref: triggerRef,
            'aria-haspopup': 'menu',
            'aria-expanded': open,
            onClick: (event) => {
              trigger.props.onClick?.(event)
              setOpen((value) => !value)
            },
          })
        : trigger}
      {open ? (
        <div
          ref={menuRef}
          role="menu"
          aria-label={ariaLabel}
          className={cn(
            'animate-pop absolute z-50 mt-2 origin-top-right rounded-xl border border-slate-200 bg-white py-1 shadow-dropdown dark:border-ink-700 dark:bg-ink-900',
            width,
            align === 'end' ? 'end-0' : 'start-0',
            className,
          )}
        >
          <MenuContext.Provider value={{ close }}>{children}</MenuContext.Provider>
        </div>
      ) : null}
    </div>
  )
}

export function MenuItem({ children, onClick, selected, disabled, className, ...props }) {
  const { close } = useContext(MenuContext)
  return (
    <button
      type="button"
      role="menuitem"
      aria-selected={selected || undefined}
      disabled={disabled}
      onClick={(event) => {
        onClick?.(event)
        close()
      }}
      className={cn(
        'flex w-full items-center gap-2 px-3 py-2 text-start text-sm text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:text-slate-200 dark:hover:bg-ink-800',
        className,
      )}
      {...props}
    >
      <span className="flex min-w-4 justify-center" aria-hidden="true">
        {selected ? <Check className="h-4 w-4 text-brand-700" /> : null}
      </span>
      <span className="min-w-0 flex-1">{children}</span>
    </button>
  )
}

export default Menu
