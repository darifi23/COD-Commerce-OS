import { useMemo, useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Scale } from 'lucide-react'
import { useWorkspace } from '../contexts/WorkspaceContext'
import { useLanguage } from '../i18n/LanguageContext'
import { financeService, defaultFinanceRange } from '../services/finance'
import { orderService } from '../services/orders'
import { canDelete, canViewFinance } from '../lib/permissions'
import {
  Badge,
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
  Pagination,
  Select,
  Spinner,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../components/ui'
import { apiErrorMessage, formatDate, formatMoney, madToMinor, minorToMad } from '../lib/utils'
import { useListParams } from '../hooks/useListParams'
import { dateRangeError, dateStringInTimezone } from '../lib/dates'

// Reconciliation (Phase 3) — docs/API_DOCUMENTATION.md §10.3.
// Expected vs delivered vs settled vs outstanding COD, by carrier and
// date range. A delivered order is "awaiting settlement" until a
// CarrierPayout settles it — delivered is NEVER shown as settled.
// Payouts match delivered-unsettled orders by explicit selection; the
// allocations must sum to the payout total (the server rejects a
// mismatch with 422, and the modal validates the same rule live).

function payoutList(data) {
  if (!data) return []
  if (Array.isArray(data)) return data
  if (Array.isArray(data.payouts)) return data.payouts
  return []
}

function exceptionList(data) {
  if (!data) return []
  if (Array.isArray(data)) return data
  if (Array.isArray(data.exceptions)) return data.exceptions
  return []
}

function SettlementBadge({ status }) {
  const { t } = useLanguage()
  if (!status) return '—'
  const variant = status === 'settled' ? 'success' : status === 'disputed' ? 'danger' : 'warning'
  return <Badge variant={variant}>{t(`settlementStatuses.${status}`)}</Badge>
}

// The orders serializer has no `settlementStatus` — derive it from
// `paymentStatus`, which the backend does maintain: 'settled' only
// after a matched payout, 'collected' while delivered COD is still
// waiting for the carrier. Delivered is never shown as settled.
function orderSettlementStatus(order) {
  if (!order) return 'not_due'
  if (order.settlementStatus) return order.settlementStatus
  if (order.paymentStatus === 'settled') return 'settled'
  if (order.paymentStatus === 'collected') return 'awaiting_settlement'
  return 'not_due'
}

function PayoutModal({ open, onClose, carriers, unsettledOrders, onSaved }) {
  const { t, locale } = useLanguage()
  const queryClient = useQueryClient()
  const [formError, setFormError] = useState('')
  const [selected, setSelected] = useState({}) // orderId -> amountMad string

  const schema = useMemo(
    () =>
      z.object({
        carrierId: z.string().optional().or(z.literal('')),
        carrierName: z.string().min(1, t('validation.required')),
        payoutReference: z.string().min(1, t('validation.required')),
        payoutDate: z.string().min(1, t('validation.required')),
        totalAmountMad: z
          .string()
          .min(1, t('validation.required'))
          .refine((v) => {
            const minor = madToMinor(v)
            return minor !== null && minor > 0
          }, t('validation.amountInvalid')),
      }),
    [t],
  )

  const form = useForm({
    resolver: zodResolver(schema),
    defaultValues: {
      carrierId: '',
      carrierName: '',
      payoutReference: '',
      payoutDate: dateStringInTimezone(new Date()),
      totalAmountMad: '',
    },
  })

  const carrierId = form.watch('carrierId')
  const totalAmountMad = form.watch('totalAmountMad')

  // Orders the user can match: delivered, collected, not yet settled.
  // The backend only settles delivered orders with paymentStatus
  // 'collected' — anything else is rejected, so it is not offered.
  // If a carrier is chosen and it has a real carrierId, only that
  // carrier's orders are offered. A carrier known only by name (GET
  // /carriers entry with carrierId null) has no order carrierId to
  // match on, so all unsettled orders stay offered; the payout still
  // records its carrierName. Never match on the /carriers `id` —
  // for name-only carriers it is `name:<name>`, not a carrierId.
  const selectedCarrier = carriers.find((c) => String(c.id) === String(carrierId))
  const matchableOrders = useMemo(
    () =>
      (unsettledOrders || []).filter((o) => {
        if (o.paymentStatus && o.paymentStatus !== 'collected') return false
        if (!selectedCarrier?.carrierId) return true
        if (!o.carrierId) return true
        return String(o.carrierId) === String(selectedCarrier.carrierId)
      }),
    [unsettledOrders, selectedCarrier],
  )

  const allocatedTotalMinor = useMemo(
    () =>
      Object.values(selected).reduce((sum, v) => {
        const minor = madToMinor(v)
        return sum + (minor === null ? 0 : minor)
      }, 0),
    [selected],
  )
  const totalMinor = madToMinor(totalAmountMad)
  const sumsMatch = totalMinor !== null && allocatedTotalMinor === totalMinor && Object.keys(selected).length > 0

  const toggleOrder = (order) => {
    setSelected((prev) => {
      const next = { ...prev }
      if (next[order.id]) delete next[order.id]
      else next[order.id] = minorToMad(order.codAmountMinor ?? order.totalMinor)
      return next
    })
  }

  const createPayout = useMutation({
    mutationFn: (values) =>
      financeService.createPayout({
        // Send a real carrierId only when the chosen carrier has one;
        // sending the /carriers `id` for a name-only carrier would store
        // `name:<name>` as the payout's carrierId.
        carrierId: selectedCarrier?.carrierId || undefined,
        carrierName: values.carrierName,
        payoutReference: values.payoutReference,
        payoutDate: values.payoutDate,
        totalAmountMad: values.totalAmountMad,
        allocations: Object.entries(selected).map(([orderId, amountMad]) => ({ orderId, amountMad })),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['finance-payouts'] })
      queryClient.invalidateQueries({ queryKey: ['finance-reconciliation'] })
      queryClient.invalidateQueries({ queryKey: ['finance-unsettled-orders'] })
      queryClient.invalidateQueries({ queryKey: ['finance-profit'] })
      onSaved()
    },
    onError: (err) => setFormError(apiErrorMessage(err, t('errors.serverError'))),
  })

  return (
    <Modal open={open} onClose={onClose} title={t('reconciliation.createPayout')} description={t('reconciliation.createPayoutHint')}>
      <form
        onSubmit={form.handleSubmit((values) => {
          setFormError('')
          if (!sumsMatch) {
            setFormError(t('reconciliation.allocationTotalMismatch'))
            return
          }
          createPayout.mutate(values)
        })}
        className="space-y-4"
        noValidate
      >
        {formError ? (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">
            {formError}
          </p>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label={t('reconciliation.carrier')} htmlFor="payout-carrier" error={form.formState.errors.carrierId?.message}>
            <Select
              id="payout-carrier"
              {...form.register('carrierId', {
                onChange: (e) => {
                  const carrier = carriers.find((c) => String(c.id) === String(e.target.value))
                  if (carrier) form.setValue('carrierName', carrier.name || '', { shouldValidate: true })
                },
              })}
            >
              <option value="">{t('reconciliation.selectCarrier')}</option>
              {carriers.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </Select>
          </FormField>
          <FormField label={t('reconciliation.payoutDate')} htmlFor="payout-date" error={form.formState.errors.payoutDate?.message} required>
            <Input id="payout-date" type="date" {...form.register('payoutDate')} />
          </FormField>
        </div>
        <FormField label={t('reconciliation.carrierName')} htmlFor="payout-carrier-name" error={form.formState.errors.carrierName?.message} required>
          <Input id="payout-carrier-name" placeholder={t('reconciliation.carrierNamePlaceholder')} {...form.register('carrierName')} />
        </FormField>
        <FormField label={t('reconciliation.reference')} htmlFor="payout-reference" error={form.formState.errors.payoutReference?.message} required>
          <Input id="payout-reference" placeholder={t('reconciliation.referencePlaceholder')} {...form.register('payoutReference')} />
        </FormField>
        <FormField label={t('reconciliation.totalAmount')} htmlFor="payout-total" error={form.formState.errors.totalAmountMad?.message} required>
          <Input id="payout-total" inputMode="decimal" placeholder="2490.00" {...form.register('totalAmountMad')} />
        </FormField>

        <fieldset>
          <legend className="mb-2 text-sm font-medium text-slate-700 dark:text-slate-200">
            {t('reconciliation.selectOrders')}
          </legend>
          {matchableOrders.length === 0 ? (
            <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-500 dark:bg-ink-800 dark:text-slate-400">
              {t('reconciliation.noOutstandingOrders')}
            </p>
          ) : (
            <div className="max-h-64 space-y-2 overflow-y-auto rounded-lg border border-slate-200 p-3 dark:border-ink-700">
              {matchableOrders.map((o) => {
                const checked = Boolean(selected[o.id])
                return (
                  <div key={o.id} className="flex flex-wrap items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-slate-50 dark:hover:bg-ink-800">
                    <input
                      type="checkbox"
                      id={`payout-order-${o.id}`}
                      checked={checked}
                      onChange={() => toggleOrder(o)}
                      className="h-5 w-5 shrink-0 accent-brand-700"
                    />
                    <label htmlFor={`payout-order-${o.id}`} className="min-w-0 flex-1 text-sm font-medium text-slate-700 dark:text-slate-200">
                      {o.orderNumber || o.id}
                      <span className="ms-2"><SettlementBadge status={orderSettlementStatus(o)} /></span>
                    </label>
                    {checked ? (
                      <span className="flex items-center gap-1 text-sm">
                        <Input
                          aria-label={t('reconciliation.allocationAmount')}
                          className="w-28"
                          inputMode="decimal"
                          value={selected[o.id]}
                          onChange={(e) => setSelected((prev) => ({ ...prev, [o.id]: e.target.value }))}
                        />
                        <span className="text-slate-500">MAD</span>
                      </span>
                    ) : (
                      <span className="text-sm text-slate-500 dark:text-slate-400">
                        {formatMoney(o.codAmountMinor ?? o.totalMinor, 'MAD', locale)}
                      </span>
                    )}
                  </div>
                )
              })}
            </div>
          )}
          <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
            {t('reconciliation.allocatedTotal', {
              allocated: formatMoney(allocatedTotalMinor, 'MAD', locale),
              total: totalMinor === null ? '—' : formatMoney(totalMinor, 'MAD', locale),
            })}
            {!sumsMatch && Object.keys(selected).length > 0 ? (
              <span className="block text-red-600 dark:text-red-400">{t('reconciliation.allocationTotalMismatch')}</span>
            ) : null}
          </p>
        </fieldset>

        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" disabled={createPayout.isPending || !sumsMatch}>
            {createPayout.isPending ? <Spinner label={t('common.loading')} /> : t('common.create')}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

function PayoutRow({ payout, carriers, canDispute }) {
  const { t, locale } = useLanguage()
  const [open, setOpen] = useState(false)
  const queryClient = useQueryClient()
  const detailQuery = useQuery({
    queryKey: ['finance-payout', payout.id],
    queryFn: () => financeService.getPayout(payout.id),
    enabled: open,
    retry: false,
    staleTime: 60 * 1000,
  })
  const detail = detailQuery.data?.payout ?? detailQuery.data ?? null
  const allocations = detail?.allocations ?? payout.allocations ?? []
  const carrierName =
    payout.carrierName || carriers.find((c) => String(c.id) === String(payout.carrierId))?.name || payout.carrierId || '—'

  const updateStatus = useMutation({
    mutationFn: (status) => financeService.updatePayoutStatus(payout.id, { status }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['finance-payouts'] })
      queryClient.invalidateQueries({ queryKey: ['finance-reconciliation'] })
      queryClient.invalidateQueries({ queryKey: ['finance-unsettled-orders'] })
    },
  })

  return (
    <>
      <TableRow>
        <TableCell className="font-medium">{payout.payoutReference || payout.reference || '—'}</TableCell>
        <TableCell>{carrierName}</TableCell>
        <TableCell>{formatDate(payout.payoutDate || payout.createdAt, { locale })}</TableCell>
        <TableCell className="text-end">{formatMoney(payout.totalAmount, 'MAD', locale)}</TableCell>
        <TableCell>
          <Badge variant={payout.status === 'confirmed' ? 'success' : payout.status === 'disputed' ? 'danger' : 'default'}>
            {payout.status ? t(`reconciliation.payoutStatuses.${payout.status}`) : '—'}
          </Badge>
        </TableCell>
        <TableCell>
          <Button variant="outline" size="sm" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
            {open ? t('common.close') : t('common.details')}
          </Button>
        </TableCell>
      </TableRow>
      {open ? (
        <TableRow>
          <TableCell colSpan={6} className="bg-slate-50 dark:bg-ink-800">
            {detailQuery.isPending ? (
              <Spinner label={t('common.loading')} />
            ) : allocations.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400">{t('reconciliation.noAllocations')}</p>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('finance.orderNumber')}</TableHead>
                      <TableHead className="text-end">{t('reconciliation.allocationAmount')}</TableHead>
                      <TableHead>{t('finance.settlement')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {allocations.map((a) => (
                      <TableRow key={a.orderId || a.orderNumber}>
                        <TableCell className="font-medium">
                          {a.orderId ? <Link to={`/orders/${a.orderId}`} className="text-brand-700 hover:text-brand-800">{a.orderNumber || a.orderId}</Link> : (a.orderNumber || '—')}
                        </TableCell>
                        <TableCell className="text-end">{formatMoney(a.amount, 'MAD', locale)}</TableCell>
                        <TableCell>{a.status ? <SettlementBadge status={a.status} /> : '—'}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
            {canDispute && payout.status !== 'disputed' ? (
              <div className="mt-3 flex gap-2">
                <Button variant="outline" size="sm" disabled={updateStatus.isPending} onClick={() => updateStatus.mutate('disputed')}>
                  {t('reconciliation.disputePayout')}
                </Button>
              </div>
            ) : null}
            {updateStatus.isError ? (
              <p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-400">
                {apiErrorMessage(updateStatus.error, t('errors.serverError'))}
              </p>
            ) : null}
          </TableCell>
        </TableRow>
      ) : null}
    </>
  )
}

export function Reconciliation() {
  const { currentWorkspaceId, role } = useWorkspace()
  const { t, locale } = useLanguage()
  // UX-03: range, carrier and payout page in the URL. Defaults come from
  // defaultFinanceRange() (workspace timezone, D6).
  const defaultRange = defaultFinanceRange()
  const [params, setParams] = useListParams({ page: '1', carrier: 'all', startDate: defaultRange.startDate, endDate: defaultRange.endDate })
  const range = { startDate: params.startDate, endDate: params.endDate }
  const setRange = (patch) => setParams(typeof patch === 'function' ? patch(range) : patch)
  const carrierId = params.carrier
  const setCarrierId = (value) => setParams({ carrier: value })
  const payoutPage = Number(params.page) || 1
  const setPayoutPage = (value) => setParams({ page: String(value) })
  const rangeError = dateRangeError(range.startDate, range.endDate)
  const [payoutModalOpen, setPayoutModalOpen] = useState(false)

  const canView = canViewFinance(role)
  // POST /carrier-payouts is Owner/Admin only in the implemented backend
  // (the API doc §10.3 says Manager+) — gate creation on Owner/Admin so
  // a Manager is never offered an action the server rejects with 403.
  const canCreatePayout = canDelete(role)
  // Disputing a payout is Owner/Admin only (§10.3); the dispute button
  // is rendered by PayoutRow for every Manager+ viewer, but the server
  // returns 403 for Manager — hide it for non Owner/Admin instead.
  const canDispute = canDelete(role)

  const reconQuery = useQuery({
    queryKey: ['finance-reconciliation', currentWorkspaceId, range, carrierId],
    queryFn: () =>
      financeService.getReconciliation({
        startDate: range.startDate,
        endDate: range.endDate,
        ...carrierFilter,
      }),
    enabled: Boolean(currentWorkspaceId) && canView,
    retry: false,
    staleTime: 60 * 1000,
  })
  const recon = reconQuery.data?.data ?? null
  const byCarrier = recon?.byCarrier ?? []

  const carriersQuery = useQuery({
    queryKey: ['carriers', currentWorkspaceId],
    queryFn: () => financeService.listCarriers(),
    enabled: Boolean(currentWorkspaceId) && canView,
    retry: false,
    staleTime: 5 * 60 * 1000,
  })
  // GET /carriers returns `{ carriers: [{ id, name, carrierId,
  // carrierName, source, ... }] }`. A carrier known only by name has
  // carrierId null and id `name:<name>` — filter by carrierName then,
  // never by the id. Fall back to the reconciliation summary's own
  // byCarrier rows (same shape, normalised here) when the endpoint
  // returns nothing.
  const carriersFromApi = carriersQuery.data?.data?.carriers ?? (Array.isArray(carriersQuery.data?.data) ? carriersQuery.data.data : [])
  const carriers =
    carriersFromApi.length > 0
      ? carriersFromApi
      : byCarrier.map((c) => ({
        id: c.carrierId ?? c.carrierName,
        name: c.carrierName || c.carrierId,
        carrierId: c.carrierId ?? null,
        carrierName: c.carrierName ?? null,
      }))
  const selectedCarrier = carrierId === 'all' ? null : carriers.find((c) => String(c.id) === String(carrierId))
  const carrierFilter = selectedCarrier
    ? selectedCarrier.carrierId
      ? { carrierId: selectedCarrier.carrierId }
      : selectedCarrier.carrierName
        ? { carrierName: selectedCarrier.carrierName }
        : {}
    : {}

  const exceptionsQuery = useQuery({
    queryKey: ['finance-exceptions', currentWorkspaceId],
    queryFn: () => financeService.listExceptions({ page: 1, limit: 20 }),
    enabled: Boolean(currentWorkspaceId) && canView,
    retry: false,
    staleTime: 60 * 1000,
  })
  const exceptions = exceptionList(exceptionsQuery.data?.data)

  const payoutsQuery = useQuery({
    queryKey: ['finance-payouts', currentWorkspaceId, payoutPage, range, carrierId],
    queryFn: () =>
      financeService.listPayouts({
        page: payoutPage,
        limit: 20,
        startDate: range.startDate,
        endDate: range.endDate,
        ...carrierFilter,
      }),
    enabled: Boolean(currentWorkspaceId) && canView,
    retry: false,
    staleTime: 30 * 1000,
  })
  const payouts = payoutList(payoutsQuery.data?.data)
  const payoutsMeta = payoutsQuery.data?.meta

  // Delivered orders that are still waiting for a payout. The orders
  // list has no settlementStatus filter (§8.2), so the filter is applied
  // client-side to the delivered orders the API returns.
  const unsettledQuery = useQuery({
    queryKey: ['finance-unsettled-orders', currentWorkspaceId, range],
    queryFn: () =>
      orderService.list({
        page: 1,
        limit: 100,
        status: 'delivered',
        startDate: range.startDate,
        endDate: range.endDate,
        sort: '-createdAt',
      }),
    enabled: Boolean(currentWorkspaceId) && canView,
    retry: false,
    staleTime: 60 * 1000,
  })
  const unsettledOrders = useMemo(() => {
    const orders = unsettledQuery.data?.data ?? []
    return orders.filter((o) => {
      if (o.settlementStatus) {
        return ['awaiting_settlement', 'partially_settled', 'disputed'].includes(o.settlementStatus)
      }
      // No settlementStatus on the serializer: a delivered order whose
      // paymentStatus is 'settled' is settled; anything else delivered
      // is still awaiting settlement. Never treat delivered as settled.
      return o.paymentStatus !== 'settled'
    })
  }, [unsettledQuery.data])

  if (!canView) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="page-title">{t('reconciliation.title')}</h1>
          <p className="page-subtitle">{t('reconciliation.subtitle')}</p>
        </div>
        <Card>
          <CardContent>
            <EmptyState icon={Scale} title={t('finance.forbiddenTitle')} description={t('finance.forbiddenHint')} />
          </CardContent>
        </Card>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="page-title">{t('reconciliation.title')}</h1>
        <p className="page-subtitle">{t('reconciliation.subtitle')}</p>
      </div>

      <Card>
        <CardContent className="grid gap-3 pt-6 sm:grid-cols-2 lg:grid-cols-3">
          <FormField label={t('finance.startDate')} htmlFor="recon-start">
            <Input id="recon-start" type="date" value={range.startDate} max={range.endDate || undefined} onChange={(e) => setRange((r) => ({ ...r, startDate: e.target.value }))} />
          </FormField>
          <FormField label={t('finance.endDate')} htmlFor="recon-end">
            <Input id="recon-end" type="date" value={range.endDate} min={range.startDate || undefined} onChange={(e) => setRange((r) => ({ ...r, endDate: e.target.value }))} />
          </FormField>
          <FormField label={t('reconciliation.carrier')} htmlFor="recon-carrier">
            <Select id="recon-carrier" value={carrierId} onChange={(e) => { setCarrierId(e.target.value); setPayoutPage(1) }}>
              <option value="all">{t('common.all')}</option>
              {carriers.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </Select>
          </FormField>
        </CardContent>
        {rangeError ? (
          <p role="alert" className="px-4 pb-3 text-xs text-red-600 dark:text-red-400">{t(rangeError)}</p>
        ) : null}
      </Card>

      {reconQuery.isPending ? (
        <Card><CardContent><Spinner label={t('common.loading')} /></CardContent></Card>
      ) : reconQuery.isError ? (
        <Card>
          <CardContent>
            <EmptyState
              icon={Scale}
              title={t('finance.loadErrorTitle')}
              description={apiErrorMessage(reconQuery.error, t('errors.serverError'))}
              action={<Button onClick={() => reconQuery.refetch()}>{t('common.retry')}</Button>}
            />
          </CardContent>
        </Card>
      ) : !recon ? (
        <Card>
          <CardContent>
            <EmptyState icon={Scale} title={t('reconciliation.noData')} description={t('reconciliation.noDataHint')} />
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { label: t('reconciliation.expectedCod'), value: recon.expectedCodMinor },
              { label: t('reconciliation.settledCod'), value: recon.settledMinor },
              { label: t('reconciliation.outstandingCod'), value: recon.outstandingMinor },
              { label: t('reconciliation.overdueCod'), value: recon.overdueMinor },
            ].map((card) => (
              <Card key={card.label}>
                <CardHeader>
                  <CardTitle className="text-sm">{card.label}</CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="text-2xl font-bold text-slate-900 dark:text-white">{formatMoney(card.value, 'MAD', locale)}</p>
                </CardContent>
              </Card>
            ))}
          </div>

          <Card>
            <CardHeader>
              <CardTitle>{t('reconciliation.byCarrier')}</CardTitle>
              <CardDescription>{t('reconciliation.byCarrierHint')}</CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              {byCarrier.length === 0 ? (
                <EmptyState icon={Scale} title={t('reconciliation.noData')} description={t('reconciliation.noDataHint')} />
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t('reconciliation.carrier')}</TableHead>
                        <TableHead className="text-end">{t('reconciliation.expectedCod')}</TableHead>
                        <TableHead className="text-end">{t('reconciliation.settledCod')}</TableHead>
                        <TableHead className="text-end">{t('reconciliation.outstandingCod')}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {byCarrier.map((c) => (
                        <TableRow key={c.carrierId || c.carrierName}>
                          <TableCell className="font-medium">{c.carrierName || c.carrierId || '—'}</TableCell>
                          <TableCell className="text-end">{formatMoney(c.expectedCodMinor, 'MAD', locale)}</TableCell>
                          <TableCell className="text-end">{formatMoney(c.settledMinor, 'MAD', locale)}</TableCell>
                          <TableCell className="text-end">{formatMoney(c.outstandingMinor, 'MAD', locale)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}

      {/* Outstanding delivered orders — awaiting settlement */}
      <Card>
        <CardHeader>
          <CardTitle>{t('reconciliation.outstandingOrders')}</CardTitle>
          <CardDescription>{t('reconciliation.outstandingOrdersHint')}</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {unsettledQuery.isPending ? (
            <div className="p-4"><Spinner label={t('common.loading')} /></div>
          ) : unsettledOrders.length === 0 ? (
            <EmptyState icon={Scale} title={t('reconciliation.noOutstandingOrders')} description={t('reconciliation.noOutstandingOrdersHint')} />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('finance.orderNumber')}</TableHead>
                    <TableHead>{t('finance.settlement')}</TableHead>
                    <TableHead className="text-end">{t('finance.revenue')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {unsettledOrders.map((o) => (
                    <TableRow key={o.id}>
                      <TableCell className="font-medium">
                        <Link to={`/orders/${o.id}`} className="text-brand-700 hover:text-brand-800">{o.orderNumber || o.id}</Link>
                      </TableCell>
                      <TableCell><SettlementBadge status={orderSettlementStatus(o)} /></TableCell>
                      <TableCell className="text-end">{formatMoney(o.codAmountMinor ?? o.totalMinor, 'MAD', locale)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Exceptions */}
      <Card>
        <CardHeader>
          <CardTitle>{t('reconciliation.exceptions')}</CardTitle>
          <CardDescription>{t('reconciliation.exceptionsHint')}</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {exceptionsQuery.isPending ? (
            <div className="p-4"><Spinner label={t('common.loading')} /></div>
          ) : exceptions.length === 0 ? (
            <EmptyState icon={Scale} title={t('reconciliation.noExceptions')} description={t('reconciliation.noExceptionsHint')} />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('reconciliation.exceptionType')}</TableHead>
                    <TableHead>{t('finance.orderNumber')}</TableHead>
                    <TableHead className="text-end">{t('reconciliation.expectedCod')}</TableHead>
                    <TableHead className="text-end">{t('reconciliation.settledCod')}</TableHead>
                    <TableHead>{t('reconciliation.exceptionReason')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {exceptions.map((e, i) => (
                    <TableRow key={e.orderId || `${e.type}-${i}`}>
                      <TableCell><Badge variant="warning">{e.type}</Badge></TableCell>
                      <TableCell className="font-medium">
                        {e.orderId ? <Link to={`/orders/${e.orderId}`} className="text-brand-700 hover:text-brand-800">{e.orderNumber || e.orderId}</Link> : (e.orderNumber || '—')}
                      </TableCell>
                      <TableCell className="text-end">{formatMoney(e.expected, 'MAD', locale)}</TableCell>
                      <TableCell className="text-end">{formatMoney(e.settled, 'MAD', locale)}</TableCell>
                      <TableCell className="max-w-64">{e.reason || '—'}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Carrier payouts */}
      <Card>
        <CardHeader>
          <CardTitle>{t('reconciliation.payouts')}</CardTitle>
          <CardDescription>{t('reconciliation.payoutsHint')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {canCreatePayout ? (
            <div className="flex justify-end">
              <Button size="lg" onClick={() => setPayoutModalOpen(true)}>{t('reconciliation.createPayout')}</Button>
            </div>
          ) : null}
          {payoutsQuery.isPending ? (
            <Spinner label={t('common.loading')} />
          ) : payoutsQuery.isError ? (
            <EmptyState icon={Scale} title={t('finance.loadErrorTitle')} description={apiErrorMessage(payoutsQuery.error, t('errors.serverError'))} />
          ) : payouts.length === 0 ? (
            <EmptyState
              icon={Scale}
              title={t('reconciliation.noPayouts')}
              description={t('reconciliation.noPayoutsHint')}
              action={canCreatePayout ? <Button size="lg" onClick={() => setPayoutModalOpen(true)} aria-label={t('reconciliation.createPayoutEmptyLabel')}>{t('reconciliation.createPayout')}</Button> : undefined}
            />
          ) : (
            <>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('reconciliation.reference')}</TableHead>
                      <TableHead>{t('reconciliation.carrier')}</TableHead>
                      <TableHead>{t('reconciliation.payoutDate')}</TableHead>
                      <TableHead className="text-end">{t('reconciliation.totalAmount')}</TableHead>
                      <TableHead>{t('reconciliation.payoutStatus')}</TableHead>
                      <TableHead><span className="sr-only">{t('common.details')}</span></TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {payouts.map((p) => (
                      <PayoutRow key={p.id} payout={p} carriers={carriers} canDispute={canDispute} />
                    ))}
                  </TableBody>
                </Table>
              </div>
              <Pagination meta={payoutsMeta} onPageChange={setPayoutPage} t={t} />
            </>
          )}
        </CardContent>
      </Card>

      <PayoutModal
        open={payoutModalOpen}
        onClose={() => setPayoutModalOpen(false)}
        carriers={carriers}
        unsettledOrders={unsettledOrders}
        onSaved={() => setPayoutModalOpen(false)}
      />

      <p className="text-sm">
        <Link to="/finance" className="font-medium text-brand-700 hover:text-brand-800">
          {t('reconciliation.openFinance')}
        </Link>
      </p>
    </div>
  )
}

export default Reconciliation
