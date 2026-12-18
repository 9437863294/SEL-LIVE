'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Loader2, Mail } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { documentPortalState, type CandidateDocumentPortal } from '@/lib/hr-document-portal';
import { emailDocumentLink } from '@/lib/hr-document-portal-client';
import { cn } from '@/lib/utils';
import { HR_DIALOG_FIELD, HR_DIALOG_PRIMARY, HrDialogSection, HrThemedDialog } from './hr-dialog-kit';

/** The candidate a document link is sent to — what the lists already hold. */
export interface DocumentLinkCandidate {
  id: string;
  name: string;
  email?: string | null;
  documentPortal?: CandidateDocumentPortal | null;
}

/** "Send upload link" / "Resend upload link", for a list's row button. */
export const documentLinkButtonLabel = (candidate: { documentPortal?: CandidateDocumentPortal | null } | null | undefined) =>
  candidate?.documentPortal?.emailSentAt ? 'Resend upload link' : 'Send upload link';

/**
 * Emails a candidate their document upload link straight from a list (Pre-joining, Candidates),
 * without opening their documents page. The server creates the link first when none is open, so
 * this is one step whatever state the link is in. Mounted once per list, outside the table cells:
 * the lists draw each row twice (phone card and desktop row).
 */
export function SendDocumentLinkDialog({ candidate, onClose }: { candidate: DocumentLinkCandidate | null; onClose: () => void }) {
  const { toast } = useToast();
  const [to, setTo] = useState('');
  const [sending, setSending] = useState(false);
  const [shownFor, setShownFor] = useState<string | null>(null);

  // Start from the candidate's address each time the dialog opens for someone new.
  if (candidate && shownFor !== candidate.id) {
    setShownFor(candidate.id);
    setTo(candidate.documentPortal?.sentToEmail || candidate.email || '');
  }
  if (!candidate) return null;

  const state = documentPortalState(candidate.documentPortal);
  const sentAt = candidate.documentPortal?.emailSentAt;
  const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to.trim());

  const send = async () => {
    setSending(true);
    const outcome = await emailDocumentLink({ candidateId: candidate.id, to: to.trim() });
    setSending(false);
    if (outcome.ok) {
      toast({ title: 'Upload link sent', description: `Emailed to ${outcome.to}.${outcome.note ? ` ${outcome.note}` : ''}` });
      onClose();
    } else {
      toast({ title: 'The link was not sent', description: outcome.error, variant: 'destructive' });
    }
  };

  return (
    <HrThemedDialog
      open
      onOpenChange={open => !open && onClose()}
      eyebrow="PEOPLE & CULTURE · ONBOARDING"
      title={`${sentAt ? 'Resend' : 'Send'} the document upload link`}
      subtitle={`${candidate.name} gets an email with a link to upload their documents — no login needed.`}
      size="sm"
      message={valid ? `Sends to ${to.trim()}.` : to.trim() ? 'Enter a valid email address.' : 'Enter the email address to send to.'}
      messageTone={valid ? 'muted' : 'warn'}
      preventClose={sending}
      onSubmit={() => {
        if (!valid || sending) return;
        void send();
      }}
      actions={
        <>
          <Button type="button" variant="outline" onClick={onClose} disabled={sending}>Cancel</Button>
          <Button type="submit" disabled={!valid || sending} className={cn('gap-1.5', HR_DIALOG_PRIMARY)}>
            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />} Send link
          </Button>
        </>
      }
    >
      <HrDialogSection tone="blue" icon={Mail} title="Upload link" columns={1}>
        <div className="min-w-0">
          <Label htmlFor="document-link-to" className="text-xs">Email to</Label>
          <Input
            id="document-link-to"
            type="email"
            value={to}
            onChange={event => setTo(event.target.value)}
            placeholder="name@example.com"
            className={cn(HR_DIALOG_FIELD, 'mt-1.5')}
          />
          {!candidate.email && (
            <p className="mt-1 text-[11px] text-amber-700">There is no email on the candidate&apos;s record — type the address to send to.</p>
          )}
        </div>
        <p className="text-xs text-[#777c91]">
          {state === 'open'
            ? sentAt
              ? `Last sent ${new Date(sentAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}. The same link goes again.`
              : 'The link is ready; this emails it.'
            : state === 'none'
              ? 'No link yet — sending creates one, open for the days set in HR Settings › Documents.'
              : 'The old link has expired or was closed — sending opens it again.'}{' '}
          <Link href={`/hr/documents/${candidate.id}`} className="font-medium text-[#6843b7] hover:underline">
            Open documents
          </Link>
        </p>
      </HrDialogSection>
    </HrThemedDialog>
  );
}
