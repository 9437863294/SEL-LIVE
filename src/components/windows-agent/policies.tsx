'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { Check, ChevronsUpDown, KeyRound, Plus, SlidersHorizontal } from 'lucide-react';

import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { FilterBar, SearchInput } from '@/components/shared/filter-bar';
import { InfoTip } from '@/components/shared/info-tip';
import { StatusBadge } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { HrAccessDenied, HrDataList, HrLoader, hrDialog, type HrListColumn } from '@/components/hr/hr-ui';
import { cn } from '@/lib/utils';
import {
  AGENT_POLICY_GROUPS,
  AGENT_POLICY_KEYS,
  describePolicySource,
  isProtectedDomain,
  normalizeBlockedDomain,
  normalizeBlockedDomains,
  resolveAgentPolicy,
  type PolicyScopeKind,
  type WindowsAgentPolicy,
  type WindowsDevice,
} from '@/lib/windows-agent';
import { canManagePolicies, canViewDevices, canViewPolicies } from '@/lib/windows-agent-permissions';
import {
  NOTIFICATION_MODE_LABELS,
  SCOPE_WORDS,
  checkDraft,
  doubledScopes,
  draftOf,
  draftValue,
  fieldKind,
  limitsOf,
  policyFor,
  settingsSet,
  unitOf,
  valueText,
  type DraftValue,
  type PolicyDraft,
  type PolicyKey,
} from '@/lib/windows-agent-policy-check';
import {
  deletePolicy,
  fetchAgentApprovers,
  fetchDevices,
  fetchPolicies,
  savePolicy,
  toDate,
  type DirectoryEntry,
} from '@/lib/windows-agent-service';
import { useWindowsAgent, useWindowsAgentAction, useWindowsAgentQuery } from './hooks';
import { PersonSelect } from './person-select';
import { AgentHeader, DateTime, EmptyRows, LoadFailed, Notice, Value, dayLabel } from './ui';

/**
 * Policies (§35): the register, what an agent would really run, and who may approve stopping one.
 *
 * The unit of inheritance is the setting, not the policy. Every part of this screen follows from
 * that: the editor shows what each setting inherits until it is set here, and the preview answers
 * "what is in force on that PC, and who decided it", which no list of policies can.
 */

const SETTINGS: Record<PolicyKey, { label: string; help: string }> = {
  requireMorningLogin: {
    label: 'Show the access gate at start-up',
    help: 'The sign-in screen covers the desktop until somebody signs in to SEL LIVE. The staged rollout is described in the documentation.',
  },
  requireLoginAfterRestart: { label: 'Ask again after a restart', help: 'When off, a restart mid-morning resumes the saved sign-in without a password.' },
  idleThresholdSeconds: { label: 'Idle after', help: 'No keyboard or mouse for this long counts as idle.' },
  extendedIdleThresholdSeconds: { label: 'Extended idle after', help: 'A longer absence, shown apart from ordinary idle time. Must be longer than the idle limit.' },
  offlineGraceMinutes: { label: 'Offline grace', help: 'How long the agent may accept a saved sign-in with no network. Zero forbids offline sign-in.' },
  heartbeatIntervalSeconds: { label: 'Heartbeat every', help: 'How often a computer reports in. Shorter means a fresher live board and more database writes.' },
  activityBatchIntervalSeconds: { label: 'Upload activity every', help: 'How often recorded activity is sent. Never more often than the heartbeat.' },
  applicationTrackingEnabled: { label: 'Track foreground applications', help: 'The core of the module. Turning it off also turns off window titles, website domains and document names.' },
  windowTitleTrackingEnabled: { label: 'Record window titles', help: 'Email addresses and card numbers are removed, but a title still shows the subject of an email or the name of a document.' },
  browserDomainTrackingEnabled: { label: 'Record website domains', help: 'Time per site, such as drive.google.com for 25 minutes. Never the page, the search or what is on it. While this is off nothing is read from the address bar.' },
  documentNameTrackingEnabled: { label: 'Record document names', help: 'Which file was open in Excel, Word, AutoCAD or a PDF reader. The name only, never what is in it.' },
  notificationMode: { label: 'Desktop notifications', help: 'How alerts appear on the computer.' },
  autoUpdateEnabled: { label: 'Update the agent automatically', help: 'Only to builds released to the computer’s update ring. A compulsory build is installed even with this off.' },
  workdayStart: { label: 'Workday starts', help: 'Used to mark a late sign-in. Never used to refuse one.' },
  workdayEnd: { label: 'Workday ends', help: 'For reports only.' },
  lateLoginGraceMinutes: { label: 'Late grace', help: 'How long after the start a sign-in is still on time.' },
  lunchBreakEnabled: { label: 'Lunch break', help: 'Without it, an hour away from the desk every day is reported as unexplained idle time.' },
  lunchBreakStart: { label: 'Lunch starts', help: 'India time, the same clock as the workday.' },
  lunchBreakEnd: { label: 'Lunch ends', help: 'The break only explains time nothing else accounts for. Somebody who works through lunch is still credited with the work.' },
  allowUserPauseTracking: { label: 'Let employees pause tracking', help: 'Adds “Pause tracking” to the tray menu.' },
  websiteBlockingEnabled: { label: 'Block websites on the computer', help: 'The names below stop working in every browser on the computer. It does not stop a VPN or a bare IP address.' },
  blockSocialMediaSites: { label: 'Block the built-in social-media list', help: 'Facebook, Instagram, X, TikTok, Reddit, YouTube and about twenty more, kept up to date with the software. Release any of them with “Never block these sites”.' },
  blockedDomains: { label: 'Also block these sites', help: 'One on each line. A full address is fine: https://www.example.com/page becomes example.com. Everything under a site is blocked with it.' },
  allowedDomains: { label: 'Never block these sites', help: 'One on each line. Wins over both lists above, which is how a team whose training material is on YouTube keeps it.' },
  rawActivityRetentionDays: { label: 'Keep the detailed timeline for', help: 'Which program was open at which minute. Daily totals and attendance are kept regardless. The clean-up reads this from the company policy only.' },
  lockOnIdleEnabled: { label: 'Lock the PC when it is left unattended', help: 'A countdown comes first, then the ordinary Windows lock screen. The person signs back in with their Windows password.' },
  idleLockSeconds: { label: 'Lock after idle for', help: 'Separate from the idle limit above, which only sorts recorded time. Ten minutes survives a phone call.' },
  idleLockWarningSeconds: { label: 'Countdown before locking', help: 'How long “Are you still working?” stays on screen. Any key or mouse movement cancels it.' },
  lockOnErpWindowClose: { label: 'Closing the SEL LIVE window locks the PC', help: 'For offices where that window is the working session. It then opens by itself at sign-in.' },
  lockOnSignOut: { label: 'Signing out locks the PC', help: 'Without it, somebody can sign out and go on working with nothing recorded.' },
  requireAdminToExit: { label: 'Closing the agent needs an administrator', help: 'The tray’s Exit asks one of the people listed under “Who can approve stopping the agent” to sign in.' },
  maxSpanMinutes: { label: 'Longest activity block', help: 'How finely the day is recorded: at 10, two hours in one application is twelve rows. Higher means fewer database writes.' },
  requestTimeoutSeconds: { label: 'Give up on a request after', help: 'Raise it for a site office on a slow link. A request that times out is sent again later, so nothing is lost.' },
  reauthAfterLockSeconds: { label: 'Sign in to SEL LIVE again after locked for', help: 'At half an hour a walk to the printer resumes by itself and a lunch break asks again. Zero asks at every unlock.' },
};

