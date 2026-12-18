'use client';

import { useState } from 'react';
import { FileText, Files, Loader2, Mail, MessageSquareText, StickyNote } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { InfoTip } from '@/components/shared/info-tip';
import { useToast } from '@/hooks/use-toast';
import { useUiText } from '@/hooks/use-company-profile';
import { cn } from '@/lib/utils';
import {
  DOCUMENT_LEVELS,
  DOCUMENT_LEVEL_LABELS,
  MAX_FILES_PER_DOCUMENT,
  documentFileLimits,
  documentLevelOf,
  suggestedFileLimits,
  type CandidateDocumentPortal,
  type DocumentLevel,
} from '@/lib/hr-document-portal';
import { emailDocumentLink, requestDocumentLink, saveDocumentItem } from '@/lib/hr-document-portal-client';
import type { PreJoiningDocument } from '@/lib/hr-requirement';
import { HR_DIALOG_FIELD, HR_DIALOG_PRIMARY, HrDialogSection, HrDialogSections, HrThemedDialog } from './hr-dialog-kit';
import { HrAdornedInput } from './hr-form-kit';
import { HrSuggestInput } from './hr-multi-picker';

/** What each level means, behind the (i) beside the level picker. */
export const DOCUMENT_LEVEL_TIPS: Record<DocumentLevel, string> = {
  priority: 'Required, and needed first: listed at the top of the candidate’s page, with the due date if you set one.',
  mandatory: 'Required before joining. Counts towards “all mandatory documents verified”.',
  optional: 'Asked for, but the joining does not wait for it.',
};

