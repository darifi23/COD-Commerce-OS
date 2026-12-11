import { useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  Check,
  Copy,
  FlaskConical,
  Megaphone,
  MessageCircle,
  PlugZap,
  RefreshCw,
  ScrollText,
  ShieldCheck,
  ShoppingBag,
  Truck,
  Unplug,
} from 'lucide-react'
import { useWorkspace } from '../contexts/WorkspaceContext'
import { useLanguage } from '../i18n/LanguageContext'
import { PROVIDER_CATALOG, integrationService } from '../services/integrations'
import { jobService } from '../services/jobs'
import { isAtLeast } from '../lib/permissions'
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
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
import { apiErrorMessage, formatDateTime, localizedServerText } from '../lib/utils'
import { useListParams } from '../hooks/useListParams'

// Integrations (Phase 4, task 4.8) — docs/API_DOCUMENTATION.md §12.2.
// Provider cards show status ONLY from GET /integrations — never a
// hardcoded "connected". Connect runs the backend health check
// (POST /:provider/connect) and a failed check leaves the integration
// unconnected; disconnect deletes credentials server-side. Logs come
// from GET /integrations/:provider/logs; sync enqueues an
// `integration.sync` job (POST /:provider/sync → 202 { job }); the Jobs
// panel lists GET /jobs. Meta Conversions API is prepared only
// (webhook returns 501) and is never offered a connect button. An
// integration served by the mock adapter is labelled "Test / Mock"
// from its `adapter` field, whatever the provider. Sendit
// (`carrier:sendit`) is the first live carrier: its card carries a
// "First live carrier" badge, keys go through the generic connect
// modal (secret key as a password input, never displayed back), and
// a dedicated section below the grid shows the webhook URL to
// register in Sendit, the saved pickup city/district, and the
// test-parcel toggle (PATCH /integrations/:id config.testMode).
// Until Sendit reports `connected`, the section says plainly that
// live end-to-end is blocked on a Sendit merchant account + keys.

const PROVIDER_ICONS = {
  whatsapp: MessageCircle,
  mockCarrier: Truck,
  sendit: Truck,
  youcan: ShoppingBag,
  shopify: ShoppingBag,
  metaCapi: Megaphone,
}

function integrationList(data) {
  if (!data) return []
  if (Array.isArray(data)) return data
  if (Array.isArray(data.integrations)) return data.integrations
  return []
}

function logList(data) {
  if (!data) return []
  if (Array.isArray(data)) return data
  if (Array.isArray(data.logs)) return data.logs
  return []
}

// Defensive label: the implemented statuses are not_connected /
// pending_verification / connected / error (§16); the Phase 0 draft's
// not_configured / mock are accepted defensively. Unknown future values
// fall back to the raw status string instead of crashing or inventing
// a label. A `mock` status is never treated as connected — mock-ness
// is the `adapter` field, shown as a badge, not a status.
function IntegrationStatusBadge({ status }) {
  const { t } = useLanguage()
  const key = `integrations.statuses.${status}`
  const label = t(key)
  const text = label === key ? status || '—' : label
  const variant =
    status === 'connected'
      ? 'success'
      : status === 'error'
        ? 'danger'
        : status === 'mock'
          ? 'info'
          : status === 'pending_verification'
            ? 'warning'
            : 'default'
  return <Badge variant={variant} className="shrink-0 whitespace-nowrap">{text}</Badge>
}

