'use client';

/** Settings › Notifications: when a payment's owner is reminded, and by which channel. */

import { useState } from 'react';
import Link from 'next/link';
import { BellRing, CalendarClock, Users } from 'lucide-react';
import { StatusBadge } from '@/components/shared/status-badge';
import { SettingsColumns, SettingsNotice, SettingsSection, SwitchRow } from '@/components/settings/settings-ui';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuthorization } from '@/hooks/useAuthorization';
import { RpField, RpSettingsPage, SaveActions, UnsavedBadge } from './settings-frame';
import { listInWords, notificationState, plural, remindersOn, runDaysInWords } from './settings-summary';
import { useSettingsGroup } from './use-settings-group';

const MAX_DAYS = 365;

/** The day numbers in a comma-separated box, and anything in it that is not one. */
function readDays(text: string, min: number): { days: number[]; wrong: string[] } {
  const parts = text.split(/[,\s]+/).filter(Boolean);
  const valid = (part: string) => /^\d+$/.test(part) && Number(part) >= min && Number(part) <= MAX_DAYS;
  return { days: [...new Set(parts.filter(valid).map(Number))].sort((a, b) => b - a), wrong: parts.filter((part) => !valid(part)) };
}

const problemWith = (wrong: string[], min: number) =>
  wrong.length ? `${listInWords(wrong)} ${wrong.length === 1 ? 'is' : 'are'} not a number of days from ${min} to ${MAX_DAYS}.` : null;

/** Channels that can be stored as on but that nothing in the app sends for this module. */
const NOT_CONNECTED = ['Email', 'WhatsApp and SMS'];

export function NotificationSettings({ organizationId }: { organizationId: string }) {
  const { can } = useAuthorization();
  const canEdit = can('Edit', 'Recurring Payments.Settings');
  const { settings, saved, value, update, reset, save, dirty, loading, failed, saving } = useSettingsGroup(organizationId, 'notifications');
  // The boxes hold what was typed; null shows the stored days.
  const [beforeText, setBeforeText] = useState<string | null>(null);
  const [afterText, setAfterText] = useState<string | null>(null);

  const before = readDays(beforeText ?? saved.daysBefore.join(', '), 0);
  const after = readDays(afterText ?? saved.daysAfter.join(', '), 1);
  // Only what was typed is judged: an older stored list must not hold back the other settings.
  const beforeProblem = beforeText === null ? null : problemWith(before.wrong, 0);
  const afterProblem = afterText === null || value.dailyOverdueEscalation ? null : problemWith(after.wrong, 1);
  const next = {
    ...value,
    daysBefore: beforeText === null ? saved.daysBefore : before.days,
    daysAfter: afterText === null || after.wrong.length ? saved.daysAfter : after.days,
  };
  const changed = dirty || beforeText !== null || afterText !== null;
  const on = remindersOn(value);

  const undo = () => {
    reset();
    setBeforeText(null);
    setAfterText(null);
  };
  const submit = async () => {
    if (await save(next, { title: 'Notifications saved', section: 'notifications' })) undo();
  };

  const { automation } = settings;
  return (
    <RpSettingsPage
      title="Notifications"
      icon={BellRing}
      loading={loading}
      failed={failed}
      readOnly={!canEdit && 'You can view these settings. Changing them needs Edit on Recurring Payments › Settings.'}
      badge={<UnsavedBadge show={changed} />}
      actions={
        canEdit ? <SaveActions dirty={changed} saving={saving} disabled={failed || Boolean(beforeProblem || afterProblem)} onSave={submit} onReset={undo} /> : undefined
      }
    >
      {!automation.enabled ? (
        <SettingsNotice
          tone="warning"
          title="Automatic runs are off, so no reminder goes out by itself"
          action={<Button asChild variant="outline" size="sm"><Link href="/recurring-payments/settings/automation">Automation</Link></Button>}
        >
          Reminders are sent by the daily run. With it off they go out only when somebody presses Run now.
        </SettingsNotice>
      ) : automation.runDays.length < 7 ? (
        <SettingsNotice
          tone="warning"
          title={`The automatic run happens ${automation.runDays.length ? `on ${runDaysInWords(automation.runDays)}` : 'on no day'}`}
          action={<Button asChild variant="outline" size="sm"><Link href="/recurring-payments/settings/automation">Automation</Link></Button>}
        >
          A reminder that falls on another day is not sent.
        </SettingsNotice>
      ) : null}

      <SettingsColumns>
        <SettingsSection title="How people are told" icon={BellRing}>
          <SwitchRow
            label="In the app, with a push to phones and PCs"
            description="The push reaches the devices on which the person allowed notifications."
            checked={on}
            disabled={!canEdit}
            onCheckedChange={(checked) => update({ inApp: checked, push: checked })}
          />
          {NOT_CONNECTED.map((channel) => (
            <div key={channel} className="flex items-center justify-between gap-4 rounded-lg border border-dashed px-3 py-2.5">
              <div className="min-w-0">
                <p className="text-sm font-semibold">{channel}</p>
                <p className="text-xs text-muted-foreground">Nothing sends these for Recurring Payments yet, so there is no switch.</p>
              </div>
              <StatusBadge tone="neutral">Not connected</StatusBadge>
            </div>
          ))}
        </SettingsSection>

        <SettingsSection title="When the owner is reminded" icon={CalendarClock}>
          <RpField label="Days before the due date" htmlFor="days-before" info="Separate the days with commas. 0 is the due date itself." error={beforeProblem}>
            <Input id="days-before" inputMode="numeric" value={beforeText ?? saved.daysBefore.join(', ')} onChange={(event) => setBeforeText(event.target.value)} disabled={!canEdit || !on} aria-invalid={Boolean(beforeProblem) || undefined} />
          </RpField>
          <SwitchRow
            label="Every day once the due date has passed"
            description="Until the payment is paid, closed or cancelled."
            checked={value.dailyOverdueEscalation}
            disabled={!canEdit || !on}
            onCheckedChange={(checked) => update({ dailyOverdueEscalation: checked })}
          />
          <RpField label="Days after the due date" htmlFor="days-after" info="Used only while the daily reminder above is off." error={afterProblem}>
            <Input id="days-after" inputMode="numeric" value={afterText ?? saved.daysAfter.join(', ')} onChange={(event) => setAfterText(event.target.value)} disabled={!canEdit || !on || value.dailyOverdueEscalation} aria-invalid={Boolean(afterProblem) || undefined} />
          </RpField>
          <p className="rounded-lg border bg-muted/40 px-3 py-2.5 text-sm" aria-live="polite">
            {notificationState(next)}
            {on && !next.dailyOverdueEscalation && next.daysAfter.length > 0 ? `, and ${listInWords([...next.daysAfter].sort((a, b) => a - b))} ${next.daysAfter.length === 1 && next.daysAfter[0] === 1 ? 'day' : 'days'} after` : ''}.
          </p>
        </SettingsSection>

        <SettingsSection title="Who is told" icon={Users} contentClassName="space-y-2 text-sm">
          <p><span className="font-semibold">Reminders</span> go to the payment’s owner, or to the backup owner when it has no owner.</p>
          <p><span className="font-semibold">When a payment reaches a step</span>, the people on that step are told straight away. This does not depend on the settings here.</p>
          <p className="text-xs text-muted-foreground">
            {saved.recipients.length ? `The list of recipients once kept here (${plural(saved.recipients.length, 'name')}) was never used and has been taken off the page.` : 'Nobody else is copied in.'}
          </p>
        </SettingsSection>
      </SettingsColumns>
    </RpSettingsPage>
  );
}
