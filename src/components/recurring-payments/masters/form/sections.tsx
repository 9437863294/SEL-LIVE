'use client';

import type { ReactNode } from 'react';
import { BellRing, Building2, CalendarClock, FileText, Repeat2, ShieldCheck, Tags, Trash2, Users, type LucideIcon } from 'lucide-react';
import { SectionHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { BILL_DATE_RULES, DUE_DATE_RULES, normalizeDueDateRule } from '@/lib/recurring-payments';
import { ApprovalRoute } from '../approval-route';
import type { CategoryField } from '../category-fields';
import { chooseHead, headNames, headsInWords, subHeadNames } from '../expense-booking';
import { AMOUNT_TYPES, APPROVAL_OPTIONS, FREQUENCIES } from '../master-sheet';
import { DepartmentSelect, NameSelect } from '../name-select';
import { PersonPicker } from '../person-picker';
import { ChoiceField, DateField, FieldShell, fieldId, ListField, MasterField, NumberField, PersonField, TextField, ToggleField, type FieldProps } from './fields';
import { categoryFieldKey, masterField, SECTION_TITLES, type SectionId } from './form-model';
import { SchedulePreview } from './schedule-preview';

/** The master form's numbered sections. */

export const sectionId = (id: SectionId) => `master-section-${id}`;

const ICONS: Record<SectionId, LucideIcon> = {
  basic: Building2,
  category: Tags,
  period: Repeat2,
  dates: CalendarClock,
  amount: FileText,
  people: Users,
  approval: ShieldCheck,
  reminders: BellRing,
};

const GRID = 'grid grid-cols-1 gap-4 sm:grid-cols-2 min-[1400px]:grid-cols-3';
const WIDE = 'sm:col-span-2 min-[1400px]:col-span-3';

function FormSection({ id, number, info, children }: { id: SectionId; number: number; info?: ReactNode; children: ReactNode }) {
  return (
    // Clear of the app's header when jumped to from the section list.
    <Card id={sectionId(id)} className="min-w-0 scroll-mt-24 p-4 sm:p-5" tabIndex={-1}>
      <SectionHeader icon={ICONS[id]} title={`${number}. ${SECTION_TITLES[id]}`} description={info} descriptionAs="info" />
      {children}
    </Card>
  );
}

export interface SectionProps extends FieldProps {
  number: number;
}

export function BasicSection({ number, ...props }: SectionProps) {
  const { form } = props;
  const { draft, scopes } = form;
  const vendor = draft.vendorName?.trim();
  const isListed = !vendor || !form.vendors.length || form.vendors.some((name) => name.toLowerCase() === vendor.toLowerCase());
  // An inactive project or department that is already on the master stays readable in its box.
  const project = scopes.projects.find((item) => item.id === draft.projectId) ?? scopes.projects.find((item) => Boolean(draft.projectName) && item.projectName === draft.projectName);
  const department = scopes.departments.find((item) => item.id === draft.departmentId) ?? scopes.departments.find((item) => Boolean(draft.department) && item.name === draft.department);
  const projects = project && !scopes.activeProjects.some((item) => item.id === project.id) ? [project, ...scopes.activeProjects] : scopes.activeProjects;
  const departments = department && !scopes.activeDepartments.some((item) => item.id === department.id) ? [department, ...scopes.activeDepartments] : scopes.activeDepartments;
  return (
    <FormSection id="basic" number={number}>
      <div className={GRID}>
        <TextField {...props} name="title" className="sm:col-span-2 min-[1400px]:col-span-2" />
        <MasterField {...props} name="category">
          {(control) => (
            <Select value={draft.category || ''} onValueChange={form.chooseCategory}>
              <SelectTrigger id={control.id} aria-invalid={control.invalid || undefined} aria-describedby={control.describedBy} className="text-left [&>span]:truncate"><SelectValue placeholder="Select a category" /></SelectTrigger>
              <SelectContent>
                {form.categoryNames.map((name) => <SelectItem value={name} key={name}>{name}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
        </MasterField>
        <MasterField {...props} name="vendorName" help="Choose from the vendor list as you type, or enter a new name.">
          {(control) => (
            <>
              <Input id={control.id} list="master-form-vendors" autoComplete="off" value={draft.vendorName || ''} aria-invalid={control.invalid || undefined} aria-required aria-describedby={control.describedBy} onChange={(event) => form.update({ vendorName: event.target.value })} />
              <datalist id="master-form-vendors">
                {form.vendors.map((name) => <option key={name} value={name} />)}
              </datalist>
              {!isListed && <p className="text-xs text-muted-foreground">Not in the vendor list yet.</p>}
            </>
          )}
        </MasterField>
        <TextField {...props} name="accountNumber" />
        <TextField {...props} name="internalReference" />
        {form.organizationName && form.organizationName !== 'default' && (
          <FieldShell id="master-organization" label="Organization">
            <Input id="master-organization" value={form.organizationName} disabled />
          </FieldShell>
        )}
        <TextField {...props} name="branchName" />
        <MasterField {...props} name="projectId">
          {(control) => (
            <Select
              value={project?.id || 'none'}
              onValueChange={(value) => {
                const chosen = scopes.projects.find((item) => item.id === value);
                form.update({ projectId: chosen?.id || '', projectName: chosen?.projectName || '' });
              }}
            >
              <SelectTrigger id={control.id} aria-invalid={control.invalid || undefined} aria-describedby={control.describedBy} className="text-left [&>span]:truncate"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No project</SelectItem>
                {projects.map((item) => <SelectItem value={item.id} key={item.id}>{item.projectName}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
        </MasterField>
        <MasterField {...props} name="departmentId">
          {(control) => (
            <Select
              value={department?.id || 'none'}
              onValueChange={(value) => {
                const chosen = scopes.departments.find((item) => item.id === value);
                form.update({ departmentId: chosen?.id || '', department: chosen?.name || '' });
              }}
            >
              <SelectTrigger id={control.id} aria-invalid={control.invalid || undefined} aria-describedby={control.describedBy} className="text-left [&>span]:truncate"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No department</SelectItem>
                {departments.map((item) => <SelectItem value={item.id} key={item.id}>{item.name}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
        </MasterField>
        <MasterField {...props} name="description" className={WIDE}>
          {(control) => (
            <Textarea id={control.id} rows={3} value={draft.description || ''} aria-invalid={control.invalid || undefined} aria-required={control.required || undefined} aria-describedby={control.describedBy} onChange={(event) => form.update({ description: event.target.value })} />
          )}
        </MasterField>
      </div>
    </FormSection>
  );
}

/** What the chosen category asks for, as set up under Categories. */
export function CategorySection({ number, form, shown }: SectionProps) {
  return (
    <FormSection id="category" number={number} info={`Extra fields set up for “${form.draft.category}” under Categories.`}>
      <div className={GRID}>
        {form.categoryFields.map((item) => <CategoryInput key={item.id} item={item} form={form} shown={shown} />)}
      </div>
    </FormSection>
  );
}

function CategoryInput({ item, form, shown }: FieldProps & { item: CategoryField }) {
  const key = categoryFieldKey(item);
  const id = fieldId(key);
  const value = form.draft.categoryDetails?.[item.id];
  const error = shown.find((problem) => problem.key === key)?.message;
  const set = (next: string | number | boolean) => form.setCategoryDetail(item.id, next);
  if (item.type === 'Checkbox')
    return (
      <div className="flex min-w-0 items-center gap-2 self-end rounded-md border px-3 py-2.5 text-sm">
        <Checkbox id={id} checked={value === true} onCheckedChange={(next) => set(next === true)} />
        <Label htmlFor={id} className="min-w-0 font-normal">{item.label}</Label>
      </div>
    );
  const described = { 'aria-invalid': error ? true : undefined, 'aria-describedby': error ? `${id}-error` : undefined, 'aria-required': item.required || undefined };
  let input: ReactNode;
  if (item.type === 'Dropdown')
    input = (
      <Select value={value ? String(value) : ''} onValueChange={set}>
        <SelectTrigger id={id} aria-invalid={described['aria-invalid']} aria-describedby={described['aria-describedby']} className="text-left [&>span]:truncate"><SelectValue placeholder="Select" /></SelectTrigger>
        <SelectContent>
          {(item.options ?? []).filter(Boolean).map((option) => <SelectItem key={option} value={option}>{option}</SelectItem>)}
        </SelectContent>
      </Select>
    );
  else if (item.type === 'User selector')
    input = <PersonPicker id={id} label={item.label} value={value ? String(value) : ''} onChange={set} users={form.users} noneLabel="Unassigned" invalid={Boolean(error)} describedBy={described['aria-describedby']} />;
  else if (item.type === 'File upload')
    input = (
      <>
        <Input id={id} type="file" accept=".pdf,.jpg,.jpeg,.png,.xlsx,.docx" {...described} onChange={(event) => form.setCategoryFile(item.id, event.target.files?.[0])} />
        {value && <a href={String(value)} target="_blank" rel="noreferrer" className="block text-xs text-primary hover:underline">Open the file attached now</a>}
      </>
    );
  else if (item.type === 'Number' || item.type === 'Currency')
    input = (
      // Cleared is "not entered", which a zero is not.
      <Input id={id} type="number" inputMode="decimal" step="any" value={typeof value === 'number' ? value : ''} {...described} onChange={(event) => set(event.target.value === '' ? '' : Number(event.target.value))} />
    );
  else
    input = (
      <Input id={id} type={item.type === 'Date' ? 'date' : 'text'} list={item.type === 'Vendor selector' ? 'master-form-vendors' : undefined} value={value === undefined ? '' : String(value)} {...described} onChange={(event) => set(event.target.value)} />
    );
  return <FieldShell id={id} label={item.label} required={item.required} error={error}>{input}</FieldShell>;
}

export function PeriodSection({ number, ...props }: SectionProps) {
  return (
    <FormSection id="period" number={number} info="How often a bill comes, and the days each bill covers.">
      <div className={GRID}>
        <ChoiceField {...props} name="frequency" options={FREQUENCIES} value={props.form.draft.frequency} help="Renewable is for a policy or contract taken for a year at a time: each cycle runs a year from the start date." />
        <NumberField {...props} name="customIntervalDays" />
        <DateField {...props} name="startDate" />
        <DateField {...props} name="endDate" help="Leave blank if the agreement has no end. No payment is raised for a period after this date." />
        <NumberField {...props} name="periodAnchorDay" usual={1} help="1 for calendar months. Use 17 for a vendor who bills the 17th to the 16th." />
      </div>
    </FormSection>
  );
}

export function DatesSection({ number, ...props }: SectionProps) {
  const { form } = props;
  const { draft } = form;
  return (
    <FormSection
      id="dates"
      number={number}
      info="Each date follows from the one before: billing period, bill date, due date, overdue date. The payment itself is raised some days before the bill date."
    >
      <div className={GRID}>
        {/* Falls back to the same rule the schedule does, so the box can never show a rule the
            calculation isn't using. */}
        <ChoiceField {...props} name="billDateRule" options={BILL_DATE_RULES} value={draft.billDateRule || 'Start of billing period'} />
        <NumberField {...props} name="billDayOffset" usual={1} help={draft.billDateRule === 'Days before period start' ? 'For anything paid up front: the bill arrives this many days before the period it covers.' : undefined} />
        <ChoiceField {...props} name="dueDateRule" options={DUE_DATE_RULES} value={normalizeDueDateRule(draft.dueDateRule)} />
        <NumberField {...props} name="dueDay" usual={1} />
        <NumberField {...props} name="gracePeriodDays" usual={0} help="A payment counts as overdue only after these days have passed." />
        <NumberField {...props} name="generateLeadDays" usual={7} />
        <ToggleField form={form} name="autoGenerationEnabled" on />
      </div>
      {/* On a wide screen the same preview stays in view beside the form. */}
      <div className="mt-5 border-t pt-4 xl:hidden"><SchedulePreview form={form} /></div>
    </FormSection>
  );
}

export function AmountSection({ number, ...props }: SectionProps) {
  const { form } = props;
  return (
    <FormSection id="amount" number={number}>
      <div className={GRID}>
        <ChoiceField {...props} name="amountType" options={AMOUNT_TYPES} value={form.draft.amountType} help="Fixed: every bill is the same. Variable or Estimated: the amount is only what to expect until the bill comes." />
        <NumberField {...props} name="amount" />
        <NumberField {...props} name="maximumAmount" help="Bills above this are flagged. Leave blank for no limit." />
        <NumberField {...props} name="taxAmount" />
        <NumberField {...props} name="varianceTolerancePercent" usual={20} />
        <TextField {...props} name="costCentre" />
        <TextField {...props} name="ledger" />
        <TextField {...props} name="budgetHead" />
        <ToggleField form={form} name="tdsApplicable" />
        <ToggleField form={form} name="gstApplicable" />
      </div>
      <ExpenseFields {...props} />
    </FormSection>
  );
}

/**
 * What the expense request of each bill is booked to. All of it may stay blank; what is used then is
 * said under the box, worked out as the server will when it raises the request.
 */
function ExpenseFields(props: FieldProps) {
  const { form } = props;
  const { draft, booking, accountHeads, scopes } = form;
  const departmentShown = masterField('expenseDepartmentId', form.field, draft).visible;
  const headsShown = masterField('headOfAccount', form.field, draft).visible;
  if (!departmentShown && !headsShown) return null;
  const departmentName = scopes.departments.find((item) => item.id === booking?.departmentId)?.name;
  return (
    <div className="mt-5 border-t pt-4">
      <SectionHeader
        title="In Expenses"
        description="Once a bill is approved it becomes a request in Expenses, booked to these. Leave them blank to use the master’s department, its category’s heads, and the defaults in Settings › Payment through Expenses."
        descriptionAs="info"
      />
      <div className={GRID}>
        <MasterField {...props} name="expenseDepartmentId">
          {(control) => (
            <>
              <DepartmentSelect
                id={control.id}
                value={draft.expenseDepartmentId}
                departments={scopes.departments}
                noneLabel="Not set here"
                invalid={control.invalid}
                describedBy={control.describedBy}
                onChange={(expenseDepartmentId) => form.update({ expenseDepartmentId })}
              />
              {!draft.expenseDepartmentId && booking && (
                <Fallback none="No department is known yet, so no bill could be sent.">
                  {booking.departmentFrom && `${booking.departmentFrom === 'department' ? 'Its department' : 'Settings default'}: ${departmentName ?? 'not in the list any more'}`}
                </Fallback>
              )}
            </>
          )}
        </MasterField>
        <MasterField {...props} name="headOfAccount">
          {(control) => (
            <>
              <NameSelect
                id={control.id}
                value={draft.headOfAccount}
                names={headNames(accountHeads)}
                noneLabel="Not set here"
                invalid={control.invalid}
                describedBy={control.describedBy}
                onChange={(head) => form.update(chooseHead(accountHeads, head, draft.subHeadOfAccount || ''))}
              />
              {!draft.headOfAccount && booking && (
                <Fallback none="No head is known yet, so no bill could be sent.">
                  {booking.headFrom && `${booking.headFrom === 'category' ? 'Category default' : 'Settings default'}: ${headsInWords(booking)}`}
                </Fallback>
              )}
              {accountHeads.error && <p className="text-xs text-amber-700">The heads in Expenses could not be read. Reload the page to choose one.</p>}
            </>
          )}
        </MasterField>
        <MasterField {...props} name="subHeadOfAccount">
          {(control) => (
            <NameSelect
              id={control.id}
              value={draft.subHeadOfAccount}
              names={subHeadNames(accountHeads, draft.headOfAccount || '')}
              noneLabel="Choose a sub-head"
              invalid={control.invalid}
              describedBy={control.describedBy}
              onChange={(subHeadOfAccount) => form.update({ subHeadOfAccount })}
            />
          )}
        </MasterField>
      </div>
      {booking && !booking.projectId && <p className="mt-3 text-xs text-amber-700">No project is chosen under Basic details. A request needs one, so somebody would have to choose it for every bill.</p>}
    </div>
  );
}

/** What is used while a box is blank, or that nothing is. */
function Fallback({ children, none }: { children: ReactNode; none: string }) {
  return children ? <p className="text-xs text-muted-foreground">{children}</p> : <p className="text-xs text-amber-700">{none}</p>;
}

export function PeopleSection({ number, ...props }: SectionProps) {
  return (
    <FormSection id="people" number={number} info="Who collects the bill, checks it and approves it. It is paid through Expenses, by the people there. A person set on a workflow step in Settings › Workflow comes before the one chosen here.">
      <div className={GRID}>
        <PersonField {...props} name="assignedTo" />
        <PersonField {...props} name="backupAssignedTo" />
        <PersonField {...props} name="verifierId" />
        <PersonField {...props} name="approverId" />
        <PersonField {...props} name="accountsProcessorId" help="Asked only by a workflow step of your own whose name has “processing”, “receipt” or “closure” in it. Paying the bill is not one of them." />
        <PersonField {...props} name="escalationAuthorityId" />
      </div>
    </FormSection>
  );
}

export function ApprovalSection({ number, ...props }: SectionProps) {
  const { form } = props;
  const { draft } = form;
  return (
    <FormSection id="approval" number={number} info="The route below is worked out from the amount, category, project and people entered so far.">
      <div className={GRID}>
        <ChoiceField {...props} name="approvalConfiguration" options={APPROVAL_OPTIONS} value={draft.approvalConfiguration} />
        <MasterField {...props} name="customApprovalRuleId">
          {(control) => (
            <Select value={draft.customApprovalRuleId || ''} onValueChange={(customApprovalRuleId) => form.update({ customApprovalRuleId })}>
              <SelectTrigger id={control.id} aria-invalid={control.invalid || undefined} aria-describedby={control.describedBy} className="text-left [&>span]:truncate"><SelectValue placeholder="Select a rule" /></SelectTrigger>
              <SelectContent>
                {form.approvalRules.filter((rule) => rule.active || rule.id === draft.customApprovalRuleId).map((rule) => <SelectItem value={rule.id} key={rule.id}>{rule.name}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
        </MasterField>
        <ToggleField form={form} name="highVarianceAdditionalApproval" />
      </div>
      <div className="mt-4 rounded-lg border p-3 sm:p-4">
        <ApprovalRoute master={draft} rules={form.approvalRules} steps={form.workflowSteps} users={form.users} />
      </div>
    </FormSection>
  );
}

export function RemindersSection({ number, ...props }: SectionProps) {
  const { form } = props;
  const documents = form.draft.masterDocuments ?? [];
  return (
    <FormSection id="reminders" number={number}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <ListField {...props} name="reminderRecipients" help="Separate names with commas." />
        <ListField {...props} name="escalationRecipients" help="Separate names with commas." />
        <MasterField {...props} name="masterDocuments" help="Agreements and other standing papers. PDF, image, Excel or Word." className="sm:col-span-2">
          {(control) => (
            <>
              <Input
                id={control.id}
                type="file"
                multiple
                accept=".pdf,.jpg,.jpeg,.png,.xlsx,.docx"
                aria-invalid={control.invalid || undefined}
                aria-describedby={control.describedBy}
                onChange={(event) => {
                  // Added to what was chosen before; choosing twice used to replace the first files.
                  const chosen = Array.from(event.target.files ?? []);
                  event.target.value = '';
                  if (chosen.length) form.setFiles((current) => [...current, ...chosen]);
                }}
              />
              {(documents.length > 0 || form.files.length > 0) && (
                <ul className="divide-y rounded-lg border text-sm">
                  {documents.map((document, index) => (
                    <FileLine
                      key={`${document.reference}-${index}`}
                      name={document.fileName || document.documentType}
                      href={document.reference}
                      note={`Version ${document.version}`}
                      onRemove={() => form.update({ masterDocuments: documents.filter((_, at) => at !== index) })}
                    />
                  ))}
                  {form.files.map((file, index) => (
                    <FileLine key={`${file.name}-${index}`} name={file.name} note="Added when you save" onRemove={() => form.setFiles((current) => current.filter((_, at) => at !== index))} />
                  ))}
                </ul>
              )}
            </>
          )}
        </MasterField>
      </div>
    </FormSection>
  );
}

function FileLine({ name, href, note, onRemove }: { name: string; href?: string; note: string; onRemove: () => void }) {
  return (
    <li className="flex items-center gap-3 px-3 py-1.5">
      {href ? <a href={href} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate text-primary hover:underline" title={name}>{name}</a> : <span className="min-w-0 flex-1 truncate" title={name}>{name}</span>}
      <span className="shrink-0 text-xs text-muted-foreground">{note}</span>
      <Button type="button" size="icon" variant="ghost" className="h-8 w-8 shrink-0" aria-label={`Remove ${name}`} onClick={onRemove}>
        <Trash2 className="h-4 w-4" aria-hidden="true" />
      </Button>
    </li>
  );
}
