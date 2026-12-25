'use client';

/** The parts of Settings about set-up, cost, service levels and scheduled reports. */

import { useState } from 'react';
import { ListChecks, Loader2, Plus, Trash2 } from 'lucide-react';

import { EmptyState, ErrorNotice } from '@/components/application-update-status/ui';
import { StatusBadge, type StatusTone } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { moment } from '@/lib/server-monitoring/format';
import { REPORT_TYPES, type ReportType } from '@/lib/server-monitoring/ops/reports';
import { EVERY, type Every, type OpsSettings, type ReportPlan } from '@/lib/server-monitoring/ops/settings';
import type { SetupStep, StepState } from '@/lib/server-monitoring/ops/views';

import { Field, Pick } from './app-parts';
import { monitoringGet } from './api';
import { NumberField, Section } from './form-parts';
import { PeopleField } from './people';

const STATE: Record<StepState, { label: string; tone: StatusTone }> = { done: { label: 'Done', tone: 'success' }, todo: { label: 'To do', tone: 'warning' }, optional: { label: 'If wanted', tone: 'info' }, unknown: { label: 'Not known', tone: 'neutral' } };

export function SetupGuide() {
  const [state, setState] = useState<{ steps: SetupStep[] | null; at: number | null; error: string | null; busy: boolean }>({ steps: null, at: null, error: null, busy: false });
  const look = async () => {
    setState((held) => ({ ...held, busy: true, error: null }));
    try {
      const { steps, at } = await monitoringGet<{ steps: SetupStep[]; at: number }>('setup');
      setState({ steps, at, error: null, busy: false });
    } catch (error) {
      setState((held) => ({ ...held, busy: false, error: error instanceof Error ? error.message : 'The check failed.' }));
    }
  };
  return (
    <Section
      title="Set-up"
      info="Ten steps from nothing to a module that watches. They are looked at, and nothing is switched on or changed from here: an administrator of the Google Cloud project runs the commands. The whole guide is docs/server-monitoring.md."
      actions={
        <Button size="sm" variant="outline" disabled={state.busy} onClick={() => void look()}>
          {state.busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <ListChecks className="mr-1.5 h-4 w-4" />}
          Go through the steps
        </Button>
      }
    >
      {state.error ? <ErrorNotice message={state.error} onRetry={() => void look()} /> : null}
      {state.steps ? (
        <>
          <p className="text-sm text-muted-foreground">
            {state.steps.filter((step) => step.state === 'done').length} of {state.steps.length} done, on {moment(state.at)}.
          </p>
          <ol className="divide-y rounded-lg border">
            {state.steps.map((step, index) => (
              <li key={step.key} className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-1 px-3 py-2.5">
                <StatusBadge tone={STATE[step.state].tone} dot className="shrink-0">
                  {STATE[step.state].label}
                </StatusBadge>
                <div className="min-w-0 flex-1 basis-52">
                  <p className="text-sm font-medium text-foreground">
                    {index + 1}. {step.title}
                  </p>
                  <p className="break-words text-xs text-muted-foreground">{step.detail}</p>
                  {step.todo ? <p className="break-words text-xs font-medium text-amber-800">{step.todo}</p> : null}
                  {step.command ? <pre className="mt-1.5 overflow-x-auto whitespace-pre-wrap break-all rounded-md border bg-muted p-2 text-xs">{step.command}</pre> : null}
                </div>
              </li>
            ))}
          </ol>
        </>
      ) : state.error ? null : (
        <p className="text-sm text-muted-foreground">Not looked at since this page was opened.</p>
      )}
    </Section>
  );
}

interface PartProps {
  ops: OpsSettings;
  locked: boolean;
  onChange: (ops: OpsSettings) => void;
}

/** "50, 80, 100" as it is typed: read when it makes sense, and left alone while it does not. */
function Marks({ marks, locked, onChange }: { marks: number[]; locked: boolean; onChange: (marks: number[]) => void }) {
  const [text, setText] = useState(marks.join(', '));
  return (
    <Field id="sm-marks" label="Alerts at, % of the budget">
      <Input
        id="sm-marks"
        className="h-9"
        value={text}
        disabled={locked}
        onChange={(event) => {
          setText(event.target.value);
          onChange(event.target.value.split(/[,;\s]+/).filter(Boolean).map(Number));
        }}
      />
    </Field>
  );
}

