'use client';

/** Server Monitoring › Alerts › Rules and channels: from when, and who is told how. */

import { useState } from 'react';
import { Loader2, Plus, Save, SlidersHorizontal, Trash2 } from 'lucide-react';

import { EmptyState } from '@/components/application-update-status/ui';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { DataList, type ListColumn } from '@/components/shared/data-list';
import { FormDialog } from '@/components/shared/form-dialog';
import { StatusBadge } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { useToast } from '@/hooks/use-toast';
import { count, moment, period, span } from '@/lib/server-monitoring/format';
import { ALERT_KINDS, ALERT_SEVERITIES, ALERT_TYPES, figureText, kindOf, type AlertRule, type AlertSeverity, type AlertType } from '@/lib/server-monitoring/ops/alerts';
import { DEFAULT_OPS, opsProblem, type OpsSettings } from '@/lib/server-monitoring/ops/settings';
import type { AlertSetup } from '@/lib/server-monitoring/ops/views';
import { parseIst, toIstInput } from '@/lib/server-monitoring/time';

import { ALERTS, ALERT_TONE } from './alerts';
import { Field, LINK, Pick } from './app-parts';
import { monitoringPut } from './api';
import { NumberField, Section } from './form-parts';
import { PeopleField } from './people';
import { PlainScreen } from './plain';
import { Notice } from './screen';

type Alerts = OpsSettings['alerts'];
const KINDS_OF_HOOK = { teams: 'Microsoft Teams', slack: 'Slack', custom: 'Another service' } as const;
const limitText = (type: AlertType, rule: Pick<AlertRule, 'threshold'>) => (kindOf(type).limits ? figureText(type, rule.threshold) : 'When it happens');
const Flag = ({ checked, onChange, disabled, children }: { checked: boolean; onChange: (on: boolean) => void; disabled?: boolean; children: string }) => (
  <label className="flex items-center gap-2 text-sm">
    <Checkbox checked={checked} disabled={disabled} onCheckedChange={(on) => onChange(on === true)} />
    {children}
  </label>
);

/** One rule, for all services or for one of them. For one, only what differs is kept. */
function RuleDialog({ type, service, alerts, onClose, onChange }: { type: AlertType; service: string; alerts: Alerts; onClose: () => void; onChange: (alerts: Alerts) => void }) {
  const kind = kindOf(type);
  const general = alerts.rules[type];
  const [rule, setRule] = useState<AlertRule>({ ...general, ...(service ? alerts.services[service]?.[type] : {}) });
  const set = (next: Partial<AlertRule>) => setRule((held) => ({ ...held, ...next }));
  const keep = () => {
    if (!service) return onChange({ ...alerts, rules: { ...alerts.rules, [type]: rule } });
    const own = Object.fromEntries((['on', 'threshold', 'minutes', 'samples'] as const).filter((key) => rule[key] !== general[key]).map((key) => [key, rule[key]]));
    const { [type]: _before, ...others } = alerts.services[service] ?? {};
    const mine = Object.keys(own).length ? { ...others, [type]: own } : others;
    const { [service]: _service, ...rest } = alerts.services;
    onChange({ ...alerts, services: Object.keys(mine).length ? { ...rest, [service]: mine } : rest });
  };
  const next = { ...alerts, rules: { ...alerts.rules, [type]: rule } };
  const problem = opsProblem({ ...DEFAULT_OPS, alerts: { ...next, services: {}, maintenance: [] } });
  return (
    <FormDialog open onOpenChange={(open) => !open && onClose()} title={service ? `${kind.label}, only for ${service}` : kind.label} submitLabel="Apply" submitDisabled={problem !== null} onSubmit={(event) => { event.preventDefault(); keep(); onClose(); }}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-muted-foreground">{kind.help}</p>
        <Flag checked={rule.on} onChange={(on) => set({ on })}>Watch this</Flag>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {kind.limits ? <NumberField id="sm-rule-threshold" label={`An alert from (${kind.unit})`} value={rule.threshold} disabled={!rule.on} onChange={(threshold) => set({ threshold })} /> : null}
          {kind.sustained ? <NumberField id="sm-rule-minutes" label="For at least, minutes" step="1" value={rule.minutes} disabled={!rule.on} onChange={(minutes) => set({ minutes })} /> : null}
          {kind.sustained && !service ? <NumberField id="sm-rule-recover" label="Clears after, good minutes" step="1" value={rule.recoverMinutes} disabled={!rule.on} onChange={(recoverMinutes) => set({ recoverMinutes })} /> : null}
          {kind.sampled ? <NumberField id="sm-rule-samples" label={`Fewest ${kind.sampled}`} step="1" value={rule.samples} disabled={!rule.on} onChange={(samples) => set({ samples })} /> : null}
          {service ? null : (
            <Field id="sm-rule-severity" label="Severity">
              <Pick id="sm-rule-severity" label="Severity" className="sm:w-full" value={rule.severity} onChange={(severity) => set({ severity: severity as AlertSeverity })} options={Object.entries(ALERT_SEVERITIES).map(([value, label]) => ({ value, label }))} />
            </Field>
          )}
        </div>
        {service ? null : <Flag checked={rule.incident} disabled={!rule.on} onChange={(incident) => set({ incident })}>Open an incident with it</Flag>}
        {problem ? <p className="text-xs font-medium text-red-700" role="alert">{problem}</p> : null}
      </div>
    </FormDialog>
  );
}

