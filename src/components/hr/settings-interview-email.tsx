'use client';

import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { InfoTip } from '@/components/shared/info-tip';
import { useCompanyProfile } from '@/hooks/use-company-profile';
import { formatCompanyAddress } from '@/lib/company-profile';
import {
  DEFAULT_INTERVIEW_EMAIL_SETTINGS,
  INTERVIEW_EMAIL_HEADER_PATH,
  INTERVIEW_EMAIL_TOKENS,
  renderInterviewEmail,
  type HrInterviewEmailSettings,
  type InterviewEmailFacts,
} from '@/lib/hr-interview-email';
import { cn } from '@/lib/utils';
import { HrSection } from './hr-ui';

/**
 * HR Settings › Interviews › Candidate's interview email: every text of the designed invitation
 * (src/lib/hr-interview-email.ts), with a live preview of the remote and the at-office versions.
 */

type Sample = 'remote' | 'office' | 'changed' | 'cancelled';

const SAMPLE_LABELS: Record<Sample, string> = {
  remote: 'Remote',
  office: 'At office',
  changed: 'Rescheduled',
  cancelled: 'Cancelled',
};

function TipList({
  label,
  tip,
  value,
  disabled,
  onChange,
}: {
  label: string;
  tip: string;
  value: string[];
  disabled: boolean;
  onChange: (next: string[]) => void;
}) {
  const move = (index: number, by: number) => {
    const next = [...value];
    const [item] = next.splice(index, 1);
    next.splice(index + by, 0, item);
    onChange(next);
  };
  return (
    <div className="min-w-0 space-y-1.5">
      <div className="flex items-center gap-1">
        <Label className="text-xs">{label}</Label>
        <InfoTip label={`About “${label}”`}>{tip}</InfoTip>
      </div>
      {value.map((line, index) => (
        <div key={index} className="flex min-w-0 items-center gap-1.5">
          <Input
            disabled={disabled}
            value={line}
            aria-label={`${label} ${index + 1}`}
            onChange={event => onChange(value.map((entry, position) => (position === index ? event.target.value : entry)))}
          />
          <Button type="button" variant="ghost" size="icon" className="h-9 w-9 shrink-0" disabled={disabled || index === 0} aria-label="Move up" onClick={() => move(index, -1)}>
            <ArrowUp className="h-4 w-4" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-9 w-9 shrink-0"
            disabled={disabled || index === value.length - 1}
            aria-label="Move down"
            onClick={() => move(index, 1)}
          >
            <ArrowDown className="h-4 w-4" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-9 w-9 shrink-0 text-rose-600"
            disabled={disabled}
            aria-label="Remove"
            onClick={() => onChange(value.filter((_, position) => position !== index))}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      ))}
      <Button type="button" variant="outline" size="sm" className="gap-1.5" disabled={disabled} onClick={() => onChange([...value, ''])}>
        <Plus className="h-3.5 w-3.5" /> Add a tip
      </Button>
    </div>
  );
}

