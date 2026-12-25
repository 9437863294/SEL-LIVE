'use client';

/** Server Monitoring › Settings: the connection, the levels, and how collection is doing. */

import { useState, type ReactNode } from 'react';
import { Loader2, PlugZap, Plus, Save, SlidersHorizontal, Trash2 } from 'lucide-react';

import { EmptyState, ErrorNotice, SectionTitle } from '@/components/application-update-status/ui';
import { DataList, type ListColumn } from '@/components/shared/data-list';
import { StatusBadge, type StatusTone } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/hooks/use-toast';
import { count, duration, fullDay, hourName, moment } from '@/lib/server-monitoring/format';
import { REOPEN_RULES, THRESHOLD_KEYS, settingsProblem, type ReopenRule, type MonitoringSettings, type ThresholdKey } from '@/lib/server-monitoring/settings';
import { WEEKDAYS } from '@/lib/server-monitoring/time';
import type { CheckState, CollectionRun, ConnectionCheck, SettingsView } from '@/lib/server-monitoring/types';

import { monitoringGet, monitoringPut, useMonitoring } from './api';
import { MonitoringHeader } from './screen';

const CHECK: Record<CheckState, { tone: StatusTone; label: string }> = { ok: { tone: 'success', label: 'Ready' }, warning: { tone: 'warning', label: 'Check' }, failed: { tone: 'danger', label: 'Not ready' } };
const LEVELS: Record<ThresholdKey, { label: string; unit: string }> = {
  cpu: { label: 'CPU used', unit: '%' },
  memory: { label: 'Memory used', unit: '%' },
  latency: { label: 'Response time P95', unit: 'ms' },
  errors: { label: 'Server errors', unit: '% of requests' },
  instances: { label: 'Instances running', unit: '% of the limit' },
};
const JOBS: Record<string, string> = { 'app-hourly': 'Application', 'hourly-summary': 'Hourly', 'daily-summary': 'Daily' };

function Section({ title, info, actions, children }: { title: string; info?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <Card className="min-w-0">
      <CardContent className="flex flex-col gap-3 p-4 sm:p-5">
        <SectionTitle info={info} actions={actions}>
          {title}
        </SectionTitle>
        {children}
      </CardContent>
    </Card>
  );
}

function Connection() {
  const [state, setState] = useState<{ checks: ConnectionCheck[] | null; error: string | null; busy: boolean }>({ checks: null, error: null, busy: false });
  const check = async () => {
    setState((held) => ({ ...held, busy: true, error: null }));
    try {
      const { checks } = await monitoringGet<{ checks: ConnectionCheck[] }>('connection');
      setState({ checks, error: null, busy: false });
    } catch (error) {
      setState((held) => ({ ...held, error: error instanceof Error ? error.message : 'The check failed.', busy: false }));
    }
  };
  return (
    <Section
      title="Connection"
      info="Tries everything the module needs, reading only. Nothing in Google Cloud is changed from here: access and schedules are set up by an administrator of the project."
      actions={
        <Button size="sm" variant="outline" onClick={() => void check()} disabled={state.busy}>
          {state.busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <PlugZap className="mr-1.5 h-4 w-4" />}
          Check now
        </Button>
      }
    >
      {state.error ? <ErrorNotice message={state.error} onRetry={() => void check()} /> : null}
      {state.checks ? (
        <ul className="divide-y rounded-lg border">
          {state.checks.map((item) => (
            <li key={item.key} className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-1 px-3 py-2.5">
              <StatusBadge tone={CHECK[item.state].tone} dot className="shrink-0">
                {CHECK[item.state].label}
              </StatusBadge>
              <div className="min-w-0 flex-1 basis-52">
                <p className="text-sm font-medium text-foreground">{item.label}</p>
                <p className="break-words text-xs text-muted-foreground">{item.detail}</p>
                {item.fix ? <p className="break-words text-xs font-medium text-amber-800">{item.fix}</p> : null}
              </div>
            </li>
          ))}
        </ul>
      ) : state.error ? null : (
        <p className="text-sm text-muted-foreground">Not checked since this page was opened.</p>
      )}
    </Section>
  );
}

