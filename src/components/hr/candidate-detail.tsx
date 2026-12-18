'use client';

import { useId, useMemo, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  Ban,
  CalendarCheck,
  FileText,
  Handshake,
  MessageSquareText,
  Pause,
  Play,
  Sparkles,
  Star,
  UserCheck,
  type LucideIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  HR_COLLECTIONS,
  type Candidate,
  type CandidateApplication,
  type HrOffer,
  type Interview,
  type InterviewFeedback,
  type JoiningRecord,
  hrStatusLabel,
} from '@/lib/hr-requirement';
import {
  HrAlertNotice,
  HrDataList,
  HrEmptyState,
  HrLoader,
  SensitiveMoney,
  hrBadgeTone,
  type HrListColumn,
} from './hr-ui';
import { useHrCollection, useHrConfig, useHrPermissions } from './use-hr-config';
import { ResumeLink } from './resume-file';
import { HrDeleteButton } from './hr-delete-button';
import { HrPageBar } from './hr-page-bar';
import { StatusBadge } from '@/components/shared/status-badge';
import { InfoTip } from '@/components/shared/info-tip';
import { cn } from '@/lib/utils';

/**
 * One candidate, and every requirement they have ever been considered for (spec sections 19, 21).
 *
 * This is the screen that makes a single candidate master worth having: a recruiter about to add
 * someone to a pipeline can see that they were interviewed for a similar role eight months ago and
 * why it did not proceed — which is exactly the information that gets lost when a candidate is
 * re-created per requisition.
 *
 * Interview feedback is shown as scores and the panel's recommendation, never as the interviewers'
 * written comments: those belong to the panel and the selection committee (spec section 26).
 *
 * Laid out as the user's "Candidate profile" design: a banner, four figures across its foot, and
 * the profile, applications, interviews and offers behind tabs.
 */

type ProfileTab = 'overview' | 'applications' | 'interviews' | 'offers';

interface Tone {
  tint: string;
  ink: string;
}

/** Tints (background) and inks (text) from the design. */
const TONES = {
  violet: { tint: '#eee5ff', ink: '#6944bd' },
  blue: { tint: '#e6efff', ink: '#315ca6' },
  contact: { tint: '#e9efff', ink: '#315ca6' },
  amber: { tint: '#fff0dc', ink: '#996018' },
  green: { tint: '#e2f5ed', ink: '#16765e' },
  teal: { tint: '#e0f5f7', ink: '#21717d' },
  pool: { tint: '#e2f6ed', ink: '#167054' },
  rose: { tint: '#fce3ef', ink: '#a53b69' },
  internal: { tint: '#e1efff', ink: '#3268ac' },
  neutral: { tint: '#f0ebff', ink: '#533da0' },
} satisfies Record<string, Tone>;

const CARD_SHADOW: CSSProperties = { boxShadow: '0 4px 16px #39315c06' };

const candidateInitials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(word => word[0]?.toUpperCase() || '')
    .join('') || '?';

const PROFILE_ART_CSS = `
.sel-cand-cloud{animation:sel-cand-drift 15s ease-in-out infinite alternate}
.sel-cand-pulse{stroke-dasharray:5 70;animation:sel-cand-flow 4s linear infinite}
.sel-cand-paused .sel-cand-cloud,.sel-cand-paused .sel-cand-pulse{animation-play-state:paused}
@keyframes sel-cand-drift{to{transform:translateX(40px)}}
@keyframes sel-cand-flow{to{stroke-dashoffset:-150}}
@media (prefers-reduced-motion:reduce){.sel-cand-cloud,.sel-cand-pulse{animation:none!important}.sel-cand-toggle{display:none!important}}
`;

