'use client';

/** One computer (§34): how it stands, what an administrator can do to it, and what has been done. */

import { useMemo, useState, type ElementType, type ReactNode } from 'react';
import { Archive, Ban, CheckCircle2, HardDrive, History, KeyRound, LogOut, Pencil, PowerOff, RotateCcw, ShieldCheck, Undo2, UserRound, Wrench } from 'lucide-react';

import { HrAccessDenied, HrDataList, HrLoader } from '@/components/hr/hr-ui';
import { Figure, FigureStrip } from '@/components/server-monitoring/figures';
import { SearchInput } from '@/components/shared/filter-bar';
import { FormDialog } from '@/components/shared/form-dialog';
import { InfoTip } from '@/components/shared/info-tip';
import { TableCard } from '@/components/shared/table-card';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { WINDOWS_AGENT_ROUTES, resolveDeviceSecurityPolicy, type WindowsDevice } from '@/lib/windows-agent';
import {
  canAssignDeviceUsers,
  canBlockDevice,
  canForceReauth,
  canManageDevices,
  canRetireDevice,
  canSignOutUser,
  canViewActivityOf,
  canViewDevices,
} from '@/lib/windows-agent-permissions';
import {
  changeDeviceMaintenanceAccess,
  fetchDevice,
  fetchDeviceActivity,
  manageDevices,
  requestDeviceAction,
  setDeviceAssignment,
  setDeviceStatus,
  setDeviceUpdateRing,
  type DeviceChanges,
  type DeviceManageAction,
  type DirectoryEntry,
} from '@/lib/windows-agent-service';
import { DeviceSecurityCard } from './device-security';
import { RING_WORDS, actionWords, changeWords } from './device-words';
import { useFleetHealth, useTickingNow, useWindowsAgent, useWindowsAgentAction, useWindowsAgentQuery } from './hooks';
import {
  AgentHeader,
  ClockTime,
  DateTime,
  DeviceStatusBadge,
  EmptyRows,
  HEALTH_LABELS,
  LoadFailed,
  Notice,
  PersonCell,
  RelativeTime,
  SessionStatusBadge,
  Value,
  dayLabel,
  relativeLabel,
} from './ui';

const CRUMBS = [{ label: 'Devices', href: WINDOWS_AGENT_ROUTES.devices }];

/** One act on this PC, waiting for a yes and — where it stops somebody working — for a reason. */
interface Question {
  title: string;
  body: string;
  /** What the message afterwards says was done. */
  done: string;
  confirm: string;
  destructive?: boolean;
  reasonRequired?: boolean;
  action: (reason: string) => Promise<unknown>;
}

