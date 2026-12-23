'use client';

import { useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import Link from 'next/link';
import {
  ArrowUpRight,
  Ban,
  Briefcase,
  Download,
  Eraser,
  FileText,
  GraduationCap,
  IndianRupee,
  LayoutGrid,
  List,
  Loader2,
  Mail,
  Megaphone,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  ScanText,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Star,
  User,
  Users,
} from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { useUiText } from '@/hooks/use-company-profile';
import {
  HR_COLLECTIONS,
  RECRUITMENT_SOURCES,
  findDuplicateCandidates,
  type Candidate,
  type CandidateApplication,
  type HrSettings,
  type RecruitmentSourceKind,
} from '@/lib/hr-requirement';
import { HrControlError, createCandidate, setCandidateDoNotHire, updateCandidate } from '@/lib/hr-requirement-service';
import { candidateProfileChanges, type CandidateProfilePatch } from '@/lib/hr-candidate-edit';
import { ctcFromInputText, ctcInBasis, ctcInputText, ctcPeriodWords, type HrCtcBasis } from '@/lib/hr-ctc';
import { useHrCtcBasis } from '@/lib/hr-ctc-basis-store';
import { CANDIDATE_DO_NOT_HIRE_FORM, CANDIDATE_FORM } from '@/lib/hr-fields/candidate';
import { HrControlledField, HrFieldLabel, useHrFormFields } from './hr-fields';
import { HrDeleteButton } from './hr-delete-button';
import { SendDocumentLinkDialog, documentLinkButtonLabel } from './send-document-link-dialog';
import { AddToPoolDialog } from './talent-pool';
import { HrHeroArt } from './hr-hero';
import { cn } from '@/lib/utils';
import { HR_RESUME_ACCEPT, resumeFileProblem, type UploadedResume } from '@/lib/hr-resume';
import { RESUME_SCAN_LABELS, fillFormFromScan, type ResumeScanField } from '@/lib/hr-resume-scan';
import { ResumeUploadField, resumeScanAvailable, scanUploadedResume, uploadResume } from './resume-file';
import { HrSuggestInput, HrTagInput } from './hr-multi-picker';
import { HrAdornedInput } from './hr-form-kit';
import {
  HR_DIALOG_FIELD,
  HR_DIALOG_PRIMARY,
  HrDialogAsideCard,
  HrDialogHint,
  HrDialogProfile,
  HrDialogProgress,
  HrDialogSection,
  HrDialogSections,
  HrGlanceRow,
  HrThemedDialog,
} from './hr-dialog-kit';
import { exportRowsToExcel } from '@/lib/report-excel';
import {
  HrAlertNotice,
  HrDataList,
  HrEmptyState,
  HrLoader,
  SensitiveCtc,
  type HrListColumn,
} from './hr-ui';
import { useHrCollection, useHrConfig, useHrPermissions } from './use-hr-config';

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

type CandidateTab = 'all' | 'pool' | 'applied';
type CandidateSort = 'new' | 'name' | 'experience';
type CandidateView = 'table' | 'cards';

/** Avatar and figure tints (background, ink), as in the user's "Candidate Database" design. */
const CANDIDATE_TONES: Array<[string, string]> = [
  ['#ede6ff', '#6840c5'],
  ['#def6ed', '#167c62'],
  ['#e1efff', '#3268ac'],
  ['#fff0db', '#a66a1b'],
  ['#fce3ef', '#a53b69'],
];

const candidateInitials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(word => word[0]?.toUpperCase() || '')
    .join('') || '?';

/** A steady tint per candidate, so a person keeps their colour however the list is sorted. */
function candidateTone(id: string): [string, string] {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return CANDIDATE_TONES[hash % CANDIDATE_TONES.length];
}


export default function CandidateDatabase() {
  const { settings, loading: configLoading } = useHrConfig();
  const permissions = useHrPermissions();
  const { rows: candidates, loading } = useHrCollection<Candidate>(HR_COLLECTIONS.candidates);
  const { rows: applications } = useHrCollection<CandidateApplication>(HR_COLLECTIONS.applications);

  const [search, setSearch] = useState('');
  const [source, setSource] = useState('all');
  const [tab, setTab] = useState<CandidateTab>('all');
  const [sort, setSort] = useState<CandidateSort>('new');
  const [view, setView] = useState<CandidateView>('table');
  const [addOpen, setAddOpen] = useState(false);
  const [flagFor, setFlagFor] = useState<Candidate | null>(null);
  // The candidate whose document upload link is being emailed from a row.
  const [linkFor, setLinkFor] = useState<Candidate | null>(null);
  // The candidate being added to the talent pool from a row.
  const [poolFor, setPoolFor] = useState<Candidate | null>(null);
  // The candidate being edited from a row. Kept after the dialog closes, so it does not turn into
  // "Add Candidate" while it fades out.
  const [editFor, setEditFor] = useState<Candidate | null>(null);
  const [editOpen, setEditOpen] = useState(false);

  const applicationCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const application of applications) {
      map.set(application.candidateId, (map.get(application.candidateId) || 0) + 1);
    }
    return map;
  }, [applications]);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    const rows = candidates
      .filter(candidate => (source === 'all' ? true : candidate.source === source))
      .filter(candidate => (tab === 'pool' ? candidate.inTalentPool : tab === 'applied' ? (applicationCounts.get(candidate.id) || 0) > 0 : true))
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
      );
    if (sort === 'name') return rows.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    if (sort === 'experience') return rows.sort((a, b) => (b.totalExperienceYears || 0) - (a.totalExperienceYears || 0));
    return rows.sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
  }, [candidates, search, source, tab, sort, applicationCounts]);

  const poolCategories = useMemo(() => Array.from(new Set(settings.masters.talentPoolCategories)).sort(), [settings.masters.talentPoolCategories]);

  const canAdd = permissions.can('Add', 'Candidates');
  const canExport = permissions.can('Export', 'Candidates');
  const canDocuments = permissions.can('View', 'Pre-Joining');
  const canSendLink = permissions.can('Send Reminder', 'Pre-Joining');
  const canFlag = permissions.can('Set Do Not Hire', 'Candidates');
  const canEdit = permissions.can('Edit', 'Candidates');
  const canPool = permissions.can('Add', 'Talent Pool');
  const filtersOn = search.trim() !== '' || source !== 'all' || tab !== 'all' || sort !== 'new';

  const stats = [
    { label: 'Total candidates', value: candidates.length, icon: Users, tone: CANDIDATE_TONES[0] },
    { label: 'Talent pool', value: candidates.filter(row => row.inTalentPool).length, icon: Star, tone: CANDIDATE_TONES[1] },
    { label: 'Applications', value: applications.length, icon: FileText, tone: CANDIDATE_TONES[2] },
    { label: 'Upload link sent', value: candidates.filter(row => row.documentPortal?.emailSentAt).length, icon: Send, tone: CANDIDATE_TONES[3] },
  ];

  const exportRows = () =>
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
    );

  const person = (row: Candidate) => {
    const [tint, ink] = candidateTone(row.id);
    return (
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[11px] text-xs font-bold" style={{ background: tint, color: ink }} aria-hidden="true">
          {candidateInitials(row.name || '')}
        </span>
        <div className="min-w-0">
          <Link href={`/hr/candidates/${row.id}`} className="block truncate font-semibold text-[#20263e] hover:text-[#7045d5] hover:underline">
            {row.name}
          </Link>
          <span className="block truncate text-[11.5px] text-[#68738a]">{row.candidateNumber}</span>
        </div>
      </div>
    );
  };

  const noticePill = (days?: number | null) =>
    days ? (
      <span
        className="inline-block whitespace-nowrap rounded-full px-[9px] py-[3px] text-[11px] font-semibold"
        style={days <= 15 ? { background: '#def6ed', color: '#167c62' } : { background: '#fff0db', color: '#a66a1b' }}
      >
        {days} days
      </span>
    ) : (
      '—'
    );

  const flags = (row: Candidate) => (
    <div className="flex flex-wrap gap-1">
      {row.inTalentPool && (
        <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-[#def6ed] px-[9px] py-[3px] text-[11px] font-semibold text-[#167c62]">
          <Star className="h-3 w-3" /> Pool
        </span>
      )}
      {row.isInternal && <span className="whitespace-nowrap rounded-full bg-[#e1efff] px-[9px] py-[3px] text-[11px] font-semibold text-[#3268ac]">Internal</span>}
      {row.doNotHire && (
        <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-[#fce3ef] px-[9px] py-[3px] text-[11px] font-semibold text-[#a53b69]">
          <Ban className="h-3 w-3" /> Do not hire
        </span>
      )}
      {!row.inTalentPool && !row.isInternal && !row.doNotHire && <span className="text-muted-foreground">—</span>}
    </div>
  );

  // Open and Documents stay in sight; the rest sit in the ⋯ menu, as in the design. Delete keeps its
  // own button because it confirms in a dialog of its own.
  const rowActions = (row: Candidate) => {
    const menu = canEdit || canSendLink || canFlag || (canPool && !row.inTalentPool && !row.doNotHire) || row.inTalentPool;
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        <Button asChild size="sm" variant="outline" className="h-8 gap-1 rounded-[9px] px-2.5 text-xs">
          <Link href={`/hr/candidates/${row.id}`}>
            Open <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
        </Button>
        {canDocuments && (
          <Button asChild size="sm" variant="outline" className="h-8 gap-1 rounded-[9px] px-2.5 text-xs" title="Documents: ask for them and send the upload link">
            <Link href={`/hr/documents/${row.id}`}>
              <FileText className="h-3.5 w-3.5" /> Docs
            </Link>
          </Button>
        )}
        {menu && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="outline" className="h-8 w-8 rounded-[9px] p-0" aria-label={`More actions for ${row.name}`}>
                <MoreHorizontal className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-[200px]">
              {canEdit && (
                <DropdownMenuItem
                  onClick={() => {
                    setEditFor(row);
                    setEditOpen(true);
                  }}
                >
                  <Pencil className="mr-2 h-3.5 w-3.5" /> Edit profile
                </DropdownMenuItem>
              )}
              {canSendLink && (
                <DropdownMenuItem onClick={() => setLinkFor(row)}>
                  <Mail className="mr-2 h-3.5 w-3.5" /> {documentLinkButtonLabel(row)}
                </DropdownMenuItem>
              )}
              {canPool && !row.inTalentPool && !row.doNotHire && (
                <DropdownMenuItem onClick={() => setPoolFor(row)}>
                  <Star className="mr-2 h-3.5 w-3.5" /> Add to talent pool
                </DropdownMenuItem>
              )}
              {row.inTalentPool && (
                <DropdownMenuItem asChild>
                  <Link href="/hr/talent-pool">
                    <Star className="mr-2 h-3.5 w-3.5" /> View in talent pool
                  </Link>
                </DropdownMenuItem>
              )}
              {canFlag && (
                <DropdownMenuItem className={row.doNotHire ? 'text-emerald-700' : 'text-rose-700'} onClick={() => setFlagFor(row)}>
                  <ShieldAlert className="mr-2 h-3.5 w-3.5" /> {row.doNotHire ? 'Clear the do-not-hire flag' : 'Flag do not hire'}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <HrDeleteButton kind="candidate" id={row.id} name={row.name} />
      </div>
    );
  };

  const columns: Array<HrListColumn<Candidate>> = [
    { header: 'Candidate', mobile: 'title', cell: person },
    {
      header: 'Contact',
      className: 'hidden md:table-cell',
      cell: row => (
        <div className="min-w-0">
          <span className="block truncate">{row.mobile || '—'}</span>
          <span className="block truncate text-[11.5px] text-[#68738a]">{row.email || ''}</span>
        </div>
      ),
    },
    {
      header: 'Current role',
      className: 'hidden lg:table-cell',
      cell: row => (
        <div className="min-w-0">
          <span className="block truncate font-semibold">{row.currentDesignation || '—'}</span>
          <span className="block truncate text-[11.5px] text-[#68738a]">{row.currentCompany || ''}</span>
        </div>
      ),
    },
    { header: 'Experience', align: 'right', cell: row => (row.totalExperienceYears ? `${row.totalExperienceYears} yrs` : '—') },
    {
      header: 'Expected CTC',
      align: 'right',
      className: 'hidden lg:table-cell',
      cell: row => <SensitiveCtc value={row.expectedCtc} canView={permissions.canViewSalary} />,
    },
    { header: 'Notice', className: 'hidden xl:table-cell', cell: row => noticePill(row.noticePeriodDays) },
    { header: 'Source', className: 'hidden xl:table-cell', cell: row => row.source },
    {
      header: 'Applications',
      align: 'right',
      cell: row => (
        <span className="inline-block rounded-full bg-[#e1efff] px-[9px] py-[3px] text-[11px] font-semibold tabular-nums text-[#3268ac]">
          {applicationCounts.get(row.id) || 0}
        </span>
      ),
    },
    { header: 'Flags', mobile: 'aside', cell: flags },
    { header: 'Actions', mobile: 'footer', cell: rowActions },
  ];

  if (loading || configLoading) return <HrLoader label="Loading candidates…" />;

  const empty = (
    <HrEmptyState
      icon={Users}
      title="No candidates match"
      description="Add a candidate once and apply them to as many requirements as you need."
      action={
        canAdd ? (
          <Button size="sm" className="gap-2 bg-[#7045d5] hover:bg-[#6239c4]" onClick={() => setAddOpen(true)}>
            <Plus className="h-4 w-4" /> Add candidate
          </Button>
        ) : undefined
      }
    />
  );

  return (
    <div className="keep-light">
      {/* Banner */}
      <section className="relative isolate overflow-hidden rounded-[22px] px-4 pb-16 pt-5 sm:px-[30px] sm:pb-[55px] sm:pt-[25px]" style={{ background: 'linear-gradient(110deg,#e9e1ff,#f5e7f2 60%,#ffe8c8)' }}>
        <HrHeroArt />
        <div className="text-[11px] font-bold tracking-[1.6px] text-[#6843b9]">PEOPLE &amp; CULTURE · RECRUITMENT</div>
        <h1 className="my-1 text-[26px] font-bold tracking-[-1px] text-[#20263e] sm:text-[32px]">Candidate database</h1>
        <p className="text-[#68738a]">Discover talent. Build your next great team.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          {canAdd && (
            <Button className="gap-2 bg-[#7045d5] hover:bg-[#6239c4]" onClick={() => setAddOpen(true)}>
              <Plus className="h-4 w-4" /> Add candidate
            </Button>
          )}
          {canExport && (
            <Button variant="outline" className="gap-2 bg-white" onClick={exportRows}>
              <Download className="h-4 w-4" /> Export
            </Button>
          )}
        </div>
      </section>

      {/* Figures, overlapping the banner */}
      <section className="relative mx-2 -mt-[25px] mb-4 grid grid-cols-2 gap-2 sm:mx-5 sm:-mt-[30px] sm:mb-[22px] sm:gap-3.5 lg:grid-cols-4">
        {stats.map(stat => (
          <article key={stat.label} className="flex min-w-0 items-center gap-2 rounded-2xl border border-[#e8e6f0] bg-white p-2.5 shadow-[0_5px_15px_rgba(48,38,94,0.03)] sm:gap-[13px] sm:p-[15px]">
            <span className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-[13px] sm:h-11 sm:w-11" style={{ background: stat.tone[0], color: stat.tone[1] }}>
              <stat.icon className="h-4 w-4 sm:h-5 sm:w-5" />
            </span>
            <div className="min-w-0">
              <small className="block truncate text-xs text-[#68738a]">{stat.label}</small>
              <strong className="block text-xl font-bold leading-tight tabular-nums text-[#20263e] sm:text-[25px]">{stat.value}</strong>
            </div>
          </article>
        ))}
      </section>

      {/* Directory */}
      <section className="overflow-hidden rounded-[18px] border border-[#e4e5ee] bg-white shadow-[0_8px_25px_rgba(48,38,94,0.03)]">
        <div className="flex flex-wrap items-center justify-between gap-2.5 px-3 py-3 sm:px-5 sm:py-[18px]">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-[#20263e]">Candidate directory</h2>
            <small className="text-xs text-[#68738a]">
              {candidates.length} candidate{candidates.length === 1 ? '' : 's'} in your database
            </small>
          </div>
          <div className="flex gap-1.5" role="group" aria-label="Show candidates as">
            {(['table', 'cards'] as const).map(mode => (
              <Button
                key={mode}
                size="sm"
                variant="outline"
                aria-pressed={view === mode}
                onClick={() => setView(mode)}
                className={cn('h-8 gap-1.5 rounded-[9px] text-xs', view === mode && 'border-[#7045d5] bg-[#7045d5] text-white hover:bg-[#6239c4] hover:text-white')}
              >
                {mode === 'table' ? <List className="h-3.5 w-3.5" /> : <LayoutGrid className="h-3.5 w-3.5" />}
                {mode === 'table' ? 'Table' : 'Cards'}
              </Button>
            ))}
          </div>
        </div>

        <div className="flex gap-[5px] overflow-x-auto px-3 pb-2.5 sm:px-5 sm:pb-3" role="group" aria-label="Which candidates">
          {(
            [
              ['all', 'All candidates'],
              ['pool', 'Talent pool'],
              ['applied', 'With applications'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={tab === key}
              onClick={() => setTab(key)}
              className={cn(
                'shrink-0 rounded-[9px] px-3 py-2 text-sm font-semibold transition-colors',
                tab === key ? 'bg-[#ede6ff] text-[#6840c5]' : 'bg-[#f5f5fa] text-[#38405a] hover:bg-[#ede6ff]',
              )}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 border-y border-[#ececf4] bg-[#fafafe] px-3 py-3 sm:px-5">
          <div className="relative min-w-full flex-1 sm:min-w-[220px] sm:max-w-[370px]">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#68738a]" />
            <Input
              value={search}
              onChange={event => setSearch(event.target.value)}
              placeholder="Search name, role, mobile, email or company…"
              aria-label="Search candidates"
              className="bg-white pl-8"
            />
          </div>
          <Select value={source} onValueChange={setSource}>
            <SelectTrigger aria-label="Source" className="w-auto min-w-[150px] bg-white">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="max-h-64">
              <SelectItem value="all">All sources</SelectItem>
              {RECRUITMENT_SOURCES.map(value => (
                <SelectItem key={value} value={value}>
                  {value}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={sort} onValueChange={value => setSort(value as CandidateSort)}>
            <SelectTrigger aria-label="Sort candidates" className="w-auto min-w-[160px] bg-white">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="new">Newest first</SelectItem>
              <SelectItem value="name">Name A–Z</SelectItem>
              <SelectItem value="experience">Experience high–low</SelectItem>
            </SelectContent>
          </Select>
          <Button
            variant="outline"
            size="sm"
            className="h-10 gap-1.5 bg-white"
            disabled={!filtersOn}
            onClick={() => {
              setSearch('');
              setSource('all');
              setTab('all');
              setSort('new');
            }}
          >
            <RotateCcw className="h-3.5 w-3.5" /> Reset
          </Button>
        </div>

        {view === 'table' ? (
          <div className="p-3 sm:p-0">
            <HrDataList frameless rows={filtered} columns={columns} rowClassName={row => (row.doNotHire ? 'bg-rose-50/40' : undefined)} empty={empty} />
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-6">{empty}</div>
        ) : (
          <div className="grid grid-cols-1 gap-[13px] p-3 sm:grid-cols-2 sm:p-[18px] xl:grid-cols-3 2xl:grid-cols-4">
            {filtered.map(row => (
              <article key={row.id} className={cn('min-w-0 rounded-[15px] border border-[#e5e5ef] p-4', row.doNotHire && 'bg-rose-50/40')}>
                {person(row)}
                <div className="mt-3 min-w-0">
                  <span className="block truncate font-semibold text-[#20263e]">{row.currentDesignation || '—'}</span>
                  <span className="block truncate text-[11.5px] text-[#68738a]">{row.currentCompany || ''}</span>
                </div>
                <dl className="my-4 grid grid-cols-2 gap-2">
                  <div>
                    <dt className="text-[11px] text-[#68738a]">Experience</dt>
                    <dd className="font-semibold">{row.totalExperienceYears ? `${row.totalExperienceYears} yrs` : '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-[#68738a]">Expected CTC</dt>
                    <dd className="font-semibold">
                      <SensitiveCtc value={row.expectedCtc} canView={permissions.canViewSalary} />
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-[#68738a]">Notice</dt>
                    <dd className="font-semibold">{row.noticePeriodDays ? `${row.noticePeriodDays} days` : '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-[#68738a]">Applications</dt>
                    <dd className="font-semibold tabular-nums">{applicationCounts.get(row.id) || 0}</dd>
                  </div>
                </dl>
                <span className="block truncate text-[11.5px] text-[#68738a]">{[row.mobile, row.email].filter(Boolean).join(' · ') || '—'}</span>
                <div className="mt-2">{flags(row)}</div>
                <div className="mt-3.5">{rowActions(row)}</div>
              </article>
            ))}
          </div>
        )}

        <div className="flex flex-wrap justify-between gap-2 px-3 py-3.5 text-xs text-[#68738a] sm:px-5">
          <span>
            Showing {filtered.length} of {candidates.length} candidate{candidates.length === 1 ? '' : 's'}
          </span>
        </div>
      </section>

      <CandidateFormDialog open={addOpen} onOpenChange={setAddOpen} candidates={candidates} settings={settings} />
      {editFor && (
        <CandidateFormDialog
          open={editOpen}
          onOpenChange={setEditOpen}
          candidates={candidates}
          settings={settings}
          candidate={candidates.find(row => row.id === editFor.id) ?? editFor}
        />
      )}

      <DoNotHireDialog candidate={flagFor} onClose={() => setFlagFor(null)} settings={settings} />
      <SendDocumentLinkDialog candidate={linkFor} onClose={() => setLinkFor(null)} />
      {poolFor && (
        <AddToPoolDialog
          key={poolFor.id}
          open
          onOpenChange={open => !open && setPoolFor(null)}
          candidates={candidates}
          categories={poolCategories}
          settings={settings}
          initialCandidateId={poolFor.id}
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------
 * Add a candidate, with duplicate detection (spec sections 19, 20)
 * ---------------------------------------------------------------------------------------------- */

const REACHABLE_TIP = 'A candidate needs a mobile number or an email address: fill in at least one.';

/** The dialog design's field look, a little below its label. */
const FIELD = cn(HR_DIALOG_FIELD, 'mt-1.5');
/** HrSuggestInput and the resume link take no className: their inputs are styled from a wrapper. */
const INNER_FIELDS = '[&_input]:rounded-[9px] [&_input]:border-[#e0e2eb] [&_input]:bg-[#fafbfe] [&_input]:text-[#25263e]';

/** HrAdornedInput (₹ before, "yrs" after) in the dialog's field look. */
function DialogAdornedInput({ className, ...props }: ComponentProps<typeof HrAdornedInput>) {
  return (
    <div className="mt-1.5">
      <HrAdornedInput {...props} className={cn(HR_DIALOG_FIELD, className)} />
    </div>
  );
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/**
 * The form's text values: blank for a new candidate, the profile as it stands for an edit. CTC is
 * shown in the basis HR Settings › Compensation chose (stored annual).
 */
function candidateFormValues(candidate?: Candidate | null, ctcBasis: HrCtcBasis = 'annual') {
  const text = (value: string | number | undefined | null) => (value === undefined || value === null ? '' : String(value));
  const ctc = (value: number | undefined | null) => (value === undefined || value === null ? '' : String(ctcInBasis(value, ctcBasis)));
  return {
    name: text(candidate?.name),
    mobile: text(candidate?.mobile),
    email: text(candidate?.email),
    dateOfBirth: text(candidate?.dateOfBirth),
    currentCompany: text(candidate?.currentCompany),
    currentDesignation: text(candidate?.currentDesignation),
    currentLocation: text(candidate?.currentLocation),
    address: text(candidate?.address),
    totalExperienceYears: text(candidate?.totalExperienceYears),
    relevantExperienceYears: text(candidate?.relevantExperienceYears),
    currentCtc: ctc(candidate?.currentCtc),
    expectedCtc: ctc(candidate?.expectedCtc),
    noticePeriodDays: text(candidate?.noticePeriodDays),
    qualification: text(candidate?.qualification),
    specialization: text(candidate?.specialization),
    skills: (candidate?.skills || []).join(', '),
    resumeUrl: text(candidate?.resumeUrl),
    source: (candidate?.source || 'Direct Application') as RecruitmentSourceKind,
    sourceDetail: text(candidate?.sourceDetail),
  };
}

/** A new candidate's form before anything is typed, to tell whether there is anything to clear. */
const BLANK_CANDIDATE_FORM = JSON.stringify(candidateFormValues(null));

/** The uploaded resume a profile already has, so an edit shows it (and can replace or remove it). */
function candidateResume(candidate?: Candidate | null): UploadedResume | null {
  return candidate?.resumeFileId
    ? {
        resumeFileId: candidate.resumeFileId,
        resumeFileName: candidate.resumeFileName || 'Resume',
        resumeFileSize: candidate.resumeFileSize || 0,
        resumeContentType: candidate.resumeContentType as UploadedResume['resumeContentType'],
      }
    : null;
}

/** A typed number, or nothing when the box is empty: 0 stays 0 (an immediate joiner's notice period). */
const typedNumber = (value: string) => {
  if (!value.trim()) return undefined;
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
};

/**
 * Adds a candidate, or — given `candidate` — edits that profile (Candidates › Edit): the same form,
 * fields and field control, opened on the profile as it stands.
 */
export function CandidateFormDialog({
  open,
  onOpenChange,
  candidates,
  settings,
  candidate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  candidates: Candidate[];
  settings: HrSettings;
  /** The profile to edit; without it the dialog adds a new candidate. */
  candidate?: Candidate | null;
}) {
  const { toast } = useToast();
  const uiText = useUiText();
  const { actor } = useHrConfig();
  const permissions = useHrPermissions();
  const fields = useHrFormFields(settings, CANDIDATE_FORM);
  const ctcBasis = useHrCtcBasis();
  const editing = Boolean(candidate);
  // createCandidate refuses a candidate with neither a mobile nor an email, so Mobile stays on the
  // form when HR hides both.
  const showMobile = fields.shows('mobile') || !fields.shows('email');
  const [resume, setResume] = useState<UploadedResume | null>(() => candidateResume(candidate));
  const [resumeUploading, setResumeUploading] = useState(false);
  const [form, setForm] = useState(() => candidateFormValues(candidate, ctcBasis));
  const [saving, setSaving] = useState(false);

  // An edit opens on the profile as it is now, not as it was when the page loaded.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open && candidate) {
      setForm(candidateFormValues(candidate, ctcBasis));
      setResume(candidateResume(candidate));
    }
  }

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm(prev => ({ ...prev, [key]: value }));

  // Scan resume (adding only): Claude reads the uploaded resume and fills the form; HR checks it and
  // presses Add as usual. Offered when HR Settings has it on, the server has a key, and the person may
  // both add candidates and upload resumes.
  const mayScan = !editing && permissions.can('Add', 'Candidates') && permissions.can('Upload Resume', 'Candidates');
  const [scanAvailable, setScanAvailable] = useState(false);
  useEffect(() => {
    if (!open || !mayScan) return;
    let live = true;
    void resumeScanAvailable().then(available => {
      if (live) setScanAvailable(available);
    });
    return () => {
      live = false;
    };
  }, [open, mayScan]);
  const canScan = mayScan && scanAvailable && fields.shows('resume');
  const [scanStep, setScanStep] = useState<'idle' | 'uploading' | 'reading'>('idle');
  const scanning = scanStep !== 'idle';
  const scanInput = useRef<HTMLInputElement>(null);
  const [scanNotice, setScanNotice] = useState<{
    fileName: string;
    filled: ResumeScanField[];
    kept: ResumeScanField[];
    /** What the scan put in each field it filled. */
    values: Partial<Record<ResumeScanField, string>>;
  } | null>(null);
  /** The resume last filled from, so the same file is not offered again. */
  const [scannedFileId, setScannedFileId] = useState('');
  // The form as last rendered, for filling after the scan's wait (typing during it is kept).
  const latestForm = useRef(form);
  useEffect(() => {
    latestForm.current = form;
  }, [form]);

  const fillFromResume = async (uploaded: UploadedResume) => {
    setScanStep('reading');
    try {
      const scan = await scanUploadedResume(uploaded.resumeFileId);
      // Only empty fields, and only those on the form; what was typed while it read stays.
      // Specialization has no box on the form, so it could not be checked: it is left alone.
      const canFill = (key: ResumeScanField) =>
        key === 'name' ? true : key === 'mobile' ? showMobile : key === 'specialization' ? false : fields.shows(key);
      // Another resume after a first scan: what the first one filled, and nobody has changed since,
      // is cleared first, so one person's details never mix into another's.
      const base = { ...latestForm.current };
      for (const key of scanNotice?.filled ?? []) {
        if (base[key] === scanNotice?.values[key]) base[key] = '';
      }
      // The scan reads CTC as the annual figure; the boxes take it in the chosen basis.
      const inBasis = (value: string) => (value ? ctcInputText(value, ctcBasis) : '');
      const result = fillFormFromScan(
        base,
        { ...scan, currentCtc: inBasis(scan.currentCtc), expectedCtc: inBasis(scan.expectedCtc) },
        canFill,
      );
      setForm(result.form);
      setScannedFileId(uploaded.resumeFileId);
      setScanNotice({
        fileName: uploaded.resumeFileName,
        filled: result.filled,
        kept: result.kept,
        values: Object.fromEntries(result.filled.map(key => [key, result.form[key]])),
      });
      if (!result.filled.length) {
        toast({ title: 'Nothing to fill', description: 'The resume did not state anything the empty fields need.' });
      }
    } catch (error) {
      toast({
        title: 'Could not scan the resume',
        description: error instanceof Error ? error.message : 'Something went wrong.',
        variant: 'destructive',
      });
    } finally {
      setScanStep('idle');
    }
  };

  /** Scan a new file: it is uploaded first, so it also becomes the candidate's resume. */
  const scanFile = async (file: File) => {
    const problem = resumeFileProblem({ name: file.name, type: file.type, size: file.size });
    if (problem) {
      toast({ title: 'Could not scan the resume', description: problem, variant: 'destructive' });
      return;
    }
    setScanStep('uploading');
    try {
      const uploaded = await uploadResume(file);
      setResume(uploaded);
      await fillFromResume(uploaded);
    } catch (error) {
      setScanStep('idle');
      toast({
        title: 'Could not upload the resume',
        description: error instanceof Error ? error.message : 'Something went wrong.',
        variant: 'destructive',
      });
    }
  };

  /** Runs as the recruiter types, so the warning arrives before the profile is saved. */
  const duplicates = useMemo(
    () =>
      findDuplicateCandidates(
        { name: form.name, mobile: form.mobile, email: form.email, dateOfBirth: form.dateOfBirth },
        candidate ? candidates.filter(row => row.id !== candidate.id) : candidates,
      ),
    [form.name, form.mobile, form.email, form.dateOfBirth, candidates, candidate],
  );

  const exactDuplicate = duplicates.find(match => match.confidence === 'exact');

  const skills = form.skills
    .split(',')
    .map(entry => entry.trim())
    .filter(Boolean);
  // The first required field still empty (Settings › Form fields): checked again on submit, and shown
  // in the footer as the recruiter types.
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

  /** The profile as the form has it, for an edit: every field, emptied ones as blanks. */
  const profilePatch = (): CandidateProfilePatch => ({
    name: form.name.trim(),
    mobile: form.mobile.trim(),
    email: form.email.trim(),
    dateOfBirth: form.dateOfBirth,
    address: form.address.trim(),
    currentCompany: form.currentCompany.trim(),
    currentDesignation: form.currentDesignation.trim(),
    currentLocation: form.currentLocation.trim(),
    noticePeriodDays: typedNumber(form.noticePeriodDays),
    totalExperienceYears: typedNumber(form.totalExperienceYears),
    relevantExperienceYears: typedNumber(form.relevantExperienceYears),
    currentCtc: ctcFromInputText(form.currentCtc, ctcBasis, candidate?.currentCtc),
    expectedCtc: ctcFromInputText(form.expectedCtc, ctcBasis, candidate?.expectedCtc),
    qualification: form.qualification.trim(),
    specialization: form.specialization.trim(),
    skills,
    resumeUrl: form.resumeUrl.trim(),
    resumeFileId: resume?.resumeFileId,
    resumeFileName: resume?.resumeFileName,
    resumeFileSize: resume?.resumeFileSize,
    resumeContentType: resume?.resumeContentType,
    source: form.source,
    sourceDetail: form.sourceDetail.trim(),
  });
  const changedFields = candidate ? candidateProfileChanges(candidate, profilePatch()) : [];
  const unchanged = editing && changedFields.length === 0;

  /** Clear form (adding) or Undo changes (editing): back to blank, or to the profile as saved. */
  const canClear = editing ? !unchanged : Boolean(resume) || scanNotice !== null || JSON.stringify(form) !== BLANK_CANDIDATE_FORM;
  const clearForm = () => {
    setForm(candidateFormValues(candidate, ctcBasis));
    setResume(candidateResume(candidate));
    setScanNotice(null);
    setScannedFileId('');
  };
  // Asked first: a scanned or typed form is a lot to lose to one click.
  const [confirmClear, setConfirmClear] = useState(false);

  const submit = async () => {
    if (!actor) {
      toast({ title: 'Not signed in', description: 'Sign in again to continue.', variant: 'destructive' });
      return;
    }
    if (gap) {
      toast({ title: editing ? 'Could not save the changes' : 'Could not add the candidate', description: `${gap} is required.`, variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      if (candidate) {
        await updateCandidate(candidate.id, profilePatch(), actor);
        toast({ title: 'Candidate updated', description: candidate.candidateNumber || form.name.trim() });
        onOpenChange(false);
        return;
      }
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
          currentCtc: ctcFromInputText(form.currentCtc, ctcBasis) || undefined,
          expectedCtc: ctcFromInputText(form.expectedCtc, ctcBasis) || undefined,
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
      // A scanned resume filled most of the form: start the next one from blank, not from this person.
      setForm(scanNotice ? candidateFormValues(null) : prev => ({ ...prev, name: '', mobile: '', email: '', dateOfBirth: '', skills: '', resumeUrl: '' }));
      setResume(null);
      setScanNotice(null);
      setScannedFileId('');
      onOpenChange(false);
    } catch (error) {
      toast({
        title: editing ? 'Could not save the changes' : 'Could not add the candidate',
        description: error instanceof HrControlError || error instanceof Error ? error.message : 'Something went wrong.',
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  // Sections whose every field is switched off in Settings › Form fields are left out whole.
  const anyShown = (...keys: Parameters<typeof fields.shows>[0][]) => keys.some(key => fields.shows(key));

  const submitDisabled = resumeUploading || scanning || unchanged || !form.name.trim() || (!form.mobile.trim() && !form.email.trim());

  // "At a glance": the sections on the form, and which of them have anything typed in.
  const sections = [
    { shown: true, started: Boolean(form.name.trim() || form.mobile.trim() || form.email.trim() || form.dateOfBirth || form.address.trim()) },
    {
      shown: anyShown('currentCompany', 'currentDesignation', 'currentLocation', 'noticePeriodDays'),
      started: Boolean(form.currentCompany.trim() || form.currentDesignation.trim() || form.currentLocation.trim() || form.noticePeriodDays),
    },
    {
      shown: anyShown('totalExperienceYears', 'relevantExperienceYears', 'currentCtc', 'expectedCtc'),
      started: Boolean(form.totalExperienceYears || form.relevantExperienceYears || form.currentCtc || form.expectedCtc),
    },
    { shown: anyShown('qualification', 'skills'), started: Boolean(form.qualification.trim() || skills.length) },
    { shown: fields.shows('resume'), started: Boolean(resume || form.resumeUrl.trim()) },
    // The source has a default, so it counts once it is changed or detailed.
    { shown: anyShown('source', 'sourceDetail'), started: Boolean(form.source !== 'Direct Application' || form.sourceDetail.trim()) },
  ].filter(section => section.shown);
  const startedCount = sections.filter(section => section.started).length;

  const totalYears = Number(form.totalExperienceYears) || 0;
  const noticeDays = Number(form.noticePeriodDays) || 0;
  const expectedCtc = Number(form.expectedCtc) || 0;

  const message = scanStep === 'uploading' || resumeUploading
    ? 'Uploading the resume…'
    : scanStep === 'reading'
      ? 'Claude is reading the resume — this takes up to a minute…'
      : !form.name.trim()
      ? 'Enter the candidate name to continue.'
      : !form.mobile.trim() && !form.email.trim()
        ? 'Add a mobile number or an email address to continue.'
        : gap
          ? `${gap} is required.`
          : unchanged
            ? 'Nothing changed yet.'
            : exactDuplicate
              ? `${exactDuplicate.candidate.name} already has a profile — check the match above before ${editing ? 'saving' : 'adding'}.`
              : editing
                ? `Ready to save ${plural(changedFields.length, 'change', 'changes')} to ${form.name.trim()}.`
                : scanNotice?.filled.length
                  ? `Filled from the resume — check each field, then add ${form.name.trim()}.`
                  : `Ready to add ${form.name.trim()}.`;
  const messageTone = resumeUploading || scanning || unchanged ? 'muted' : submitDisabled || gap || exactDuplicate ? 'warn' : 'ok';

  const aside = (
    <>
      <HrDialogProfile
        name={form.name}
        line={fields.shows('currentDesignation') ? form.currentDesignation.trim() || 'Designation not entered' : undefined}
      />
      <HrDialogAsideCard title="Candidate at a glance">
        <HrDialogProgress value={startedCount} max={sections.length} label={`${startedCount} of ${sections.length} sections started`} />
        <div>
          {fields.shows('currentLocation') && <HrGlanceRow label="Location" value={form.currentLocation.trim()} />}
          {fields.shows('totalExperienceYears') && <HrGlanceRow label="Experience" value={totalYears ? plural(totalYears, 'year', 'years') : ''} />}
          {fields.shows('noticePeriodDays') && <HrGlanceRow label="Notice" value={noticeDays ? plural(noticeDays, 'day', 'days') : ''} />}
          {fields.shows('expectedCtc') && <HrGlanceRow label="Expected CTC" value={expectedCtc ? `₹${expectedCtc.toLocaleString('en-IN')} ${ctcPeriodWords(ctcBasis)}` : ''} />}
          {fields.shows('source') && <HrGlanceRow label="Source" value={form.source} />}
          {fields.shows('resume') && <HrGlanceRow label="Resume" value={resume?.resumeFileName || (form.resumeUrl.trim() ? 'Link added' : '')} />}
        </div>
      </HrDialogAsideCard>
      <HrDialogHint>
        Check for existing candidate records using the mobile number or email. Any match shows above the form as you type.
      </HrDialogHint>
    </>
  );

  return (
    <>
    <HrThemedDialog
      open={open}
      onOpenChange={onOpenChange}
      eyebrow="PEOPLE & CULTURE · TALENT ACQUISITION"
      title={editing ? 'Edit Candidate' : 'Add Candidate'}
      subtitle={
        editing
          ? `${candidate?.candidateNumber ? `${candidate.candidateNumber} · ` : ''}Changes show on this profile and on what is made from it from now on.`
          : 'One profile per person. Build a reusable talent record.'
      }
      size="xl"
      aside={aside}
      message={message}
      messageTone={messageTone}
      preventClose={saving}
      onSubmit={() => {
        if (saving || submitDisabled) return;
        void submit();
      }}
      actions={
        <>
          {canClear && (
            <Button
              type="button"
              variant="ghost"
              disabled={saving || scanning || resumeUploading}
              className="gap-1.5 text-[#6b6d85]"
              onClick={() => setConfirmClear(true)}
            >
              {editing ? <RotateCcw className="h-4 w-4" aria-hidden="true" /> : <Eraser className="h-4 w-4" aria-hidden="true" />}
              {editing ? 'Undo changes' : 'Clear form'}
            </Button>
          )}
          <Button type="button" variant="outline" disabled={saving} onClick={() => onOpenChange(false)}>
            {uiText('cancel')}
          </Button>
          <Button type="submit" disabled={saving || submitDisabled} className={cn('gap-2', HR_DIALOG_PRIMARY)}>
            {saving ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : editing ? (
              <Save className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Plus className="h-4 w-4" aria-hidden="true" />
            )}
            {resumeUploading ? 'Uploading resume…' : editing ? 'Save changes' : 'Add candidate'}
          </Button>
        </>
      }
    >
      {canScan && (
        <div className="mb-4 flex flex-col gap-3 rounded-[14px] border border-[#e3dcfb] bg-gradient-to-r from-[#f4f0ff] to-[#fdf3ea] p-3.5 sm:flex-row sm:items-center">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[12px] bg-white text-[#6944bd]" aria-hidden="true">
            {scanning ? <Loader2 className="h-5 w-5 animate-spin" /> : <ScanText className="h-5 w-5" />}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-[#25263e]">Scan a resume</p>
            <p className="text-xs text-[#6b6d85]">
              {scanStep === 'uploading'
                ? 'Uploading the resume…'
                : scanStep === 'reading'
                  ? 'Claude is reading the resume and filling the form…'
                  : 'Upload a PDF or Word resume. Claude fills the empty fields; you check them, then add the candidate.'}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            {resume && resume.resumeFileId !== scannedFileId && !scanning && (
              <Button type="button" size="sm" variant="outline" disabled={saving} className="gap-1.5" onClick={() => void fillFromResume(resume)}>
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" /> Fill from the attached resume
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              disabled={scanning || saving || resumeUploading}
              className={cn('gap-1.5', HR_DIALOG_PRIMARY)}
              onClick={() => scanInput.current?.click()}
            >
              <ScanText className="h-3.5 w-3.5" aria-hidden="true" /> {scannedFileId ? 'Scan another resume' : 'Choose resume'}
            </Button>
            <input
              ref={scanInput}
              type="file"
              accept={HR_RESUME_ACCEPT}
              className="hidden"
              aria-label="Resume to scan"
              onChange={event => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) void scanFile(file);
              }}
            />
          </div>
        </div>
      )}

      {scanNotice && scanNotice.filled.length > 0 && (
        <HrAlertNotice tone="emerald" title={`Filled ${plural(scanNotice.filled.length, 'field', 'fields')} from ${scanNotice.fileName}`}>
          <div className="space-y-1">
            <p>
              {scanNotice.filled.map(key => RESUME_SCAN_LABELS[key]).join(', ')}. Check each one against the resume before adding —
              a scan can misread.
            </p>
            {scanNotice.kept.length > 0 && (
              <p className="text-[11px]">Kept what you had typed for {scanNotice.kept.map(key => RESUME_SCAN_LABELS[key].toLowerCase()).join(', ')}.</p>
            )}
          </div>
        </HrAlertNotice>
      )}

      {duplicates.length > 0 && (
        <HrAlertNotice
          tone={exactDuplicate ? 'rose' : 'amber'}
          title={exactDuplicate ? (editing ? 'Another profile matches' : 'Candidate already exists') : 'Possible match'}
        >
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
                ? editing
                  ? 'Another profile has the same mobile or email. Check it is a different person before saving.'
                  : 'Use the existing profile so their interview history is not lost.'
                : `A shared name and date of birth may be a different person — check before ${editing ? 'saving' : 'adding'}.`}
            </p>
          </div>
        </HrAlertNotice>
      )}

      <HrDialogSections columns={2}>
        <HrDialogSection tone="violet" icon={User} title="Contact" tip={REACHABLE_TIP} wide>
          <HrControlledField setting={fields.field('name')} className="sm:col-span-2">
            <Input className={FIELD} value={form.name} onChange={event => set('name', event.target.value)} placeholder="Full name, as on their documents" />
          </HrControlledField>
          {showMobile && (
            <div className="min-w-0">
              <HrFieldLabel setting={fields.field('mobile')} />
              <DialogAdornedInput
                prefix="+91"
                inputMode="tel"
                value={form.mobile}
                onChange={event => set('mobile', event.target.value)}
                placeholder="10-digit mobile"
              />
            </div>
          )}
          <HrControlledField setting={fields.field('email')}>
            <Input className={FIELD} type="email" value={form.email} onChange={event => set('email', event.target.value)} placeholder="name@example.com" />
          </HrControlledField>
          <HrControlledField setting={fields.field('dateOfBirth')}>
            <Input className={FIELD} type="date" value={form.dateOfBirth} onChange={event => set('dateOfBirth', event.target.value)} />
          </HrControlledField>
          <HrControlledField setting={fields.field('address')} className="sm:col-span-2">
            <Textarea
              className={FIELD}
              rows={2}
              value={form.address}
              onChange={event => set('address', event.target.value)}
              placeholder="House / street, town, district, state, PIN"
            />
          </HrControlledField>
        </HrDialogSection>

        <HrDialogSection
          tone="blue"
          icon={Briefcase}
          title="Current job"
          hidden={!anyShown('currentCompany', 'currentDesignation', 'currentLocation', 'noticePeriodDays')}
        >
          <HrControlledField setting={fields.field('currentCompany')}>
            <Input className={FIELD} value={form.currentCompany} onChange={event => set('currentCompany', event.target.value)} />
          </HrControlledField>
          <HrControlledField setting={fields.field('currentDesignation')}>
            <div className={cn('mt-1.5', INNER_FIELDS)}>
              <HrSuggestInput
                value={form.currentDesignation}
                onChange={value => set('currentDesignation', value)}
                suggestions={settings.masters.designations}
                placeholder="Pick or type"
              />
            </div>
          </HrControlledField>
          <HrControlledField setting={fields.field('currentLocation')}>
            <Input className={FIELD} value={form.currentLocation} onChange={event => set('currentLocation', event.target.value)} placeholder="Town / city" />
          </HrControlledField>
          <HrControlledField setting={fields.field('noticePeriodDays')}>
            <DialogAdornedInput
              suffix="days"
              type="number"
              inputMode="numeric"
              value={form.noticePeriodDays}
              onChange={event => set('noticePeriodDays', event.target.value)}
            />
          </HrControlledField>
        </HrDialogSection>

        <HrDialogSection
          tone="amber"
          icon={IndianRupee}
          title="Experience & pay"
          hidden={!anyShown('totalExperienceYears', 'relevantExperienceYears', 'currentCtc', 'expectedCtc')}
        >
          <HrControlledField setting={fields.field('totalExperienceYears')}>
            <DialogAdornedInput
              suffix="yrs"
              type="number"
              inputMode="decimal"
              value={form.totalExperienceYears}
              onChange={event => set('totalExperienceYears', event.target.value)}
            />
          </HrControlledField>
          <HrControlledField setting={fields.field('relevantExperienceYears')}>
            <DialogAdornedInput
              suffix="yrs"
              type="number"
              inputMode="decimal"
              value={form.relevantExperienceYears}
              onChange={event => set('relevantExperienceYears', event.target.value)}
            />
          </HrControlledField>
          <HrControlledField setting={fields.field('currentCtc')}>
            <DialogAdornedInput
              prefix="₹"
              suffix={ctcPeriodWords(ctcBasis)}
              type="number"
              inputMode="numeric"
              value={form.currentCtc}
              onChange={event => set('currentCtc', event.target.value)}
            />
          </HrControlledField>
          <HrControlledField setting={fields.field('expectedCtc')}>
            <DialogAdornedInput
              prefix="₹"
              suffix={ctcPeriodWords(ctcBasis)}
              type="number"
              inputMode="numeric"
              value={form.expectedCtc}
              onChange={event => set('expectedCtc', event.target.value)}
            />
          </HrControlledField>
        </HrDialogSection>

        <HrDialogSection tone="mint" icon={GraduationCap} title="Qualification & skills" hidden={!anyShown('qualification', 'skills')}>
          <HrControlledField setting={fields.field('qualification')} className="sm:col-span-2">
            <div className={cn('mt-1.5', INNER_FIELDS)}>
              <HrSuggestInput
                value={form.qualification}
                onChange={value => set('qualification', value)}
                suggestions={settings.masters.qualifications}
                placeholder="Pick or type a qualification"
              />
            </div>
          </HrControlledField>
          <HrControlledField setting={fields.field('skills')} className="sm:col-span-2">
            <div className="mt-1.5">
              <HrTagInput
                value={skills}
                onChange={list => set('skills', list.join(', '))}
                suggestions={settings.masters.skills}
                placeholder="Type a skill and press Enter…"
                className={HR_DIALOG_FIELD}
              />
            </div>
          </HrControlledField>
        </HrDialogSection>

        <HrDialogSection tone="rose" icon={FileText} title="Resume" hidden={!fields.shows('resume')} columns={1}>
          <div className={cn('min-w-0', INNER_FIELDS)}>
            <ResumeUploadField
              resume={resume}
              onResumeChange={setResume}
              resumeUrl={form.resumeUrl}
              onResumeUrlChange={value => set('resumeUrl', value)}
              canUpload={permissions.can('Upload Resume', 'Candidates')}
              onUploadingChange={setResumeUploading}
              label={<HrFieldLabel setting={fields.field('resume')} />}
            />
          </div>
        </HrDialogSection>

        <HrDialogSection tone="aqua" icon={Megaphone} title="Source" hidden={!anyShown('source', 'sourceDetail')}>
          <HrControlledField setting={fields.field('source')}>
            <Select value={form.source} onValueChange={value => set('source', value as RecruitmentSourceKind)}>
              <SelectTrigger className={cn(FIELD, 'text-left')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="max-h-64">
                {RECRUITMENT_SOURCES.map(value => (
                  <SelectItem key={value} value={value}>{value}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </HrControlledField>
          <HrControlledField setting={fields.field('sourceDetail')}>
            <Input className={FIELD} value={form.sourceDetail} onChange={event => set('sourceDetail', event.target.value)} placeholder="Agency, portal or referrer" />
          </HrControlledField>
        </HrDialogSection>
      </HrDialogSections>
    </HrThemedDialog>

    <HrThemedDialog
      open={confirmClear}
      onOpenChange={setConfirmClear}
      eyebrow="PEOPLE & CULTURE · TALENT ACQUISITION"
      title={editing ? 'Undo your changes?' : 'Clear the form?'}
      subtitle={editing ? 'The form goes back to the profile as it is saved.' : 'Start again from a blank form.'}
      size="sm"
      message="This cannot be undone."
      messageTone="warn"
      actions={
        <>
          <Button type="button" variant="outline" onClick={() => setConfirmClear(false)}>
            Keep it
          </Button>
          <Button
            type="button"
            variant="destructive"
            className="gap-1.5"
            onClick={() => {
              clearForm();
              setConfirmClear(false);
            }}
          >
            {editing ? <RotateCcw className="h-4 w-4" aria-hidden="true" /> : <Eraser className="h-4 w-4" aria-hidden="true" />}
            {editing ? 'Undo changes' : 'Clear form'}
          </Button>
        </>
      }
    >
      <HrDialogSection tone="rose" icon={editing ? RotateCcw : Eraser} title={editing ? 'What goes back' : 'What is cleared'} columns={1}>
        <p className="text-sm text-[#59536e]">
          {editing
            ? `${plural(changedFields.length, 'change', 'changes')} you have not saved ${changedFields.length === 1 ? 'is' : 'are'} undone.`
            : `Every field${resume ? ', the attached resume' : ''}${scanNotice ? ' and what the scan filled' : ''} ${resume || scanNotice ? 'are' : 'is'} cleared. The candidate has not been added yet.`}
        </p>
      </HrDialogSection>
    </HrThemedDialog>
    </>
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
    <HrThemedDialog
      open
      onOpenChange={next => !next && onClose()}
      eyebrow="PEOPLE & CULTURE · RECRUITMENT"
      title={clearing ? 'Remove the do-not-hire flag' : 'Mark do not hire'}
      subtitle={candidate.name}
      size="sm"
      message={reason.trim() ? 'Recorded against your name in the activity log.' : 'Enter the reason to continue.'}
      messageTone={reason.trim() ? 'muted' : 'warn'}
      preventClose={saving}
      actions={
        <>
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>Cancel</Button>
          <Button
            type="button"
            variant={clearing ? 'default' : 'destructive'}
            onClick={submit}
            disabled={saving || !reason.trim()}
            className={cn('gap-2', clearing && HR_DIALOG_PRIMARY)}
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />} {clearing ? 'Remove flag' : 'Mark do not hire'}
          </Button>
        </>
      }
    >
      <HrDialogSection tone={clearing ? 'mint' : 'rose'} icon={clearing ? ShieldCheck : ShieldAlert} title="Do-not-hire flag" columns={1}>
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
            className={FIELD}
            rows={3}
            value={reason}
            onChange={event => setReason(event.target.value)}
            placeholder={clearing ? 'Why the flag no longer applies' : 'The specific, documented reason'}
          />
        </HrControlledField>
      </HrDialogSection>
    </HrThemedDialog>
  );
}
