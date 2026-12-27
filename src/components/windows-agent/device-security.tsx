'use client';

/** One PC's security controls: what SEL LIVE asks for, and what the PC says came of it. */

import { useMemo, useState } from 'react';
import { ChevronDown, ShieldCheck } from 'lucide-react';

import { InfoTip } from '@/components/shared/info-tip';
import { StatusBadge } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import {
  WINDOWS_DEVICE_SECURITY_POLICY,
  describeSecurityFinding,
  resolveDeviceSecurityPolicy,
  type WindowsDevice,
  type WindowsDeviceSecurityPolicy,
  type WindowsDeviceSecurityPosture,
} from '@/lib/windows-agent';
import { changeDeviceSecurityPolicy } from '@/lib/windows-agent-service';
import { useWindowsAgentAction } from './hooks';
import { DateTime, RelativeTime } from './ui';

/**
 * Folded away until asked for.
 *
 * Ten controls and their reported states are the longest thing on the device page and not what most
 * visits are for. The closed card still says how the PC stands, so a failing check needs no click.
 */
export function DeviceSecurityCard({
  device,
  now,
  maintenanceActive,
  canEdit,
  onChanged,
}: {
  device: WindowsDevice;
  now: Date;
  maintenanceActive: boolean;
  canEdit: boolean;
  onChanged: () => void;
}) {
  const [open, setOpen] = useState(false);
  const policy = resolveDeviceSecurityPolicy(device.securityPolicy);
  const findings = device.securityPosture?.findings ?? [];
  const summary: { text: string; tone: 'success' | 'warning' | 'neutral' } = !device.securityPosture
    ? { text: 'No report yet', tone: 'neutral' }
    : findings.length === 0
      ? { text: 'Compliant', tone: 'success' }
      : { text: `${findings.length} ${findings.length === 1 ? 'check' : 'checks'} failing`, tone: 'warning' };
  const enforced = SECURITY_CONTROL_ROWS.filter((control) => (control.inverted ? !policy[control.key] : policy[control.key])).length;

  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <Card className="min-w-0">
        <CollapsibleTrigger asChild>
          <button type="button" className="flex w-full items-start gap-3 p-4 text-left sm:px-5" aria-expanded={open}>
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-semibold leading-snug sm:text-base">Device security</span>
              <span className="mt-0.5 block text-xs text-muted-foreground sm:text-[13px]">
                {open
                  ? 'The tick is what SEL LIVE asks for. The badge is what the computer reported at its last check.'
                  : `${enforced} of ${SECURITY_CONTROL_ROWS.length} controls are enforced on this computer.`}
              </span>
            </span>
            <StatusBadge status={summary.text} tone={summary.tone}>
              {summary.text}
            </StatusBadge>
            <ChevronDown className={cn('mt-0.5 h-4 w-4 shrink-0 transition-transform', open && 'rotate-180')} aria-hidden />
          </button>
        </CollapsibleTrigger>

        <CollapsibleContent>
          <CardContent className="space-y-3 px-4 pb-4 pt-0 sm:px-5">
            <DeviceSecurityControls
              // Unsaved ticks survive a refresh of the page, and go once the saved policy changes.
              key={JSON.stringify(policy)}
              device={device}
              initialPolicy={policy}
              posture={device.securityPosture}
              maintenanceActive={maintenanceActive}
              canEdit={canEdit}
              onChanged={onChanged}
            />

            {findings.length ? (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900">
                <p className="text-sm font-medium">
                  {policy.loginBlockedOnFindings
                    ? 'Nobody can sign in on this computer until these are fixed'
                    : 'Reported, and nobody is locked out'}
                </p>
                <ul className="mt-1.5 space-y-1 text-xs">
                  {findings.map((finding) => (
                    <li key={finding} className="flex gap-1.5">
                      <span aria-hidden>•</span>
                      <span>{describeSecurityFinding(finding)}</span>
                    </li>
                  ))}
                </ul>
                {policy.loginBlockedOnFindings ? (
                  <p className="mt-2 text-xs">
                    Switch off <strong>Refuse sign-in when checks fail</strong> above to let people
                    work while these are dealt with.
                  </p>
                ) : null}
              </div>
            ) : device.lastSecurityCheckAt ? (
              <p className="text-xs text-muted-foreground">
                Last checked <RelativeTime value={device.lastSecurityCheckAt} now={now} />. Nothing
                has drifted from the policy above.
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">
                Waiting for the first security report. Agents older than 1.4 cannot make one, so the
                badges stay at “No report yet” until this computer is updated. Nobody is locked out in
                the meantime.
              </p>
            )}

            <p className="text-xs text-muted-foreground">
              The audit log is always kept and cannot be switched off here.
            </p>
          </CardContent>
        </CollapsibleContent>

        {/* Outside the fold: an open maintenance window is a temporary hole in the lockdown, and must
            not be a click away from being noticed. */}
        {maintenanceActive && device.maintenanceAccess ? (
          <div className="mx-4 mb-4 rounded-md border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900 sm:mx-5">
            <p className="font-medium">Temporary maintenance access is active</p>
            <p className="mt-1 text-xs">
              Task Manager is available until <DateTime value={device.maintenanceAccess.expiresAt} />.
              {' '}Approved by {device.maintenanceAccess.grantedByName}: {device.maintenanceAccess.reason}
              {device.maintenanceAccess.temporaryLocalAdmin && device.maintenanceAccess.windowsAccount
                ? ` Temporary local admin: ${device.maintenanceAccess.windowsAccount}.`
                : ''}
            </p>
          </div>
        ) : null}
      </Card>
    </Collapsible>
  );
}