export function DeviceDetail({ deviceId }: { deviceId: string }) {
  const { viewer, directory, loading } = useWindowsAgent();
  const { run, pending } = useWindowsAgentAction();
  const now = useTickingNow(30_000);

  const allowed = canViewDevices(viewer);
  const device = useWindowsAgentQuery('Loading the computer', () => fetchDevice(deviceId), [deviceId], { enabled: allowed && !loading });
  const activity = useWindowsAgentQuery('Loading the computer’s history', () => fetchDeviceActivity(deviceId), [deviceId], {
    enabled: allowed && !loading && Boolean(device.data),
  });
  const { healthOf, intervalFor, latestFor, error: healthError, retry: retryHealth } = useFleetHealth(allowed && !loading);

  const [question, setQuestion] = useState<Question | null>(null);
  const [editing, setEditing] = useState(false);

  if (loading) return <HrLoader label="Loading the computer" />;
  if (!allowed) return <HrAccessDenied what="this computer" />;

  const record = device.data;
  if (!record) {
    return (
      <div className="space-y-4">
        <AgentHeader title="Computer" icon={HardDrive} crumbs={CRUMBS} backFallback={WINDOWS_AGENT_ROUTES.devices} />
        {device.error ? (
          <LoadFailed error={device.error} onRetry={device.refresh} />
        ) : device.loading ? (
          <HrLoader label="Loading the computer" />
        ) : (
          <EmptyRows title="This computer is not in the register">The link may be old, or the record may have been removed.</EmptyRows>
        )}
      </div>
    );
  }

  const canEdit = canManageDevices(viewer);
  const refresh = () => {
    device.refresh();
    activity.refresh();
  };

  const maintenanceActive = record.maintenanceAccess?.status === 'ACTIVE' && Date.parse(record.maintenanceAccess.expiresAt) > now.getTime();
  const securityPolicy = resolveDeviceSecurityPolicy(record.securityPolicy);
  const findings = record.securityPosture?.findings?.length ?? 0;

  // Three missed reports, by this computer's own policy: the same rule the register and live board use.
  const quietAfter = intervalFor({ deviceId: record.id, departmentId: record.departmentId, userId: record.lastSeenUserId }) * 3 * 1000;
  const age = record.lastHeartbeatAt ? Math.max(0, now.getTime() - Date.parse(record.lastHeartbeatAt)) : null;
  const newest = latestFor(record);
  const outdated = healthOf(record, now).includes('OUTDATED_VERSION');
  // The status badge already says it is blocked, and the server refuses its reports while it is.
  const problems = record.status === 'BLOCKED' || record.status === 'DISABLED' ? [] : healthOf(record, now);

  return (
    <div className="space-y-4">
      <AgentHeader
        title={record.deviceName}
        icon={HardDrive}
        crumbs={CRUMBS}
        backFallback={WINDOWS_AGENT_ROUTES.devices}
        badge={<DeviceStatusBadge status={record.status} />}
        actions={
          canEdit ? (
            <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
              <Pencil className="mr-2 h-4 w-4" aria-hidden />
              Edit details
            </Button>
          ) : null
        }
      />

      {device.error ? <LoadFailed error={device.error} onRetry={device.refresh} /> : null}
      {healthError ? <LoadFailed error={healthError} onRetry={retryHealth} what="Agent policies and versions, which computers are judged against," /> : null}

      <FigureStrip label="How this computer stands" columns={4}>
        <Figure
          label="Connection"
          value={age === null ? 'Never reported' : age <= quietAfter ? 'Online' : 'Not reporting'}
          tone={age === null ? 'unknown' : age <= quietAfter ? 'healthy' : 'warning'}
          says=" "
          detail={record.lastHeartbeatAt ? `Last report ${relativeLabel(record.lastHeartbeatAt, now)}` : 'The agent has not reached the server'}
        />
        <Figure
          label="Last signed in"
          value={record.lastSeenUserName ?? 'Nobody yet'}
          detail={record.lastLoginAt ? relativeLabel(record.lastLoginAt, now) : 'No sign-in on record'}
        />
        <Figure
          label="Agent version"
          value={record.agentVersion ?? 'Unknown'}
          tone={outdated ? 'warning' : 'plain'}
          says=" "
          detail={newest ? (outdated ? `${newest} is released to its ring` : 'Newest for its ring') : 'No build is released to its ring'}
        />
        <Figure
          label="Security checks"
          value={!record.securityPosture ? 'No report' : findings === 0 ? 'Passing' : `${findings} failing`}
          tone={!record.securityPosture ? 'unknown' : findings === 0 ? 'healthy' : 'warning'}
          says=" "
          detail={
            !record.securityPosture
              ? 'Needs agent 1.4 or newer'
              : findings === 0
                ? 'Matches its controls'
                : securityPolicy.loginBlockedOnFindings
                  ? 'Sign-in is refused here'
                  : 'Reported only, nobody is locked out'
          }
        />
      </FigureStrip>

      {problems.length ? (
        <Notice title={problems.length === 1 ? 'One thing to look into' : `${problems.length} things to look into`}>
          <ul className="space-y-0.5">
            {problems.map((flag) => (
              <li key={flag}>
                <strong>{HEALTH_LABELS[flag].label}.</strong> {HEALTH_LABELS[flag].help}
              </li>
            ))}
          </ul>
        </Notice>
      ) : null}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <MachineCard record={record} now={now} />
        <ActionsCard record={record} maintenanceActive={maintenanceActive} pending={pending} onAsk={setQuestion} onChanged={refresh} run={run} />
      </div>

      <DeviceSecurityCard device={record} now={now} maintenanceActive={maintenanceActive} canEdit={canEdit} onChanged={refresh} />

      {canAssignDeviceUsers(viewer) ? (
        <AssignedUsersCard
          // A new saved list replaces whatever was ticked against the old one.
          key={(record.assignedUserIds ?? []).join('|')}
          device={record}
          directory={directory}
          onChanged={refresh}
        />
      ) : null}

      {activity.error ? <LoadFailed error={activity.error} onRetry={activity.refresh} /> : null}
      {activity.data?.sessions ? <SignInsCard sessions={activity.data.sessions} /> : null}
      {activity.data?.history ? <HistoryCard history={activity.data.history} /> : null}

      {editing ? <EditDetailsDialog device={record} onClose={() => setEditing(false)} onSaved={refresh} /> : null}
      {question ? (
        <QuestionDialog
          question={question}
          pending={pending}
          onClose={() => setQuestion(null)}
          onConfirm={async (reason) => {
            const ok = await run(question.done, () => question.action(reason), record.deviceName);
            if (!ok) return;
            setQuestion(null);
            refresh();
          }}
        />
      ) : null}
    </div>
  );
}

