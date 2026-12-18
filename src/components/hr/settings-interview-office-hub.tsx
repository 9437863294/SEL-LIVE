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

/** The schedule form's starting answer to "send the meeting link to the candidate?". */
const LINK_DEFAULTS: Array<{ value: HrInterviewOfficeHubSettings['candidateLinkDefault']; label: string }> = [
  { value: 'auto', label: 'Automatic — only when they join remotely' },
  { value: 'ask', label: 'Ask every time' },
  { value: 'always', label: 'Always' },
  { value: 'never', label: 'Never' },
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
          'Email the candidate by default',
          'Where the schedule form starts. On: the candidate is emailed the date, time and venue, and the meeting link when the answer below says so. Off: the form starts at “Don’t email”. Either way the scheduler can change it for one interview. Needs an email on the candidate’s record.',
          off,
        )}
        {row(
          'emailInvitations',
          'Email the panel',
          'Off, the panel are told in SEL Live only. The candidate’s email follows the schedule form’s own question, not this switch.',
          off,
        )}

        <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2 lg:grid-cols-3">
          <div className="min-w-0">
            <div className="flex h-4 items-center gap-1">
              <Label className="text-xs">Send the meeting link to the candidate</Label>
              <InfoTip label="About sending the link to the candidate">
                How the schedule form answers “send the meeting link to the candidate?” before anyone changes it. Automatic sends it when the candidate joins remotely and keeps it back when they come to the office while part of the panel joins by video. Ask every time leaves it unanswered, so the scheduler must choose.
              </InfoTip>
            </div>
            <Select
              value={value.candidateLinkDefault}
              disabled={!canEdit || off}
              onValueChange={next => set('candidateLinkDefault', next as HrInterviewOfficeHubSettings['candidateLinkDefault'])}
            >
              <SelectTrigger className="text-left [&>span]:truncate"><SelectValue /></SelectTrigger>
              <SelectContent>
                {LINK_DEFAULTS.map(option => (
                  <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="min-w-0">
            <div className="flex h-4 items-center gap-1">
              <Label className="text-xs">Candidate joins by default</Label>
              <InfoTip label="About where the candidate joins">Where the candidate sits on a new interview held both at the office and remotely. It can be changed on the schedule form.</InfoTip>
            </div>
            <Select
              value={value.defaultCandidateAttendance}
              disabled={!canEdit}
              onValueChange={next => set('defaultCandidateAttendance', next as HrInterviewOfficeHubSettings['defaultCandidateAttendance'])}
            >
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="office">At office</SelectItem>
                <SelectItem value="remote">Remote</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="min-w-0">
            <div className="flex h-4 items-center gap-1">
              <Label className="text-xs">Panel joins by default</Label>
              <InfoTip label="About where the panel joins">Where each interviewer sits on a new interview held both at the office and remotely, before the scheduler changes it person by person.</InfoTip>
            </div>
            <Select
              value={value.defaultPanelAttendance}
              disabled={!canEdit}
              onValueChange={next => set('defaultPanelAttendance', next as HrInterviewOfficeHubSettings['defaultPanelAttendance'])}
            >
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="office">At office</SelectItem>
                <SelectItem value="remote">Remote</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="min-w-0 sm:col-span-2 lg:col-span-3">
            <div className="flex h-4 items-center gap-1">
              <Label className="text-xs">Candidate’s email title</Label>
              <InfoTip label="About the candidate’s email title">
                What the candidate’s invitation calls the interview, instead of the panel’s “Interview: candidate — round”. Fill-ins: {'{designation}'} {'{round}'} {'{candidate}'} {'{requirement}'}.
              </InfoTip>
            </div>
            <Input
              disabled={!canEdit || off}
              value={value.candidateEmailTitle}
              placeholder="Interview for {designation} — {round}"
              onChange={event => set('candidateEmailTitle', event.target.value)}
            />
          </div>
        </div>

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
            <Input disabled={!canEdit} value={value.defaultVenue} placeholder="Company name, full address with PIN code" onChange={event => set('defaultVenue', event.target.value)} />
          </div>
          <div className="min-w-0">
            <div className="flex h-4 items-center gap-1">
              <Label className="text-xs">Venue map link</Label>
              <InfoTip label="About the venue map link">
                A Google Maps link to the venue. Filled in beside the venue on a new interview and sent with the address in the candidate’s and the panel’s invitations as “Open in Google Maps”.
              </InfoTip>
            </div>
            <Input
              disabled={!canEdit}
              value={value.venueMapUrl}
              placeholder="https://maps.app.goo.gl/…"
              inputMode="url"
              onChange={event => set('venueMapUrl', event.target.value)}
            />
          </div>
        </div>
      </div>
    </HrSection>
  );
}
