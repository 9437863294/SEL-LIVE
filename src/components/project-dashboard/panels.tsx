'use client';

/**
 * What stands behind the project: guarantees, insurance, vehicles, people, orders, the site account
 * and its open risks. A card each, all of one shape (one figure, one bar, a few facts), so they are
 * read across as well as down. A module with nothing on this project, or not open to this person,
 * is one line under them instead of an empty card.
 */

import { AlertTriangle, HardHat, Landmark, ShieldCheck, ShoppingCart, Truck, Users, Wallet } from 'lucide-react';
import type { ReactNode } from 'react';

import { Amount } from '@/components/bill-tracking/bt-ui';
import { formatINRCompact } from '@/lib/bill-tracking/money';
import { dayText, pmLink } from '@/lib/project-dashboard/attention';
import { SOON_DAYS, foldLines, shown, type DashboardSections, type Line, type NextDate, type Part } from '@/lib/project-dashboard/figures';
import { cardsBeside } from '@/lib/project-dashboard/layout';
import { projectSlugCanonical } from '@/lib/project-slug';
import { cn } from '@/lib/utils';

import type { Loaded, Sections } from './api';
import { FigureCard, FixLink, QuietLines, SLICES, ShareBar, SplitBar, sliceColour, type CardBody, type Fact } from './parts';

const count = (value: number) => value.toLocaleString('en-IN');
const many = (value: number, one: string, more = `${one}s`) => `${count(value)} ${value === 1 ? one : more}`;

/** What a module has to say: a card, or why there is none. */
type Said = { card: CardBody } | { line: ReactNode; closed: boolean };

const nothing = (line: ReactNode): Said => ({ line, closed: false });
const needsOf = (part: Part<unknown>): string => (part.state === 'closed' ? part.needs : '');
const closedTo = (...parts: Part<unknown>[]): Said => ({ line: `Not open to you. It takes ${parts.map(needsOf).filter(Boolean).join(' or ')}.`, closed: true });
const leftOutOf = (part: Part<unknown>): number => (part.state === 'shown' ? part.leftOut : 0);
/** The closed ones of a card's parts, with the right each takes. */
const closedOf = (parts: Record<string, Part<unknown>>): string[] => Object.entries(parts).flatMap(([name, part]) => (part.state === 'closed' ? [`${name} (${part.needs})`] : []));

/** A fact from a part of its own: what is left out of it is said beside it, and a closed part says so. */
const factOf = <T,>(part: Part<T>, label: string, say: (figures: T) => Omit<Fact, 'label'> & { label?: string }): Fact => {
  if (part.state === 'closed') return { label, value: <Quiet>Not open</Quiet> };
  const fact = say(part.figures);
  return { label, ...fact, note: [fact.note, part.leftOut ? `${count(part.leftOut)} not open to you` : ''].filter(Boolean).join(', ') || undefined };
};

const Quiet = ({ children }: { children: ReactNode }) => <span className="font-normal text-muted-foreground">{children}</span>;

const nextFact = (label: string, next: NextDate | null): Fact => ({ label, value: next ? dayText(next.date) : <Quiet>None</Quiet>, title: next ? `${next.what}: ${many(next.days, 'day')} left` : undefined });

const byLine = (lines: readonly Line[], rest: string, value: (line: Line) => ReactNode, size: (line: Line) => number) =>
  // The rest is grey, whether it is the fourth slice or not.
  foldLines(lines, SLICES, rest).map((line, index) => ({ label: line.label, size: size(line), value: value(line), className: line.label === rest ? sliceColour(SLICES) : sliceColour(index) }));

/** How a set of dated papers stands, the worst first. */
const standing = (expired: number, soon: number, fine: string): CardBody['badge'] =>
  expired ? { tone: 'danger', text: `${count(expired)} expired` } : soon ? { tone: 'warning', text: `${count(soon)} expiring in ${SOON_DAYS} days` } : { tone: 'success', text: fine };

/* ── What each module says ───────────────────────────────────────────────────────────────────── */