function MaintenanceDialog({ onClose, onAdd }: { onClose: () => void; onAdd: (window: { from: number; to: number; reason: string }) => void }) {
  const [now] = useState(() => Date.now());
  const [from, setFrom] = useState(toIstInput(now));
  const [to, setTo] = useState(toIstInput(now + 2 * 3_600_000));
  const [reason, setReason] = useState('');
  const [start, end] = [parseIst(from), parseIst(to)];
  const problem = start === null || end === null ? 'Enter both times.' : end <= start ? 'It must end after it starts.' : end - start > 7 * 86_400_000 ? 'A week at most.' : null;
  return (
    <FormDialog open onOpenChange={(open) => !open && onClose()} title="Plan maintenance" submitLabel="Add" submitDisabled={problem !== null} onSubmit={(event) => { event.preventDefault(); if (start !== null && end !== null) onAdd({ from: start, to: end, reason: reason.trim() }); }}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field id="sm-m-from" label="From (India time)"><Input id="sm-m-from" type="datetime-local" value={from} onChange={(event) => setFrom(event.target.value)} /></Field>
        <Field id="sm-m-to" label="To (India time)"><Input id="sm-m-to" type="datetime-local" value={to} onChange={(event) => setTo(event.target.value)} /></Field>
        <div className="sm:col-span-2">
          <Field id="sm-m-reason" label="Reason"><Input id="sm-m-reason" maxLength={200} value={reason} onChange={(event) => setReason(event.target.value)} /></Field>
        </div>
        {problem ? <p className="text-xs font-medium text-red-700 sm:col-span-2" role="alert">{problem}</p> : null}
      </div>
    </FormDialog>
  );
}

function ChannelDialog({ onClose, onSaved }: { onClose: () => void; onSaved: (setup: AlertSetup) => void }) {
  const { toast } = useToast();
  const [kind, setKind] = useState<keyof typeof KINDS_OF_HOOK>('teams');
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      onSaved(await monitoringPut<AlertSetup>('alert-setup', { hook: { kind, name, url } }));
      toast({ title: 'Channel added' });
    } catch (error) {
      toast({ title: 'Could not add', description: error instanceof Error ? error.message : 'Please try again.', variant: 'destructive' });
      setBusy(false);
    }
  };
  return (
    <FormDialog open onOpenChange={(open) => !open && onClose()} title="Add a channel" submitLabel="Add" submitting={busy} submitDisabled={!name.trim() || !url.trim()} onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <div className="flex flex-col gap-4">
        <Field id="sm-h-kind" label="Kind"><Pick id="sm-h-kind" label="Kind" className="sm:w-full" value={kind} onChange={(value) => setKind(value as keyof typeof KINDS_OF_HOOK)} options={Object.entries(KINDS_OF_HOOK).map(([value, label]) => ({ value, label }))} /></Field>
        <Field id="sm-h-name" label="Name"><Input id="sm-h-name" maxLength={60} placeholder="IT operations" value={name} onChange={(event) => setName(event.target.value)} /></Field>
        <Field id="sm-h-url" label="Webhook address"><Input id="sm-h-url" type="password" autoComplete="off" placeholder="https://" value={url} onChange={(event) => setUrl(event.target.value)} /></Field>
        <p className="text-xs text-muted-foreground">Whoever has this address can post to the channel, so it is not shown again after it is added.</p>
      </div>
    </FormDialog>
  );
}