export function CostAndLevels({ ops, locked, onChange }: PartProps) {
  const cost = (next: Partial<OpsSettings['cost']>) => onChange({ ...ops, cost: { ...ops.cost, ...next } });
  const levels = (next: Partial<OpsSettings['levels']>) => onChange({ ...ops, levels: { ...ops.levels, ...next } });
  return (
    <Section title="Cost and service levels" info="The table is the one Google Cloud Billing exports to BigQuery. It is read once a day, and a reading that would go over the gigabytes set is refused by Google before it costs anything. Reaching the budget sends an alert and stops nothing.">
      <Field id="sm-table" label="Billing export table (project.dataset.table)">
        <Input id="sm-table" className="h-9" placeholder="project.dataset.gcp_billing_export_v1_XXXXXX_XXXXXX_XXXXXX" value={ops.cost.table} disabled={locked} onChange={(event) => cost({ table: event.target.value.trim() })} />
      </Field>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <NumberField id="sm-budget" label="Monthly budget, in the bill’s currency (0: none)" value={ops.cost.budget} disabled={locked} onChange={(budget) => cost({ budget })} />
        <Marks marks={ops.cost.marks} locked={locked} onChange={(marks) => cost({ marks })} />
        <NumberField id="sm-gigabytes" label="A billing query may read, GB" step="1" value={ops.cost.maxGigabytes} disabled={locked} onChange={(maxGigabytes) => cost({ maxGigabytes })} />
        <NumberField id="sm-uptime" label="Uptime promised, %" value={ops.levels.uptime} disabled={locked} onChange={(uptime) => levels({ uptime })} />
        <NumberField id="sm-reads" label="Database reads a day at most (0: no limit)" step="1" value={ops.levels.dailyReads} disabled={locked} onChange={(dailyReads) => levels({ dailyReads })} />
        <Field id="sm-region" label="Region of Cloud Scheduler">
          <Input id="sm-region" className="h-9" value={ops.schedulerRegion} disabled={locked} onChange={(event) => onChange({ ...ops, schedulerRegion: event.target.value.trim() })} />
        </Field>
      </div>
    </Section>
  );
}

export function ScheduledReports({ ops, locked, canManage, onChange }: PartProps & { canManage: boolean }) {
  const edit = (id: string, next: Partial<ReportPlan>) => onChange({ ...ops, reports: ops.reports.map((plan) => (plan.id === id ? { ...plan, ...next } : plan)) });
  return (
    <Section
      title="Scheduled reports"
      info="Sent by email at about 7 in the morning, about the day, week or month before. Everybody gets the report with what they themselves may see on that day, and needs the permissions Reports › View and Export."
      actions={
        canManage && ops.reports.length < 30 ? (
          <Button size="sm" variant="outline" disabled={locked} onClick={() => onChange({ ...ops, reports: [...ops.reports, { id: `r${Date.now().toString(36)}`, type: 'daily-health', every: 'daily', audience: 'management', recipients: [] }] })}>
            <Plus className="mr-1.5 h-4 w-4" />
            Add report
          </Button>
        ) : null
      }
    >
      {ops.reports.length ? (
        <ul className="flex flex-col divide-y rounded-lg border">
          {ops.reports.map((plan, index) => (
            <li key={plan.id} className="flex min-w-0 flex-col gap-3 p-3">
              <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_1fr_auto]">
                <Pick label={`Report ${index + 1}`} disabled={locked} className="sm:w-full" value={plan.type} onChange={(type) => edit(plan.id, { type: type as ReportType })} options={Object.entries(REPORT_TYPES).map(([value, { title }]) => ({ value, label: title }))} />
                <Pick label={`How often, report ${index + 1}`} disabled={locked} className="sm:w-full" value={plan.every} onChange={(every) => edit(plan.id, { every: every as Every })} options={Object.entries(EVERY).map(([value, label]) => ({ value, label }))} />
                <Pick label={`Written for, report ${index + 1}`} disabled={locked} className="sm:w-full" value={plan.audience} onChange={(audience) => edit(plan.id, { audience: audience as ReportPlan['audience'] })} options={[{ value: 'management', label: 'For management' }, { value: 'technical', label: 'Technical' }]} />
                <Button size="icon" variant="ghost" className="h-9 w-9" aria-label={`Remove report ${index + 1}`} disabled={locked} onClick={() => onChange({ ...ops, reports: ops.reports.filter((item) => item.id !== plan.id) })}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
              <PeopleField label="Sent to" people={plan.recipients} disabled={locked} onChange={(recipients) => edit(plan.id, { recipients })} />
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title="No report is sent by itself" />
      )}
    </Section>
  );
}
