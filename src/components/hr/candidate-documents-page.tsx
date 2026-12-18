'use client';

import { useMemo, useRef, useState, type ReactNode } from 'react';
import {
  BadgeCheck,
  CalendarClock,
  CalendarDays,
  Check,
  ClipboardList,
  Copy,
  FileCheck2,
  FileText,
  Flag,
  FolderOpen,
  Hourglass,
  Link2,
  ListChecks,
  Loader2,
  Lock,
  Mail,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Checkbox } from '@/components/ui/checkbox';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { DataList, type ListColumn } from '@/components/shared/data-list';
import { InfoTip } from '@/components/shared/info-tip';
import { PageHeader } from '@/components/shared/page-header';
import { useToast } from '@/hooks/use-toast';
import { useBackNavigation } from '@/hooks/use-back-navigation';
import { cn } from '@/lib/utils';
import {
  DOCUMENT_LEVEL_LABELS,
  checklistEntryOf,
  documentAcceptAttribute,
  documentFileLimits,
  documentFileProgress,
  documentLevelOf,
  documentPortalSettingsOf,
  documentPortalState,
  documentPortalUrl,
  formatFileSize,
  sortDocuments,
  type DocumentFile,
  type DocumentLevel,
} from '@/lib/hr-document-portal';
import { openDocumentFile, removeDocumentFile, requestDocumentLink, saveDocumentItem, uploadDocumentFiles } from '@/lib/hr-document-portal-client';
import {
  HR_COLLECTIONS,
  hrStatusLabel,
  type Candidate,
  type CandidateApplication,
  type DocumentVerificationStatus,
  type JoiningRecord,
  type PreJoiningDocument,
} from '@/lib/hr-requirement';
import { HrControlError, verifyDocument } from '@/lib/hr-requirement-service';
import { DOCUMENT_VERIFICATION_FORM } from '@/lib/hr-fields/joining';
import { useHrFormFields } from './hr-fields';
import { HrAccessDenied, HrEmptyState, HrLoader } from './hr-ui';
import { ReasonDialog } from './interview-panel';
import { useHrCollection, useHrConfig, useHrPermissions } from './use-hr-config';
import { DOCUMENT_LEVEL_TIPS, DocumentEditorDialog, EmailLinkDialog } from './candidate-documents-dialogs';
import { DocumentsHeroArt, useDocumentActivity } from './candidate-documents-parts';

/**
 * One candidate's documents, at any stage — before an interview, after the offer, up to joining.
 *
 * Laid out from the user's "SEL HR — Candidate documents" design: a hero with the candidate, five
 * figure cards, the document register (a table on a desktop, cards on a phone) and a side column
 * with the upload link, the collection progress and recent activity.
 *
 * HR sees what was asked for (by level), what came in (each file, by whom), and decides on each
 * document; and runs the candidate's upload link — create, copy, email, regenerate, close. Every
 * write but the verification decision goes through the document routes (src/lib/hr-document-portal-
 * client.ts): the link, the list and the files are server-written. The decision stays the existing
 * client call, which the security rules already allow per Pre-Joining permission.
 */

type DocumentRow = PreJoiningDocument;
type Tab = 'all' | 'mandatory' | 'optional' | 'priority' | 'verify' | 'candidate';

const SETTLED: DocumentVerificationStatus[] = ['VERIFIED', 'WAIVED'];
const TO_VERIFY: DocumentVerificationStatus[] = ['UPLOADED', 'UNDER_VERIFICATION'];

const ACCENT = '#6250ce';
const PANEL = 'overflow-hidden rounded-[17px] border border-[#e1e5ef] bg-white shadow-[0_4px_14px_rgba(41,51,93,0.03)]';
const PANEL_HEAD = 'flex items-center gap-2.5 border-b border-[#edf0f5] px-4 py-3.5 sm:px-5 sm:py-[18px]';
const MUTED = 'text-xs text-[#6b788e]';

/** Requirement tags and document tiles, by level (the design's rose / purple / grey). */
const LEVEL_TAG: Record<DocumentLevel, string> = {
  priority: 'bg-[#ffe5ec] text-[#b72c50]',
  mandatory: 'bg-[#f0eaff] text-[#6650b8]',
  optional: 'bg-[#edf1f6] text-[#65738a]',
};
const LEVEL_TILE: Record<DocumentLevel, { background: string; color: string }> = {
  priority: { background: '#ffe5ec', color: '#bc3c65' },
  mandatory: { background: '#eee7ff', color: '#6550be' },
  optional: { background: '#e2efff', color: '#3471b9' },
};

/** Status pills, as in the design: pending amber, received blue, verified green. */
const STATUS_PILL: Record<DocumentVerificationStatus, string> = {
  PENDING: 'bg-[#fff1d9] text-[#98600b]',
  UPLOADED: 'bg-[#e3efff] text-[#275ba6]',
  UNDER_VERIFICATION: 'bg-[#eee7ff] text-[#5a47b5]',
  VERIFIED: 'bg-[#dcf6ec] text-[#177d65]',
  REJECTED: 'bg-[#ffe5ec] text-[#b72c50]',
  REUPLOAD_REQUIRED: 'bg-[#ffedd5] text-[#b45309]',
  WAIVED: 'bg-[#edf1f6] text-[#65738a]',
};

const TAB_LABELS: Record<Tab, string> = {
  all: 'All',
  mandatory: 'Mandatory',
  optional: 'Optional',
  priority: 'Priority',
  verify: 'To verify',
  candidate: 'Added by candidate',
};

const VALIDITY_OPTIONS = [7, 14, 30, 60, 90, 0];
const validityLabel = (days: number) => (days === 0 ? 'No expiry' : `${days} days`);