/** The banner's picture: hills, a skyline, a transmission tower and a pulse along its lines (from the design). */
function ProfileArt() {
  // Fades in from the left so the picture never sits behind the name.
  const mask: CSSProperties = {
    maskImage: 'linear-gradient(90deg,transparent,#000 25%)',
    WebkitMaskImage: 'linear-gradient(90deg,transparent,#000 25%)',
  };
  return (
    <svg
      viewBox="0 0 650 220"
      preserveAspectRatio="xMaxYMax slice"
      aria-hidden="true"
      className="pointer-events-none absolute bottom-0 right-0 -z-10 h-full w-[70%] opacity-40 md:w-[53%] md:opacity-100"
      style={mask}
    >
      <circle cx="500" cy="55" r="46" fill="#fff0b5" />
      <g className="sel-cand-cloud" fill="white" opacity=".7">
        <path d="M200 40Q195 25 220 25Q240 0 260 25Q280 20 295 40Z" />
        <path d="M520 85Q520 70 540 70Q555 50 575 70Q595 65 605 85Z" />
      </g>
      <path d="M0 150Q150 70 300 140T650 110V220H0" fill="#c8b9e6" />
      <path d="M0 190Q150 120 330 180T650 150V220H0" fill="#a49dd3" />
      <g fill="#9690c8">
        <path d="M150 180V95H185V180M195 180V120H230V180M450 180V105H490V180M510 180V130H550V180" />
      </g>
      <g fill="none" stroke="#62598e" strokeWidth="2">
        <path d="M290 210L340 10L390 210M301 165H379L313 115H367L301 165M313 115L353 65H327L367 115M327 65L340 10L353 65M333 35L295 50H385L347 35M324 80L280 95H400L356 80M0 60Q150 130 295 50M385 50Q500 135 650 60M0 100Q145 170 280 95M400 95Q520 180 650 105" />
      </g>
      <path className="sel-cand-pulse" d="M0 60Q150 130 295 50M385 50Q500 135 650 60" fill="none" stroke="#fff7bb" strokeWidth="3" />
      <path d="M0 212Q180 170 400 205T650 190V220H0" fill="#7773b3" />
    </svg>
  );
}

/** A rounded label in one of the design's tints. */
function Pill({ tone, children, className }: { tone: Tone; children: ReactNode; className?: string }) {
  return (
    <span
      className={cn('inline-flex max-w-full items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold', className)}
      style={{ background: tone.tint, color: tone.ink, overflowWrap: 'anywhere' }}
    >
      {children}
    </span>
  );
}