export function HrInterviewEmailSettings({
  value,
  onChange,
  canEdit,
  actions,
}: {
  value: HrInterviewEmailSettings;
  onChange: (value: HrInterviewEmailSettings) => void;
  canEdit: boolean;
  actions?: React.ReactNode;
}) {
  const { profile } = useCompanyProfile();
  const [sample, setSample] = useState<Sample>('remote');
  const set = <K extends keyof HrInterviewEmailSettings>(key: K, next: HrInterviewEmailSettings[K]) => onChange({ ...value, [key]: next });
  const off = !canEdit || !value.enabled;

  const preview = useMemo(() => {
    const office = sample === 'office';
    const facts: InterviewEmailFacts = {
      kind: sample === 'changed' ? 'changed' : sample === 'cancelled' ? 'cancelled' : 'invitation',
      candidateName: 'Debaprasad Bhoi',
      designation: 'Site Engineer',
      round: 'HR Round',
      modeLabel: office ? 'At office · in person' : 'Remote · Google Meet',
      panel: ['Priya Nayak', 'Amit Sahoo'],
      requirementRef: 'HR-REQ-2026-00007',
      interviewRef: 'HR-INT-2026-00003',
      date: '2026-12-21',
      startTime: '12:30',
      endTime: '13:15',
      timeZone: 'Asia/Kolkata',
      meetingUrl: office ? null : 'https://meet.google.com/abc-defg-hij',
      venue: office ? 'Siddhartha Engineering Limited, Plot No 1015, NH-5, Nayapalli, Bhubaneswar, Odisha 751012' : null,
      mapUrl: office ? 'https://maps.app.goo.gl/SnmtBCmnHbS6m83M7' : null,
      reason: sample === 'cancelled' ? 'The panel is unavailable on this date.' : null,
      company: {
        name: profile.legalName || 'Siddhartha Engineering Limited',
        tagline: profile.tagline || '',
        address: formatCompanyAddress(profile),
        logoUrl: profile.logoUrl || '/logo.png',
      },
      headerImageUrl: value.headerImageUrl || INTERVIEW_EMAIL_HEADER_PATH,
    };
    return renderInterviewEmail(facts, value);
  }, [sample, value, profile]);

  const field = (key: 'subject' | 'eyebrow' | 'footerTagline' | 'headerImageUrl' | 'replyTo', label: string, tip: string, placeholder?: string) => (
    <div className="min-w-0">
      <div className="flex h-4 items-center gap-1">
        <Label className="text-xs">{label}</Label>
        <InfoTip label={`About “${label}”`}>{tip}</InfoTip>
      </div>
      <Input disabled={off} value={value[key]} placeholder={placeholder} onChange={event => set(key, event.target.value)} />
    </div>
  );

  const area = (key: 'headline' | 'intro' | 'closing' | 'signature' | 'footerNote', label: string, tip: string, rows = 2) => (
    <div className="min-w-0">
      <div className="flex h-4 items-center gap-1">
        <Label className="text-xs">{label}</Label>
        <InfoTip label={`About “${label}”`}>{tip}</InfoTip>
      </div>
      <Textarea disabled={off} rows={rows} value={value[key]} onChange={event => set(key, event.target.value)} />
    </div>
  );

  const tokens = INTERVIEW_EMAIL_TOKENS.map(token => `{${token}}`).join(' ');

  return (
    <HrSection
      title="Candidate's interview email"
      tip="The invitation the candidate receives when an interview is added to Office Hub — and the reschedule and cancellation notices — in the company's design: your logo, the tower banner, the date, the interview details, then the video link or the venue with a map, and tips for the day."
      actions={actions}
    >
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-3">
          <div className="flex items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white px-3 py-2.5">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="text-sm text-slate-800">Send this designed email to the candidate</span>
              <InfoTip label="About the designed email">Off: the candidate gets Office Hub&apos;s plain invitation instead.</InfoTip>
            </div>
            <Switch checked={value.enabled} disabled={!canEdit} aria-label="Send the designed email" onCheckedChange={next => set('enabled', next)} />
          </div>

          {field('subject', 'Subject', `Placeholders: ${tokens}. The date is added after it.`)}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {field('eyebrow', 'Small line above the headline', 'Shown in capitals in the dark band.')}
            {field('footerTagline', 'Footer line', 'The large line in the dark footer, above the head office.')}
          </div>
          {area('headline', 'Headline', 'The large line in the dark band. Start a new line with Enter.')}
          {area('intro', 'Opening paragraph', `Placeholders: ${tokens}. Wrap words in **double stars** to make them bold.`, 3)}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <TipList
              label="Tips — remote interview"
              tip="“Before your interview” for a candidate joining by video."
              value={value.remoteTips}
              disabled={off}
              onChange={next => set('remoteTips', next)}
            />
            <TipList
              label="Tips — at the office"
              tip="“Before your interview” for a candidate coming to the office."
              value={value.officeTips}
              disabled={off}
              onChange={next => set('officeTips', next)}
            />
          </div>
          {area('closing', 'Closing line', `Above the sign-off. Placeholders: ${tokens}.`)}
          {area('signature', 'Sign-off', 'One line per line; the second line is shown in bold.', 3)}
          {area('footerNote', 'Footer note', 'The small print at the very bottom.')}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {field('replyTo', 'Replies go to', 'An email address for the candidate’s replies, e.g. HR’s inbox. Blank: replies go to the sending mailbox.', 'hr@example.com')}
            {field('headerImageUrl', 'Banner picture link', 'An https link to a picture about 1320 × 420. Blank uses the tower banner shipped with SEL Live.', 'https://…')}
          </div>
          <div className="flex items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white px-3 py-2.5">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="text-sm text-slate-800">List the panel&apos;s names</span>
              <InfoTip label="About listing the panel">Shown as “Interview panel” in the interview details.</InfoTip>
            </div>
            <Switch checked={value.showPanel} disabled={off} aria-label="List the panel's names" onCheckedChange={next => set('showPanel', next)} />
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="gap-1.5"
            disabled={!canEdit}
            onClick={() => onChange({ ...DEFAULT_INTERVIEW_EMAIL_SETTINGS, enabled: value.enabled, replyTo: value.replyTo, headerImageUrl: value.headerImageUrl })}
          >
            <RotateCcw className="h-3.5 w-3.5" /> Restore the shipped wording
          </Button>
        </div>

        <div className="min-w-0">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-600">Preview · {preview.subject}</span>
            <div className="flex gap-1 rounded-lg bg-slate-100 p-1" role="group" aria-label="Preview">
              {(Object.keys(SAMPLE_LABELS) as Sample[]).map(key => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={sample === key}
                  onClick={() => setSample(key)}
                  className={cn('rounded-md px-2.5 py-1 text-xs', sample === key ? 'bg-white font-semibold text-indigo-700 shadow-sm' : 'text-slate-600 hover:text-slate-900')}
                >
                  {SAMPLE_LABELS[key]}
                </button>
              ))}
            </div>
          </div>
          {/* Sandboxed: the email's own HTML, shown as a mail client would. */}
          <iframe title="Interview email preview" sandbox="" srcDoc={preview.html} className="h-[900px] w-full rounded-lg border border-slate-200 bg-[#edf1f7]" />
        </div>
      </div>
    </HrSection>
  );
}
