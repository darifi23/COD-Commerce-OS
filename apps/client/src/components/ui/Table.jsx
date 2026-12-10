import { cn } from '../../lib/utils'

export function Table({ className, ...props }) {
  return (
    // Q2: `contain-paint` stops a wide table's min-content width leaking
    // into the document's scrollable overflow area (a 320px Finance page
    // scrolled horizontally even though the table sat inside this
    // overflow-x-auto scroller). Auto table layout + the internal
    // horizontal scroll are kept — only the leak is contained.
    <div className="w-full min-w-0 max-w-full overflow-x-auto contain-paint">
      <table className={cn('w-full text-sm', className)} {...props} />
    </div>
  )
}

export function TableHeader({ className, ...props }) {
  return (
    <thead
      className={cn(
        'border-b border-slate-200 text-start text-xs uppercase tracking-wide text-slate-500',
        'dark:border-ink-700 dark:text-slate-400',
        className,
      )}
      {...props}
    />
  )
}

export function TableBody({ className, ...props }) {
  return <tbody className={cn('[&_tr:last-child]:border-0', className)} {...props} />
}

export function TableRow({ className, ...props }) {
  return (
    <tr
      className={cn(
        'border-b border-slate-100 transition-colors hover:bg-slate-50',
        'dark:border-ink-800 dark:hover:bg-ink-800/60',
        className,
      )}
      {...props}
    />
  )
}

export function TableHead({ className, ...props }) {
  return <th className={cn('px-4 py-3 text-start font-medium', className)} {...props} />
}

export function TableCell({ className, ...props }) {
  return <td className={cn('px-4 py-3 text-slate-700 dark:text-slate-300', className)} {...props} />
}

export default Table
