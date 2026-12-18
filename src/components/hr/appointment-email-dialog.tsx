'use client';

import { useState } from 'react';
import { Loader2, Mail, Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useToast } from '@/hooks/use-toast';
import { describeOfferEmail, requestAppointmentEmail } from '@/lib/hr-offer-email-client';
import type { JoiningRecord } from '@/lib/hr-requirement';
import { cn } from '@/lib/utils';
import { HR_DIALOG_FIELD, HR_DIALOG_PRIMARY, HrDialogSection, HrThemedDialog } from './hr-dialog-kit';
import { HrAlertNotice } from './hr-ui';

/**
 * Emails a joining's appointment letter to the candidate (`/api/hr/appointment/email`): HR's message
 * and the letter as a PDF, in the full-width design with the company logo. Opened from the letter
 * page and from the joining's row; the letter must already be saved (it carries the reference).
 */
export function AppointmentEmailDialog({
  joining,
  fallbackEmail,
  onClose,
}: {
  joining: Pick<
    JoiningRecord,
    'id' | 'candidateName' | 'joiningNumber' | 'appointmentLetter' | 'appointmentEmailSentTo' | 'appointmentEmailSentAt' | 'appointmentEmailSentByName' | 'appointmentEmailError'
  >;
  /** The candidate's address when the letter has not been emailed before. */
  fallbackEmail: string;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const [to, setTo] = useState(() => joining.appointmentEmailSentTo || fallbackEmail);
  const [sending, setSending] = useState(false);
  const lastSent = joining.appointmentEmailSentAt?.toDate?.();
  const reference = joining.appointmentLetter?.referenceNo || '';

  const send = async () => {
    setSending(true);
    const outcome = await requestAppointmentEmail(joining.id, to.trim());
    setSending(false);
    if (outcome.sent) {
      toast({ title: 'Appointment letter emailed', description: describeOfferEmail(outcome) });
      onClose();
    } else {
      toast({ title: 'Email not delivered', description: outcome.error, variant: 'destructive' });
    }
  };

  return (
    <HrThemedDialog
      open
      onOpenChange={open => !open && onClose()}
      eyebrow="PEOPLE & CULTURE · JOINING"
      title="Email the appointment letter"
      subtitle={`${joining.candidateName} · ${reference || joining.joiningNumber}`}
      size="sm"
      preventClose={sending}
      message={to.trim() ? undefined : 'Enter the candidate’s email.'}
      messageTone="warn"
      onSubmit={() => {
        if (!sending && to.trim()) void send();
      }}
      actions={
        <>
          <Button type="button" variant="outline" onClick={onClose} disabled={sending}>
            Cancel
          </Button>
          <Button type="submit" disabled={sending || !to.trim()} className={cn('gap-2', HR_DIALOG_PRIMARY)}>
            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Send email
          </Button>
        </>
      }
    >
      {joining.appointmentEmailError ? (
        <HrAlertNotice tone="rose" title="The last attempt failed">
          {joining.appointmentEmailError}
        </HrAlertNotice>
      ) : lastSent ? (
        <HrAlertNotice tone="emerald" title="Already emailed">
          Sent to {joining.appointmentEmailSentTo || 'the candidate'} on{' '}
          {lastSent.toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
          {joining.appointmentEmailSentByName ? ` by ${joining.appointmentEmailSentByName}` : ''}. Sending again sends the letter as it is saved now.
        </HrAlertNotice>
      ) : null}
      <HrDialogSection tone="blue" icon={Mail} title="Send to" columns={1}>
        <div className="min-w-0">
          <label className="mb-1 block text-xs font-medium text-slate-700" htmlFor="appointment-email-to">
            Candidate’s email
          </label>
          <Input
            id="appointment-email-to"
            type="email"
            inputMode="email"
            autoFocus
            className={HR_DIALOG_FIELD}
            value={to}
            onChange={event => setTo(event.target.value)}
            placeholder="name@example.com"
          />
          <p className="mt-1 text-[11px] text-muted-foreground">
            The email carries HR’s message and the letter as a PDF. Its wording is in HR Settings › Appointment letter.
          </p>
        </div>
      </HrDialogSection>
    </HrThemedDialog>
  );
}
