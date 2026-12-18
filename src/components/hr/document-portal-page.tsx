'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  FileText,
  Info,
  Link2Off,
  Loader2,
  Lock,
  Mail,
  Phone,
  Plus,
  ShieldCheck,
  TimerOff,
  UploadCloud,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { CompanyLetterhead } from '@/components/shared/company-letterhead';
import type { CompanyProfile } from '@/lib/company-profile';
import {
  DOCUMENT_FILE_KIND_LABELS,
  DOCUMENT_LEVEL_CANDIDATE_LABELS,
  documentAcceptAttribute,
  documentFileProblem,
  formatFileSize,
  type DocumentLevel,
  type DocumentPortalItemView,
  type DocumentPortalView,
} from '@/lib/hr-document-portal';
import { cn } from '@/lib/utils';

/**
 * The candidate's document upload page (`/documents/<token>`, src/lib/hr-document-portal.ts).
 *
 * Public and unauthenticated: the candidate has no login, so everything goes through
 * `/api/hr/documents/portal` and `/api/hr/documents/upload|files`, and the token in the address is
 * the only credential. Built for a phone first — most candidates open the email there and upload a
 * photo straight from the camera — under the company's own letterhead.
 */

type LinkState = 'invalid' | 'expired' | 'closed';

const STATUS: Record<DocumentPortalItemView['status'], { label: string; className: string }> = {
  PENDING: { label: 'To upload', className: 'bg-slate-100 text-slate-700 ring-slate-200' },
  UPLOADED: { label: 'Sent — awaiting review', className: 'bg-sky-50 text-sky-800 ring-sky-200' },
  UNDER_VERIFICATION: { label: 'Being checked', className: 'bg-indigo-50 text-indigo-800 ring-indigo-200' },
  VERIFIED: { label: 'Accepted', className: 'bg-emerald-50 text-emerald-800 ring-emerald-200' },
  REJECTED: { label: 'Please upload again', className: 'bg-rose-50 text-rose-800 ring-rose-200' },
  REUPLOAD_REQUIRED: { label: 'Please upload again', className: 'bg-rose-50 text-rose-800 ring-rose-200' },
  WAIVED: { label: 'Not needed', className: 'bg-slate-100 text-slate-600 ring-slate-200' },
};

const SECTIONS: Array<{ key: DocumentLevel | 'mine'; title: string; hint: string }> = [
  { key: 'priority', title: DOCUMENT_LEVEL_CANDIDATE_LABELS.priority, hint: 'Please send these first.' },
  { key: 'mandatory', title: DOCUMENT_LEVEL_CANDIDATE_LABELS.mandatory, hint: 'Needed before you join.' },
  { key: 'optional', title: DOCUMENT_LEVEL_CANDIDATE_LABELS.optional, hint: 'Send these if you have them.' },
  { key: 'mine', title: 'Added by you', hint: 'Documents you chose to send.' },
];

/** A document the candidate still owes: nothing sent yet, too few files, or a re-upload asked for. */
const isOutstanding = (item: DocumentPortalItemView) => item.status === 'PENDING' || item.status === 'REJECTED' || item.status === 'REUPLOAD_REQUIRED';