/** Priority / Mandatory / Optional as one row of buttons. */
export function DocumentLevelPicker({
  value,
  onChange,
  disabled,
  size = 'md',
}: {
  value: DocumentLevel;
  onChange: (level: DocumentLevel) => void;
  disabled?: boolean;
  size?: 'sm' | 'md';
}) {
  const tone: Record<DocumentLevel, string> = {
    priority: 'border-rose-500 bg-rose-50 text-rose-700 ring-1 ring-rose-500',
    mandatory: 'border-[#6250ce] bg-[#f0eaff] text-[#6650b8] ring-1 ring-[#6250ce]',
    optional: 'border-slate-500 bg-slate-100 text-slate-700 ring-1 ring-slate-500',
  };
  return (
    <div role="radiogroup" aria-label="Level" className="grid grid-cols-3 gap-1.5">
      {DOCUMENT_LEVELS.map(level => {
        const on = value === level;
        return (
          <button
            key={level}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={disabled}
            title={DOCUMENT_LEVEL_TIPS[level]}
            onClick={() => onChange(level)}
            className={cn(
              'min-w-0 truncate rounded-md border font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60',
              size === 'sm' ? 'px-1.5 py-1 text-[11px]' : 'px-2 py-1.5 text-xs',
              on ? tone[level] : 'border-slate-200 bg-white text-slate-600 hover:border-[#a29af8]',
            )}
          >
            {DOCUMENT_LEVEL_LABELS[level]}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Add a document to a candidate's list, or edit one: name, level, a note for the candidate, a due
 * date, and how many files it takes. Mounted only while open (with a key per document), so its
 * fields start from the document each time.
 */
export function DocumentEditorDialog({
  candidateId,
  document,
  suggestions,
  existingNames,
  onClose,
}: {
  candidateId: string;
  /** The document being edited; absent when adding. */
  document: PreJoiningDocument | null;
  suggestions: string[];
  /** Names already on the candidate's list (lower-cased), to warn about a duplicate. */
  existingNames: Set<string>;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const uiText = useUiText();
  const startLimits = document ? documentFileLimits(document) : { min: 1, max: 3 };
  const [name, setName] = useState(document?.documentType || '');
  const [level, setLevel] = useState<DocumentLevel>(document ? documentLevelOf(document) : 'mandatory');
  const [note, setNote] = useState(document?.note || '');
  const [dueDate, setDueDate] = useState(document?.dueDate || '');
  const [minFiles, setMinFiles] = useState(String(startLimits.min));
  const [maxFiles, setMaxFiles] = useState(String(startLimits.max));
  // Once HR types a count, the name stops suggesting one.
  const [countsTouched, setCountsTouched] = useState(Boolean(document));
  const [saving, setSaving] = useState(false);

  const min = Math.round(Number(minFiles));
  const max = Math.round(Number(maxFiles));
  const trimmed = name.trim();
  const duplicate = trimmed && existingNames.has(trimmed.toLowerCase()) && trimmed.toLowerCase() !== (document?.documentType || '').trim().toLowerCase();
  const problem = !trimmed
    ? 'Name the document.'
    : trimmed.length > 80
      ? 'Keep the name under 80 characters.'
      : !Number.isFinite(min) || min < 1
        ? 'At least one file is needed.'
        : !Number.isFinite(max) || max < min
          ? 'The most files cannot be fewer than the files needed.'
          : max > MAX_FILES_PER_DOCUMENT
            ? `At most ${MAX_FILES_PER_DOCUMENT} files per document.`
            : null;

  const changeName = (value: string) => {
    setName(value);
    if (!countsTouched) {
      const suggested = suggestedFileLimits(value);
      setMinFiles(String(suggested.minFiles));
      setMaxFiles(String(suggested.maxFiles));
    }
  };

  const submit = async () => {
    if (problem) return;
    setSaving(true);
    const common = { documentType: trimmed, level, note: note.trim() || null, dueDate: dueDate || null, minFiles: min, maxFiles: max };
    const result = await saveDocumentItem(
      document ? { action: 'update', documentId: document.id, ...common } : { action: 'add', candidateId, ...common },
    );
    setSaving(false);
    if (!result.ok) {
      toast({ title: 'Could not save', description: result.error, variant: 'destructive' });
      return;
    }
    toast({ title: document ? 'Document updated' : 'Document added', description: document ? undefined : `${trimmed} is on the candidate’s list.` });
    onClose();
  };

  // Once it can be saved, the footer sums up what the candidate will be asked for.
  const filesLine = min === max ? `${min} ${min === 1 ? 'file' : 'files'}` : `${min} to ${max} files`;

  return (
    <HrThemedDialog
      open
      onOpenChange={open => !open && onClose()}
      eyebrow="PEOPLE & CULTURE · ONBOARDING"
      title={document ? `Edit ${document.documentType}` : 'Add a document'}
      subtitle={document ? 'Change its name, level, files or due date.' : 'Ask the candidate for one more document.'}
      size="md"
      onSubmit={() => {
        if (saving || problem) return;
        void submit();
      }}
      preventClose={saving}
      message={problem || `${DOCUMENT_LEVEL_LABELS[level]} · ${filesLine}${dueDate ? ` · due ${dueDate}` : ''}`}
      messageTone={problem ? 'warn' : 'muted'}
      actions={
        <>
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
            {uiText('cancel')}
          </Button>
          <Button type="submit" disabled={saving || Boolean(problem)} className={HR_DIALOG_PRIMARY}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
            {document ? 'Save' : 'Add document'}
          </Button>
        </>
      }
    >
      <HrDialogSections columns={2}>
        <HrDialogSection tone="violet" icon={FileText} title="Document" columns={1} wide>
          <div className="min-w-0">
            <Label className="mb-1 block text-xs">Document *</Label>
            <HrSuggestInput value={name} onChange={changeName} suggestions={suggestions} placeholder="e.g. Previous Salary Slips" />
            {duplicate ? <p className="mt-1 text-[11px] text-amber-700">This candidate already has a document with this name.</p> : null}
          </div>

          <div className="min-w-0">
            <div className="mb-1 flex items-center gap-1.5">
              <Label className="text-xs">Level</Label>
              <InfoTip label="About levels">
                <span className="block">Priority: {DOCUMENT_LEVEL_TIPS.priority}</span>
                <span className="mt-1 block">Mandatory: {DOCUMENT_LEVEL_TIPS.mandatory}</span>
                <span className="mt-1 block">Optional: {DOCUMENT_LEVEL_TIPS.optional}</span>
              </InfoTip>
            </div>
            <DocumentLevelPicker value={level} onChange={setLevel} />
          </div>
        </HrDialogSection>

        <HrDialogSection tone="blue" icon={Files} title="Files" columns={1}>
          <div className="min-w-0">
            <div className="mb-1 flex items-center gap-1.5">
              <Label className="text-xs">Files needed</Label>
              <InfoTip label="About files needed">
                The document counts as uploaded once it has this many files — three months of salary slips is 3.
              </InfoTip>
            </div>
            <HrAdornedInput
              type="number"
              min={1}
              max={MAX_FILES_PER_DOCUMENT}
              inputMode="numeric"
              suffix="files"
              className={HR_DIALOG_FIELD}
              value={minFiles}
              onChange={event => {
                setCountsTouched(true);
                setMinFiles(event.target.value);
                if (Number(event.target.value) > Number(maxFiles)) setMaxFiles(event.target.value);
              }}
            />
          </div>
          <div className="min-w-0">
            <div className="mb-1 flex items-center gap-1.5">
              <Label className="text-xs">Most files allowed</Label>
              <InfoTip label="About most files allowed">The candidate can add files up to this number, for extra pages or older slips.</InfoTip>
            </div>
            <HrAdornedInput
              type="number"
              min={1}
              max={MAX_FILES_PER_DOCUMENT}
              inputMode="numeric"
              suffix="files"
              className={HR_DIALOG_FIELD}
              value={maxFiles}
              onChange={event => {
                setCountsTouched(true);
                setMaxFiles(event.target.value);
              }}
            />
          </div>
        </HrDialogSection>

        <HrDialogSection tone="mint" icon={StickyNote} title="For the candidate" columns={1}>
          <div className="min-w-0">
            <div className="mb-1 flex items-center gap-1.5">
              <Label className="text-xs">Note for the candidate</Label>
              <InfoTip label="About the note">Shown under the document on the candidate’s page.</InfoTip>
            </div>
            <Input
              className={HR_DIALOG_FIELD}
              value={note}
              maxLength={200}
              onChange={event => setNote(event.target.value)}
              placeholder="e.g. Front and back, in one PDF"
            />
          </div>

          <div className="min-w-0">
            <div className="mb-1 flex items-center gap-1.5">
              <Label className="text-xs">Due by</Label>
              <InfoTip label="About the due date">Optional. Shown to the candidate; mostly for priority documents.</InfoTip>
            </div>
            <Input type="date" className={HR_DIALOG_FIELD} value={dueDate} onChange={event => setDueDate(event.target.value)} />
          </div>
        </HrDialogSection>
      </HrDialogSections>
    </HrThemedDialog>
  );
}

/**
 * Email the candidate their upload link: confirm or change the address, and optionally put a message
 * on their page. A link that is missing, expired or closed is opened first, so the email always
 * carries one that works.
 */
export function EmailLinkDialog({
  candidateId,
  candidateName,
  candidateEmail,
  portal,
  state,
  validDays,
  seedChecklist,
  onClose,
}: {
  candidateId: string;
  candidateName: string;
  candidateEmail: string;
  portal: CandidateDocumentPortal | null | undefined;
  state: 'none' | 'open' | 'expired' | 'closed';
  validDays: number;
  /** Fill the list with the standard checklist when the link is created here and the list is empty. */
  seedChecklist: boolean;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const uiText = useUiText();
  const [to, setTo] = useState(candidateEmail || portal?.sentToEmail || '');
  const [message, setMessage] = useState(portal?.message || '');
  const [sending, setSending] = useState(false);
  const validAddress = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to.trim());

  const submit = async () => {
    if (!validAddress) return;
    setSending(true);
    const trimmedMessage = message.trim() || null;
    // Make sure there is an open link carrying the message before the email goes.
    const prepared =
      state === 'none'
        ? await requestDocumentLink({ candidateId, action: 'create', validDays, message: trimmedMessage, seedChecklist })
        : state === 'open'
          ? trimmedMessage !== (portal?.message || null)
            ? await requestDocumentLink({ candidateId, action: 'update', message: trimmedMessage })
            : ({ ok: true } as const)
          : await requestDocumentLink({ candidateId, action: 'reopen', validDays, message: trimmedMessage });
    if (!prepared.ok) {
      setSending(false);
      toast({ title: 'Could not prepare the link', description: prepared.error, variant: 'destructive' });
      return;
    }
    const sent = await emailDocumentLink({ candidateId, to: to.trim() });
    setSending(false);
    if (!sent.ok) {
      toast({ title: 'Email not sent', description: sent.error, variant: 'destructive' });
      return;
    }
    toast({ title: 'Link emailed', description: `Sent to ${sent.to}.${sent.note ? ` ${sent.note}` : ''}` });
    onClose();
  };

  return (
    <HrThemedDialog
      open
      onOpenChange={open => !open && onClose()}
      eyebrow="PEOPLE & CULTURE · ONBOARDING"
      title={`Email the upload link to ${candidateName}`}
      subtitle="Confirm the address, and add a message for their upload page if you like."
      size="md"
      onSubmit={() => {
        if (sending || !validAddress) return;
        void submit();
      }}
      preventClose={sending}
      message={
        !validAddress
          ? to.trim()
            ? 'Enter a valid email address.'
            : 'Enter the email address to send to.'
          : state === 'none'
            ? 'A new link is created before the email is sent.'
            : state !== 'open'
              ? 'The link is opened again before the email is sent.'
              : undefined
      }
      messageTone={validAddress ? 'muted' : 'warn'}
      actions={
        <>
          <Button type="button" variant="outline" disabled={sending} onClick={onClose}>
            {uiText('cancel')}
          </Button>
          <Button type="submit" disabled={sending || !validAddress} className={HR_DIALOG_PRIMARY}>
            {sending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
            Send email
          </Button>
        </>
      }
    >
      <HrDialogSections columns={2}>
        <HrDialogSection tone="blue" icon={Mail} title="Recipient" columns={1}>
          <div className="min-w-0">
            <Label className="mb-1 block text-xs">To *</Label>
            <Input
              type="email"
              className={HR_DIALOG_FIELD}
              value={to}
              onChange={event => setTo(event.target.value)}
              placeholder="candidate@example.com"
            />
            {!candidateEmail ? (
              <p className="mt-1 text-[11px] text-amber-700">There is no email on the candidate’s record. The address typed here is used for this email only.</p>
            ) : null}
          </div>
        </HrDialogSection>
        <HrDialogSection tone="violet" icon={MessageSquareText} title="Message" columns={1}>
          <div className="min-w-0">
            <div className="mb-1 flex items-center gap-1.5">
              <Label className="text-xs">Message on the candidate’s page</Label>
              <InfoTip label="About the message">Optional. Shown at the top of the upload page, under the standard introduction from HR Settings › Documents.</InfoTip>
            </div>
            <Textarea
              rows={3}
              className={HR_DIALOG_FIELD}
              value={message}
              maxLength={600}
              onChange={event => setMessage(event.target.value)}
              placeholder="e.g. Please upload the priority documents by Friday."
            />
          </div>
        </HrDialogSection>
      </HrDialogSections>
    </HrThemedDialog>
  );
}
