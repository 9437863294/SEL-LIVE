'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Ban, Briefcase, Download, FileText, GraduationCap, IndianRupee, Loader2, Mail, Megaphone, Plus, ShieldAlert, Sparkles, User, Users } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import {
  HR_COLLECTIONS,
  RECRUITMENT_SOURCES,
  findDuplicateCandidates,
  type Candidate,
  type CandidateApplication,
  type HrSettings,
  type RecruitmentSourceKind,
} from '@/lib/hr-requirement';
import { HrControlError, createCandidate, setCandidateDoNotHire } from '@/lib/hr-requirement-service';
import { CANDIDATE_DO_NOT_HIRE_FORM, CANDIDATE_FORM } from '@/lib/hr-fields/candidate';
import { HrControlledField, HrFieldLabel, useHrFormFields } from './hr-fields';
import { HrDeleteButton } from './hr-delete-button';
import { SendDocumentLinkDialog, documentLinkButtonLabel } from './send-document-link-dialog';
import type { UploadedResume } from '@/lib/hr-resume';
import { ResumeUploadField } from './resume-file';
import { HrSuggestInput, HrTagInput } from './hr-multi-picker';
import { HrFormSection, HrAdornedInput } from './hr-form-kit';
import { FormDialog } from '@/components/shared/form-dialog';
import { exportRowsToExcel } from '@/lib/report-excel';
import {
  HrAlertNotice,
  HrDataList,
  HrEmptyState,
  HrLoader,
  SensitiveMoney,
  hrDialog,
  type HrListColumn,
} from './hr-ui';
import { useHrCollection, useHrConfig, useHrPermissions } from './use-hr-config';
import { PageHeader } from '@/components/shared/page-header';
import { FilterBar } from '@/components/shared/filter-bar';
import { StatusBadge } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';

/**
 * The candidate database of spec section 19 — one profile per person, never one per application.
 *
 * The add dialog runs section 20's duplicate detection as the recruiter types, and offers the
 * existing profile rather than blocking: an exact mobile or email match almost always means the same
 * person applying again, and reusing the profile is what preserves their interview history and
 * previous rejection reason (control rule 63.8). A name + DOB match is shown as *probable* and never
 * suppresses a new profile, because namesakes are common and silently merging two people is the more
 * expensive mistake.
 */

