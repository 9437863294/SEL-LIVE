'use client';

import { useMemo, useState, type CSSProperties } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowUpRight,
  Briefcase,
  ClipboardList,
  Clock,
  Download,
  Hourglass,
  Plus,
  RotateCcw,
  Search,
  UserCheck,
  type LucideIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  HR_COLLECTIONS,
  REQUIREMENT_PRIORITIES,
  REQUIREMENT_STATUSES,
  REQUIREMENT_TYPES,
  dayDifference,
  evaluateRequirementSla,
  hrStatusLabel,
  isOpenRequirementStatus,
  isTerminalRequirementStatus,
  summarizeRequirementFill,
  type HrRequirement,
  type RequirementFill,
  type RequirementStatus,
  type SlaEvaluation,
} from '@/lib/hr-requirement';
import { exportRowsToExcel } from '@/lib/report-excel';
import { cn } from '@/lib/utils';
import { HrCellLink, HrDataList, HrEmptyState, HrLoader, hrSlaLabel, type HrListColumn } from './hr-ui';
import { HrDeleteButton } from './hr-delete-button';
import { useHrCollection, useHrConfig, useHrPermissions } from './use-hr-config';

/**
 * The requirement register of spec section 54 — every requisition, with the columns the spec lists
 * and a row that opens the Requirement Workspace. Laid out from the user's "Requirement Register"
 * design: a banner, six figures across its foot, three analytics panels, then the register with its
 * tabs and filters.
 *
 * Filtering happens in memory over the organisation's requirements rather than through Firestore
 * queries. Eleven independent filters (section 3) would need a composite index per combination, and
 * a requisition register is measured in hundreds of rows a year, not millions.
 */

export type RegisterScope = 'all' | 'open' | 'mine' | 'overdue' | 'unassigned';

const STATUS_GROUPS: Record<string, RequirementStatus[]> = {
  'Pending approval': ['SUBMITTED', 'PENDING_HOD_APPROVAL', 'PENDING_HR_APPROVAL', 'PENDING_BUDGET_APPROVAL', 'PENDING_MANAGEMENT_APPROVAL'],
  Recruiting: ['OPEN', 'SOURCING', 'SCREENING', 'INTERVIEWING', 'SELECTION_IN_PROGRESS', 'OFFER_IN_PROGRESS', 'PARTIALLY_FILLED', 'REOPENED'],
  Closed: ['FILLED', 'CLOSED', 'CANCELLED', 'REJECTED', 'EXPIRED'],
};

type RegisterRow = HrRequirement & { fill: RequirementFill; sla: SlaEvaluation; ageDays: number };

/**
 * What the SLA column says. A finished requirement no longer runs against its target, so it reads
 * Filled (every position joined) or Closed instead of an SLA clock that would otherwise keep ageing.
 */
type ShownSla = SlaEvaluation['state'] | 'Filled' | 'Closed';

function shownSla(row: RegisterRow): ShownSla {
  if (row.status === 'FILLED' || row.fill.recommendClosure) return 'Filled';
  if (isTerminalRequirementStatus(row.status)) return 'Closed';
  return row.sla.state;
}

const isCriticalRow = (row: RegisterRow) => row.priority === 'Critical' && isOpenRequirementStatus(row.status);

/** The register's tabs. They refine whatever the page's `scope` has already narrowed to. */
type RegisterTab = 'all' | 'open' | 'critical' | 'overdue' | 'filled';

const TABS: Array<{ key: RegisterTab; label: string; test: (row: RegisterRow) => boolean }> = [
  { key: 'all', label: 'All', test: () => true },
  { key: 'open', label: 'Open', test: row => isOpenRequirementStatus(row.status) },
  { key: 'critical', label: 'Critical', test: isCriticalRow },
  { key: 'overdue', label: 'Overdue', test: row => shownSla(row) === 'Overdue' },
  { key: 'filled', label: 'Filled', test: row => shownSla(row) === 'Filled' },
];

