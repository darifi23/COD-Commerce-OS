import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { AlertTriangle, Package, RefreshCw, Truck, XCircle } from 'lucide-react'
import { useWorkspace } from '../contexts/WorkspaceContext'
import { useLanguage } from '../i18n/LanguageContext'
import { shipmentService } from '../services/shipments'
import { financeService } from '../services/finance'
import { orderService } from '../services/orders'
import { canManageOrders, isAtLeast } from '../lib/permissions'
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
import { apiErrorMessage, formatDate, formatDateTime, formatMoney } from '../lib/utils'
import { useListParams } from '../hooks/useListParams'
import { useDebouncedValue } from '../hooks/useDebouncedValue'
import { dateRangeError } from '../lib/dates'

// Shipping (Phase 4, task 4.8) — docs/API_DOCUMENTATION.md §9.1.
// Sendit (first live carrier, chosen 2026-12-10): the detail modal
// shows a Sendit block (delivery code, status, label, destination
// city, rate as reported by Sendit for that parcel — never a fixed
// tariff) for shipments whose carrier row has code 'sendit', and the
// create form warns about Sendit's 5,000 MAD per-parcel COD cap when
// Sendit is the chosen carrier. The district row and the test-parcel
// badge render from the serialized shipment (publicShipment exposes
// senditDistrictName / isTest). OPEN GAP (QA 2026-12-10): the backend
// routes exist — GET /carriers/sendit/districts, GET
// /carriers/sendit/rates, POST /carriers/sendit/test-parcel — but this
// page does not call them yet, so the create form has no district
// picker and a Sendit parcel cannot be given a district from the UI
// (POST /shipments accepts districtId/districtName, but the form
// never sends one). Until the picker lands, Sendit parcels can only
// be created via the API with an explicit district.
// Every row, status and tracking event comes from the backend; the
// tracking timeline is GET /shipments/:id `events`. Create posts
// { orderId, carrierId? } and moves the order ready_to_ship → shipped
// (no carrier chosen → the server uses the mock carrier); cancel posts
// { reason } and only returns the order to ready_to_ship if the carrier
// confirms; sync pulls the latest carrier state. Search, status,
// carrier and date filters all run server-side. GET /carriers already
// exists (Phase 3).

function shipmentList(data) {
  if (!data) return []
  if (Array.isArray(data)) return data
  if (Array.isArray(data.shipments)) return data.shipments
  return []
}

// Defensive label: unknown future statuses fall back to the raw
// status string instead of a missing-key path.
function ShipmentStatusBadge({ status }) {
  const { t } = useLanguage()
  if (!status) return '—'
  const key = `shipping.statuses.${status}`
  const label = t(key)
  const text = label === key ? status : label
  const variant =
    status === 'delivered'
      ? 'success'
      : status === 'cancelled' || status === 'returned' || status === 'failed' || status === 'delivery_problem'
        ? 'danger'
        : status === 'in_transit' || status === 'out_for_delivery' || status === 'picked_up'
          ? 'info'
          : status === 'created'
            ? 'warning'
            : 'default'
  return <Badge variant={variant}>{text}</Badge>
}

// Sendit caps COD at 5,000 MAD per parcel (Sendit research
// 2026-12-10). Integer centimes, like all money in this app.
export const SENDIT_MAX_COD_MINOR = 500000

