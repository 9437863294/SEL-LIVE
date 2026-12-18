'use client';

import { useState } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { FormDialog } from '@/components/shared/form-dialog';
import { InfoTip } from '@/components/shared/info-tip';
import { useToast } from '@/hooks/use-toast';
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
    mandatory: 'border-indigo-600 bg-indigo-50 text-indigo-700 ring-1 ring-indigo-600',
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
              on ? tone[level] : 'border-slate-200 bg-white text-slate-600 hover:border-indigo-300',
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

  return (
    <FormDialog
      open
      onOpenChange={open => !open && onClose()}
      size="md"
      title={document ? `Edit ${document.documentType}` : 'Add a document'}
      onSubmit={() => submit()}
      submitting={saving}
      submitDisabled={Boolean(problem)}
      submitLabel={document ? 'Save' : 'Add document'}
      bodyClassName="space-y-3.5"
    >
      <div className="min-w-0">
        <Label className="text-xs">Document *</Label>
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

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
            value={maxFiles}
            onChange={event => {
              setCountsTouched(true);
              setMaxFiles(event.target.value);
            }}
          />
        </div>
      </div>

      <div className="min-w-0">
        <div className="mb-1 flex items-center gap-1.5">
          <Label className="text-xs">Note for the candidate</Label>
          <InfoTip label="About the note">Shown under the document on the candidate’s page.</InfoTip>
        </div>
        <Input value={note} maxLength={200} onChange={event => setNote(event.target.value)} placeholder="e.g. Front and back, in one PDF" />
      </div>

      <div className="min-w-0 sm:max-w-[14rem]">
        <div className="mb-1 flex items-center gap-1.5">
          <Label className="text-xs">Due by</Label>
          <InfoTip label="About the due date">Optional. Shown to the candidate; mostly for priority documents.</InfoTip>
        </div>
        <Input type="date" value={dueDate} onChange={event => setDueDate(event.target.value)} />
      </div>

      {problem && trimmed ? <p className="text-xs text-rose-700">{problem}</p> : null}
    </FormDialog>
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
    <FormDialog
      open
      onOpenChange={open => !open && onClose()}
      size="md"
      title={`Email the upload link to ${candidateName}`}
      onSubmit={() => submit()}
      submitting={sending}
      submitDisabled={!validAddress}
      submitLabel="Send email"
      bodyClassName="space-y-3.5"
    >
      <div className="min-w-0">
        <Label className="text-xs">To *</Label>
        <Input type="email" value={to} onChange={event => setTo(event.target.value)} placeholder="candidate@example.com" />
        {!candidateEmail ? (
          <p className="mt-1 text-[11px] text-amber-700">There is no email on the candidate’s record. The address typed here is used for this email only.</p>
        ) : null}
      </div>
      <div className="min-w-0">
        <div className="mb-1 flex items-center gap-1.5">
          <Label className="text-xs">Message on the candidate’s page</Label>
          <InfoTip label="About the message">Optional. Shown at the top of the upload page, under the standard introduction from HR Settings › Documents.</InfoTip>
        </div>
        <Textarea rows={3} value={message} maxLength={600} onChange={event => setMessage(event.target.value)} placeholder="e.g. Please upload the priority documents by Friday." />
      </div>
      {state !== 'open' ? (
        <p className="text-[11px] text-muted-foreground">
          {state === 'none'
            ? 'A new link is created before the email is sent.'
            : 'The link is opened again before the email is sent.'}
        </p>
      ) : null}
    </FormDialog>
  );
}
