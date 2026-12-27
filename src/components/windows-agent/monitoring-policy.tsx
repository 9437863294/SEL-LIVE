'use client';

import { useState, type ReactNode } from 'react';
import { Check, Eye, EyeOff, Settings2, ShieldCheck } from 'lucide-react';

import { HrLoader } from '@/components/hr/hr-ui';
import { InfoTip } from '@/components/shared/info-tip';
import { SectionHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { hasPermission } from '@/lib/access-control';
import { DEFAULT_MONITORING_DISCLOSURE, WINDOWS_AGENT_RESOURCES } from '@/lib/windows-agent';
import { fetchSettings, saveSettings, type WindowsAgentUiSettings } from '@/lib/windows-agent-service';
import { cn } from '@/lib/utils';
import { useWindowsAgent, useWindowsAgentAction, useWindowsAgentQuery } from './hooks';
import { AgentHeader, LoadFailed } from './ui';

/**
 * §52's monitoring policy — the page an employee can always open.
 *
 * ── The lists are code, not content ────────────────────────────────────────────────────────────
 *
 * An administrator can write the covering statement. They cannot edit the "collected" and "never
 * collected" lists, and that is the point of the page rather than a limitation of it. Those lists
 * come from `DEFAULT_MONITORING_DISCLOSURE`, which the agent's own status window also renders and
 * which the ingest route enforces — so the page cannot come to disagree with what the software
 * does. A monitoring disclosure that an administrator can freely rewrite is a marketing document,
 * and an employee reading one has no reason to believe it.
 *
 * If the agent ever started capturing something new, that constant would have to change in the
 * same commit, and this page would say so the moment it deployed.
 *
 * ── Why it is ungated ──────────────────────────────────────────────────────────────────────────
 *
 * Every other page in the module needs a permission. This one needs none: the people with the
 * strongest claim to read it are precisely the ones with no administrative access. Gating it
 * would mean the only people who could see what was being collected were the people doing the
 * collecting.
 */
export function MonitoringPolicyPage() {
  const { viewer, loading } = useWindowsAgent();
  const canEdit = hasPermission(viewer.permissions, WINDOWS_AGENT_RESOURCES.monitoringPolicy, 'Edit');
  const settings = useWindowsAgentQuery('Loading the monitoring policy', fetchSettings, [], { enabled: !loading });

  if (loading) return <HrLoader label="Loading the monitoring policy" />;

  return (
    <div className="space-y-5">
      <AgentHeader title="What is recorded" icon={ShieldCheck} />

      {/* What was saved, never what is being typed in the editor below. */}
      {settings.data?.monitoringPolicyText ? (
        <Card>
          <CardContent className="p-4 sm:p-5">
            <SectionHeader title="Company statement" className="mb-2" />
            <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{settings.data.monitoringPolicyText}</p>
          </CardContent>
        </Card>
      ) : null}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Disclosure title="Recorded" note="While you are signed in on a company computer." icon={Eye} lines={DEFAULT_MONITORING_DISCLOSURE.collected} mark={<Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden />} />
        <Disclosure title="Never recorded" note="This is not a setting: the agent contains no code to do any of these." icon={EyeOff} lines={DEFAULT_MONITORING_DISCLOSURE.neverCollected} mark={<Dash className="bg-emerald-500" />} />
      </div>

      <Disclosure
        title="Only if your organisation turns it on"
        note={
          <>
            To see which of these are on for your computer, hold Shift, right-click the SEL LIVE icon beside the clock, and open <strong>Agent status</strong>.
          </>
        }
        icon={Settings2}
        lines={DEFAULT_MONITORING_DISCLOSURE.optional}
        mark={<Dash className="bg-amber-400" />}
      />

      <Card>
        <CardContent className="p-4 sm:p-5">
          <SectionHeader title="How long it is kept" className="mb-2" />
          <ul className="space-y-2 text-sm">
            <li>
              <strong>The detailed timeline</strong> — which program, at which minute — is deleted after the period your organisation has set, 90 days unless it was changed.
            </li>
            <li>
              <strong>Daily totals and attendance</strong> are kept, because the attendance record is built from them.
            </li>
            <li>
              <strong>What administrators did</strong> in this module is kept for good.
            </li>
          </ul>
        </CardContent>
      </Card>

      {canEdit ? (
        settings.error ? (
          <LoadFailed error={settings.error} onRetry={settings.refresh} />
        ) : settings.data ? (
          // A new form for each saved version, so it always starts from what is stored.
          <SettingsEditor key={JSON.stringify(settings.data)} saved={settings.data} onSaved={settings.refresh} />
        ) : (
          <HrLoader />
        )
      ) : null}
    </div>
  );
}

function Dash({ className }: { className: string }) {
  return <span className={cn('mt-2 h-1 w-3 shrink-0 rounded-full', className)} aria-hidden />;
}

function Disclosure({ title, note, icon, lines, mark }: { title: string; note: ReactNode; icon: typeof Eye; lines: readonly string[]; mark: ReactNode }) {
  return (
    <Card>
      <CardContent className="p-4 sm:p-5">
        <SectionHeader title={title} description={note} icon={icon} />
        <ul className="space-y-2">
          {lines.map((line) => (
            <li key={line} className="flex items-start gap-2 text-sm">
              {mark}
              <span className="min-w-0">{line}</span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

/** Mounted only once the stored settings have been read, so saving can never replace a statement nobody saw. */
function SettingsEditor({ saved, onSaved }: { saved: WindowsAgentUiSettings; onSaved: () => void }) {
  const { actor, refresh } = useWindowsAgent();
  const { run, pending } = useWindowsAgentAction();
  const [statement, setStatement] = useState(saved.monitoringPolicyText ?? '');
  const [selfView, setSelfView] = useState(saved.employeeSelfViewEnabled);
  const [hours, setHours] = useState(String(saved.minimumFullDaySeconds / 3600));

  const fullDay = Number(hours);
  const hoursProblem = !hours.trim() || !Number.isFinite(fullDay) || fullDay < 0.5 || fullDay > 24 ? 'Enter 0.5 to 24 hours.' : fullDay * 4 !== Math.round(fullDay * 4) ? 'Use quarter hours, such as 7.75.' : null;
  const next: WindowsAgentUiSettings = {
    employeeSelfViewEnabled: selfView,
    monitoringPolicyText: statement.trim() || null,
    minimumFullDaySeconds: hoursProblem ? saved.minimumFullDaySeconds : Math.round(fullDay * 3600),
  };
  const dirty =
    hoursProblem !== null ||
    next.employeeSelfViewEnabled !== saved.employeeSelfViewEnabled ||
    next.monitoringPolicyText !== (saved.monitoringPolicyText?.trim() || null) ||
    next.minimumFullDaySeconds !== saved.minimumFullDaySeconds;

  return (
    <Card>
      <CardContent className="space-y-4 p-4 sm:p-5">
        <SectionHeader
          title="Settings"
          icon={Settings2}
          description="You can add a statement above the lists and decide what employees see. The lists themselves cannot be edited: they describe what the software does."
          descriptionAs="info"
          className="mb-0"
        />

        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5">
            <Label htmlFor="wa-statement">Company statement</Label>
            <InfoTip label="About the company statement">Shown to everybody at the top of this page. Say why the agent is installed, whom to ask, and which company policy governs it.</InfoTip>
          </div>
          <Textarea id="wa-statement" value={statement} onChange={(event) => setStatement(event.target.value)} rows={5} placeholder="No statement yet" />
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5">
            <Label htmlFor="wa-full-day">Hours that count as a full day</Label>
            <InfoTip label="About a full day">Attendance shows “Short Duration” for a finished day signed in for less than this.</InfoTip>
          </div>
          <Input id="wa-full-day" type="number" inputMode="decimal" min={0.5} max={24} step={0.25} className="w-28" value={hours} onChange={(event) => setHours(event.target.value)} aria-invalid={hoursProblem !== null} aria-describedby={hoursProblem ? 'wa-full-day-problem' : undefined} />
          {hoursProblem ? (
            <p id="wa-full-day-problem" className="text-xs text-destructive">
              {hoursProblem}
            </p>
          ) : null}
        </div>

        <div className="flex items-center justify-between gap-4 rounded-md border p-3">
          <div className="flex min-w-0 items-center gap-1.5">
            <Label htmlFor="wa-self-view">Employees can open their own activity</Label>
            <InfoTip label="About employees’ own activity">On unless you switch it off. When it is off, an employee can read this page but not see what was recorded about them.</InfoTip>
          </div>
          <Switch id="wa-self-view" checked={selfView} onCheckedChange={setSelfView} />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            disabled={pending || !dirty || hoursProblem !== null}
            onClick={async () => {
              const ok = await run('Settings saved', () => saveSettings(actor, next, saved));
              if (!ok) return;
              onSaved();
              // The rest of the module reads these from the shared context.
              refresh();
            }}
          >
            Save
          </Button>
          <Button
            variant="outline"
            disabled={pending || !dirty}
            onClick={() => {
              setStatement(saved.monitoringPolicyText ?? '');
              setSelfView(saved.employeeSelfViewEnabled);
              setHours(String(saved.minimumFullDaySeconds / 3600));
            }}
          >
            Discard
          </Button>
          {dirty ? <span className="text-xs text-muted-foreground">Not saved yet</span> : null}
        </div>
      </CardContent>
    </Card>
  );
}