/* ── the computer itself ─────────────────────────────────────────────────────────────────────── */

function MachineCard({ record, now }: { record: WindowsDevice; now: Date }) {
  const memory = record.facts?.totalMemoryMb ? `${(record.facts.totalMemoryMb / 1024).toFixed(1)} GB` : null;
  return (
    <Card className="min-w-0 lg:col-span-2">
      <CardContent className="space-y-4 p-4 sm:p-5">
        <CardHeading title="Computer" info="The agent reports the Windows and hardware facts each time it starts. They cannot be edited, on the computer or here." />
        <FactGroup title="Assignment">
          <Fact label="Department"><Value>{record.departmentName}</Value></Fact>
          <Fact label="Location"><Value>{record.assignedLocation}</Value></Fact>
          <Fact label="Update ring">{RING_WORDS[record.updateRing] ?? record.updateRing}</Fact>
          <Fact label="Status since"><DateTime value={record.statusChangedAt} /></Fact>
          {record.statusReason ? <Fact label="Last note" className="sm:col-span-2">{record.statusReason}</Fact> : null}
        </FactGroup>
        <FactGroup title="Windows and hardware">
          <Fact label="Windows"><Value>{record.facts?.windowsVersion}</Value></Fact>
          <Fact label="Architecture"><Value>{record.facts?.architecture}</Value></Fact>
          <Fact label="Manufacturer"><Value>{record.facts?.manufacturer}</Value></Fact>
          <Fact label="Model"><Value>{record.facts?.model}</Value></Fact>
          <Fact label="Memory"><Value>{memory}</Value></Fact>
          <Fact label="Time zone"><Value>{record.facts?.timeZoneId}</Value></Fact>
        </FactGroup>
        <FactGroup title="Connection">
          <Fact label="Last report"><RelativeTime value={record.lastHeartbeatAt} now={now} /></Fact>
          <Fact label="Last sign-in"><DateTime value={record.lastLoginAt} /></Fact>
          <Fact label="Last sign-out"><DateTime value={record.lastLogoutAt} /></Fact>
          <Fact label="IP address"><Value className="font-mono text-xs">{record.ipAddress}</Value></Fact>
        </FactGroup>
        <FactGroup title="Identity">
          <Fact label="Hostname"><Value className="break-all font-mono text-xs">{record.facts?.hostname}</Value></Fact>
          <Fact label="Serial number"><Value className="break-all font-mono text-xs">{record.facts?.serialNumber}</Value></Fact>
          <Fact label="Machine GUID"><Value className="break-all font-mono text-xs">{record.facts?.machineGuid}</Value></Fact>
          <Fact label="Enrolled"><DateTime value={record.firstRegisteredAt} /></Fact>
          <Fact label="Enrolment code"><Value className="font-mono text-xs">{record.enrollmentCode}</Value></Fact>
          <Fact label="Credential version">{record.secretVersion ?? 1}</Fact>
        </FactGroup>
      </CardContent>
    </Card>
  );
}

function CardHeading({ title, info }: { title: string; info?: ReactNode }) {
  return (
    <div className="flex items-center gap-1.5">
      <h2 className="text-[15px] font-semibold leading-snug tracking-tight sm:text-base">{title}</h2>
      {info ? <InfoTip label={`About ${title.toLowerCase()}`}>{info}</InfoTip> : null}
    </div>
  );
}

/** One column on a phone: a machine GUID in two would push the page sideways. */
function FactGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t pt-3">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h3>
      <dl className="mt-2 grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">{children}</dl>
    </section>
  );
}

function Fact({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <div className={cn('min-w-0', className)}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 break-words text-sm">{children}</dd>
    </div>
  );
}

/* ── what can be done to it ──────────────────────────────────────────────────────────────────── */

const WINDOW_MINUTES = [
  { value: '15', label: '15 minutes' },
  { value: '30', label: '30 minutes' },
  { value: '60', label: '1 hour' },
  { value: '120', label: '2 hours' },
  { value: '240', label: '4 hours' },
];

