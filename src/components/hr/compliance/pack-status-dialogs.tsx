'use client';

/** Submitting a month, marking it verified on the portal, and reopening it. */

import { useState } from 'react';
import { BadgeCheck, LockOpen, Send } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import { BLOCKING } from '@/lib/compliance/checks';
import { firstDay } from '@/lib/compliance/dates';
import { HrDialogHint, HrDialogSection, HrThemedDialog } from '../hr-dialog-kit';
import { COMPLIANCE_EYEBROW, count, DialogActions, TextField, useOwnFields } from './kit';
import type { PackProps } from './pack';

export function SubmitDialog({ view, boot, busy, act, fields, onClose }: PackProps & { onClose: () => void }) {
  const [draft, setDraft] = useState({ date: boot.today, reference: '', remarks: '' });
  const [accepted, setAccepted] = useState(false);
  const stop = view.problems.find((problem) => BLOCKING.has(problem.key));
  const open = view.problems.length;
  const own = useOwnFields(fields);
  const message = !draft.date ? 'Give the date it was submitted.' : stop ? `${stop.text}. Put that right first.` : open && !accepted ? 'Tick the box to submit with problems open.' : 'Ready to submit. The figures and files will be locked.';
  const ready = !stop && (!open || accepted) && Boolean(draft.date);
  const text = (key: keyof typeof draft) => ({ value: draft[key], onChange: (value: string) => setDraft((now) => ({ ...now, [key]: value })), error: own[key] });
  return (
    <HrThemedDialog
      open onOpenChange={(next) => !next && onClose()} preventClose={busy !== null} size="md" eyebrow={COMPLIANCE_EYEBROW} title="Mark submitted" subtitle="For after the documents are uploaded on the portal. Nothing is sent from here."
      message={message} messageTone={stop ? 'error' : ready ? 'ok' : 'warn'} onSubmit={async () => { if (ready && await act('submit', { action: 'submit', ...draft, accepted }, 'Marked submitted')) onClose(); }}
      actions={<DialogActions onCancel={onClose} busy={busy !== null} disabled={!ready} label="Mark submitted" icon={<Send className="h-4 w-4" />} />}
    >
      <HrDialogSection icon={Send} title="Submission" tone="violet">
        <TextField label="Submitted on" required type="date" min={firstDay(view.pack.month)} max={boot.today} {...text('date')} />
        <TextField label="Portal reference" {...text('reference')} />
        <TextField label="Remarks" multiline className="sm:col-span-2" {...text('remarks')} />
      </HrDialogSection>
      {open > 0 && (
        <HrDialogHint title={`${count(open, 'problem')} still open`}>
          <ul className="list-disc space-y-0.5 pl-4">{view.problems.map((problem) => <li key={problem.key}>{problem.text}</li>)}</ul>
          {!stop && <label className="mt-2 flex items-center gap-2 font-medium"><Checkbox checked={accepted} onCheckedChange={(value) => setAccepted(value === true)} /> Submit anyway. The history will list them.</label>}
        </HrDialogHint>
      )}
    </HrThemedDialog>
  );
}

export function VerifyDialog({ view, boot, busy, act, fields, onClose }: PackProps & { onClose: () => void }) {
  const [date, setDate] = useState(boot.today);
  const [remarks, setRemarks] = useState('');
  const own = useOwnFields(fields);
  return (
    <HrThemedDialog
      open onOpenChange={(next) => !next && onClose()} preventClose={busy !== null} size="sm" eyebrow={COMPLIANCE_EYEBROW} title="Mark verified" subtitle="Once the principal employer has verified the documents."
      onSubmit={async () => { if (date && await act('verify', { action: 'verify', date, remarks }, 'Marked verified')) onClose(); }}
      message={date ? undefined : 'Give the date it was verified.'} messageTone="warn"
      actions={<DialogActions onCancel={onClose} busy={busy !== null} disabled={!date} label="Mark verified" icon={<BadgeCheck className="h-4 w-4" />} />}
    >
      <HrDialogSection icon={BadgeCheck} title="Verification" tone="mint" columns={1}>
        <TextField label="Verified on" required type="date" min={view.pack.submission?.date} max={boot.today} value={date} onChange={setDate} error={own.date} />
        <TextField label="Remarks" multiline value={remarks} onChange={setRemarks} />
      </HrDialogSection>
    </HrThemedDialog>
  );
}

export function ReopenDialog({ busy, act, onClose }: PackProps & { onClose: () => void }) {
  const [reason, setReason] = useState('');
  return (
    <HrThemedDialog
      open onOpenChange={(next) => !next && onClose()} preventClose={busy !== null} size="sm" eyebrow={COMPLIANCE_EYEBROW} title="Reopen this month"
      onSubmit={async () => { if (reason.trim() && await act('reopen', { action: 'reopen', reason }, 'Reopened')) onClose(); }}
      message={reason.trim() ? undefined : 'Give the reason.'} messageTone="warn" actions={<DialogActions onCancel={onClose} busy={busy !== null} disabled={!reason.trim()} label="Reopen" icon={<LockOpen className="h-4 w-4" />} />}
    >
      <HrDialogHint title="What happens">The figures are worked out again from today&apos;s setup, attendance and pay, so they can differ from what was submitted. The month then has to be submitted again.</HrDialogHint>
      <HrDialogSection icon={LockOpen} title="Reason" tone="amber" columns={1}><TextField label="Why it is being reopened" required multiline value={reason} onChange={setReason} /></HrDialogSection>
    </HrThemedDialog>
  );
}