export default function CandidateDatabase() {
  const { settings, loading: configLoading } = useHrConfig();
  const permissions = useHrPermissions();
  const { rows: candidates, loading } = useHrCollection<Candidate>(HR_COLLECTIONS.candidates);
  const { rows: applications } = useHrCollection<CandidateApplication>(HR_COLLECTIONS.applications);

  const [search, setSearch] = useState('');
  const [source, setSource] = useState('all');
  const [poolOnly, setPoolOnly] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [flagFor, setFlagFor] = useState<Candidate | null>(null);
  // The candidate whose document upload link is being emailed from a row.
  const [linkFor, setLinkFor] = useState<Candidate | null>(null);

  const applicationCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const application of applications) {
      map.set(application.candidateId, (map.get(application.candidateId) || 0) + 1);
    }
    return map;
  }, [applications]);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return candidates
      .filter(candidate => (source === 'all' ? true : candidate.source === source))
      .filter(candidate => (poolOnly ? candidate.inTalentPool : true))
      .filter(candidate =>
        term
          ? [
              candidate.name,
              candidate.candidateNumber,
              candidate.mobile,
              candidate.email,
              candidate.currentCompany,
              candidate.currentDesignation,
              ...(candidate.skills || []),
            ]
              .filter(Boolean)
              .join(' ')
              .toLowerCase()
              .includes(term)
          : true,
      )
      .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
  }, [candidates, search, source, poolOnly]);

  const columns: Array<HrListColumn<Candidate>> = [
    {
      header: 'Candidate',
      mobile: 'title',
      cell: row => (
        <div className="min-w-0">
          <Link href={`/hr/candidates/${row.id}`} className="block truncate font-medium text-slate-800 hover:text-indigo-700 hover:underline">
            {row.name}
          </Link>
          <p className="truncate text-xs text-muted-foreground">{row.candidateNumber}</p>
        </div>
      ),
    },
    { header: 'Mobile', cell: row => row.mobile || '—' },
    { header: 'Email', className: 'hidden xl:table-cell', cell: row => row.email || '—' },
    {
      header: 'Current role',
      className: 'hidden lg:table-cell',
      cell: row => (
        <div className="min-w-0">
          <p className="truncate text-sm">{row.currentDesignation || '—'}</p>
          <p className="truncate text-xs text-muted-foreground">{row.currentCompany || ''}</p>
        </div>
      ),
    },
    {
      header: 'Experience',
      align: 'right',
      cell: row => (row.totalExperienceYears ? `${row.totalExperienceYears} yrs` : '—'),
    },
    {
      header: 'Expected CTC',
      align: 'right',
      className: 'hidden lg:table-cell',
      cell: row => <SensitiveMoney value={row.expectedCtc} canView={permissions.canViewSalary} />,
    },
    { header: 'Notice', align: 'right', className: 'hidden xl:table-cell', cell: row => (row.noticePeriodDays ? `${row.noticePeriodDays}d` : '—') },
    { header: 'Source', cell: row => row.source },
    {
      header: 'Applications',
      align: 'right',
      cell: row => <span className="tabular-nums">{applicationCounts.get(row.id) || 0}</span>,
    },
    {
      header: 'Flags',
      mobile: 'aside',
      cell: row => (
        <div className="flex flex-wrap gap-1">
          {row.inTalentPool && (
            <Badge variant="outline" className="gap-1">
              <Sparkles className="h-3 w-3" /> Pool
            </Badge>
          )}
          {row.isInternal && <Badge variant="outline">Internal</Badge>}
          {row.doNotHire && (
            <StatusBadge tone="danger">
              <Ban className="h-3 w-3" /> Do not hire
            </StatusBadge>
          )}
        </div>
      ),
    },
    {
      header: 'Actions',
      mobile: 'footer',
      cell: row => (
        <div className="flex flex-wrap gap-1.5">
          <Button asChild size="sm" variant="outline">
            <Link href={`/hr/candidates/${row.id}`}>Open</Link>
          </Button>
          {permissions.can('View', 'Pre-Joining') && (
            <Button asChild size="sm" variant="ghost" className="gap-1" title="Documents: ask for them and send the upload link">
              <Link href={`/hr/documents/${row.id}`}>
                <FileText className="h-3.5 w-3.5" /> Documents
              </Link>
            </Button>
          )}
          {permissions.can('Send Reminder', 'Pre-Joining') && (
            <Button size="sm" variant="ghost" className="gap-1" onClick={() => setLinkFor(row)} title={documentLinkButtonLabel(row)}>
              <Mail className="h-3.5 w-3.5" /> <span className="sr-only sm:not-sr-only">{documentLinkButtonLabel(row)}</span>
            </Button>
          )}
          {permissions.can('Set Do Not Hire', 'Candidates') && (
            <Button size="sm" variant="ghost" className={row.doNotHire ? 'text-emerald-700' : 'text-rose-700'} onClick={() => setFlagFor(row)}>
              {row.doNotHire ? 'Clear flag' : <ShieldAlert className="h-3.5 w-3.5" />}
            </Button>
          )}
          <HrDeleteButton kind="candidate" id={row.id} name={row.name} />
        </div>
      ),
    },
  ];

  if (loading || configLoading) return <HrLoader label="Loading candidates…" />;

  return (
    <div>
      <PageHeader
        title="Candidate Database"
        description={`${filtered.length} of ${candidates.length} candidates`}
        actions={
          <>
            {permissions.can('Export', 'Candidates') && (
              <Button
                variant="outline"
                className="gap-2"
                onClick={() =>
                  exportRowsToExcel(
                    'Candidate Database',
                    filtered.map(row => ({
                      'Candidate ID': row.candidateNumber,
                      Name: row.name,
                      Mobile: row.mobile,
                      Email: row.email,
                      'Current Company': row.currentCompany || '',
                      'Current Designation': row.currentDesignation || '',
                      Location: row.currentLocation || '',
                      'Total Experience': row.totalExperienceYears || '',
                      'Relevant Experience': row.relevantExperienceYears || '',
                      'Notice Period (days)': row.noticePeriodDays || '',
                      Qualification: row.qualification || '',
                      Skills: (row.skills || []).join(', '),
                      Source: row.source,
                      Applications: applicationCounts.get(row.id) || 0,
                      'Talent Pool': row.inTalentPool ? 'Yes' : 'No',
                    })),
                  )
                }
              >
                <Download className="h-4 w-4" /> Export
              </Button>
            )}
            {permissions.can('Add', 'Candidates') && (
              <Button className="gap-2" onClick={() => setAddOpen(true)}>
                <Plus className="h-4 w-4" /> Add Candidate
              </Button>
            )}
          </>
        }
      />

      <TableCard
        title="Candidates"
        count={filtered.length}
        total={candidates.length}
        noun="candidate"
        toolbar={
          <FilterBar
            search={{ value: search, onChange: setSearch, placeholder: 'Name, mobile, email, company, skill…' }}
            activeCount={(source !== 'all' ? 1 : 0) + (poolOnly ? 1 : 0)}
            onClear={() => {
              setSearch('');
              setSource('all');
              setPoolOnly(false);
            }}
          >
            <Select value={source} onValueChange={setSource}>
              <SelectTrigger aria-label="Source"><SelectValue /></SelectTrigger>
              <SelectContent className="max-h-64">
                <SelectItem value="all">All sources</SelectItem>
                {RECRUITMENT_SOURCES.map(value => (
                  <SelectItem key={value} value={value}>{value}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <label className="flex items-center gap-2">
              <Checkbox checked={poolOnly} onCheckedChange={value => setPoolOnly(value === true)} />
              <span className="text-sm">Talent pool only</span>
            </label>
          </FilterBar>
        }
      >
        <div className="p-3 sm:p-0">
          <HrDataList
            frameless
            rows={filtered}
            columns={columns}
            rowClassName={row => (row.doNotHire ? 'bg-rose-50/40' : undefined)}
            empty={
              <HrEmptyState
                icon={Users}
                title="No candidates match"
                description="Add a candidate once and apply them to as many requirements as you need."
                action={
                  permissions.can('Add', 'Candidates') ? (
                    <Button size="sm" className="gap-2" onClick={() => setAddOpen(true)}>
                      <Plus className="h-4 w-4" /> Add Candidate
                    </Button>
                  ) : undefined
                }
              />
            }
          />
        </div>
      </TableCard>

      <AddCandidateDialog open={addOpen} onOpenChange={setAddOpen} candidates={candidates} settings={settings} />

      <DoNotHireDialog candidate={flagFor} onClose={() => setFlagFor(null)} settings={settings} />
      <SendDocumentLinkDialog candidate={linkFor} onClose={() => setLinkFor(null)} />
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------
 * Add a candidate, with duplicate detection (spec sections 19, 20)
 * ---------------------------------------------------------------------------------------------- */

const REACHABLE_TIP = 'A candidate needs a mobile number or an email address: fill in at least one.';

export function AddCandidateDialog({
  open,
  onOpenChange,
  candidates,
  settings,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  candidates: Candidate[];
  settings: HrSettings;
}) {
  const { toast } = useToast();
  const { actor } = useHrConfig();
  const permissions = useHrPermissions();
  const fields = useHrFormFields(settings, CANDIDATE_FORM);
  // createCandidate refuses a candidate with neither a mobile nor an email, so Mobile stays on the
  // form when HR hides both.
  const showMobile = fields.shows('mobile') || !fields.shows('email');
  const [resume, setResume] = useState<UploadedResume | null>(null);
  const [resumeUploading, setResumeUploading] = useState(false);
  const [form, setForm] = useState({
    name: '',
    mobile: '',
    email: '',
    dateOfBirth: '',
    currentCompany: '',
    currentDesignation: '',
    currentLocation: '',
    address: '',
    totalExperienceYears: '',
    relevantExperienceYears: '',
    currentCtc: '',
    expectedCtc: '',
    noticePeriodDays: '',
    qualification: '',
    specialization: '',
    skills: '',
    resumeUrl: '',
    source: 'Direct Application' as RecruitmentSourceKind,
    sourceDetail: '',
  });
  const [saving, setSaving] = useState(false);

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm(prev => ({ ...prev, [key]: value }));

  /** Runs as the recruiter types, so the warning arrives before the profile is created. */
  const duplicates = useMemo(
    () =>
      findDuplicateCandidates(
        { name: form.name, mobile: form.mobile, email: form.email, dateOfBirth: form.dateOfBirth },
        candidates,
      ),
    [form.name, form.mobile, form.email, form.dateOfBirth, candidates],
  );

  const exactDuplicate = duplicates.find(match => match.confidence === 'exact');

  const submit = async () => {
    if (!actor) {
      toast({ title: 'Not signed in', description: 'Sign in again to continue.', variant: 'destructive' });
      return;
    }
    const skills = form.skills
      .split(',')
      .map(entry => entry.trim())
      .filter(Boolean);
    const gap = fields.missing({
      mobile: form.mobile,
      email: form.email,
      dateOfBirth: form.dateOfBirth,
      currentCompany: form.currentCompany,
      currentDesignation: form.currentDesignation,
      currentLocation: form.currentLocation,
      address: form.address,
      source: form.source,
      totalExperienceYears: form.totalExperienceYears,
      relevantExperienceYears: form.relevantExperienceYears,
      currentCtc: form.currentCtc,
      expectedCtc: form.expectedCtc,
      noticePeriodDays: form.noticePeriodDays,
      qualification: form.qualification,
      skills,
      resume: resume ?? form.resumeUrl,
      sourceDetail: form.sourceDetail,
    });
    if (gap) {
      toast({ title: 'Could not add the candidate', description: `${gap} is required.`, variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      const result = await createCandidate(
        {
          name: form.name.trim(),
          mobile: form.mobile.trim(),
          email: form.email.trim(),
          dateOfBirth: form.dateOfBirth || undefined,
          currentCompany: form.currentCompany || undefined,
          currentDesignation: form.currentDesignation || undefined,
          currentLocation: form.currentLocation || undefined,
          address: form.address.trim() || undefined,
          totalExperienceYears: Number(form.totalExperienceYears) || undefined,
          relevantExperienceYears: Number(form.relevantExperienceYears) || undefined,
          currentCtc: Number(form.currentCtc) || undefined,
          expectedCtc: Number(form.expectedCtc) || undefined,
          noticePeriodDays: Number(form.noticePeriodDays) || undefined,
          qualification: form.qualification || undefined,
          specialization: form.specialization || undefined,
          skills,
          resumeUrl: form.resumeUrl.trim() || undefined,
          ...(resume || {}),
          source: form.source,
          sourceDetail: form.sourceDetail || undefined,
        } as never,
        actor,
      );
      toast({ title: 'Candidate added', description: result.candidateNumber });
      setForm(prev => ({ ...prev, name: '', mobile: '', email: '', dateOfBirth: '', skills: '', resumeUrl: '' }));
      setResume(null);
      onOpenChange(false);
    } catch (error) {
      toast({
        title: 'Could not add the candidate',
        description: error instanceof HrControlError || error instanceof Error ? error.message : 'Something went wrong.',
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  // Sections whose every field is switched off in Settings › Form fields are left out whole.
  const anyShown = (...keys: Parameters<typeof fields.shows>[0][]) => keys.some(key => fields.shows(key));

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      size="xl"
      title="Add candidate"
      description="One profile per person — they can then be put forward for any requirement."
      onSubmit={() => submit()}
      submitting={saving}
      submitDisabled={resumeUploading || !form.name.trim() || (!form.mobile.trim() && !form.email.trim())}
      submitLabel={resumeUploading ? 'Uploading resume…' : 'Add candidate'}
      bodyClassName="space-y-3"
    >
      {duplicates.length > 0 && (
        <HrAlertNotice tone={exactDuplicate ? 'rose' : 'amber'} title={exactDuplicate ? 'Candidate already exists' : 'Possible match'}>
          <div className="space-y-1">
            {duplicates.slice(0, 3).map(match => (
              <p key={match.candidate.id}>
                <Link href={`/hr/candidates/${match.candidate.id}`} className="font-semibold underline">
                  {match.candidate.name}
                </Link>{' '}
                — matched on {match.matchedOn.join(', ')}
                {match.candidate.lastRejectionReason ? ` · previously rejected: ${match.candidate.lastRejectionReason}` : ''}
              </p>
            ))}
            <p className="pt-1 text-[11px]">
              {exactDuplicate
                ? 'Use the existing profile so their interview history is not lost.'
                : 'A shared name and date of birth may be a different person — check before adding.'}
            </p>
          </div>
        </HrAlertNotice>
      )}

      <HrFormSection icon={User} title="Contact" tip={REACHABLE_TIP}>
        <HrControlledField setting={fields.field('name')} className="sm:col-span-2">
          <Input value={form.name} onChange={event => set('name', event.target.value)} placeholder="Full name, as on their documents" />
        </HrControlledField>
        {showMobile && (
          <div className="min-w-0">
            <HrFieldLabel setting={fields.field('mobile')} />
            <HrAdornedInput
              prefix="+91"
              inputMode="tel"
              value={form.mobile}
              onChange={event => set('mobile', event.target.value)}
              placeholder="10-digit mobile"
            />
          </div>
        )}
        <HrControlledField setting={fields.field('email')}>
          <Input type="email" value={form.email} onChange={event => set('email', event.target.value)} placeholder="name@example.com" />
        </HrControlledField>
        <HrControlledField setting={fields.field('dateOfBirth')}>
          <Input type="date" value={form.dateOfBirth} onChange={event => set('dateOfBirth', event.target.value)} />
        </HrControlledField>
        <HrControlledField setting={fields.field('address')} className="sm:col-span-2">
          <Textarea rows={2} value={form.address} onChange={event => set('address', event.target.value)} placeholder="House / street, town, district, state, PIN" />
        </HrControlledField>
      </HrFormSection>

      <HrFormSection
        icon={Briefcase}
        title="Current job"
        hidden={!anyShown('currentCompany', 'currentDesignation', 'currentLocation', 'noticePeriodDays')}
      >
        <HrControlledField setting={fields.field('currentCompany')}>
          <Input value={form.currentCompany} onChange={event => set('currentCompany', event.target.value)} />
        </HrControlledField>
        <HrControlledField setting={fields.field('currentDesignation')}>
          <HrSuggestInput
            value={form.currentDesignation}
            onChange={value => set('currentDesignation', value)}
            suggestions={settings.masters.designations}
            placeholder="Pick or type"
          />
        </HrControlledField>
        <HrControlledField setting={fields.field('currentLocation')}>
          <Input value={form.currentLocation} onChange={event => set('currentLocation', event.target.value)} placeholder="Town / city" />
        </HrControlledField>
        <HrControlledField setting={fields.field('noticePeriodDays')}>
          <HrAdornedInput suffix="days" type="number" inputMode="numeric" value={form.noticePeriodDays} onChange={event => set('noticePeriodDays', event.target.value)} />
        </HrControlledField>
      </HrFormSection>

      <HrFormSection
        icon={IndianRupee}
        title="Experience & pay"
        hidden={!anyShown('totalExperienceYears', 'relevantExperienceYears', 'currentCtc', 'expectedCtc')}
      >
        <HrControlledField setting={fields.field('totalExperienceYears')}>
          <HrAdornedInput suffix="yrs" type="number" inputMode="decimal" value={form.totalExperienceYears} onChange={event => set('totalExperienceYears', event.target.value)} />
        </HrControlledField>
        <HrControlledField setting={fields.field('relevantExperienceYears')}>
          <HrAdornedInput suffix="yrs" type="number" inputMode="decimal" value={form.relevantExperienceYears} onChange={event => set('relevantExperienceYears', event.target.value)} />
        </HrControlledField>
        <HrControlledField setting={fields.field('currentCtc')}>
          <HrAdornedInput prefix="₹" suffix="a year" type="number" inputMode="numeric" value={form.currentCtc} onChange={event => set('currentCtc', event.target.value)} />
        </HrControlledField>
        <HrControlledField setting={fields.field('expectedCtc')}>
          <HrAdornedInput prefix="₹" suffix="a year" type="number" inputMode="numeric" value={form.expectedCtc} onChange={event => set('expectedCtc', event.target.value)} />
        </HrControlledField>
      </HrFormSection>

      <HrFormSection icon={GraduationCap} title="Qualification & skills" hidden={!anyShown('qualification', 'skills')}>
        <HrControlledField setting={fields.field('qualification')} className="sm:col-span-2">
          <HrSuggestInput
            value={form.qualification}
            onChange={value => set('qualification', value)}
            suggestions={settings.masters.qualifications}
            placeholder="Pick or type a qualification"
          />
        </HrControlledField>
        <HrControlledField setting={fields.field('skills')} className="sm:col-span-2">
          <HrTagInput
            value={form.skills.split(',').map(entry => entry.trim()).filter(Boolean)}
            onChange={list => set('skills', list.join(', '))}
            suggestions={settings.masters.skills}
            placeholder="Type a skill and press Enter…"
          />
        </HrControlledField>
      </HrFormSection>

      <HrFormSection icon={FileText} title="Resume" hidden={!fields.shows('resume')} columns={1}>
        <ResumeUploadField
          resume={resume}
          onResumeChange={setResume}
          resumeUrl={form.resumeUrl}
          onResumeUrlChange={value => set('resumeUrl', value)}
          canUpload={permissions.can('Upload Resume', 'Candidates')}
          onUploadingChange={setResumeUploading}
          label={<HrFieldLabel setting={fields.field('resume')} />}
        />
      </HrFormSection>

      <HrFormSection icon={Megaphone} title="Source" hidden={!anyShown('source', 'sourceDetail')}>
        <HrControlledField setting={fields.field('source')}>
          <Select value={form.source} onValueChange={value => set('source', value as RecruitmentSourceKind)}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent className="max-h-64">
              {RECRUITMENT_SOURCES.map(value => (
                <SelectItem key={value} value={value}>{value}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </HrControlledField>
        <HrControlledField setting={fields.field('sourceDetail')}>
          <Input value={form.sourceDetail} onChange={event => set('sourceDetail', event.target.value)} placeholder="Agency, portal or referrer" />
        </HrControlledField>
      </HrFormSection>
    </FormDialog>
  );
}

function DoNotHireDialog({
  candidate,
  onClose,
  settings,
}: {
  candidate: Candidate | null;
  onClose: () => void;
  settings: HrSettings;
}) {
  const { toast } = useToast();
  const { actor } = useHrConfig();
  const fields = useHrFormFields(settings, CANDIDATE_DO_NOT_HIRE_FORM);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  if (!candidate) return null;
  const clearing = Boolean(candidate.doNotHire);

  const submit = async () => {
    if (!actor) return;
    setSaving(true);
    try {
      await setCandidateDoNotHire(candidate.id, { doNotHire: !clearing, reason }, actor);
      toast({ title: clearing ? 'Flag removed' : 'Candidate flagged' });
      setReason('');
      onClose();
    } catch (error) {
      toast({
        title: 'Could not update',
        description: error instanceof HrControlError || error instanceof Error ? error.message : 'Something went wrong.',
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className={hrDialog.content}>
        <DialogHeader className={hrDialog.header}>
          <DialogTitle>{clearing ? 'Remove the do-not-hire flag' : 'Mark do not hire'}</DialogTitle>
          <DialogDescription>{candidate.name}</DialogDescription>
        </DialogHeader>

        <div className={hrDialog.body}>
          {clearing && candidate.doNotHireReason && (
            <HrAlertNotice tone="amber" title="Current reason">
              {candidate.doNotHireReason}
            </HrAlertNotice>
          )}
          <HrControlledField
            setting={fields.field('reason')}
            tip="Recorded against your name in the activity log. A flag with no stated reason is not defensible if it is ever questioned."
          >
            <Textarea
              rows={3}
              value={reason}
              onChange={event => setReason(event.target.value)}
              placeholder={clearing ? 'Why the flag no longer applies' : 'The specific, documented reason'}
            />
          </HrControlledField>
        </div>

        <DialogFooter className={hrDialog.footer}>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button variant={clearing ? 'default' : 'destructive'} onClick={submit} disabled={saving || !reason.trim()} className="gap-2">
            {saving && <Loader2 className="h-4 w-4 animate-spin" />} {clearing ? 'Remove flag' : 'Mark do not hire'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
