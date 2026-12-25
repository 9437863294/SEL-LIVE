'use client';

/** Settings › Approval rules: who approves a payment, by amount, category and project. */

import { useMemo, useState } from 'react';
import { addDoc, collection, doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { FlaskConical, ListChecks, Pencil, Plus, ShieldCheck } from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';
import { FormDialog } from '@/components/shared/form-dialog';
import { StatusBadge } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableEmpty, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useToast } from '@/hooks/use-toast';
import { diffFields } from '@/lib/activity-logger';
import { db } from '@/lib/firebase';
import {
  currency,
  DEFAULT_PAYMENT_CATEGORIES,
  matchApprovalRule,
  resolveAssignees,
  RP_COLLECTIONS,
  type ApprovalRule,
} from '@/lib/recurring-payments';
import { logRecurringActivity } from '@/lib/recurring-payments-activity';
import { RP_PIN_END, RP_PIN_END_HEAD, RP_PIN_START, RP_PIN_START_HEAD, RpFindings, RpPanel, type RpFinding } from '../rp-ui';
import { useFieldControl, validateFieldControlRequirements } from '../use-field-control';
import { useGlobalScopes } from '../use-global-scopes';
import { useWorkflowSteps } from '../use-rp-data';
import { overlappingPairs, overlappingRule, ruleCeiling, scopeOf, uncoveredAmounts, type AmountGap } from './approval-rule-checks';
import { PeopleList, useStaff } from './people';
import { RpField, RpSettingsPage } from './settings-frame';
import { useApprovalRules, useCategoryRecords } from './use-organization-docs';
import { offeredCategoryNames } from '../register/register-model';

const ALL = '*';

const bandText = (rule: Pick<ApprovalRule, 'minAmount' | 'maxAmount'>) =>
  Number.isFinite(ruleCeiling(rule)) ? `${currency(rule.minAmount)} to ${currency(ruleCeiling(rule))}` : `${currency(rule.minAmount)} and above`;

const gapText = (gap: AmountGap) => {
  if (gap.above === null && gap.below === null) return 'any amount';
  if (gap.above === null) return `amounts below ${currency(gap.below!)}`;
  if (gap.below === null) return `amounts above ${currency(gap.above)}`;
  return `amounts between ${currency(gap.above)} and ${currency(gap.below)}`;
};

const OVERLAP_HELP = 'Another active rule with the same category and project covers part of this range. Change one of the ranges first, so each amount has one rule.';