/**
 * What the PC reports about one control, phrased for the person reading it.
 *
 * `ok` drives the badge tone, and `neutral` separates "nothing to worry about" from "this is
 * good": a control switched off on purpose must not look like a passing check, or a page full of
 * green says the machine is locked down when nothing is enforced at all.
 */
type ControlState = { text: string; ok?: boolean; neutral?: boolean };

type SecurityControl = {
  key: Exclude<keyof WindowsDeviceSecurityPolicy, 'enforcementIntervalSeconds' | 'auditRequired'>;
  label: string;
  description: string;
  /** The description stays open on the row instead of behind an (i): it says the check cannot pass yet. */
  cannotPassYet?: boolean;
  inverted?: boolean;
  /**
   * The SYSTEM service can bring this into compliance on its own, on its next pass.
   *
   * Which makes a failing measurement of it temporary rather than a lockout, and is why the
   * device page warns about the others and merely notes these. The server side of the same
   * distinction is `securityPolicyChangedAt`, which stops the catch-up window refusing anybody.
   */
  selfApplied?: boolean;
  /**
   * How this control stands on this PC right now.
   *
   * Every control has one, including the few Windows cannot measure — "enforced by the installer"
   * is a truthful answer and an empty cell is not. Before this, the page showed the assigned
   * policy in one grid and the measured posture in another, in two visual languages, so the two
   * questions an administrator actually has — what did we ask for, and did it happen — had to be
   * answered by reading two lists and matching the labels up by eye.
   */
  state: (input: {
    policy: WindowsDeviceSecurityPolicy;
    posture: WindowsDeviceSecurityPosture | null | undefined;
    maintenanceActive: boolean;
  }) => ControlState;
};

/** "On, and the PC agrees" / "On, and it has not happened" / "No report yet". */
function reportedFlag(
  enforced: boolean,
  measured: boolean | null | undefined,
  labels: { yes: string; no: string },
): ControlState {
  if (!enforced) return { text: 'Not enforced', neutral: true };
  if (measured === true) return { text: labels.yes, ok: true };
  if (measured === false) return { text: labels.no, ok: false };
  return { text: 'No report yet', neutral: true };
}