function ConnectModal({ provider, onClose, onConnected }) {
  const { t } = useLanguage()
  const queryClient = useQueryClient()
  const [values, setValues] = useState({})
  const [formError, setFormError] = useState('')
  const [health, setHealth] = useState(null)

  const connect = useMutation({
    mutationFn: (config) => integrationService.connect(provider.provider, config),
    onSuccess: (data) => {
      setHealth(data?.health ?? { status: 'connected' })
      queryClient.invalidateQueries({ queryKey: ['integrations'] })
      onConnected()
    },
    onError: (err) => {
      setFormError(apiErrorMessage(err, t('errors.serverError')))
      setHealth(null)
    },
  })

  const setValue = (name, value) => setValues((prev) => ({ ...prev, [name]: value }))

  const handleSubmit = (e) => {
    e.preventDefault()
    setFormError('')
    const missing = provider.fields.filter((f) => f.required && !String(values[f.name] || '').trim())
    if (missing.length > 0) {
      setFormError(t('validation.required'))
      return
    }
    const config = {}
    for (const f of provider.fields) {
      const v = String(values[f.name] || '').trim()
      if (v) config[f.name] = v
    }
    connect.mutate(config)
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={t('integrations.connectTitle', { provider: t(`integrations.providers.${provider.key}.name`) })}
      description={t('integrations.connectHint')}
    >
      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        {formError ? (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">
            {formError}
          </p>
        ) : null}
        {health ? (
          <p role="status" className="rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">
            {t('integrations.healthOk')}
          </p>
        ) : null}
        {provider.fields.length === 0 ? (
          <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-500 dark:bg-ink-800 dark:text-slate-400">
            {t('integrations.noCredentialsNeeded')}
          </p>
        ) : (
          provider.fields.map((field) => {
            // A provider may override a generic field label/placeholder
            // (e.g. Sendit labels its `secretKey` wire field "Secret key"
            // — the name Sendit's dashboard uses). Falls back to the
            // generic `integrations.fields.*` label.
            const labelKey = `integrations.fields.${field.name}`
            const label = t(labelKey)
            const providerLabelKey = `integrations.providers.${provider.key}.fields.${field.name}`
            const providerLabel = t(providerLabelKey)
            const fieldLabel =
              providerLabel !== providerLabelKey
                ? providerLabel
                : label === labelKey
                  ? field.name
                  : label
            const placeholderKey = `integrations.placeholders.${field.name}`
            const placeholder = t(placeholderKey)
            const providerPlaceholderKey = `integrations.providers.${provider.key}.placeholders.${field.name}`
            const providerPlaceholder = t(providerPlaceholderKey)
            const fieldPlaceholder =
              providerPlaceholder !== providerPlaceholderKey
                ? providerPlaceholder
                : placeholder === placeholderKey
                  ? ''
                  : placeholder
            return (
              <FormField
                key={field.name}
                label={fieldLabel}
                htmlFor={`connect-${field.name}`}
                required={field.required}
              >
                <Input
                  id={`connect-${field.name}`}
                  type={field.type === 'secret' ? 'password' : 'text'}
                  autoComplete="off"
                  placeholder={fieldPlaceholder}
                  value={values[field.name] || ''}
                  onChange={(e) => setValue(field.name, e.target.value)}
                />
              </FormField>
            )
          })
        )}
        <p className="flex items-start gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-500 dark:bg-ink-800 dark:text-slate-400">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          {t('integrations.credentialsEncryptedHint')}
        </p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" disabled={connect.isPending}>
            {connect.isPending ? <Spinner label={t('common.loading')} /> : t('integrations.connect')}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

function DisconnectModal({ provider, integration, onClose }) {
  const { t } = useLanguage()
  const queryClient = useQueryClient()
  const [formError, setFormError] = useState('')

  const disconnect = useMutation({
    mutationFn: () => integrationService.disconnect(provider.provider),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['integrations'] })
      onClose()
    },
    onError: (err) => setFormError(apiErrorMessage(err, t('errors.serverError'))),
  })

  return (
    <Modal
      open
      onClose={onClose}
      title={t('integrations.disconnectConfirmTitle', { provider: t(`integrations.providers.${provider.key}.name`) })}
      description={t('integrations.disconnectConfirmHint')}
    >
      <div className="space-y-4">
        {formError ? (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">
            {formError}
          </p>
        ) : null}
        {integration?.lastError ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {t('integrations.lastError')}: {localizedServerText(integration.lastError)}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="destructive" disabled={disconnect.isPending} onClick={() => disconnect.mutate()}>
            {disconnect.isPending ? <Spinner label={t('common.loading')} /> : t('integrations.disconnect')}
          </Button>
        </div>
      </div>
    </Modal>
  )
}

