'use client';

/** The codes a computer is enrolled with: issue one, see what is left of it, switch it off. */

import { useMemo, useState } from 'react';
import { Copy, Plus } from 'lucide-react';

import { HrDataList, HrLoader, hrDialog } from '@/components/hr/hr-ui';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { InfoTip } from '@/components/shared/info-tip';
import { StatusBadge, type StatusTone } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { todayWorkDate, type WindowsEnrollmentCode } from '@/lib/windows-agent';
import { cn } from '@/lib/utils';
import { canManageEnrollmentCodes } from '@/lib/windows-agent-permissions';
import { createEnrollmentCode, fetchEnrollmentCodes, setEnrollmentCodeEnabled, toDate } from '@/lib/windows-agent-service';
import { isDay } from './filters';
import { useTickingNow, useWindowsAgent, useWindowsAgentAction, useWindowsAgentQuery } from './hooks';
import { DateTime, EmptyRows, LoadFailed, Value } from './ui';

type CodeState = 'Usable' | 'Used up' | 'Expired' | 'Disabled';
const STATE_TONE: Record<CodeState, StatusTone> = { Usable: 'success', 'Used up': 'neutral', Expired: 'neutral', Disabled: 'neutral' };

/** The first reason the server would refuse it, checked in the server's own order. */
function stateOf(code: WindowsEnrollmentCode, now: number): CodeState {
  if (!code.enabled) return 'Disabled';
  if (code.expiresAt && Date.parse(code.expiresAt) < now) return 'Expired';
  if (typeof code.maxRegistrations === 'number' && (code.registrationCount || 0) >= code.maxRegistrations) return 'Used up';
  return 'Usable';
}

const EMPTY_FORM = { code: '', label: '', departmentId: 'none', location: '', expiresOn: '', maximum: '', autoApprove: false };
type Form = typeof EMPTY_FORM;

/** What is wrong with each field as it stands, said as it is typed. */
function problemsOf(form: Form, taken: ReadonlySet<string>): Partial<Record<keyof Form, string>> {
  const code = form.code.trim();
  return {
    ...(code && !/^[A-Z0-9-]{4,32}$/.test(code)
      ? { code: 'Use 4 to 32 letters, numbers and hyphens.' }
      : code && taken.has(code)
        ? { code: 'This code already exists.' }
        : {}),
    ...(form.expiresOn && (!isDay(form.expiresOn) || form.expiresOn < todayWorkDate()) ? { expiresOn: 'Choose today or a later date.' } : {}),
    ...(form.maximum && Number(form.maximum) < 1 ? { maximum: 'Enter 1 or more, or leave it empty for no limit.' } : {}),
  };
}

