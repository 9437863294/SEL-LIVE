'use client';

import { useMemo, useRef, useState } from 'react';
import {
  BadgeCheck,
  CalendarClock,
  Check,
  Copy,
  ExternalLink,
  FileCheck2,
  FileText,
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
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Checkbox } from '@/components/ui/checkbox';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { InfoTip } from '@/components/shared/info-tip';
import { PageHeader } from '@/components/shared/page-header';
import { StatusBadge } from '@/components/shared/status-badge';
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
import { HrAccessDenied, HrEmptyState, HrLoader, HrSection, hrBadgeTone } from './hr-ui';
import { ReasonDialog } from './interview-panel';
import { useHrCollection, useHrConfig, useHrPermissions } from './use-hr-config';
import { DOCUMENT_LEVEL_TIPS, DocumentEditorDialog, EmailLinkDialog } from './candidate-documents-dialogs';

/**
 * One candidate's documents, at any stage — before an interview, after the offer, up to joining.
 *
 * HR sees what was asked for (by level), what came in (each file, by whom), and decides on each
 * document; and runs the candidate's upload link — create, copy, email, regenerate, close. Every
 * write but the verification decision goes through the document routes (src/lib/hr-document-portal-
 * client.ts): the link, the list and the files are server-written. The decision stays the existing
 * client call, which the security rules already allow per Pre-Joining permission.
 */

type DocumentRow = PreJoiningDocument;

const SETTLED: DocumentVerificationStatus[] = ['VERIFIED', 'WAIVED'];
const TO_VERIFY: DocumentVerificationStatus[] = ['UPLOADED', 'UNDER_VERIFICATION'];