function Form({ setup, onSaved }: { setup: AlertSetup; onSaved: (setup: AlertSetup) => void }) {
  const { toast } = useToast();
  const [draft, setDraft] = useState(setup.settings);
  const [service, setService] = useState('');
  const [open, setOpen] = useState<{ rule?: AlertType; maintenance?: boolean; channel?: boolean; remove?: AlertSetup['hooks'][number] }>({});
  const [busy, setBusy] = useState(false);
  const [now] = useState(() => Date.now());
  const problem = opsProblem({ ...DEFAULT_OPS, alerts: draft });
  const dirty = JSON.stringify(draft) !== JSON.stringify(setup.settings);
  const set = <K extends keyof Alerts>(key: K, value: Alerts[K]) => setDraft((held) => ({ ...held, [key]: value }));
  const save = async () => {
    setBusy(true);
    try {
      onSaved(await monitoringPut<AlertSetup>('alert-setup', { settings: draft }));
      toast({ title: 'Saved', description: 'It applies from the next look, within five minutes.' });
    } catch (error) {
      toast({ title: 'Could not save', description: error instanceof Error ? error.message : 'Please try again.', variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };
  const rows = ALERT_TYPES.filter((type) => !service || kindOf(type).perService).map((type) => ({ id: type, own: service ? draft.services[service]?.[type] : undefined, ...draft.rules[type], ...(service ? draft.services[service]?.[type] : {}) }));
  const columns: Array<ListColumn<(typeof rows)[number]>> = [
    { header: 'What is watched', mobile: 'title', cell: (row) => <button type="button" className={`text-left ${LINK}`} onClick={() => setOpen({ rule: row.id })}>{ALERT_KINDS[row.id].label}</button> },
    { header: 'On', mobile: 'aside', cell: (row) => <StatusBadge tone={row.on ? 'success' : 'neutral'}>{row.on ? 'On' : 'Off'}</StatusBadge> },
    { header: 'An alert from', align: 'right', cell: (row) => <span className="whitespace-nowrap">{limitText(row.id, row)}</span> },
    { header: 'For at least', align: 'right', cell: (row) => (kindOf(row.id).sustained ? span(row.minutes) : 'At once') },
    { header: 'Fewest samples', align: 'right', cell: (row) => (kindOf(row.id).sampled ? count(row.samples) : 'Not needed') },
    { header: 'Severity', cell: (row) => <StatusBadge tone={ALERT_TONE[row.severity]}>{ALERT_SEVERITIES[row.severity]}</StatusBadge> },
    { header: 'Incident', cell: (row) => (row.incident ? 'Opened with it' : 'No') },
    ...(service ? [{ header: 'Differs', cell: (row: (typeof rows)[number]) => (row.own ? 'Yes' : 'No') }] : []),
  ];
  return (
    <>
      <Section title="Rules" info="Press a rule to change it. Rules of one service only hold what differs from the general ones, and only what is looked at for each service can differ." actions={setup.services.length ? <Pick label="Rules for" all="For all services" value={service} onChange={setService} options={setup.services.map((name) => ({ value: name, label: `Only ${name}` }))} className="sm:w-[14rem]" /> : null}>
        <DataList rows={rows} columns={columns} dense />
      </Section>
      <Section title="Who is told" info="Each person is told in the app, on their phone if they use the app there, and by email. They need the permission for Alerts.">
        <PeopleField label="Told of every alert" people={draft.recipients} disabled={busy} onChange={(people) => set('recipients', people)} />
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          <Flag checked={draft.inApp} disabled={busy} onChange={(on) => set('inApp', on)}>In the app and on the phone</Flag>
          <Flag checked={draft.email} disabled={busy} onChange={(on) => set('email', on)}>By email</Flag>
        </div>
        {draft.email && !setup.emailReady ? <Notice tone="amber">This server has no mail account set, so emails cannot be sent.</Notice> : null}
        <PeopleField label="Told as well when nobody takes it on" people={draft.escalateTo} disabled={busy} onChange={(people) => set('escalateTo', people)} />
        <div className="grid grid-cols-1 gap-3 sm:max-w-xl sm:grid-cols-2">
          <NumberField id="sm-escalate" label="Escalate after, minutes (0: never)" step="1" value={draft.escalateMinutes} disabled={busy} onChange={(value) => set('escalateMinutes', value)} />
          <NumberField id="sm-cooldown" label="Same alert again: quiet for, minutes" step="1" value={draft.cooldownMinutes} disabled={busy} onChange={(value) => set('cooldownMinutes', value)} />
        </div>
      </Section>
      <Section
        title="Maintenance"
        info="Within these times alerts are kept, and nobody is told."
        actions={
          <Button size="sm" variant="outline" disabled={busy} onClick={() => setOpen({ maintenance: true })}>
            <Plus className="mr-1.5 h-4 w-4" />
            Plan
          </Button>
        }
      >
        <DataList
          rows={[...draft.maintenance].sort((a, b) => b.from - a.from)}
          columns={[
            { header: 'When', mobile: 'title', cell: (row) => <span className="font-medium">{period(row.from, row.to)}</span> },
            { header: 'Reason', cell: (row) => row.reason || 'None given' },
            { header: 'Status', mobile: 'aside', cell: (row) => (now >= row.to ? 'Over' : now >= row.from ? 'Going on' : 'Planned') },
            { header: 'Remove', align: 'right', cell: (row) => <Button size="icon" variant="ghost" className="h-8 w-8" disabled={busy} aria-label={`Remove the maintenance of ${moment(row.from)}`} onClick={() => set('maintenance', draft.maintenance.filter((item) => item.id !== row.id))}><Trash2 className="h-4 w-4" /></Button> },
          ]}
          dense
          empty={<EmptyState title="Nothing planned" />}
        />
      </Section>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={!dirty || problem !== null || busy} onClick={() => void save()}>
          {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Save className="mr-1.5 h-4 w-4" />}
          Save
        </Button>
        <Button size="sm" variant="outline" disabled={!dirty || busy} onClick={() => setDraft(setup.settings)}>
          Undo changes
        </Button>
        {dirty && problem ? <p className="text-xs font-medium text-red-700" role="alert">{problem}</p> : dirty ? <p className="text-xs text-muted-foreground">Not saved yet.</p> : null}
      </div>
      <Section
        title="Other channels"
        info="Microsoft Teams, Slack or any service that takes a webhook. Every alert is posted there. Added and removed at once, without Save."
        actions={
          <Button size="sm" variant="outline" onClick={() => setOpen({ channel: true })}>
            <Plus className="mr-1.5 h-4 w-4" />
            Add channel
          </Button>
        }
      >
        <DataList
          rows={setup.hooks}
          columns={[
            { header: 'Name', mobile: 'title', cell: (row) => <span className="font-medium">{row.name}</span> },
            { header: 'Kind', cell: (row) => KINDS_OF_HOOK[row.kind as keyof typeof KINDS_OF_HOOK] ?? row.kind },
            { header: 'Server', cell: (row) => <span className="break-all">{row.host}</span> },
            { header: 'Remove', align: 'right', cell: (row) => <Button size="icon" variant="ghost" className="h-8 w-8" aria-label={`Remove ${row.name}`} onClick={() => setOpen({ remove: row })}><Trash2 className="h-4 w-4" /></Button> },
          ]}
          dense
          empty={<EmptyState title="No other channel" />}
        />
      </Section>
      {open.rule ? <RuleDialog type={open.rule} service={service} alerts={draft} onClose={() => setOpen({})} onChange={setDraft} /> : null}
      {open.maintenance ? <MaintenanceDialog onClose={() => setOpen({})} onAdd={(window) => { set('maintenance', [...draft.maintenance, { id: `m${window.from}_${draft.maintenance.length}`, ...window }]); setOpen({}); }} /> : null}
      {open.channel ? <ChannelDialog onClose={() => setOpen({})} onSaved={(next) => { onSaved(next); setOpen({}); }} /> : null}
      <ConfirmDialog
        open={open.remove !== undefined}
        onOpenChange={(on) => !on && setOpen({})}
        title={`Remove ${open.remove?.name ?? ''}?`}
        description="No alert is posted there any more. To use it again, its address has to be entered again."
        confirmLabel="Remove"
        destructive
        onConfirm={async () => {
          try {
            onSaved(await monitoringPut<AlertSetup>('alert-setup', { removeHook: open.remove!.id }));
            setOpen({});
          } catch (error) {
            toast({ title: 'Could not remove', description: error instanceof Error ? error.message : 'Please try again.', variant: 'destructive' });
          }
        }}
      />
    </>
  );
}

/** What was saved replaces what was loaded, until it is loaded again. Unsaved rules stay unless the stored ones changed. */
function Loaded({ data }: { data: AlertSetup }) {
  const [held, setHeld] = useState({ data, saved: null as AlertSetup | null });
  if (held.data !== data) setHeld({ data, saved: null });
  const setup = (held.data === data ? held.saved : null) ?? data;
  return <Form key={JSON.stringify(setup.settings)} setup={setup} onSaved={(saved) => setHeld({ data, saved })} />;
}

export default function AlertRulesScreen() {
  return (
    <PlainScreen<AlertSetup> path="alert-setup" title="Rules and channels" icon={SlidersHorizontal} crumbs={[{ label: 'Alerts', href: ALERTS }, { label: 'Rules and channels' }]} backFallback={ALERTS}>
      {(data) => <Loaded data={data} />}
    </PlainScreen>
  );
}