const SECURITY_CONTROL_ROWS: SecurityControl[] = [
  {
    key: 'loginBlockedOnFindings',
    label: 'Refuse sign-in when checks fail',
    // First in the list because it decides what all the others below it *do*. Off by default:
    // with it on and the strict baseline, a sign-in needs signed agent binaries — and the agent
    // is not code-signed yet, so switching this on before a device reports clean locks the
    // people who use it out of their own computer.
    description: 'Off by default. Until this is on, failed checks are reported here and nobody is locked out.',
    state: ({ policy, posture }) => {
      if (!policy.loginBlockedOnFindings) return { text: 'Reporting only', neutral: true };
      const failing = posture?.findings?.length ?? 0;
      return failing > 0
        ? { text: 'Sign-in refused now', ok: false }
        : { text: 'Refused if a check fails', ok: true };
    },
  },
  {
    key: 'taskManagerLocked',
    selfApplied: true,
    label: 'Lock Task Manager',
    description: 'Prevents local users opening Task Manager.',
    state: ({ policy, posture, maintenanceActive }) => {
      if (!policy.taskManagerLocked) return { text: 'Not enforced', neutral: true };
      if (maintenanceActive) return { text: 'Temporarily open', ok: false };
      return reportedFlag(true, posture?.taskManagerLocked, { yes: 'Locked', no: 'Not locked' });
    },
  },
  {
    key: 'agentStopBlocked',
    selfApplied: true,
    label: 'Block SEL Agent service stop',
    description: 'Removes the administrator SERVICE_STOP right.',
    state: ({ policy, posture }) =>
      reportedFlag(policy.agentStopBlocked, posture?.agentStopBlocked, { yes: 'Blocked', no: 'Can be stopped' }),
  },
  {
    key: 'serviceModificationBlocked',
    selfApplied: true,
    label: 'Block service modification',
    description: 'Prevents reconfiguration, deletion and service ACL changes.',
    state: ({ policy, posture }) =>
      reportedFlag(policy.serviceModificationBlocked, posture?.serviceModificationBlocked, {
        yes: 'Blocked',
        no: 'Can be changed',
      }),
  },
  {
    key: 'uninstallBlocked',
    label: 'Block agent uninstall',
    description: 'Requires SEL LIVE approval before removal.',
    // Enforced by the installer at the moment somebody tries it, so there is nothing for the
    // service to measure between attempts. Saying where it is enforced beats an empty cell.
    state: ({ policy }) => policy.uninstallBlocked
      ? { text: 'Approval needed', ok: true }
      : { text: 'Not enforced', neutral: true },
  },
  {
    key: 'monitoringPolicyLocallyMutable',
    label: 'Block local monitoring-policy changes',
    description: 'Keeps monitoring configuration server-only.',
    inverted: true,
    state: ({ policy }) => policy.monitoringPolicyLocallyMutable
      ? { text: 'Local changes allowed', neutral: true }
      : { text: 'Server only', ok: true },
  },
  {
    key: 'signedAgentBinariesRequired',
    label: 'Require signed agent binaries',
    cannotPassYet: true,
    // Says out loud that it cannot pass yet. Ticking this beside "refuse sign-in" is a permanent
    // lockout rather than a temporary one, and the difference was invisible here.
    description: 'Cannot pass until the installer is signed with the company code-signing certificate — no build is signed yet, so every PC reports this as failing.',
    state: ({ policy, posture }) =>
      reportedFlag(policy.signedAgentBinariesRequired, posture?.agentBinariesSigned, {
        yes: 'Signed',
        no: 'Unsigned',
      }),
  },
  {
    key: 'signedAppControlPolicyRequired',
    label: 'Require signed app-control policy',
    cannotPassYet: true,
    description: 'Cannot pass until a signed, enforced Windows App Control (WDAC) policy is deployed to this PC. The agent deliberately does not create one — that signing key belongs in deployment infrastructure, not on every endpoint.',
    state: ({ policy, posture }) =>
      reportedFlag(policy.signedAppControlPolicyRequired, posture?.signedAppControlPolicyActive, {
        yes: 'Active',
        no: 'Not active',
      }),
  },
  {
    key: 'secureBootRequired',
    label: 'Require Secure Boot',
    description: 'Reports the device non-compliant when Secure Boot is off or unreadable.',
    state: ({ policy, posture }) => {
      if (!policy.secureBootRequired) return { text: 'Not enforced', neutral: true };
      if (posture?.secureBootEnabled === true) return { text: 'On', ok: true };
      if (posture?.secureBootEnabled === false) return { text: 'Off in firmware', ok: false };
      // Null is genuinely different from false: a legacy-boot PC cannot report the flag at all.
      return posture ? { text: 'Unreadable', ok: false } : { text: 'No report yet', neutral: true };
    },
  },
  {
    key: 'tamperMonitoringEnabled',
    label: 'Monitor tamper events',
    description: 'Writes drift and restoration events to the audit trail.',
    state: ({ policy }) => policy.tamperMonitoringEnabled
      ? { text: 'Audited', ok: true }
      : { text: 'Not monitored', neutral: true },
  },
];