export function ApprovalRulesSettings({ organizationId }: { organizationId: string }) {
  const { user } = useAuth();
  const { can } = useAuthorization();
  const { toast } = useToast();
  const { rows, loading, error } = useApprovalRules();
  const { projects, loading: scopesLoading } = useGlobalScopes();
  const categories = useCategoryNames();
  const steps = useWorkflowSteps();
  const staff = useStaff();
  const [editor, setEditor] = useState<{ rule: ApprovalRule | null } | null>(null);
  // The right that names this page, or Edit on Settings; the security rules accept either.
  const canEdit = can('Edit', 'Recurring Payments.Settings') || can('Manage Approval Rules', 'Recurring Payments.Settings');

  const rules = useMemo(
    () => [...rows].sort((a, b) => Number(b.active) - Number(a.active) || Number(a.minAmount || 0) - Number(b.minAmount || 0) || (a.name || '').localeCompare(b.name || '')),
    [rows],
  );
  const projectName = (value?: string) =>
    scopeOf(value) ? projects.find((item) => item.id === value || item.projectName === value)?.projectName || value! : 'All projects';

  const findings = useMemo<RpFinding[]>(() => {
    const list: RpFinding[] = [];
    if (!steps.some((step) => step.name.toLowerCase().includes('approval')))
      list.push({ key: 'step', tone: 'danger', title: 'No step uses these rules', detail: 'A workflow step uses them only when its name contains the word “approval”. Rename the step under Settings › Workflow.' });
    for (const [a, b] of overlappingPairs(rules, projects))
      list.push({ key: `overlap-${a.id}-${b.id}`, tone: 'warning', title: `“${a.name}” and “${b.name}” overlap`, detail: 'Where both cover an amount, the narrower range is used.' });
    for (const rule of rules.filter((item) => item.active)) {
      const gone = (rule.approvers || []).filter(staff.isGone);
      if (gone.length)
        list.push({ key: `gone-${rule.id}`, tone: 'danger', title: `“${rule.name}” names somebody who is not active`, detail: `${gone.map(staff.nameOf).join(', ')} cannot sign in, so payments under this rule stop with them.` });
      if (!rule.approvers?.length)
        list.push({ key: `none-${rule.id}`, tone: 'danger', title: `“${rule.name}” has no approver`, detail: 'Payments under it use the people set on the approval step instead.' });
    }
    if (rules.length)
      for (const gap of uncoveredAmounts(rules))
        list.push({ key: `gap-${gap.above}-${gap.below}`, tone: 'info', title: `No general rule for ${gapText(gap)}`, detail: 'Unless a rule for the payment’s category or project covers it, the people set on the approval step are asked.' });
    return list;
  }, [projects, rules, staff, steps]);

  async function toggleRule(rule: ApprovalRule, active: boolean) {
    const clash = active ? overlappingRule(rule, rules, projects) : undefined;
    if (clash) return toast({ title: `Overlaps “${clash.name}”`, description: OVERLAP_HELP, variant: 'destructive' });
    try {
      await updateDoc(doc(db, RP_COLLECTIONS.approvalRules, rule.id), { active, updatedAt: serverTimestamp() });
      logRecurringActivity(user, active ? 'Activate Approval Rule' : 'Deactivate Approval Rule', {}, { recordId: rule.id, recordRef: rule.name });
    } catch {
      toast({ title: 'The rule could not be changed', variant: 'destructive' });
    }
  }

  return (
    <RpSettingsPage
      title="Approval rules"
      icon={ShieldCheck}
      loading={loading}
      failed={error}
      readOnly={!canEdit && 'You can view these rules. Changing them needs Edit or Manage Approval Rules on Recurring Payments › Settings.'}
      actions={
        canEdit ? (
          <Button onClick={() => setEditor({ rule: null })} disabled={error}>
            <Plus className="mr-2 h-4 w-4" aria-hidden="true" /> New rule
          </Button>
        ) : undefined
      }
    >
      {rules.length > 0 && <RpFindings findings={findings} empty="Every amount has one rule, and every approver is active." />}
      <TableCard
        icon={ListChecks}
        title="Rules"
        count={rules.length}
        noun="rule"
        scroll="natural"
        descriptionAs="info"
        description="The rule for the payment’s own project and category wins, then the narrower amount range. It is chosen when a payment is raised, so a change here applies to payments raised from now on."
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className={RP_PIN_START_HEAD}>Rule</TableHead>
              <TableHead>Amount</TableHead>
              <TableHead>Category</TableHead>
              <TableHead>Project</TableHead>
              <TableHead>Approvers</TableHead>
              <TableHead>They approve</TableHead>
              <TableHead>Accounts check</TableHead>
              <TableHead>In use</TableHead>
              {canEdit && <TableHead className={RP_PIN_END_HEAD}><span className="sr-only">Edit</span></TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rules.map((rule) => {
              const names = (rule.approvers || []).map(staff.nameOf).join(rule.mode === 'Parallel' ? ', ' : ' → ');
              return (
                <TableRow key={rule.id}>
                  <TableCell className={`${RP_PIN_START} max-w-[13rem] truncate font-medium`} title={rule.name}>{rule.name || 'Unnamed rule'}</TableCell>
                  <TableCell className="whitespace-nowrap tabular-nums">{bandText(rule)}</TableCell>
                  <TableCell className="max-w-[10rem] truncate" title={scopeOf(rule.category) || undefined}>{scopeOf(rule.category) || 'All categories'}</TableCell>
                  <TableCell className="max-w-[10rem] truncate" title={projectName(rule.project)}>{projectName(rule.project)}</TableCell>
                  <TableCell className="max-w-[14rem] truncate" title={names || undefined}>{names || 'Nobody'}</TableCell>
                  <TableCell className="whitespace-nowrap">{rule.mode === 'Parallel' ? 'All at once' : 'In turn'}</TableCell>
                  <TableCell>{rule.finalAccountsVerification === false ? 'No' : 'Yes'}</TableCell>
                  <TableCell>
                    {canEdit ? (
                      // Held until projects load: the overlap check resolves older project names to ids.
                      <Switch checked={rule.active === true} disabled={scopesLoading} onCheckedChange={(active) => void toggleRule(rule, active)} aria-label={`${rule.name}: in use`} />
                    ) : (
                      <StatusBadge status={rule.active ? 'Active' : 'Inactive'} />
                    )}
                  </TableCell>
                  {canEdit && (
                    <TableCell className={RP_PIN_END}>
                      <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => setEditor({ rule })} aria-label={`Edit ${rule.name}`} title="Edit">
                        <Pencil className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    </TableCell>
                  )}
                </TableRow>
              );
            })}
            {!rules.length && (
              <TableEmpty colSpan={canEdit ? 9 : 8}>
                {error ? 'The rules could not be loaded.' : 'No rules yet. Until there is one, the people set on the approval step of the workflow approve every payment.'}
              </TableEmpty>
            )}
          </TableBody>
        </Table>
      </TableCard>

      <RuleTester rules={rules} categories={categories} />

      {editor && (
        <ApprovalRuleDialog
          key={editor.rule?.id || 'new'}
          rule={editor.rule}
          rules={rules}
          categories={categories}
          organizationId={organizationId}
          onClose={() => setEditor(null)}
        />
      )}
    </RpSettingsPage>
  );
}

