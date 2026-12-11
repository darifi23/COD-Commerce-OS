import { useMemo, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { UserPlus } from 'lucide-react';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { useLanguage } from '../i18n/LanguageContext';
import { workspaceService } from '../services/workspaces';
import {
  Button,
  Card,
  EmptyState,
  FilterBar,
  FormField,
  Input,
  Modal,
  ModalFooter,
  Pagination,
  RoleBadge,
  Select,
  Spinner,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../components/ui';
import { apiErrorMessage, formatDate, dateLocale } from '../lib/utils';
import { useListParams } from '../hooks/useListParams';
import { useDebouncedValue } from '../hooks/useDebouncedValue';

const INVITABLE_ROLES = ['admin', 'manager', 'operator', 'viewer'];
const ALL_ROLES = ['owner', 'admin', 'manager', 'operator', 'viewer'];

// Team / members (Phase 1): GET /workspaces/:id/members, invite
// (Owner/Admin only in the UI; the backend enforces it), change role and
// remove member. Role is shown with a badge; nothing here is faked.
export function Members() {
  const { currentWorkspaceId, canManageTeam } = useWorkspace();
  const { t, locale } = useLanguage();
  const queryClient = useQueryClient();
  // UX-03: list state in the URL. Search is client-side here, so the
  // debounce only smooths the visible filter (no query key involved).
  const [params, setParams] = useListParams({ page: '1', search: '', role: 'all' });
  const page = Number(params.page) || 1;
  const search = params.search;
  const roleFilter = params.role;
  const debouncedSearch = useDebouncedValue(search);
  const linkRef = useRef(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteError, setInviteError] = useState('');
  // Phase 1 has no email provider, so the backend returns the raw invite
  // token to the inviter instead of emailing it. The link must be shown
  // here — otherwise the invitee has no way to accept.
  const [inviteLink, setInviteLink] = useState('');
  const [linkCopied, setLinkCopied] = useState(false);
  const [inviteSuccess, setInviteSuccess] = useState('');
  const [removeTarget, setRemoveTarget] = useState(null);
  const [actionError, setActionError] = useState('');
  const [actionNotice, setActionNotice] = useState('');

  const membersQuery = useQuery({
    queryKey: ['members', currentWorkspaceId, page],
    queryFn: () => workspaceService.listMembers(currentWorkspaceId, { page, limit: 20 }),
    enabled: Boolean(currentWorkspaceId),
    staleTime: 30 * 1000,
  });

  const envelope = membersQuery.data;
  const members = envelope?.data?.members ?? [];
  const meta = envelope?.meta || null;

  const visibleMembers = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    return members.filter((m) => {
      if (roleFilter !== 'all' && (m.role || '').toLowerCase() !== roleFilter) return false;
      if (!q) return true;
      return (m.name || '').toLowerCase().includes(q) || (m.email || '').toLowerCase().includes(q);
    });
  }, [members, debouncedSearch, roleFilter]);

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['members', currentWorkspaceId] });

  const inviteSchema = z.object({
    email: z.string().min(1, t('validation.required')).email(t('validation.emailInvalid')),
    role: z.string().min(1),
  });
  const inviteForm = useForm({
    resolver: zodResolver(inviteSchema),
    defaultValues: { email: '', role: 'operator' },
  });

  const inviteMutation = useMutation({
    mutationFn: (values) => workspaceService.inviteMember(currentWorkspaceId, values),
    onSuccess: (data) => {
      const token = data?.invitation?.token;
      setInviteLink(token ? `${window.location.origin}/invite/${token}` : '');
      setLinkCopied(false);
      setInviteSuccess(t('team.invited'));
      setInviteError('');
      inviteForm.reset();
      invalidate();
    },
    onError: (err) => setInviteError(apiErrorMessage(err, t('errors.serverError'))),
  });

  const copyInviteLink = async () => {
    if (!inviteLink) return;
    setInviteError('');
    try {
      await navigator.clipboard.writeText(inviteLink);
      setLinkCopied(true);
    } catch {
      // Clipboard API unavailable (permissions / insecure context) — fall
      // back to selecting the field and copying from it (Integrations
      // pattern, UX-27); the link stays visible for manual copying.
      try {
        linkRef.current?.focus();
        linkRef.current?.select();
        if (document.execCommand('copy')) {
          setLinkCopied(true);
        } else {
          setInviteError(t('team.copyFailed'));
        }
      } catch {
        setInviteError(t('team.copyFailed'));
      }
    }
  };

  const changeRoleMutation = useMutation({
    mutationFn: ({ userId, role: newRole }) =>
      workspaceService.updateMember(currentWorkspaceId, userId, { role: newRole }),
    onSuccess: () => {
      setActionNotice(t('team.roleChanged'));
      setActionError('');
      invalidate();
    },
    onError: (err) => setActionError(apiErrorMessage(err, t('errors.serverError'))),
  });

  const removeMutation = useMutation({
    mutationFn: (userId) => workspaceService.removeMember(currentWorkspaceId, userId),
    onSuccess: () => {
      setActionNotice(t('team.removed'));
      setActionError('');
      setRemoveTarget(null);
      invalidate();
    },
    onError: (err) => setActionError(apiErrorMessage(err, t('errors.serverError'))),
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="page-title">{t('team.title')}</h1>
          <p className="page-subtitle">{t('team.subtitle')}</p>
        </div>
        {canManageTeam ? (
          <Button
            onClick={() => {
              setInviteError('');
              setInviteSuccess('');
              setInviteLink('');
              setLinkCopied(false);
              setInviteOpen(true);
            }}
          >
            <UserPlus className="h-4 w-4" aria-hidden="true" />
            {t('team.inviteMember')}
          </Button>
        ) : null}
      </div>

      {!canManageTeam ? (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">
          {t('team.cannotManage')}
        </p>
      ) : null}
      {actionError ? (
        <p
          role="alert"
          className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300"
        >
          {actionError}
        </p>
      ) : null}
      {actionNotice ? (
        <p
          role="status"
          className="rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-700 dark:bg-brand-500/10 dark:text-brand-300"
        >
          {actionNotice}
        </p>
      ) : null}

      <Card>
        <div className="border-b border-slate-100 px-4 py-3 dark:border-ink-800">
          <FilterBar
            search={{
              value: search,
              onChange: (v) => setParams({ search: v }),
              placeholder: t('common.search'),
            }}
            filters={[
              {
                key: 'role',
                label: t('team.role'),
                value: roleFilter,
                onChange: (v) => setParams({ role: v }),
                options: [
                  { value: 'all', label: t('common.all') },
                  ...ALL_ROLES.map((r) => ({ value: r, label: t(`roles.${r}`) })),
                ],
              },
            ]}
          />
        </div>

        {membersQuery.isPending ? (
          <div className="flex justify-center px-4 py-12">
            <Spinner label={t('common.loading')} />
          </div>
        ) : membersQuery.isError ? (
          <div className="px-4 py-12 text-center">
            <p role="alert" className="text-sm text-red-600 dark:text-red-400">
              {apiErrorMessage(membersQuery.error, t('errors.serverError'))}
            </p>
            <Button variant="outline" size="sm" className="mt-4" onClick={() => membersQuery.refetch()}>
              {t('common.retry')}
            </Button>
          </div>
        ) : visibleMembers.length === 0 ? (
          <EmptyState
            icon={UserPlus}
            title={t('team.noMembers')}
            description={t('team.noMembersHint')}
            action={
              canManageTeam ? (
                <Button onClick={() => setInviteOpen(true)} aria-label={t('team.inviteMemberEmptyLabel')}>
                  {t('team.inviteMember')}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('team.name')}</TableHead>
                  <TableHead>{t('team.role')}</TableHead>
                  <TableHead>{t('team.joinedAt')}</TableHead>
                  {canManageTeam ? <TableHead>{t('common.actions')}</TableHead> : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibleMembers.map((m) => {
                  const id = m.userId || m.id;
                  const roleKey = (m.role || '').toLowerCase();
                  return (
                    <TableRow key={id || m.email}>
                      <TableCell>
                        <span className="block font-medium text-slate-900 dark:text-slate-100">
                          {m.name || '—'}
                        </span>
                        <span className="block text-xs text-slate-500" dir="ltr">
                          {m.email || ''}
                        </span>
                        {m.invitedBy ? (
                          <span className="block text-xs text-slate-500">
                            {t('team.invitedBy')}: {m.invitedBy}
                          </span>
                        ) : null}
                      </TableCell>
                      <TableCell>
                        {canManageTeam && roleKey !== 'owner' ? (
                          <Select
                            value={roleKey}
                            onChange={(e) => changeRoleMutation.mutate({ userId: id, role: e.target.value })}
                            disabled={changeRoleMutation.isPending}
                            aria-label={t('team.changeRole')}
                            className="w-36"
                          >
                            {INVITABLE_ROLES.map((r) => (
                              <option key={r} value={r}>
                                {t(`roles.${r}`)}
                              </option>
                            ))}
                          </Select>
                        ) : (
                          <RoleBadge role={roleKey} label={t(`roles.${roleKey}`)} />
                        )}
                      </TableCell>
                      <TableCell>
                        {m.joinedAt ? formatDate(m.joinedAt, { locale: dateLocale(locale) }) : '—'}
                      </TableCell>
                      {canManageTeam ? (
                        <TableCell>
                          {roleKey !== 'owner' ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="text-red-600 hover:text-red-700"
                              onClick={() => setRemoveTarget(m)}
                              disabled={removeMutation.isPending}
                            >
                              {t('common.remove')}
                            </Button>
                          ) : null}
                        </TableCell>
                      ) : null}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            <Pagination meta={meta} onPageChange={(p) => setParams({ page: String(p) })} t={t} />
          </>
        )}
      </Card>

      <Modal
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        title={t('team.inviteTitle')}
        description={t('team.inviteSubtitle')}
      >
        <form
          onSubmit={inviteForm.handleSubmit((values) => inviteMutation.mutate(values))}
          className="space-y-4"
          noValidate
        >
          {inviteError ? (
            <p
              role="alert"
              className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300"
            >
              {inviteError}
            </p>
          ) : null}
          {inviteSuccess ? (
            <p
              role="status"
              className="rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-700 dark:bg-brand-500/10 dark:text-brand-300"
            >
              {inviteSuccess}
            </p>
          ) : null}
          {inviteLink ? (
            <div className="space-y-2 rounded-lg border border-slate-200 px-3 py-2 dark:border-ink-700">
              <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                {t('team.inviteLinkLabel')}
              </p>
              <div className="flex gap-2">
                <Input
                  ref={linkRef}
                  readOnly
                  value={inviteLink}
                  onFocus={(e) => e.target.select()}
                  aria-label={t('team.inviteLinkLabel')}
                  className="min-w-0 flex-1"
                />
                <Button type="button" variant="secondary" onClick={copyInviteLink}>
                  {linkCopied ? t('team.linkCopied') : t('team.copyLink')}
                </Button>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">{t('team.inviteLinkHint')}</p>
            </div>
          ) : null}
          <FormField
            label={t('team.email')}
            htmlFor="invite-email"
            error={inviteForm.formState.errors.email?.message}
            required
          >
            <Input
              id="invite-email"
              type="email"
              placeholder={t('auth.emailPlaceholder')}
              {...inviteForm.register('email')}
            />
          </FormField>
          <FormField label={t('team.role')} htmlFor="invite-role" hint={t('team.cannotInviteOwner')}>
            <Select id="invite-role" {...inviteForm.register('role')}>
              {INVITABLE_ROLES.map((r) => (
                <option key={r} value={r}>
                  {t(`roles.${r}`)} — {t(`roles.${r}Desc`)}
                </option>
              ))}
            </Select>
          </FormField>
          <p className="text-xs text-slate-500 dark:text-slate-400">{t('team.inviteHint')}</p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setInviteOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={inviteMutation.isPending}>
              {inviteMutation.isPending ? <Spinner label={t('common.loading')} /> : t('team.inviteButton')}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(removeTarget)}
        onClose={() => setRemoveTarget(null)}
        title={t('team.removeMember')}
      >
        <p className="text-sm text-slate-600 dark:text-slate-300">
          {removeTarget ? t('team.removeConfirm', { name: removeTarget.name || removeTarget.email }) : ''}
        </p>
        <ModalFooter>
          <Button variant="secondary" onClick={() => setRemoveTarget(null)}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="destructive"
            disabled={removeMutation.isPending}
            onClick={() => removeTarget && removeMutation.mutate(removeTarget.userId || removeTarget.id)}
          >
            {removeMutation.isPending ? <Spinner label={t('common.loading')} /> : t('common.remove')}
          </Button>
        </ModalFooter>
      </Modal>
    </div>
  );
}

export default Members;