/** What must be known before it is switched on. Always open: these are how people get locked out or recorded unasked. */
function warningFor(key: PolicyKey, value: DraftValue, scopeKind: PolicyScopeKind, companyDays: number): string | null {
  if (key === 'rawActivityRetentionDays') {
    return scopeKind === 'COMPANY' ? null : `This has no effect here. The clean-up reads the company policy only, which keeps ${companyDays} days.`;
  }
  if (value !== true) return null;
  switch (key) {
    case 'requireMorningLogin':
      return 'Turn this on only after sign-in and the recovery shortcut have been proven on pilot computers.';
    case 'lockOnIdleEnabled':
      return 'Prove it on pilot computers first: it can lock the screen on somebody who is reading or on a call.';
    case 'lockOnErpWindowClose':
      return 'One misplaced click on the X locks the computer.';
    case 'lockOnSignOut':
      return 'Signing out of SEL LIVE locks the whole computer.';
    case 'windowTitleTrackingEnabled':
    case 'browserDomainTrackingEnabled':
    case 'documentNameTrackingEnabled':
      return 'Enable this only under an agreed monitoring policy, and tell the people concerned first.';
    case 'websiteBlockingEnabled':
      return scopeKind === 'USER' ? 'Blocking covers the whole computer, so everybody else who uses the same one is blocked too. Set it for the company, a department or a computer instead.' : null;
    default:
      return null;
  }
}

const SOURCE_WORDS: Record<PolicyScopeKind | 'DEFAULT', string> = {
  DEFAULT: 'built-in default',
  COMPANY: 'company policy',
  DEPARTMENT: 'department policy',
  USER: 'person’s policy',
  DEVICE: 'computer’s policy',
};

const KIND_ORDER: PolicyScopeKind[] = ['COMPANY', 'DEPARTMENT', 'USER', 'DEVICE'];
const companyRetention = (policies: readonly WindowsAgentPolicy[]) =>
  resolveAgentPolicy(policies, { userId: null, deviceId: null, departmentIds: [] }).settings.rawActivityRetentionDays;

/* ── choosing a computer ─────────────────────────────────────────────────────────────────────── */

interface Fleet {
  devices: WindowsDevice[];
  loading: boolean;
  /** Why there is no list, when there is none. */
  missing: string | null;
}

/** Enough to scan; typing narrows the rest. */
const SHOWN = 60;
const deviceLine = (device: WindowsDevice) => [device.deviceName, device.departmentName, device.facts?.hostname === device.deviceName ? null : device.facts?.hostname].filter(Boolean).join(' · ');