/**
 * The security controls: what was asked for, and what the PC says came of it.
 *
 * ── One list, because they are one question ───────────────────────────────────────────────────
 *
 * This used to be two blocks stacked on top of each other — a grid of ten checkboxes for the
 * policy, then a grid of ten badges for the posture — with the same ten controls in a different
 * order and different words in each. Reading it meant matching label to label by eye to find out
 * whether "Require Secure Boot" had actually taken effect, and the two grids disagreed about how
 * to say the same thing ("SIGNED" against "Require signed agent binaries").
 *
 * Merged, each row carries the switch and the answer, so the page is scannable down one column:
 * anything not green is either deliberately off or not happening.
 */
function DeviceSecurityControls({
  device,
  initialPolicy,
  posture,
  maintenanceActive,
  canEdit,
  onChanged,
}: {
  device: WindowsDevice;
  initialPolicy: WindowsDeviceSecurityPolicy;
  posture: WindowsDeviceSecurityPosture | null | undefined;
  maintenanceActive: boolean;
  canEdit: boolean;
  onChanged: () => Promise<void> | void;
}) {
  const { run, pending } = useWindowsAgentAction();
  const [policy, setPolicy] = useState(initialPolicy);
  const [reason, setReason] = useState('');
  const dirty = JSON.stringify(policy) !== JSON.stringify(initialPolicy);

  /**
   * What the *unsaved* policy would do to the next person who tries to sign in here.
   *
   * ── The mistake this exists to catch ─────────────────────────────────────────────────────────
   *
   * Ticking "Refuse sign-in when checks fail" beside a check this PC is currently failing locks
   * every user out of it at their next sign-in, and there was nothing on the way to Save that
   * said so — the first anybody heard of it was somebody ringing to say the agent would not let
   * them in. Two of these checks cannot pass at all yet (the agent files are not code-signed and
   * no signed App Control policy is deployed), so it is not a hypothetical.
   *
   * The same function the gate uses, run against the pending switches with `assumeEnforced`, so
   * this warning cannot promise something different from what the server then does.
   */
  const { blocking, catchingUp } = useMemo(() => {
    const failing = SECURITY_CONTROL_ROWS.filter((control) => {
      const stored = policy[control.key];
      const wanted = control.inverted ? !stored : stored;
      if (!wanted) return false;
      return control.state({ policy, posture, maintenanceActive }).ok === false;
    });
    return {
      // What the PC cannot clear by itself. These refuse sign-ins for as long as they last.
      blocking: failing.filter((control) => !control.selfApplied),
      // What the SYSTEM service applies on its next pass, after which the check passes. The
      // server's grace period covers exactly this window, so it is a note, not a warning —
      // a red alert for something that fixes itself in forty seconds is how an administrator
      // learns to click through the one that matters.
      catchingUp: failing.filter((control) => control.selfApplied),
    };
  }, [policy, posture, maintenanceActive]);

  const wouldLockOut = policy.loginBlockedOnFindings && blocking.length > 0;
  const [acknowledged, setAcknowledged] = useState(false);
  const [baselineUsed, setBaselineUsed] = useState(false);

  /**
   * Every control on, except the two no PC can pass: there is no code-signing certificate and no App
   * Control policy yet. They keep whatever this PC already has, and the note under the button says so.
   */
  const applyStrictBaseline = () => {
    setPolicy((current) => ({
      ...WINDOWS_DEVICE_SECURITY_POLICY,
      signedAgentBinariesRequired: current.signedAgentBinariesRequired,
      signedAppControlPolicyRequired: current.signedAppControlPolicyRequired,
    }));
    setBaselineUsed(true);
  };

  return (
    <div className="space-y-3">
      <div className="divide-y overflow-hidden rounded-lg border">
        {SECURITY_CONTROL_ROWS.map((control) => {
          const stored = policy[control.key];
          const enabled = control.inverted ? !stored : stored;
          // Reported against the *saved* policy, not the unsaved switches: a switch flipped a
          // second ago has not reached the PC, and showing it as though it had would be the one
          // lie this page cannot afford.
          const state = control.state({ policy: initialPolicy, posture, maintenanceActive });

          return (
            <div key={control.key} className="flex items-start gap-3 p-3">
              <Checkbox
                className="mt-0.5 shrink-0"
                checked={enabled}
                onCheckedChange={(checked) => {
                  const next = checked === true;
                  setPolicy((current) => ({
                    ...current,
                    [control.key]: control.inverted ? !next : next,
                  }));
                }}
                disabled={pending || !canEdit}
                aria-label={control.label}
              />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <p className="text-sm font-medium leading-snug">{control.label}</p>
                    {control.cannotPassYet ? null : <InfoTip label={`About ${control.label.toLowerCase()}`}>{control.description}</InfoTip>}
                  </div>
                  <StatusBadge
                    status={state.text}
                    tone={state.neutral ? 'neutral' : state.ok ? 'success' : 'warning'}
                  >
                    {state.text}
                  </StatusBadge>
                </div>
                {control.cannotPassYet ? <p className="mt-1 text-xs leading-snug text-muted-foreground">{control.description}</p> : null}
              </div>
            </div>
          );
        })}
      </div>

      {canEdit && wouldLockOut ? (
        <div className="rounded-lg border border-rose-300 bg-rose-50 p-3 text-rose-900">
          <p className="text-sm font-semibold">
            Saving this will stop anybody signing in on this computer
          </p>
          <p className="mt-1 text-xs">
            “Refuse sign-in when checks fail” is on, and this PC cannot pass{' '}
            {blocking.length === 1 ? 'a check it is being asked for' : `${blocking.length} of the checks it is being asked for`}.
            Everyone who uses it — including you — will be refused at the agent sign-in until{' '}
            {blocking.length === 1 ? 'it is resolved' : 'they are resolved'}:
          </p>
          <ul className="mt-1.5 space-y-1 text-xs">
            {blocking.map((control) => (
              <li key={control.key} className="flex gap-1.5">
                <span aria-hidden>•</span>
                <span>
                  <strong>{control.label}</strong> — {control.description}
                </span>
              </li>
            ))}
          </ul>
          <label className="mt-2.5 flex cursor-pointer items-start gap-2 text-xs font-medium">
            <Checkbox
              className="mt-0.5 shrink-0"
              checked={acknowledged}
              onCheckedChange={(value) => setAcknowledged(value === true)}
              aria-label="I understand this will refuse sign-ins on this computer"
            />
            <span>
              I understand. Sign-ins here will be refused until these are resolved, and they are
              cleared either by resolving them or by switching that control off again.
            </span>
          </label>
        </div>
      ) : null}

      {canEdit && policy.loginBlockedOnFindings && !wouldLockOut && catchingUp.length > 0 ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
          <strong>
            {catchingUp.length === 1 ? 'One control has' : `${catchingUp.length} controls have`} not
            been applied on this PC yet:
          </strong>{' '}
          {catchingUp.map((control) => control.label).join(', ')}. The SEL LIVE service applies{' '}
          {catchingUp.length === 1 ? 'it' : 'them'} on its next security pass — within about a
          minute — and sign-ins are not refused while it catches up.
        </div>
      ) : null}

      {canEdit ? (
        <div className="grid grid-cols-1 gap-2 rounded-lg border bg-muted/20 p-3 md:grid-cols-[1fr_auto_auto] md:items-end">
          <div className="space-y-1.5">
            <Label htmlFor={`security-policy-reason-${device.id}`} className="text-xs">
              Reason for this change
            </Label>
            <Input
              id={`security-policy-reason-${device.id}`}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Required for the audit log"
              disabled={pending}
            />
          </div>
          <Button
            variant="outline"
            disabled={pending}
            onClick={applyStrictBaseline}
          >
            Strict baseline
          </Button>
          <Button
            // The acknowledgement gates the save only when the save would lock people out.
            // Everything else stays one click, because a confirmation on every change is a
            // confirmation nobody reads by the time it matters.
            variant={wouldLockOut ? 'destructive' : 'default'}
            disabled={pending || !dirty || !reason.trim() || (wouldLockOut && !acknowledged)}
            onClick={() => run('Device security policy updated', async () => {
              await changeDeviceSecurityPolicy({ deviceId: device.id, policy, reason: reason.trim() });
              setReason('');
              setAcknowledged(false);
              await onChanged();
            })}
          >
            {!dirty ? 'Saved' : wouldLockOut ? 'Save and refuse sign-ins' : 'Save controls'}
          </Button>
          {baselineUsed ? (
            <p className="text-xs leading-relaxed text-muted-foreground md:col-span-3" role="status">
              The strict baseline leaves <strong>Require signed agent binaries</strong> and{' '}
              <strong>Require signed app-control policy</strong> as they were, because no computer can pass
              them yet. Tick them yourself if you want them reported.
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