/** Pill tints (background, ink), as in the design. */
type Tone = readonly [string, string];
const TONE = {
  purple: ['#eee6ff', '#6741b4'],
  green: ['#def6ed', '#14755d'],
  blue: ['#e3f1ff', '#286ca6'],
  amber: ['#fff0da', '#925d16'],
  red: ['#ffe7ed', '#b33d60'],
  grey: ['#eef1f6', '#67728a'],
} as const satisfies Record<string, Tone>;

const SLA_TONE: Record<ShownSla, Tone> = {
  'On track': TONE.green,
  'Due soon': TONE.amber,
  Overdue: TONE.red,
  'Not started': TONE.grey,
  Filled: TONE.blue,
  Closed: TONE.grey,
};

const priorityTone = (priority: string): Tone =>
  priority === 'Critical' || priority === 'Urgent' ? TONE.red : priority === 'High' ? TONE.amber : TONE.blue;

function Pill({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  return (
    <span
      className="inline-block whitespace-nowrap rounded-full px-[9px] py-1 text-[11px] font-semibold leading-[1.35]"
      style={{ background: tone[0], color: tone[1] }}
    >
      {children}
    </span>
  );
}

const ART_CSS = `
.sel-reg-cloud{animation:sel-reg-drift 16s ease-in-out infinite alternate}
.sel-reg-pulse{stroke-dasharray:5 120;animation:sel-reg-flow 5s linear infinite}
@keyframes sel-reg-drift{to{transform:translateX(35px)}}
@keyframes sel-reg-flow{to{stroke-dashoffset:-250}}
@media (prefers-reduced-motion:reduce){.sel-reg-cloud,.sel-reg-pulse{animation:none!important}}
`;

/** The banner's picture: a skyline, a transmission tower and an energy pulse on the lines (from the design). */
function RegisterArt() {
  // Fades in from the left so the picture never sits behind the heading.
  const mask: CSSProperties = {
    maskImage: 'linear-gradient(90deg,transparent,#000 25%)',
    WebkitMaskImage: 'linear-gradient(90deg,transparent,#000 25%)',
  };
  return (
    <svg
      viewBox="0 0 700 220"
      preserveAspectRatio="xMaxYMax slice"
      aria-hidden="true"
      className="pointer-events-none absolute bottom-0 right-0 -z-10 h-[100px] w-full sm:h-full sm:w-[56%]"
      style={mask}
    >
      <circle cx="555" cy="62" r="48" fill="#fff1ba" />
      <g className="sel-reg-cloud" fill="white" opacity=".7">
        <path d="M220 39Q220 20 245 25Q260 0 280 24Q306 17 310 39Z" />
        <path d="M570 99Q570 82 590 85Q605 62 625 85Q650 80 655 99Z" />
      </g>
      <path d="M0 170Q120 70 280 145T700 100V220H0Z" fill="#c1b3e5" />
      <g fill="#9d96ce">
        <path d="M170 180V110H205V180M215 180V85H250V180M260 180V120H300V180M460 180V100H490V180M500 180V80H535V180M550 180V120H590V180M605 180V95H640V180" />
      </g>
      <path d="M0 195Q170 125 350 177T700 155V220H0Z" fill="#9693ca" />
      <g fill="none" stroke="#5c568f" strokeWidth="2.3" strokeLinejoin="round">
        <path d="M330 205L375 15L420 205M340 165H410L350 115H400L340 165M350 115L387 65H363L400 115M363 65L375 15L387 65M369 39L330 55H420L381 39M358 81L318 98H432L392 81" />
        <path d="M0 30Q180 150 330 55M420 55Q550 150 700 40M0 75Q170 190 318 98M432 98Q570 190 700 90" />
      </g>
      <path
        className="sel-reg-pulse"
        d="M0 30Q180 150 330 55M420 55Q550 150 700 40"
        fill="none"
        stroke="#fff5c0"
        strokeWidth="4"
        strokeLinecap="round"
      />
      <path d="M0 212Q180 175 350 205T700 185V220H0Z" fill="#7773b1" />
    </svg>
  );
}

interface Metric {
  label: string;
  value: number;
  icon: LucideIcon;
  ink: string;
  tint: string;
}

/** A filter dropdown in the register's filter row: plain, light, and as wide as the row allows. */
const FILTER_TRIGGER =
  'h-10 min-w-[125px] flex-1 rounded-[9px] border-[#e2e3ee] bg-[#fafbfe] text-left text-[#424961] [&>span]:truncate';

export default function RequirementRegister({
  scope = 'all',
  title,
  description,
}: {
  scope?: RegisterScope;
  title?: string;
  /** Replaces the banner's line under the title. */
  description?: string;
}) {
  const { settings, departments, projects, actor, loading: configLoading } = useHrConfig();
  const permissions = useHrPermissions();
  const { rows: requirements, loading } = useHrCollection<HrRequirement>(HR_COLLECTIONS.requirements);

  const [search, setSearch] = useState('');
  const [departmentId, setDepartmentId] = useState('all');
  const [projectId, setProjectId] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [priority, setPriority] = useState('all');
  const [requirementType, setRequirementType] = useState('all');
  const [recruiterId, setRecruiterId] = useState('all');
  const [tab, setTab] = useState<RegisterTab>('all');

  /** Derived once per requirement, so fill, age and SLA are computed in a single pass. */
  const decorated = useMemo<RegisterRow[]>(
    () =>
      requirements.map(requirement => {
        const fill = summarizeRequirementFill({
          requestedQuantity: requirement.requestedQuantity,
          joinedCount: requirement.joinedCount,
          offerAcceptedCount: requirement.offerAcceptedCount,
          offeredCount: requirement.offeredCount,
          inPipelineCount: requirement.applicationCount,
          cancelledPositions: requirement.cancelledPositions,
        });
        const slaStart = requirement.slaStartedAt?.toDate?.() || null;
        const sla = evaluateRequirementSla({
          startedAt: slaStart,
          targetDays: requirement.slaTargetDays || settings.sla.targets[requirement.priority] || settings.sla.targets.Normal,
          heldDays: requirement.slaHeldDays,
          pauseOnHold: settings.sla.pauseOnHold,
        });
        const created = requirement.createdAt?.toDate?.() || null;
        return {
          ...requirement,
          fill,
          sla,
          ageDays: created ? Math.max(0, dayDifference(created, new Date())) : 0,
        };
      }),
    [requirements, settings],
  );

  const recruiters = useMemo(() => {
    const seen = new Map<string, string>();
    for (const requirement of requirements) {
      if (requirement.primaryRecruiterId) {
        seen.set(requirement.primaryRecruiterId, requirement.primaryRecruiterName || 'Recruiter');
      }
    }
    return Array.from(seen, ([id, name]) => ({ id, name }));
  }, [requirements]);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();

    return decorated
      .filter(requirement => {
        switch (scope) {
          case 'open':
            return isOpenRequirementStatus(requirement.status);
          case 'mine':
            return (
              requirement.primaryRecruiterId === actor?.userId ||
              requirement.secondaryRecruiterId === actor?.userId ||
              requirement.requestingManagerId === actor?.userId
            );
          case 'overdue':
            return requirement.sla.state === 'Overdue';
          case 'unassigned':
            return isOpenRequirementStatus(requirement.status) && !requirement.primaryRecruiterId;
          default:
            return true;
        }
      })
      .filter(requirement => {
        if (departmentId !== 'all' && requirement.departmentId !== departmentId) return false;
        if (projectId !== 'all' && requirement.projectId !== projectId) return false;
        if (priority !== 'all' && requirement.priority !== priority) return false;
        if (requirementType !== 'all' && requirement.requirementType !== requirementType) return false;
        if (recruiterId !== 'all' && requirement.primaryRecruiterId !== recruiterId) return false;

        if (statusFilter !== 'all') {
          const group = STATUS_GROUPS[statusFilter];
          if (group) {
            if (!group.includes(requirement.status)) return false;
          } else if (requirement.status !== statusFilter) {
            return false;
          }
        }

        if (term) {
          const haystack = [
            requirement.requirementNumber,
            requirement.designation,
            requirement.jobTitle,
            requirement.departmentName,
            requirement.projectName,
            requirement.location,
            requirement.requestingManagerName,
            requirement.primaryRecruiterName,
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          if (!haystack.includes(term)) return false;
        }
        return true;
      })
      // Newest first, but anything overdue floats up — an ageing requisition is the thing a
      // recruiter opening this screen needs to see, not the one raised this morning.
      .sort((a, b) => {
        if (a.sla.state === 'Overdue' && b.sla.state !== 'Overdue') return -1;
        if (b.sla.state === 'Overdue' && a.sla.state !== 'Overdue') return 1;
        return (b.requirementDate || '').localeCompare(a.requirementDate || '');
      });
  }, [decorated, scope, actor, departmentId, projectId, priority, requirementType, recruiterId, statusFilter, search]);

  const totals = useMemo(
    () =>
      filtered.reduce(
        (accumulator, row) => ({
          requested: accumulator.requested + row.fill.effectiveRequired,
          joined: accumulator.joined + row.fill.joined,
          balance: accumulator.balance + row.fill.balance,
        }),
        { requested: 0, joined: 0, balance: 0 },
      ),
    [filtered],
  );

  /** The figures and analytics follow the scope and the filters; the tabs only narrow the table. */
  const insight = useMemo(() => {
    const counts = Object.fromEntries(TABS.map(entry => [entry.key, 0])) as Record<RegisterTab, number>;
    let onTrack = 0;
    let openPositions = 0;
    for (const row of filtered) {
      for (const entry of TABS) if (entry.test(row)) counts[entry.key] += 1;
      if (shownSla(row) === 'On track') onTrack += 1;
      if (isOpenRequirementStatus(row.status)) openPositions += row.fill.balance;
    }
    return { counts, onTrack, openPositions };
  }, [filtered]);

  const shown = useMemo(() => {
    const test = TABS.find(entry => entry.key === tab)?.test || (() => true);
    return filtered.filter(test);
  }, [filtered, tab]);

  const canAdd = permissions.can('Add', 'Requirements');
  const canExport = permissions.can('Export', 'Requirements');
  const canDelete = permissions.can('Delete', 'Requirements');

  const columns: Array<HrListColumn<RegisterRow>> = [
    {
      header: 'Requirement',
      mobile: 'title',
      cell: row => (
        <HrCellLink href={`/hr/requirements/${row.id}`} className="whitespace-nowrap font-semibold text-[#6944bd] hover:underline">
          {row.requirementNumber}
        </HrCellLink>
      ),
    },
    {
      header: 'Designation',
      mobile: 'title',
      cell: row => (
        <div className="min-w-0 sm:max-w-[240px]">
          <span className="block truncate font-semibold text-[#24283f]">{row.designation}</span>
          <span className="block truncate text-[11px] text-[#737b8d]">
            {row.departmentName}
            {row.projectName ? ` · ${row.projectName}` : ''}
          </span>
        </div>
      ),
    },
    {
      header: 'Date',
      className: 'hidden whitespace-nowrap 2xl:table-cell',
      cell: row => row.requirementDate || '—',
    },
    {
      header: 'Location',
      className: 'hidden xl:table-cell',
      cell: row => <span className="block truncate sm:max-w-[160px]">{row.location || row.siteName || '—'}</span>,
    },
    { header: 'Type', className: 'hidden whitespace-nowrap lg:table-cell', cell: row => row.requirementType },
    {
      header: 'Required',
      align: 'right',
      cell: row => <span className="font-semibold tabular-nums">{row.fill.effectiveRequired}</span>,
    },
    { header: 'Joined', align: 'right', cell: row => <span className="tabular-nums">{row.fill.joined}</span> },
    {
      header: 'Balance',
      align: 'right',
      cell: row => (
        <span className="font-semibold tabular-nums" style={{ color: row.fill.balance > 0 ? '#b33d60' : '#14755d' }}>
          {row.fill.balance}
        </span>
      ),
    },
    {
      header: 'Fill',
      className: 'hidden lg:table-cell',
      mobile: 'omit',
      cell: row => {
        // Joined and offer-accepted as two segments: an accepted offer is not yet a person on site.
        const total = Math.max(1, row.fill.effectiveRequired);
        const joinedPercent = Math.min(100, (row.fill.joined / total) * 100);
        const acceptedPercent = Math.min(100 - joinedPercent, (row.fill.offerAccepted / total) * 100);
        return (
          <span
            className="inline-flex items-center gap-2 whitespace-nowrap"
            title={`${row.fill.joined} joined${row.fill.offerAccepted ? `, ${row.fill.offerAccepted} accepted` : ''} of ${row.fill.effectiveRequired}`}
          >
            <span className="flex h-1.5 w-[70px] overflow-hidden rounded-full bg-[#eeebf5]">
              <span className="block h-full bg-[#20a98b]" style={{ width: `${joinedPercent}%` }} />
              <span className="block h-full bg-[#b9a7e9]" style={{ width: `${acceptedPercent}%` }} />
            </span>
            <span className="text-xs tabular-nums text-[#4b5068]">{Math.round(row.fill.filledPercent)}%</span>
          </span>
        );
      },
    },
    {
      header: 'Priority',
      mobile: 'aside',
      cell: row => <Pill tone={priorityTone(row.priority)}>{row.priority}</Pill>,
    },
    {
      header: 'Recruiter',
      className: 'hidden whitespace-nowrap lg:table-cell',
      cell: row => row.primaryRecruiterName || <span className="text-[#737b8d]">Unassigned</span>,
    },
    {
      header: 'Target',
      className: 'hidden whitespace-nowrap 2xl:table-cell',
      cell: row => row.targetClosureDate || '—',
    },
    {
      header: 'Age (days)',
      align: 'right',
      className: 'hidden whitespace-nowrap md:table-cell',
      cell: row => <span className="tabular-nums">{row.ageDays}</span>,
    },
    {
      header: 'SLA',
      cell: row => {
        const state = shownSla(row);
        return (
          <Pill tone={SLA_TONE[state]}>
            {state === 'Filled' || state === 'Closed' ? state : hrSlaLabel(state, row.sla.consumedPercent, row.sla.overdueDays)}
          </Pill>
        );
      },
    },
    {
      header: 'Status',
      mobile: 'aside',
      cell: row => <Pill tone={TONE.purple}>{hrStatusLabel(row.status)}</Pill>,
    },
    // Open shows on the desktop row only. On a phone the card itself opens the requirement, so the
    // column lands in the card's footer only for those who may delete: a footer makes the card a plain
    // card (the requirement number stays a link), and an empty one would draw a bare divider under it.
    {
      header: 'Actions',
      mobile: canDelete ? 'footer' : 'omit',
      className: 'whitespace-nowrap',
      cell: row => (
        // flex-1 lets the delete button fill a phone card's footer, as it did before; a td ignores it.
        <div className="flex flex-1 items-center gap-1">
          <Link
            href={`/hr/requirements/${row.id}`}
            aria-label={`Open ${row.requirementNumber}`}
            title="Open"
            className="hidden h-8 w-8 place-items-center rounded-[9px] border border-[#e2e0eb] bg-white text-[#33354b] transition-colors hover:border-[#7046ce] hover:text-[#7046ce] sm:inline-grid"
          >
            <ArrowUpRight className="h-4 w-4" />
          </Link>
          {canDelete && <HrDeleteButton kind="requirement" id={row.id} name={row.requirementNumber} />}
        </div>
      ),
    },
  ];

  const activeFilterCount = [departmentId, projectId, statusFilter, priority, requirementType, recruiterId].filter(
    value => value !== 'all',
  ).length;
  const filtersOn = search !== '' || activeFilterCount > 0 || tab !== 'all';

  const resetFilters = () => {
    setSearch('');
    setDepartmentId('all');
    setProjectId('all');
    setStatusFilter('all');
    setPriority('all');
    setRequirementType('all');
    setRecruiterId('all');
    setTab('all');
  };

  // Exports what the table shows: the scope, the filters and the tab.
  const handleExport = () => {
    exportRowsToExcel(
      'HR Requirement Register',
      shown.map(row => ({
        'Requirement ID': row.requirementNumber,
        Date: row.requirementDate,
        Department: row.departmentName,
        Project: row.projectName || '',
        Location: row.location || '',
        Designation: row.designation,
        Grade: row.grade,
        'Requested Qty': row.fill.effectiveRequired,
        'Joined Qty': row.fill.joined,
        'Balance Qty': row.fill.balance,
        Type: row.requirementType,
        Priority: row.priority,
        'Requested By': row.requestingManagerName,
        Recruiter: row.primaryRecruiterName || '',
        'Target Date': row.targetClosureDate || '',
        'Age (days)': row.ageDays,
        SLA: row.sla.state,
        Status: row.status,
      })),
    );
  };

  if (loading || configLoading) return <HrLoader label="Loading requirements…" />;

  const heading = title || 'Requirement Register';
  const fulfilled = totals.requested ? Math.round((totals.joined / totals.requested) * 100) : null;

  const metrics: Metric[] = [
    { label: 'Requirements', value: filtered.length, icon: ClipboardList, ink: '#7046ce', tint: '#eee6ff' },
    { label: 'Positions required', value: totals.requested, icon: Briefcase, ink: '#3673b8', tint: '#e3efff' },
    { label: 'Positions joined', value: totals.joined, icon: UserCheck, ink: '#14866b', tint: '#def6ed' },
    { label: 'Balance positions', value: totals.balance, icon: Hourglass, ink: '#a66d19', tint: '#fff0da' },
    { label: 'Critical', value: insight.counts.critical, icon: AlertTriangle, ink: '#b33d60', tint: '#ffe7ed' },
    { label: 'Over SLA', value: insight.counts.overdue, icon: Clock, ink: '#b66d2c', tint: '#ffead9' },
  ];

  return (
    <div className="keep-light">

      {/* Banner */}
      <section
        className="relative isolate overflow-hidden rounded-[22px] px-[18px] pb-[100px] pt-5 sm:px-[30px] sm:pb-12 sm:pt-[25px]"
        style={{ background: 'linear-gradient(105deg,#eae2ff 20%,#f2dcf0 65%,#ffdfb5)' }}
      >
        <style>{ART_CSS}</style>
        <RegisterArt />
        <div className="text-[11px] font-bold tracking-[1.8px] text-[#6944b5]">PEOPLE &amp; CULTURE · MANPOWER PLANNING</div>
        <h1 className="my-[5px] text-[27px] font-bold tracking-[-1.3px] text-[#24283f] sm:text-[34px]">{heading}</h1>
        <p className="text-[#646780]">{description || 'Plan manpower. Track fulfilment. Keep every hire on schedule.'}</p>
        {(canAdd || canExport) && (
          <div className="mt-[18px] flex flex-wrap gap-2">
            {canAdd && (
              <Button asChild className="gap-2 rounded-[10px] bg-[#7046ce] font-semibold hover:bg-[#6239c4]">
                <Link href="/hr/requirements/new">
                  <Plus className="h-4 w-4" /> New requirement
                </Link>
              </Button>
            )}
            {canExport && (
              <Button
                type="button"
                variant="outline"
                onClick={handleExport}
                className="gap-2 rounded-[10px] border-[#e2e0eb] bg-white font-semibold text-[#33354b]"
              >
                <Download className="h-4 w-4" /> Export register
              </Button>
            )}
          </div>
        )}
      </section>

      {/* Figures, overlapping the banner */}
      <section className="relative mx-1.5 -mt-[18px] mb-[15px] grid grid-cols-2 gap-[7px] sm:mx-[18px] sm:-mt-6 sm:mb-5 sm:gap-3 md:grid-cols-3 xl:grid-cols-6">
        {metrics.map(metric => (
          <article
            key={metric.label}
            className="flex min-w-0 items-center gap-[7px] rounded-2xl border border-[#e9e6f1] bg-white p-2.5 shadow-[0_5px_15px_rgba(53,48,99,0.03)] sm:gap-3 sm:p-3.5"
          >
            <span
              className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-[10px] sm:h-[39px] sm:w-[39px] sm:rounded-xl"
              style={{ background: metric.tint, color: metric.ink }}
            >
              <metric.icon className="h-4 w-4 sm:h-5 sm:w-5" />
            </span>
            <div className="min-w-0">
              <small className="block text-[11px] leading-tight text-[#68718a]">{metric.label}</small>
              <strong className="block text-xl font-bold leading-[1.2] tabular-nums sm:text-[25px]" style={{ color: metric.ink }}>
                {metric.value}
              </strong>
            </div>
          </article>
        ))}
      </section>

      {/* Analytics */}
      <section className="mb-4 grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-[1.1fr_1fr_1fr]">
        <article className="min-w-0 rounded-[17px] border border-[#e5e3ef] bg-white px-5 py-[17px]">
          <h3 className="text-sm font-bold text-[#24283f]">Manpower fulfilment</h3>
          <small className="block text-xs text-[#68718a]">Joined against required positions</small>
          <div className="mt-2.5 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
            <strong className="text-[28px] font-bold leading-none tabular-nums text-[#24283f]">
              {fulfilled === null ? '—' : `${fulfilled}%`}
            </strong>
            <span className="text-xs text-[#68718a]">
              {totals.joined} of {totals.requested} joined
            </span>
          </div>
          <div className="my-2.5 h-2 overflow-hidden rounded-full bg-[#eeebf5]">
            <span className="block h-full rounded-full bg-[#20a98b]" style={{ width: `${Math.min(100, fulfilled || 0)}%` }} />
          </div>
        </article>

        <article className="min-w-0 rounded-[17px] border border-[#e5e3ef] bg-white px-5 py-[17px]">
          <h3 className="text-sm font-bold text-[#24283f]">SLA health</h3>
          <small className="block text-xs text-[#68718a]">Requirement deadline monitoring</small>
          <div className="mt-2.5 flex items-center justify-between gap-2">
            <Pill tone={TONE.green}>On track</Pill>
            <b className="tabular-nums text-[#24283f]">{insight.onTrack}</b>
          </div>
          <div className="mt-2 flex items-center justify-between gap-2">
            <Pill tone={TONE.red}>Overdue</Pill>
            <b className="tabular-nums text-[#24283f]">{insight.counts.overdue}</b>
          </div>
        </article>

        <article className="min-w-0 rounded-[17px] border border-[#e5e3ef] bg-white px-5 py-[17px] md:col-span-2 xl:col-span-1">
          <h3 className="text-sm font-bold text-[#24283f]">Recruitment focus</h3>
          <small className="block text-xs text-[#68718a]">Requirements needing attention</small>
          <div className="mt-2.5 flex items-center justify-between gap-2 text-[13px] text-[#4b5068]">
            <span>Critical priority</span>
            <b className="tabular-nums" style={{ color: '#b33d60' }}>
              {insight.counts.critical}
            </b>
          </div>
          <div className="mt-2 flex items-center justify-between gap-2 text-[13px] text-[#4b5068]">
            <span>Open positions</span>
            <b className="tabular-nums" style={{ color: '#7046ce' }}>
              {insight.openPositions}
            </b>
          </div>
        </article>
      </section>

      {/* The register */}
      <section className="overflow-hidden rounded-[17px] border border-[#e5e3ef] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-3.5 sm:px-5 sm:py-[17px]">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[17px] font-bold text-[#24283f]">Manpower requirements</h2>
              <Pill tone={TONE.purple}>
                {filtered.length} {filtered.length === 1 ? 'requirement' : 'requirements'}
              </Pill>
            </div>
            <small className="block text-xs text-[#68718a]">Monitor recruitment progress across departments and projects</small>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9 gap-1.5 rounded-[10px] border-[#e2e0eb] bg-white font-semibold text-[#33354b]"
            disabled={!filtersOn}
            onClick={resetFilters}
          >
            <RotateCcw className="h-3.5 w-3.5" /> Reset filters
          </Button>
        </div>

        <div className="flex flex-wrap gap-1.5 px-3.5 pb-3.5 sm:px-5" role="group" aria-label="Which requirements">
          {TABS.map(entry => (
            <button
              key={entry.key}
              type="button"
              aria-pressed={tab === entry.key}
              onClick={() => setTab(entry.key)}
              className={cn(
                'rounded-[10px] px-3 py-[7px] text-xs font-semibold transition-colors',
                tab === entry.key ? 'bg-[#eee7ff] text-[#6944bd]' : 'bg-white text-[#67718a] hover:bg-[#f5f3fb]',
              )}
            >
              {entry.label} · <span className="tabular-nums">{insight.counts[entry.key]}</span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap gap-2 px-3.5 pb-4 sm:px-5">
          <div className="relative min-w-full flex-[1.65] sm:min-w-[200px]">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#68718a]" />
            <Input
              value={search}
              onChange={event => setSearch(event.target.value)}
              placeholder="Search ID, designation, location…"
              aria-label="Search requirements"
              className="h-10 rounded-[9px] border-[#e2e3ee] bg-[#fafbfe] pl-8 text-[#424961]"
            />
          </div>

          <Select value={departmentId} onValueChange={setDepartmentId}>
            <SelectTrigger aria-label="Department" className={FILTER_TRIGGER}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="max-h-64">
              <SelectItem value="all">All departments</SelectItem>
              {departments.map(department => (
                <SelectItem key={department.id} value={department.id}>
                  {department.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={projectId} onValueChange={setProjectId}>
            <SelectTrigger aria-label="Project" className={FILTER_TRIGGER}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="max-h-64">
              <SelectItem value="all">All projects</SelectItem>
              {projects.map(project => (
                <SelectItem key={project.id} value={project.id}>
                  {project.projectName}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger aria-label="Status" className={FILTER_TRIGGER}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="max-h-64">
              <SelectItem value="all">All statuses</SelectItem>
              {Object.keys(STATUS_GROUPS).map(group => (
                <SelectItem key={group} value={group}>
                  {group}
                </SelectItem>
              ))}
              {REQUIREMENT_STATUSES.map(status => (
                <SelectItem key={status} value={status}>
                  {status.replace(/_/g, ' ').toLowerCase()}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={priority} onValueChange={setPriority}>
            <SelectTrigger aria-label="Priority" className={FILTER_TRIGGER}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All priorities</SelectItem>
              {REQUIREMENT_PRIORITIES.map(value => (
                <SelectItem key={value} value={value}>
                  {value}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={requirementType} onValueChange={setRequirementType}>
            <SelectTrigger aria-label="Requirement type" className={FILTER_TRIGGER}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All types</SelectItem>
              {REQUIREMENT_TYPES.map(value => (
                <SelectItem key={value} value={value}>
                  {value}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={recruiterId} onValueChange={setRecruiterId}>
            <SelectTrigger aria-label="Recruiter" className={FILTER_TRIGGER}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="max-h-64">
              <SelectItem value="all">All recruiters</SelectItem>
              {recruiters.map(recruiter => (
                <SelectItem key={recruiter.id} value={recruiter.id}>
                  {recruiter.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="p-3 sm:p-0">
          <HrDataList
            frameless
            rows={shown}
            columns={columns}
            cardHref={row => `/hr/requirements/${row.id}`}
            rowClassName={row => (shownSla(row) === 'Overdue' ? 'bg-rose-50/40' : undefined)}
            empty={
              <div className="sm:px-5 sm:pb-5">
                <HrEmptyState
                  icon={ClipboardList}
                  title="No requirements match these filters"
                  description="Adjust the filters, or raise a new manpower requirement."
                  action={
                    canAdd ? (
                      <Button asChild size="sm" className="gap-2 bg-[#7046ce] hover:bg-[#6239c4]">
                        <Link href="/hr/requirements/new">
                          <Plus className="h-4 w-4" /> New requirement
                        </Link>
                      </Button>
                    ) : undefined
                  }
                />
              </div>
            }
          />
        </div>

        <div className="border-t border-[#edf0f5] px-3.5 py-[13px] text-xs text-[#727b8c] sm:px-5">
          Showing {shown.length} of {decorated.length} {decorated.length === 1 ? 'requirement' : 'requirements'}
        </div>
      </section>
    </div>
  );
}