/** One computer by name, department or hostname; its id typed by hand where the list may not be read. */
function DeviceSelect({ fleet, value, onChange, id }: { fleet: Fleet; value: string; onChange: (id: string) => void; id?: string }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');

  if (fleet.missing) {
    return (
      <div className="space-y-1">
        <Input id={id} value={value} onChange={(event) => onChange(event.target.value.trim())} placeholder="Computer id" spellCheck={false} />
        <p className="text-xs text-amber-800">{fleet.missing}</p>
      </div>
    );
  }

  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = fleet.devices.filter((device) => {
    const text = [device.deviceName, device.departmentName, device.facts?.hostname, device.assignedLocation].filter(Boolean).join(' ').toLowerCase();
    return words.every((word) => text.includes(word));
  });
  const chosen = fleet.devices.find((device) => device.id === value);
  const text = chosen ? deviceLine(chosen) : value ? 'A computer no longer in the register' : fleet.loading ? 'Loading computers…' : 'Choose a computer';
  const changeOpen = (next: boolean) => {
    setOpen(next);
    if (!next) setSearch('');
  };

  return (
    // Modal, so the list scrolls inside a dialog: the dialog's own scroll lock swallows the wheel otherwise.
    <Popover modal open={open} onOpenChange={changeOpen}>
      <PopoverTrigger asChild>
        <Button id={id} type="button" variant="outline" role="combobox" aria-expanded={open} aria-label={`Computer: ${text}`} disabled={fleet.loading} className="w-full min-w-0 justify-between gap-2 px-3 text-left font-normal">
          <span className={cn('truncate', !chosen && 'text-muted-foreground')} title={text}>
            {text}
          </span>
          <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[--radix-popover-trigger-width] min-w-[18rem] max-w-[calc(100vw-1.5rem)] p-0">
        <Command shouldFilter={false} label="Computer">
          <CommandInput placeholder="Search by name, department or hostname" value={search} onValueChange={setSearch} />
          <CommandList className="max-h-72">
            {matches.length === 0 ? <p className="px-3 py-6 text-center text-xs text-muted-foreground">No computer matches that.</p> : null}
            <CommandGroup>
              {matches.slice(0, SHOWN).map((device) => (
                <CommandItem
                  key={device.id}
                  value={device.id}
                  className="gap-2"
                  onSelect={() => {
                    onChange(device.id);
                    changeOpen(false);
                  }}
                >
                  <Check className={cn('h-4 w-4 shrink-0', device.id === value ? 'opacity-100' : 'opacity-0')} aria-hidden />
                  <span className="min-w-0 break-words">{deviceLine(device)}</span>
                </CommandItem>
              ))}
            </CommandGroup>
            {matches.length > SHOWN ? <p className="px-3 py-2 text-center text-xs text-muted-foreground">{matches.length - SHOWN} more. Type to narrow the list.</p> : null}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/** The department, person or computer a policy or a preview is about. */
function ScopeTarget({ kind, value, onChange, departments, people, fleet, id }: { kind: PolicyScopeKind; value: string; onChange: (id: string) => void; departments: { id: string; name: string }[]; people: DirectoryEntry[]; fleet: Fleet; id?: string }) {
  if (kind === 'COMPANY') return null;
  if (kind === 'USER') return <PersonSelect id={id} people={people} value={value} onChange={onChange} placeholder="Choose a person" />;
  if (kind === 'DEVICE') return <DeviceSelect id={id} fleet={fleet} value={value} onChange={onChange} />;
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id} aria-label="Department" className="text-left [&>span]:truncate">
        <SelectValue placeholder="Choose a department" />
      </SelectTrigger>
      <SelectContent>
        {departments.map((department) => (
          <SelectItem key={department.id} value={department.id}>
            {department.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/* ── the page ────────────────────────────────────────────────────────────────────────────────── */

export function PoliciesPage() {
  const { viewer, actor, departments, directory, loading } = useWindowsAgent();
  const { run } = useWindowsAgentAction();
  /** `policy` null is a new one; `found` says the form opened a policy that was already there. */
  const [editing, setEditing] = useState<{ policy: WindowsAgentPolicy | null; found?: boolean } | null>(null);
  const [deleting, setDeleting] = useState<WindowsAgentPolicy | null>(null);
  // Gone from the list at once, so the row cannot be deleted again while the list is read anew.
  const [deleted, setDeleted] = useState<string[]>([]);

  const allowed = canViewPolicies(viewer);
  const canEdit = canManagePolicies(viewer);
  const mayReadDevices = canViewDevices(viewer);

  const query = useWindowsAgentQuery('Loading policies', fetchPolicies, [], { enabled: allowed && !loading });
  const computers = useWindowsAgentQuery('Loading computers', fetchDevices, [], { enabled: allowed && mayReadDevices && !loading });

  const policies = useMemo(
    () =>
      (query.data ?? [])
        .filter((policy) => !deleted.includes(policy.id))
        .sort((left, right) => KIND_ORDER.indexOf(left.scopeKind) - KIND_ORDER.indexOf(right.scopeKind) || left.scopeLabel.localeCompare(right.scopeLabel)),
    [query.data, deleted],
  );
  const fleet: Fleet = {
    devices: computers.data ?? [],
    loading: computers.loading,
    missing: !mayReadDevices
      ? 'You may not open the device register, so the list cannot be shown. The id is at the end of the computer’s page address.'
      : computers.error
        ? 'The device register could not be read. The id is at the end of the computer’s page address.'
        : null,
  };

  if (loading) return <HrLoader label="Loading policies" />;
  if (!allowed) return <HrAccessDenied what="Windows Agent policies" />;

  const doubled = doubledScopes(policies);

  const columns: HrListColumn<WindowsAgentPolicy>[] = [
    { header: 'Applies to', mobile: 'title', cell: (row) => <span className="font-medium">{row.scopeKind === 'COMPANY' ? 'Everybody' : row.scopeLabel}</span> },
    { header: 'Kind', mobile: 'detail', cell: (row) => SCOPE_WORDS[row.scopeKind] ?? row.scopeKind },
    { header: 'Settings changed', align: 'right', mobile: 'detail', cell: (row) => <span className="tabular-nums">{settingsSet(row).length}</span> },
    {
      header: 'Which',
      className: 'hidden lg:table-cell',
      mobile: 'detail',
      cell: (row) => {
        const keys = settingsSet(row);
        if (!keys.length) return <Value />;
        const settings = resolveAgentPolicy([{ ...row, enabled: true, scopeKind: 'COMPANY' }], { userId: null, deviceId: null, departmentIds: [] }).settings;
        return (
          <span title={keys.map((key) => `${SETTINGS[key].label}: ${valueText(key, settings[key])}`).join('\n')}>
            {keys.slice(0, 2).map((key) => SETTINGS[key].label).join(', ')}
            {keys.length > 2 ? ` and ${keys.length - 2} more` : ''}
          </span>
        );
      },
    },
    { header: 'State', mobile: 'aside', cell: (row) => <StatusBadge status={row.enabled ? 'Enabled' : 'Disabled'}>{row.enabled ? 'In force' : 'Switched off'}</StatusBadge> },
    { header: 'Changed by', className: 'hidden xl:table-cell', mobile: 'detail', cell: (row) => <Value>{row.updatedByName ?? row.createdByName}</Value> },
    { header: 'Changed on', className: 'hidden md:table-cell', mobile: 'detail', cell: (row) => <DateTime value={toDate(row.updatedAt ?? row.createdAt)} /> },
    ...(canEdit
      ? [
          {
            header: '',
            align: 'right' as const,
            mobile: 'footer' as const,
            cell: (row: WindowsAgentPolicy) => (
              // The row opens the policy too; these must not open it a second time.
              <span className="flex w-full justify-end gap-1.5" onClick={(event) => event.stopPropagation()}>
                <Button size="sm" variant="outline" onClick={() => setEditing({ policy: row })}>
                  Change
                </Button>
                <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setDeleting(row)}>
                  Delete
                </Button>
              </span>
            ),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-5">
      <AgentHeader
        title="Policies"
        icon={SlidersHorizontal}
        actions={
          canEdit ? (
            <Button size="sm" disabled={!query.data} onClick={() => setEditing({ policy: null })}>
              <Plus className="mr-2 h-4 w-4" aria-hidden />
              New policy
            </Button>
          ) : null
        }
      />

      {query.error ? <LoadFailed error={query.error} onRetry={query.refresh} /> : null}
      {doubled.length ? (
        <Notice title={doubled.length === 1 ? `${doubled[0].label} has ${doubled[0].count} policies` : `${doubled.map((entry) => entry.label).join(', ')} each have more than one policy`}>
          Where both set the same thing only one of them counts, and which one is not something you chose. Keep one and delete the other.
        </Notice>
      ) : null}

      <TableCard
        title="Policy register"
        descriptionAs="info"
        description="A policy for the company, a department, a person or a computer. The narrower one wins, but only for the settings it names: everything else goes on inheriting."
        count={query.data ? policies.length : undefined}
        // The card adds the "s" itself.
        noun={policies.length === 1 ? 'policy' : 'policie'}
      >
        {query.loading ? (
          <HrLoader />
        ) : (
          <HrDataList
            rows={policies}
            columns={columns}
            dense
            frameless
            onRowClick={canEdit ? (row) => setEditing({ policy: row }) : undefined}
            empty={query.error ? <EmptyRows title="Not loaded" /> : <EmptyRows title="No policies yet">Every agent runs on the built-in defaults: applications are recorded, and the access gate, window titles and websites are off.</EmptyRows>}
          />
        )}
      </TableCard>

      {/* Without the policies a preview would show the built-in defaults as though they were in force. */}
      {query.data ? <ResolvedPreview policies={policies} departments={departments} people={directory} fleet={fleet} /> : null}

      {mayReadDevices ? <ApproversCard /> : null}

      {editing ? (
        <PolicyEditor
          key={editing.policy?.id ?? 'new'}
          policy={editing.policy}
          found={editing.found}
          policies={policies}
          departments={departments}
          people={directory}
          fleet={fleet}
          onOpen={(policy) => setEditing({ policy, found: true })}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            query.refresh();
          }}
        />
      ) : null}

      {deleting ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setDeleting(null)}
          destructive
          title={deleting.scopeKind === 'COMPANY' ? 'Delete the company policy?' : `Delete the policy for ${deleting.scopeLabel}?`}
          description={afterDeleting(deleting, policies)}
          confirmLabel="Delete policy"
          onConfirm={async () => {
            // Thrown so the dialog stays open; `run` has already said what went wrong.
            if (!(await run('Policy deleted', () => deletePolicy(actor, deleting)))) throw new Error('not deleted');
            setDeleted((current) => [...current, deleting.id]);
            query.refresh();
          }}
        />
      ) : null}
    </div>
  );
}

/** Who is left with what once a policy is gone. */
function afterDeleting(policy: WindowsAgentPolicy, policies: readonly WindowsAgentPolicy[]): string {
  const next = 'Each computer picks this up at its next heartbeat. To stop a policy for a while, switch it off instead.';
  if (policy.scopeKind === 'COMPANY') return `Everybody goes back to the built-in defaults, except where a department, person or computer has a policy of its own. ${next}`;
  const company = policies.some((entry) => entry.scopeKind === 'COMPANY' && entry.enabled && entry.id !== policy.id);
  const broader = company ? 'the company policy' : 'the built-in defaults';
  return policy.scopeKind === 'DEPARTMENT'
    ? `The people and computers of ${policy.scopeLabel} go back to ${broader}. ${next}`
    : `${policy.scopeLabel} goes back to the department’s policy where there is one, and otherwise to ${broader}. ${next}`;
}

/* ── what an agent would run ─────────────────────────────────────────────────────────────────── */

function ResolvedPreview({ policies, departments, people, fleet }: { policies: WindowsAgentPolicy[]; departments: { id: string; name: string }[]; people: DirectoryEntry[]; fleet: Fleet }) {
  const [kind, setKind] = useState<PolicyScopeKind>('COMPANY');
  const [target, setTarget] = useState('');
  /** Null until somebody chooses: then only the changes are shown whenever there are any. */
  const [onlyChanged, setOnlyChanged] = useState<boolean | null>(null);

  const departmentId =
    kind === 'DEPARTMENT' ? target : kind === 'USER' ? people.find((person) => person.id === target)?.departmentId : kind === 'DEVICE' ? fleet.devices.find((device) => device.id === target)?.departmentId : null;
  const resolved = useMemo(
    () => resolveAgentPolicy(policies, { userId: kind === 'USER' && target ? target : null, deviceId: kind === 'DEVICE' && target ? target : null, departmentIds: departmentId ? [departmentId] : [] }),
    [policies, kind, target, departmentId],
  );
  const companyDays = companyRetention(policies);

  const changed = AGENT_POLICY_KEYS.filter((key) => resolved.sources[key] !== 'DEFAULT');
  const only = onlyChanged ?? changed.length > 0;
  const groups = AGENT_POLICY_GROUPS.map((group) => ({ title: group.title, keys: only ? group.keys.filter((key) => changed.includes(key)) : group.keys })).filter((group) => group.keys.length > 0);

  return (
    <TableCard
      title="What an agent would run"
      descriptionAs="info"
      description="Several policies can reach one computer, and the answer is worked out setting by setting. On a real computer the person’s policy and the computer’s apply together, and the computer’s wins."
      scroll="natural"
      toolbar={
        <FilterBar activeCount={kind === 'COMPANY' ? 0 : 1} summary={`${changed.length} of ${AGENT_POLICY_KEYS.length} settings come from a policy`}>
          <Select
            value={kind}
            onValueChange={(value) => {
              setKind(value as PolicyScopeKind);
              setTarget('');
            }}
          >
            <SelectTrigger aria-label="Show it for" className="text-left">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="COMPANY">Anybody, company-wide</SelectItem>
              <SelectItem value="DEPARTMENT">A department</SelectItem>
              <SelectItem value="USER">A person</SelectItem>
              <SelectItem value="DEVICE">A computer</SelectItem>
            </SelectContent>
          </Select>
          {kind === 'COMPANY' ? null : (
            <div className="min-w-0 sm:w-72">
              <ScopeTarget kind={kind} value={target} onChange={setTarget} departments={departments} people={people} fleet={fleet} />
            </div>
          )}
          <div className="flex items-center gap-2">
            <Switch id="wa-preview-changed" checked={only} onCheckedChange={setOnlyChanged} />
            <Label htmlFor="wa-preview-changed" className="text-sm font-normal">
              Only what a policy changed
            </Label>
          </div>
        </FilterBar>
      }
    >
      {kind !== 'COMPANY' && !target ? (
        <EmptyRows title={`Choose a ${SCOPE_WORDS[kind].toLowerCase()}`}>Its settings, and which policy decided each one, appear here.</EmptyRows>
      ) : groups.length === 0 ? (
        <EmptyRows title="No policy changes anything here">All {AGENT_POLICY_KEYS.length} settings are the built-in defaults.</EmptyRows>
      ) : (
        <div className="space-y-5 px-4 py-4 sm:px-5">
          {groups.map((group) => (
            <section key={group.title}>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{group.title}</h3>
              <dl className="mt-1 grid grid-cols-1 gap-x-8 lg:grid-cols-2">
                {group.keys.map((key) => {
                  const source = resolved.sources[key];
                  const value = resolved.settings[key];
                  const unread = key === 'rawActivityRetentionDays' && source !== 'DEFAULT' && source !== 'COMPANY';
                  return (
                    <div key={key} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-border/60 py-1.5 text-sm">
                      <dt className="min-w-0 flex-1 basis-[12rem]" title={SETTINGS[key].help}>
                        {SETTINGS[key].label}
                      </dt>
                      <dd className="flex shrink-0 items-center gap-2">
                        <span className={cn('tabular-nums', source === 'DEFAULT' ? 'text-muted-foreground' : 'font-medium', unread && 'line-through')} title={Array.isArray(value) ? value.join('\n') : undefined}>
                          {valueText(key, value)}
                        </span>
                        {/* A badge means somebody chose this, so the page can be read by its badges alone. */}
                        {source === 'DEFAULT' ? null : (
                          <Badge variant="neutral" title={describePolicySource(source)}>
                            {SCOPE_WORDS[source]}
                          </Badge>
                        )}
                      </dd>
                      {unread ? <p className="w-full text-xs text-amber-800">Not used: the clean-up reads the company policy only, which keeps {companyDays} days.</p> : null}
                    </div>
                  );
                })}
              </dl>
            </section>
          ))}
        </div>
      )}
    </TableCard>
  );
}

/* ── who can approve stopping the agent ──────────────────────────────────────────────────────── */

/**
 * Closing the agent, removing it and stopping its service all ask one of these people to sign in. A
 * fresh installation gives the right to a role and often to no actual person, so "nobody" is a real
 * answer and is said out loud rather than shown as an empty table.
 */
function ApproversCard() {
  const approvers = useWindowsAgentQuery('Loading approvers', fetchAgentApprovers, []);
  const rows = (approvers.data?.approvers ?? []).map((approver) => ({ ...approver, id: approver.userId }));
  const roles = (approvers.data?.carryingRoles ?? []).join(' or ');

  return (
    <TableCard
      title="Who can approve stopping the agent"
      icon={KeyRound}
      descriptionAs="info"
      description={
        <>
          Closing the agent, removing it and stopping its Windows service all ask one of these people to sign in. They hold <strong>Windows Agent, Devices, Edit</strong>, the same right that covers approving a computer. Add or remove people in{' '}
          <strong>Settings, Access Management</strong>
          {roles ? (
            <>
              : the <strong>{roles}</strong> role is enough
            </>
          ) : null}
          .
        </>
      }
      count={approvers.data ? rows.length : undefined}
      noun="approver"
      scroll="natural"
    >
      {approvers.error ? (
        <LoadFailed error={approvers.error} onRetry={approvers.refresh} className="m-4" />
      ) : approvers.loading ? (
        <HrLoader />
      ) : (
        <HrDataList
          rows={rows}
          dense
          frameless
          columns={[
            { header: 'Name', mobile: 'title', cell: (row) => <span className="font-medium">{row.name}</span> },
            { header: 'Email', mobile: 'detail', cell: (row) => <Value>{row.email}</Value> },
            { header: 'Department', className: 'hidden md:table-cell', mobile: 'detail', cell: (row) => <Value>{row.departmentName}</Value> },
            {
              header: 'Through',
              mobile: 'detail',
              cell: (row) => (
                <span className="flex flex-wrap gap-1">
                  {row.via.map((source) => (
                    <Badge key={source} variant="neutral" className="font-normal">
                      {source}
                    </Badge>
                  ))}
                </span>
              ),
            },
            {
              header: 'Until',
              mobile: 'detail',
              cell: (row) =>
                row.temporaryOnly && row.expiresAt ? (
                  <span className="text-amber-800">{row.expiresAt.length === 10 ? dayLabel(row.expiresAt) : <DateTime value={row.expiresAt} />}</span>
                ) : (
                  <span className="text-muted-foreground">No end date</span>
                ),
            },
          ]}
          empty={
            <Notice title="Nobody can approve it" className="m-4">
              No active person holds the right, so an agent cannot be closed, removed or stopped on any computer.{' '}
              {roles ? (
                <>
                  Grant the <strong>{roles}</strong> role to at least two people: with one, nobody can on the day they are on leave.
                </>
              ) : (
                <>
                  No role carries <strong>Windows Agent, Devices, Edit</strong> either. Add it to a role, or grant it to a person, in Settings, Access Management.
                </>
              )}
            </Notice>
          }
        />
      )}
    </TableCard>
  );
}

/* ── the editor ──────────────────────────────────────────────────────────────────────────────── */

function PolicyEditor({
  policy,
  found = false,
  policies,
  departments,
  people,
  fleet,
  onOpen,
  onClose,
  onSaved,
}: {
  policy: WindowsAgentPolicy | null;
  /** It was opened in answer to "New policy", because this one already covers what was chosen. */
  found?: boolean;
  policies: WindowsAgentPolicy[];
  departments: { id: string; name: string }[];
  people: DirectoryEntry[];
  fleet: Fleet;
  onOpen: (policy: WindowsAgentPolicy) => void;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { actor } = useWindowsAgent();
  const { run, pending } = useWindowsAgentAction();

  const [scopeKind, setScopeKind] = useState<PolicyScopeKind>(() => policy?.scopeKind ?? (policyFor(policies, { scopeKind: 'COMPANY', scopeId: null }) ? 'DEPARTMENT' : 'COMPANY'));
  const [scopeId, setScopeId] = useState(policy?.scopeId ?? '');
  const [initial] = useState(() => ({ draft: draftOf(policy?.settings), enabled: policy?.enabled !== false }));
  const [enabled, setEnabled] = useState(initial.enabled);
  const [draft, setDraft] = useState<PolicyDraft>(initial.draft);
  const [filter, setFilter] = useState('');
  const [leaving, setLeaving] = useState(false);

  const setKeys = AGENT_POLICY_KEYS.filter((key) => draft[key] !== undefined);
  const dirty = enabled !== initial.enabled || JSON.stringify(draft) !== JSON.stringify(initial.draft);
  const scopeReady = scopeKind === 'COMPANY' || scopeId !== '';
  const existing = policy || !scopeReady ? null : policyFor(policies, { scopeKind, scopeId: scopeId || null });

  /** What each setting is without this policy: from the broader ones, and otherwise the defaults. */
  const inherited = useMemo(() => {
    const broader = policies.filter((entry) => entry.id !== policy?.id && KIND_ORDER.indexOf(entry.scopeKind) < KIND_ORDER.indexOf(scopeKind));
    const departmentId = scopeKind === 'USER' ? people.find((person) => person.id === scopeId)?.departmentId : scopeKind === 'DEVICE' ? fleet.devices.find((device) => device.id === scopeId)?.departmentId : null;
    return resolveAgentPolicy(broader, { userId: null, deviceId: null, departmentIds: departmentId ? [departmentId] : [] });
  }, [policies, policy, scopeKind, scopeId, people, fleet.devices]);
  const { problems, settings } = useMemo(() => checkDraft(draft, inherited.settings), [draft, inherited]);
  const wrong = AGENT_POLICY_KEYS.filter((key) => problems[key]);
  const companyDays = companyRetention(policies);

  const scopeLabel =
    scopeKind === 'COMPANY'
      ? 'Company'
      : (scopeKind === 'DEPARTMENT' ? departments.find((entry) => entry.id === scopeId)?.name : scopeKind === 'USER' ? people.find((entry) => entry.id === scopeId)?.name : fleet.devices.find((entry) => entry.id === scopeId)?.deviceName) ?? policy?.scopeLabel ?? scopeId;

  const chooseScope = (kind: PolicyScopeKind, id: string) => {
    const already = kind === 'COMPANY' || id ? policyFor(policies, { scopeKind: kind, scopeId: id || null }) : null;
    // Nothing typed yet is nothing to lose. With settings in the form, the notice below asks first.
    if (already && !dirty) onOpen(already);
    else {
      setScopeKind(kind);
      setScopeId(id);
    }
  };

  // Left out of the object means "inherit". Set, it starts from the value it was inheriting, so
  // switching a setting on changes nothing until a value is chosen.
  const change = (key: PolicyKey, value: DraftValue | undefined) =>
    setDraft((current) => {
      const next = { ...current };
      if (value === undefined) delete next[key];
      else next[key] = value;
      return next;
    });

  const groups = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    return AGENT_POLICY_GROUPS.map((group) => ({
      ...group,
      keys: group.keys.filter((key) => !needle || `${SETTINGS[key].label} ${SETTINGS[key].help} ${group.title}`.toLowerCase().includes(needle)),
    })).filter((group) => group.keys.length > 0);
  }, [filter]);

  const close = () => {
    if (pending) return;
    if (dirty) setLeaving(true);
    else onClose();
  };
  const save = async () => {
    const ok = await run('Policy saved', () => savePolicy(actor, { id: policy?.id, scopeKind, scopeId: scopeKind === 'COMPANY' ? null : scopeId, scopeLabel, enabled, settings, notes: policy?.notes }), 'Each computer picks it up at its next heartbeat.');
    if (ok) onSaved();
  };

  const blocked = existing
    ? 'This already has a policy.'
    : !scopeReady
      ? `Choose the ${SCOPE_WORDS[scopeKind].toLowerCase()} it applies to.`
      : wrong.length
        ? `Correct first: ${wrong.map((key) => SETTINGS[key].label).join(', ')}.`
        : !policy && setKeys.length === 0
          ? 'Set at least one setting. A policy that changes nothing has nothing to do.'
          : null;

  return (
    <>
      <Dialog open onOpenChange={(open) => !open && close()}>
        <DialogContent className={cn(hrDialog.contentTall, 'gap-4')}>
          <DialogHeader className={hrDialog.header}>
            <DialogTitle>{policy ? (scopeKind === 'COMPANY' ? 'Company policy' : `Policy for ${scopeLabel}`) : 'New policy'}</DialogTitle>
            <DialogDescription>Only the settings set here are changed. Everything else goes on inheriting.</DialogDescription>
          </DialogHeader>

          <div className={hrDialog.bodyScroll}>
            {found ? <Notice tone="blue" title={`${scopeKind === 'COMPANY' ? 'The company' : scopeLabel} already has a policy, so it was opened`}>What you save here changes that policy.</Notice> : null}

            {policy ? null : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="min-w-0 space-y-1.5">
                  <Label htmlFor="wa-policy-kind">Applies to</Label>
                  <Select value={scopeKind} onValueChange={(value) => chooseScope(value as PolicyScopeKind, '')}>
                    <SelectTrigger id="wa-policy-kind">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="COMPANY">Everybody</SelectItem>
                      <SelectItem value="DEPARTMENT">A department</SelectItem>
                      <SelectItem value="USER">One person</SelectItem>
                      <SelectItem value="DEVICE">One computer</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {scopeKind === 'COMPANY' ? null : (
                  <div className="min-w-0 space-y-1.5">
                    <Label htmlFor="wa-policy-target">{SCOPE_WORDS[scopeKind]}</Label>
                    <ScopeTarget id="wa-policy-target" kind={scopeKind} value={scopeId} onChange={(id) => chooseScope(scopeKind, id)} departments={departments} people={people} fleet={fleet} />
                  </div>
                )}
              </div>
            )}

            {existing ? (
              <Notice
                title={`${scopeKind === 'COMPANY' ? 'The company' : scopeLabel} already has a policy`}
                action={
                  <Button type="button" size="sm" variant="outline" onClick={() => onOpen(existing)}>
                    Open that policy
                  </Button>
                }
              >
                There is one policy for each. Opening it leaves behind what you have set here.
              </Notice>
            ) : null}

            <div className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5">
              <div className="flex min-w-0 items-center gap-1.5">
                <Label htmlFor="wa-policy-enabled">Policy in force</Label>
                <InfoTip label="About “Policy in force”" className="hr-inline-action">Switch it off to suspend the whole policy without losing what it says.</InfoTip>
              </div>
              <Switch id="wa-policy-enabled" checked={enabled} onCheckedChange={setEnabled} className="!min-h-0" />
            </div>
            {enabled ? null : <Notice>While it is switched off, nothing below reaches any computer.</Notice>}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <SearchInput value={filter} onChange={setFilter} placeholder="Find a setting" className="w-full sm:w-72" />
              <span className="text-xs text-muted-foreground">{setKeys.length === 0 ? 'Changes nothing yet' : `Changes ${setKeys.length} of ${AGENT_POLICY_KEYS.length} settings`}</span>
            </div>

            {groups.length === 0 ? <EmptyRows title="No setting matches">Clear the box to see all {AGENT_POLICY_KEYS.length}.</EmptyRows> : null}

            {groups.map((group) => {
              const here = AGENT_POLICY_GROUPS.find((entry) => entry.title === group.title)?.keys.filter((key) => draft[key] !== undefined).length ?? 0;
              return (
                <section key={group.title} className="space-y-2 pt-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold">{group.title}</h3>
                    <InfoTip label={`About “${group.title}”`} className="hr-inline-action">{group.description}</InfoTip>
                    {here > 0 ? <Badge variant="neutral">{here} set here</Badge> : null}
                  </div>
                  <div className="divide-y rounded-lg border">
                    {group.keys.map((key) => (
                      <SettingRow
                        key={key}
                        setting={key}
                        value={draft[key]}
                        problem={problems[key]}
                        warning={draft[key] === undefined ? null : warningFor(key, draft[key], scopeKind, companyDays)}
                        inherited={`${valueText(key, inherited.settings[key])}, ${SOURCE_WORDS[inherited.sources[key]]}`}
                        onSet={(on) => change(key, on ? draftValue(inherited.settings[key]) : undefined)}
                        onChange={(value) => change(key, value)}
                      />
                    ))}
                  </div>
                </section>
              );
            })}
          </div>

          <DialogFooter className={cn(hrDialog.footer, 'items-center')}>
            {/* Why Save is off, where the button is: the setting itself may be scrolled away or filtered out. */}
            {blocked ? (
              <p className={cn('min-w-0 text-xs max-sm:col-span-2 sm:mr-auto', wrong.length || existing ? 'text-destructive' : 'text-muted-foreground')} role="status">
                {blocked}
              </p>
            ) : null}
            <Button type="button" variant="outline" onClick={close} disabled={pending}>
              Cancel
            </Button>
            <Button type="button" onClick={save} disabled={pending || blocked !== null || (policy !== null && !dirty)}>
              Save policy
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog open={leaving} onOpenChange={setLeaving} title="Leave without saving?" description="What you changed in this policy will be lost." confirmLabel="Leave" cancelLabel="Keep editing" destructive onConfirm={onClose} />
    </>
  );
}

/** One setting: what it inherits until it is set here, and then its own value. */
function SettingRow({ setting, value, problem, warning, inherited, onSet, onChange }: { setting: PolicyKey; value: DraftValue | undefined; problem?: string; warning: string | null; inherited: string; onSet: (on: boolean) => void; onChange: (value: DraftValue) => void }) {
  const { label, help } = SETTINGS[setting];
  const id = `wa-set-${setting}`;
  const set = value !== undefined;
  return (
    <div className={cn('px-3 py-2.5', set && 'bg-primary/5')}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-1.5">
            <Label htmlFor={set ? id : `${id}-on`} className="text-sm font-medium leading-snug">
              {label}
            </Label>
            <InfoTip label={`About “${label}”`} className="hr-inline-action">{help}</InfoTip>
          </div>
          {set ? null : <p className="mt-0.5 text-xs text-muted-foreground">Inherits: {inherited}</p>}
        </div>
        <Switch id={`${id}-on`} checked={set} onCheckedChange={onSet} aria-label={`Set “${label}” in this policy`} className="mt-0.5 !min-h-0" />
      </div>
      {set ? (
        <div className="mt-2 space-y-1.5">
          <SettingField id={id} setting={setting} value={value} invalid={Boolean(problem)} onChange={onChange} />
          {problem ? (
            <p id={`${id}-problem`} className="text-xs font-medium text-destructive" role="alert">
              {problem}
            </p>
          ) : null}
          {warning ? <p className="text-xs leading-snug text-amber-800">{warning}</p> : null}
        </div>
      ) : null}
    </div>
  );
}

function SettingField({ id, setting, value, invalid, onChange }: { id: string; setting: PolicyKey; value: DraftValue; invalid: boolean; onChange: (value: DraftValue) => void }): ReactNode {
  const kind = fieldKind(setting);
  const described = { id, 'aria-invalid': invalid || undefined, 'aria-describedby': invalid ? `${id}-problem` : undefined };

  if (kind === 'switch' || kind === 'choice') {
    const options: [string, string][] = kind === 'switch' ? [['true', 'On'], ['false', 'Off']] : Object.entries(NOTIFICATION_MODE_LABELS);
    return (
      <Select value={String(value)} onValueChange={(next) => onChange(kind === 'switch' ? next === 'true' : next)}>
        <SelectTrigger id={id} className={kind === 'switch' ? 'w-28' : 'w-full sm:w-64'}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map(([key, text]) => (
            <SelectItem key={key} value={key}>
              {text}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }

  if (kind === 'domains') {
    const lines = Array.isArray(value) ? value : [];
    return (
      <div className="space-y-2">
        <Textarea {...described} className="max-w-xl font-mono text-xs" rows={4} value={lines.join('\n')} onChange={(event) => onChange(event.target.value.split(/\r?\n/))} placeholder={'example.com\nanother-site.in'} spellCheck={false} />
        <DomainListNote lines={lines} blocking={setting === 'blockedDomains'} />
      </div>
    );
  }

  if (kind === 'clock') return <Input {...described} type="time" className="w-36" value={String(value)} onChange={(event) => onChange(event.target.value)} />;

  const limits = limitsOf(setting);
  const unit = unitOf(setting);
  const typed = String(value).trim();
  const human = !invalid && typed ? valueText(setting, Number(typed)) : null;
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
      <Input {...described} className="w-28" inputMode="numeric" autoComplete="off" value={String(value)} onChange={(event) => onChange(event.target.value)} />
      {unit ? <span>{unit}</span> : null}
      {/* "900 seconds" is not something anybody pictures; "= 15 min" is. */}
      {human && human !== `${typed} ${unit}` ? <span className="font-medium tabular-nums">= {human}</span> : null}
      {limits ? (
        <span className="text-xs text-muted-foreground">
          {limits.min.toLocaleString('en-IN')} to {limits.max.toLocaleString('en-IN')}
        </span>
      ) : null}
    </div>
  );
}

/**
 * What will and will not happen to the sites somebody just typed. A line that cannot be a site is
 * dropped when the policy is saved, and a name Windows or SEL LIVE needs is refused: said nowhere
 * else, both leave a policy that does not do what it says.
 */
function DomainListNote({ lines, blocking }: { lines: readonly string[]; blocking: boolean }) {
  const typed = lines.map((line) => line.trim()).filter(Boolean);
  if (typed.length === 0) return null;
  const unusable = typed.filter((line) => normalizeBlockedDomain(line) === null);
  const sites = normalizeBlockedDomains(typed);
  const refused = blocking ? sites.filter((site) => isProtectedDomain(site)) : [];
  const used = sites.filter((site) => !refused.includes(site));

  return (
    <div className="space-y-1 break-words text-xs">
      <p className="text-muted-foreground">
        {used.length} {used.length === 1 ? 'site' : 'sites'} will be used{used.length ? <>: <span className="font-mono">{used.join(', ')}</span></> : null}
      </p>
      {unusable.length ? (
        <p className="text-amber-800">
          Not a site, so left out: <span className="font-mono">{unusable.join(', ')}</span>
        </p>
      ) : null}
      {refused.length ? (
        <p className="text-destructive">
          Cannot be blocked, because Windows or SEL LIVE needs it to reach this computer: <span className="font-mono">{refused.join(', ')}</span>
        </p>
      ) : null}
    </div>
  );
}
