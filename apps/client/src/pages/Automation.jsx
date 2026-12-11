import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Plus, Trash2, Workflow, XCircle } from 'lucide-react';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { useLanguage } from '../i18n/LanguageContext';
import {
  AUTOMATION_ACTIONS,
  AUTOMATION_CONDITION_FIELDS,
  AUTOMATION_CONDITION_OPERATORS,
  AUTOMATION_NUMERIC_CONDITION_FIELDS,
  AUTOMATION_TRIGGERS,
  automationService,
  seedStarterTemplates,
} from '../services/automation';
import { canManageAutomation, canManageTasks } from '../lib/permissions';
import {
  Badge,
  Button,
  Card,
  CardContent,
  EmptyState,
  FormField,
  Input,
  Modal,
  ModalFooter,
  Pagination,
  Select,
  Spinner,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../components/ui';
import { apiErrorMessage, formatDateTime, dateLocale as uiDateLocale, localizedServerText } from '../lib/utils';
import { useListParams } from '../hooks/useListParams';

// Automation (Phase 5, tasks 5.1 + 5.2 + 5.7) — implemented backend
// contract (services/automation.js). Rules fire exactly when trigger +
// conditions match; every run is logged and failures are shown with
// their error — never silently. Actions are deterministic only
// (send_whatsapp_template, create_task, send_internal_note,
// add_order_note, set_order_tag): nothing here changes order status or
// money. Starter templates are seeded with POST
// /automation/rules/templates/seed (idempotent, disabled by default);
// existing templates are skipped, never duplicated.

function rulesList(data) {
  if (!data) return [];
  if (Array.isArray(data)) return data;
  if (Array.isArray(data.rules)) return data.rules;
  return [];
}

function runsList(data) {
  if (!data) return [];
  if (Array.isArray(data)) return data;
  if (Array.isArray(data.runs)) return data.runs;
  return [];
}

function tasksList(data) {
  if (!data) return [];
  if (Array.isArray(data)) return data;
  if (Array.isArray(data.tasks)) return data.tasks;
  return [];
}

function runError(run) {
  if (run.error) return run.error;
  const failedAction = (run.result?.actions || run.actions || []).find(
    (a) => a.status === 'failed' && a.error,
  );
  return failedAction?.error || '';
}

function runActions(run) {
  return run.result?.actions || run.actions || [];
}

function RunStatusBadge({ status }) {
  const { t } = useLanguage();
  const key = `automation.runStatuses.${status}`;
  const label = t(key);
  const variant =
    status === 'succeeded'
      ? 'success'
      : status === 'failed' || status === 'dead'
        ? 'danger'
        : status === 'running'
          ? 'warning'
          : 'default';
  return <Badge variant={variant}>{label}</Badge>;
}

function ActionParamsEditor({ action, onChange }) {
  const { t } = useLanguage();
  const set = (key, value) => onChange({ ...action, [key]: value });

  if (action.type === 'send_whatsapp_template') {
    return (
      <div className="grid gap-2 sm:grid-cols-2">
        <FormField label={t('automation.paramTemplate')} htmlFor={`action-template-${action.id}`}>
          <Input
            id={`action-template-${action.id}`}
            value={action.templateName || ''}
            placeholder="order_confirmation"
            onChange={(e) => set('templateName', e.target.value)}
          />
        </FormField>
        <FormField label={t('automation.paramLanguage')} htmlFor={`action-language-${action.id}`}>
          <Input
            id={`action-language-${action.id}`}
            value={action.templateLanguage || 'en'}
            placeholder="en"
            onChange={(e) => set('templateLanguage', e.target.value)}
          />
        </FormField>
        <FormField
          label={t('automation.paramTemplateParams')}
          htmlFor={`action-params-${action.id}`}
          className="sm:col-span-2"
        >
          <Input
            id={`action-params-${action.id}`}
            value={action.paramsText || ''}
            placeholder={t('automation.paramTemplateParamsPlaceholder')}
            onChange={(e) => set('paramsText', e.target.value)}
          />
        </FormField>
      </div>
    );
  }
  if (action.type === 'create_task') {
    return (
      <div className="grid gap-2 sm:grid-cols-2">
        <FormField label={t('automation.paramTaskTitle')} htmlFor={`action-task-${action.id}`}>
          <Input
            id={`action-task-${action.id}`}
            value={action.title || ''}
            placeholder={t('automation.paramTaskTitlePlaceholder')}
            onChange={(e) => set('title', e.target.value)}
          />
        </FormField>
        <FormField label={t('automation.paramDueHours')} htmlFor={`action-due-${action.id}`}>
          <Input
            id={`action-due-${action.id}`}
            type="number"
            min="0"
            max="720"
            value={action.dueHours ?? 24}
            onChange={(e) => set('dueHours', e.target.value === '' ? '' : Number(e.target.value))}
          />
        </FormField>
        <FormField
          label={t('automation.paramNote')}
          htmlFor={`action-note-${action.id}`}
          className="sm:col-span-2"
        >
          <Input
            id={`action-note-${action.id}`}
            value={action.note || ''}
            placeholder={t('automation.paramNotePlaceholder')}
            onChange={(e) => set('note', e.target.value)}
          />
        </FormField>
      </div>
    );
  }
  if (action.type === 'send_internal_note' || action.type === 'add_order_note') {
    return (
      <FormField label={t('automation.paramNote')} htmlFor={`action-note-${action.id}`}>
        <Input
          id={`action-note-${action.id}`}
          value={action.note || ''}
          placeholder={t('automation.paramNotePlaceholder')}
          onChange={(e) => set('note', e.target.value)}
        />
      </FormField>
    );
  }
  if (action.type === 'set_order_tag') {
    return (
      <FormField label={t('automation.paramTag')} htmlFor={`action-tag-${action.id}`}>
        <Input
          id={`action-tag-${action.id}`}
          value={action.tag || ''}
          placeholder="vip"
          onChange={(e) => set('tag', e.target.value)}
        />
      </FormField>
    );
  }
  return null;
}

function RuleForm({ initial, onSubmit, onCancel, saving, error }) {
  const { t } = useLanguage();
  const [name, setName] = useState(initial?.name || '');
  const [trigger, setTrigger] = useState(initial?.trigger || 'order_created');
  const [enabled, setEnabled] = useState(initial?.enabled !== false);
  const [conditions, setConditions] = useState(
    (initial?.conditions || []).map((c, i) => ({
      id: `c-${i}`,
      field: c.field,
      operator: c.operator,
      value: String(c.value ?? ''),
    })),
  );
  const [actions, setActions] = useState(
    (initial?.actions || []).map((a, i) => ({
      id: `a-${i}`,
      type: a.type,
      templateName: a.templateName || '',
      templateLanguage: a.templateLanguage || 'en',
      paramsText: Array.isArray(a.params) ? a.params.join(', ') : '',
      title: a.title || '',
      note: a.note || '',
      dueHours: a.dueHours ?? 24,
      tag: a.tag || '',
    })),
  );
  const [formError, setFormError] = useState('');

  const submit = (e) => {
    e.preventDefault();
    if (!name.trim()) {
      setFormError(t('validation.required'));
      return;
    }
    if (actions.length === 0) {
      setFormError(t('automation.atLeastOneAction'));
      return;
    }
    const parsedConditions = conditions.map(({ field, operator, value }) => {
      // Numeric fields (totalMinor, customer counts, confirmation
      // attempts) are sent as numbers; `in` / `not_in` take a
      // comma-separated list; everything else is a string.
      let parsed = value;
      if (operator === 'in' || operator === 'not_in') {
        parsed = String(value)
          .split(',')
          .map((v) => v.trim())
          .filter(Boolean);
        if (AUTOMATION_NUMERIC_CONDITION_FIELDS.includes(field))
          parsed = parsed.map(Number).filter(Number.isFinite);
      } else if (
        AUTOMATION_NUMERIC_CONDITION_FIELDS.includes(field) &&
        value !== '' &&
        Number.isFinite(Number(value))
      ) {
        parsed = Number(value);
      }
      return { field, operator, value: parsed };
    });
    const parsedActions = actions.map(
      ({ type, templateName, templateLanguage, paramsText, title, note, dueHours, tag }) => {
        const action = { type };
        if (type === 'send_whatsapp_template') {
          if (templateName.trim()) action.templateName = templateName.trim();
          if (templateLanguage.trim()) action.templateLanguage = templateLanguage.trim();
          const params = String(paramsText || '')
            .split(',')
            .map((v) => v.trim())
            .filter(Boolean);
          if (params.length) action.params = params;
        }
        if (type === 'create_task') {
          if (title.trim()) action.title = title.trim();
          if (note.trim()) action.note = note.trim();
          if (dueHours !== '' && Number.isFinite(Number(dueHours))) action.dueHours = Number(dueHours);
        }
        if (type === 'send_internal_note' || type === 'add_order_note') {
          if (note.trim()) action.note = note.trim();
        }
        if (type === 'set_order_tag') {
          if (tag.trim()) action.tag = tag.trim();
        }
        return action;
      },
    );
    onSubmit({ name: name.trim(), trigger, enabled, conditions: parsedConditions, actions: parsedActions });
  };

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      {error || formError ? (
        <p
          role="alert"
          className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300"
        >
          {error || formError}
        </p>
      ) : null}
      <FormField label={t('automation.ruleName')} htmlFor="rule-name" required>
        <Input
          id="rule-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={t('automation.ruleNamePlaceholder')}
        />
      </FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label={t('automation.trigger')} htmlFor="rule-trigger">
          <Select id="rule-trigger" value={trigger} onChange={(e) => setTrigger(e.target.value)}>
            {AUTOMATION_TRIGGERS.map((value) => (
              <option key={value} value={value}>
                {t(`automation.triggers.${value}`)}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label={t('automation.enabled')} htmlFor="rule-enabled">
          <label className="flex h-10 items-center gap-2 text-sm">
            <input
              id="rule-enabled"
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="h-4 w-4"
            />
            {enabled ? t('common.yes') : t('common.no')}
          </label>
        </FormField>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {t('automation.conditions')}
          </h3>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              setConditions((list) => [
                ...list,
                { id: `c-${newActionId()}`, field: 'totalMinor', operator: 'gte', value: '' },
              ])
            }
          >
            <Plus className="h-4 w-4" aria-hidden="true" /> {t('automation.addCondition')}
          </Button>
        </div>
        <p className="text-xs text-slate-500 dark:text-slate-400">{t('automation.conditionsHint')}</p>
        {conditions.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">{t('automation.noConditions')}</p>
        ) : (
          conditions.map((condition, index) => (
            <div
              key={condition.id}
              className="grid grid-cols-[1fr_1fr_1fr_auto] items-end gap-2 rounded-lg border border-slate-200 p-2 dark:border-ink-700"
            >
              <FormField label={t('automation.conditionField')} htmlFor={`cond-field-${index}`}>
                <Select
                  id={`cond-field-${index}`}
                  value={condition.field}
                  onChange={(e) =>
                    setConditions((list) =>
                      list.map((c, i) => (i === index ? { ...c, field: e.target.value } : c)),
                    )
                  }
                >
                  {AUTOMATION_CONDITION_FIELDS.map((f) => (
                    <option key={f} value={f}>
                      {t(`automation.conditionFields.${f}`)}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label={t('automation.conditionOperator')} htmlFor={`cond-op-${index}`}>
                <Select
                  id={`cond-op-${index}`}
                  value={condition.operator}
                  onChange={(e) =>
                    setConditions((list) =>
                      list.map((c, i) => (i === index ? { ...c, operator: e.target.value } : c)),
                    )
                  }
                >
                  {AUTOMATION_CONDITION_OPERATORS.map((op) => (
                    <option key={op} value={op}>
                      {t(`automation.conditionOperators.${op}`)}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label={t('automation.conditionValue')} htmlFor={`cond-value-${index}`}>
                <Input
                  id={`cond-value-${index}`}
                  value={condition.value}
                  placeholder={
                    condition.field === 'totalMinor' ? '50000' : t('automation.conditionValuePlaceholder')
                  }
                  onChange={(e) =>
                    setConditions((list) =>
                      list.map((c, i) => (i === index ? { ...c, value: e.target.value } : c)),
                    )
                  }
                />
              </FormField>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={t('automation.removeCondition', { label: t(`automation.conditionFields.${condition.field}`) })}
                onClick={() => setConditions((list) => list.filter((_, i) => i !== index))}
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
          ))
        )}
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {t('automation.actions')}
          </h3>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              setActions((list) => [
                ...list,
                {
                  id: `a-${newActionId()}`,
                  type: 'send_whatsapp_template',
                  templateName: '',
                  templateLanguage: 'en',
                  paramsText: '',
                  title: '',
                  note: '',
                  dueHours: 24,
                  tag: '',
                },
              ])
            }
          >
            <Plus className="h-4 w-4" aria-hidden="true" /> {t('automation.addAction')}
          </Button>
        </div>
        {actions.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">{t('automation.noActions')}</p>
        ) : (
          actions.map((action, index) => (
            <div
              key={action.id}
              className="space-y-2 rounded-lg border border-slate-200 p-3 dark:border-ink-700"
            >
              <div className="grid grid-cols-[1fr_auto] items-end gap-2">
                <FormField label={t('automation.actionType')} htmlFor={`action-type-${index}`}>
                  <Select
                    id={`action-type-${index}`}
                    value={action.type}
                    onChange={(e) =>
                      setActions((list) =>
                        list.map((a, i) =>
                          i === index
                            ? {
                                ...a,
                                type: e.target.value,
                                templateName: '',
                                templateLanguage: 'en',
                                paramsText: '',
                                title: '',
                                note: '',
                                dueHours: 24,
                                tag: '',
                              }
                            : a,
                        ),
                      )
                    }
                  >
                    {AUTOMATION_ACTIONS.map((value) => (
                      <option key={value} value={value}>
                        {t(`automation.actionTypes.${value}`)}
                      </option>
                    ))}
                  </Select>
                </FormField>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={t('automation.removeAction', { label: t(`automation.actionTypes.${action.type}`) })}
                  onClick={() => setActions((list) => list.filter((_, i) => i !== index))}
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
              <ActionParamsEditor
                action={action}
                onChange={(next) => setActions((list) => list.map((a, i) => (i === index ? next : a)))}
              />
            </div>
          ))
        )}
      </div>

      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onCancel}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" disabled={saving}>
          {saving ? <Spinner label={t('common.loading')} /> : t('common.save')}
        </Button>
      </div>
    </form>
  );
}

// D7: row ids from crypto.randomUUID() (counter fallback for very old
// browsers) — Date.now() could collide within the same millisecond.
let actionIdCounter = 0;
function newActionId() {
  try {
    return crypto.randomUUID();
  } catch {
    actionIdCounter += 1;
    return `fallback-${Date.now()}-${actionIdCounter}`;
  }
}

export function Automation() {
  const { currentWorkspaceId, role } = useWorkspace();
  const { t, tn, locale } = useLanguage();
  const queryClient = useQueryClient();
  // DIAG-05: rule filters + pagination + task status live in the URL
  // (useListParams, UX-03), so refresh and back-navigation preserve them.
  const [params, setParams] = useListParams({ page: '1', trigger: '', enabled: '', taskStatus: 'open' });
  const page = Number(params.page) || 1;
  const triggerFilter = params.trigger;
  const enabledFilter = params.enabled;
  const [formOpen, setFormOpen] = useState(false);
  const [editingRule, setEditingRule] = useState(null);
  const [detailRule, setDetailRule] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [formError, setFormError] = useState('');
  const [seedResult, setSeedResult] = useState(null);
  const [seedError, setSeedError] = useState('');
  const taskStatusFilter = params.taskStatus;
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskOrderId, setNewTaskOrderId] = useState('');
  const [taskError, setTaskError] = useState('');
  const [toggleError, setToggleError] = useState('');

  const canManage = canManageAutomation(role);
  const canTasks = canManageTasks(role);
  const dateLocale = uiDateLocale(locale);

  const rulesQuery = useQuery({
    queryKey: ['automation-rules', currentWorkspaceId, page, triggerFilter, enabledFilter],
    queryFn: () =>
      automationService.listRules({
        page,
        limit: 20,
        ...(triggerFilter ? { trigger: triggerFilter } : {}),
        ...(enabledFilter !== '' ? { enabled: enabledFilter === 'true' } : {}),
      }),
    enabled: Boolean(currentWorkspaceId) && canManage,
    retry: false,
    staleTime: 30 * 1000,
  });
  const rules = rulesList(rulesQuery.data?.data);
  const rulesMeta = rulesQuery.data?.meta || null;

  // Runs are fetched once (latest 100) and aggregated per rule so the
  // table can show last-run time + run count without one query per row.
  const runsQuery = useQuery({
    queryKey: ['automation-runs-recent', currentWorkspaceId],
    queryFn: () => automationService.listRuns({ page: 1, limit: 100 }),
    enabled: Boolean(currentWorkspaceId) && canManage,
    retry: false,
    staleTime: 30 * 1000,
  });
  const runStats = useMemo(() => {
    const stats = {};
    for (const run of runsList(runsQuery.data?.data)) {
      const entry = stats[run.ruleId] || { count: 0, lastRun: null, failures: 0 };
      entry.count += 1;
      if (run.status === 'failed') entry.failures += 1;
      if (!entry.lastRun || (run.createdAt && run.createdAt > entry.lastRun)) entry.lastRun = run.createdAt;
      stats[run.ruleId] = entry;
    }
    return stats;
  }, [runsQuery.data]);

  const detailRunsQuery = useQuery({
    queryKey: ['automation-runs', currentWorkspaceId, detailRule?.id],
    queryFn: () => automationService.listRuns({ ruleId: detailRule.id, page: 1, limit: 20 }),
    enabled: Boolean(currentWorkspaceId && detailRule?.id) && canManage,
    retry: false,
    staleTime: 10 * 1000,
  });
  const detailRuns = runsList(detailRunsQuery.data?.data);

  const tasksQuery = useQuery({
    queryKey: ['automation-tasks', currentWorkspaceId, taskStatusFilter],
    queryFn: () =>
      automationService.listTasks({
        page: 1,
        limit: 50,
        ...(taskStatusFilter !== 'all' ? { status: taskStatusFilter } : {}),
      }),
    enabled: Boolean(currentWorkspaceId) && canTasks,
    retry: false,
    staleTime: 30 * 1000,
  });
  const tasks = tasksList(tasksQuery.data?.data);

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ['automation-rules', currentWorkspaceId] });
    queryClient.invalidateQueries({ queryKey: ['automation-runs-recent', currentWorkspaceId] });
    queryClient.invalidateQueries({ queryKey: ['automation-runs', currentWorkspaceId] });
    queryClient.invalidateQueries({ queryKey: ['automation-tasks', currentWorkspaceId] });
  };

  const saveMutation = useMutation({
    mutationFn: (values) =>
      editingRule
        ? automationService.updateRule(editingRule.id, values)
        : automationService.createRule(values),
    onSuccess: () => {
      setFormOpen(false);
      setEditingRule(null);
      setFormError('');
      invalidateAll();
    },
    onError: (err) => setFormError(apiErrorMessage(err, t('errors.serverError'))),
  });

  const toggleMutation = useMutation({
    mutationFn: ({ id, enabled }) => automationService.setRuleEnabled(id, enabled),
    onSuccess: () => {
      setToggleError('');
      invalidateAll();
    },
    onError: (err) => setToggleError(apiErrorMessage(err, t('errors.serverError'))),
  });

  const deleteMutation = useMutation({
    mutationFn: (id) => automationService.deleteRule(id),
    onSuccess: () => {
      setDeleteTarget(null);
      invalidateAll();
    },
  });

  const seedMutation = useMutation({
    mutationFn: () => seedStarterTemplates(),
    onSuccess: (result) => {
      setSeedResult(result);
      setSeedError('');
      invalidateAll();
    },
    onError: (err) => {
      setSeedError(apiErrorMessage(err, t('errors.serverError')));
      setSeedResult(null);
    },
  });

  const taskDoneMutation = useMutation({
    mutationFn: (id) => automationService.markTaskDone(id),
    onSuccess: invalidateAll,
  });

  const createTaskMutation = useMutation({
    mutationFn: (values) => automationService.createTask(values),
    onSuccess: () => {
      setNewTaskTitle('');
      setNewTaskOrderId('');
      setTaskError('');
      invalidateAll();
    },
    onError: (err) => setTaskError(apiErrorMessage(err, t('errors.serverError'))),
  });

  if (!canManage) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="page-title">{t('automation.title')}</h1>
          <p className="page-subtitle">{t('automation.subtitle')}</p>
        </div>
        <Card>
          <CardContent>
            <EmptyState
              icon={Workflow}
              title={t('automation.forbiddenTitle')}
              description={t('automation.forbiddenHint')}
            />
          </CardContent>
        </Card>
      </div>
    );
  }

  const backendPending = rulesQuery.isError && rulesQuery.error?.status === 404;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="page-title">{t('automation.title')}</h1>
          <p className="page-subtitle">{t('automation.subtitle')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={seedMutation.isPending} onClick={() => seedMutation.mutate()}>
            {seedMutation.isPending ? <Spinner label={t('common.loading')} /> : t('automation.seedTemplates')}
          </Button>
          <Button
            onClick={() => {
              setEditingRule(null);
              setFormError('');
              setFormOpen(true);
            }}
          >
            <Plus className="h-4 w-4" aria-hidden="true" /> {t('automation.createRule')}
          </Button>
        </div>
      </div>

      {seedResult ? (
        <p
          role="status"
          className="rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-700 dark:bg-brand-500/10 dark:text-brand-300"
        >
          {t('automation.seedResult', {
            created: seedResult.created.length,
            skipped: seedResult.skipped.length,
            failed: seedResult.failed.length,
          })}
          {seedResult.failed.length > 0
            ? ` ${seedResult.failed.map((f) => `${f.name}: ${localizedServerText(f.error)}`).join(' ')}`
            : ''}
        </p>
      ) : null}
      {seedError ? (
        <p
          role="alert"
          className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300"
        >
          {seedError}
        </p>
      ) : null}
      {toggleError ? (
        <p
          role="alert"
          className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300"
        >
          {toggleError}
        </p>
      ) : null}

      {backendPending ? (
        <Card>
          <CardContent>
            <EmptyState
              icon={Workflow}
              title={t('automation.backendPendingTitle')}
              description={t('automation.backendPendingHint')}
            />
          </CardContent>
        </Card>
      ) : rulesQuery.isPending ? (
        <Card>
          <CardContent>
            <Spinner label={t('common.loading')} />
          </CardContent>
        </Card>
      ) : rulesQuery.isError ? (
        <Card>
          <CardContent>
            <EmptyState
              icon={Workflow}
              title={t('automation.loadErrorTitle')}
              description={apiErrorMessage(rulesQuery.error, t('errors.serverError'))}
              action={<Button onClick={() => rulesQuery.refetch()}>{t('common.retry')}</Button>}
            />
          </CardContent>
        </Card>
      ) : (
        <Card>
          <div className="flex flex-wrap gap-3 px-4 pt-4">
            <FormField label={t('automation.trigger')} htmlFor="rules-trigger-filter">
              <Select
                id="rules-trigger-filter"
                value={triggerFilter}
                onChange={(e) => setParams({ trigger: e.target.value })}
              >
                <option value="">{t('common.all')}</option>
                {AUTOMATION_TRIGGERS.map((value) => (
                  <option key={value} value={value}>
                    {t(`automation.triggers.${value}`)}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField label={t('automation.enabled')} htmlFor="rules-enabled-filter">
              <Select
                id="rules-enabled-filter"
                value={enabledFilter}
                onChange={(e) => setParams({ enabled: e.target.value })}
              >
                <option value="">{t('common.all')}</option>
                <option value="true">{t('common.yes')}</option>
                <option value="false">{t('common.no')}</option>
              </Select>
            </FormField>
          </div>
          {rules.length === 0 ? (
            <EmptyState
              icon={Workflow}
              title={t('automation.noRules')}
              description={t('automation.noRulesHint')}
            />
          ) : (
            <>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('automation.ruleName')}</TableHead>
                      <TableHead>{t('automation.trigger')}</TableHead>
                      <TableHead>{t('automation.enabled')}</TableHead>
                      <TableHead>{t('automation.lastRun')}</TableHead>
                      <TableHead>{t('automation.runsCount')}</TableHead>
                      <TableHead>{t('common.actions')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rules.map((rule) => {
                      const stats = runStats[rule.id] || { count: 0, lastRun: null, failures: 0 };
                      return (
                        <TableRow key={rule.id}>
                          <TableCell>
                            <button
                              type="button"
                              onClick={() => setDetailRule(rule)}
                              className="focus-ring rounded text-start font-medium text-brand-700 hover:underline"
                            >
                              {rule.name}
                            </button>
                            <span className="block text-xs text-slate-500">
                              {(rule.actions || [])
                                .map((a) => t(`automation.actionTypes.${a.type}`))
                                .join(', ') || '—'}
                            </span>
                          </TableCell>
                          <TableCell>{t(`automation.triggers.${rule.trigger}`)}</TableCell>
                          <TableCell>
                            <label className="inline-flex min-h-11 min-w-11 cursor-pointer items-center gap-2 text-sm">
                              <input
                                type="checkbox"
                                checked={Boolean(rule.enabled)}
                                disabled={toggleMutation.isPending}
                                onChange={(e) =>
                                  toggleMutation.mutate({ id: rule.id, enabled: e.target.checked })
                                }
                                className="h-4 w-4"
                                aria-label={t('automation.enabled')}
                              />
                              {rule.enabled ? t('common.yes') : t('common.no')}
                            </label>
                          </TableCell>
                          <TableCell>
                            {stats.lastRun ? formatDateTime(stats.lastRun, { locale: dateLocale }) : '—'}
                          </TableCell>
                          <TableCell>
                            {stats.count}
                            {stats.failures > 0 ? (
                              <Badge variant="danger" className="ms-2">
                                {tn('automation.failedRuns', stats.failures)}
                              </Badge>
                            ) : null}
                          </TableCell>
                          <TableCell>
                            <div className="flex gap-1">
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => {
                                  setEditingRule(rule);
                                  setFormError('');
                                  setFormOpen(true);
                                }}
                              >
                                {t('common.edit')}
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => setDeleteTarget(rule)}
                                aria-label={t('automation.deleteRuleLabel', { name: rule.name })}
                              >
                                <Trash2 className="h-4 w-4" aria-hidden="true" />
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
              <Pagination meta={rulesMeta} onPageChange={(nextPage) => setParams({ page: String(nextPage) })} t={t} />
            </>
          )}
        </Card>
      )}

      {/* Follow-up tasks */}
      <Card>
        <div className="px-4 pt-4">
          <h2 className="section-title">{t('automation.tasksTitle')}</h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{t('automation.tasksHint')}</p>
        </div>
        <div className="px-4 pt-3">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!newTaskTitle.trim()) return;
              createTaskMutation.mutate({
                title: newTaskTitle.trim(),
                ...(newTaskOrderId.trim() ? { orderId: newTaskOrderId.trim() } : {}),
              });
            }}
            className="flex flex-wrap items-end gap-2"
          >
            <FormField label={t('automation.taskTitle')} htmlFor="new-task-title" className="min-w-56 flex-1">
              <Input
                id="new-task-title"
                value={newTaskTitle}
                onChange={(e) => setNewTaskTitle(e.target.value)}
                placeholder={t('automation.taskTitlePlaceholder')}
              />
            </FormField>
            <FormField label={t('automation.taskOrder')} htmlFor="new-task-order">
              <Input
                id="new-task-order"
                value={newTaskOrderId}
                onChange={(e) => setNewTaskOrderId(e.target.value)}
                placeholder={t('automation.taskOrderPlaceholder')}
                dir="ltr"
              />
            </FormField>
            <Button type="submit" disabled={createTaskMutation.isPending || !newTaskTitle.trim()}>
              {createTaskMutation.isPending ? (
                <Spinner label={t('common.loading')} />
              ) : (
                t('automation.createTask')
              )}
            </Button>
            <FormField label={t('automation.taskStatus')} htmlFor="tasks-status-filter">
              <Select
                id="tasks-status-filter"
                value={taskStatusFilter}
                onChange={(e) => setParams({ taskStatus: e.target.value })}
              >
                <option value="open">{t('automation.taskStatuses.open')}</option>
                <option value="done">{t('automation.taskStatuses.done')}</option>
                <option value="all">{t('common.all')}</option>
              </Select>
            </FormField>
          </form>
          {taskError ? (
            <p
              role="alert"
              className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300"
            >
              {taskError}
            </p>
          ) : null}
        </div>
        {tasksQuery.isPending ? (
          <div className="flex justify-center px-4 py-8">
            <Spinner label={t('common.loading')} />
          </div>
        ) : tasksQuery.isError ? (
          <p role="alert" className="px-4 py-6 text-sm text-red-700 dark:text-red-300">
            {apiErrorMessage(tasksQuery.error, t('errors.serverError'))}
          </p>
        ) : tasks.length === 0 ? (
          <EmptyState
            icon={CheckCircle2}
            title={t('automation.noTasks')}
            description={t('automation.noTasksHint')}
          />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('automation.taskTitle')}</TableHead>
                  <TableHead>{t('automation.taskOrder')}</TableHead>
                  <TableHead>{t('automation.taskStatus')}</TableHead>
                  <TableHead>{t('automation.taskDue')}</TableHead>
                  <TableHead>{t('common.actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {tasks.map((task) => (
                  <TableRow key={task.id}>
                    <TableCell className="font-medium">{task.title}</TableCell>
                    <TableCell dir="ltr">{task.orderId || task.orderNumber || '—'}</TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          task.status === 'done'
                            ? 'success'
                            : task.status === 'cancelled'
                              ? 'default'
                              : 'warning'
                        }
                      >
                        {t(`automation.taskStatuses.${task.status}`)}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {task.dueAt ? formatDateTime(task.dueAt, { locale: dateLocale }) : '—'}
                    </TableCell>
                    <TableCell>
                      {task.status === 'open' ? (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={taskDoneMutation.isPending}
                          onClick={() => taskDoneMutation.mutate(task.id)}
                        >
                          {t('automation.markDone')}
                        </Button>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Card>

      {/* Rule detail: run history — failures visible, never silent */}
      <Modal
        open={Boolean(detailRule)}
        onClose={() => setDetailRule(null)}
        title={detailRule?.name || ''}
        description={detailRule ? t(`automation.triggers.${detailRule.trigger}`) : ''}
        className="max-w-2xl"
      >
        {detailRule ? (
          <div className="space-y-4">
            <dl className="grid gap-2 text-sm sm:grid-cols-2">
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">{t('automation.trigger')}</dt>
                <dd>{t(`automation.triggers.${detailRule.trigger}`)}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">{t('automation.enabled')}</dt>
                <dd>{detailRule.enabled ? t('common.yes') : t('common.no')}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">{t('automation.conditions')}</dt>
                <dd>{(detailRule.conditions || []).length}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">{t('automation.actions')}</dt>
                <dd>{(detailRule.actions || []).length}</dd>
              </div>
            </dl>
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {t('automation.runHistory')}
              </h3>
              {detailRunsQuery.isPending ? (
                <div className="mt-2 flex justify-center py-6">
                  <Spinner label={t('common.loading')} />
                </div>
              ) : detailRunsQuery.isError ? (
                <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">
                  {apiErrorMessage(detailRunsQuery.error, t('errors.serverError'))}
                </p>
              ) : detailRuns.length === 0 ? (
                <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">{t('automation.noRuns')}</p>
              ) : (
                <ol className="mt-2 space-y-2">
                  {detailRuns.map((run) => (
                    <li
                      key={run.id}
                      className="rounded-lg border border-slate-200 px-3 py-2 dark:border-ink-700"
                    >
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <RunStatusBadge status={run.status} />
                        <span className="text-slate-500 dark:text-slate-400">
                          {run.createdAt ? formatDateTime(run.createdAt, { locale: dateLocale }) : ''}
                        </span>
                        {Number.isInteger(run.attempts) ? (
                          <span className="text-xs text-slate-500">
                            {tn('automation.attempts', run.attempts)}
                          </span>
                        ) : null}
                        {run.orderId ? (
                          <span className="text-xs text-slate-500" dir="ltr">
                            {run.orderId}
                          </span>
                        ) : null}
                      </div>
                      {runError(run) ? (
                        <p className="mt-1 flex items-start gap-1.5 text-sm text-red-700 dark:text-red-300">
                          <XCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                          {localizedServerText(runError(run))}
                        </p>
                      ) : null}
                      {runActions(run).length > 0 ? (
                        <ul className="mt-1 space-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                          {runActions(run).map((a, i) => (
                            <li key={`${run.id}-action-${i}`}>
                              {t(`automation.actionTypes.${a.type}`)} — {t(`enumLabels.automationActionStatuses.${a.status}`)}
                              {a.error ? `: ${localizedServerText(a.error)}` : ''}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </div>
        ) : null}
      </Modal>

      {/* Create / edit rule */}
      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editingRule ? t('automation.editRule') : t('automation.createRule')}
        description={t('automation.formHint')}
        className="max-w-2xl"
      >
        <RuleForm
          initial={editingRule}
          saving={saveMutation.isPending}
          error={formError}
          onCancel={() => setFormOpen(false)}
          onSubmit={(values) => saveMutation.mutate(values)}
        />
      </Modal>

      {/* Delete confirm */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title={t('automation.deleteRule')}
        description={deleteTarget ? t('automation.deleteRuleConfirm', { name: deleteTarget.name }) : ''}
      >
        <ModalFooter>
          <Button type="button" variant="secondary" onClick={() => setDeleteTarget(null)}>
            {t('common.cancel')}
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={deleteMutation.isPending}
            onClick={() => deleteMutation.mutate(deleteTarget.id)}
          >
            {deleteMutation.isPending ? <Spinner label={t('common.loading')} /> : t('common.delete')}
          </Button>
        </ModalFooter>
      </Modal>
    </div>
  );
}

export default Automation;
