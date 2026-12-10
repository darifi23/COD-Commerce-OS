import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from './Button'

// Pagination: page controls driven by the API list `meta`
// ({ page, limit, total, totalPages, hasNext, hasPrev }).
export function Pagination({ meta, onPageChange, t }) {
  if (!meta || !meta.totalPages || meta.totalPages <= 1) return null
  const page = meta.page || 1
  const totalPages = meta.totalPages
  const total = meta.total || 0
  const limit = meta.limit || 20
  const from = total === 0 ? 0 : (page - 1) * limit + 1
  const to = Math.min(page * limit, total)

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
      <p className="text-sm text-slate-500 dark:text-slate-400">
        {t
          ? `${t('common.showing')} ${from}–${to} ${t('common.of')} ${total} ${t('common.results')}`
          : `${from}–${to} of ${total}`}
      </p>
      <div className="flex items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          aria-label={t ? t('common.previous') : 'Previous page'}
        >
          <ChevronLeft className="h-4 w-4 rtl:rotate-180" />
        </Button>
        <span className="text-sm font-medium text-slate-700 dark:text-slate-300" aria-current="page">
          {page} / {totalPages}
        </span>
        <Button
          variant="outline"
          size="sm"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
          aria-label={t ? t('common.next') : 'Next page'}
        >
          <ChevronRight className="h-4 w-4 rtl:rotate-180" />
        </Button>
      </div>
    </div>
  )
}

export default Pagination