function NumberField({ id, label, value, onChange, disabled, step }: { id: string; label: string; value: number; onChange: (value: number) => void; disabled: boolean; step?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
        {label}
      </label>
      <Input id={id} type="number" inputMode="decimal" step={step ?? 'any'} className="h-9" value={Number.isFinite(value) ? value : ''} disabled={disabled} onChange={(event) => onChange(event.target.value === '' ? Number.NaN : Number(event.target.value))} />
    </div>
  );
}

const HOURS = Array.from({ length: 25 }, (_, hour) => hour);
function HourSelect({ id, label, value, hours, onChange, disabled }: { id: string; label: string; value: number; hours: number[]; onChange: (hour: number) => void; disabled: boolean }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
        {label}
      </label>
      <Select value={String(value)} onValueChange={(next) => onChange(Number(next))} disabled={disabled}>
        <SelectTrigger id={id} className="h-9 text-left">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {hours.map((hour) => (
            <SelectItem key={hour} value={String(hour)}>
              {hour === 24 ? 'Midnight' : hourName(hour)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

const RUN_COLUMNS: Array<ListColumn<CollectionRun & { id: string }>> = [
  { header: 'Started', mobile: 'title', cell: (run) => <span className="font-medium">{moment(run.at)}</span> },
  { header: 'Collection', cell: (run) => JOBS[run.job] ?? run.job },
  { header: 'Result', mobile: 'aside', cell: (run) => <StatusBadge tone={run.ok ? 'success' : 'danger'}>{run.ok ? 'Complete' : 'Not complete'}</StatusBadge> },
  { header: 'Hours stored', align: 'right', cell: (run) => count(run.hours) },
  { header: 'Records read', align: 'right', cell: (run) => count(run.series) },
  { header: 'Took', align: 'right', cell: (run) => duration(run.ms) },
  { header: 'Problem', cell: (run) => run.error ?? 'None' },
];

/** Settings compared as saved: a field cleared while typing is a change too. */
const same = (a: MonitoringSettings, b: MonitoringSettings) => JSON.stringify(a) === JSON.stringify(b);

function Form({ view, onSaved }: { view: SettingsView; onSaved: (view: SettingsView) => void }) {
  const { toast } = useToast();
  const [draft, setDraft] = useState(view.settings);
  const [saving, setSaving] = useState(false);
  const locked = !view.canManage || saving;
  const problem = settingsProblem(draft);
  const dirty = !same(draft, view.settings);
  const set = <K extends keyof MonitoringSettings>(key: K, value: MonitoringSettings[K]) => setDraft((held) => ({ ...held, [key]: value }));
  const setLevel = (key: ThresholdKey, level: 'warn' | 'critical', value: number) => set('thresholds', { ...draft.thresholds, [key]: { ...draft.thresholds[key], [level]: value } });
  const hours = draft.businessHours;
  const names = [...new Set([...view.services.map((service) => service.name), ...(draft.primaryService ? [draft.primaryService] : [])])];

  const save = async () => {
    setSaving(true);
    try {
      onSaved(await monitoringPut<SettingsView>('settings', draft));
      toast({ title: 'Saved', description: 'The new settings apply from the next refresh.' });
    } catch (error) {
      toast({ title: 'Could not save', description: error instanceof Error ? error.message : 'Please try again.', variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Section title="Levels" info="From the warning level a figure shows amber, from the critical level red. System health on the Dashboard is the worst of them.">
        <div className="grid grid-cols-1 gap-x-6 gap-y-4 lg:grid-cols-2">
          {THRESHOLD_KEYS.map((key) => (
            <fieldset key={key} className="min-w-0">
              <legend className="mb-1.5 text-sm font-medium text-foreground">
                {LEVELS[key].label} <span className="text-xs font-normal text-muted-foreground">({LEVELS[key].unit})</span>
              </legend>
              <div className="grid grid-cols-2 gap-2">
                <NumberField id={`sm-${key}-warn`} label="Warning" value={draft.thresholds[key].warn} disabled={locked} onChange={(value) => setLevel(key, 'warn', value)} />
                <NumberField id={`sm-${key}-critical`} label="Critical" value={draft.thresholds[key].critical} disabled={locked} onChange={(value) => setLevel(key, 'critical', value)} />
              </div>
            </fieldset>
          ))}
          <fieldset className="min-w-0">
            <legend className="mb-1.5 text-sm font-medium text-foreground">Enough requests to judge by</legend>
            <NumberField id="sm-min" label="In 15 minutes" value={draft.minRequests} disabled={locked} onChange={(value) => set('minRequests', value)} step="1" />
          </fieldset>
        </div>
      </Section>

      <Section title="Business hours" info="In India time. Load & Peak Times compares the load inside them with the load outside.">
        <div className="grid grid-cols-2 gap-2 sm:max-w-sm">
          <HourSelect id="sm-start" label="From" value={hours.start} hours={HOURS.slice(0, 24)} disabled={locked} onChange={(start) => set('businessHours', { ...hours, start })} />
          <HourSelect id="sm-end" label="To" value={hours.end} hours={HOURS.slice(1)} disabled={locked} onChange={(end) => set('businessHours', { ...hours, end })} />
        </div>
        <fieldset className="flex flex-wrap gap-x-4 gap-y-2">
          <legend className="sr-only">Business days</legend>
          {WEEKDAYS.map((name, day) => (
            <label key={name} className="flex items-center gap-2 text-sm">
              <Checkbox checked={hours.days.includes(day)} disabled={locked} onCheckedChange={(on) => set('businessHours', { ...hours, days: on ? [...hours.days, day].sort() : hours.days.filter((item) => item !== day) })} />
              {name}
            </label>
          ))}
        </fieldset>
      </Section>

      <Section
        title="Google Cloud projects"
        info={`Leave empty to watch the project the app runs in${view.ownProject ? ` (${view.ownProject})` : ''}. Another project must also give this app’s service account the same two viewer roles.`}
        actions={
          view.canManage && draft.projects.length < 5 ? (
            <Button size="sm" variant="outline" disabled={saving} onClick={() => set('projects', [...draft.projects, { id: draft.projects.length ? '' : (view.ownProject ?? ''), environment: 'Production' }])}>
              <Plus className="mr-1.5 h-4 w-4" />
              Add project
            </Button>
          ) : null
        }
      >
        {draft.projects.length ? (
          <ul className="flex flex-col gap-2">
            {draft.projects.map((project, index) => {
              const edit = (next: Partial<typeof project>) => set('projects', draft.projects.map((item, i) => (i === index ? { ...item, ...next } : item)));
              return (
                <li key={index} className="flex min-w-0 items-center gap-2">
                  <Input aria-label={`Project ID ${index + 1}`} placeholder="Project ID" className="h-9 min-w-0 flex-1" value={project.id} disabled={locked} onChange={(event) => edit({ id: event.target.value })} />
                  <Input aria-label={`Environment ${index + 1}`} placeholder="Environment" className="h-9 w-32 sm:w-44" value={project.environment} disabled={locked} onChange={(event) => edit({ environment: event.target.value })} />
                  <Button size="icon" variant="ghost" className="h-9 w-9 shrink-0" aria-label={`Remove project ${index + 1}`} disabled={locked} onClick={() => set('projects', draft.projects.filter((_, i) => i !== index))}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">{view.ownProject ? `Watching ${view.ownProject}, the project the app runs in.` : 'No project is known. Add one.'}</p>
        )}
        {names.length ? (
          <div className="flex min-w-0 flex-col gap-1 sm:max-w-sm">
            <label htmlFor="sm-service" className="text-xs font-medium text-muted-foreground">
              Service the Dashboard opens on
            </label>
            <Select value={draft.primaryService || 'auto'} disabled={locked} onValueChange={(value) => set('primaryService', value === 'auto' ? '' : value)}>
              <SelectTrigger id="sm-service" className="h-9 text-left">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="auto">The one SEL Live runs as</SelectItem>
                {names.map((name) => (
                  <SelectItem key={name} value={name}>
                    {name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}
      </Section>

      <Section title="Application" info="Page speed is measured in browsers, request timelines on the server. Slow and failed requests keep their timeline whatever the share is. A change reaches every server within about ten minutes.">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <NumberField id="sm-browser" label="Browser sessions measured, %" step="1" value={draft.telemetry.browserPercent} disabled={locked} onChange={(browserPercent) => set('telemetry', { ...draft.telemetry, browserPercent })} />
          <NumberField id="sm-trace" label="Requests with a timeline, %" value={draft.telemetry.tracePercent} disabled={locked} onChange={(tracePercent) => set('telemetry', { ...draft.telemetry, tracePercent })} />
          <NumberField id="sm-slow" label="A request is slow from, ms" step="1" value={draft.telemetry.slowMs} disabled={locked} onChange={(slowMs) => set('telemetry', { ...draft.telemetry, slowMs })} />
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor="sm-reopen" className="text-xs font-medium text-muted-foreground">
              Open a resolved error again
            </label>
            <Select value={draft.reopenErrors} disabled={locked} onValueChange={(value) => set('reopenErrors', value as ReopenRule)}>
              <SelectTrigger id="sm-reopen" className="h-9 min-w-0 text-left">
                <span className="truncate">
                  <SelectValue />
                </span>
              </SelectTrigger>
              <SelectContent>
                {Object.entries(REOPEN_RULES).map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </Section>

      <Section title="Refresh and history" info="Hourly figures are needed for any period that starts or ends inside a day. After they are removed, daily figures remain.">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <NumberField id="sm-refresh" label="Auto refresh, seconds" step="1" value={draft.refreshSeconds} disabled={locked} onChange={(value) => set('refreshSeconds', value)} />
          <NumberField id="sm-hourly" label="Keep hourly figures, days" step="1" value={draft.retention.hourlyDays} disabled={locked} onChange={(hourlyDays) => set('retention', { ...draft.retention, hourlyDays })} />
          <NumberField id="sm-daily" label="Keep daily figures, days" step="1" value={draft.retention.dailyDays} disabled={locked} onChange={(dailyDays) => set('retention', { ...draft.retention, dailyDays })} />
          <NumberField id="sm-errors" label="Keep errors, days" step="1" value={draft.retention.errorDays} disabled={locked} onChange={(errorDays) => set('retention', { ...draft.retention, errorDays })} />
        </div>
      </Section>

      {view.canManage ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => void save()} disabled={!dirty || problem !== null || saving}>
            {saving ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Save className="mr-1.5 h-4 w-4" />}
            Save
          </Button>
          <Button size="sm" variant="outline" onClick={() => setDraft(view.settings)} disabled={!dirty || saving}>
            Undo changes
          </Button>
          {dirty && problem ? (
            <p className="text-xs font-medium text-red-700" role="alert">
              {problem}
            </p>
          ) : null}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">Read-only: changing this needs Settings › Manage.</p>
      )}
    </>
  );
}

export default function SettingsScreen() {
  const loaded = useMonitoring<SettingsView>('settings');
  const [saved, setSaved] = useState<SettingsView | null>(null);
  const view = saved ?? loaded.data;
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <MonitoringHeader title="Settings" icon={SlidersHorizontal} crumbs={[{ label: 'Settings' }]} />
      {loaded.error ? <ErrorNotice message={loaded.error} onRetry={loaded.reload} /> : null}
      <Connection />
      {view ? (
        <>
          <Section title="Collection" info="The last runs of the scheduled collection. A run that was not complete is made up for by the next one.">
            <p className="text-sm text-muted-foreground">
              {view.dataFrom ? `History since ${fullDay(view.dataFrom)}.` : 'Nothing collected yet.'}
              {view.backfilling ? ' Earlier days are still being collected.' : ''}
            </p>
            <DataList rows={view.runs.map((run, index) => ({ ...run, id: `${run.at}-${index}` }))} columns={RUN_COLUMNS} dense empty={<EmptyState title="No collection has run yet" />} />
          </Section>
          <Form key={JSON.stringify(view.settings)} view={view} onSaved={setSaved} />
        </>
      ) : loaded.error ? null : (
        <>
          <Skeleton className="h-40 rounded-xl" />
          <Skeleton className="h-64 rounded-xl" />
        </>
      )}
    </div>
  );
}
