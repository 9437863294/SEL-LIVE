'use client';

import { useState, type ComponentType, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle, CheckCircle2, Loader2, Repeat2, Save } from 'lucide-react';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { PageHeader } from '@/components/shared/page-header';
import { StatusBadge } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useBackNavigation } from '@/hooks/use-back-navigation';
import { fieldId } from './masters/form/fields';
import { SECTION_TITLES, type FormProblem, type SectionId } from './masters/form/form-model';
import { SchedulePreview } from './masters/form/schedule-preview';
import { AmountSection, ApprovalSection, BasicSection, CategorySection, DatesSection, PeopleSection, PeriodSection, RemindersSection, sectionId, type SectionProps } from './masters/form/sections';
import { useMasterForm, type SaveIntent } from './masters/form/use-master-form';
import { countOf } from './masters/master-utils';

const SECTIONS: Array<{ id: SectionId; Section: ComponentType<SectionProps> }> = [
  { id: 'basic', Section: BasicSection },
  { id: 'category', Section: CategorySection },
  { id: 'period', Section: PeriodSection },
  { id: 'dates', Section: DatesSection },
  { id: 'amount', Section: AmountSection },
  { id: 'people', Section: PeopleSection },
  { id: 'approval', Section: ApprovalSection },
  { id: 'reminders', Section: RemindersSection },
];
const NONE: FormProblem[] = [];

const goToSection = (id: SectionId) => {
  const section = document.getElementById(sectionId(id));
  section?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  section?.focus({ preventScroll: true });
};
const goToProblem = (problem: FormProblem) => {
  const field = document.getElementById(fieldId(problem.key));
  if (!field) return goToSection(problem.section);
  field.scrollIntoView({ behavior: 'smooth', block: 'center' });
  field.focus({ preventScroll: true });
};