function guarantees({ guarantees: bank, credits }: DashboardSections['guarantees']): Said {
  const bgs = shown(bank);
  const lcs = shown(credits);
  if (bgs && (bgs.running || bgs.requests)) {
    return {
      card: {
        icon: Landmark, leftOut: leftOutOf(bank), closed: closedOf({ 'Letters of credit': credits }),
        figure: <Amount value={bgs.running ? bgs.amount : bgs.requested} compact />, unit: bgs.running ? 'in guarantees' : 'asked for, not issued yet',
        detail: [bgs.running ? `${count(bgs.running)} running` : '', bgs.requests ? `${count(bgs.requests)} requested${bgs.running ? ` for ${formatINRCompact(bgs.requested)}` : ''}` : ''].filter(Boolean).join(', '),
        badge: bgs.running ? standing(bgs.expired, bgs.soon, 'All in force') : undefined,
        bar: <SplitBar slices={byLine(bgs.purposes, 'Other purposes', (line) => <Amount value={line.amount} compact />, (line) => line.amount)} />,
        facts: [
          { label: 'Margin blocked', value: <Amount value={bgs.margin} compact /> },
          nextFact('Next expiry', bgs.next),
          factOf(credits, 'Letters of credit', (figures) =>
            !figures.running
              ? { value: <Quiet>None</Quiet> }
              : figures.outstanding > 0
                ? { label: 'LCs to pay', value: <Amount value={figures.outstanding} compact />, note: figures.overdue ? `${count(figures.overdue)} overdue` : figures.next ? `due ${dayText(figures.next.date)}` : undefined, tone: figures.overdue ? 'danger' : undefined }
                : { value: <Amount value={figures.amount} compact />, note: `${count(figures.running)} running` }),
        ],
      },
    };
  }
  if (lcs?.running) {
    return {
      card: {
        icon: Landmark, leftOut: leftOutOf(credits), closed: closedOf({ 'Bank guarantees': bank }), href: '/letter-of-credit/register',
        figure: <Amount value={lcs.amount} compact />, unit: 'in letters of credit', detail: `${count(lcs.running)} running`,
        badge: lcs.overdue ? { tone: 'danger', text: `${count(lcs.overdue)} overdue` } : undefined,
        facts: [{ label: 'Accepted, not paid', value: <Amount value={lcs.outstanding} compact /> }, nextFact('Next payment', lcs.next), factOf(bank, 'Bank guarantees', () => ({ value: <Quiet>None</Quiet> }))],
      },
    };
  }
  if (!bgs && !lcs) return closedTo(bank, credits);
  if (bgs && lcs) return nothing('No bank guarantee or letter of credit is running for this project.');
  return nothing(bgs ? `No bank guarantee is running for this project. Letters of credit take ${needsOf(credits)}.` : `No letter of credit is running for this project. Bank guarantees take ${needsOf(bank)}.`);
}

function insurance({ policies, licences }: DashboardSections['insurance']): Said {
  const cover = shown(policies);
  const papers = shown(licences);
  const licenceFact = factOf(licences, 'Licences', (figures) =>
    figures.expired ? { value: `${count(figures.expired)} expired`, tone: 'danger' } : figures.toRenew ? { value: `${count(figures.toRenew)} to renew`, tone: 'warning', title: `${count(figures.inForce)} in force` } : figures.inForce ? { value: `${count(figures.inForce)} in force` } : { value: <Quiet>None</Quiet> });
  if (cover && (cover.inForce || cover.expired)) {
    // A licence that has run out is not left beside a green word about the policies.
    const lapsed = !cover.expired && !cover.soon && papers?.expired ? papers.expired : 0;
    return {
      card: {
        icon: ShieldCheck, leftOut: leftOutOf(policies), closed: closedOf({ Licences: licences }),
        figure: cover.sumInsured > 0 ? <Amount value={cover.sumInsured} compact /> : count(cover.inForce), unit: cover.sumInsured > 0 ? 'insured' : cover.inForce === 1 ? 'policy in force' : 'policies in force',
        detail: cover.sumInsured > 0 ? `On ${many(cover.inForce, 'policy', 'policies')}` : cover.inForce ? 'No sum insured is recorded' : undefined,
        badge: lapsed ? { tone: 'danger', text: `${many(lapsed, 'licence')} expired` } : standing(cover.expired, cover.soon, 'Policies in force'),
        bar: (
          <SplitBar
            slices={[
              { label: cover.soon ? 'Not expiring soon' : 'In force', size: cover.inForce - cover.soon, value: count(cover.inForce - cover.soon), className: 'bg-emerald-600' },
              { label: `Expiring in ${SOON_DAYS} days`, size: cover.soon, value: count(cover.soon), className: 'bg-amber-500' },
              { label: 'Expired', size: cover.expired, value: count(cover.expired), className: 'bg-rose-600' },
            ]}
          />
        ),
        facts: [{ label: 'Premium', value: cover.premium > 0 ? <Amount value={cover.premium} compact /> : <Quiet>{cover.inForce ? 'Not recorded' : 'None'}</Quiet> }, nextFact('Next expiry', cover.next), licenceFact],
      },
    };
  }
  if (papers && (papers.inForce || papers.expired)) {
    return {
      card: {
        icon: ShieldCheck, leftOut: leftOutOf(licences), closed: closedOf({ Policies: policies }), href: '/insurance/licences',
        figure: count(papers.inForce), unit: papers.inForce === 1 ? 'licence in force' : 'licences in force',
        // Each licence has a renewal window of its own, so this is not "in 30 days".
        badge: papers.toRenew && !papers.expired ? { tone: 'warning', text: `${count(papers.toRenew)} to renew` } : standing(papers.expired, 0, 'All in force'),
        facts: [{ label: 'To renew', value: count(papers.toRenew) }, nextFact('Next expiry', papers.next), factOf(policies, 'Policies', () => ({ value: <Quiet>None</Quiet> }))],
      },
    };
  }
  if (!cover && !papers) return closedTo(policies, licences);
  if (cover && papers) return nothing('No policy or licence is in force for this project.');
  return nothing(cover ? `No policy is in force for this project. Licences take ${needsOf(licences)}.` : `No licence is in force for this project. Policies take ${needsOf(policies)}.`);
}