/** A white panel whose heading fades from its tint to white, with the title in its ink. */
function ProfilePanel({
  title,
  sub,
  tone = TONES.neutral,
  aside,
  children,
}: {
  title: string;
  sub?: string;
  tone?: Tone;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="min-w-0 overflow-hidden rounded-2xl border border-[#e6e5ef] bg-white" style={CARD_SHADOW}>
      <div
        className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#efedf5] px-4 py-3.5 sm:px-5 sm:py-[15px]"
        style={{ background: `linear-gradient(110deg,${tone.tint},#fff)` }}
      >
        <div className="min-w-0">
          <h2 className="text-base font-bold" style={{ color: tone.ink }}>
            {title}
          </h2>
          {sub && <p className="mt-0.5 text-xs text-[#697287]">{sub}</p>}
        </div>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** The panel body: label over value, two columns. */
function ProfileFields({ children }: { children: ReactNode }) {
  return <dl className="grid grid-cols-2 gap-3.5 p-4 sm:gap-5 sm:p-5">{children}</dl>;
}

function ProfileField({ label, children, wide = false }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={cn('min-w-0', wide && 'col-span-2')}>
      <dt className="mb-1 text-[11px] uppercase tracking-[0.5px] text-[#697287]">{label}</dt>
      <dd className="font-semibold text-[#24283e]" style={{ overflowWrap: 'anywhere' }}>
        {children}
      </dd>
    </div>
  );
}

/** "3 applications", for a panel heading. */
function CountPill({ count, noun, tone }: { count: number; noun: string; tone: Tone }) {
  return (
    <Pill tone={tone} className="shrink-0 tabular-nums">
      {count} {noun}
      {count === 1 ? '' : 's'}
    </Pill>
  );
}

/** The design's empty state: a tinted tile, a heading and one line. */
function ProfileEmpty({ icon: Icon, tone, title, text }: { icon: LucideIcon; tone: Tone; title: string; text?: string }) {
  return (
    <div className="px-5 py-[34px] text-center text-[#697287]">
      <span className="mx-auto mb-2.5 grid h-11 w-11 place-items-center rounded-[13px]" style={{ background: tone.tint, color: tone.ink }} aria-hidden="true">
        <Icon className="h-[22px] w-[22px]" />
      </span>
      <h3 className="m-1 font-semibold text-[#32364c]">{title}</h3>
      {text && <p className="text-sm">{text}</p>}
    </div>
  );
}

export default function CandidateDetail({ candidateId }: { candidateId: string }) {
  const { loading: configLoading } = useHrConfig();
  const permissions = useHrPermissions();
  const router = useRouter();
  const { rows: candidates, loading } = useHrCollection<Candidate>(HR_COLLECTIONS.candidates);
  const { rows: applications } = useHrCollection<CandidateApplication>(HR_COLLECTIONS.applications);
  const { rows: interviews } = useHrCollection<Interview>(HR_COLLECTIONS.interviews);
  const { rows: feedback } = useHrCollection<InterviewFeedback>(HR_COLLECTIONS.interviewFeedback);
  const { rows: offers } = useHrCollection<HrOffer>(HR_COLLECTIONS.offers);
  const { rows: joinings } = useHrCollection<JoiningRecord>(HR_COLLECTIONS.joiningRecords);

  const [tab, setTab] = useState<ProfileTab>('overview');
  const [paused, setPaused] = useState(false);
  const tabsId = useId();

  const candidate = candidates.find(row => row.id === candidateId) || null;

  const scoped = useMemo(
    () => ({
      applications: applications
        .filter(row => row.candidateId === candidateId)
        .sort((a, b) => (b.appliedAt?.toMillis?.() || 0) - (a.appliedAt?.toMillis?.() || 0)),
      interviews: interviews
        .filter(row => row.candidateId === candidateId)
        .sort((a, b) => (b.scheduledAt || '').localeCompare(a.scheduledAt || '')),
      offers: offers.filter(row => row.candidateId === candidateId),
      joinings: joinings.filter(row => row.candidateId === candidateId),
    }),
    [applications, interviews, offers, joinings, candidateId],
  );

  const feedbackCount = useMemo(
    () => feedback.filter(row => row.candidateId === candidateId && row.submitted).length,
    [feedback, candidateId],
  );

  if (loading || configLoading) return <HrLoader label="Loading candidate…" />;

  if (!candidate) {
    return (
      <HrEmptyState
        icon={AlertTriangle}
        title="Candidate not found"
        description="The profile may have been removed, or belong to another organisation."
        action={
          <Button asChild size="sm" variant="outline">
            <Link href="/hr/candidates">Back to the candidate database</Link>
          </Button>
        }
      />
    );
  }

  const joined = scoped.joinings.find(row => row.status === 'JOINED');
  const roleLine = [candidate.currentDesignation, candidate.currentCompany].filter(Boolean).join(' · ');
  const metaLine = [
    candidate.currentLocation,
    candidate.totalExperienceYears ? `${candidate.totalExperienceYears} years experience` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const poolCategories = candidate.talentPoolCategories || [];

  const metrics: Array<{ label: string; value: number; icon: LucideIcon; tone: Tone }> = [
    { label: 'Applications', value: scoped.applications.length, icon: FileText, tone: TONES.violet },
    { label: 'Interviews', value: scoped.interviews.length, icon: CalendarCheck, tone: TONES.blue },
    { label: 'Feedback received', value: feedbackCount, icon: MessageSquareText, tone: TONES.amber },
    { label: 'Offers', value: scoped.offers.length, icon: Handshake, tone: TONES.green },
  ];

  // Offers keep today's rule: shown only once the candidate has one.
  const tabs: Array<{ key: ProfileTab; label: string }> = [
    { key: 'overview', label: 'Overview' },
    { key: 'applications', label: `Applications · ${scoped.applications.length}` },
    { key: 'interviews', label: `Interviews · ${scoped.interviews.length}` },
    ...(scoped.offers.length > 0 ? [{ key: 'offers' as const, label: `Offers · ${scoped.offers.length}` }] : []),
  ];
  const activeTab: ProfileTab = tabs.some(entry => entry.key === tab) ? tab : 'overview';
  const tabId = (key: ProfileTab) => `${tabsId}-tab-${key}`;
  const panelId = (key: ProfileTab) => `${tabsId}-panel-${key}`;

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = tabs.length - 1;
    const targets: Record<string, number> = {
      ArrowRight: index === last ? 0 : index + 1,
      ArrowLeft: index === 0 ? last : index - 1,
      Home: 0,
      End: last,
    };
    const next = targets[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setTab(tabs[next].key);
    document.getElementById(tabId(tabs[next].key))?.focus();
  };

  const linkClass = 'font-semibold text-[#6944bd] hover:underline';

  const applicationColumns: Array<HrListColumn<CandidateApplication>> = [
    {
      header: 'Requirement',
      mobile: 'title',
      cell: row => (
        <Link href={`/hr/requirements/${row.requirementId}`} className={linkClass}>
          {row.requirementNumber}
        </Link>
      ),
    },
    { header: 'Designation', mobile: 'title', cell: row => row.designation || '—' },
    { header: 'Applied', cell: row => row.appliedAt?.toDate?.().toLocaleDateString('en-IN') || '—' },
    { header: 'Source', className: 'hidden lg:table-cell', cell: row => row.source },
    {
      header: 'Interview',
      align: 'right',
      cell: row => (row.latestInterviewScore ? `${row.latestInterviewScore}/5` : '—'),
    },
    { header: 'Panel', className: 'hidden xl:table-cell', cell: row => row.panelRecommendation || '—' },
    {
      header: 'Stage',
      mobile: 'aside',
      cell: row => (
        <StatusBadge status={row.stage} tone={hrBadgeTone(row.stage)}>
          {hrStatusLabel(row.stage)}
        </StatusBadge>
      ),
    },
    {
      header: 'Outcome',
      className: 'hidden lg:table-cell',
      cell: row => row.exitReason || (row.stage === 'JOINED' ? 'Joined' : '—'),
    },
  ];

  const interviewColumns: Array<HrListColumn<Interview>> = [
    { header: 'Round', mobile: 'title', cell: row => row.round },
    {
      header: 'Requirement',
      mobile: 'title',
      cell: row => (
        <Link href={`/hr/requirements/${row.requirementId}`} className={linkClass}>
          {row.requirementNumber}
        </Link>
      ),
    },
    {
      header: 'When',
      cell: row =>
        row.scheduledAt ? new Date(row.scheduledAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—',
    },
    { header: 'Mode', className: 'hidden lg:table-cell', cell: row => row.mode },
    {
      header: 'Score',
      align: 'right',
      cell: row =>
        row.averageScore ? (
          <span className="inline-flex items-center gap-1 tabular-nums">
            <Star className="h-3 w-3 text-amber-500" />
            {row.averageScore}/5
          </span>
        ) : (
          '—'
        ),
    },
    {
      header: 'Panel view',
      cell: row => (
        <span className="inline-flex items-center gap-1.5">
          {row.panelRecommendation || '—'}
          {row.hasDissent && <StatusBadge tone="danger">dissent</StatusBadge>}
        </span>
      ),
    },
    {
      header: 'Status',
      mobile: 'aside',
      cell: row => (
        <StatusBadge status={row.status} tone={hrBadgeTone(row.status)}>
          {hrStatusLabel(row.status)}
        </StatusBadge>
      ),
    },
  ];

  const offerColumns: Array<HrListColumn<HrOffer>> = [
    { header: 'Offer', mobile: 'title', cell: row => row.offerNumber },
    { header: 'Designation', mobile: 'title', cell: row => row.designation },
    {
      header: 'CTC',
      align: 'right',
      cell: row => <SensitiveMoney value={row.offeredCtc} canView={permissions.canViewSalary} />,
    },
    { header: 'Joining', cell: row => row.joiningDate || '—' },
    {
      header: 'Status',
      mobile: 'aside',
      cell: row => (
        <StatusBadge status={row.status} tone={hrBadgeTone(row.status)}>
          {hrStatusLabel(row.status)}
        </StatusBadge>
      ),
    },
    {
      header: 'Outcome',
      className: 'hidden lg:table-cell',
      cell: row => row.rejectionReason || row.withdrawalReason || '—',
    },
  ];

  const recruiter = <ProfileField label="Recruiter">{candidate.ownerRecruiterName || '—'}</ProfileField>;

  return (
    <div className="keep-light">
      <HrPageBar
        crumbs={[{ label: 'Human Resources', href: '/hr' }, { label: 'Candidates', href: '/hr/candidates' }, { label: 'Candidate profile' }]}
        backHref="/hr/candidates"
        backLabel="Back to the candidate database"
        actions={
          <>
            <ResumeLink candidate={candidate} asButton>
              Resume
            </ResumeLink>
            <HrDeleteButton kind="candidate" id={candidate.id} name={candidate.name} variant="text" onDeleted={() => router.push('/hr/candidates')} />
          </>
        }
      />

      {/* Banner */}
      <section
        className={cn(
          'relative isolate overflow-hidden rounded-[22px] px-4 pb-11 pt-5 sm:px-[25px] sm:pb-12 sm:pt-[25px] md:min-h-[175px]',
          paused && 'sel-cand-paused',
        )}
        style={{ background: 'linear-gradient(110deg,#e9e1ff 35%,#fce1c6)' }}
      >
        <style>{PROFILE_ART_CSS}</style>
        <ProfileArt />
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="sel-cand-toggle absolute right-3 top-3 h-8 gap-1.5 rounded-[9px] bg-white px-2 text-xs sm:px-2.5"
          aria-pressed={paused}
          aria-label={paused ? 'Play the animation' : 'Pause the animation'}
          onClick={() => setPaused(value => !value)}
        >
          {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
          <span className="hidden sm:inline">{paused ? 'Play animation' : 'Pause animation'}</span>
        </Button>

        <div className="pr-10 text-[11px] font-bold tracking-[1.5px] text-[#704bb5] sm:pr-40">PEOPLE &amp; CULTURE · CANDIDATE PROFILE</div>
        <div className="mt-3 flex min-w-0 items-center gap-3 md:gap-4">
          <span
            className="grid h-[58px] w-[58px] shrink-0 place-items-center rounded-[23px] bg-white text-2xl font-bold text-[#6944bd] md:h-[78px] md:w-[78px] md:text-[30px]"
            style={{ boxShadow: '0 5px 20px #51408b15' }}
            aria-hidden="true"
          >
            {candidateInitials(candidate.name || '')}
          </span>
          <div className="min-w-0">
            <h1 className="my-[3px] break-words text-2xl font-bold tracking-[-1px] text-[#24283e] md:text-[30px]">{candidate.name}</h1>
            {roleLine && <p className="mb-2 text-[#24283e]">{roleLine}</p>}
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
              {candidate.inTalentPool && (
                <Pill tone={TONES.pool}>
                  <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
                  Talent pool{poolCategories.length > 0 ? ` · ${poolCategories.join(', ')}` : ''}
                </Pill>
              )}
              {candidate.doNotHire && (
                <Pill tone={TONES.rose}>
                  <Ban className="h-3 w-3 shrink-0" aria-hidden="true" /> Do not hire
                </Pill>
              )}
              {candidate.isInternal && (
                <Pill tone={TONES.internal}>
                  Internal candidate
                  <InfoTip label="About internal candidates" className="text-[#3268ac]">
                    Applying through an internal job posting — the transfer route of spec section 45 applies.
                  </InfoTip>
                </Pill>
              )}
              {joined && (
                <Pill tone={TONES.teal}>
                  <UserCheck className="h-3 w-3 shrink-0" aria-hidden="true" /> Employee
                </Pill>
              )}
              {metaLine && <span className="text-[#697287]">{metaLine}</span>}
            </div>
          </div>
        </div>
      </section>

      {/* Figures, overlapping the banner's foot */}
      <section aria-label="Candidate figures" className="relative mx-2 -mt-6 mb-4 grid grid-cols-2 gap-2 sm:mx-[15px] sm:gap-3 lg:grid-cols-4">
        {metrics.map(metric => (
          <article key={metric.label} className="flex min-w-0 items-center gap-2.5 rounded-2xl border border-[#e6e5ef] bg-white p-3 sm:gap-3.5 sm:p-4" style={CARD_SHADOW}>
            <span
              className="grid h-9 w-9 shrink-0 place-items-center rounded-[11px] sm:h-11 sm:w-11 sm:rounded-[13px]"
              style={{ background: metric.tone.tint, color: metric.tone.ink }}
              aria-hidden="true"
            >
              <metric.icon className="h-[18px] w-[18px] sm:h-[22px] sm:w-[22px]" />
            </span>
            <div className="min-w-0">
              <small className="block text-xs leading-tight text-[#697287]">{metric.label}</small>
              <strong className="block text-xl font-bold leading-[1.1] tabular-nums sm:text-[25px]" style={{ color: metric.tone.ink }}>
                {metric.value}
              </strong>
            </div>
          </article>
        ))}
      </section>

      {(candidate.doNotHire || joined) && (
        <div className="mb-3 space-y-2">
          {candidate.doNotHire && (
            <HrAlertNotice tone="rose" title="Do not hire">
              {candidate.doNotHireReason || 'No reason recorded.'} New applications for this candidate are blocked
              until the flag is cleared.
            </HrAlertNotice>
          )}
          {joined && (
            <HrAlertNotice tone="emerald" title="Now an employee">
              Joined as {joined.designation} on {joined.actualJoiningDate}
              {joined.employeeCode ? ` with employee code ${joined.employeeCode}` : ''}.
            </HrAlertNotice>
          )}
        </div>
      )}

      {/* Tabs */}
      <div role="tablist" aria-label="Candidate profile" className="mb-3 mt-5 flex flex-wrap gap-1.5">
        {tabs.map((entry, index) => {
          const selected = activeTab === entry.key;
          return (
            <button
              key={entry.key}
              type="button"
              role="tab"
              id={tabId(entry.key)}
              aria-selected={selected}
              aria-controls={panelId(entry.key)}
              tabIndex={selected ? 0 : -1}
              onClick={() => setTab(entry.key)}
              onKeyDown={event => onTabKeyDown(event, index)}
              className={cn(
                'rounded-[9px] border px-3.5 py-2 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-[3px] focus-visible:outline-[#9878ea]',
                selected ? 'border-[#e9e1ff] bg-[#e9e1ff] text-[#6241ba]' : 'border-[#e2e1ed] bg-white text-[#39354f] hover:bg-[#eee8ff]',
              )}
            >
              {entry.label}
            </button>
          );
        })}
      </div>

      <div
        role="tabpanel"
        id={panelId(activeTab)}
        aria-labelledby={tabId(activeTab)}
        tabIndex={0}
        className="rounded-2xl focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-4 focus-visible:outline-[#9878ea]"
      >
        {activeTab === 'overview' && (
          <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-[1.65fr_1fr]">
            <div className="grid min-w-0 grid-cols-1 gap-4">
              <ProfilePanel title="Contact & personal information" tone={TONES.contact}>
                <ProfileFields>
                  <ProfileField label="Mobile">{candidate.mobile || '—'}</ProfileField>
                  <ProfileField label="Alternate mobile">{candidate.alternateMobile || '—'}</ProfileField>
                  <ProfileField label="Email">{candidate.email || '—'}</ProfileField>
                  <ProfileField label="Date of birth">{candidate.dateOfBirth || '—'}</ProfileField>
                  <ProfileField label="Location">{candidate.currentLocation || '—'}</ProfileField>
                </ProfileFields>
              </ProfilePanel>

              <ProfilePanel title="Professional experience" tone={TONES.green}>
                <ProfileFields>
                  <ProfileField label="Current company">{candidate.currentCompany || '—'}</ProfileField>
                  <ProfileField label="Current designation">{candidate.currentDesignation || '—'}</ProfileField>
                  <ProfileField label="Total experience">
                    {candidate.totalExperienceYears ? `${candidate.totalExperienceYears} years` : '—'}
                  </ProfileField>
                  <ProfileField label="Relevant experience">
                    {candidate.relevantExperienceYears ? `${candidate.relevantExperienceYears} years` : '—'}
                  </ProfileField>
                </ProfileFields>
              </ProfilePanel>

              <ProfilePanel title="Other details">
                <ProfileFields>
                  <ProfileField label="Candidate ID">{candidate.candidateNumber || '—'}</ProfileField>
                  <ProfileField label="Source">
                    {candidate.source}
                    {candidate.sourceDetail ? ` (${candidate.sourceDetail})` : ''}
                  </ProfileField>
                  {!candidate.inTalentPool && recruiter}
                  {candidate.lastRejectionReason && (
                    <ProfileField label="Last rejection" wide>
                      {candidate.lastRejectionReason}
                    </ProfileField>
                  )}
                  {candidate.skills?.length ? (
                    <ProfileField label="Skills" wide>
                      <div className="flex flex-wrap gap-1.5">
                        {candidate.skills.map(skill => (
                          <span key={skill} className="rounded-full border border-[#e6e5ef] bg-[#f5f5fa] px-2.5 py-0.5 text-xs font-semibold text-[#39354f]">
                            {skill}
                          </span>
                        ))}
                      </div>
                    </ProfileField>
                  ) : null}
                </ProfileFields>
              </ProfilePanel>
            </div>

            <div className="grid min-w-0 grid-cols-1 gap-4">
              <ProfilePanel title="Compensation & availability" tone={TONES.amber}>
                <ProfileFields>
                  <ProfileField label="Current CTC">
                    <SensitiveMoney value={candidate.currentCtc} canView={permissions.canViewSalary} />
                  </ProfileField>
                  <ProfileField label="Expected CTC">
                    <SensitiveMoney value={candidate.expectedCtc} canView={permissions.canViewSalary} />
                  </ProfileField>
                  <ProfileField label="Notice period">
                    {candidate.noticePeriodDays ? `${candidate.noticePeriodDays} days` : '—'}
                  </ProfileField>
                </ProfileFields>
              </ProfilePanel>

              <ProfilePanel title="Education & qualifications" tone={TONES.violet}>
                <ProfileFields>
                  <ProfileField label="Qualification">{candidate.qualification || '—'}</ProfileField>
                  <ProfileField label="Specialisation">{candidate.specialization || '—'}</ProfileField>
                </ProfileFields>
              </ProfilePanel>

              {candidate.inTalentPool && (
                <ProfilePanel title="Talent pool" tone={TONES.teal} aside={<Pill tone={TONES.pool}>Active</Pill>}>
                  <ProfileFields>
                    <ProfileField label={poolCategories.length === 1 ? 'Category' : 'Categories'} wide>
                      {poolCategories.length > 0 ? (
                        <div className="flex flex-wrap gap-1.5">
                          {poolCategories.map(category => (
                            <span
                              key={category}
                              className="rounded-full px-2.5 py-0.5 text-xs font-semibold"
                              style={{ background: TONES.teal.tint, color: TONES.teal.ink }}
                            >
                              {category}
                            </span>
                          ))}
                        </div>
                      ) : (
                        '—'
                      )}
                    </ProfileField>
                    {recruiter}
                  </ProfileFields>
                </ProfilePanel>
              )}
            </div>
          </div>
        )}

        {/* Application history — the reason a single candidate master matters (spec section 21). */}
        {activeTab === 'applications' && (
          <ProfilePanel
            title="Application history"
            sub="Every requirement this candidate has been considered for."
            aside={<CountPill count={scoped.applications.length} noun="application" tone={TONES.violet} />}
          >
            <div className="p-3 sm:p-0">
              <HrDataList
                frameless
                rows={scoped.applications}
                columns={applicationColumns}
                empty={
                  <ProfileEmpty
                    icon={FileText}
                    tone={TONES.violet}
                    title="No applications yet"
                    text="This candidate has not been put forward for a requirement."
                  />
                }
              />
            </div>
          </ProfilePanel>
        )}

        {activeTab === 'interviews' && (
          <ProfilePanel
            title="Interview history"
            sub="Scores and panel view; written feedback stays with the panel."
            tone={TONES.blue}
            aside={<CountPill count={scoped.interviews.length} noun="interview" tone={TONES.blue} />}
          >
            <div className="p-3 sm:p-0">
              <HrDataList
                frameless
                rows={scoped.interviews}
                columns={interviewColumns}
                empty={
                  <ProfileEmpty
                    icon={Star}
                    tone={TONES.amber}
                    title="No interviews yet"
                    text="Scheduled interviews and authorised results will appear here."
                  />
                }
              />
            </div>
          </ProfilePanel>
        )}

        {activeTab === 'offers' && (
          <ProfilePanel title="Offers" tone={TONES.green} aside={<CountPill count={scoped.offers.length} noun="offer" tone={TONES.green} />}>
            <div className="p-3 sm:p-0">
              <HrDataList frameless rows={scoped.offers} columns={offerColumns} />
            </div>
          </ProfilePanel>
        )}
      </div>
    </div>
  );
}
