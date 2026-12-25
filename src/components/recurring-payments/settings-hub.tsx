'use client';

/** Settings: every settings page of the module, in groups, each with what it is set to now. */

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { doc, onSnapshot } from 'firebase/firestore';
import { BellRing, Bot, Building2, ChevronRight, GitBranch, History, KeyRound, Link2, Send, Settings, ShieldCheck, SlidersHorizontal, Target, type LucideIcon } from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';
import { PageAccessDenied } from '@/components/shared/module-shell';
import { PageHeader, SectionHeader } from '@/components/shared/page-header';
import { InfoTip } from '@/components/shared/info-tip';
import { SettingsPage, SettingsPageSkeleton } from '@/components/settings/settings-ui';
import { useAuthorization } from '@/hooks/useAuthorization';
import { db } from '@/lib/firebase';
import { RP_COLLECTIONS } from '@/lib/recurring-payments';
import { financialYearOf } from '@/lib/recurring-payments-analytics';
import { budgetDocId, readBudgetBook } from '@/lib/recurring-payments-budgets';
import { permissionModules } from '@/lib/permissions';
import { useBookings } from './masters/use-expense-booking';
import { fieldOverrides } from './settings/field-overrides';
import { approvalRulesState, automationState, controlsState, eApprovalState, expenseState, notificationState, plural, workflowState } from './settings/settings-summary';
import { useApprovalRules } from './settings/use-organization-docs';
import { fieldControlDocId, type RPFieldControlDoc } from './use-field-control';
import { useGlobalScopes } from './use-global-scopes';
import { useMasters, useRpSettings, useToday, useWorkflowSteps } from './use-rp-data';

interface SettingsCard {
  icon: LucideIcon;
  title: string;
  href: string;
  about: string;
  /** The right on Recurring Payments › Settings that shows the card. */
  scope: string;
  /** What it is set to now; undefined while that loads or could not be read. */
  state?: string;
}

/** A document of `recurringPaymentSettings` other than the settings themselves; null until read. */
function useSettingsSideDocument(id: string) {
  const [result, setResult] = useState<{ id: string; data: Record<string, unknown> | null } | null>(null);
  useEffect(
    () =>
      onSnapshot(
        doc(db, RP_COLLECTIONS.settings, id),
        (snapshot) => setResult({ id, data: snapshot.data() ?? {} }),
        () => setResult({ id, data: null }),
      ),
    [id],
  );
  return result?.id === id ? result.data : null;
}