function vehicles({ vehicles: fleet, papers, trips }: DashboardSections['vehicles']): Said {
  const held = shown(fleet);
  const tripFact = factOf(trips, 'Trips this month', (figures) => ({
    value: count(figures.month), note: figures.month ? `${count(Math.round(figures.km))} km, ${formatINRCompact(figures.cost)}` : undefined, title: figures.month ? 'Company-vehicle trips charged to this project. Km and cost count once a trip is settled.' : undefined,
  }));
  const due = shown(papers);
  const lapsed = due ? due.expired + due.missing : 0;
  const insuredFact = factOf(papers, 'Insured', (figures) => (figures.insured === null || figures.uninsured === null ? { value: <Quiet>Not open</Quiet> } : { value: `${count(figures.insured)} of ${count(figures.insured + figures.uninsured)}`, tone: figures.uninsured ? 'danger' : undefined }));
  // Papers this person may not see can be the ones that have lapsed, so nothing is called in order then.
  const isWhole = due?.insured !== null && leftOutOf(papers) === 0;
  const paperBadge: CardBody['badge'] = due?.uninsured ? { tone: 'danger', text: `${count(due.uninsured)} not insured` } : lapsed ? { tone: 'danger', text: `${many(lapsed, 'paper')} due` } : due?.soon ? { tone: 'warning', text: `${count(due.soon)} expiring in ${SOON_DAYS} days` } : due && isWhole ? { tone: 'success', text: 'Papers in order' } : undefined;
  if (held?.total) {
    return {
      card: {
        icon: Truck, leftOut: leftOutOf(fleet), closed: closedOf({ Papers: papers, Trips: trips }),
        figure: count(held.active), unit: 'running',
        detail: [`Of ${count(held.total)} assigned`, held.maintenance ? `${count(held.maintenance)} under maintenance` : '', held.onTrip ? `${count(held.onTrip)} on a trip now` : ''].filter(Boolean).join(', '),
        badge: paperBadge,
        bar: <SplitBar slices={byLine(held.types, 'Other types', (line) => count(line.count), (line) => line.count)} />,
        facts: [
          { ...insuredFact, note: undefined },
          factOf(papers, 'Papers due', (figures) => ({ value: count(figures.expired + figures.missing), note: figures.soon ? `+${count(figures.soon)} soon` : undefined, tone: figures.expired + figures.missing ? 'danger' : undefined, title: `Expired or not recorded: ${count(figures.expired + figures.missing)}. Expiring in ${SOON_DAYS} days: ${count(figures.soon)}.` })),
          tripFact,
        ],
      },
    };
  }
  // Somebody who keeps the papers and not the register still sees how the papers stand.
  if (due && (lapsed || due.soon || due.insured)) {
    return {
      card: {
        icon: Truck, leftOut: leftOutOf(papers), closed: closedOf({ Vehicles: fleet, Trips: trips }), figure: count(lapsed), unit: lapsed === 1 ? 'vehicle paper due' : 'vehicle papers due', detail: 'Expired or not recorded', badge: paperBadge,
        facts: [{ ...insuredFact, note: undefined }, { label: `Expiring in ${SOON_DAYS} days`, value: count(due.soon), tone: due.soon ? 'warning' : undefined }, tripFact],
      },
    };
  }
  const travelled = shown(trips);
  if (travelled?.month) {
    return {
      card: {
        icon: Truck, leftOut: leftOutOf(trips), closed: closedOf({ Vehicles: fleet }), figure: count(travelled.month), unit: travelled.month === 1 ? 'trip this month' : 'trips this month', detail: held ? 'No vehicle is assigned to this project' : undefined,
        facts: [{ label: 'Km', value: count(Math.round(travelled.km)) }, { label: 'Cost charged', value: <Amount value={travelled.cost} compact /> }],
      },
    };
  }
  return held ? nothing('No vehicle is assigned to this project.') : closedTo(fleet);
}