function ShipmentDetailModal({ shipment, senditCarrierIds, onClose }) {
  const { t, locale } = useLanguage()
  const queryClient = useQueryClient()
  const { role } = useWorkspace()
  const [cancelOpen, setCancelOpen] = useState(false)
  const [cancelReason, setCancelReason] = useState('')
  const [actionError, setActionError] = useState('')
  const [actionNotice, setActionNotice] = useState('')

  // Cancel is Manager+ (§9.1); sync is Operator+.
  const canCancel = isAtLeast(role, 'manager')
  const canSync = canManageOrders(role)

  const detailQuery = useQuery({
    queryKey: ['shipment', shipment.id],
    queryFn: () => shipmentService.get(shipment.id),
    retry: false,
    staleTime: 30 * 1000,
  })
  const detail = detailQuery.data?.shipment ?? detailQuery.data ?? shipment
  const events = detailQuery.data?.events ?? detail?.events ?? []
  // A shipment is a Sendit shipment when its carrierId is a carrier
  // row with code 'sendit' (GET /carriers) — never by guessing from
  // a tracking-number prefix or a display name.
  const isSendit = Boolean(senditCarrierIds?.has(detail.carrierId))

  const sync = useMutation({
    mutationFn: () => shipmentService.sync(shipment.id),
    onSuccess: () => {
      setActionNotice(t('shipping.syncDone'))
      setActionError('')
      queryClient.invalidateQueries({ queryKey: ['shipment', shipment.id] })
      queryClient.invalidateQueries({ queryKey: ['shipments'] })
    },
    onError: (err) => {
      setActionError(apiErrorMessage(err, t('errors.serverError')))
      setActionNotice('')
    },
  })

  const cancel = useMutation({
    mutationFn: () => shipmentService.cancel(shipment.id, { reason: cancelReason.trim() }),
    onSuccess: () => {
      setActionNotice(t('shipping.shipmentCancelled'))
      setActionError('')
      setCancelOpen(false)
      queryClient.invalidateQueries({ queryKey: ['shipment', shipment.id] })
      queryClient.invalidateQueries({ queryKey: ['shipments'] })
    },
    onError: (err) => setActionError(apiErrorMessage(err, t('errors.serverError'))),
  })

  return (
    <Modal
      open
      onClose={onClose}
      title={t('shipping.detailTitle', { tracking: detail.trackingNumber || detail.id })}
      description={t('shipping.detailHint')}
      className="max-w-2xl"
    >
      <div className="space-y-4">
        {detailQuery.isPending ? (
          <Spinner label={t('common.loading')} />
        ) : detailQuery.isError ? (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">
            {apiErrorMessage(detailQuery.error, t('errors.serverError'))}
          </p>
        ) : (
          <>
            <dl className="grid gap-2 text-sm sm:grid-cols-2">
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400">{t('shipping.order')}</dt>
                <dd className="font-medium">
                  {detail.orderId ? (
                    <Link to={`/orders/${detail.orderId}`} className="text-brand-700 hover:text-brand-800">
                      {detail.orderNumber || detail.orderId}
                    </Link>
                  ) : (detail.orderNumber || '—')}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400">{t('shipping.carrier')}</dt>
                <dd className="font-medium">{detail.carrierName || detail.carrierId || '—'}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400">{t('shipping.status')}</dt>
                <dd><ShipmentStatusBadge status={detail.status} /></dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400">{t('shipping.codAmount')}</dt>
                <dd className="font-medium">{formatMoney(detail.codAmountMinor, 'MAD', locale)}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400">{t('shipping.createdAt')}</dt>
                <dd>{detail.createdAt ? formatDateTime(detail.createdAt, { locale }) : '—'}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400">{t('shipping.updatedAt')}</dt>
                <dd>{detail.updatedAt ? formatDateTime(detail.updatedAt, { locale }) : '—'}</dd>
              </div>
            </dl>
            {isSendit ? (
              <div className="space-y-2 rounded-lg border border-slate-200 p-3 dark:border-ink-700">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{t('shipping.sendit.title')}</h3>
                  {detail.isTest === true ? (
                    <Badge variant="warning">{t('shipping.sendit.testParcel')}</Badge>
                  ) : null}
                </div>
                <dl className="space-y-1 text-sm">
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-500 dark:text-slate-400">{t('shipping.sendit.deliveryCode')}</dt>
                    <dd className="font-mono font-medium text-slate-700 dark:text-slate-200">{detail.trackingNumber || '—'}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-500 dark:text-slate-400">{t('shipping.status')}</dt>
                    <dd><ShipmentStatusBadge status={detail.status} /></dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-500 dark:text-slate-400">{t('shipping.sendit.destinationCity')}</dt>
                    <dd className="font-medium text-slate-700 dark:text-slate-200">
                      {detail.recipientSnapshot?.city || t('common.notAvailable')}
                    </dd>
                  </div>
                  {detail.senditDistrictName || detail.senditDistrictId ? (
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-500 dark:text-slate-400">{t('shipping.sendit.district')}</dt>
                      <dd className="font-medium text-slate-700 dark:text-slate-200">
                        {detail.senditDistrictName || detail.senditDistrictId}
                      </dd>
                    </div>
                  ) : null}
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-500 dark:text-slate-400">{t('shipping.sendit.rate')}</dt>
                    <dd className="font-medium text-slate-700 dark:text-slate-200">
                      {formatMoney(detail.shippingCostMinor ?? 0, 'MAD', locale)}
                    </dd>
                  </div>
                </dl>
                <p className="text-sm text-slate-500 dark:text-slate-400">{t('shipping.sendit.rateHint')}</p>
                {detail.labelUrl ? (
                  <p>
                    <a href={detail.labelUrl} target="_blank" rel="noreferrer" className="font-medium text-brand-700 hover:text-brand-800">
                      {t('shipping.viewLabel')}
                    </a>
                  </p>
                ) : null}
              </div>
            ) : null}
            {!isSendit && detail.labelUrl ? (
              <p>
                <a href={detail.labelUrl} target="_blank" rel="noreferrer" className="font-medium text-brand-700 hover:text-brand-800">
                  {t('shipping.viewLabel')}
                </a>
              </p>
            ) : null}

            <div>
              <h3 className="mb-2 text-sm font-semibold text-slate-900 dark:text-slate-100">{t('shipping.trackingTimeline')}</h3>
              {events.length === 0 ? (
                <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-500 dark:bg-ink-800 dark:text-slate-400">
                  {t('shipping.noEventsHint')}
                </p>
              ) : (
                <ol className="space-y-3 border-s-2 border-slate-200 ps-4 dark:border-ink-700">
                  {events.map((event, i) => (
                    <li key={event.id || `${event.at || ''}-${i}`} className="relative">
                      <span className="absolute -start-[21px] top-1 h-3 w-3 rounded-full border-2 border-white bg-brand-500 dark:border-ink-850" aria-hidden="true" />
                      <p className="text-sm font-medium text-slate-800 dark:text-slate-100">
                        {event.status ? t(`enumLabels.shipmentStatuses.${event.status}`) : t('common.notAvailable')}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {event.at ? formatDateTime(event.at, { locale }) : ''}
                        {event.label && event.label !== event.status ? ` · ${event.label}` : ''}
                      </p>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </>
        )}

        {actionNotice ? (
          <p role="status" className="rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">
            {actionNotice}
          </p>
        ) : null}
        {actionError ? (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">
            {actionError}
          </p>
        ) : null}

        {cancelOpen ? (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (!cancelReason.trim()) {
                setActionError(t('validation.required'))
                return
              }
              cancel.mutate()
            }}
            className="space-y-3 rounded-lg border border-slate-200 p-3 dark:border-ink-700"
          >
            <FormField label={t('shipping.cancelReason')} htmlFor="cancel-reason" required>
              <Input
                id="cancel-reason"
                placeholder={t('shipping.cancelReasonPlaceholder')}
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
              />
            </FormField>
            <p className="text-sm text-slate-500 dark:text-slate-400">{t('shipping.cancelConfirmHint')}</p>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" size="sm" onClick={() => setCancelOpen(false)}>{t('common.cancel')}</Button>
              <Button type="submit" variant="destructive" size="sm" disabled={cancel.isPending}>
                {cancel.isPending ? <Spinner label={t('common.loading')} /> : t('shipping.cancelShipment')}
              </Button>
            </div>
          </form>
        ) : null}

        <div className="flex flex-wrap justify-end gap-2">
          {canSync && detail.status !== 'cancelled' && detail.status !== 'delivered' ? (
            <Button variant="outline" size="sm" disabled={sync.isPending} onClick={() => sync.mutate()}>
              <RefreshCw className="me-1 h-4 w-4" aria-hidden="true" />
              {sync.isPending ? t('shipping.syncing') : t('shipping.syncShipment')}
            </Button>
          ) : null}
          {canCancel && detail.status !== 'cancelled' && detail.status !== 'delivered' && !cancelOpen ? (
            <Button variant="outline" size="sm" onClick={() => setCancelOpen(true)}>
              <XCircle className="me-1 h-4 w-4" aria-hidden="true" />
              {t('shipping.cancelShipment')}
            </Button>
          ) : null}
          <Button variant="secondary" size="sm" onClick={onClose}>{t('common.close')}</Button>
        </div>
      </div>
    </Modal>
  )
}

function CreateShipmentModal({ open, onClose }) {
  const { t, locale } = useLanguage()
  const queryClient = useQueryClient()
  const [orderId, setOrderId] = useState('')
  const [carrierId, setCarrierId] = useState('')
  const [formError, setFormError] = useState('')

  // Only orders ready to ship can get a shipment (§9.1: the create
  // moves ready_to_ship → shipped). The carrier is optional: with no
  // carrier chosen the server uses the mock carrier (auto-created).
  // Only carriers with a real carrierId are offered — a /carriers
  // entry known only by name has carrierId null and id `name:<name>`,
  // which must never be sent.
  const ordersQuery = useQuery({
    queryKey: ['shipments-ready-orders'],
    queryFn: () => orderService.list({ page: 1, limit: 100, status: 'ready_to_ship', sort: '-createdAt' }),
    enabled: open,
    retry: false,
    staleTime: 30 * 1000,
  })
  const readyOrders = ordersQuery.data?.data ?? []

  const carriersQuery = useQuery({
    queryKey: ['carriers'],
    queryFn: () => financeService.listCarriers(),
    enabled: open,
    retry: false,
    staleTime: 5 * 60 * 1000,
  })
  const carriersFromApi = carriersQuery.data?.data?.carriers ?? (Array.isArray(carriersQuery.data?.data) ? carriersQuery.data.data : [])
  const shippableCarriers = carriersFromApi.filter((c) => c.carrierId)

  // Sendit is offered only once a Sendit carrier row exists
  // (GET /carriers, code 'sendit'); the COD cap note below shows
  // only for that carrier, and only from the selected order's real
  // COD — never a hardcoded tariff.
  const selectedCarrier = shippableCarriers.find((c) => c.carrierId === carrierId)
  const isSenditCarrier = selectedCarrier?.code === 'sendit'
  const selectedOrder = readyOrders.find((o) => o.id === orderId)
  const selectedCodMinor = selectedOrder?.codAmountMinor ?? selectedOrder?.totalMinor ?? 0
  const codOverCap = isSenditCarrier && selectedCodMinor > SENDIT_MAX_COD_MINOR

  const create = useMutation({
    mutationFn: () => shipmentService.create({ orderId, carrierId }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['shipments'] })
      queryClient.invalidateQueries({ queryKey: ['orders'] })
      onClose()
    },
    onError: (err) => setFormError(apiErrorMessage(err, t('errors.serverError'))),
  })

  const handleSubmit = (e) => {
    e.preventDefault()
    setFormError('')
    if (!orderId) {
      setFormError(t('validation.required'))
      return
    }
    create.mutate()
  }

  return (
    <Modal open={open} onClose={onClose} title={t('shipping.createShipment')} description={t('shipping.createShipmentHint')}>
      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        {formError ? (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">
            {formError}
          </p>
        ) : null}
        <FormField label={t('shipping.selectOrder')} htmlFor="create-order" required>
          <Select id="create-order" value={orderId} onChange={(e) => setOrderId(e.target.value)}>
            <option value="">{t('shipping.selectOrderPlaceholder')}</option>
            {readyOrders.map((o) => (
              <option key={o.id} value={o.id}>
                {o.orderNumber || o.id} — {formatMoney(o.codAmountMinor ?? o.totalMinor, 'MAD', locale)}
              </option>
            ))}
          </Select>
        </FormField>
        {ordersQuery.isPending ? (
          <Spinner label={t('common.loading')} />
        ) : readyOrders.length === 0 ? (
          <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-500 dark:bg-ink-800 dark:text-slate-400">
            {t('shipping.noReadyOrders')}
          </p>
        ) : null}
        <FormField label={t('shipping.selectCarrier')} htmlFor="create-carrier">
          <Select id="create-carrier" value={carrierId} onChange={(e) => setCarrierId(e.target.value)}>
            <option value="">{t('shipping.selectCarrierPlaceholder')}</option>
            {shippableCarriers.map((c) => (
              <option key={c.carrierId} value={c.carrierId}>{c.name || c.carrierName || c.carrierId}</option>
            ))}
          </Select>
        </FormField>
        {carriersQuery.isPending ? (
          <Spinner label={t('common.loading')} />
        ) : shippableCarriers.length === 0 ? (
          <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-500 dark:bg-ink-800 dark:text-slate-400">
            {t('shipping.noCarriersHint')}
          </p>
        ) : null}
        {isSenditCarrier ? (
          <p
            role={codOverCap ? 'alert' : undefined}
            className={
              codOverCap
                ? 'rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300'
                : 'rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-500 dark:bg-ink-800 dark:text-slate-400'
            }
          >
            {codOverCap ? t('shipping.sendit.codCapExceeded') : t('shipping.sendit.codCapNote')}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" disabled={create.isPending || !orderId}>
            {create.isPending ? <Spinner label={t('common.loading')} /> : t('common.create')}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

export function Shipping() {
  const { currentWorkspaceId, role } = useWorkspace()
  const { t, locale } = useLanguage()
  // UX-03: list state in the URL. UX-04: search debounced before the query key.
  const [params, setParams] = useListParams({ page: '1', carrier: 'all', status: 'all', startDate: '', endDate: '', search: '' })
  const page = Number(params.page) || 1
  const carrierId = params.carrier
  const status = params.status
  const startDate = params.startDate
  const endDate = params.endDate
  const search = params.search
  const debouncedSearch = useDebouncedValue(search)
  const rangeError = dateRangeError(startDate, endDate)
  const [detailShipment, setDetailShipment] = useState(null)
  const [createOpen, setCreateOpen] = useState(false)

  // Create shipment is Operator+ (§9.1); the list itself is Member.
  const canCreate = canManageOrders(role)

  const shipmentsQuery = useQuery({
    queryKey: ['shipments', currentWorkspaceId, page, carrierId, status, startDate, endDate, debouncedSearch],
    queryFn: () =>
      shipmentService.list({
        page,
        limit: 20,
        status: status === 'all' ? undefined : status,
        carrierId: carrierId === 'all' ? undefined : carrierId,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        search: debouncedSearch.trim() || undefined,
      }),
    enabled: Boolean(currentWorkspaceId),
    retry: false,
    staleTime: 30 * 1000,
  })
  const shipments = shipmentList(shipmentsQuery.data?.data)
  const meta = shipmentsQuery.data?.meta

  const carriersQuery = useQuery({
    queryKey: ['carriers', currentWorkspaceId],
    queryFn: () => financeService.listCarriers(),
    enabled: Boolean(currentWorkspaceId),
    retry: false,
    staleTime: 5 * 60 * 1000,
  })
  const carriers = carriersQuery.data?.data?.carriers ?? (Array.isArray(carriersQuery.data?.data) ? carriersQuery.data.data : [])
  // The carrier filter only offers carriers with a real carrierId — a
  // name-only entry's id (`name:<name>`) is not a valid carrierId and
  // the server would reject it.
  const filterCarriers = carriers.filter((c) => c.carrierId)
  // Sendit shipments are recognised by carrierId (carrier rows with
  // code 'sendit' from GET /carriers) and get a dedicated block in
  // the detail modal: delivery code, status, label, destination city
  // and the rate Sendit reported for the parcel.
  const senditCarrierIds = useMemo(
    () => new Set(filterCarriers.filter((c) => c.code === 'sendit').map((c) => c.carrierId)),
    [filterCarriers],
  )

  // Search runs server-side (§9.1 ?search); the list re-fetches as the
  // query changes, so every page — not just the loaded one — is searched.
  const visibleShipments = shipments

  // A 404 here means the route is missing, not "no shipments".
  const backendPending = shipmentsQuery.isError && shipmentsQuery.error?.status === 404

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="page-title">{t('shipping.title')}</h1>
          <p className="page-subtitle">{t('shipping.subtitle')}</p>
        </div>
        {canCreate && !backendPending ? (
          <Button onClick={() => setCreateOpen(true)}>{t('shipping.createShipment')}</Button>
        ) : null}
      </div>

      <Card>
        <CardContent className="grid gap-3 pt-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          <FormField label={t('common.search')} htmlFor="ship-search">
            <Input
              id="ship-search"
              type="search"
              placeholder={t('shipping.searchPlaceholder')}
              value={search}
              onChange={(e) => setParams({ search: e.target.value })}
            />
          </FormField>
          <FormField label={t('shipping.carrier')} htmlFor="ship-carrier">
            <Select id="ship-carrier" value={carrierId} onChange={(e) => setParams({ carrier: e.target.value })}>
              <option value="all">{t('common.all')}</option>
              {filterCarriers.map((c) => (
                <option key={c.carrierId} value={c.carrierId}>{c.name || c.carrierName || c.carrierId}</option>
              ))}
            </Select>
          </FormField>
          <FormField label={t('shipping.status')} htmlFor="ship-status">
            <Select id="ship-status" value={status} onChange={(e) => setParams({ status: e.target.value })}>
              <option value="all">{t('common.all')}</option>
              {['created', 'picked_up', 'in_transit', 'out_for_delivery', 'delivered', 'delivery_problem', 'returned', 'cancelled'].map((s) => {
                const key = `shipping.statuses.${s}`
                const label = t(key)
                return <option key={s} value={s}>{label === key ? s : label}</option>
              })}
            </Select>
          </FormField>
          <FormField label={t('finance.startDate')} htmlFor="ship-start">
            <Input id="ship-start" type="date" value={startDate} max={endDate || undefined} onChange={(e) => setParams({ startDate: e.target.value })} />
          </FormField>
          <FormField label={t('finance.endDate')} htmlFor="ship-end">
            <Input id="ship-end" type="date" value={endDate} min={startDate || undefined} onChange={(e) => setParams({ endDate: e.target.value })} />
          </FormField>
          {rangeError ? (
            <p role="alert" className="text-xs text-red-600 dark:text-red-400">{t(rangeError)}</p>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('shipping.shipments')}</CardTitle>
          <CardDescription>{t('shipping.shipmentsHint')}</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {shipmentsQuery.isPending ? (
            <div className="p-4"><Spinner label={t('common.loading')} /></div>
          ) : backendPending ? (
            <EmptyState
              icon={Truck}
              title={t('shipping.backendPendingTitle')}
              description={t('shipping.backendPendingHint')}
              action={<Button onClick={() => shipmentsQuery.refetch()}>{t('common.retry')}</Button>}
            />
          ) : shipmentsQuery.isError ? (
            <EmptyState
              icon={AlertTriangle}
              title={t('shipping.loadErrorTitle')}
              description={apiErrorMessage(shipmentsQuery.error, t('errors.serverError'))}
              action={<Button onClick={() => shipmentsQuery.refetch()}>{t('common.retry')}</Button>}
            />
          ) : visibleShipments.length === 0 ? (
            <EmptyState
              icon={Package}
              title={t('shipping.noShipments')}
              description={t('shipping.noShipmentsHint')}
              action={canCreate ? <Button onClick={() => setCreateOpen(true)} aria-label={t('shipping.createShipmentEmptyLabel')}>{t('shipping.createShipment')}</Button> : undefined}
            />
          ) : (
            <>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('shipping.order')}</TableHead>
                      <TableHead>{t('shipping.carrier')}</TableHead>
                      <TableHead>{t('shipping.trackingNumber')}</TableHead>
                      <TableHead>{t('shipping.status')}</TableHead>
                      <TableHead className="text-end">{t('shipping.codAmount')}</TableHead>
                      <TableHead>{t('shipping.createdAt')}</TableHead>
                      <TableHead>{t('shipping.updatedAt')}</TableHead>
                      <TableHead><span className="sr-only">{t('common.details')}</span></TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {visibleShipments.map((s) => (
                      <TableRow key={s.id}>
                        <TableCell className="font-medium">
                          {s.orderId ? (
                            <Link to={`/orders/${s.orderId}`} className="text-brand-700 hover:text-brand-800">
                              {s.orderNumber || s.orderId}
                            </Link>
                          ) : (s.orderNumber || '—')}
                        </TableCell>
                        <TableCell>{s.carrierName || s.carrierId || '—'}</TableCell>
                        <TableCell className="font-mono text-sm">{s.trackingNumber || '—'}</TableCell>
                        <TableCell><ShipmentStatusBadge status={s.status} /></TableCell>
                        <TableCell className="text-end">{formatMoney(s.codAmountMinor, 'MAD', locale)}</TableCell>
                        <TableCell>{formatDate(s.createdAt, { locale })}</TableCell>
                        <TableCell>{formatDate(s.updatedAt, { locale })}</TableCell>
                        <TableCell>
                          <Button variant="outline" size="sm" onClick={() => setDetailShipment(s)}>
                            {t('common.details')}
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <Pagination meta={meta} onPageChange={(p) => setParams({ page: String(p) })} t={t} />
            </>
          )}
        </CardContent>
      </Card>

      {detailShipment ? (
        <ShipmentDetailModal shipment={detailShipment} senditCarrierIds={senditCarrierIds} onClose={() => setDetailShipment(null)} />
      ) : null}
      {createOpen ? <CreateShipmentModal open={createOpen} onClose={() => setCreateOpen(false)} /> : null}
    </div>
  )
}

export default Shipping