export default function RecurringPaymentsSettingsHub() {
  const { user } = useAuth();
  const { can, isLoading } = useAuthorization();
  const organizationId = user?.organizationId || 'default';
  const { today } = useToday();
  const { settings, loading: settingsLoading } = useRpSettings();
  const rules = useApprovalRules();
  const steps = useWorkflowSteps();
  const fieldDoc = useSettingsSideDocument(fieldControlDocId(organizationId));
  const budgetDoc = useSettingsSideDocument(budgetDocId(organizationId));

  const changedFields = useMemo(
    () => (fieldDoc ? Object.values(fieldOverrides(fieldDoc as RPFieldControlDoc)).reduce((sum, form) => sum + Object.keys(form ?? {}).length, 0) : null),
    [fieldDoc],
  );
  const year = financialYearOf(today);
  const budgeted = budgetDoc ? readBudgetBook(budgetDoc).years[year]?.lines.length ?? 0 : null;
  const stored = settingsLoading ? undefined : settings;

  const masters = useMasters();
  const { departments } = useGlobalScopes();
  const active = useMemo(() => masters.rows.filter((master) => master.status === 'Active'), [masters.rows]);
  const { problemsOf } = useBookings(active, stored?.expense ?? null, departments);
  const incomplete = masters.loading || masters.error ? null : active.filter((master) => problemsOf(master.id).length > 0).length;

  const groups: Array<{ name: string; cards: SettingsCard[] }> = [
    {
      name: 'Rules',
      cards: [
        { icon: ShieldCheck, title: 'Approval rules', href: 'approval-rules', scope: 'View', about: 'Who approves a payment, by amount, category and project.', state: rules.loading || rules.error ? undefined : approvalRulesState(rules.rows) },
        { icon: GitBranch, title: 'Workflow', href: 'workflow', scope: 'View Workflow', about: 'The steps a payment goes through, who holds each, for how long, and what they may do.', state: workflowState(steps) },
        { icon: Send, title: 'Payment through Expenses', href: 'expenses', scope: 'View', about: 'When an approved bill becomes a request in Expenses, and the department and heads it is booked to.', state: stored && expenseState(stored.expense, incomplete) },
        { icon: Building2, title: 'Organisation controls', href: 'organization', scope: 'View', about: 'Checks on bills, and whether finished payments may be reopened.', state: stored && controlsState(stored.controls) },
        { icon: Target, title: 'Budgets', href: 'budgets', scope: 'View', about: 'What each category may cost in a year, and when to warn.', state: budgeted === null ? undefined : budgeted ? `${plural(budgeted, 'category', 'categories')} in ${year}` : `None set for ${year}` },
      ],
    },
    {
      name: 'Automation and messages',
      cards: [
        { icon: Bot, title: 'Automation', href: 'automation', scope: 'View', about: 'When payments are raised by themselves, the last runs, and a run by hand.', state: stored && automationState(stored.automation) },
        { icon: BellRing, title: 'Notifications', href: 'notification-rules', scope: 'View', about: 'When the owner of a payment is reminded, and how.', state: stored && notificationState(stored.notifications) },
        { icon: Link2, title: 'E-Approval link', href: 'e-approval', scope: 'View Workflow', about: 'Shows each payment in E-Approval as well, so either side can act.', state: stored && eApprovalState(stored.eApproval) },
      ],
    },
    {
      name: 'Access and records',
      cards: [
        // Everyone who can open Settings sees Field control: the page has a read-only mode, and gating the
        // card on 'Manage Field Control' hid it from most administrators, who then couldn't find it at all.
        { icon: SlidersHorizontal, title: 'Field control', href: 'field-control', scope: 'View', about: 'Hide, rename or require any field, and set the order each list opens in.', state: changedFields === null ? undefined : changedFields ? `${plural(changedFields, 'field')} changed` : 'Standard forms' },
        { icon: KeyRound, title: 'Permissions', href: 'permissions', scope: 'Manage Permissions', about: 'What each right allows in this module.', state: `${plural(Object.keys(permissionModules['Recurring Payments']).length - 1, 'group')} of rights` },
        // Same rows as Settings › Audit Logs; anyone who may open this module's Settings may review them.
        { icon: History, title: 'Audit log', href: 'audit-log', scope: 'View', about: 'Who did what in this module, when, and what changed.', state: 'Every action, newest first' },
      ],
    },
  ];

  if (isLoading) return <SettingsPageSkeleton />;
  if (!can('View', 'Recurring Payments.Settings')) return <PageAccessDenied message="You do not have permission to view Recurring Payments settings." />;

  const visible = groups
    .map((group) => ({ ...group, cards: group.cards.filter((card) => can(card.scope, 'Recurring Payments.Settings')) }))
    .filter((group) => group.cards.length);

  return (
    <SettingsPage>
      <PageHeader icon={Settings} title="Settings" breadcrumbs={[{ label: 'Recurring Payments', href: '/recurring-payments' }]} />
      {visible.map((group) => (
        <section key={group.name} aria-label={group.name}>
          <SectionHeader title={group.name} className="mb-2" />
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {group.cards.map((card) => (
              <li key={card.href} className="relative flex min-w-0 items-center gap-3 rounded-xl border bg-card px-3 py-2.5 shadow-sm transition-colors focus-within:bg-muted hover:bg-muted">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary" aria-hidden="true">
                  <card.icon className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-1.5">
                    {/* The link covers the card; the (i) sits above it, never inside it. */}
                    <Link
                      href={`/recurring-payments/settings/${card.href}`}
                      className="min-w-0 truncate text-sm font-semibold outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
                    >
                      {card.title}
                    </Link>
                    <span className="relative z-[1] inline-flex"><InfoTip label={`About ${card.title.toLowerCase()}`}>{card.about}</InfoTip></span>
                  </div>
                  <p className="truncate text-xs text-muted-foreground" title={card.state}>{card.state ?? ' '}</p>
                </div>
                <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </SettingsPage>
  );
}