/** The built-in categories with the organization's own, once each. */
function useCategoryNames() {
  const { rows } = useCategoryRecords();
  return useMemo(
    () => offeredCategoryNames(DEFAULT_PAYMENT_CATEGORIES, rows),
    [rows],
  );
}

/* ── test a payment ─────────────────────────────────────────────────────────────────────────── */

function RuleTester({ rules, categories }: { rules: ApprovalRule[]; categories: string[] }) {
  const staff = useStaff();
  const steps = useWorkflowSteps();
  const { activeProjects } = useGlobalScopes();
  const [amountText, setAmountText] = useState('');
  const [category, setCategory] = useState(ALL);
  const [projectId, setProjectId] = useState(ALL);

  const amount = Number(amountText);
  const asked = amountText.trim() !== '' && Number.isFinite(amount) && amount >= 0;
  const project = activeProjects.find((item) => item.id === projectId);
  const rule = asked
    ? matchApprovalRule(rules, { amount, category: category === ALL ? undefined : category, projectId: project?.id, projectName: project?.projectName })
    : undefined;
  const step = steps.find((item) => item.name.toLowerCase().includes('approval'));
  const fallback = asked && !rule?.approvers?.length && step ? resolveAssignees(step, { expectedAmount: amount }) : [];
  const people = rule?.approvers?.length ? rule.approvers : fallback;

  return (
    <RpPanel
      title="Test a payment"
      icon={FlaskConical}
      info="Shows which rule a payment would get and who would be asked. Nothing is saved. On a recurring payment the rule is chosen by the master’s expected amount, when the payment is raised."
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <RpField label="Amount" htmlFor="test-amount">
          <Input id="test-amount" type="number" min="0" inputMode="decimal" value={amountText} onChange={(event) => setAmountText(event.target.value)} placeholder="Enter an amount" />
        </RpField>
        <RpField label="Category" htmlFor="test-category">
          <Select value={category} onValueChange={setCategory}>
            <SelectTrigger id="test-category"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Any other category</SelectItem>
              {categories.map((name) => <SelectItem key={name} value={name}>{name}</SelectItem>)}
            </SelectContent>
          </Select>
        </RpField>
        <RpField label="Project" htmlFor="test-project">
          <Select value={projectId} onValueChange={setProjectId}>
            <SelectTrigger id="test-project"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>No project</SelectItem>
              {activeProjects.map((item) => <SelectItem key={item.id} value={item.id}>{item.projectName}</SelectItem>)}
            </SelectContent>
          </Select>
        </RpField>
      </div>
      <div className="mt-3 rounded-lg border bg-muted/40 px-3 py-2.5 text-sm" aria-live="polite">
        {!asked ? (
          <p className="text-muted-foreground">Enter an amount to see the rule and the people.</p>
        ) : (
          <>
            <p>
              {rule ? <>Rule: <span className="font-semibold">{rule.name}</span> ({bandText(rule)})</> : 'No rule matches.'}
              {!rule?.approvers?.length && (step ? ` The people set on “${step.name}” are asked.` : ' No workflow step has “approval” in its name, so nobody is asked.')}
            </p>
            {people.length > 0 ? (
              <ol className="mt-2 space-y-1">
                {people.map((userId, index) => (
                  <li key={userId} className="flex flex-wrap items-center gap-2">
                    {rule?.mode !== 'Parallel' && rule && <span className="w-4 text-xs font-semibold text-muted-foreground">{index + 1}</span>}
                    <span>{staff.lineOf(userId)}</span>
                    {staff.isGone(userId) && <StatusBadge tone="danger">Not active</StatusBadge>}
                  </li>
                ))}
              </ol>
            ) : (
              step && (
                <p className="mt-1 text-muted-foreground">
                  {step.assignmentType === 'Payment-owner' ? 'That step belongs to the payment’s owner.' : 'That step names nobody for this amount, so the approver chosen on the payment’s master is asked.'}
                </p>
              )
            )}
            {rule && (
              <p className="mt-2 text-xs text-muted-foreground">
                {people.length > 1 ? (rule.mode === 'Parallel' ? 'All of them must approve, in any order. ' : 'They approve one after another. ') : ''}
                {rule.finalAccountsVerification === false ? 'The payment closes once it is paid.' : 'After payment, accounts checks the receipt before it closes.'}
              </p>
            )}
          </>
        )}
      </div>
    </RpPanel>
  );
}