// Sendit configuration section — the first live carrier.
// Keys are entered in the generic Connect modal (public key + secret
// key as password inputs, never displayed back); this section shows
// only what the server returns: status, the non-secret pickup
// city/district from `integration.config`, and the webhook URL the
// merchant registers in Sendit (API → Webhook integration). The
// test-parcel toggle PATCHes `config.testMode` on the integration —
// config merges server-side, so keys are never re-entered. The
// toggle is Owner/Admin in the UI, but that is display-only: the
// backend re-checks INTEGRATION_MANAGE on every call. Nothing here
// claims Sendit is live: while the integration is not `connected`
// the section says plainly that live end-to-end is blocked until a
// Sendit merchant account + keys exist.
function SenditConfigSection({ integration, canManage, onConnect }) {
  const { t } = useLanguage()
  const queryClient = useQueryClient()
  const urlRef = useRef(null)
  const [copied, setCopied] = useState(false)
  const [copyError, setCopyError] = useState('')
  const [testModeError, setTestModeError] = useState('')
  const [testModeNotice, setTestModeNotice] = useState('')

  const isConnected = integration?.status === 'connected'
  const config = integration?.config ?? {}
  const testMode = config.testMode === true
  // The tokenised webhook URL from the server (GET
  // /carriers/sendit/webhook-url, Owner/Admin) — the URL the merchant
  // registers in Sendit. The bare base URL (carrierWebhookUrl) has no
  // ?token=… and Sendit webhooks sent to it are rejected 401, so it
  // is never shown: while the query is pending, or if it fails, the
  // field stays empty and the error is shown instead.
  const webhookUrlQuery = useQuery({
    queryKey: ['sendit-webhook-url'],
    queryFn: () => integrationService.getSenditWebhookUrl(),
    enabled: isConnected && canManage,
    retry: false,
    staleTime: 5 * 60 * 1000,
  })
  const webhookUrl = webhookUrlQuery.data?.webhookUrl ?? ''
  const webhookUrlError = webhookUrlQuery.isError
    ? apiErrorMessage(webhookUrlQuery.error, t('errors.serverError'))
    : ''

  const testModeMutation = useMutation({
    mutationFn: (next) => integrationService.update(integration.id, { config: { testMode: next } }),
    onSuccess: () => {
      setTestModeNotice(t('integrations.sendit.testModeSaved'))
      setTestModeError('')
      queryClient.invalidateQueries({ queryKey: ['integrations'] })
    },
    onError: (err) => {
      setTestModeError(apiErrorMessage(err, t('errors.serverError')))
      setTestModeNotice('')
    },
  })

  const copyWebhookUrl = async () => {
    setCopyError('')
    try {
      await navigator.clipboard.writeText(webhookUrl)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard API unavailable (e.g. non-secure context) — fall
      // back to selecting the field and copying from it.
      try {
        urlRef.current?.focus()
        urlRef.current?.select()
        if (document.execCommand('copy')) {
          setCopied(true)
          window.setTimeout(() => setCopied(false), 2000)
        } else {
          setCopyError(t('integrations.sendit.copyFailed'))
        }
      } catch {
        setCopyError(t('integrations.sendit.copyFailed'))
      }
    }
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start justify-between gap-3">
          <div>
            <CardTitle>{t('integrations.sendit.title')}</CardTitle>
            <CardDescription>{t('integrations.sendit.description')}</CardDescription>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <Badge variant="success">
              <Truck className="me-1 h-3 w-3" aria-hidden="true" />
              {t('integrations.liveCarrierBadge')}
            </Badge>
            <IntegrationStatusBadge status={integration?.status || 'not_configured'} />
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {!isConnected ? (
          <p className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            {t('integrations.sendit.blockedNote')}
          </p>
        ) : null}
        {integration && !isConnected ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {t('integrations.sendit.notConnectedHint')}
            {integration.lastError ? ` ${t('integrations.lastError')}: ${localizedServerText(integration.lastError)}` : ''}
          </p>
        ) : null}
        {!isConnected && canManage ? (
          <Button size="sm" onClick={onConnect}>{t('integrations.connect')}</Button>
        ) : null}
        {!isConnected && !canManage ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">{t('integrations.sendit.adminOnlyHint')}</p>
        ) : null}

        {isConnected ? (
          <>
            {canManage ? (
            <div>
              <FormField label={t('integrations.sendit.webhookTitle')} htmlFor="sendit-webhook-url">
                <div className="flex gap-2">
                  <Input
                    id="sendit-webhook-url"
                    ref={urlRef}
                    readOnly
                    dir="ltr"
                    value={webhookUrl}
                    onFocus={(e) => e.target.select()}
                    className="min-w-0 flex-1 font-mono text-xs"
                  />
                  <Button type="button" variant="outline" size="sm" onClick={copyWebhookUrl} disabled={!webhookUrl} className="shrink-0">
                    {copied ? <Check className="me-1 h-4 w-4" aria-hidden="true" /> : <Copy className="me-1 h-4 w-4" aria-hidden="true" />}
                    {copied ? t('integrations.sendit.copied') : t('integrations.sendit.copyWebhook')}
                  </Button>
                </div>
              </FormField>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{t('integrations.sendit.webhookHint')}</p>
              {webhookUrlQuery.isPending ? (
                <p role="status" className="mt-2 text-sm text-slate-500 dark:text-slate-400">
                  {t('integrations.checkingHealth')}
                </p>
              ) : null}
              {webhookUrlError ? (
                <p role="alert" className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">
                  {webhookUrlError}
                </p>
              ) : null}
              {copyError ? (
                <p role="alert" className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">
                  {copyError}
                </p>
              ) : null}
            </div>
            ) : (
              <p className="text-sm text-slate-500 dark:text-slate-400">{t('integrations.sendit.adminOnlyHint')}</p>
            )}

            <div>
              <h3 className="mb-2 text-sm font-semibold text-slate-900 dark:text-slate-100">{t('integrations.sendit.pickupTitle')}</h3>
              <dl className="space-y-1 text-sm">
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500 dark:text-slate-400">{t('integrations.sendit.pickupCity')}</dt>
                  <dd className="font-medium text-slate-700 dark:text-slate-200">{config.pickupCity || t('common.notAvailable')}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500 dark:text-slate-400">{t('integrations.sendit.pickupDistrict')}</dt>
                  <dd className="font-medium text-slate-700 dark:text-slate-200">{config.pickupDistrict || t('common.notAvailable')}</dd>
                </div>
              </dl>
            </div>

            <div className="space-y-2 rounded-lg border border-slate-200 p-3 dark:border-ink-700">
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={testMode}
                  disabled={!canManage || testModeMutation.isPending}
                  onChange={(e) => {
                    setTestModeNotice('')
                    setTestModeError('')
                    testModeMutation.mutate(e.target.checked)
                  }}
                  className="h-4 w-4"
                />
                <span className="text-sm font-medium text-slate-900 dark:text-slate-100">{t('integrations.sendit.testModeLabel')}</span>
              </label>
              <p className="text-sm text-slate-500 dark:text-slate-400">{t('integrations.sendit.testModeHint')}</p>
              <p className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                {t('integrations.sendit.testModeWarning')}
              </p>
              {!canManage ? (
                <p className="text-sm text-slate-500 dark:text-slate-400">{t('integrations.sendit.adminOnlyHint')}</p>
              ) : null}
              {testModeNotice ? (
                <p role="status" className="rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">
                  {testModeNotice}
                </p>
              ) : null}
              {testModeError ? (
                <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">
                  {testModeError}
                </p>
              ) : null}
            </div>

            <p className="flex items-start gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-500 dark:bg-ink-800 dark:text-slate-400">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              {t('integrations.credentialsEncryptedHint')}
            </p>
          </>
        ) : null}
      </CardContent>
    </Card>
  )
}