const prettyDate = (value: string | null | undefined) => {
  if (!value) return '';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00`) : new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
};

const shortDate = (value: string | null | undefined) => {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
};

async function readError(response: Response, fallback: string): Promise<string> {
  const data = (await response.json().catch(() => ({}))) as { error?: unknown };
  return typeof data.error === 'string' && data.error ? data.error : fallback;
}

export function DocumentPortalPage({ token }: { token: string }) {
  const [view, setView] = useState<DocumentPortalView | null>(null);
  const [company, setCompany] = useState<CompanyProfile | null>(null);
  const [failure, setFailure] = useState<{ message: string; state: LinkState | 'error' } | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(
    async (refresh = false) => {
      try {
        const response = await fetch(`/api/hr/documents/portal?token=${encodeURIComponent(token)}${refresh ? '&refresh=1' : ''}`, {
          cache: 'no-store',
        });
        const data = (await response.json().catch(() => ({}))) as {
          view?: DocumentPortalView;
          company?: CompanyProfile | null;
          error?: string;
          state?: LinkState;
        };
        if (data.company) setCompany(data.company);
        if (!response.ok || !data.view) {
          setFailure({ message: data.error || 'This page could not be loaded.', state: data.state || 'error' });
          setView(null);
        } else {
          setFailure(null);
          setView(data.view);
        }
      } catch {
        setFailure({ message: 'We could not reach the server. Check your connection and reload the page.', state: 'error' });
      } finally {
        setLoading(false);
      }
    },
    [token],
  );

  useEffect(() => {
    // Loading the page's data on arrival is the point of this effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const companyName = company?.legalName || 'the company';

  return (
    <div className="keep-light min-h-screen bg-slate-50 text-slate-900">
      <div className="mx-auto w-full max-w-3xl px-3 py-4 sm:px-6 sm:py-8">
        {company && (
          <div className="mb-4 rounded-2xl border border-slate-200 bg-white px-4 py-4 shadow-sm sm:px-6">
            <CompanyLetterhead profile={company} compact />
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-16 text-sm text-slate-600 shadow-sm">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading your documents…
          </div>
        ) : failure ? (
          <LinkProblem failure={failure} company={company} onRetry={() => void load()} />
        ) : view ? (
          <PortalBody view={view} token={token} companyName={companyName} onChanged={() => load(true)} />
        ) : null}
      </div>
    </div>
  );
}

/* ── states of the link ───────────────────────────────────────────────────────────────────────── */

function LinkProblem({
  failure,
  company,
  onRetry,
}: {
  failure: { message: string; state: LinkState | 'error' };
  company: CompanyProfile | null;
  onRetry: () => void;
}) {
  const Icon = failure.state === 'expired' ? TimerOff : failure.state === 'closed' ? Lock : failure.state === 'invalid' ? Link2Off : AlertTriangle;
  const title =
    failure.state === 'expired'
      ? 'This link has expired'
      : failure.state === 'closed'
        ? 'This link is closed'
        : failure.state === 'invalid'
          ? 'This link is not valid'
          : 'Something went wrong';
  return (
    <div className="rounded-2xl border border-slate-200 bg-white px-5 py-10 text-center shadow-sm sm:px-10">
      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-slate-100">
        <Icon className="h-6 w-6 text-slate-600" />
      </div>
      <h1 className="mt-4 text-lg font-semibold">{title}</h1>
      <p className="mx-auto mt-1 max-w-md text-sm text-slate-600">{failure.message}</p>
      {failure.state === 'error' && (
        <Button variant="outline" className="mt-4" onClick={onRetry}>
          Try again
        </Button>
      )}
      {(company?.email || company?.phone) && (
        <div className="mt-6 flex flex-col items-center justify-center gap-2 text-sm text-slate-700 sm:flex-row sm:gap-5">
          {company.email && (
            <a href={`mailto:${company.email}`} className="inline-flex items-center gap-1.5 text-indigo-700 hover:underline">
              <Mail className="h-4 w-4" /> {company.email}
            </a>
          )}
          {company.phone && (
            <a href={`tel:${company.phone.replace(/\s+/g, '')}`} className="inline-flex items-center gap-1.5 text-indigo-700 hover:underline">
              <Phone className="h-4 w-4" /> {company.phone}
            </a>
          )}
        </div>
      )}
    </div>
  );
}

/* ── the page ─────────────────────────────────────────────────────────────────────────────────── */

function PortalBody({
  view,
  token,
  companyName,
  onChanged,
}: {
  view: DocumentPortalView;
  token: string;
  companyName: string;
  onChanged: () => Promise<void>;
}) {
  const required = view.items.filter(item => item.level !== 'optional' && item.addedBy !== 'candidate' && item.status !== 'WAIVED');
  const requiredDone = required.filter(item => !isOutstanding(item)).length;
  const percent = required.length ? Math.round((requiredDone / required.length) * 100) : 100;
  const allDone = required.length > 0 && requiredDone === required.length;
  const kinds = view.allowedKinds.map(kind => DOCUMENT_FILE_KIND_LABELS[kind]).join(', ');

  const grouped = useMemo(
    () =>
      SECTIONS.map(section => ({
        ...section,
        items: view.items.filter(item =>
          section.key === 'mine' ? item.addedBy === 'candidate' : item.addedBy !== 'candidate' && item.level === section.key,
        ),
      })).filter(section => section.items.length > 0),
    [view.items],
  );

  return (
    <div className="space-y-4">
      {/* Hero */}
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="h-1.5 bg-indigo-600" />
        <div className="space-y-4 px-4 py-5 sm:px-6">
          <div>
            <h1 className="text-xl font-semibold sm:text-2xl">Hello {view.firstName},</h1>
            <p className="mt-0.5 text-sm text-slate-600">
              {view.designation ? (
                <>
                  Documents for your <span className="font-medium text-slate-800">{view.designation}</span> position at {companyName}
                </>
              ) : (
                <>Documents for {companyName}</>
              )}
            </p>
          </div>

          <div className="flex flex-wrap gap-2 text-xs">
            {view.joiningDate && (
              <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-slate-700">
                <CalendarClock className="h-3.5 w-3.5" /> Joining {prettyDate(view.joiningDate)}
              </span>
            )}
            <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-slate-700">
              <TimerOff className="h-3.5 w-3.5" /> {view.expiresAt ? `Link open until ${prettyDate(view.expiresAt)}` : 'Link open until HR closes it'}
            </span>
          </div>

          {required.length > 0 && (
            <div>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="font-medium text-slate-800">
                  {requiredDone} of {required.length} required document{required.length === 1 ? '' : 's'} sent
                </span>
                <span className="text-xs text-slate-500">{percent}%</span>
              </div>
              <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-slate-100">
                <div className={cn('h-full rounded-full transition-all', allDone ? 'bg-emerald-500' : 'bg-indigo-600')} style={{ width: `${percent}%` }} />
              </div>
              {allDone && (
                <p className="mt-2 inline-flex items-center gap-1.5 text-sm text-emerald-700">
                  <CheckCircle2 className="h-4 w-4" /> Thank you — every required document is with HR.
                </p>
              )}
            </div>
          )}

          {view.message && (
            <div className="rounded-xl border-l-4 border-indigo-300 bg-indigo-50/60 px-3 py-2 text-sm text-slate-800">
              <p className="whitespace-pre-line">{view.message}</p>
            </div>
          )}
          {view.intro && <p className="whitespace-pre-line text-sm leading-relaxed text-slate-600">{view.intro}</p>}
          <p className="flex items-start gap-1.5 text-xs text-slate-500">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              Accepted: {kinds}, up to {view.maxFileMb} MB each. On a phone you can take a photo of the document.
            </span>
          </p>
        </div>
      </section>

      {view.items.length === 0 && !view.allowAdditions && (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-4 py-10 text-center text-sm text-slate-600">
          HR has not listed any documents yet. Please check back later.
        </div>
      )}

      {grouped.map(section => (
        <section key={section.key} className="space-y-2">
          <div className="flex items-baseline justify-between gap-3 px-1">
            <h2 className={cn('text-sm font-semibold', section.key === 'priority' ? 'text-amber-800' : 'text-slate-800')}>
              {section.title}
              <span className="ml-1.5 font-normal text-slate-500">· {section.items.length}</span>
            </h2>
            <span className="text-xs text-slate-500">{section.hint}</span>
          </div>
          <div className="grid grid-cols-1 gap-2">
            {section.items.map(item => (
              <DocumentCard key={item.id} item={item} token={token} view={view} onChanged={onChanged} />
            ))}
          </div>
        </section>
      ))}

      {view.allowAdditions && view.additionsLeft > 0 && <AddDocumentCard token={token} view={view} onChanged={onChanged} />}

      {/* Contact and privacy */}
      <footer className="space-y-3 rounded-2xl border border-slate-200 bg-white px-4 py-4 text-sm shadow-sm sm:px-6">
        <div>
          <p className="font-medium text-slate-800">Questions? Contact {view.contact.name}</p>
          <div className="mt-1.5 flex flex-col gap-1.5 sm:flex-row sm:flex-wrap sm:gap-5">
            {view.contact.email && (
              <a href={`mailto:${view.contact.email}`} className="inline-flex min-w-0 items-center gap-1.5 text-indigo-700 hover:underline">
                <Mail className="h-4 w-4 shrink-0" /> <span className="truncate">{view.contact.email}</span>
              </a>
            )}
            {view.contact.phone && (
              <a href={`tel:${view.contact.phone.replace(/\s+/g, '')}`} className="inline-flex items-center gap-1.5 text-indigo-700 hover:underline">
                <Phone className="h-4 w-4 shrink-0" /> {view.contact.phone}
              </a>
            )}
          </div>
        </div>
        <p className="flex items-start gap-1.5 border-t border-slate-100 pt-3 text-xs text-slate-500">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
          <span>Your documents go only to {companyName} HR. They are stored privately and used only for your hiring and joining.</span>
        </p>
      </footer>
    </div>
  );
}

/* ── one document ─────────────────────────────────────────────────────────────────────────────── */

function DocumentCard({
  item,
  token,
  view,
  onChanged,
}: {
  item: DocumentPortalItemView;
  token: string;
  view: DocumentPortalView;
  onChanged: () => Promise<void>;
}) {
  const [busy, setBusy] = useState<'upload' | string | null>(null);
  const [error, setError] = useState('');
  const status = STATUS[item.status] ?? STATUS.PENDING;
  const room = Math.max(0, item.maxFiles - item.files.length);
  const multi = item.minFiles > 1 || item.maxFiles > 1;
  const outstanding = isOutstanding(item);

  const upload = async (picked: File[]) => {
    setError('');
    if (!picked.length) return;
    if (picked.length > room) {
      setError(room === 0 ? 'This document already has all its files. Remove one to add another.' : `You can add ${room} more file${room === 1 ? '' : 's'} here.`);
      return;
    }
    for (const file of picked) {
      const problem = documentFileProblem({ name: file.name, type: file.type, size: file.size }, view);
      if (problem) {
        setError(`${file.name}: ${problem}`);
        return;
      }
    }
    setBusy('upload');
    try {
      const form = new FormData();
      form.set('token', token);
      form.set('documentId', item.id);
      for (const file of picked) form.append('file', file, file.name);
      const response = await fetch('/api/hr/documents/upload', { method: 'POST', body: form });
      if (!response.ok) {
        setError(await readError(response, 'The upload did not go through. Please try again.'));
        return;
      }
      await onChanged();
    } catch {
      setError('The upload did not go through. Check your connection and try again.');
    } finally {
      setBusy(null);
    }
  };

  const remove = async (fileId: string) => {
    setError('');
    setBusy(fileId);
    try {
      const response = await fetch('/api/hr/documents/files', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, documentId: item.id, fileId }),
      });
      if (!response.ok) {
        setError(await readError(response, 'The file could not be removed. Please try again.'));
        return;
      }
      await onChanged();
    } catch {
      setError('The file could not be removed. Check your connection and try again.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <article
      className={cn(
        'min-w-0 rounded-xl border bg-white px-3.5 py-3 shadow-sm sm:px-4',
        item.remarks ? 'border-rose-200' : item.level === 'priority' && outstanding ? 'border-amber-200' : 'border-slate-200',
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="break-words text-[15px] font-semibold text-slate-900">{item.documentType}</h3>
          {multi && (
            <div className="mt-0.5 text-xs text-slate-500">
              {item.minFiles > 1
                ? `${Math.min(item.files.length, item.minFiles)} of ${item.minFiles} files${item.maxFiles > item.minFiles ? ` · up to ${item.maxFiles}` : ''}`
                : `Up to ${item.maxFiles} files`}
            </div>
          )}
        </div>
        <span className={cn('shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset', status.className)}>{status.label}</span>
      </div>

      {(item.note || item.dueDate) && (
        <div className="mt-2 space-y-1 text-xs text-slate-600">
          {item.note && (
            <div className="flex items-start gap-1.5">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
              <span className="whitespace-pre-line">{item.note}</span>
            </div>
          )}
          {item.dueDate && outstanding && (
            <div className={cn('flex items-center gap-1.5', item.level === 'priority' ? 'text-amber-800' : '')}>
              <CalendarClock className="h-3.5 w-3.5 shrink-0" /> Please send by {prettyDate(item.dueDate)}
            </div>
          )}
        </div>
      )}

      {item.remarks && (
        <div className="mt-2 flex items-start gap-2 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="min-w-0">
            <div className="font-medium">HR asked for this again</div>
            <div className="whitespace-pre-line text-rose-800">{item.remarks}</div>
          </div>
        </div>
      )}

      {item.minFiles > 1 && (
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100">
          <div
            className={cn('h-full rounded-full', item.files.length >= item.minFiles ? 'bg-emerald-500' : 'bg-indigo-500')}
            style={{ width: `${Math.min(100, Math.round((item.files.length / item.minFiles) * 100))}%` }}
          />
        </div>
      )}

      {item.files.length > 0 && (
        <ul className="mt-2 divide-y divide-slate-100 rounded-lg border border-slate-100">
          {item.files.map(file => (
            <li key={file.id} className="flex min-w-0 items-center gap-2 px-2.5 py-2">
              <FileText className="h-4 w-4 shrink-0 text-slate-400" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm text-slate-800">{file.fileName}</div>
                <div className="text-[11px] text-slate-500">
                  {formatFileSize(file.fileSize)}
                  {shortDate(file.uploadedAt) ? ` · ${shortDate(file.uploadedAt)}` : ''}
                </div>
              </div>
              {item.canUpload && (
                <button
                  type="button"
                  onClick={() => void remove(file.id)}
                  disabled={busy !== null}
                  aria-label={`Remove ${file.fileName}`}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50"
                >
                  {busy === file.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <X className="h-4 w-4" />}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {item.canUpload && room > 0 && (
        <DropZone
          className="mt-2"
          multiple={room > 1}
          accept={documentAcceptAttribute(view.allowedKinds)}
          busy={busy === 'upload'}
          disabled={busy !== null}
          label={
            item.files.length === 0
              ? multi
                ? `Choose ${item.minFiles > 1 ? `${item.minFiles} files` : 'files'} or take photos`
                : 'Choose a file or take a photo'
              : `Add ${room === 1 ? 'one more file' : 'more files'}`
          }
          onFiles={files => void upload(files)}
        />
      )}
      {item.canUpload && room === 0 && item.files.length > 0 && (
        <p className="mt-2 text-xs text-slate-500">
          {item.status === 'REUPLOAD_REQUIRED' || item.status === 'REJECTED'
            ? item.maxFiles === 1
              ? 'Remove the old file with ✕, then upload the new one.'
              : 'Remove the file HR asked about with ✕, then upload the new copy.'
            : item.maxFiles === 1
              ? 'File received. To send a different one, remove it with ✕ first.'
              : `All ${item.maxFiles} files received. To replace one, remove it with ✕ first.`}
        </p>
      )}
      {error && <p className="mt-2 text-sm text-rose-700">{error}</p>}
    </article>
  );
}

/* ── a document of the candidate's own ────────────────────────────────────────────────────────── */

function AddDocumentCard({ token, view, onChanged }: { token: string; view: DocumentPortalView; onChanged: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async () => {
    setError('');
    const documentType = name.trim();
    if (!documentType) {
      setError('Name the document, for example “Driving licence”.');
      return;
    }
    if (!files.length) {
      setError('Choose the file to send.');
      return;
    }
    for (const file of files) {
      const problem = documentFileProblem({ name: file.name, type: file.type, size: file.size }, view);
      if (problem) {
        setError(`${file.name}: ${problem}`);
        return;
      }
    }
    setBusy(true);
    try {
      const form = new FormData();
      form.set('token', token);
      form.set('documentType', documentType);
      if (note.trim()) form.set('note', note.trim());
      for (const file of files) form.append('file', file, file.name);
      const response = await fetch('/api/hr/documents/upload', { method: 'POST', body: form });
      if (!response.ok) {
        setError(await readError(response, 'The document could not be sent. Please try again.'));
        return;
      }
      setName('');
      setNote('');
      setFiles([]);
      setOpen(false);
      await onChanged();
    } catch {
      setError('The document could not be sent. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 bg-white px-4 py-4 text-sm font-medium text-indigo-700 transition-colors hover:border-indigo-300 hover:bg-indigo-50/40"
      >
        <Plus className="h-4 w-4" /> Add another document
        <span className="font-normal text-slate-500">({view.additionsLeft} left)</span>
      </button>
    );
  }

  return (
    <section className="space-y-3 rounded-xl border border-indigo-200 bg-white px-3.5 py-3 shadow-sm sm:px-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-[15px] font-semibold">Add another document</h3>
          <p className="text-xs text-slate-500">Anything else you would like HR to have.</p>
        </div>
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-label="Close"
          className="flex h-8 w-8 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="grid grid-cols-1 gap-3">
        <label className="block min-w-0">
          <span className="mb-1 block text-xs font-medium text-slate-700">Document name</span>
          <Input value={name} onChange={event => setName(event.target.value)} maxLength={80} placeholder="For example, Driving licence" />
        </label>
        <label className="block min-w-0">
          <span className="mb-1 block text-xs font-medium text-slate-700">Note for HR (optional)</span>
          <Textarea rows={2} value={note} onChange={event => setNote(event.target.value)} maxLength={400} />
        </label>
      </div>
      {files.length > 0 ? (
        <ul className="divide-y divide-slate-100 rounded-lg border border-slate-100">
          {files.map((file, index) => (
            <li key={`${file.name}-${index}`} className="flex min-w-0 items-center gap-2 px-2.5 py-2">
              <FileText className="h-4 w-4 shrink-0 text-slate-400" />
              <span className="min-w-0 flex-1 truncate text-sm">{file.name}</span>
              <span className="shrink-0 text-[11px] text-slate-500">{formatFileSize(file.size)}</span>
              <button
                type="button"
                onClick={() => setFiles(current => current.filter((_, position) => position !== index))}
                aria-label={`Remove ${file.name}`}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-rose-50 hover:text-rose-600"
              >
                <X className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {files.length < 5 && (
        <DropZone
          multiple
          accept={documentAcceptAttribute(view.allowedKinds)}
          busy={false}
          disabled={busy}
          label={files.length ? 'Add more files' : 'Choose files or take a photo'}
          onFiles={picked => setFiles(current => [...current, ...picked].slice(0, 5))}
        />
      )}
      {error && <p className="text-sm text-rose-700">{error}</p>}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>
          Cancel
        </Button>
        <Button onClick={() => void submit()} disabled={busy} className="gap-2">
          {busy && <Loader2 className="h-4 w-4 animate-spin" />} Send document
        </Button>
      </div>
    </section>
  );
}

/* ── the upload area ──────────────────────────────────────────────────────────────────────────── */

function DropZone({
  multiple,
  accept,
  busy,
  disabled,
  label,
  onFiles,
  className,
}: {
  multiple: boolean;
  accept: string;
  busy: boolean;
  disabled: boolean;
  label: string;
  onFiles: (files: File[]) => void;
  className?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  const drop = (event: DragEvent<HTMLButtonElement>) => {
    event.preventDefault();
    setOver(false);
    if (disabled) return;
    const files = Array.from(event.dataTransfer.files || []);
    if (files.length) onFiles(multiple ? files : files.slice(0, 1));
  };

  return (
    <>
      <button
        type="button"
        disabled={disabled}
        onClick={() => input.current?.click()}
        onDragOver={event => {
          event.preventDefault();
          if (!disabled) setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
        className={cn(
          'flex w-full min-w-0 items-center justify-center gap-2 rounded-lg border-2 border-dashed px-3 py-3.5 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-60',
          over ? 'border-indigo-400 bg-indigo-50 text-indigo-800' : 'border-slate-200 bg-slate-50/60 text-slate-700 hover:border-indigo-300 hover:bg-indigo-50/40',
          className,
        )}
      >
        {busy ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" /> : <UploadCloud className="h-4 w-4 shrink-0 text-indigo-600" />}
        <span className="min-w-0 truncate font-medium">{busy ? 'Uploading…' : label}</span>
        <span className="hidden shrink-0 text-xs text-slate-500 sm:inline">{busy ? '' : 'or drag here'}</span>
      </button>
      <input
        ref={input}
        type="file"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        multiple={multiple}
        accept={accept}
        onChange={event => {
          const files = Array.from(event.target.files || []);
          event.target.value = '';
          if (files.length) onFiles(files);
        }}
      />
    </>
  );
}