export function EnrolmentCodesDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { viewer, actor, departments } = useWindowsAgent();
  const { run, pending } = useWindowsAgentAction();
  const { toast } = useToast();
  const [form, setForm] = useState<Form>(EMPTY_FORM);
  const [disabling, setDisabling] = useState<WindowsEnrollmentCode | null>(null);
  const canManage = canManageEnrollmentCodes(viewer);
  const now = useTickingNow(60_000);

  const codes = useWindowsAgentQuery('Loading enrolment codes', fetchEnrollmentCodes, [], { enabled: open });

  const rows = useMemo(() => {
    return (codes.data ?? [])
      .map((code) => ({ ...code, state: stateOf(code, now.getTime()), madeAt: toDate(code.createdAt)?.getTime() ?? 0 }))
      .sort((left, right) => Number(right.state === 'Usable') - Number(left.state === 'Usable') || right.madeAt - left.madeAt || left.id.localeCompare(right.id));
  }, [codes.data, now]);

  const problems = problemsOf(form, new Set(rows.map((row) => row.id)));
  const ready = form.code.trim() !== '' && Object.keys(problems).length === 0;
  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((current) => ({ ...current, [key]: value }));

  const create = async () => {
    const code = form.code.trim();
    const ok = await run(
      'Enrolment code created',
      () =>
        createEnrollmentCode(actor, {
          code,
          label: form.label.trim() || code,
          departmentId: form.departmentId === 'none' ? null : form.departmentId,
          departmentName: departments.find((entry) => entry.id === form.departmentId)?.name ?? null,
          assignedLocation: form.location.trim() || null,
          autoApprove: form.autoApprove,
          maxRegistrations: form.maximum ? Number(form.maximum) : null,
          // Good to the end of the chosen day, by the office's clock.
          expiresAt: form.expiresOn ? new Date(`${form.expiresOn}T23:59:59+05:30`).toISOString() : null,
        }),
      `${code} is ready to use.`,
    );
    if (!ok) return;
    setForm(EMPTY_FORM);
    codes.refresh();
  };

  const copy = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      toast({ title: 'Code copied', description: code });
    } catch {
      toast({ variant: 'destructive', title: 'It could not be copied', description: 'Select the code and copy it by hand.' });
    }
  };

  const setEnabled = async (code: WindowsEnrollmentCode, enabled: boolean) => {
    const ok = await run(enabled ? 'Code enabled' : 'Code disabled', () => setEnrollmentCodeEnabled(actor, code, enabled), code.id);
    if (ok) codes.refresh();
    return ok;
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className={cn(hrDialog.contentTall, 'gap-4')}>
          <DialogHeader className={hrDialog.header}>
            <DialogTitle>Enrolment codes</DialogTitle>
            <DialogDescription>A computer uses a code once, when the agent is installed.</DialogDescription>
          </DialogHeader>

          <div className={hrDialog.bodyScroll}>
            {canManage ? (
              <section aria-label="New code" className="rounded-lg border p-3 sm:p-4">
                <div className="mb-3 flex items-center gap-1.5">
                  <h3 className="text-sm font-semibold">New code</h3>
                  <InfoTip label="About enrolment codes">
                    At install the computer exchanges the code for a credential of its own, and the code is removed from
                    it. The department and location are given to every computer enrolled with it.
                  </InfoTip>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <Field id="wa-code" label="Code" problem={problems.code}>
                    <Input id="wa-code" value={form.code} maxLength={32} onChange={(event) => set('code', event.target.value.toUpperCase())} placeholder="SEL-HO-2026" autoComplete="off" aria-invalid={Boolean(problems.code)} aria-describedby={problems.code ? 'wa-code-problem' : undefined} />
                  </Field>
                  <Field id="wa-code-label" label="Label">
                    <Input id="wa-code-label" value={form.label} maxLength={120} onChange={(event) => set('label', event.target.value)} placeholder="Head office rollout" />
                  </Field>
                  <Field id="wa-code-department" label="Department">
                    <Select value={form.departmentId} onValueChange={(value) => set('departmentId', value)}>
                      <SelectTrigger id="wa-code-department" className="text-left">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">Not set</SelectItem>
                        {departments.map((department) => (
                          <SelectItem key={department.id} value={department.id}>
                            {department.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                  <Field id="wa-code-location" label="Location">
                    <Input id="wa-code-location" value={form.location} maxLength={120} onChange={(event) => set('location', event.target.value)} placeholder="Head Office, 3rd floor" />
                  </Field>
                  <Field id="wa-code-expiry" label="Last day it can be used" problem={problems.expiresOn}>
                    <Input id="wa-code-expiry" type="date" value={form.expiresOn} min={todayWorkDate()} onChange={(event) => set('expiresOn', event.target.value)} aria-invalid={Boolean(problems.expiresOn)} aria-describedby={problems.expiresOn ? 'wa-code-expiry-problem' : undefined} />
                  </Field>
                  <Field id="wa-code-max" label="Computers it can enrol" problem={problems.maximum}>
                    <Input id="wa-code-max" value={form.maximum} maxLength={5} onChange={(event) => set('maximum', event.target.value.replace(/\D/g, ''))} placeholder="No limit" inputMode="numeric" aria-invalid={Boolean(problems.maximum)} aria-describedby={problems.maximum ? 'wa-code-max-problem' : undefined} />
                  </Field>
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Checkbox id="wa-code-approve" checked={form.autoApprove} onCheckedChange={(value) => set('autoApprove', value === true)} />
                    <Label htmlFor="wa-code-approve" className="text-sm font-normal">
                      Approve automatically
                    </Label>
                    <InfoTip label="About automatic approval">
                      Left off, each new computer waits in the register until somebody approves it. That is a second check if
                      a code gets into the wrong hands.
                    </InfoTip>
                  </div>
                  <Button type="button" size="sm" onClick={create} disabled={pending || !ready}>
                    <Plus className="mr-2 h-4 w-4" aria-hidden />
                    Create code
                  </Button>
                </div>
              </section>
            ) : null}

            {codes.error ? <LoadFailed error={codes.error} onRetry={codes.refresh} /> : null}
            {codes.loading ? (
              <HrLoader />
            ) : codes.data ? (
              <HrDataList
                rows={rows}
                dense
                rowClassName={(row) => (row.state === 'Usable' ? undefined : 'opacity-70')}
                columns={[
                  {
                    header: 'Code',
                    mobile: 'title',
                    cell: (row) => (
                      <span className="inline-flex items-center gap-1 whitespace-nowrap font-mono">
                        {row.id}
                        <Button type="button" variant="ghost" size="icon" className="h-7 w-7 shrink-0" aria-label={`Copy the code ${row.id}`} title="Copy the code" onClick={() => copy(row.id)}>
                          <Copy className="h-3.5 w-3.5" aria-hidden />
                        </Button>
                      </span>
                    ),
                  },
                  { header: 'State', mobile: 'aside', cell: (row) => <StatusBadge status={row.state} tone={STATE_TONE[row.state]}>{row.state}</StatusBadge> },
                  { header: 'Label', cell: (row) => <Value>{row.label === row.id ? null : row.label}</Value> },
                  { header: 'Department', cell: (row) => <Value>{row.departmentName}</Value> },
                  { header: 'Location', cell: (row) => <Value>{row.assignedLocation}</Value> },
                  { header: 'Approval', cell: (row) => (row.autoApprove ? 'Automatic' : 'By hand') },
                  { header: 'Used', align: 'right', cell: (row) => <span className="whitespace-nowrap tabular-nums">{row.registrationCount || 0}{typeof row.maxRegistrations === 'number' ? ` of ${row.maxRegistrations}` : ''}</span> },
                  { header: 'Expires', cell: (row) => (row.expiresAt ? <DateTime value={row.expiresAt} /> : <span className="text-muted-foreground">Never</span>) },
                  {
                    header: 'Action',
                    align: 'right',
                    mobile: 'footer',
                    cell: (row) =>
                      canManage ? (
                        <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => (row.enabled ? setDisabling(row) : void setEnabled(row, true))}>
                          {row.enabled ? 'Disable' : 'Enable'}
                        </Button>
                      ) : null,
                  },
                ]}
                empty={<EmptyRows title="No enrolment codes yet">Create one to start enrolling computers.</EmptyRows>}
              />
            ) : null}
          </div>

          <DialogFooter className={hrDialog.footer}>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={disabling !== null}
        onOpenChange={(next) => !next && setDisabling(null)}
        title={`Disable the code ${disabling?.id ?? ''}?`}
        description="No more computers can be enrolled with it. Computers already enrolled keep working, and you can enable it again."
        confirmLabel="Disable code"
        destructive
        onConfirm={async () => {
          if (disabling && !(await setEnabled(disabling, false))) throw new Error('not disabled');
        }}
      />
    </>
  );
}

function Field({ id, label, problem, children }: { id: string; label: string; problem?: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {problem ? (
        <p id={`${id}-problem`} className="text-xs text-destructive">
          {problem}
        </p>
      ) : null}
    </div>
  );
}