function ProviderCard({ provider, integration, canManage, onConnect, onDisconnect, onToggleLogs, logsOpen }) {
  const { t, locale } = useLanguage()
  const queryClient = useQueryClient()
  const [healthResult, setHealthResult] = useState(null)
  const [healthError, setHealthError] = useState('')
  const [syncResult, setSyncResult] = useState(null)
  const [syncError, setSyncError] = useState('')

  const Icon = PROVIDER_ICONS[provider.key] || PlugZap
  const status = integration?.status
  // Only a health-check-passed `connected` counts as connected. A mock
  // adapter reports `connected` too, but only after its health check —
  // and it is labelled with the Test / Mock badge below.
  const isConnected = status === 'connected'
  // Mock-ness: for carrier integrations it is the `carrierCode` in
  // config, NOT the `adapter` field — the provider-keyed connect
  // (POST /integrations/carrier:<code>/connect) never updates
  // `adapter`, so a Sendit integration keeps `adapter: 'mock'` while
  // its carrierCode is 'sendit'. For non-carrier providers the
  // adapter field is still the marker.
  const isMock =
    integration?.provider === 'carrier'
      ? (integration?.config?.carrierCode || 'mock') === 'mock'
      : integration?.adapter === 'mock'

  const healthCheck = useMutation({
    mutationFn: () => integrationService.health(provider.provider),
    onSuccess: (data) => {
      setHealthResult(data)
      setHealthError('')
      queryClient.invalidateQueries({ queryKey: ['integrations'] })
    },
    onError: (err) => {
      setHealthResult(null)
      setHealthError(apiErrorMessage(err, t('errors.serverError')))
    },
  })

  const sync = useMutation({
    mutationFn: () => integrationService.sync(provider.provider),
    onSuccess: (data) => {
      setSyncResult(data?.job ?? data ?? null)
      setSyncError('')
      queryClient.invalidateQueries({ queryKey: ['jobs'] })
    },
    onError: (err) => {
      setSyncResult(null)
      setSyncError(apiErrorMessage(err, t('errors.serverError')))
    },
  })

  return (
    <Card className="flex h-full flex-col">
      <CardHeader>
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-500/10 dark:text-brand-300">
              <Icon className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <CardTitle className="text-base">{t(`integrations.providers.${provider.key}.name`)}</CardTitle>
              <CardDescription>{t(`integrations.providers.${provider.key}.description`)}</CardDescription>
            </div>
          </div>
          <IntegrationStatusBadge status={status || 'not_configured'} />
        </div>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col space-y-3">
        <div className="flex flex-wrap gap-2">
          {isMock ? (
            <Badge variant="info">
              <FlaskConical className="me-1 h-3 w-3" aria-hidden="true" />
              {t('integrations.testMockBadge')}
            </Badge>
          ) : null}
          {provider.key === 'sendit' ? (
            <Badge variant="success">
              <Truck className="me-1 h-3 w-3" aria-hidden="true" />
              {t('integrations.liveCarrierBadge')}
            </Badge>
          ) : null}
          {!provider.connectable ? (
            <Badge variant="warning">{t('integrations.preparedBadge')}</Badge>
          ) : null}
        </div>

        {provider.connectable ? null : (
          <p className="text-sm text-slate-500 dark:text-slate-400">{t('integrations.notAvailableHint')}</p>
        )}

        <dl className="space-y-1 text-sm">
          <div className="flex justify-between gap-2">
            <dt className="text-slate-500 dark:text-slate-400">{t('integrations.lastSync')}</dt>
            <dd className="font-medium text-slate-700 dark:text-slate-200">
              {integration?.lastSyncAt ? formatDateTime(integration.lastSyncAt, { locale }) : t('integrations.neverSynced')}
            </dd>
          </div>
          {integration?.lastError ? (
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500 dark:text-slate-400">{t('integrations.lastError')}</dt>
              <dd className="max-w-64 truncate text-red-600 dark:text-red-400" title={localizedServerText(integration.lastError)}>
                {localizedServerText(integration.lastError)}
              </dd>
            </div>
          ) : null}
        </dl>

        {healthResult ? (
          <p role="status" className="rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">
            {healthResult.status === 'error' ? t('integrations.healthFailed') : t('integrations.healthOk')}
            {healthResult.detail ? ` — ${healthResult.detail}` : ''}
          </p>
        ) : null}
        {healthError ? (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">
            {healthError}
          </p>
        ) : null}
        {syncResult ? (
          <p role="status" className="rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">
            {t('integrations.syncStarted', { job: syncResult.name || syncResult.id || '' })}
          </p>
        ) : null}
        {syncError ? (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">
            {syncError}
          </p>
        ) : null}

        <div className="mt-auto flex flex-wrap gap-2 pt-3">
          {provider.connectable && canManage && !isConnected ? (
            <Button onClick={onConnect}>{t('integrations.connect')}</Button>
          ) : null}
          {provider.connectable && canManage && isConnected ? (
            <Button variant="outline" onClick={onDisconnect}>
              <Unplug className="me-1 h-4 w-4" aria-hidden="true" />
              {t('integrations.disconnect')}
            </Button>
          ) : null}
          {provider.connectable && isConnected ? (
            <Button variant="outline" disabled={healthCheck.isPending} onClick={() => healthCheck.mutate()}>
              <RefreshCw className="me-1 h-4 w-4" aria-hidden="true" />
              {healthCheck.isPending ? t('integrations.checkingHealth') : t('integrations.healthCheck')}
            </Button>
          ) : null}
          {provider.connectable && canManage && isConnected ? (
            <Button variant="outline" disabled={sync.isPending} onClick={() => sync.mutate()}>
              <RefreshCw className="me-1 h-4 w-4" aria-hidden="true" />
              {sync.isPending ? t('integrations.syncing') : t('integrations.sync')}
            </Button>
          ) : null}
          {provider.connectable ? (
            <Button variant="outline" onClick={onToggleLogs} aria-expanded={logsOpen}>
              <ScrollText className="me-1 h-4 w-4" aria-hidden="true" />
              {logsOpen ? t('integrations.hideLogs') : t('integrations.viewLogs')}
            </Button>
          ) : null}
        </div>
      </CardContent>
    </Card>
  )
}