/* ── add or edit a rule ─────────────────────────────────────────────────────────────────────── */

function ApprovalRuleDialog({
  rule,
  rules,
  categories,
  organizationId,
  onClose,
}: {
  rule: ApprovalRule | null;
  rules: ApprovalRule[];
  categories: string[];
  organizationId: string;
  onClose: () => void;
}) {
  const { user } = useAuth();
  const { toast } = useToast();
  const { projects, activeProjects, loading: scopesLoading } = useGlobalScopes();
  const { field } = useFieldControl('approvalRule');
  const [saving, setSaving] = useState(false);
  // Held here rather than read from the form, so a field Field Control hides keeps its stored value.
  const [name, setName] = useState(rule?.name || '');
  const [mode, setMode] = useState<ApprovalRule['mode']>(rule?.mode || 'Sequential');
  const [minAmount, setMinAmount] = useState(String(rule?.minAmount ?? 0));
  const [maxAmount, setMaxAmount] = useState(Number(rule?.maxAmount) > 0 ? String(rule!.maxAmount) : '');
  const [category, setCategory] = useState(scopeOf(rule?.category) || ALL);
  const [project, setProject] = useState(scopeOf(rule?.project) || ALL);
  const [approvers, setApprovers] = useState<string[]>(rule?.approvers || []);
  const [accounts, setAccounts] = useState(rule?.finalAccountsVerification !== false);

  // The stored category and project are always offered, or saving would silently widen the rule to "All".
  const categoryOptions = [...new Set([...categories, ...(scopeOf(rule?.category) ? [rule!.category] : [])])];
  const storedProject = scopeOf(rule?.project) && !activeProjects.some((item) => item.id === rule!.project) ? rule!.project : '';

  async function submit() {
    if (!approvers.length) return toast({ title: 'Choose at least one approver', variant: 'destructive' });
    const missing = validateFieldControlRequirements(
      'approvalRule',
      { name, mode, minAmount, maxAmount, category, project, approvers, accounts: accounts ? 'yes' : 'no' },
      field,
    );
    if (missing) return toast({ title: `${missing} is required`, variant: 'destructive' });
    const payload = {
      organizationId,
      name: name.trim(),
      minAmount: Number(minAmount || 0),
      maxAmount: Number(maxAmount) > 0 ? Number(maxAmount) : null,
      category: category === ALL ? '' : category,
      project: project === ALL ? '' : project,
      mode,
      approvers,
      finalAccountsVerification: accounts,
      active: rule?.active ?? true,
      updatedAt: serverTimestamp(),
    };
    if (!payload.name) return toast({ title: `${field('name').label} is required`, variant: 'destructive' });
    if (!(payload.minAmount >= 0)) return toast({ title: 'The minimum amount cannot be negative', variant: 'destructive' });
    if (payload.maxAmount && payload.maxAmount < payload.minAmount)
      return toast({ title: 'The maximum is below the minimum', description: 'Raise it, or leave it blank for no limit.', variant: 'destructive' });
    const clash = payload.active ? overlappingRule({ ...payload, id: rule?.id || '' }, rules, projects) : undefined;
    if (clash) return toast({ title: `Overlaps “${clash.name}”`, description: OVERLAP_HELP, variant: 'destructive' });
    setSaving(true);
    try {
      if (rule) {
        await updateDoc(doc(db, RP_COLLECTIONS.approvalRules, rule.id), payload);
        logRecurringActivity(user, 'Update Approval Rule', { changes: diffFields(rule, payload) }, { recordId: rule.id, recordRef: payload.name });
      } else {
        const created = await addDoc(collection(db, RP_COLLECTIONS.approvalRules), { ...payload, createdAt: serverTimestamp() });
        const { updatedAt: _updatedAt, ...rulePayload } = payload;
        logRecurringActivity(user, 'Create Approval Rule', rulePayload, { recordId: created.id, recordRef: payload.name });
      }
      toast({ title: rule ? 'Rule saved' : 'Rule added' });
      onClose();
    } catch {
      toast({ title: 'The rule could not be saved', variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  }

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      size="lg"
      title={rule ? 'Edit approval rule' : 'New approval rule'}
      onSubmit={submit}
      submitLabel={rule ? 'Save changes' : 'Add rule'}
      submitting={saving}
      // Held until projects load: the overlap check resolves older project names to ids.
      submitDisabled={scopesLoading}
      bodyClassName="grid grid-cols-1 gap-4 space-y-0 sm:grid-cols-2"
    >
      {field('name').visible && (
        <RpField label={field('name').label} htmlFor="rule-name" required={field('name').required} className="min-w-0 sm:col-span-2">
          <Input id="rule-name" value={name} onChange={(event) => setName(event.target.value)} required={field('name').required} />
        </RpField>
      )}
      {field('minAmount').visible && (
        <RpField label={field('minAmount').label} htmlFor="rule-min" required={field('minAmount').required}>
          <Input id="rule-min" type="number" min="0" step="any" value={minAmount} onChange={(event) => setMinAmount(event.target.value)} required={field('minAmount').required} />
        </RpField>
      )}
      {field('maxAmount').visible && (
        <RpField label={field('maxAmount').label} htmlFor="rule-max" required={field('maxAmount').required} info="Leave it blank for no limit.">
          <Input id="rule-max" type="number" min="0" step="any" value={maxAmount} onChange={(event) => setMaxAmount(event.target.value)} placeholder="No limit" required={field('maxAmount').required} />
        </RpField>
      )}
      {field('category').visible && (
        <RpField label={field('category').label} htmlFor="rule-category" required={field('category').required}>
          <Select value={category} onValueChange={setCategory}>
            <SelectTrigger id="rule-category"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All categories</SelectItem>
              {categoryOptions.map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}
            </SelectContent>
          </Select>
        </RpField>
      )}
      {field('project').visible && (
        <RpField label={field('project').label} htmlFor="rule-project" required={field('project').required}>
          <Select value={project} onValueChange={setProject}>
            <SelectTrigger id="rule-project"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All projects</SelectItem>
              {storedProject && (
                <SelectItem value={storedProject}>
                  {projects.find((item) => item.id === storedProject || item.projectName === storedProject)?.projectName || storedProject}
                </SelectItem>
              )}
              {activeProjects.map((item) => <SelectItem key={item.id} value={item.id}>{item.projectName}</SelectItem>)}
            </SelectContent>
          </Select>
        </RpField>
      )}
      {field('mode').visible && (
        <RpField label={field('mode').label} htmlFor="rule-mode" required={field('mode').required}>
          <Select value={mode} onValueChange={(value) => setMode(value as ApprovalRule['mode'])}>
            <SelectTrigger id="rule-mode"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="Sequential">In turn, one after another</SelectItem>
              <SelectItem value="Parallel">All at once, in any order</SelectItem>
            </SelectContent>
          </Select>
        </RpField>
      )}
      {field('accounts').visible && (
        <RpField label={field('accounts').label} htmlFor="rule-accounts" info="With this off, a payment closes as soon as it is paid and skips the receipt and closure step.">
          <Select value={accounts ? 'yes' : 'no'} onValueChange={(value) => setAccounts(value === 'yes')}>
            <SelectTrigger id="rule-accounts"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="yes">Required</SelectItem>
              <SelectItem value="no">Not required</SelectItem>
            </SelectContent>
          </Select>
        </RpField>
      )}
      <RpField
        label={field('approvers').label}
        htmlFor="rule-approvers"
        required
        className="min-w-0 sm:col-span-2"
        info={mode === 'Parallel' ? 'Everyone listed must approve.' : 'They approve in the order listed. Use the arrows to change it.'}
      >
        <PeopleList id="rule-approvers" label={field('approvers').label} value={approvers} onChange={setApprovers} ordered={mode === 'Sequential'} empty="Nobody chosen yet. At least one is needed." />
      </RpField>
    </FormDialog>
  );
}