const LEVEL_CHIP: Record<DocumentLevel, string> = {
  priority: 'border-rose-200 bg-rose-50 text-rose-700',
  mandatory: 'border-indigo-200 bg-indigo-50 text-indigo-700',
  optional: 'border-slate-200 bg-slate-50 text-slate-600',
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

/* ── the strip of figures ─────────────────────────────────────────────────────────────────────── */

function Stat({ label, value, detail, accent, className }: { label: string; value: React.ReactNode; detail?: string; accent: string; className?: string }) {
  return (
    <div className={cn('min-w-0 bg-card px-3 py-2 sm:px-3.5', className)}>
      <div className="flex min-w-0 items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wide text-muted-foreground">
        <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: accent }} aria-hidden="true" />
        <span className="truncate" title={label}>{label}</span>
      </div>
      <div className="mt-0.5 truncate text-lg font-extrabold leading-tight tabular-nums">{value}</div>
      {detail ? <div className="truncate text-[11px] text-muted-foreground" title={detail}>{detail}</div> : null}
    </div>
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

  const groups = useMemo(() => {
    const byCandidate = documents.filter(row => row.addedBy === 'candidate');
    const fromHr = documents.filter(row => row.addedBy !== 'candidate');
    const ofLevel = (level: DocumentLevel) => fromHr.filter(row => documentLevelOf(row) === level);
    return [
      { key: 'priority', title: DOCUMENT_LEVEL_LABELS.priority, tip: DOCUMENT_LEVEL_TIPS.priority, rows: ofLevel('priority') },
      { key: 'mandatory', title: DOCUMENT_LEVEL_LABELS.mandatory, tip: DOCUMENT_LEVEL_TIPS.mandatory, rows: ofLevel('mandatory') },
      { key: 'optional', title: DOCUMENT_LEVEL_LABELS.optional, tip: DOCUMENT_LEVEL_TIPS.optional, rows: ofLevel('optional') },
      { key: 'candidate', title: 'Added by the candidate', tip: 'Documents the candidate uploaded on their own, beyond what was asked for.', rows: byCandidate },
    ].filter(group => group.rows.length > 0);
  }, [documents]);

  const figures = useMemo(() => {
    const tally = (rows: DocumentRow[]) => ({
      total: rows.length,
      settled: rows.filter(row => SETTLED.includes(row.status)).length,
      inHand: rows.filter(row => row.status !== 'PENDING' || (row.files?.length ?? 0) > 0 || row.fileUrl).length,
    });
    return {
      priority: tally(documents.filter(row => documentLevelOf(row) === 'priority')),
      mandatory: tally(documents.filter(row => documentLevelOf(row) === 'mandatory')),
      optional: tally(documents.filter(row => documentLevelOf(row) === 'optional')),
      toVerify: documents.filter(row => TO_VERIFY.includes(row.status)).length,
    };
  }, [documents]);

  const suggestions = useMemo(
    () =>
      Array.from(
        new Set([...(settings.documents.checklist || []).map(entry => entry.documentType), ...allDocuments.map(row => row.documentType)].filter(Boolean)),
      ).sort((a, b) => a.localeCompare(b)),
    [settings.documents.checklist, allDocuments],
  );
  const existingNames = useMemo(() => new Set(documents.map(row => (row.documentType || '').trim().toLowerCase())), [documents]);

  if (configLoading || candidatesLoading || documentsLoading) return <HrLoader label="Loading documents…" />;
  if (!canView) return <HrAccessDenied what="candidate documents" />;
  if (!candidate) {
    return (
      <div>
        <PageHeader title="Candidate documents" backHref={back.href} backLabel={back.label} onBackClick={back.onClick} />
        <HrEmptyState icon={FileText} title="Candidate not found" description="They may have been deleted, or the link is wrong." />
      </div>
    );
  }

  const joiningDate = joining ? joining.revisedJoiningDate || joining.plannedJoiningDate : '';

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

  return (
    <div className="space-y-4">
      <PageHeader
        title={`${candidate.name} — documents`}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
        badge={
          application ? (
            <StatusBadge status={application.stage} tone={hrBadgeTone(application.stage)}>
              {hrStatusLabel(application.stage)}
            </StatusBadge>
          ) : undefined
        }
        actions={
          canUpload ? (
            <Button size="sm" className="gap-1.5" onClick={() => setEditor({ document: null })}>
              <Plus className="h-3.5 w-3.5" /> Add document
            </Button>
          ) : undefined
        }
      />

      <section
        aria-label="Documents at a glance"
        className={cn(
          'grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-border/60 bg-border/60 shadow-sm',
          joiningDate ? 'sm:grid-cols-5' : 'sm:grid-cols-4',
        )}
      >
        <Stat label="Priority" accent="#e11d48" value={`${figures.priority.settled}/${figures.priority.total}`} detail={`${figures.priority.inHand} received`} />
        <Stat label="Mandatory" accent="#4f46e5" value={`${figures.mandatory.settled}/${figures.mandatory.total}`} detail={`${figures.mandatory.inHand} received`} />
        <Stat label="Optional" accent="#64748b" value={`${figures.optional.settled}/${figures.optional.total}`} detail={`${figures.optional.inHand} received`} />
        <Stat label="To verify" accent="#d97706" value={figures.toVerify} detail={figures.toVerify ? 'waiting for a decision' : 'nothing waiting'} />
        {joiningDate ? <Stat label="Joining" accent="#059669" value={shortDate(joiningDate)} detail={joining?.designation} className="col-span-2 sm:col-span-1" /> : null}
      </section>

      <UploadLinkCard
        candidate={candidate}
        documentsCount={documents.length}
        defaultValidDays={portalSettings.linkValidDays}
        enabled={portalSettings.enabled}
        canSend={canSend}
        onEmail={() => setEmailOpen(true)}
      />

      <HrSection
        title={`Documents${documents.length ? ` · ${documents.length}` : ''}`}
        tip="Verified or waived documents count as done. Figures above show done out of asked, and how many have arrived."
        actions={
          canUpload ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="outline" className="gap-1.5" disabled={addingChecklist}>
                  {addingChecklist ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />} Add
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
          ) : undefined
        }
      >
        {groups.length === 0 ? (
          <HrEmptyState
            icon={ListChecks}
            title="No documents asked for yet"
            description={
              canUpload
                ? 'Add documents one by one, or the standard checklist from HR Settings › Documents. Then send the candidate the upload link.'
                : 'Nothing has been requested from this candidate.'
            }
          />
        ) : (
          <div className="space-y-5">
            {groups.map(group => (
              <div key={group.key} className="min-w-0">
                <div className="mb-2 flex items-center gap-1.5">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">{group.title}</h3>
                  <InfoTip label={`About “${group.title}”`}>{group.tip}</InfoTip>
                  <span className="text-xs text-muted-foreground">
                    · {group.rows.filter(row => SETTLED.includes(row.status)).length} of {group.rows.length} done
                  </span>
                </div>
                <div className="space-y-2">
                  {group.rows.map(document => (
                    <DocumentCard
                      key={document.id}
                      document={document}
                      busy={busyId === document.id}
                      accept={documentAcceptAttribute(portalSettings.allowedKinds)}
                      canUpload={canUpload}
                      canVerify={canVerify}
                      canWaive={canWaive}
                      onUpload={files => upload(document, files)}
                      onOpenFile={file =>
                        openDocumentFile(document.id, file).catch(error =>
                          toast({ title: 'Could not open the file', description: errorText(error), variant: 'destructive' }),
                        )
                      }
                      onRemoveFile={file => setFileToRemove({ document, file })}
                      onVerify={() => decide(document, 'VERIFIED')}
                      onUnderVerification={() => decide(document, 'UNDER_VERIFICATION')}
                      onDecision={status => setDecision({ document, status })}
                      onEdit={() => setEditor({ document })}
                      onRemove={() => setRemoveFor(document)}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </HrSection>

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

function UploadLinkCard({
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

  const stateChip =
    state === 'open' ? (
      <StatusBadge status="open" tone="success">{portal?.expiresAt ? `Open until ${shortDate(portal.expiresAt)}` : 'Open · no expiry'}</StatusBadge>
    ) : state === 'expired' ? (
      <StatusBadge status="expired" tone="warning">Expired {shortDate(portal?.expiresAt)}</StatusBadge>
    ) : state === 'closed' ? (
      <StatusBadge status="closed" tone="neutral">Closed{portal?.closedAt ? ` ${shortDate(portal.closedAt)}` : ''}</StatusBadge>
    ) : (
      <StatusBadge status="none" tone="neutral">Not created</StatusBadge>
    );

  const validitySelect = (
    <Select value={validDays} onValueChange={setValidDays} disabled={!canSend}>
      <SelectTrigger className="h-8 w-[8.5rem] text-xs" aria-label="Link stays open for"><SelectValue /></SelectTrigger>
      <SelectContent>
        {Array.from(new Set([...VALIDITY_OPTIONS, Number(defaultValidDays)])).map(days => (
          <SelectItem key={days} value={String(days)}>{validityLabel(days)}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  const facts: string[] = [];
  if (portal?.emailSentAt) {
    facts.push(`Emailed to ${portal.sentToEmail || 'the candidate'} on ${shortDate(portal.emailSentAt)}${(portal.emailCount ?? 0) > 1 ? ` (${portal.emailCount} times)` : ''}`);
  }
  if (portal?.token) {
    facts.push(portal.openCount ? `Opened ${portal.openCount} time${portal.openCount === 1 ? '' : 's'}, last on ${shortDate(portal.lastOpenedAt)}` : 'Not opened yet');
  }
  if (portal?.lastUploadAt) facts.push(`Last upload ${shortDate(portal.lastUploadAt)}`);
  if (portal?.submittedAt) facts.push(`Candidate submitted their documents on ${shortDate(portal.submittedAt)}`);

  return (
    <HrSection
      title="Candidate upload link"
      tip="A page the candidate opens without signing in, under your company letterhead, to upload the documents on this list — before an interview, after the offer, any time. Only someone holding the link can open it; regenerate it to stop an old link working."
      actions={stateChip}
    >
      {!enabled ? (
        <p className="text-sm text-muted-foreground">Upload links are switched off in HR Settings › Documents.</p>
      ) : (
        <div className="space-y-3">
          {state === 'none' ? (
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-0">
                <Label className="text-[11px] text-muted-foreground">Open for</Label>
                {validitySelect}
              </div>
              {documentsCount === 0 ? (
                <label className="flex h-8 items-center gap-2 text-xs text-slate-700">
                  <Checkbox checked={seed} onCheckedChange={value => setSeed(value === true)} disabled={!canSend} />
                  Add the standard checklist
                </label>
              ) : null}
              {canSend ? (
                <>
                  <Button size="sm" className="gap-1.5" disabled={busy !== null} onClick={() => run('create')}>
                    {busy === 'create' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Link2 className="h-3.5 w-3.5" />} Create link
                  </Button>
                  <Button size="sm" variant="outline" className="gap-1.5" disabled={busy !== null} onClick={onEmail}>
                    <Mail className="h-3.5 w-3.5" /> Create & email
                  </Button>
                </>
              ) : (
                <p className="text-xs text-muted-foreground">Sending the link needs Pre-Joining › Send Reminder.</p>
              )}
            </div>
          ) : (
            <>
              {url ? (
                <div className="flex min-w-0 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                  <Link2 className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                  <span className={cn('min-w-0 flex-1 truncate font-mono text-xs', state === 'open' ? 'text-slate-700' : 'text-slate-400 line-through')} title={url}>
                    {url}
                  </span>
                  {state === 'open' ? (
                    <Button size="sm" variant="ghost" className="h-7 gap-1 px-2" onClick={copy}>
                      <Copy className="h-3.5 w-3.5" /> Copy
                    </Button>
                  ) : null}
                </div>
              ) : null}

              {canSend ? (
                <div className="flex flex-wrap items-center gap-2">
                  {state === 'open' ? (
                    <>
                      <Button size="sm" className="gap-1.5" disabled={busy !== null} onClick={onEmail}>
                        <Mail className="h-3.5 w-3.5" /> Email link
                      </Button>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button size="sm" variant="outline" className="gap-1.5" disabled={busy !== null}>
                            {busy === 'update' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CalendarClock className="h-3.5 w-3.5" />} Expiry
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="start">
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
                      <Button size="sm" variant="ghost" className="gap-1.5 text-rose-700" disabled={busy !== null} onClick={() => setConfirm('close')}>
                        <Lock className="h-3.5 w-3.5" /> Close
                      </Button>
                    </>
                  ) : (
                    <>
                      {validitySelect}
                      <Button size="sm" className="gap-1.5" disabled={busy !== null} onClick={() => run('reopen')}>
                        {busy === 'reopen' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />} Reopen
                      </Button>
                      <Button size="sm" variant="outline" className="gap-1.5" disabled={busy !== null} onClick={() => setConfirm('regenerate')}>
                        <RefreshCw className="h-3.5 w-3.5" /> New link
                      </Button>
                      <Button size="sm" variant="outline" className="gap-1.5" disabled={busy !== null} onClick={onEmail}>
                        <Mail className="h-3.5 w-3.5" /> Reopen & email
                      </Button>
                    </>
                  )}
                </div>
              ) : null}

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="text-sm text-slate-800">Candidate can add documents</span>
                  <InfoTip label="About candidate additions">
                    The candidate can upload documents of their own beyond this list — a second experience letter, a certificate. They appear under “Added by the candidate”.
                  </InfoTip>
                </div>
                <Switch
                  checked={Boolean(portal?.allowAdditions)}
                  disabled={!canSend || busy !== null}
                  aria-label="Candidate can add documents"
                  onCheckedChange={value => run('update', { allowAdditions: value })}
                />
              </div>

              {facts.length ? <p className="text-xs text-muted-foreground">{facts.join(' · ')}</p> : null}
              {portal?.emailError ? <p className="text-xs text-rose-700">The last email failed: {portal.emailError}</p> : null}
              {portal?.message ? (
                <p className="text-xs text-slate-600">
                  <span className="font-medium">Message on the page:</span> {portal.message}
                </p>
              ) : null}
            </>
          )}
        </div>
      )}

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
    </HrSection>
  );
}

/* ── one document ─────────────────────────────────────────────────────────────────────────────── */

function DocumentCard({
  document,
  busy,
  accept,
  canUpload,
  canVerify,
  canWaive,
  onUpload,
  onOpenFile,
  onRemoveFile,
  onVerify,
  onUnderVerification,
  onDecision,
  onEdit,
  onRemove,
}: {
  document: DocumentRow;
  busy: boolean;
  accept: string;
  canUpload: boolean;
  canVerify: boolean;
  canWaive: boolean;
  onUpload: (files: File[]) => void;
  onOpenFile: (file: DocumentFile) => void;
  onRemoveFile: (file: DocumentFile) => void;
  onVerify: () => void;
  onUnderVerification: () => void;
  onDecision: (status: 'REJECTED' | 'REUPLOAD_REQUIRED' | 'WAIVED') => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const level = documentLevelOf(document);
  const files = document.files || [];
  const { min, max } = documentFileLimits(document);
  const progress = documentFileProgress(document);
  const settled = SETTLED.includes(document.status);
  const hasSomething = files.length > 0 || Boolean(document.fileUrl);
  const roomLeft = max - files.length;
  const overdue = Boolean(document.dueDate && !settled && document.dueDate < new Date().toISOString().slice(0, 10));
  const needsAttention = document.status === 'REUPLOAD_REQUIRED' || document.status === 'REJECTED';
  const showMenu = (canVerify && hasSomething) || canWaive || canUpload;

  return (
    <div
      className={cn(
        'rounded-xl border bg-white p-3 shadow-sm transition-colors',
        settled ? 'border-emerald-200/80' : needsAttention ? 'border-amber-300' : TO_VERIFY.includes(document.status) ? 'border-indigo-200' : 'border-slate-200',
      )}
    >
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1 basis-[14rem]">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span className="min-w-0 truncate text-sm font-semibold text-slate-800">{document.documentType}</span>
            <span className={cn('inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[10.5px] font-semibold', LEVEL_CHIP[level])} title={DOCUMENT_LEVEL_TIPS[level]}>
              {DOCUMENT_LEVEL_LABELS[level]}
            </span>
            {progress ? <span className="shrink-0 text-[11px] font-medium text-slate-500">{progress}</span> : null}
            {document.dueDate ? (
              <span className={cn('inline-flex shrink-0 items-center gap-1 text-[11px]', overdue ? 'font-semibold text-rose-700' : 'text-slate-500')}>
                <CalendarClock className="h-3 w-3" aria-hidden="true" /> {overdue ? 'Overdue · ' : 'Due '}{shortDate(document.dueDate)}
              </span>
            ) : null}
          </div>
          {document.note ? <div className="mt-0.5 text-xs text-muted-foreground">{document.note}</div> : null}
          {document.candidateNote ? (
            <div className="mt-0.5 text-xs text-slate-600">
              <span className="font-medium">Candidate:</span> {document.candidateNote}
            </div>
          ) : null}
          {document.verificationRemarks ? (
            <div className={cn('mt-1 text-xs', needsAttention ? 'text-amber-800' : 'text-slate-500')}>
              <span className="font-medium">HR remark:</span> {document.verificationRemarks}
            </div>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <StatusBadge status={document.status} tone={hrBadgeTone(document.status)}>
            {hrStatusLabel(document.status)}
          </StatusBadge>
          {busy ? <Loader2 className="h-4 w-4 animate-spin text-indigo-600" aria-label="Working" /> : null}
        </div>
      </div>

      {hasSomething ? (
        <ul className="mt-2.5 space-y-1">
          {files.map(file => (
            <li key={file.id} className="flex min-w-0 items-center gap-2 rounded-md bg-slate-50 px-2 py-1.5">
              <FileText className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
              <button type="button" onClick={() => onOpenFile(file)} className="min-w-0 truncate text-left text-xs font-medium text-indigo-700 hover:underline" title={`Open ${file.fileName}`}>
                {file.fileName}
              </button>
              <span className="hidden shrink-0 text-[11px] text-muted-foreground sm:inline">
                {formatFileSize(file.fileSize)} · {shortDate(file.uploadedAt)} · {file.uploadedVia === 'portal' ? 'by candidate' : `by ${file.uploadedByName || 'HR'}`}
              </span>
              <span className="ml-auto flex shrink-0 items-center">
                <Button size="icon" variant="ghost" className="h-6 w-6" aria-label={`Open ${file.fileName}`} onClick={() => onOpenFile(file)}>
                  <ExternalLink className="h-3.5 w-3.5" />
                </Button>
                {canUpload && !settled ? (
                  <Button size="icon" variant="ghost" className="h-6 w-6 text-slate-500 hover:text-rose-700" aria-label={`Remove ${file.fileName}`} onClick={() => onRemoveFile(file)}>
                    <X className="h-3.5 w-3.5" />
                  </Button>
                ) : null}
              </span>
            </li>
          ))}
          {!files.length && document.fileUrl ? (
            <li className="flex min-w-0 items-center gap-2 rounded-md bg-slate-50 px-2 py-1.5">
              <Link2 className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
              <a href={document.fileUrl} target="_blank" rel="noreferrer" className="min-w-0 truncate text-xs font-medium text-indigo-700 hover:underline">
                Open link{document.fileName ? ` · ${document.fileName}` : ''}
              </a>
            </li>
          ) : null}
        </ul>
      ) : (
        <p className="mt-2 text-xs text-muted-foreground">
          Nothing uploaded yet{min > 1 ? ` · ${min} files needed` : ''}.
        </p>
      )}

      {(canUpload || canVerify || canWaive) && (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2.5">
          {canUpload && !settled ? (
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
              <Button size="sm" variant="outline" className="gap-1.5" disabled={busy || roomLeft <= 0} onClick={() => input.current?.click()} title={roomLeft <= 0 ? `At most ${max} files` : undefined}>
                <Upload className="h-3.5 w-3.5" /> {files.length ? 'Add files' : max > 1 ? 'Upload files' : 'Upload'}
              </Button>
            </>
          ) : null}
          {canVerify && hasSomething && document.status !== 'VERIFIED' ? (
            <Button size="sm" className="gap-1.5" disabled={busy} onClick={onVerify}>
              <Check className="h-3.5 w-3.5" /> Verify
            </Button>
          ) : null}
          {canVerify && hasSomething && !settled ? (
            <Button size="sm" variant="ghost" className="gap-1.5 text-amber-800" disabled={busy} onClick={() => onDecision('REUPLOAD_REQUIRED')}>
              <RotateCcw className="h-3.5 w-3.5" /> Ask to re-upload
            </Button>
          ) : null}
          {showMenu ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="ghost" className="ml-auto h-8 w-8 p-0" aria-label={`More for ${document.documentType}`} disabled={busy}>
                  <MoreHorizontal className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {canVerify && hasSomething && document.status !== 'UNDER_VERIFICATION' && !settled ? (
                  <DropdownMenuItem onClick={onUnderVerification}>
                    <FileCheck2 className="mr-2 h-3.5 w-3.5" /> Under verification
                  </DropdownMenuItem>
                ) : null}
                {canVerify && hasSomething && document.status !== 'REJECTED' ? (
                  <DropdownMenuItem className="text-rose-700" onClick={() => onDecision('REJECTED')}>
                    <X className="mr-2 h-3.5 w-3.5" /> Reject
                  </DropdownMenuItem>
                ) : null}
                {canWaive && document.status !== 'WAIVED' ? (
                  <DropdownMenuItem onClick={() => onDecision('WAIVED')}>
                    <BadgeCheck className="mr-2 h-3.5 w-3.5" /> Waive
                  </DropdownMenuItem>
                ) : null}
                {canUpload ? (
                  <>
                    {(canVerify && hasSomething) || canWaive ? <DropdownMenuSeparator /> : null}
                    <DropdownMenuItem onClick={onEdit}>
                      <Pencil className="mr-2 h-3.5 w-3.5" /> Edit
                    </DropdownMenuItem>
                    <DropdownMenuItem className="text-rose-700" onClick={onRemove}>
                      <Trash2 className="mr-2 h-3.5 w-3.5" /> Remove from the list
                    </DropdownMenuItem>
                  </>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
      )}
    </div>
  );
}