/** A Firestore Timestamp, an ISO string or millis, as a Date. */
function asDate(value: unknown): Date | null {
  if (!value) return null;
  if (value instanceof Date) return value;
  if (typeof value === 'string' || typeof value === 'number') {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  const maybe = value as { toDate?: () => Date; seconds?: number };
  if (typeof maybe.toDate === 'function') return maybe.toDate();
  if (typeof maybe.seconds === 'number') return new Date(maybe.seconds * 1000);
  return null;
}

function shortDate(value: unknown): string {
  const date = asDate(value);
  return date ? date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
}

const millis = (value: unknown) => asDate(value)?.getTime() ?? 0;

const errorText = (error: unknown) => (error instanceof HrControlError || error instanceof Error ? error.message : 'Something went wrong.');

const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(word => /^[A-Za-z]/.test(word))
    .slice(0, 2)
    .map(word => word[0].toUpperCase())
    .join('') || '?';

const hasFiles = (row: DocumentRow) => (row.files?.length ?? 0) > 0 || Boolean(row.fileUrl);

function inTab(row: DocumentRow, tab: Tab): boolean {
  const level = documentLevelOf(row);
  const byCandidate = row.addedBy === 'candidate';
  switch (tab) {
    case 'mandatory':
      return !byCandidate && level === 'mandatory';
    case 'optional':
      return !byCandidate && level === 'optional';
    case 'priority':
      return level === 'priority';
    case 'verify':
      return TO_VERIFY.includes(row.status);
    case 'candidate':
      return byCandidate;
    default:
      return true;
  }
}

/* ── small pieces ─────────────────────────────────────────────────────────────────────────────── */

function StatCard({
  icon: Icon,
  label,
  value,
  detail,
  tile,
  className,
}: {
  icon: typeof Flag;
  label: string;
  value: ReactNode;
  detail?: string;
  tile: { background: string; color: string };
  className?: string;
}) {
  return (
    <div className={cn('flex min-w-0 items-center gap-2 rounded-[15px] border border-[#e3e6ee] bg-white p-3 shadow-[0_5px_15px_rgba(41,51,93,0.04)] lg:gap-3 lg:p-[15px]', className)}>
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl lg:h-[42px] lg:w-[42px]" style={tile} aria-hidden="true">
        <Icon className="h-4 w-4 lg:h-5 lg:w-5" />
      </span>
      <div className="min-w-0">
        <div className="truncate text-xs text-[#68758a]">{label}</div>
        <div className="truncate text-xl font-bold leading-tight tracking-tight tabular-nums lg:text-2xl">{value}</div>
        {detail ? (
          <div className="truncate text-xs text-[#68758a]" title={detail}>
            {detail}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** "Upload" / "Add files" with its own hidden picker (each rendered copy of a list row gets its own). */
function UploadButton({ document, accept, busy, onUpload }: { document: DocumentRow; accept: string; busy: boolean; onUpload: (files: File[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const { max } = documentFileLimits(document);
  const count = document.files?.length ?? 0;
  const roomLeft = max - count;
  return (
    <>
      <input
        ref={input}
        type="file"
        multiple={max > 1}
        accept={accept}
        className="hidden"
        onChange={event => {
          const picked = Array.from(event.target.files || []);
          event.target.value = '';
          onUpload(picked);
        }}
      />
      <Button
        size="sm"
        variant="outline"
        className="h-8 gap-1.5 px-2.5 text-xs"
        disabled={busy || roomLeft <= 0}
        onClick={() => input.current?.click()}
        title={roomLeft <= 0 ? `At most ${max} files` : undefined}
      >
        <Upload className="h-3.5 w-3.5" /> {count ? (roomLeft > 0 ? 'Add files' : 'Full') : 'Upload'}
      </Button>
    </>
  );
}

/* ── the page ─────────────────────────────────────────────────────────────────────────────────── */

export default function CandidateDocumentsPage({ candidateId }: { candidateId: string }) {
  const { toast } = useToast();
  const { settings, actor, loading: configLoading } = useHrConfig();
  const permissions = useHrPermissions();
  const back = useBackNavigation('/hr/pre-joining', { fallbackLabel: 'Back to pre-joining' });
  const verificationFields = useHrFormFields(settings, DOCUMENT_VERIFICATION_FORM);
  const { rows: candidates, loading: candidatesLoading } = useHrCollection<Candidate>(HR_COLLECTIONS.candidates);
  const { rows: allDocuments, loading: documentsLoading } = useHrCollection<DocumentRow>(HR_COLLECTIONS.preJoining);
  const { rows: joinings } = useHrCollection<JoiningRecord>(HR_COLLECTIONS.joiningRecords);
  const { rows: applications } = useHrCollection<CandidateApplication>(HR_COLLECTIONS.applications);

  const [editor, setEditor] = useState<{ document: DocumentRow | null } | null>(null);
  const [emailOpen, setEmailOpen] = useState(false);
  const [decision, setDecision] = useState<{ document: DocumentRow; status: 'REJECTED' | 'REUPLOAD_REQUIRED' | 'WAIVED' } | null>(null);
  const [removeFor, setRemoveFor] = useState<DocumentRow | null>(null);
  const [fileToRemove, setFileToRemove] = useState<{ document: DocumentRow; file: DocumentFile } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [addingChecklist, setAddingChecklist] = useState(false);
  const [tab, setTab] = useState<Tab>('all');
  const [search, setSearch] = useState('');

  const canView = permissions.can('View', 'Pre-Joining');
  const canSend = permissions.can('Send Reminder', 'Pre-Joining');
  const canUpload = permissions.can('Upload', 'Pre-Joining');
  const canVerify = permissions.can('Verify', 'Pre-Joining');
  const canWaive = permissions.can('Waive', 'Pre-Joining');

  const portalSettings = useMemo(() => documentPortalSettingsOf(settings), [settings]);
  const candidate = candidates.find(row => row.id === candidateId) || null;
  const documents = useMemo(
    () => sortDocuments(allDocuments.filter(row => row.candidateId === candidateId)),
    [allDocuments, candidateId],
  );
  const joining = useMemo(
    () =>
      joinings
        .filter(row => row.candidateId === candidateId && !['NOT_JOINED', 'OFFER_CANCELLED'].includes(row.status))
        .sort((a, b) => millis(b.createdAt) - millis(a.createdAt))[0] || null,
    [joinings, candidateId],
  );
  const application = useMemo(
    () =>
      applications
        .filter(row => row.candidateId === candidateId)
        .sort((a, b) => millis(b.updatedAt || b.createdAt) - millis(a.updatedAt || a.createdAt))[0] || null,
    [applications, candidateId],
  );

  const figures = useMemo(() => {
    const tally = (rows: DocumentRow[]) => ({
      total: rows.length,
      settled: rows.filter(row => SETTLED.includes(row.status)).length,
      inHand: rows.filter(row => row.status !== 'PENDING' || hasFiles(row)).length,
    });
    const required = documents.filter(row => documentLevelOf(row) !== 'optional' && row.addedBy !== 'candidate' && row.status !== 'WAIVED');
    return {
      priority: tally(documents.filter(row => documentLevelOf(row) === 'priority')),
      mandatory: tally(documents.filter(row => documentLevelOf(row) === 'mandatory')),
      optional: tally(documents.filter(row => documentLevelOf(row) === 'optional')),
      toVerify: documents.filter(row => TO_VERIFY.includes(row.status)).length,
      required: tally(required),
    };
  }, [documents]);

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return documents.filter(
      row =>
        inTab(row, tab) &&
        (!needle || (row.documentType || '').toLowerCase().includes(needle) || (row.note || '').toLowerCase().includes(needle)),
    );
  }, [documents, tab, search]);

  const suggestions = useMemo(
    () =>
      Array.from(
        new Set([...(settings.documents.checklist || []).map(entry => entry.documentType), ...allDocuments.map(row => row.documentType)].filter(Boolean)),
      ).sort((a, b) => a.localeCompare(b)),
    [settings.documents.checklist, allDocuments],
  );
  const existingNames = useMemo(() => new Set(documents.map(row => (row.documentType || '').trim().toLowerCase())), [documents]);
  const activity = useDocumentActivity(actor?.organizationId, [candidateId, ...documents.map(row => row.id)]);

  if (configLoading || candidatesLoading || documentsLoading) return <HrLoader label="Loading documents…" />;
  if (!canView) return <HrAccessDenied what="candidate documents" />;

  const header = (
    <PageHeader
      title="Candidate documents"
      icon={FolderOpen}
      breadcrumbs={[{ label: 'Human Resources', href: '/hr' }, { label: 'Candidates', href: '/hr/candidates' }, { label: 'Document management' }]}
      backHref={back.href}
      backLabel={back.label}
      onBackClick={back.onClick}
    />
  );

  if (!candidate) {
    return (
      <div>
        {header}
        <HrEmptyState icon={FileText} title="Candidate not found" description="They may have been deleted, or the link is wrong." />
      </div>
    );
  }

  const joiningDate = joining ? joining.revisedJoiningDate || joining.plannedJoiningDate : '';
  const designation =
    joining?.designation || (application as (CandidateApplication & { designation?: string }) | null)?.designation || '';
  const accept = documentAcceptAttribute(portalSettings.allowedKinds);
  const hasCandidateAdded = documents.some(row => row.addedBy === 'candidate');
  const tabs = (['all', 'mandatory', 'optional', 'priority', 'verify', 'candidate'] as Tab[]).filter(key => key !== 'candidate' || hasCandidateAdded);

  /** Verified / under verification straight away; the others need a remark first. */
  const decide = async (document: DocumentRow, status: 'VERIFIED' | 'UNDER_VERIFICATION') => {
    if (!actor) return;
    setBusyId(document.id);
    try {
      await verifyDocument(document.id, { status }, actor);
      toast({ title: status === 'VERIFIED' ? `${document.documentType} verified` : 'Marked under verification' });
    } catch (error) {
      toast({ title: 'Could not update', description: errorText(error), variant: 'destructive' });
    } finally {
      setBusyId(null);
    }
  };

  const upload = async (document: DocumentRow, files: File[]) => {
    if (!files.length) return;
    const { max } = documentFileLimits(document);
    const room = max - (document.files?.length ?? 0);
    if (room <= 0) {
      toast({ title: 'No room for more files', description: `${document.documentType} takes at most ${max}. Remove one first, or raise the limit with Edit.`, variant: 'destructive' });
      return;
    }
    const chosen = files.slice(0, room);
    setBusyId(document.id);
    const result = await uploadDocumentFiles(document.id, chosen);
    setBusyId(null);
    if (!result.ok) {
      toast({ title: 'Upload failed', description: result.error, variant: 'destructive' });
      return;
    }
    toast({
      title: `${result.files.length} file${result.files.length === 1 ? '' : 's'} uploaded`,
      description: files.length > chosen.length ? `Only ${chosen.length} fitted: ${document.documentType} takes at most ${max}.` : undefined,
    });
  };

  const openFile = (document: DocumentRow, file: DocumentFile) =>
    openDocumentFile(document.id, file).catch(error => toast({ title: 'Could not open the file', description: errorText(error), variant: 'destructive' }));

  const addStandardChecklist = async () => {
    const missing = (settings.documents.checklist || [])
      .map(checklistEntryOf)
      .filter(entry => entry.documentType.trim() && !existingNames.has(entry.documentType.trim().toLowerCase()));
    if (!missing.length) {
      toast({ title: 'Nothing to add', description: 'Every standard document is already on the list.' });
      return;
    }
    setAddingChecklist(true);
    let added = 0;
    let failure = '';
    for (const entry of missing) {
      const result = await saveDocumentItem({
        action: 'add',
        candidateId,
        documentType: entry.documentType.trim(),
        level: entry.level,
        note: entry.note || null,
        minFiles: entry.minFiles,
        maxFiles: entry.maxFiles,
      });
      if (result.ok) added += 1;
      else {
        failure = result.error;
        break;
      }
    }
    setAddingChecklist(false);
    toast({
      title: added ? `${added} document${added === 1 ? '' : 's'} added` : 'Nothing added',
      description: failure || undefined,
      variant: failure ? 'destructive' : undefined,
    });
  };

  /* The register's columns. DataList renders every cell twice (phone card, desktop row): cells hold
     no ids and no controlled overlays — dialogs open from page state, menus are uncontrolled. */
  const columns: Array<ListColumn<DocumentRow>> = [
    {
      header: 'Document',
      mobile: 'title',
      className: 'min-w-[17rem] whitespace-normal',
      cell: document => {
        const level = documentLevelOf(document);
        const files = document.files || [];
        const { min } = documentFileLimits(document);
        const settled = SETTLED.includes(document.status);
        const overdue = Boolean(document.dueDate && !settled && document.dueDate < new Date().toISOString().slice(0, 10));
        const needsAttention = document.status === 'REUPLOAD_REQUIRED' || document.status === 'REJECTED';
        return (
          <div className="flex min-w-0 gap-2.5 whitespace-normal">
            <span className="mt-0.5 grid h-[35px] w-[35px] shrink-0 place-items-center rounded-xl" style={LEVEL_TILE[level]} aria-hidden="true">
              <FileText className="h-4 w-4" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="break-words text-sm font-semibold text-[#243047]">{document.documentType}</div>
              {files.length ? (
                <div className="mt-1 flex flex-wrap gap-1">
                  {files.map(file => (
                    <span key={file.id} className="inline-flex max-w-full items-center gap-1 rounded-md border border-[#e4e7ef] bg-[#f5f6fa] py-0.5 pl-1.5 pr-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => openFile(document, file)}
                        className="min-w-0 max-w-[13rem] truncate text-left font-medium text-[#5443b8] hover:underline"
                        title={`Open ${file.fileName} · ${formatFileSize(file.fileSize)} · ${shortDate(file.uploadedAt)} · ${file.uploadedVia === 'portal' ? 'by candidate' : `by ${file.uploadedByName || 'HR'}`}`}
                      >
                        {file.fileName}
                      </button>
                      <span className="shrink-0 text-[#8792a5]">{formatFileSize(file.fileSize)}</span>
                      {canUpload && !settled ? (
                        <button
                          type="button"
                          onClick={() => setFileToRemove({ document, file })}
                          className="grid h-5 w-5 shrink-0 place-items-center rounded text-[#8792a5] hover:bg-rose-50 hover:text-rose-700"
                          aria-label={`Remove ${file.fileName}`}
                        >
                          <X className="h-3 w-3" />
                        </button>
                      ) : null}
                    </span>
                  ))}
                </div>
              ) : document.fileUrl ? (
                <a href={document.fileUrl} target="_blank" rel="noreferrer" className="mt-0.5 inline-flex items-center gap-1 text-xs font-medium text-[#5443b8] hover:underline">
                  <Link2 className="h-3 w-3" aria-hidden="true" /> Open link{document.fileName ? ` · ${document.fileName}` : ''}
                </a>
              ) : (
                <div className={MUTED}>Nothing uploaded yet{min > 1 ? ` · ${min} files needed` : ''}</div>
              )}
              {document.note ? <div className="mt-0.5 text-xs text-[#6b788e]">{document.note}</div> : null}
              {document.dueDate ? (
                <div className={cn('mt-0.5 inline-flex items-center gap-1 text-[11px]', overdue ? 'font-semibold text-rose-700' : 'text-[#6b788e]')}>
                  <CalendarClock className="h-3 w-3" aria-hidden="true" /> {overdue ? 'Overdue · ' : 'Due '}
                  {shortDate(document.dueDate)}
                </div>
              ) : null}
              {document.candidateNote ? (
                <div className="mt-0.5 text-xs text-slate-600">
                  <span className="font-medium">Candidate:</span> {document.candidateNote}
                </div>
              ) : null}
              {document.verificationRemarks ? (
                <div className={cn('mt-0.5 text-xs', needsAttention ? 'text-amber-800' : 'text-[#6b788e]')}>
                  <span className="font-medium">HR remark:</span> {document.verificationRemarks}
                </div>
              ) : null}
            </div>
          </div>
        );
      },
    },
    {
      header: 'Requirement',
      cell: document => {
        const level = documentLevelOf(document);
        const progress = documentFileProgress(document);
        return (
          <div className="flex flex-col items-start gap-1">
            <span className={cn('rounded-md px-2 py-1 text-[11px] font-semibold', LEVEL_TAG[level])} title={DOCUMENT_LEVEL_TIPS[level]}>
              {DOCUMENT_LEVEL_LABELS[level]}
            </span>
            {document.addedBy === 'candidate' ? <span className="text-[11px] text-[#6b788e]">Added by candidate</span> : null}
            {progress ? <span className="text-[11px] text-[#6b788e]">{progress}</span> : null}
          </div>
        );
      },
    },
    {
      header: 'Status',
      mobile: 'aside',
      cell: document => (
        <span className="inline-flex items-center gap-1.5">
          <span className={cn('whitespace-nowrap rounded-full px-[9px] py-1 text-[11px] font-semibold', STATUS_PILL[document.status] || STATUS_PILL.PENDING)}>
            {hrStatusLabel(document.status)}
          </span>
          {busyId === document.id ? <Loader2 className="h-3.5 w-3.5 animate-spin text-[#6250ce]" aria-label="Working" /> : null}
        </span>
      ),
    },
    {
      header: 'Actions',
      mobile: 'footer',
      cell: document => {
        const settled = SETTLED.includes(document.status);
        const something = hasFiles(document);
        const busy = busyId === document.id;
        const showMenu = (canVerify && something) || canWaive || canUpload;
        if (!canUpload && !canVerify && !canWaive) return <span className={MUTED}>—</span>;
        return (
          <div className="flex flex-wrap items-center gap-1.5">
            {canUpload && !settled ? <UploadButton document={document} accept={accept} busy={busy} onUpload={files => upload(document, files)} /> : null}
            {canVerify && something && document.status !== 'VERIFIED' ? (
              <Button size="sm" className="h-8 gap-1.5 px-2.5 text-xs text-white" style={{ background: ACCENT }} disabled={busy} onClick={() => decide(document, 'VERIFIED')}>
                <Check className="h-3.5 w-3.5" /> Verify
              </Button>
            ) : null}
            {showMenu ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="sm" variant="outline" className="h-8 w-8 p-0" aria-label={`More for ${document.documentType}`} disabled={busy}>
                    <MoreHorizontal className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {canVerify && something && !settled ? (
                    <DropdownMenuItem onClick={() => setDecision({ document, status: 'REUPLOAD_REQUIRED' })}>
                      <RotateCcw className="mr-2 h-3.5 w-3.5" /> Ask to re-upload
                    </DropdownMenuItem>
                  ) : null}
                  {canVerify && something && document.status !== 'UNDER_VERIFICATION' && !settled ? (
                    <DropdownMenuItem onClick={() => decide(document, 'UNDER_VERIFICATION')}>
                      <FileCheck2 className="mr-2 h-3.5 w-3.5" /> Under verification
                    </DropdownMenuItem>
                  ) : null}
                  {canVerify && something && document.status !== 'REJECTED' ? (
                    <DropdownMenuItem className="text-rose-700" onClick={() => setDecision({ document, status: 'REJECTED' })}>
                      <X className="mr-2 h-3.5 w-3.5" /> Reject
                    </DropdownMenuItem>
                  ) : null}
                  {canWaive && document.status !== 'WAIVED' ? (
                    <DropdownMenuItem onClick={() => setDecision({ document, status: 'WAIVED' })}>
                      <BadgeCheck className="mr-2 h-3.5 w-3.5" /> Waive
                    </DropdownMenuItem>
                  ) : null}
                  {canUpload ? (
                    <>
                      {(canVerify && something) || canWaive ? <DropdownMenuSeparator /> : null}
                      <DropdownMenuItem onClick={() => setEditor({ document })}>
                        <Pencil className="mr-2 h-3.5 w-3.5" /> Edit
                      </DropdownMenuItem>
                      <DropdownMenuItem className="text-rose-700" onClick={() => setRemoveFor(document)}>
                        <Trash2 className="mr-2 h-3.5 w-3.5" /> Remove from the list
                      </DropdownMenuItem>
                    </>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </div>
        );
      },
    },
  ];

  const stage = application ? hrStatusLabel(application.stage) : '';

  return (
    <div className="keep-light space-y-0 text-[#243047]">
      {header}

      {/* Hero */}
      <section
        className="relative isolate mt-3 flex items-center gap-3 overflow-hidden rounded-[20px] px-3.5 pb-11 pt-[18px] sm:gap-[17px] sm:px-[26px] sm:pb-[58px] sm:pt-[25px]"
        style={{ background: 'linear-gradient(110deg,#e9e2ff 15%,#e5eafa 58%,#fce5ce)' }}
      >
        <DocumentsHeroArt className="absolute bottom-0 right-0 -z-10 h-full w-[70%] opacity-[0.22] sm:w-[47%] sm:opacity-[0.65]" />
        <div
          className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-white text-lg font-extrabold text-[#6250b7] shadow-[0_5px_18px_rgba(84,70,135,0.08)] sm:h-16 sm:w-16 sm:rounded-[20px] sm:text-2xl"
          aria-hidden="true"
        >
          {initialsOf(candidate.name)}
        </div>
        <div className="min-w-0">
          {stage ? <span className="inline-block rounded-full bg-[#e5f6ee] px-[9px] py-1 text-[11px] font-bold text-[#16734e]">✓ {stage}</span> : null}
          <h1 className="mt-1 truncate text-[22px] font-bold leading-tight tracking-[-0.9px] sm:text-[28px]">{candidate.name}</h1>
          <p className="mt-1 text-sm text-[#515b77]">{designation ? `${designation} · ` : ''}Candidate document management</p>
        </div>
      </section>

      {/* Figures, overlapping the hero */}
      <section aria-label="Documents at a glance" className="relative mx-[5px] -mt-6 mb-[15px] grid grid-cols-2 gap-[7px] sm:mx-[18px] sm:-mt-9 sm:mb-[22px] sm:gap-3 md:grid-cols-5">
        <StatCard icon={Flag} label="Priority" tile={{ background: '#ffe5ec', color: '#bc3c65' }} value={`${figures.priority.inHand}/${figures.priority.total}`} detail={`Received · ${figures.priority.settled} verified`} />
        <StatCard icon={ClipboardList} label="Mandatory" tile={{ background: '#eee7ff', color: '#6550be' }} value={`${figures.mandatory.inHand}/${figures.mandatory.total}`} detail={`Received · ${figures.mandatory.settled} verified`} />
        <StatCard icon={FileText} label="Optional" tile={{ background: '#e2efff', color: '#3471b9' }} value={`${figures.optional.inHand}/${figures.optional.total}`} detail={`Received · ${figures.optional.settled} verified`} />
        <StatCard icon={Hourglass} label="To verify" tile={{ background: '#fff1d8', color: '#a46a11' }} value={figures.toVerify} detail={figures.toVerify ? 'Awaiting review' : 'Nothing waiting'} />
        <StatCard
          icon={CalendarDays}
          label="Joining date"
          tile={{ background: '#dcf6ec', color: '#177d65' }}
          value={<span className="text-[17px] lg:text-[19px]">{joiningDate ? shortDate(joiningDate) : 'Not set'}</span>}
          detail={designation || undefined}
          className="col-span-2 md:col-span-1"
        />
      </section>

      <div className="grid grid-cols-1 items-start gap-[18px] min-[1050px]:grid-cols-[minmax(0,1fr)_330px]">
        {/* Document register */}
        <section className={PANEL} aria-label="Document register">
          <div className={cn(PANEL_HEAD, 'flex-wrap')}>
            <div className="min-w-0">
              <h2 className="flex items-center gap-2 text-[17px] font-bold tracking-[-0.3px]">
                Document register
                <span className="rounded-md bg-[#f0eaff] px-2 py-0.5 text-[11px] font-semibold text-[#6650b8]">{documents.length}</span>
                <InfoTip label="About the register">Received counts every document with something uploaded; verified or waived documents count as done.</InfoTip>
              </h2>
              <p className={MUTED}>Collect, review and verify candidate documents.</p>
            </div>
            {canUpload ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="sm" className="ml-auto gap-1.5 text-white" style={{ background: ACCENT }} disabled={addingChecklist}>
                    {addingChecklist ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />} Add document
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onClick={() => setEditor({ document: null })}>
                    <Plus className="mr-2 h-3.5 w-3.5" /> A document
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={addStandardChecklist}>
                    <ListChecks className="mr-2 h-3.5 w-3.5" /> The standard checklist
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2 px-3 py-2.5 sm:px-[18px] sm:py-3.5">
            <div className="flex w-full gap-1 overflow-x-auto rounded-[10px] bg-[#f3f4f8] p-1 sm:w-auto" role="tablist" aria-label="Filter documents">
              {tabs.map(key => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={tab === key}
                  onClick={() => setTab(key)}
                  className={cn(
                    'shrink-0 whitespace-nowrap rounded-[7px] px-2.5 py-[7px] text-xs font-semibold transition-colors',
                    tab === key ? 'bg-white text-[#6250ce] shadow-[0_1px_5px_rgba(41,51,93,0.08)]' : 'text-[#647087] hover:text-[#6250ce]',
                  )}
                >
                  {TAB_LABELS[key]}
                  {key === 'verify' && figures.toVerify ? <span className="ml-1 opacity-70">{figures.toVerify}</span> : null}
                </button>
              ))}
            </div>
            <div className="relative min-w-[140px] flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8792a5]" aria-hidden="true" />
              <Input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search documents…" aria-label="Search documents" className="h-9 pl-8" />
            </div>
          </div>

          {documents.length === 0 ? (
            <div className="px-4 pb-4">
              <HrEmptyState
                icon={ListChecks}
                title="No documents asked for yet"
                description={
                  canUpload
                    ? 'Add documents one by one, or the standard checklist from HR Settings › Documents. Then send the candidate the upload link.'
                    : 'Nothing has been requested from this candidate.'
                }
              />
            </div>
          ) : (
            <div className="px-3 pb-3 sm:px-0 sm:pb-0">
              <DataList frameless rows={visible} columns={columns} empty={<p className="px-4 py-6 text-center text-sm text-[#6b788e]">No matching documents.</p>} />
            </div>
          )}

          <div className="border-t border-[#edf0f5] px-[18px] py-3 text-xs text-[#6b788e]">
            Showing {visible.length} of {documents.length} document{documents.length === 1 ? '' : 's'}
          </div>
        </section>

        {/* Side column */}
        <aside className="grid grid-cols-1 gap-4 sm:grid-cols-2 min-[1050px]:sticky min-[1050px]:top-4 min-[1050px]:grid-cols-1">
          <UploadLinkPanel
            candidate={candidate}
            documentsCount={documents.length}
            defaultValidDays={portalSettings.linkValidDays}
            enabled={portalSettings.enabled}
            canSend={canSend}
            onEmail={() => setEmailOpen(true)}
          />

          <section className={PANEL}>
            <div className={PANEL_HEAD}>
              <h2 className="text-[17px] font-bold tracking-[-0.3px]">Collection progress</h2>
            </div>
            <div className="px-5 py-[18px]">
              {(() => {
                const percent = figures.required.total ? Math.round((figures.required.inHand / figures.required.total) * 100) : 0;
                return (
                  <>
                    <div className="flex items-center justify-between">
                      <span className={MUTED}>Required documents</span>
                      <strong className="text-[25px] leading-none" style={{ color: ACCENT }}>
                        {percent}%
                      </strong>
                    </div>
                    <div className="my-3 h-[9px] overflow-hidden rounded-full bg-[#eaeaf4]" role="progressbar" aria-label="Required documents received" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
                      <span className="block h-full rounded-full transition-all duration-300" style={{ width: `${percent}%`, background: 'linear-gradient(90deg,#7560de,#31b9a2)' }} />
                    </div>
                    <p className={MUTED}>
                      {figures.required.total
                        ? `${figures.required.inHand} of ${figures.required.total} required documents received · ${figures.required.settled} verified`
                        : 'No required documents on the list.'}
                    </p>
                  </>
                );
              })()}
            </div>
          </section>

          <section className={cn(PANEL, 'sm:col-span-2 min-[1050px]:col-span-1')}>
            <div className={PANEL_HEAD}>
              <h2 className="text-[17px] font-bold tracking-[-0.3px]">Recent activity</h2>
            </div>
            <div className="px-5 py-[18px]">
              {activity.error ? (
                <p className={MUTED}>Activity is not available.</p>
              ) : activity.loading ? (
                <p className={cn(MUTED, 'flex items-center gap-1.5')}>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading…
                </p>
              ) : activity.rows.length === 0 ? (
                <p className={MUTED}>Nothing recorded yet.</p>
              ) : (
                <ol className="ml-[5px] border-l-2 border-[#e6e4f6] pl-[13px]">
                  {activity.rows.map(entry => (
                    <li key={entry.id} className="relative pb-[15px] pl-[7px] last:pb-0">
                      <span className="absolute -left-[20px] top-1.5 h-[11px] w-[11px] rounded-full border-2 border-white" style={{ background: '#8876dd' }} aria-hidden="true" />
                      <div className="text-[13px] font-semibold text-[#243047]">{entry.action}</div>
                      {entry.summary && entry.summary !== entry.action ? <div className="text-xs text-[#515b77]">{entry.summary}</div> : null}
                      <div className={MUTED}>
                        {shortDate(entry.createdAt)}
                        {entry.userName ? ` · ${entry.userName}` : ''}
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </section>
        </aside>
      </div>

      {editor ? (
        <DocumentEditorDialog
          key={editor.document?.id || 'new'}
          candidateId={candidateId}
          document={editor.document}
          suggestions={suggestions}
          existingNames={existingNames}
          onClose={() => setEditor(null)}
        />
      ) : null}

      {emailOpen ? (
        <EmailLinkDialog
          candidateId={candidateId}
          candidateName={candidate.name}
          candidateEmail={candidate.email || ''}
          portal={candidate.documentPortal}
          state={documentPortalState(candidate.documentPortal)}
          validDays={portalSettings.linkValidDays}
          seedChecklist={documents.length === 0}
          onClose={() => setEmailOpen(false)}
        />
      ) : null}

      <ReasonDialog
        open={Boolean(decision)}
        title={
          decision
            ? `${decision.document.documentType} — ${decision.status === 'WAIVED' ? 'waive' : decision.status === 'REJECTED' ? 'reject' : 'ask to re-upload'}`
            : ''
        }
        reasonField={verificationFields.field('remarks')}
        placeholder="e.g. The relieving letter is unclear; please upload a readable copy."
        confirmLabel={decision?.status === 'WAIVED' ? 'Waive' : decision?.status === 'REJECTED' ? 'Reject' : 'Ask to re-upload'}
        destructive={decision?.status === 'REJECTED'}
        onClose={() => setDecision(null)}
        onConfirm={async remarks => {
          if (!actor || !decision) return;
          try {
            await verifyDocument(decision.document.id, { status: decision.status, remarks }, actor);
            toast({ title: 'Document updated', description: decision.status === 'WAIVED' ? undefined : 'The candidate sees your remark on their upload page.' });
            setDecision(null);
          } catch (error) {
            toast({ title: 'Could not update', description: errorText(error), variant: 'destructive' });
          }
        }}
      />

      <ReasonDialog
        open={Boolean(removeFor)}
        title={removeFor ? `Remove ${removeFor.documentType}` : ''}
        description="It comes off the candidate’s list and their upload page. Files already uploaded are kept with the record."
        reasonLabel="Reason"
        optional
        placeholder="e.g. Not needed for this position"
        confirmLabel="Remove"
        destructive
        onClose={() => setRemoveFor(null)}
        onConfirm={async reason => {
          if (!removeFor) return;
          const result = await saveDocumentItem({ action: 'remove', documentId: removeFor.id, reason: reason.trim() || null });
          if (!result.ok) {
            toast({ title: 'Could not remove', description: result.error, variant: 'destructive' });
            return;
          }
          toast({ title: `${removeFor.documentType} removed` });
          setRemoveFor(null);
        }}
      />

      <ConfirmDialog
        open={Boolean(fileToRemove)}
        onOpenChange={open => !open && setFileToRemove(null)}
        title="Remove this file?"
        description={fileToRemove ? `${fileToRemove.file.fileName} is removed from ${fileToRemove.document.documentType}. This cannot be undone.` : undefined}
        confirmLabel="Remove file"
        destructive
        onConfirm={async () => {
          if (!fileToRemove) return;
          const result = await removeDocumentFile({ documentId: fileToRemove.document.id, fileId: fileToRemove.file.id });
          if (!result.ok) {
            toast({ title: 'Could not remove the file', description: result.error, variant: 'destructive' });
            return;
          }
          toast({ title: 'File removed' });
          setFileToRemove(null);
        }}
      />
    </div>
  );
}

/* ── the upload link ──────────────────────────────────────────────────────────────────────────── */

function UploadLinkPanel({
  candidate,
  documentsCount,
  defaultValidDays,
  enabled,
  canSend,
  onEmail,
}: {
  candidate: Candidate;
  documentsCount: number;
  defaultValidDays: number;
  enabled: boolean;
  canSend: boolean;
  onEmail: () => void;
}) {
  const { toast } = useToast();
  const portal = candidate.documentPortal || null;
  const state = documentPortalState(portal);
  const [validDays, setValidDays] = useState(String(defaultValidDays));
  const [seed, setSeed] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<'regenerate' | 'close' | null>(null);

  const url = portal?.token && typeof window !== 'undefined' ? documentPortalUrl(window.location.origin, portal.token) : '';

  const run = async (action: 'create' | 'regenerate' | 'close' | 'reopen' | 'update', extra: { validDays?: number; allowAdditions?: boolean } = {}) => {
    setBusy(action);
    const result = await requestDocumentLink({
      candidateId: candidate.id,
      action,
      ...(action === 'create' || action === 'regenerate' || action === 'reopen' ? { validDays: Number(validDays) } : {}),
      ...(action === 'create' && documentsCount === 0 ? { seedChecklist: seed } : {}),
      ...extra,
    });
    setBusy(null);
    if (!result.ok) {
      toast({ title: 'Could not update the link', description: result.error, variant: 'destructive' });
      return false;
    }
    const titles = {
      create: 'Upload link created',
      regenerate: 'New link made — the old one no longer works',
      close: 'Link closed',
      reopen: 'Link opened again',
      update: 'Link updated',
    } as const;
    toast({
      title: titles[action],
      description: result.seeded ? `${result.seeded} standard document${result.seeded === 1 ? '' : 's'} added to the list.` : undefined,
    });
    return true;
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      toast({ title: 'Link copied', description: 'Paste it into a message to the candidate.' });
    } catch {
      toast({ title: 'Could not copy', description: url, variant: 'destructive' });
    }
  };

  const pill =
    state === 'open'
      ? { text: `● ${portal?.expiresAt ? `Open until ${shortDate(portal.expiresAt)}` : 'Open · no expiry'}`, className: 'bg-[#e5f6ee] text-[#16734e]' }
      : state === 'expired'
        ? { text: `Expired ${shortDate(portal?.expiresAt)}`, className: 'bg-[#fff1d9] text-[#98600b]' }
        : state === 'closed'
          ? { text: `Closed${portal?.closedAt ? ` ${shortDate(portal.closedAt)}` : ''}`, className: 'bg-[#edf1f6] text-[#65738a]' }
          : { text: 'Not created', className: 'bg-[#edf1f6] text-[#65738a]' };

  const validitySelect = (className?: string) => (
    <Select value={validDays} onValueChange={setValidDays} disabled={!canSend}>
      <SelectTrigger className={cn('h-9 text-xs', className)} aria-label="Link stays open for"><SelectValue /></SelectTrigger>
      <SelectContent>
        {Array.from(new Set([...VALIDITY_OPTIONS, Number(defaultValidDays)])).map(days => (
          <SelectItem key={days} value={String(days)}>{validityLabel(days)}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  const facts: string[] = [];
  if (portal?.emailSentAt) {
    facts.push(`Last emailed to ${portal.sentToEmail || 'the candidate'} on ${shortDate(portal.emailSentAt)}${(portal.emailCount ?? 0) > 1 ? ` (${portal.emailCount} times)` : ''}`);
  }
  if (portal?.token) {
    facts.push(portal.openCount ? `${portal.openCount} open${portal.openCount === 1 ? '' : 's'} · last opened ${shortDate(portal.lastOpenedAt)}` : 'Not opened yet');
  }
  if (portal?.lastUploadAt) facts.push(`Last upload ${shortDate(portal.lastUploadAt)}`);
  if (portal?.submittedAt) facts.push(`Candidate submitted their documents on ${shortDate(portal.submittedAt)}`);

  const primary = 'gap-1.5 text-white';
  const primaryStyle = { background: ACCENT };

  return (
    <section className={PANEL}>
      <div className={PANEL_HEAD}>
        <h2 className="text-[17px] font-bold tracking-[-0.3px]">Candidate upload link</h2>
        <InfoTip label="About the upload link">
          A page the candidate opens without signing in, under your company letterhead, to upload the documents on this list — before an interview, after the offer, any
          time. Only someone holding the link can open it; regenerate it to stop an old link working.
        </InfoTip>
      </div>
      <div className="px-5 py-[18px]">
        {!enabled ? (
          <p className="text-sm text-[#6b788e]">Upload links are switched off in HR Settings › Documents.</p>
        ) : (
          <>
            <span className={cn('inline-block rounded-full px-[9px] py-1 text-[11px] font-bold', pill.className)}>{pill.text}</span>

            {state === 'none' ? (
              <div className="mt-3.5 space-y-3">
                <div>
                  <Label className="text-[11px] text-[#6b788e]">Open for</Label>
                  {validitySelect('w-full')}
                </div>
                {documentsCount === 0 ? (
                  <label className="flex items-center gap-2 text-xs text-slate-700">
                    <Checkbox checked={seed} onCheckedChange={value => setSeed(value === true)} disabled={!canSend} />
                    Add the standard checklist
                  </label>
                ) : null}
                {canSend ? (
                  <div className="grid grid-cols-2 gap-2">
                    <Button size="sm" className={primary} style={primaryStyle} disabled={busy !== null} onClick={() => run('create')}>
                      {busy === 'create' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Link2 className="h-3.5 w-3.5" />} Create link
                    </Button>
                    <Button size="sm" variant="outline" className="gap-1.5" disabled={busy !== null} onClick={onEmail}>
                      <Mail className="h-3.5 w-3.5" /> Create &amp; email
                    </Button>
                  </div>
                ) : (
                  <p className={MUTED}>Sending the link needs Pre-Joining › Send Reminder.</p>
                )}
              </div>
            ) : (
              <>
                {url ? (
                  <div className="my-3.5 flex items-center gap-1.5 rounded-[10px] border border-[#e4e7ef] bg-[#f5f6fa] p-2">
                    <input
                      readOnly
                      value={url}
                      aria-label="Upload link"
                      onFocus={event => event.currentTarget.select()}
                      className={cn('w-full min-w-0 border-0 bg-transparent font-mono text-xs outline-none', state === 'open' ? 'text-[#55637a]' : 'text-slate-400 line-through')}
                    />
                    {state === 'open' ? (
                      <Button size="sm" variant="outline" className="h-7 shrink-0 gap-1 px-2 text-xs" onClick={copy}>
                        <Copy className="h-3.5 w-3.5" /> Copy
                      </Button>
                    ) : null}
                  </div>
                ) : null}

                {canSend ? (
                  state === 'open' ? (
                    <div className="grid grid-cols-2 gap-2">
                      <Button size="sm" className={primary} style={primaryStyle} disabled={busy !== null} onClick={onEmail}>
                        <Mail className="h-3.5 w-3.5" /> Email link
                      </Button>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button size="sm" variant="outline" className="gap-1.5" disabled={busy !== null}>
                            {busy === 'update' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CalendarClock className="h-3.5 w-3.5" />} Expiry
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuLabel className="text-xs">Keep it open for, from today</DropdownMenuLabel>
                          {VALIDITY_OPTIONS.map(days => (
                            <DropdownMenuItem key={days} onClick={() => run('update', { validDays: days })}>
                              {validityLabel(days)}
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuContent>
                      </DropdownMenu>
                      <Button size="sm" variant="outline" className="gap-1.5" disabled={busy !== null} onClick={() => setConfirm('regenerate')}>
                        <RefreshCw className="h-3.5 w-3.5" /> Regenerate
                      </Button>
                      <Button size="sm" variant="outline" className="gap-1.5 text-[#b72c50]" disabled={busy !== null} onClick={() => setConfirm('close')}>
                        <Lock className="h-3.5 w-3.5" /> Close link
                      </Button>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {validitySelect('w-full')}
                      <div className="grid grid-cols-2 gap-2">
                        <Button size="sm" className={cn(primary, 'col-span-2')} style={primaryStyle} disabled={busy !== null} onClick={onEmail}>
                          <Mail className="h-3.5 w-3.5" /> Reopen &amp; email
                        </Button>
                        <Button size="sm" variant="outline" className="gap-1.5" disabled={busy !== null} onClick={() => run('reopen')}>
                          {busy === 'reopen' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />} Reopen
                        </Button>
                        <Button size="sm" variant="outline" className="gap-1.5" disabled={busy !== null} onClick={() => setConfirm('regenerate')}>
                          <RefreshCw className="h-3.5 w-3.5" /> New link
                        </Button>
                      </div>
                    </div>
                  )
                ) : (
                  <p className={MUTED}>Sending the link needs Pre-Joining › Send Reminder.</p>
                )}

                <div className="mt-4 flex items-center justify-between gap-3 border-t border-[#edf0f5] pt-[15px]">
                  <span className="flex min-w-0 items-center gap-1.5 text-sm">
                    Candidate can add documents
                    <InfoTip label="About candidate additions">
                      The candidate can upload documents of their own beyond this list — a second experience letter, a certificate. They appear as “Added by candidate”.
                    </InfoTip>
                  </span>
                  <Switch
                    checked={Boolean(portal?.allowAdditions)}
                    disabled={!canSend || busy !== null}
                    aria-label="Candidate can add documents"
                    onCheckedChange={value => run('update', { allowAdditions: value })}
                  />
                </div>

                {facts.length ? (
                  <div className={cn(MUTED, 'mt-3 space-y-0.5')}>
                    {facts.map(fact => (
                      <div key={fact}>{fact}</div>
                    ))}
                  </div>
                ) : null}
                {portal?.emailError ? <p className="mt-2 text-xs text-rose-700">The last email failed: {portal.emailError}</p> : null}
                {portal?.message ? (
                  <p className="mt-2 text-xs text-slate-600">
                    <span className="font-medium">Message on the page:</span> {portal.message}
                  </p>
                ) : null}
              </>
            )}
          </>
        )}
      </div>

      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={open => !open && setConfirm(null)}
        title={confirm === 'regenerate' ? 'Make a new link?' : 'Close the link?'}
        description={
          confirm === 'regenerate'
            ? 'The link the candidate has stops working at once. Send them the new one.'
            : 'The candidate can no longer open the upload page. You can reopen it later.'
        }
        confirmLabel={confirm === 'regenerate' ? 'Make a new link' : 'Close link'}
        destructive={confirm === 'close'}
        loading={busy !== null}
        onConfirm={async () => {
          if (!confirm) return;
          const done = await run(confirm);
          if (done) setConfirm(null);
        }}
      />
    </section>
  );
}
