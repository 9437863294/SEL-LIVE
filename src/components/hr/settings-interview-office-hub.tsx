'use client';

import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { InfoTip } from '@/components/shared/info-tip';
import type { HrInterviewOfficeHubSettings } from '@/lib/hr-requirement';
import { HrSection } from './hr-ui';
import { HrChipToggle } from './hr-multi-picker';

/** Reminder times offered for an interview's panel, in minutes before it starts. */
const REMINDER_PRESETS = [
  { value: 15, label: '15 min' },
  { value: 30, label: '30 min' },
  { value: 60, label: '1 hour' },
  { value: 120, label: '2 hours' },
  { value: 240, label: '4 hours' },
  { value: 1440, label: '1 day' },
  { value: 2880, label: '2 days' },
];

/**
 * HR Settings › Interviews › Office Hub meetings: how each interview becomes an Office Hub meeting —
 * in person with its venue, online with a Google Meet link, or hybrid with both — and who is invited.
 */
export function HrInterviewOfficeHubSettings({
  value,
  onChange,
  canEdit,
  actions,
}: {
  value: HrInterviewOfficeHubSettings;
  onChange: (value: HrInterviewOfficeHubSettings) => void;
  canEdit: boolean;
  actions?: React.ReactNode;
}) {
  const set = <K extends keyof HrInterviewOfficeHubSettings>(key: K, next: HrInterviewOfficeHubSettings[K]) =>
    onChange({ ...value, [key]: next });
  const off = !value.enabled;

  const row = (key: 'enabled' | 'createMeetLink' | 'inviteCandidate' | 'emailInvitations', label: string, tip: string, disabled = false) => (
    <div className="flex items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white px-3 py-2.5">
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="text-sm text-slate-800">{label}</span>
        <InfoTip label={`About “${label}”`}>{tip}</InfoTip>
      </div>
      <Switch checked={Boolean(value[key])} disabled={!canEdit || disabled} aria-label={label} onCheckedChange={next => set(key, next)} />
    </div>
  );

  return (
    <HrSection
      title="Office Hub meetings"
      tip="Each interview can be raised as an Office Hub meeting: in person at the venue, online with a Google Meet link, or hybrid with both. The panel get the invitation, reminders and calendar entry; rescheduling or cancelling the interview moves or cancels the meeting."
      actions={actions}
    >
      <div className="space-y-2">
        {row('enabled', 'Raise an Office Hub meeting for each interview', 'The schedule form can still leave one interview out.')}
        {row(
          'createMeetLink',
          'Create a Google Meet link for online and hybrid interviews',
          'When no link is typed. Uses the scheduler’s connected Google account, or the shared office account (Office Hub › Settings › Google Meet).',
          off,
        )}
        {row(
          'inviteCandidate',
          'Invite the candidate',
          'The candidate is added as a guest by email: on the Google Calendar event for an online meeting, or in Office Hub’s guest email otherwise. Needs an email on the candidate’s record.',
          off,
        )}
        {row(
          'emailInvitations',
          'Email the invitations',
          'Off, the panel are told in SEL Live only and the candidate is not emailed.',
          off,
        )}

        <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2 lg:grid-cols-4">
          <div className="min-w-0">
            <div className="flex h-4 items-center gap-1">
              <Label className="text-xs">Who may join the video call</Label>
            </div>
            <Select value={value.joinAccess} disabled={!canEdit || off} onValueChange={next => set('joinAccess', next as HrInterviewOfficeHubSettings['joinAccess'])}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="invited">Only those invited</SelectItem>
                <SelectItem value="open">Anyone with the link</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="min-w-0 sm:col-span-2">
            <div className="flex h-4 items-center gap-1">
              <Label className="text-xs">Remind the panel</Label>
              <InfoTip label="About the reminders">Tap each time before the interview the panel should be reminded.</InfoTip>
            </div>
            <HrChipToggle
              className="mt-1"
              disabled={!canEdit || off}
              options={[
                ...REMINDER_PRESETS,
                // A saved offset that is not a preset still shows, so it can be switched off.
                ...value.reminderOffsets
                  .filter(minutes => !REMINDER_PRESETS.some(preset => preset.value === minutes))
                  .map(minutes => ({ value: minutes, label: `${minutes} min` })),
              ].sort((a, b) => a.value - b.value)}
              value={value.reminderOffsets}
              onChange={offsets => set('reminderOffsets', offsets)}
            />
          </div>
          <div className="min-w-0">
            <div className="flex h-4 items-center gap-1">
              <Label className="text-xs">Meeting type</Label>
              <InfoTip label="About the meeting type">How the interviews are filed in Office Hub’s registers and reports.</InfoTip>
            </div>
            <Input disabled={!canEdit || off} value={value.meetingType} onChange={event => set('meetingType', event.target.value)} />
          </div>
          <div className="min-w-0">
            <div className="flex h-4 items-center gap-1">
              <Label className="text-xs">Default venue</Label>
              <InfoTip label="About the default venue">Filled in on a new in-person or hybrid interview; it can be changed there.</InfoTip>
            </div>
            <Input disabled={!canEdit} value={value.defaultVenue} placeholder="e.g. Head office, Conference room 2" onChange={event => set('defaultVenue', event.target.value)} />
          </div>
        </div>
      </div>
    </HrSection>
  );
}
