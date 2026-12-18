'use client';

import { useMemo, useState, type CSSProperties } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  BadgeCheck,
  Briefcase,
  CalendarCheck,
  ClipboardCheck,
  ClipboardList,
  Clock,
  FileSignature,
  ListChecks,
  Pause,
  Play,
  Plus,
  RotateCcw,
  ThumbsDown,
  TrendingUp,
  UserPlus,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  HR_COLLECTIONS,
  PENDING_APPROVAL_STATUSES,
  averageTimeToHire,
  dayDifference,
  evaluateRequirementSla,
  hrStatusLabel,
  isOpenRequirementStatus,
  isRecruitingStatus,
  summarizeHiringFunnel,
  summarizeRequirementAgeing,
  summarizeRequirementFill,
  type CandidateApplication,
  type HrOffer,
  type HrRequirement,
  type JoiningRecord,
} from '@/lib/hr-requirement';
import { cn } from '@/lib/utils';
import { HrBarList, HrDataList, HrFunnel, HrLoader, type HrListColumn } from './hr-ui';
import { useHrCollection, useHrConfig, useHrPermissions } from './use-hr-config';
import { PageHeader } from '@/components/shared/page-header';

/**
 * The HR dashboard of spec section 3, which exists to answer one question: how many people do we
 * need, where, and what is stopping us from hiring them? Laid out from the user's "SEL HR Dashboard"
 * design: a banner with the transmission-tower picture, the filters across its foot, twelve figure
 * tiles, the pipeline, fulfilment and action centre, the latest requirements, then the analytics.
 *
 * Every figure here is derived from the collections rather than read from a stored aggregate, so the
 * dashboard cannot drift from the register. That costs a full read of the organisation's
 * requirements and applications, which for a requisition volume measured in hundreds a year is the
 * right trade: a KPI that is occasionally wrong is worse than one that takes another moment.
 */

const PURPLE = '#7046ce';

const ART_CSS = `
.sel-hrd-cloud{animation:sel-hrd-drift 12s ease-in-out infinite alternate}
.sel-hrd-pulse{stroke-dasharray:4 160;animation:sel-hrd-flow 5s linear infinite}
.sel-hrd-paused .sel-hrd-cloud,.sel-hrd-paused .sel-hrd-pulse{animation-play-state:paused}
@keyframes sel-hrd-drift{to{transform:translateX(28px)}}
@keyframes sel-hrd-flow{to{stroke-dashoffset:-328}}
@media (prefers-reduced-motion:reduce){.sel-hrd-cloud,.sel-hrd-pulse{animation:none!important}.sel-hrd-toggle{display:none!important}}
`;

/** The banner's picture: a skyline, two towers and an energy pulse on the lines (from the design). */
function DashboardArt() {
  // Fades in from the left so the picture never sits behind the heading.
  const mask: CSSProperties = {
    maskImage: 'linear-gradient(90deg,transparent,#000 26%)',
    WebkitMaskImage: 'linear-gradient(90deg,transparent,#000 26%)',
  };
  return (
    <svg
      viewBox="0 0 650 235"
      preserveAspectRatio="xMaxYMax slice"
      aria-hidden="true"
      className="pointer-events-none absolute bottom-0 right-0 -z-10 h-[105px] w-full sm:h-full sm:w-[57%]"
      style={mask}
    >
      <defs>
        <g id="sel-hrd-tower" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
          <path d="M-35 160L0 0 35 160M-27 124H27L-18 87H18L-27 124M-18 87L10 49H-10L18 87M-10 49L0 0 10 49M-5 23L-32 35H32L5 23M-11 53L-43 66H43L11 53" />
        </g>
      </defs>
      <circle cx="503" cy="65" r="60" fill="#fff3cc" opacity=".6" />
      <circle cx="503" cy="65" r="39" fill="#fff2b5" />
      <g className="sel-hrd-cloud" fill="white" opacity=".75">
        <path d="M170 45q0-15 20-15 12-22 30-2 27-5 30 17zM530 91q5-17 25-13 13-22 30-3 24-4 27 16z" />
      </g>
      <path d="M0 161Q150 75 310 150T650 110V235H0Z" fill="#c4b5e5" />
      <g fill="#a39bd0">
        <path d="M180 170v-65h32v65m8 0V90h30v80m12 0v-49h38v49m230 0v-55h30v55m8 0V96h33v74m9 0v-43h40v43" />
      </g>
      <path d="M0 192Q170 120 350 180T650 146V235H0Z" fill="#9994ce" />
      <use href="#sel-hrd-tower" transform="translate(350 30)" color="#655c9a" />
      <use href="#sel-hrd-tower" transform="translate(550 85) scale(.66)" color="#655c9a" />
      <g fill="none" stroke="#7770ae" strokeWidth="1.8">
        <path d="M0 55Q180 140 318 65Q420 150 529 108Q590 145 650 110M0 90Q180 180 307 96Q420 185 522 129Q590 167 650 132" />
        <path className="sel-hrd-pulse" d="M0 55Q180 140 318 65Q420 150 529 108Q590 145 650 110" stroke="#fff8c9" strokeWidth="3" />
      </g>
      <path d="M0 225Q160 165 310 211T650 187V235H0Z" fill="#7775b5" />
    </svg>
  );
}

