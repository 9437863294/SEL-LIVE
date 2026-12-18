'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowUpRight,
  Ban,
  Briefcase,
  Download,
  FileText,
  GraduationCap,
  IndianRupee,
  LayoutGrid,
  List,
  Loader2,
  Mail,
  Megaphone,
  MoreHorizontal,
  Plus,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  Star,
  User,
  Users,
} from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';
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
import { AddToPoolDialog } from './talent-pool';
import { cn } from '@/lib/utils';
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

const CANDIDATE_ART_CSS = `
.sel-cdb-cloud{animation:sel-cdb-drift 15s ease-in-out infinite alternate}
.sel-cdb-pulse{stroke-dasharray:5 65;animation:sel-cdb-flow 4s linear infinite}
@keyframes sel-cdb-drift{to{transform:translateX(35px)}}
@keyframes sel-cdb-flow{to{stroke-dashoffset:-140}}
@media (prefers-reduced-motion:reduce){.sel-cdb-art *{animation:none!important}}
`;

/** The banner's picture: towers, a skyline and an energy pulse on the lines (from the design). */
function CandidateHeroArt() {
  return (
    <div className="sel-cdb-art pointer-events-none absolute bottom-0 right-0 -z-10 h-full w-[65%] opacity-50 sm:w-[55%] sm:opacity-100" aria-hidden="true">
      <style>{CANDIDATE_ART_CSS}</style>
      <svg viewBox="0 0 650 200" preserveAspectRatio="xMaxYMax slice" className="h-full w-full">
        <circle cx="490" cy="55" r="40" fill="#ffdd98" />
        <g className="sel-cdb-cloud" fill="#fff" opacity=".75">
          <path d="M320 42q0-10 15-10q15-26 35 0q25-6 28 10zM520 23q10-18 25-8q20-20 35 8z" />
        </g>
        <path d="M0 155Q150 70 300 139T650 95V200H0Z" fill="#c4b9e7" />
        <g fill="#aaa3d4">
          <path d="M260 158V91H285V158M290 158V75H324V158M330 158V110H360V158M555 158V93H584V158M590 158V65H620V158" />
        </g>
        <g stroke="#69649e" strokeWidth="2" fill="none">
          <path d="M365 174L410 15L455 174M376 135H444L387 95H433L376 135M387 95L421 55H399L433 95M399 55L410 15L421 55M404 35L373 49H447L416 35M396 70L365 84H455L424 70" />
          <path d="M0 52Q170 150 373 49M447 49Q550 114 650 35M0 84Q175 183 365 84M455 84Q550 152 650 70" />
        </g>
        <path className="sel-cdb-pulse" d="M0 52Q170 150 373 49M447 49Q550 114 650 35" fill="none" stroke="#fff5c4" strokeWidth="4" />
        <path d="M0 184Q200 150 350 180T650 158V200H0Z" fill="#8e8bc4" />
      </svg>
    </div>
  );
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
    const menu = canSendLink || canFlag || (canPool && !row.inTalentPool && !row.doNotHire) || row.inTalentPool;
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
      cell: row => <SensitiveMoney value={row.expectedCtc} canView={permissions.canViewSalary} />,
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
      <PageHeader title="Candidate Database" />

      {/* Banner */}
      <section className="relative isolate overflow-hidden rounded-[22px] px-4 pb-16 pt-5 sm:px-[30px] sm:pb-[55px] sm:pt-[25px]" style={{ background: 'linear-gradient(110deg,#e9e1ff,#f5e7f2 60%,#ffe8c8)' }}>
        <CandidateHeroArt />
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
                      <SensitiveMoney value={row.expectedCtc} canView={permissions.canViewSalary} />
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

      <AddCandidateDialog open={addOpen} onOpenChange={setAddOpen} candidates={candidates} settings={settings} />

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