/** The server answers a refusal as a skipped computer, not an error; here it is the only one asked about. */
async function manageOne(device: WindowsDevice, action: DeviceManageAction, options: { reason?: string; changes?: DeviceChanges } = {}): Promise<void> {
  const answer = await manageDevices({ deviceIds: [device.id], action, reason: options.reason?.trim() || null, ...(options.changes ? { changes: options.changes } : {}) });
  if (!answer.updated.includes(device.id)) throw new Error(answer.skipped[0]?.reason ?? 'The computer was not changed.');
}

function ActionsCard({
  record,
  maintenanceActive,
  pending,
  onAsk,
  onChanged,
  run,
}: {
  record: WindowsDevice;
  maintenanceActive: boolean;
  pending: boolean;
  onAsk: (question: Question) => void;
  onChanged: () => void;
  run: ReturnType<typeof useWindowsAgentAction>['run'];
}) {
  const { viewer, actor } = useWindowsAgent();
  const [minutes, setMinutes] = useState('30');
  const [account, setAccount] = useState('none');
  const canEdit = canManageDevices(viewer);
  const { status } = record;
  const inUse = status === 'ACTIVE' || status === 'MAINTENANCE';
  const accounts = record.securityPosture?.windowsAccounts ?? [];
  const length = WINDOW_MINUTES.find((entry) => entry.value === minutes)?.label ?? `${minutes} minutes`;

  const now: ReactNode[] = [];
  if (status === 'PENDING' && canEdit) {
    now.push(
      <ActionButton key="approve" icon={CheckCircle2} label="Approve this computer" disabled={pending} onClick={() => onAsk({
        title: 'Approve this computer?',
        body: 'People will be able to sign in on it from its next report.',
        done: 'Computer approved',
        confirm: 'Approve',
        action: (reason) => manageOne(record, 'APPROVE', { reason }),
      })} />,
    );
  }
  if (inUse && canSignOutUser(viewer)) {
    now.push(
      <ActionButton key="signout" icon={LogOut} label="Sign the current user out" disabled={pending} onClick={() => onAsk({
        title: 'Sign the current user out?',
        body: 'Their work session is closed properly and the sign-in screen appears. Unsaved work in other programs is not touched.',
        done: 'Sign-out requested',
        confirm: 'Sign out',
        action: (reason) => requestDeviceAction(actor, record, 'FORCE_SIGNOUT', reason.trim() || null),
      })} />,
    );
  }
  if (inUse && canForceReauth(viewer)) {
    now.push(
      <ActionButton key="reauth" icon={RotateCcw} label="Ask for the password again" disabled={pending} onClick={() => onAsk({
        title: 'Ask for the password again?',
        body: 'The agent forgets its saved sign-in. Use this when somebody has left, or a shared computer has changed hands.',
        done: 'New sign-in requested',
        confirm: 'Ask again',
        action: (reason) => requestDeviceAction(actor, record, 'FORCE_REAUTH', reason.trim() || null),
      })} />,
    );
  }

  const service: ReactNode[] = [];
  if (canEdit && (status === 'DISABLED' || status === 'MAINTENANCE' || status === 'RETIRED')) {
    service.push(
      <ActionButton key="restore" icon={Undo2} label="Put back in service" disabled={pending} onClick={() => onAsk({
        title: 'Put this computer back in service?',
        body: 'It becomes active again, and people can sign in on it from its next report.',
        done: 'Computer put back in service',
        confirm: 'Put back in service',
        action: (reason) => manageOne(record, 'RESTORE', { reason }),
      })} />,
    );
  }
  if (canEdit && status === 'ACTIVE') {
    service.push(
      <ActionButton key="maintenance" icon={Wrench} label="Mark as in maintenance" disabled={pending} onClick={() => onAsk({
        title: 'Mark this computer as in maintenance?',
        body: 'The register shows it is being worked on. People can still sign in, and nothing is unlocked on it.',
        done: 'Computer marked as in maintenance',
        confirm: 'Mark as in maintenance',
        action: (reason) => manageOne(record, 'MAINTENANCE', { reason }),
      })} />,
    );
  }
  if (canBlockDevice(viewer)) {
    if (status === 'BLOCKED') {
      service.push(
        <ActionButton key="unblock" icon={CheckCircle2} label="Unblock this computer" disabled={pending} onClick={() => onAsk({
          title: 'Unblock this computer?',
          body: 'The agent can sign people in again.',
          done: 'Computer unblocked',
          confirm: 'Unblock',
          action: (reason) => setDeviceStatus(actor, record, 'ACTIVE', reason.trim() || null),
        })} />,
      );
    } else if (status === 'ACTIVE' || status === 'MAINTENANCE' || status === 'PENDING') {
      service.push(
        <ActionButton key="block" icon={Ban} label="Block this computer" destructive disabled={pending} onClick={() => onAsk({
          title: 'Block this computer?',
          body: 'The agent can no longer sign anybody in, upload activity or show notifications. Windows itself keeps working. The person at the computer is shown your reason.',
          done: 'Computer blocked',
          confirm: 'Block',
          destructive: true,
          reasonRequired: true,
          action: (reason) => setDeviceStatus(actor, record, 'BLOCKED', reason.trim()),
        })} />,
      );
    }
  }
  if (canEdit && (status === 'ACTIVE' || status === 'MAINTENANCE')) {
    service.push(
      <ActionButton key="disable" icon={PowerOff} label="Disable this computer" destructive disabled={pending} onClick={() => onAsk({
        title: 'Disable this computer?',
        body: 'For a computer that is put away for a while. The agent stops recording on it until it is put back in service. Its history is kept.',
        done: 'Computer disabled',
        confirm: 'Disable',
        destructive: true,
        reasonRequired: true,
        action: (reason) => manageOne(record, 'DISABLE', { reason }),
      })} />,
    );
  }
  if (canRetireDevice(viewer) && status !== 'RETIRED') {
    service.push(
      <ActionButton key="retire" icon={Archive} label="Retire this computer" destructive disabled={pending} onClick={() => onAsk({
        title: 'Retire this computer?',
        body: 'For a computer that has been sold, scrapped or handed over. It leaves the register and its agent stops working. Its history is kept, and it can be found under Retired.',
        done: 'Computer retired',
        confirm: 'Retire',
        destructive: true,
        reasonRequired: true,
        action: (reason) => manageOne(record, 'RETIRE', { reason }),
      })} />,
    );
  }

  const windowOffered = canEdit && (inUse || maintenanceActive);
  if (!now.length && !service.length && !canEdit) return null;

  return (
    <Card className="min-w-0 self-start">
      <CardContent className="space-y-4 p-4 sm:p-5">
        <CardHeading title="Actions" info="Each one reaches the computer at its next report, usually within two minutes, and is written to the audit log. None of them can lock anybody out of Windows." />

        {now.length ? <div className="space-y-2">{now}</div> : null}

        {service.length ? (
          <ActionGroup title="Service">
            <div className="space-y-2">{service}</div>
          </ActionGroup>
        ) : null}

        {canEdit && status !== 'RETIRED' ? (
          <ActionGroup title="Update ring" info="Builds are released ring by ring, so a fault is met on a few computers first.">
            <Select
              value={record.updateRing}
              disabled={pending}
              onValueChange={async (value) => {
                const ring = value as WindowsDevice['updateRing'];
                if (ring === record.updateRing) return;
                if (await run('Update ring changed', () => setDeviceUpdateRing(actor, record, ring), RING_WORDS[ring])) onChanged();
              }}
            >
              <SelectTrigger aria-label="Update ring" className="text-left">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(RING_WORDS).map(([ring, words]) => (
                  <SelectItem key={ring} value={ring}>
                    {words}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </ActionGroup>
        ) : null}

        {windowOffered ? (
          <ActionGroup title="Maintenance access" info="Unlocks Task Manager for a set time. Changing or removing the agent stays blocked, and the computer locks itself again on time even with no network.">
            {maintenanceActive ? (
              <div className="space-y-2">
                <p className="text-sm">
                  Open until <DateTime value={record.maintenanceAccess?.expiresAt} />.
                </p>
                <ActionButton icon={ShieldCheck} label="End maintenance access" disabled={pending} onClick={() => onAsk({
                  title: 'End maintenance access now?',
                  body: 'Task Manager is locked again at the computer’s next security check.',
                  done: 'Maintenance access ended',
                  confirm: 'End access',
                  reasonRequired: true,
                  action: (reason) => changeDeviceMaintenanceAccess({ deviceId: record.id, action: 'REVOKE', reason: reason.trim() }),
                })} />
              </div>
            ) : (
              <div className="space-y-2">
                <Select value={minutes} onValueChange={setMinutes}>
                  <SelectTrigger aria-label="How long" className="text-left">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {WINDOW_MINUTES.map((entry) => (
                      <SelectItem key={entry.value} value={entry.value}>
                        {entry.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {accounts.length ? (
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1.5">
                      <Label htmlFor="wa-maintenance-account" className="text-xs">
                        Local administrator for that time
                      </Label>
                      <InfoTip label="About the local administrator">
                        The Windows account is added to the local Administrators group until the time is up, then removed. No password is created or stored.
                      </InfoTip>
                    </div>
                    <Select value={account} onValueChange={setAccount}>
                      <SelectTrigger id="wa-maintenance-account" className="text-left [&>span]:truncate">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">Nobody, Task Manager only</SelectItem>
                        {accounts.map((entry) => (
                          <SelectItem key={entry} value={entry}>
                            {entry}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                ) : null}
                <ActionButton icon={Wrench} label="Open maintenance access" disabled={pending} onClick={() => onAsk({
                  title: `Open maintenance access for ${length}?`,
                  body: account === 'none' ? 'Task Manager is unlocked on this computer for that time.' : `Task Manager is unlocked, and ${account} becomes a local administrator, for that time.`,
                  done: 'Maintenance access opened',
                  confirm: 'Open access',
                  reasonRequired: true,
                  action: (reason) =>
                    changeDeviceMaintenanceAccess({
                      deviceId: record.id,
                      action: 'GRANT',
                      durationMinutes: Number(minutes),
                      windowsAccount: account === 'none' ? null : account,
                      reason: reason.trim(),
                    }),
                })} />
              </div>
            )}
          </ActionGroup>
        ) : null}
      </CardContent>
    </Card>
  );
}

function ActionGroup({ title, info, children }: { title: string; info?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-2 border-t pt-3">
      <div className="flex items-center gap-1.5">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h3>
        {info ? <InfoTip label={`About ${title.toLowerCase()}`}>{info}</InfoTip> : null}
      </div>
      {children}
    </section>
  );
}

function ActionButton({ icon: Icon, label, onClick, disabled, destructive = false }: { icon: ElementType; label: string; onClick: () => void; disabled?: boolean; destructive?: boolean }) {
  return (
    <Button type="button" variant="outline" size="sm" className={cn('w-full justify-start', destructive && 'text-destructive hover:text-destructive')} onClick={onClick} disabled={disabled}>
      <Icon className="mr-2 h-4 w-4 shrink-0" aria-hidden />
      <span className="truncate">{label}</span>
    </Button>
  );
}

/** Stays open, with the reason as typed, until the act has worked. */
function QuestionDialog({ question, pending, onClose, onConfirm }: { question: Question; pending: boolean; onClose: () => void; onConfirm: (reason: string) => Promise<void> }) {
  const [reason, setReason] = useState('');
  const blocked = Boolean(question.reasonRequired) && !reason.trim();
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={question.title}
      description={question.body}
      size="md"
      submitting={pending}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" variant={question.destructive ? 'destructive' : 'default'} disabled={pending || blocked}>
            {question.confirm}
          </Button>
        </>
      }
      submitDisabled={blocked}
      onSubmit={() => onConfirm(reason)}
    >
      <div className="space-y-1.5">
        <Label htmlFor="wa-reason">{question.reasonRequired ? 'Reason' : 'Reason (optional)'}</Label>
        <Textarea id="wa-reason" value={reason} onChange={(event) => setReason(event.target.value)} rows={3} maxLength={500} required={question.reasonRequired} />
        <p className="text-xs text-muted-foreground">Kept in the audit log.</p>
      </div>
    </FormDialog>
  );
}

function EditDetailsDialog({ device, onClose, onSaved }: { device: WindowsDevice; onClose: () => void; onSaved: () => void }) {
  const { departments } = useWindowsAgent();
  const { run, pending } = useWindowsAgentAction();
  const [name, setName] = useState(device.deviceName);
  const [departmentId, setDepartmentId] = useState(device.departmentId ?? 'none');
  const [location, setLocation] = useState(device.assignedLocation ?? '');

  // Only what differs is sent, so two people editing different fields do not undo each other.
  const changes: DeviceChanges = {
    ...(name.trim() !== device.deviceName ? { deviceName: name.trim() } : {}),
    ...(departmentId !== (device.departmentId ?? 'none') ? { departmentId: departmentId === 'none' ? null : departmentId } : {}),
    ...(location.trim() !== (device.assignedLocation ?? '') ? { assignedLocation: location.trim() || null } : {}),
  };
  const unknownDepartment = device.departmentId !== null && device.departmentId !== undefined && !departments.some((entry) => entry.id === device.departmentId);

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Edit details"
      description={device.facts?.hostname ? `Hostname ${device.facts.hostname}` : undefined}
      size="md"
      submitting={pending}
      submitDisabled={!name.trim() || Object.keys(changes).length === 0}
      onSubmit={async () => {
        if (!(await run('Details saved', () => manageOne(device, 'UPDATE', { changes }), name.trim()))) return;
        onSaved();
        onClose();
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor="wa-device-name">Name</Label>
        <Input id="wa-device-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={80} required aria-invalid={!name.trim()} />
        {!name.trim() ? <p className="text-xs text-destructive">A computer needs a name.</p> : null}
      </div>
      <div className="space-y-1.5">
        <div className="flex items-center gap-1.5">
          <Label htmlFor="wa-device-department">Department</Label>
          <InfoTip label="About the department">
            Decides which department policy the computer runs. Sessions already recorded keep the department they were recorded under.
          </InfoTip>
        </div>
        <Select value={departmentId} onValueChange={setDepartmentId}>
          <SelectTrigger id="wa-device-department" className="text-left">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">Not set</SelectItem>
            {unknownDepartment ? <SelectItem value={device.departmentId as string}>{device.departmentName ?? 'A department no longer in the list'}</SelectItem> : null}
            {departments.map((department) => (
              <SelectItem key={department.id} value={department.id}>
                {department.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="wa-device-location">Location</Label>
        <Input id="wa-device-location" value={location} onChange={(event) => setLocation(event.target.value)} maxLength={120} placeholder="Head Office, 3rd floor" />
      </div>
    </FormDialog>
  );
}

/* ── who may sign in ─────────────────────────────────────────────────────────────────────────── */

const SHOWN_AT_ONCE = 200;

/**
 * Who may sign in here, with enough about each person to tell two of the same name apart. The people
 * already chosen come first and stay listed whatever is searched for: they are the ones being changed.
 */
function AssignedUsersCard({ device, directory, onChanged }: { device: WindowsDevice; directory: DirectoryEntry[]; onChanged: () => void }) {
  const { actor } = useWindowsAgent();
  const { run, pending } = useWindowsAgentAction();
  const saved = useMemo(() => device.assignedUserIds ?? [], [device.assignedUserIds]);
  const [selected, setSelected] = useState<string[]>(saved);
  const [filter, setFilter] = useState('');

  const { visible, hidden } = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    const matches = (person: DirectoryEntry) =>
      !needle || [person.name, person.employeeNo, person.designation, person.location, person.departmentName, person.email].some((field) => String(field ?? '').toLowerCase().includes(needle));
    const chosen = directory.filter((person) => selected.includes(person.id));
    const rest = directory.filter((person) => !selected.includes(person.id) && matches(person));
    return { visible: [...chosen, ...rest.slice(0, SHOWN_AT_ONCE)], hidden: Math.max(0, rest.length - SHOWN_AT_ONCE) };
  }, [directory, filter, selected]);

  const dirty = selected.length !== saved.length || selected.some((id) => !saved.includes(id));
  const inactive = selected.filter((id) => !directory.some((person) => person.id === id)).length;
  const toggle = (id: string) => setSelected((current) => (current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id]));

  return (
    <TableCard
      title="Who may sign in here"
      icon={KeyRound}
      descriptionAs="info"
      description="With nobody ticked this is a shared computer: anybody with an active SEL LIVE account can use it. Naming people makes it theirs, and everybody else is refused at sign-in. Designation, department and location come from the HR records."
      count={selected.length}
      // `natural`, so the list below owns the one scroller; TableCard's own would override its height.
      scroll="natural"
      toolbar={<SearchInput value={filter} onChange={setFilter} placeholder="Find by name, employee code, designation or location" className="sm:max-w-md" />}
      footer={
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            disabled={!dirty || pending}
            onClick={async () => {
              if (await run('Allowed people saved', () => setDeviceAssignment(actor, device, selected), device.deviceName)) onChanged();
            }}
          >
            Save
          </Button>
          {dirty ? (
            <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => setSelected(saved)}>
              Discard changes
            </Button>
          ) : null}
          <span>
            {selected.length === 0
              ? `Shared computer: nobody ${dirty ? 'will be' : 'is'} refused.`
              : `${selected.length} ${selected.length === 1 ? 'person' : 'people'} may sign in${dirty ? ' once this is saved' : ''}.`}
            {inactive ? ` ${inactive} of them no longer ${inactive === 1 ? 'has' : 'have'} an active account.` : ''}
            {hidden ? ` ${hidden} more people match; search to find them.` : ''}
          </span>
        </div>
      }
    >
      {/* The phone's cap: `maxHeightClassName` reaches only the desktop table, and an uncapped card
          list would push Save off the page. Released from `sm`, where the table scrolls itself. */}
      <div className="max-h-[26rem] overflow-y-auto overscroll-contain sm:max-h-none sm:overflow-visible">
        <HrDataList
          rows={visible}
          dense
          frameless
          // The whole row toggles; the box stops the click, or tapping it would toggle twice.
          onRowClick={(person) => toggle(person.id)}
          maxHeightClassName="sm:max-h-[24rem]"
          rowClassName={(person) => (selected.includes(person.id) ? 'bg-primary/5' : undefined)}
          columns={[
            {
              header: 'Allow',
              className: 'w-14',
              mobile: 'aside',
              cell: (person) => (
                <span onClick={(event) => event.stopPropagation()}>
                  <Checkbox checked={selected.includes(person.id)} onCheckedChange={() => toggle(person.id)} aria-label={`Allow ${person.name} to sign in on this computer`} className="h-5 w-5 sm:h-4 sm:w-4" />
                </span>
              ),
            },
            { header: 'Employee', className: 'w-24', cell: (person) => <Value className="font-mono text-xs">{person.employeeNo}</Value> },
            { header: 'Name', mobile: 'title', cell: (person) => <span className="font-medium" title={person.email || undefined}>{person.name}</span> },
            { header: 'Designation', cell: (person) => <Value>{person.designation}</Value> },
            { header: 'Department', cell: (person) => <Value>{person.department || person.departmentName}</Value> },
            { header: 'Location', cell: (person) => <Value>{person.location}</Value> },
          ]}
          empty={<EmptyRows title="Nobody matches">Search by name, employee code, designation or location.</EmptyRows>}
        />
      </div>
    </TableCard>
  );
}

/* ── what has happened on it ─────────────────────────────────────────────────────────────────── */

type Activity = Awaited<ReturnType<typeof fetchDeviceActivity>>;

function SignInsCard({ sessions }: { sessions: NonNullable<Activity['sessions']> }) {
  const { viewer, directoryById } = useWindowsAgent();
  return (
    <TableCard title="Recent sign-ins" icon={UserRound} count={sessions.length} noun="sign-in" footer={sessions.length >= 100 ? 'The newest 100 of the last 30 days are listed. The Sessions page has them all.' : undefined}>
      <HrDataList
        rows={sessions}
        dense
        frameless
        columns={[
          {
            header: 'Person',
            mobile: 'title',
            cell: (row) => {
              const open = canViewActivityOf(viewer, { userId: row.userId, departmentId: directoryById.get(row.userId)?.departmentId ?? null });
              return <PersonCell name={row.userName} href={open ? WINDOWS_AGENT_ROUTES.user(row.userId, row.workDate) : undefined} />;
            },
          },
          { header: 'Date', cell: (row) => <span className="whitespace-nowrap">{dayLabel(row.workDate)}</span> },
          { header: 'In', cell: (row) => <ClockTime value={row.loginAt} className="whitespace-nowrap" /> },
          {
            header: 'Out',
            cell: (row) =>
              row.logoutAt ? (
                <span className="whitespace-nowrap">
                  <ClockTime value={row.logoutAt} />
                  {row.logoutEstimated ? <span className="ml-1 text-xs text-amber-700">estimated</span> : null}
                </span>
              ) : (
                <span className="text-muted-foreground">Still signed in</span>
              ),
          },
          { header: 'Status', mobile: 'aside', cell: (row) => <SessionStatusBadge status={row.status} className="whitespace-nowrap" /> },
        ]}
        empty={<EmptyRows title="No sign-ins to show">Only people whose activity you may see are listed, over the last 30 days.</EmptyRows>}
      />
    </TableCard>
  );
}

function HistoryCard({ history }: { history: NonNullable<Activity['history']> }) {
  return (
    <TableCard title="History" icon={History} descriptionAs="info" description="What administrators and the agent’s own security service did to this computer, from the audit log." footer={history.length >= 50 ? 'The newest 50 changes are listed. The audit log has them all.' : undefined} count={history.length} noun="change">
      <HrDataList
        rows={history}
        dense
        frameless
        columns={[
          { header: 'What', mobile: 'title', cell: (row) => <span className="font-medium">{actionWords(row.action)}</span> },
          { header: 'When', cell: (row) => <DateTime value={row.at} /> },
          { header: 'By', cell: (row) => <Value>{row.actorName}</Value> },
          { header: 'Change', cell: (row) => <Value className="break-words">{changeWords(row)}</Value> },
          // Whole on a phone too, where a labelled line would be cut to one row.
          { header: 'Reason', mobile: 'footer', cell: (row) => (row.reason ? <span className="break-words text-muted-foreground">{row.reason}</span> : null) },
        ]}
        empty={<EmptyRows title="Nothing has been done to this computer yet" />}
      />
    </TableCard>
  );
}