interface Metric {
  label: string;
  value: number;
  icon: LucideIcon;
  ink: string;
  tint: string;
  href?: string;
}

/** One figure tile: a tinted icon, the label, the number, and a short accent bar along the foot. */
function MetricTile({ metric }: { metric: Metric }) {
  const body = (
    <>
      <span className="grid h-[31px] w-[31px] place-items-center rounded-[10px]" style={{ background: metric.tint, color: metric.ink }}>
        <metric.icon className="h-[18px] w-[18px]" />
      </span>
      <small className="text-[11px] leading-tight text-[#666d84]">{metric.label}</small>
      <strong className="text-[25px] font-bold leading-[1.1] tabular-nums" style={{ color: metric.ink }}>
        {metric.value}
      </strong>
      <span className="absolute bottom-0 left-3.5 h-[3px] w-[35%] rounded-[3px] opacity-50" style={{ background: metric.ink }} aria-hidden="true" />
    </>
  );
  const className =
    'relative flex min-h-[94px] min-w-0 flex-col items-start gap-[5px] overflow-hidden rounded-[15px] border border-[#e8e6ef] bg-white px-3.5 py-[13px] text-left sm:min-h-[108px]';
  return metric.href ? (
    <Link href={metric.href} className={cn(className, 'transition-shadow hover:shadow-md focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-[#a99af1]')}>
      {body}
    </Link>
  ) : (
    <div className={className}>{body}</div>
  );
}