function people({ staff, labour, vacancies, match }: DashboardSections['people']): Said {
  const working = shown(staff);
  const site = shown(labour);
  const hiring = factOf(vacancies, 'Positions to fill', (figures) => ({ value: count(figures.positions), note: figures.requirements ? many(figures.requirements, 'requirement') : undefined }));
  const onSite = factOf(labour, 'People on site', (figures) => (figures ? { value: count(figures.people), note: dayText(figures.date), title: 'Labour counted in the last daily report' } : { value: <Quiet>Not counted</Quiet> }));
  const employees = factOf(staff, 'Employees', () => (match === 'none' ? { value: <FixLink href="/employee/category">Link greytHR</FixLink>, title: 'No greytHR project value is linked to this project, so its employees cannot be counted.' } : { value: '0' }));
  const unlinked = (
    <>
      No greytHR project value is linked to this project, so its employees cannot be counted. <FixLink href="/employee/category">Link it</FixLink>
    </>
  );
  if (working?.working) {
    return {
      card: {
        icon: Users, leftOut: leftOutOf(staff), closed: closedOf({ 'People on site': labour, Hiring: vacancies }),
        figure: count(working.working), unit: working.working === 1 ? 'employee' : 'employees',
        detail: match === 'name' ? <span className="text-amber-700">Matched by name only. <FixLink href="/employee/category">Link it</FixLink> to be sure.</span> : `In ${many(working.departments.length, 'department')}`,
        bar: <SplitBar slices={byLine(working.departments, 'Other departments', (line) => count(line.count), (line) => line.count)} />,
        facts: [onSite, hiring],
      },
    };
  }
  if (site) {
    return {
      card: {
        icon: Users, leftOut: leftOutOf(labour), closed: closedOf({ Employees: staff, Hiring: vacancies }), figure: count(site.people), unit: 'people on site', detail: `Labour in the daily report of ${dayText(site.date)}`,
        facts: [employees, hiring],
      },
    };
  }
  const open = shown(vacancies);
  if (open?.positions) {
    return {
      card: {
        icon: Users, leftOut: leftOutOf(vacancies), closed: closedOf({ Employees: staff, 'People on site': labour }), figure: count(open.positions), unit: open.positions === 1 ? 'position to fill' : 'positions to fill', detail: `On ${many(open.requirements, 'requirement')}`,
        facts: [employees, onSite],
      },
    };
  }
  if (!working) return closedTo(staff);
  return nothing(match === 'none' ? unlinked : `No employee is working on this project in greytHR.${labour.state === 'shown' ? ' No daily report has counted people.' : ''}`);
}

function purchaseOrders({ orders }: DashboardSections['orders']): Said {
  const placed = shown(orders);
  if (!placed) return closedTo(orders);
  if (!placed.count && !placed.drafts) return nothing('No purchase order is issued or in draft for this project.');
  return {
    card: {
      icon: ShoppingCart, leftOut: leftOutOf(orders),
      figure: <Amount value={placed.value} compact />, unit: 'ordered', detail: placed.count ? many(placed.count, 'order') : 'None issued yet',
      badge: placed.late ? { tone: 'warning', text: `${count(placed.late)} late` } : undefined,
      bar: <ShareBar label="Received at site" amount={placed.received} percent={placed.value > 0 ? (placed.received / placed.value) * 100 : null} className="bg-blue-600" />,
      facts: [
        { label: 'Still to come', value: <Amount value={Math.max(0, placed.value - placed.received)} compact /> },
        { label: 'Late', value: count(placed.late), tone: placed.late ? 'warning' : undefined, title: 'Past the delivery date and not received in full' },
        { label: 'Drafts', value: count(placed.drafts), title: 'Not issued, so not in the value above' },
      ],
    },
  };
}

