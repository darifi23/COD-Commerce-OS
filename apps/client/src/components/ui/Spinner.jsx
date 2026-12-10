import { Loader2 } from 'lucide-react'
import { cn } from '../../lib/utils'

export function Spinner({ className, label }) {
  return (
    <span role="status" aria-label={label || 'Loading'} className={cn('inline-flex items-center gap-2', className)}>
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
      {label ? <span className="text-sm">{label}</span> : null}
    </span>
  )
}

export default Spinner
