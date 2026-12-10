import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Building2, Store, Users, User as UserIcon, ArrowRight, Clock3, Wallet } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { useWorkspace } from '../contexts/WorkspaceContext'
import { useLanguage } from '../i18n/LanguageContext'
import { workspaceService } from '../services/workspaces'
import { storeService, toStoreType } from '../services/stores'
import { financeService } from '../services/finance'
import { canViewFinance } from '../lib/permissions'
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
  EmptyState,
  FormField,
  Input,
  Modal,
  Select,
  Spinner,
} from '../components/ui'
import { apiErrorMessage, formatMoney } from '../lib/utils'
import { AnalyticsAiPanel } from '../components/ai/AnalyticsAiPanel'

const SOURCES = ['web', 'youcan', 'shopify', 'whatsapp', 'phone', 'instagram', 'manual']
// Store management is Owner/Admin only (SYSTEM_ARCHITECTURE.md §6.3:
// `stores:manage` is not granted to Manager — the backend returns 403 for
// them, so the button must not be offered to them either).
const STORE_MANAGER_ROLES = ['owner', 'admin']

// Dashboard (Phase 1): real data only — current user, current workspace,
// member count (GET /workspaces/:id/members meta.total) and store count
// (GET /stores meta.total). No invented metrics, no decorative numbers.
// If the stores endpoint is not available, the stores card is omitted.
export function Dashboard() {
  const { user } = useAuth()
  const { currentWorkspace, currentWorkspaceId, role } = useWorkspace()
  const { t, locale } = useLanguage()
  const queryClient = useQueryClient()
  const [storeModalOpen, setStoreModalOpen] = useState(false)
  const [storeError, setStoreError] = useState('')

  // Phase 3: real finance summary from GET /dashboard/overview (§11).
  // The section renders only when the backend actually returns `kpis`
  // — no fake metrics, and nothing that already works is removed or
  // replaced. `kpis` carries `realisedProfit`, `expectedProfit`,
  // `outstandingCod`, `overdueCod` (see services/finance.js).
  const canViewFinanceCards = canViewFinance(role)
  const overviewQuery = useQuery({
    queryKey: ['dashboard-overview', currentWorkspaceId],
    queryFn: () => financeService.getDashboardOverview(),
    enabled: Boolean(currentWorkspaceId) && canViewFinanceCards,
    retry: false,
    staleTime: 60 * 1000,
  })
  const financeKpis = overviewQuery.data?.data?.kpis ?? null

  const membersQuery = useQuery({
    queryKey: ['members', currentWorkspaceId, 1],
    queryFn: () => workspaceService.listMembers(currentWorkspaceId, { page: 1, limit: 1 }),
    enabled: Boolean(currentWorkspaceId),
    retry: false,
    staleTime: 60 * 1000,
  })
  const memberCount = membersQuery.data?.meta?.total ?? membersQuery.data?.data?.members?.length ?? null
  const membersForbidden = membersQuery.error?.status === 403

  const storesQuery = useQuery({
    queryKey: ['stores', currentWorkspaceId],
    queryFn: () => storeService.list({ page: 1, limit: 20 }),
    enabled: Boolean(currentWorkspaceId),
    retry: false,
    staleTime: 60 * 1000,
  })
  const storesAvailable = !storesQuery.isError
  // GET /stores returns the list as a bare array in `data` (envelope
  // { success, data: [...], meta }), not `{ stores: [...] }`.
  const stores = storesQuery.data?.data ?? []
  const storeCount = storesQuery.data?.meta?.total ?? stores.length

  const storeSchema = z.object({
    name: z.string().min(2, t('validation.workspaceNameMin')),
    source: z.string().min(1),
  })
  const storeForm = useForm({
    resolver: zodResolver(storeSchema),
    defaultValues: { name: '', source: 'web' },
  })

  const createStore = useMutation({
    // The API field is `type`, not `source` (see services/stores.js):
    // sending `source` would be stripped and every store created as
    // `website`. `isActive` is not an API field either — stores are
    // `active` on creation.
    mutationFn: (values) => storeService.create({ name: values.name, type: toStoreType(values.source) }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['stores', currentWorkspaceId] })
      setStoreModalOpen(false)
      storeForm.reset()
    },
    onError: (err) => setStoreError(apiErrorMessage(err, t('errors.serverError'))),
  })

  const canManageStores = STORE_MANAGER_ROLES.includes((role || '').toLowerCase())
  const ws = currentWorkspace || {}

  return (
    <div className="space-y-6">
      <div>
        <h1 className="page-title">{t('dashboard.welcome', { name: user?.name?.split(' ')[0] || user?.email || '' })}</h1>
        <p className="page-subtitle">{t('dashboard.subtitle')}</p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <Building2 className="h-4 w-4 text-brand-600" aria-hidden="true" />
              {t('dashboard.workspaceCard')}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-lg font-semibold text-slate-900 dark:text-white">{ws.name || '—'}</p>
            <dl className="mt-2 space-y-1 text-sm text-slate-500 dark:text-slate-400">
              <div className="flex justify-between gap-2"><dt>{t('settings.currency')}</dt><dd className="font-medium text-slate-700 dark:text-slate-200">{ws.defaultCurrency || ws.currency || 'MAD'}</dd></div>
              <div className="flex justify-between gap-2"><dt>{t('settings.timezone')}</dt><dd className="font-medium text-slate-700 dark:text-slate-200">{ws.timezone || 'Africa/Casablanca'}</dd></div>
              <div className="flex justify-between gap-2"><dt>{t('dashboard.yourRole')}</dt><dd className="font-medium capitalize text-slate-700 dark:text-slate-200">{role ? t(`roles.${role}`) : '—'}</dd></div>
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <UserIcon className="h-4 w-4 text-brand-600" aria-hidden="true" />
              {t('dashboard.userCard')}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="truncate text-lg font-semibold text-slate-900 dark:text-white">{user?.name || '—'}</p>
            <p className="mt-2 truncate text-sm text-slate-500 dark:text-slate-400" dir="ltr">{user?.email || '—'}</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <Users className="h-4 w-4 text-brand-600" aria-hidden="true" />
              {t('dashboard.membersCard')}
            </CardTitle>
            <CardDescription>{t('dashboard.membersHint')}</CardDescription>
          </CardHeader>
          <CardContent>
            {membersQuery.isPending ? (
              <Spinner label={t('common.loading')} />
            ) : membersForbidden ? (
              <p className="text-sm text-slate-500 dark:text-slate-400">{t('common.notAvailable')}</p>
            ) : (
              <p className="text-3xl font-bold text-slate-900 dark:text-white">{memberCount ?? '—'}</p>
            )}
            <Link to="/team" className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:text-brand-800">
              {t('nav.team')} <ArrowRight className="h-3.5 w-3.5 rtl:rotate-180" aria-hidden="true" />
            </Link>
          </CardContent>
        </Card>

        {/* UX-15: the Stores card always renders — on error it shows an
            error state + Retry (same pattern as the members card), instead
            of silently disappearing. */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <Store className="h-4 w-4 text-brand-600" aria-hidden="true" />
              {t('dashboard.storesCard')}
            </CardTitle>
            <CardDescription>{t('dashboard.storesHint')}</CardDescription>
          </CardHeader>
          <CardContent>
            {storesQuery.isPending ? (
              <Spinner label={t('common.loading')} />
            ) : storesQuery.isError ? (
              <>
                <p role="alert" className="text-sm text-red-600 dark:text-red-400">
                  {apiErrorMessage(storesQuery.error, t('errors.serverError'))}
                </p>
                <Button variant="outline" size="sm" className="mt-3" onClick={() => storesQuery.refetch()}>
                  {t('common.retry')}
                </Button>
              </>
            ) : (
              <p className="text-3xl font-bold text-slate-900 dark:text-white">{storeCount}</p>
            )}
            {storesAvailable && storeCount === 0 && !storesQuery.isPending ? (
              <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">{t('dashboard.noStoresHint')}</p>
            ) : null}
          </CardContent>
        </Card>
      </div>

      {financeKpis ? (
        <div className="space-y-4">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-white">{t('dashboard.financeTitle')}</h2>
            <Link to="/finance" className="inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:text-brand-800">
              {t('dashboard.viewFinance')} <ArrowRight className="h-3.5 w-3.5 rtl:rotate-180" aria-hidden="true" />
            </Link>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-sm">
                  <Wallet className="h-4 w-4 text-brand-600" aria-hidden="true" />
                  {t('dashboard.realisedProfit')}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-bold text-slate-900 dark:text-white">{formatMoney(financeKpis.realisedProfit, 'MAD', locale)}</p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-sm">
                  <Wallet className="h-4 w-4 text-brand-600" aria-hidden="true" />
                  {t('dashboard.expectedProfit')}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-bold text-slate-900 dark:text-white">{formatMoney(financeKpis.expectedProfit, 'MAD', locale)}</p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-sm">
                  <Wallet className="h-4 w-4 text-brand-600" aria-hidden="true" />
                  {t('dashboard.outstandingCod')}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-bold text-slate-900 dark:text-white">{formatMoney(financeKpis.outstandingCod, 'MAD', locale)}</p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-sm">
                  <Wallet className="h-4 w-4 text-brand-600" aria-hidden="true" />
                  {t('dashboard.overdueCod')}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-bold text-slate-900 dark:text-white">{formatMoney(financeKpis.overdueCod, 'MAD', locale)}</p>
              </CardContent>
            </Card>
          </div>
        </div>
      ) : null}

      {/* AI panel (Phase 5, task 5.5): operational summary + performance
          explanation + usage. Manager+ only; read-only, never applies
          anything automatically. */}
      <AnalyticsAiPanel />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>{t('dashboard.nextSteps')}</CardTitle>
            <CardDescription>{t('dashboard.nextStepsHint')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <Link to="/team" className="focus-ring flex items-center justify-between rounded-lg border border-slate-200 px-4 py-3 hover:bg-slate-50 dark:border-ink-700 dark:hover:bg-ink-800">
              <span><span className="block text-sm font-medium">{t('dashboard.stepInviteTeam')}</span><span className="block text-xs text-slate-500">{t('dashboard.stepInviteTeamHint')}</span></span>
              <ArrowRight className="h-4 w-4 shrink-0 text-slate-400 rtl:rotate-180" aria-hidden="true" />
            </Link>
            {canManageStores ? (
              <button type="button" onClick={() => { setStoreError(''); setStoreModalOpen(true) }} className="focus-ring flex w-full items-center justify-between rounded-lg border border-slate-200 px-4 py-3 text-start hover:bg-slate-50 dark:border-ink-700 dark:hover:bg-ink-800">
                <span><span className="block text-sm font-medium">{t('dashboard.stepCreateStore')}</span><span className="block text-xs text-slate-500">{t('dashboard.stepCreateStoreHint')}</span></span>
                <ArrowRight className="h-4 w-4 shrink-0 text-slate-400 rtl:rotate-180" aria-hidden="true" />
              </button>
            ) : null}
            <Link to="/settings" className="focus-ring flex items-center justify-between rounded-lg border border-slate-200 px-4 py-3 hover:bg-slate-50 dark:border-ink-700 dark:hover:bg-ink-800">
              <span><span className="block text-sm font-medium">{t('dashboard.stepCheckSettings')}</span><span className="block text-xs text-slate-500">{t('dashboard.stepCheckSettingsHint')}</span></span>
              <ArrowRight className="h-4 w-4 shrink-0 text-slate-400 rtl:rotate-180" aria-hidden="true" />
            </Link>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Clock3 className="h-4 w-4 text-brand-600" aria-hidden="true" />
              {t('dashboard.comingSoonTitle')}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-slate-500 dark:text-slate-400">{t('dashboard.comingSoonHint')}</p>
            {storesAvailable && stores.length === 0 ? (
              <EmptyState
                icon={Store}
                title={t('dashboard.noStores')}
                description={t('dashboard.noStoresHint')}
                action={
                  canManageStores ? (
                    <Button onClick={() => { setStoreError(''); setStoreModalOpen(true) }}>{t('dashboard.createFirstStore')}</Button>
                  ) : undefined
                }
              />
            ) : null}
          </CardContent>
        </Card>
      </div>

      <Modal open={storeModalOpen} onClose={() => setStoreModalOpen(false)} title={t('dashboard.createFirstStore')}>
        <form
          onSubmit={storeForm.handleSubmit((values) => createStore.mutate(values))}
          className="space-y-4"
          noValidate
        >
          {storeError ? (
            <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{storeError}</p>
          ) : null}
          <FormField label={t('dashboard.storeName')} htmlFor="new-store-name" error={storeForm.formState.errors.name?.message} required>
            <Input id="new-store-name" placeholder={t('onboarding.storeNamePlaceholder')} {...storeForm.register('name')} />
          </FormField>
          <FormField label={t('dashboard.source')} htmlFor="new-store-source">
            <Select id="new-store-source" {...storeForm.register('source')}>
              {SOURCES.map((s) => (
                <option key={s} value={s}>{t(`sources.${s}`)}</option>
              ))}
            </Select>
          </FormField>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setStoreModalOpen(false)}>{t('common.cancel')}</Button>
            <Button type="submit" disabled={createStore.isPending}>
              {createStore.isPending ? <Spinner label={t('common.loading')} /> : t('common.create')}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}

export default Dashboard