function subcontractors({ workOrders, bills }: DashboardSections['orders']): Said {
  const given = shown(workOrders);
  const waiting = shown(bills);
  if (given?.count) {
    return {
      card: {
        icon: HardHat, leftOut: leftOutOf(workOrders), closed: closedOf({ Bills: bills }),
        figure: <Amount value={given.value} compact />, unit: 'in work orders', detail: many(given.count, 'work order'),
        bar: <ShareBar label="Billed by them" amount={given.billed} percent={given.value > 0 ? (given.billed / given.value) * 100 : null} className="bg-blue-600" />,
        facts: [{ label: 'Left to bill', value: <Amount value={given.balance} compact /> }, factOf(bills, 'Bills in approval', (figures) => ({ value: figures.pending ? <Amount value={figures.pendingAmount} compact /> : <Quiet>None</Quiet>, note: figures.pending ? many(figures.pending, 'bill') : undefined, title: 'Net payable on bills not approved yet' }))],
      },
    };
  }
  if (waiting?.pending) {
    return { card: { icon: HardHat, leftOut: leftOutOf(bills), closed: closedOf({ 'Work orders': workOrders }), figure: <Amount value={waiting.pendingAmount} compact />, unit: 'in bills to approve', facts: [{ label: 'Bills', value: count(waiting.pending) }, factOf(workOrders, 'Work orders', () => ({ value: <Quiet>None</Quiet> }))] } };
  }
  return given ? nothing('No work order is running on this project.') : closedTo(workOrders, bills);
}

function siteAccount({ site }: DashboardSections['spend']): Said {
  if (site.state === 'closed') return closedTo(site);
  const money = site.figures;
  if (!money) return nothing('No site account is set up for this project.');
  return {
    card: {
      icon: Wallet, leftOut: leftOutOf(site),
      figure: <Amount value={money.balance} compact signed />, unit: 'in hand', detail: 'The site’s own cash',
      badge: money.balance < 0 ? { tone: 'danger', text: 'Overspent' } : undefined,
      bar: <ShareBar label="Spent of what it received" amount={money.spent} percent={money.received > 0 ? (money.spent / money.received) * 100 : null} className={money.balance < 0 ? 'bg-rose-600' : 'bg-blue-600'} />,
      facts: [{ label: 'Received by the site', value: <Amount value={money.received} compact /> }, { label: 'Last expense', value: dayText(money.lastSpent) || <Quiet>None</Quiet> }],
    },
  };
}

function risks({ controls }: DashboardSections['overview']): Said {
  const found = shown(controls);
  if (!found) return closedTo(controls);
  if (!found.kinds.length && !found.nextMilestone && !found.lateMilestones) return nothing('Nothing is open in Project Controls.');
  const open = found.kinds.reduce((total, kind) => total + kind.open, 0);
  const overdue = found.kinds.reduce((total, kind) => total + kind.overdue, 0);
  const kinds = found.kinds.map((kind) => ({ label: kind.kind, count: kind.open, amount: kind.open })).sort((a, b) => b.count - a.count);
  return {
    card: {
      icon: AlertTriangle, leftOut: leftOutOf(controls),
      figure: count(open), unit: open === 1 ? 'open record' : 'open records', detail: 'Risks, issues, quality and safety',
      badge: overdue ? { tone: 'warning', text: `${count(overdue)} overdue` } : undefined,
      bar: <SplitBar slices={byLine(kinds, 'Other kinds', (line) => count(line.count), (line) => line.count)} />,
      facts: [{ label: 'Overdue', value: count(overdue), tone: overdue ? 'warning' : undefined }, nextFact('Next milestone', found.nextMilestone), { label: 'Milestones missed', value: count(found.lateMilestones), tone: found.lateMilestones ? 'danger' : undefined }],
    },
  };
}

/* ── Their places ────────────────────────────────────────────────────────────────────────────── */