function LogsPanel({ provider, onClose }) {
  const { t, locale } = useLanguage()
  const [page, setPage] = useState(1)

  const logsQuery = useQuery({
    queryKey: ['integration-logs', provider.provider, page],
    queryFn: () => integrationService.listLogs(provider.provider, { page, limit: 20 }),
    retry: false,
    staleTime: 30 * 1000,
  })
  const logs = logList(logsQuery.data?.data)
  const meta = logsQuery.data?.meta

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start justify-between gap-3">
          <div>
            <CardTitle>{t('integrations.logsTitle', { provider: t(`integrations.providers.${provider.key}.name`) })}</CardTitle>
            <CardDescription>{t('integrations.logsHint')}</CardDescription>
          </div>
          <Button size="sm" variant="outline" onClick={onClose}>{t('common.close')}</Button>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        {logsQuery.isPending ? (
          <div className="p-4"><Spinner label={t('common.loading')} /></div>
        ) : logsQuery.isError ? (
          <EmptyState
            icon={AlertTriangle}
            title={t('integrations.loadErrorTitle')}
            description={apiErrorMessage(logsQuery.error, t('errors.serverError'))}
            action={<Button onClick={() => logsQuery.refetch()}>{t('common.retry')}</Button>}
          />
        ) : logs.length === 0 ? (
          <EmptyState icon={ScrollText} title={t('integrations.noLogs')} description={t('integrations.noLogsHint')} />
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('integrations.logTime')}</TableHead>
                  <TableHead>{t('integrations.logEvent')}</TableHead>
                  <TableHead>{t('integrations.logStatus')}</TableHead>
                  <TableHead>{t('integrations.logMessage')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {logs.map((log, i) => (
                  <TableRow key={log.id || `${log.createdAt || ''}-${i}`}>
                    <TableCell className="whitespace-nowrap text-slate-500 dark:text-slate-400">
                      {log.createdAt ? formatDateTime(log.createdAt, { locale }) : '—'}
                    </TableCell>
                    <TableCell className="font-medium">
                      {log.event || log.type || log.action || '—'}
                    </TableCell>
                    <TableCell>
                      {log.status || log.level ? <Badge variant={String(log.status || log.level).toLowerCase() === 'error' || String(log.status || log.level).toLowerCase() === 'failed' ? 'danger' : 'default'}>{t(`enumLabels.logLevels.${String(log.status || log.level).toLowerCase() === 'failed' ? 'error' : String(log.status || log.level).toLowerCase()}`)}</Badge> : '—'}
                    </TableCell>
                    <TableCell className="max-w-md text-slate-600 dark:text-slate-300">
                      {localizedServerText(log.message || log.detail || log.error || '') || '—'}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <Pagination meta={meta} onPageChange={setPage} t={t} />
          </>
        )}
      </CardContent>
    </Card>
  )
}

function JobsPanel() {
  const { t, locale } = useLanguage()
  // DIAG-05: jobs filter + pagination live in the URL (useListParams,
  // UX-03) under jobs-prefixed keys, so refresh and back-navigation
  // preserve them without colliding with the logs panel's local page.
  const [params, setParams] = useListParams({ jobsPage: '1', jobsStatus: 'all' })
  const page = Number(params.jobsPage) || 1
  const status = params.jobsStatus

  const jobsQuery = useQuery({
    queryKey: ['jobs', page, status],
    queryFn: () =>
      jobService.list({ page, limit: 10, status: status === 'all' ? undefined : status }),
    retry: false,
    staleTime: 15 * 1000,
  })
  const jobs = jobsQuery.data?.data?.jobs ?? []
  const meta = jobsQuery.data?.meta
  const driver = jobsQuery.data?.data?.driver

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle>{t('integrations.jobsTitle')}</CardTitle>
            <CardDescription>
              {t('integrations.jobsHint')}
              {driver ? ` · ${driver}` : ''}
            </CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <Select value={status} onChange={(e) => setParams({ jobsStatus: e.target.value })} aria-label={t('integrations.jobStatus')}>
              <option value="all">{t('common.all')}</option>
              {['pending', 'running', 'completed', 'failed', 'dead'].map((s) => {
                const key = `integrations.jobs.statuses.${s}`
                const label = t(key)
                return <option key={s} value={s}>{label === key ? s : label}</option>
              })}
            </Select>
            <Button size="sm" variant="outline" onClick={() => jobsQuery.refetch()}>
              <RefreshCw className="me-1 h-4 w-4" aria-hidden="true" />
              {t('common.retry')}
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        {jobsQuery.isPending ? (
          <div className="p-4"><Spinner label={t('common.loading')} /></div>
        ) : jobsQuery.isError ? (
          <EmptyState
            icon={AlertTriangle}
            title={t('integrations.loadErrorTitle')}
            description={apiErrorMessage(jobsQuery.error, t('errors.serverError'))}
            action={<Button onClick={() => jobsQuery.refetch()}>{t('common.retry')}</Button>}
          />
        ) : jobs.length === 0 ? (
          <EmptyState icon={ScrollText} title={t('integrations.jobsEmpty')} description={t('integrations.jobsEmptyHint')} />
        ) : (
          <>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('integrations.jobName')}</TableHead>
                    <TableHead>{t('integrations.jobStatus')}</TableHead>
                    <TableHead>{t('integrations.jobAttempts')}</TableHead>
                    <TableHead>{t('integrations.jobError')}</TableHead>
                    <TableHead>{t('integrations.jobCreated')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {jobs.map((job) => {
                    const key = `integrations.jobs.statuses.${job.status}`
                    const label = t(key)
                    const variant =
                      job.status === 'completed'
                        ? 'success'
                        : job.status === 'failed' || job.status === 'dead'
                          ? 'danger'
                          : job.status === 'running'
                            ? 'info'
                            : 'default'
                    return (
                      <TableRow key={job.id}>
                        <TableCell className="font-medium">{job.name}</TableCell>
                        <TableCell><Badge variant={variant}>{label === key ? job.status : label}</Badge></TableCell>
                        <TableCell>{job.attempts ?? 0} / {job.maxAttempts ?? 3}</TableCell>
                        <TableCell className="max-w-xs truncate text-red-600 dark:text-red-400" title={localizedServerText(job.lastError || '')}>
                          {localizedServerText(job.lastError || '') || '—'}
                        </TableCell>
                        <TableCell>{job.createdAt ? formatDateTime(job.createdAt, { locale }) : '—'}</TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </div>
            <Pagination meta={meta} onPageChange={(nextPage) => setParams({ jobsPage: String(nextPage) })} t={t} />
          </>
        )}
      </CardContent>
    </Card>
  )
}

export function Integrations() {
  const { currentWorkspaceId, role } = useWorkspace()
  const { t } = useLanguage()
  const [connectProvider, setConnectProvider] = useState(null)
  const [disconnectProvider, setDisconnectProvider] = useState(null)
  const [logsProvider, setLogsProvider] = useState(null)

  // Integrations list is Manager+ (§12.2); connect/disconnect is
  // Owner/Admin. The backend re-checks every call.
  const canView = isAtLeast(role, 'manager')
  const canManage = isAtLeast(role, 'admin')

  const listQuery = useQuery({
    queryKey: ['integrations', currentWorkspaceId],
    queryFn: () => integrationService.list(),
    enabled: Boolean(currentWorkspaceId) && canView,
    retry: false,
    staleTime: 30 * 1000,
  })
  const integrations = integrationList(listQuery.data?.data)
  const byProvider = useMemo(() => {
    const map = {}
    for (const item of integrations) {
      if (!item?.provider) continue
      // The backend stores one carrier integration (provider 'carrier',
      // carrierCode in config); the catalogue key is 'carrier:<code>'.
      const key =
        item.provider === 'carrier'
          ? `carrier:${item.config?.carrierCode || 'mock'}`
          : item.provider
      map[key] = item
    }
    return map
  }, [integrations])

  // A 404 here means the route is missing, not "no integrations".
  const backendPending = listQuery.isError && listQuery.error?.status === 404
  const senditProvider = PROVIDER_CATALOG.find((p) => p.key === 'sendit') ?? null

  if (!canView) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="page-title">{t('integrations.title')}</h1>
          <p className="page-subtitle">{t('integrations.subtitle')}</p>
        </div>
        <Card>
          <CardContent>
            <EmptyState icon={PlugZap} title={t('common.forbiddenTitle')} description={t('common.forbiddenHint')} />
          </CardContent>
        </Card>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="page-title">{t('integrations.title')}</h1>
        <p className="page-subtitle">{t('integrations.subtitle')}</p>
      </div>

      {listQuery.isPending ? (
        <Card><CardContent><Spinner label={t('common.loading')} /></CardContent></Card>
      ) : backendPending ? (
        <Card>
          <CardContent>
            <EmptyState
              icon={PlugZap}
              title={t('integrations.backendPendingTitle')}
              description={t('integrations.backendPendingHint')}
              action={<Button onClick={() => listQuery.refetch()}>{t('common.retry')}</Button>}
            />
          </CardContent>
        </Card>
      ) : listQuery.isError ? (
        <Card>
          <CardContent>
            <EmptyState
              icon={AlertTriangle}
              title={t('integrations.loadErrorTitle')}
              description={apiErrorMessage(listQuery.error, t('errors.serverError'))}
              action={<Button onClick={() => listQuery.refetch()}>{t('common.retry')}</Button>}
            />
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {PROVIDER_CATALOG.map((provider) => (
              <ProviderCard
                key={provider.provider}
                provider={provider}
                integration={byProvider[provider.provider]}
                canManage={canManage}
                onConnect={() => setConnectProvider(provider)}
                onDisconnect={() => setDisconnectProvider(provider)}
                logsOpen={logsProvider?.provider === provider.provider}
                onToggleLogs={() =>
                  setLogsProvider((current) => (current?.provider === provider.provider ? null : provider))
                }
              />
            ))}
          </div>
          {logsProvider ? (
            <LogsPanel provider={logsProvider} onClose={() => setLogsProvider(null)} />
          ) : null}
          {senditProvider ? (
            <SenditConfigSection
              integration={byProvider['carrier:sendit']}
              canManage={canManage}
              onConnect={() => setConnectProvider(senditProvider)}
            />
          ) : null}
          <JobsPanel />
        </>
      )}

      {connectProvider ? (
        <ConnectModal
          provider={connectProvider}
          onClose={() => setConnectProvider(null)}
          onConnected={() => setConnectProvider(null)}
        />
      ) : null}
      {disconnectProvider ? (
        <DisconnectModal
          provider={disconnectProvider}
          integration={byProvider[disconnectProvider.provider]}
          onClose={() => setDisconnectProvider(null)}
        />
      ) : null}
    </div>
  )
}

export default Integrations