export default function RecurringMasterFormPage({ masterId }: { masterId?: string }) {
  const router = useRouter();
  const { can } = useAuthorization();
  const form = useMasterForm(masterId);
  const back = useBackNavigation(masterId ? `/recurring-payments/masters/${masterId}` : '/recurring-payments/masters', { replace: true, followReturnTo: false });
  // Errors sit under their fields only once a save was tried; the list beside the form shows what
  // is still to fill in from the start.
  const [tried, setTried] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [drafting, setDrafting] = useState(false);

  if (form.state === 'loading')
    return (
      <div className="flex min-h-[50vh] items-center justify-center" role="status" aria-label="Loading the master">
        <Loader2 className="h-7 w-7 animate-spin text-muted-foreground" aria-hidden="true" />
      </div>
    );
  if (form.state === 'missing' || form.state === 'failed')
    return (
      <Card>
        <CardContent className="space-y-4 py-16 text-center text-sm text-muted-foreground">
          <p>
            {form.state === 'missing'
              ? 'This master was not found, has been archived, or belongs to another organization, so it can’t be edited.'
              : 'This master could not be read. Check your connection, or that you still have access, and refresh the page.'}
          </p>
          <Button asChild variant="outline"><Link href="/recurring-payments/masters">All masters</Link></Button>
        </CardContent>
      </Card>
    );
  if (!can(masterId ? 'Edit' : 'Add', 'Recurring Payments.Recurring Masters'))
    return (
      <Card>
        <CardContent className="space-y-4 py-16 text-center text-sm text-muted-foreground">
          <p>You do not have permission to {masterId ? 'edit' : 'add'} a recurring master.</p>
          <Button asChild variant="outline"><Link href="/recurring-payments/masters">All masters</Link></Button>
        </CardContent>
      </Card>
    );

  const { problems, saving, loaded } = form;
  const status = loaded.status || 'Draft';
  const sections = SECTIONS.filter((section) => section.id !== 'category' || form.categoryFields.length > 0);

  async function run(intent: SaveIntent) {
    const id = await form.save(intent);
    if (id) router.push(`/recurring-payments/masters/${id}`);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const button = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const intent = (button?.value || (masterId ? 'save' : 'draft')) as SaveIntent;
    if (problems.length) {
      setTried(true);
      goToProblem(problems[0]);
      return;
    }
    // Taking a running master back to draft stops its payments, so it is asked first.
    if (masterId && intent === 'draft' && status !== 'Draft') setDrafting(true);
    else void run(intent);
  }

  const leave = () => (form.dirty ? setLeaving(true) : back.go());

  return (
    <div className="space-y-4">
      <PageHeader
        icon={Repeat2}
        breadcrumbs={[
          { label: 'Recurring Payments', href: '/recurring-payments' },
          { label: 'Recurring Masters', href: '/recurring-payments/masters' },
          ...(masterId ? [{ label: loaded.title || 'Master', href: `/recurring-payments/masters/${masterId}` }] : []),
        ]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={(event) => {
          if (!form.dirty) return back.onClick(event);
          // A Ctrl- or middle-click opens another tab and leaves this one, and its work, alone.
          if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          setLeaving(true);
        }}
        title={masterId ? 'Edit Recurring Master' : 'New Recurring Master'}
        badge={masterId ? <StatusBadge status={status} /> : undefined}
      />

      {/* Checked by `masterProblems`, which can say which section a hidden field is in; the browser's
          own bubbles cannot. */}
      <form onSubmit={submit} noValidate>
        <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_19rem]">
          <div className="min-w-0 space-y-4">
            {sections.map(({ id, Section }, index) => <Section key={id} number={index + 1} form={form} shown={tried ? problems : NONE} />)}
          </div>
          <aside aria-label="Sections and preview" className="hidden min-w-0 xl:sticky xl:top-[calc(var(--app-header-offset,4rem)+1rem)] xl:block">
            <Card className="max-h-[calc(100vh-var(--app-header-offset,4rem)-7rem)] space-y-4 overflow-y-auto p-4">
              <nav aria-label="Form sections">
                <ol className="space-y-0.5 text-sm">
                  {sections.map(({ id }, index) => {
                    const left = problems.filter((problem) => problem.section === id).length;
                    return (
                      <li key={id}>
                        <button type="button" onClick={() => goToSection(id)} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                          <span className="w-4 shrink-0 text-right tabular-nums text-muted-foreground">{index + 1}</span>
                          <span className="min-w-0 flex-1 truncate">{SECTION_TITLES[id]}</span>
                          {left ? <span className="shrink-0 text-xs font-medium text-amber-700">{left} left</span> : <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-label="Complete" />}
                        </button>
                      </li>
                    );
                  })}
                </ol>
              </nav>
              <div className="border-t pt-4"><SchedulePreview form={form} /></div>
            </Card>
          </aside>
        </div>

        <div className="hr-sticky-actions sticky bottom-0 z-10 mt-4 space-y-2 rounded-t-xl border bg-background/95 px-3 py-3 backdrop-blur sm:px-4">
          {problems.length > 0 ? (
            <div className="flex items-start gap-2 text-sm" role={tried ? 'alert' : undefined}>
              <AlertCircle className={`mt-0.5 h-4 w-4 shrink-0 ${tried ? 'text-destructive' : 'text-amber-600'}`} aria-hidden="true" />
              <p className="min-w-0">
                <span className="font-medium">{countOf(problems.length, 'field')} to complete: </span>
                {problems.slice(0, 6).map((problem, index) => (
                  <span key={problem.key}>
                    {index > 0 && ', '}
                    <button type="button" className="underline underline-offset-2 hover:text-primary" title={problem.message} onClick={() => { setTried(true); goToProblem(problem); }}>{problem.label}</button>
                  </span>
                ))}
                {problems.length > 6 ? ` and ${problems.length - 6} more` : ''}
              </p>
            </div>
          ) : null}
          <div className="flex flex-wrap items-center justify-end gap-2">
            {form.dirty && <span className="mr-auto text-xs text-muted-foreground">Not saved yet</span>}
            <Button type="button" variant="outline" onClick={leave} disabled={saving}>Cancel</Button>
            {/* First submit button in DOM order, so pressing Enter in a field saves without changing
                the master's status (shown last, through `order`). */}
            {masterId && (
              <Button type="submit" value="save" disabled={saving} className="order-last">
                {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <Save className="mr-2 h-4 w-4" aria-hidden="true" />}
                Save changes
              </Button>
            )}
            {/* On a draft it would do what Save changes does; so would "activate" on an active one. */}
            {(!masterId || status !== 'Draft') && (
              <Button type="submit" value="draft" variant="outline" disabled={saving}>{masterId ? 'Back to draft' : 'Save as draft'}</Button>
            )}
            {(!masterId || status !== 'Active') && (
              <Button type="submit" value="active" variant="outline" disabled={saving}>Save and activate</Button>
            )}
            {!masterId && (
              <Button type="submit" value="generate" disabled={saving}>
                {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                Save and generate first payment
              </Button>
            )}
          </div>
        </div>
      </form>

      <ConfirmDialog open={leaving} onOpenChange={setLeaving} title="Leave without saving?" description="What you entered or changed here will be lost." confirmLabel="Leave" cancelLabel="Stay" onConfirm={() => back.go()} />
      <ConfirmDialog
        open={drafting}
        onOpenChange={setDrafting}
        title={`Take ${loaded.title || 'this master'} back to draft?`}
        description="Your changes are saved, and no new payments are raised until it is activated again."
        confirmLabel="Back to draft"
        onConfirm={() => run('draft')}
      />
    </div>
  );
}