/** A module's register, for somebody who may open it. */
const openTo = (part: Part<unknown> | undefined, href: string | undefined) => (shown(part) !== null ? href : undefined);

interface Panel {
  key: string;
  title: string;
  description: string;
  href?: string;
  error: string | null;
  loading: boolean;
  said: Said | null;
}

/* Twelfths of the row, by how many cards share it. A card alone keeps to half of a wide screen. */
const MEDIUM: Record<number, string> = { 1: 'md:col-span-12', 2: 'md:col-span-6' };
const LARGE: Record<number, string> = { 1: 'xl:col-span-6', 2: 'xl:col-span-6', 3: 'xl:col-span-4' };
const WIDE: Record<number, string> = { 1: '2xl:col-span-6', 2: '2xl:col-span-6', 3: '2xl:col-span-4', 4: '2xl:col-span-3' };

export function Panels({ sections, onRetry }: { sections: Sections; onRetry: () => void }) {
  const { guarantees: bank, insurance: cover, vehicles: fleet, people: team, orders, spend, overview } = sections;
  const mappingId = overview.data?.mappingId;
  const panel = <T,>(key: string, title: string, description: string, section: Loaded<T>, say: (data: T) => Said, href: string | undefined): Panel => ({
    key, title, description, href, error: section.error, loading: section.loading && !section.data, said: section.data ? say(section.data) : null,
  });
  const panels: Panel[] = [
    panel('guarantees', 'Bank guarantees and LCs', 'Guarantees and letters of credit whose Project names this project. The bar is by purpose.', bank, guarantees, openTo(bank.data?.guarantees, '/bank-guarantee/register') ?? openTo(bank.data?.credits, '/letter-of-credit/register')),
    panel('insurance', 'Insurance and licences', 'Policies on this project in Insurance, and the licences held for it. The insurance of its vehicles is under Vehicles.', cover, insurance, openTo(cover.data?.policies, '/insurance/project/all-policies')),
    panel('vehicles', 'Vehicles', 'Vehicles assigned to this project in Vehicle Master, by type. Running means Active or Rented there. Sold and scrapped ones are left out. Papers due are expired or not recorded.', fleet, vehicles, openTo(fleet.data?.vehicles, '/vehicle-management/vehicle-master')),
    panel('people', 'People', 'Employees whose greytHR project value is linked to this project on Employee › Category, by department. People on site are the labour counted in the last daily report.', team, people, openTo(team.data?.staff, '/employee/current')),
    panel('orders', 'Purchase orders', 'Orders issued to vendors: the items added up, before discount, charges and GST.', orders, purchaseOrders, openTo(orders.data?.orders, pmLink(mappingId, 'purchase-orders'))),
    panel('subcontractors', 'Subcontractors', 'Work orders given to subcontractors, and their bills still in approval.', orders, subcontractors, openTo(orders.data?.workOrders, overview.data ? `/subcontractors-management/${projectSlugCanonical(overview.data.project.name)}` : undefined)),
    panel('site', 'Site account', "The site's own cash: what it received from head office and what it has spent. The money sent is already in Spent above, so this is not added to it.", spend, siteAccount, openTo(spend.data?.site, '/site-account-statement')),
    panel('risks', 'Risks, quality and safety', 'Open records in Project Controls, by kind.', overview, risks, openTo(overview.data?.controls, pmLink(mappingId, 'controls'))),
  ];
  // Until every module has answered each keeps its place, so the cards move once and not eight times.
  const isSettled = panels.every((entry) => !entry.loading);
  const cards = panels.filter((entry) => !isSettled || !entry.said || 'card' in entry.said);
  const [medium, large, wide] = [2, 3, 4].map((most) => cardsBeside(cards.length, most)) as [number[], number[], number[]];
  return (
    <>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
        {cards.map(({ key, title, description, href, error, said }, index) => (
          <FigureCard key={key} title={title} description={description} href={href} body={said && 'card' in said ? said.card : null} error={error} onRetry={onRetry} className={cn(MEDIUM[medium[index]!], LARGE[large[index]!], WIDE[wide[index]!])} />
        ))}
      </div>
      {isSettled ? <QuietLines lines={panels.flatMap(({ key, title, href, said }) => (said && 'line' in said ? [{ key, title, text: said.line, closed: said.closed, href }] : []))} /> : null}
    </>
  );
}