function Panel({ title, sub, actions, children, className }: { title: string; sub?: string; actions?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn('min-w-0 rounded-[17px] border border-[#e7e5f0] bg-white p-[18px]', className)}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-[17px] font-bold tracking-[-0.3px] text-[#252943]">{title}</h2>
          {sub && <p className="mb-[15px] mt-0.5 text-xs text-[#70758a]">{sub}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

export default function HrDashboard() {
  const { departments, projects, settings, loading: configLoading } = useHrConfig();
  const permissions = useHrPermissions();
  const { rows: requirements, loading } = useHrCollection<HrRequirement>(HR_COLLECTIONS.requirements);
  const { rows: applications } = useHrCollection<CandidateApplication>(HR_COLLECTIONS.applications);
  const { rows: offers } = useHrCollection<HrOffer>(HR_COLLECTIONS.offers);
  const { rows: joinings } = useHrCollection<JoiningRecord>(HR_COLLECTIONS.joiningRecords);

  const [departmentId, setDepartmentId] = useState('all');
  const [projectId, setProjectId] = useState('all');
  const [paused, setPaused] = useState(false);

  const scopedRequirements = useMemo(
    () =>
      requirements
        .filter(row => (departmentId === 'all' ? true : row.departmentId === departmentId))
        .filter(row => (projectId === 'all' ? true : row.projectId === projectId)),
    [requirements, departmentId, projectId],
  );

  const requirementIds = useMemo(() => new Set(scopedRequirements.map(row => row.id)), [scopedRequirements]);

  const scoped = useMemo(
    () => ({
      applications: applications.filter(row => requirementIds.has(row.requirementId)),
      offers: offers.filter(row => requirementIds.has(row.requirementId)),
      joinings: joinings.filter(row => requirementIds.has(row.requirementId)),
    }),
    [applications, offers, joinings, requirementIds],
  );

  const stats = useMemo(() => {
    const open = scopedRequirements.filter(row => isOpenRequirementStatus(row.status));

    const fills = open.map(requirement =>
      summarizeRequirementFill({
        requestedQuantity: requirement.requestedQuantity,
        joinedCount: requirement.joinedCount,
        offerAcceptedCount: requirement.offerAcceptedCount,
        offeredCount: requirement.offeredCount,
        inPipelineCount: requirement.applicationCount,
        cancelledPositions: requirement.cancelledPositions,
      }),
    );

    const slaStates = open.map(requirement =>
      evaluateRequirementSla({
        startedAt: requirement.slaStartedAt?.toDate?.() || null,
        targetDays: requirement.slaTargetDays || settings.sla.targets[requirement.priority] || settings.sla.targets.Normal,
        heldDays: requirement.slaHeldDays,
        pauseOnHold: settings.sla.pauseOnHold,
      }),
    );

    const monthStart = new Date();
    monthStart.setDate(1);
    const monthEnd = new Date(monthStart);
    monthEnd.setMonth(monthEnd.getMonth() + 1);
    const inThisMonth = (value: string | undefined) => {
      if (!value) return false;
      const date = new Date(value);
      return date >= monthStart && date < monthEnd;
    };

    return {
      openRequirements: open.length,
      positionsRequired: fills.reduce((sum, fill) => sum + fill.effectiveRequired, 0),
      positionsFilled: fills.reduce((sum, fill) => sum + fill.joined, 0),
      balancePositions: fills.reduce((sum, fill) => sum + fill.balance, 0),
      critical: open.filter(row => row.priority === 'Critical').length,
      pendingApproval: scopedRequirements.filter(row => PENDING_APPROVAL_STATUSES.includes(row.status)).length,
      recruitingNow: scopedRequirements.filter(row => isRecruitingStatus(row.status)).length,
      offersReleased: scoped.offers.filter(row => ['SENT', 'VIEWED'].includes(row.status)).length,
      joiningAwaited: scoped.joinings.filter(row =>
        ['CONFIRMED', 'CONFIRMATION_PENDING', 'DOCUMENTS_PENDING', 'POSTPONED'].includes(row.status),
      ).length,
      overSla: slaStates.filter(state => state.state === 'Overdue').length,
      joiningThisMonth: scoped.joinings.filter(row => inThisMonth(row.revisedJoiningDate || row.plannedJoiningDate)).length,
      offerRejections: scoped.offers.filter(row => row.status === 'REJECTED').length,
      onHold: scopedRequirements.filter(row => row.status === 'ON_HOLD').length,
      unassigned: open.filter(row => !row.primaryRecruiterId).length,
    };
  }, [scopedRequirements, scoped, settings]);

  const funnel = useMemo(() => summarizeHiringFunnel(scoped.applications), [scoped.applications]);

  const timeToHire = useMemo(
    () =>
      averageTimeToHire(
        scoped.joinings
          .filter(row => row.status === 'JOINED')
          .map(row => {
            const requirement = scopedRequirements.find(entry => entry.id === row.requirementId);
            return {
              approvedAt: requirement?.approvedAt?.toDate?.() || null,
              joinedAt: row.actualJoiningDate || null,
            };
          }),
      ),
    [scoped.joinings, scopedRequirements],
  );

  const byDepartment = useMemo(() => {
    const map = new Map<string, number>();
    for (const requirement of scopedRequirements) {
      if (!isOpenRequirementStatus(requirement.status)) continue;
      const fill = summarizeRequirementFill({
        requestedQuantity: requirement.requestedQuantity,
        joinedCount: requirement.joinedCount,
        cancelledPositions: requirement.cancelledPositions,
      });
      const name = requirement.departmentName || 'Unassigned';
      map.set(name, (map.get(name) || 0) + fill.balance);
    }
    return Array.from(map, ([label, value]) => ({ label, value }))
      .filter(row => row.value > 0)
      .sort((a, b) => b.value - a.value)
      .slice(0, 8);
  }, [scopedRequirements]);

  const byProject = useMemo(() => {
    const map = new Map<string, number>();
    for (const requirement of scopedRequirements) {
      if (!isOpenRequirementStatus(requirement.status) || !requirement.projectName) continue;
      const fill = summarizeRequirementFill({
        requestedQuantity: requirement.requestedQuantity,
        joinedCount: requirement.joinedCount,
        cancelledPositions: requirement.cancelledPositions,
      });
      map.set(requirement.projectName, (map.get(requirement.projectName) || 0) + fill.balance);
    }
    return Array.from(map, ([label, value]) => ({ label, value }))
      .filter(row => row.value > 0)
      .sort((a, b) => b.value - a.value)
      .slice(0, 8);
  }, [scopedRequirements]);

  const ageing = useMemo(
    () =>
      summarizeRequirementAgeing(
        scopedRequirements
          .filter(row => isOpenRequirementStatus(row.status))
          .map(row => {
            const created = row.createdAt?.toDate?.();
            const fill = summarizeRequirementFill({
              requestedQuantity: row.requestedQuantity,
              joinedCount: row.joinedCount,
              cancelledPositions: row.cancelledPositions,
            });
            return {
              ageDays: created ? Math.max(0, dayDifference(created, new Date())) : 0,
              balance: fill.balance,
            };
          }),
      ),
    [scopedRequirements],
  );

  const recruiterWorkload = useMemo(() => {
    const map = new Map<string, number>();
    for (const requirement of scopedRequirements) {
      if (!isRecruitingStatus(requirement.status)) continue;
      const name = requirement.primaryRecruiterName || 'Unassigned';
      map.set(name, (map.get(name) || 0) + 1);
    }
    return Array.from(map, ([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
  }, [scopedRequirements]);

  // The latest open requirements: a short view; the register holds the rest.
  const latest = useMemo(
    () =>
      scopedRequirements
        .filter(row => isOpenRequirementStatus(row.status))
        .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0))
        .slice(0, 6),
    [scopedRequirements],
  );

  if (loading || configLoading) return <HrLoader label="Loading the HR dashboard…" />;

  const canAdd = permissions.can('Add', 'Requirements');
  const departmentName = departmentId === 'all' ? 'All departments' : departments.find(row => row.id === departmentId)?.name || 'Department';
  const projectName = projectId === 'all' ? 'All projects' : projects.find(row => row.id === projectId)?.projectName || 'Project';

  const metrics: Metric[] = [
    { label: 'Open requirements', value: stats.openRequirements, icon: ClipboardList, ink: '#3977c5', tint: '#e5efff', href: '/hr/requirements' },
    { label: 'Positions required', value: stats.positionsRequired, icon: Briefcase, ink: '#7451c6', tint: '#eee7ff' },
    { label: 'Positions filled', value: stats.positionsFilled, icon: BadgeCheck, ink: '#12856d', tint: '#def6ec' },
    { label: 'Balance positions', value: stats.balancePositions, icon: Users, ink: '#a66d19', tint: '#fff0d8' },
    { label: 'Critical requirements', value: stats.critical, icon: AlertTriangle, ink: '#bd4669', tint: '#ffe6ee', href: '/hr/requirements' },
    { label: 'Pending approval', value: stats.pendingApproval, icon: ClipboardCheck, ink: '#b76b27', tint: '#ffead9', href: '/hr/approvals' },
    { label: 'Recruitment in progress', value: stats.recruitingNow, icon: TrendingUp, ink: '#7852bf', tint: '#f0e8ff', href: '/hr/pipeline' },
    { label: 'Offers released', value: stats.offersReleased, icon: FileSignature, ink: '#13867d', tint: '#dff6f3', href: '/hr/offers' },
    { label: 'Joining awaited', value: stats.joiningAwaited, icon: UserPlus, ink: '#2688a7', tint: '#e1f5fc', href: '/hr/joining' },
    { label: 'Requirements over SLA', value: stats.overSla, icon: Clock, ink: '#c24c75', tint: '#ffe8ef', href: '/hr/reports/sla' },
    { label: 'Joining this month', value: stats.joiningThisMonth, icon: CalendarCheck, ink: '#16856b', tint: '#dff6ec', href: '/hr/joining' },
    { label: 'Offer rejections', value: stats.offerRejections, icon: ThumbsDown, ink: '#67728a', tint: '#eef1f6', href: '/hr/offers' },
  ];

  const pipeline = [
    { label: 'Pending approval', value: stats.pendingApproval, ink: '#ae762d' },
    { label: 'Recruiting', value: stats.recruitingNow, ink: '#7852bf' },
    { label: 'Offers released', value: stats.offersReleased, ink: '#3977c5' },
    { label: 'Joining awaited', value: stats.joiningAwaited, ink: '#2688a7' },
    { label: 'Positions filled', value: stats.positionsFilled, ink: '#12856d' },
  ];
  const pipelineMax = Math.max(1, ...pipeline.map(stage => stage.value));

  const fulfilled = stats.positionsRequired ? Math.round((stats.positionsFilled / stats.positionsRequired) * 100) : null;

  const actionItems = [
    { label: 'Critical requirements', value: stats.critical, icon: AlertTriangle, ink: '#bd4669', tint: '#ffe6ee', href: '/hr/requirements' },
    { label: 'Pending approval', value: stats.pendingApproval, icon: ClipboardCheck, ink: '#b76b27', tint: '#ffead9', href: '/hr/approvals' },
    { label: 'Requirements over SLA', value: stats.overSla, icon: Clock, ink: '#c24c75', tint: '#ffe8ef', href: '/hr/reports/sla' },
    { label: 'Joining awaited', value: stats.joiningAwaited, icon: UserPlus, ink: '#2688a7', tint: '#e1f5fc', href: '/hr/pre-joining' },
    { label: 'Approved, no recruiter', value: stats.unassigned, icon: Users, ink: '#a66d19', tint: '#fff0d8', href: '/hr/requirements' },
  ];

  const latestColumns: Array<HrListColumn<HrRequirement>> = [
    {
      header: 'Position',
      mobile: 'title',
      cell: row => (
        <div className="min-w-0">
          <Link href={`/hr/requirements/${row.id}`} className="block truncate font-semibold text-[#252943] hover:text-[#7046ce] hover:underline">
            {row.designation || 'Requirement'}
          </Link>
          <span className="block truncate text-[11.5px] text-[#666d84]">{row.requirementNumber}</span>
        </div>
      ),
    },
    { header: 'Department', cell: row => row.departmentName || '—' },
    { header: 'Project', className: 'hidden md:table-cell', cell: row => row.projectName || '—' },
    { header: 'Required', align: 'right', cell: row => <span className="tabular-nums">{row.requestedQuantity}</span> },
    {
      header: 'Status',
      mobile: 'aside',
      cell: row => (
        <span className="inline-block whitespace-nowrap rounded-full bg-[#f0e8ff] px-[9px] py-[3px] text-[11px] font-semibold text-[#6945b0]">{hrStatusLabel(row.status)}</span>
      ),
    },
  ];

  return (
    <div className="keep-light">
      <PageHeader title="HR Dashboard" />

      {/* Banner */}
      <section
        className={cn('relative isolate overflow-hidden rounded-[22px] px-4 pb-[100px] pt-[18px] sm:px-[30px] sm:pb-[58px] sm:pt-[26px]', paused && 'sel-hrd-paused')}
        style={{ background: 'linear-gradient(105deg,#e9e0ff 15%,#f5e0ed 62%,#ffdfb8)' }}
      >
        <style>{ART_CSS}</style>
        <DashboardArt />
        <div className="text-[11px] font-bold tracking-[1.7px] text-[#6945b0]">PEOPLE &amp; CULTURE · RECRUITMENT</div>
        <h1 className="my-1 text-[27px] font-bold tracking-[-1.4px] text-[#252943] sm:text-[34px]">HR Dashboard</h1>
        <p className="text-[#59536e]">Plan your workforce. Track hiring. Build stronger teams.</p>
        <div className="mt-[18px] flex flex-wrap gap-2">
          {canAdd && (
            <Button asChild className="gap-2" style={{ background: PURPLE }}>
              <Link href="/hr/requirements/new">
                <Plus className="h-4 w-4" /> New requirement
              </Link>
            </Button>
          )}
          <Button asChild variant="outline" className="gap-2 bg-white">
            <Link href="/hr/tasks">
              <ListChecks className="h-4 w-4" /> My HR tasks
            </Link>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="sel-hrd-toggle bg-white"
            aria-pressed={paused}
            aria-label={paused ? 'Play the animation' : 'Pause the animation'}
            onClick={() => setPaused(value => !value)}
          >
            {paused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
          </Button>
        </div>
      </section>

      {/* Filters, across the banner's foot */}
      <section className="relative mx-2 -mt-[25px] mb-3 flex flex-wrap items-end gap-2 rounded-[15px] border border-[#e9e7f2] bg-white px-[17px] py-[13px] shadow-[0_5px_20px_rgba(62,50,104,0.05)] sm:mx-5 sm:-mt-[29px] sm:mb-[18px] sm:gap-[15px]">
        <label className="min-w-[40%] flex-1 text-[11px] font-semibold tracking-wide text-[#626780]">
          DEPARTMENT
          <Select value={departmentId} onValueChange={setDepartmentId}>
            <SelectTrigger className="mt-[5px] bg-[#fafafe] text-left text-sm font-normal tracking-normal [&>span]:truncate">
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
        </label>
        <label className="min-w-[40%] flex-1 text-[11px] font-semibold tracking-wide text-[#626780]">
          PROJECT
          <Select value={projectId} onValueChange={setProjectId}>
            <SelectTrigger className="mt-[5px] bg-[#fafafe] text-left text-sm font-normal tracking-normal [&>span]:truncate">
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
        </label>
        <Button
          type="button"
          variant="outline"
          className="gap-1.5"
          disabled={departmentId === 'all' && projectId === 'all'}
          onClick={() => {
            setDepartmentId('all');
            setProjectId('all');
          }}
        >
          <RotateCcw className="h-3.5 w-3.5" /> Reset filters
        </Button>
      </section>

      {/* Overview */}
      <div className="mb-2.5 mt-5 flex items-center justify-between gap-2.5">
        <h2 className="text-[17px] font-bold tracking-[-0.3px] text-[#252943]">Recruitment overview</h2>
        <small className="text-right text-xs text-[#666d84]">
          {departmentName} · {projectName}
        </small>
      </div>
      <section className="grid grid-cols-2 gap-[11px] sm:grid-cols-4 xl:grid-cols-6">
        {metrics.map(metric => (
          <MetricTile key={metric.label} metric={metric} />
        ))}
      </section>

      <div className="mt-[18px] grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-[1.2fr_1fr_0.9fr]">
        <Panel title="Recruitment pipeline" sub="Requirements across the hiring stages">
          <div className="space-y-[13px]">
            {pipeline.map(stage => (
              <div key={stage.label} className="grid grid-cols-[115px_1fr_28px] items-center gap-2.5 text-xs">
                <span className="truncate text-[#4b5068]">{stage.label}</span>
                <div className="h-2.5 overflow-hidden rounded-lg bg-[#f0edf7]">
                  <span className="block h-full rounded-lg" style={{ width: `${(stage.value / pipelineMax) * 100}%`, background: stage.ink }} />
                </div>
                <b className="text-right tabular-nums">{stage.value}</b>
              </div>
            ))}
          </div>
          <small className="mt-3 block text-xs text-[#666d84]">Counts follow the filters above.</small>
        </Panel>

        <Panel title="Manpower fulfilment" sub="Positions filled against those required">
          <div
            className="mx-auto my-[15px] grid h-[126px] w-[126px] place-items-center rounded-full"
            style={{ background: fulfilled === null ? '#eeebf5' : `conic-gradient(#169579 ${fulfilled}%, #eeebf5 ${fulfilled}%)` }}
          >
            <div className="grid h-[100px] w-[100px] place-content-center rounded-full bg-white text-center">
              <b className="text-[28px] leading-[1.1] text-[#252943]">{fulfilled === null ? '—' : `${fulfilled}%`}</b>
              <small className="text-xs text-[#666d84]">{fulfilled === null ? 'No positions' : 'Fulfilled'}</small>
            </div>
          </div>
          <div className="flex justify-center gap-[15px] text-xs text-[#697087]">
            <span className="inline-flex items-center gap-1.5">
              <i className="inline-block h-2 w-2 rounded-full bg-[#169579]" /> Filled <b className="text-[#252943]">{stats.positionsFilled}</b>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <i className="inline-block h-2 w-2 rounded-full bg-[#d7d1e9]" /> Balance <b className="text-[#252943]">{stats.balancePositions}</b>
            </span>
          </div>
        </Panel>

        <Panel title="Action centre" sub="Items needing your attention" className="md:col-span-2 xl:col-span-1">
          <div>
            {actionItems.map(item => (
              <Link
                key={item.label}
                href={item.href}
                className="flex items-center gap-[11px] border-b border-[#efedf5] py-[11px] last:border-0 hover:bg-[#faf8ff]"
              >
                <span className="grid h-[35px] w-[35px] shrink-0 place-items-center rounded-[11px]" style={{ background: item.tint, color: item.ink }}>
                  <item.icon className="h-[18px] w-[18px]" />
                </span>
                <div className="min-w-0">
                  <b className="block truncate text-[13px] text-[#252943]">{item.label}</b>
                  <small className="text-xs text-[#666d84]">{item.value ? 'Needs attention' : 'No items'}</small>
                </div>
                <strong className="ml-auto tabular-nums" style={{ color: item.ink }}>
                  {item.value}
                </strong>
              </Link>
            ))}
          </div>
        </Panel>
      </div>

      {/* The latest requirements */}
      <Panel
        className="mt-[18px]"
        title="Manpower requirements"
        sub={`${stats.openRequirements} open requirement${stats.openRequirements === 1 ? '' : 's'}${latest.length ? ` · the latest ${latest.length}` : ''}`}
        actions={
          <div className="flex flex-wrap gap-2">
            {latest.length > 0 && (
              <Button asChild size="sm" variant="outline">
                <Link href="/hr/requirements">Open the register</Link>
              </Button>
            )}
            <Button asChild size="sm" variant="outline">
              <Link href="/hr/manpower/planning">Manpower planning</Link>
            </Button>
          </div>
        }
      >
        {latest.length === 0 ? (
          <div className="rounded-[13px] border border-dashed border-[#e0d9ef] px-3 py-[30px] text-center" style={{ background: 'linear-gradient(110deg,#faf8ff,#f4fbfa)' }}>
            <svg viewBox="0 0 100 74" fill="none" className="mx-auto h-[74px] w-[100px]" aria-hidden="true">
              <rect x="24" y="9" width="48" height="58" rx="7" fill="#e8e0fa" stroke="#b9a7e9" />
              <rect x="37" y="4" width="22" height="12" rx="4" fill="#9b85d9" />
              <path d="M35 27h26M35 37h26M35 47h16" stroke="#937fc7" strokeWidth="3" strokeLinecap="round" />
              <circle cx="75" cy="56" r="13" fill="#ccefe4" />
              <path d="M75 50v12m-6-6h12" stroke="#19866c" strokeWidth="2" strokeLinecap="round" />
            </svg>
            <h3 className="mt-2 text-[17px] font-bold text-[#252943]">No open requirements</h3>
            <p className="text-sm text-[#59536e]">Raise the first manpower requirement or set up the manpower plan.</p>
            <div className="mt-[18px] flex flex-wrap justify-center gap-2">
              {canAdd && (
                <Button asChild className="gap-2" style={{ background: PURPLE }}>
                  <Link href="/hr/requirements/new">
                    <Plus className="h-4 w-4" /> New requirement
                  </Link>
                </Button>
              )}
              <Button asChild variant="outline">
                <Link href="/hr/manpower/planning">Manpower planning</Link>
              </Button>
            </div>
          </div>
        ) : (
          <HrDataList frameless rows={latest} columns={latestColumns} />
        )}
      </Panel>

      {/* Analytics */}
      {scopedRequirements.length > 0 && (
        <>
          <div className="mb-2.5 mt-6 flex items-center justify-between gap-2.5">
            <h2 className="text-[17px] font-bold tracking-[-0.3px] text-[#252943]">Hiring analytics</h2>
          </div>
          <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
            <Panel title="Hiring funnel" sub="Conversion at each stage">
              {funnel.total === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">No candidates in the pipeline yet.</p>
              ) : (
                <>
                  <HrFunnel stages={funnel.stages} />
                  <div className="mt-3 grid grid-cols-3 gap-3 border-t border-slate-100 pt-3">
                    <div>
                      <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Offer acceptance</p>
                      <p className="text-sm font-semibold text-slate-800">{funnel.offerAcceptanceRate}%</p>
                    </div>
                    <div>
                      <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Joining conversion</p>
                      <p className="text-sm font-semibold text-slate-800">{funnel.joiningConversionRate}%</p>
                    </div>
                    <div>
                      <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Avg time to hire</p>
                      <p className="text-sm font-semibold text-slate-800">{timeToHire ? `${timeToHire}d` : '—'}</p>
                    </div>
                  </div>
                </>
              )}
            </Panel>

            <Panel title="Requirement ageing" sub="Open positions by how long they have waited">
              <HrBarList
                rows={ageing.map(row => ({
                  label: `${row.bucket} days`,
                  value: row.positions,
                  hint: `${row.requirements} ${row.requirements === 1 ? 'requirement' : 'requirements'}`,
                }))}
                tone="amber"
                valueLabel={value => `${value} positions`}
                emptyLabel="No open positions."
              />
            </Panel>

            <Panel title="Balance positions by department" sub="Where the shortage sits">
              <HrBarList rows={byDepartment} tone="indigo" valueLabel={value => `${value} open`} />
            </Panel>

            <Panel
              title="Balance positions by project"
              sub="Project manpower control has the full breakdown"
              actions={
                <Button asChild size="sm" variant="ghost">
                  <Link href="/hr/manpower/project">Open</Link>
                </Button>
              }
            >
              <HrBarList rows={byProject} tone="emerald" valueLabel={value => `${value} open`} emptyLabel="No project requirements open." />
            </Panel>

            <Panel title="Recruiter workload" sub="Live requirements per recruiter" className="lg:col-span-2">
              <HrBarList
                rows={recruiterWorkload}
                tone="indigo"
                valueLabel={value => `${value} ${value === 1 ? 'requirement' : 'requirements'}`}
                emptyLabel="No requirements are being recruited yet."
              />
            </Panel>
          </div>
        </>
      )}
    </div>
  );
}
