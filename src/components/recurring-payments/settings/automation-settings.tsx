'use client';

/** Settings › Automation: when the daily run happens, and (below it) what the last runs did. */

import { Bot, CalendarClock } from 'lucide-react';
import { InfoTip } from '@/components/shared/info-tip';
import { SettingsNotice, SettingsSection, SwitchRow } from '@/components/settings/settings-ui';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuthorization } from '@/hooks/useAuthorization';
import { parseRunTime } from '@/lib/recurring-payments';
import AutomationOperations from '../automation-operations';
import { RpField, RpSettingsPage, SaveActions, UnsavedBadge } from './settings-frame';
import { automationState } from './settings-summary';
import { useSettingsGroup } from './use-settings-group';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const TIMEZONES = [
  { value: 'Asia/Kolkata', label: 'India (Asia/Kolkata)' },
  { value: 'Asia/Dubai', label: 'Dubai (Asia/Dubai)' },
  { value: 'Asia/Singapore', label: 'Singapore (Asia/Singapore)' },
  { value: 'UTC', label: 'UTC' },
];

export function AutomationSettings({ organizationId }: { organizationId: string }) {
  const { can } = useAuthorization();
  const canEdit = can('Edit', 'Recurring Payments.Settings');
  const { settings, saved, value, update, reset, save, dirty, loading, failed, saving } = useSettingsGroup(organizationId, 'automation');

  const problem = parseRunTime(value.runTime) === null
    ? 'Enter a run time.'
    : value.enabled && !value.runDays.length
      ? 'Choose at least one day, or switch automatic runs off.'
      : null;
  const submit = () => save(value, { title: 'Automation saved', section: 'automation' });
  const zones = TIMEZONES.some((zone) => zone.value === value.timezone) ? TIMEZONES : [...TIMEZONES, { value: value.timezone, label: value.timezone }];

  return (
    <RpSettingsPage
      title="Automation"
      icon={Bot}
      loading={loading}
      failed={failed}
      readOnly={!canEdit && 'You can view the schedule. Changing it needs Edit on Recurring Payments › Settings.'}
      badge={<UnsavedBadge show={dirty} />}
      actions={canEdit ? <SaveActions dirty={dirty} saving={saving} disabled={failed || Boolean(problem)} onSave={submit} onReset={reset} /> : undefined}
    >
      <SettingsSection
        title={
          <span className="inline-flex items-center gap-1.5">
            Schedule
            <InfoTip label="About the schedule">
              This is for raising payments and reminders. Expenses is looked at every 15 minutes whatever is set here: approved bills are sent, and what has been paid is read back.
            </InfoTip>
          </span>
        }
        icon={CalendarClock}
      >
        <SwitchRow
          label="Run automatically"
          description="Once on each chosen day: raises the payments that are due to be raised, starts their workflow and sends the day’s reminders."
          checked={value.enabled}
          disabled={!canEdit}
          onCheckedChange={(enabled) => update({ enabled })}
        />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-[10rem_16rem_minmax(0,1fr)]">
          <RpField label="Time" htmlFor="automation-run-time" info="The run starts within 15 minutes of this time.">
            <Input
              id="automation-run-time"
              type="time"
              step={900}
              value={value.runTime}
              disabled={!canEdit}
              onChange={(event) => update({ runTime: event.target.value || value.runTime })}
            />
          </RpField>
          <RpField label="Time zone" htmlFor="automation-timezone">
            <Select value={value.timezone} onValueChange={(timezone) => update({ timezone })} disabled={!canEdit}>
              <SelectTrigger id="automation-timezone"><SelectValue /></SelectTrigger>
              <SelectContent>
                {zones.map((zone) => <SelectItem key={zone.value} value={zone.value}>{zone.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </RpField>
          <div className="min-w-0 sm:col-span-2 lg:col-span-1" role="group" aria-label="Days of the week">
            <p className="mb-1.5 text-sm font-medium leading-none">Days</p>
            <div className="flex flex-wrap gap-1.5">
              {DAYS.map((name, day) => {
                const on = value.runDays.includes(day);
                return (
                  <Button
                    key={name}
                    type="button"
                    size="sm"
                    variant={on ? 'default' : 'outline'}
                    aria-pressed={on}
                    aria-label={name}
                    disabled={!canEdit}
                    className="h-9 w-11 px-0"
                    onClick={() => update({ runDays: on ? value.runDays.filter((item) => item !== day) : [...value.runDays, day].sort((a, b) => a - b) })}
                  >
                    {name.slice(0, 3)}
                  </Button>
                );
              })}
            </div>
          </div>
        </div>
        {problem ? (
          <SettingsNotice tone="danger" title={problem} />
        ) : (
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {value.enabled
              ? `${automationState(value)}. Each master’s own lead time decides how early its next payment is raised.`
              : 'Off. Payments are raised only when somebody presses Generate on a master, Generate all, or Run now below.'}
          </p>
        )}
      </SettingsSection>
      {/* What is saved, not what is being typed: this is what the scheduler works from. */}
      <AutomationOperations automation={saved} sendsBills={settings.expense.autoSend} />
    </RpSettingsPage>
  );
}
