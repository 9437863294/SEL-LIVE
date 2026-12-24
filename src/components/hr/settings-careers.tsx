'use client';

import { useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, Loader2, Save } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { InfoTip } from '@/components/shared/info-tip';
import { careersFeedUrl, careersIndexUrl } from '@/lib/hr-careers';
import { DEFAULT_HR_CAREERS_SETTINGS, EMAIL_PATTERN } from '@/lib/hr-recruitment-automation';
import type { HrSettings } from '@/lib/hr-requirement';
import type { HrSettingsPatch } from '@/lib/hr-requirement-service';
import { HrAdornedInput } from './hr-form-kit';
import { HrAlertNotice, HrSection } from './hr-ui';
import type { HrSettingsSectionProps } from './settings-section-types';

const SAVE_KEY = 'careers-options';

/** The keys this section writes, each whole. The on/off switch and the channels are saved with the switches above. */
const PATHS = [
  'careers.pageTitle',
  'careers.pageIntro',
  'careers.showCtcRange',
  'careers.requireResume',
  'careers.consentText',
  'careers.jobFeed',
  'careers.indeedAccountEmail',
  'careers.defaultOpenDays',
];

type Careers = HrSettings['careers'];

/**
 * HR Settings › AI & automation › Careers website and job portals: the careers page's wording,
 * whether vacancies show the CTC range, whether a resume is required, the consent applicants agree
 * to, the XML job feed (with the Indeed account email it must carry) and schema.org markup, and how
 * long a vacancy stays open by default. The
 * careers page and feed addresses are shown to copy (src/lib/hr-careers.ts).
 */
export function HrCareersSettingsSection({ draft, setDraft, canEdit, savingSection, persist }: HrSettingsSectionProps) {
  const careers = draft.careers;
  const set = <K extends keyof Careers>(key: K, value: Careers[K]) => setDraft(prev => ({ ...prev, careers: { ...prev.careers, [key]: value } }));
  const saving = savingSection === SAVE_KEY;
  const indeedEmail = careers.indeedAccountEmail.trim();
  const indeedEmailWrong = careers.jobFeed && Boolean(indeedEmail) && !EMAIL_PATTERN.test(indeedEmail);
  const [base, setBase] = useState('');
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    // The address is this site's (or the configured one); only known in the browser.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setBase(process.env.NEXT_PUBLIC_APP_URL || window.location.origin);
  }, []);

  const copy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      window.setTimeout(() => setCopied(value => (value === key ? null : value)), 1600);
    } catch {
      setCopied(null);
    }
  };

  const save = () =>
    persist(
      SAVE_KEY,
      {
        careers: {
          pageTitle: careers.pageTitle.trim() || DEFAULT_HR_CAREERS_SETTINGS.pageTitle,
          pageIntro: careers.pageIntro.trim(),
          showCtcRange: careers.showCtcRange,
          requireResume: careers.requireResume,
          consentText: careers.consentText.trim(),
          jobFeed: careers.jobFeed,
          indeedAccountEmail: EMAIL_PATTERN.test(indeedEmail) ? indeedEmail : '',
          defaultOpenDays: Math.max(0, Math.min(365, Math.round(Number(careers.defaultOpenDays) || 0))),
        },
      } as HrSettingsPatch,
      PATHS,
      'Careers options',
    );

  const addressRow = (key: string, label: string, tip: string, url: string, show = true) =>
    show ? (
      <div className="min-w-0">
        <div className="flex h-4 items-center gap-1">
          <Label className="text-xs">{label}</Label>
          <InfoTip label={`About the ${label.toLowerCase()}`}>{tip}</InfoTip>
        </div>
        <div className="mt-1 flex items-center gap-1.5">
          <Input readOnly value={url} className="h-9 min-w-0 flex-1 bg-slate-50 text-xs" onFocus={event => event.target.select()} aria-label={label} />
          <Button type="button" size="sm" variant="outline" className="h-9 shrink-0 gap-1.5" disabled={!url} onClick={() => void copy(key, url)}>
            {copied === key ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
            {copied === key ? 'Copied' : 'Copy'}
          </Button>
          <Button asChild type="button" size="sm" variant="ghost" className="h-9 shrink-0 px-2">
            <a href={url || '#'} target="_blank" rel="noreferrer" aria-label={`Open the ${label.toLowerCase()}`}>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </Button>
        </div>
      </div>
    ) : null;

  const switchRow = (key: 'showCtcRange' | 'requireResume' | 'jobFeed', label: string, tip: string) => (
    <div className="flex items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white px-3 py-2.5">
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="text-sm text-slate-800">{label}</span>
        <InfoTip label={`About “${label}”`}>{tip}</InfoTip>
      </div>
      <Switch checked={careers[key]} disabled={!canEdit} aria-label={label} onCheckedChange={value => set(key, value)} />
    </div>
  );

  return (
    <HrSection
      title="Careers website & job portals"
      tip="How the careers page and each published vacancy read, and what an applicant is asked for. Which portals can be used is chosen with the switches above."
      actions={
        canEdit && (
          <Button size="sm" className="gap-1.5" disabled={saving || indeedEmailWrong} onClick={() => void save()}>
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} Save
          </Button>
        )
      }
    >
      <div className="space-y-3">
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {addressRow(
            'page',
            'Careers page',
            'Every live vacancy published to the careers website is listed here. Link it from the company website’s Careers menu and share it anywhere.',
            base ? careersIndexUrl(base) : '',
          )}
          {addressRow(
            'feed',
            'Job feed (XML)',
            'An XML feed in Indeed’s format of every open vacancy on the careers page, and any published only to Indeed. Indeed does not accept a feed that leaves jobs out, so a careers page vacancy is in it even when Indeed is not ticked for it. Give this address to your Indeed representative, or send it through Indeed’s Employer Help Center. Each job in it carries the Indeed apply link, so applicants are filed as Indeed. Shown only while the job feed is on.',
            base ? careersFeedUrl(base) : '',
            careers.jobFeed,
          )}
          {careers.jobFeed && (
            <div className="min-w-0">
              <div className="flex h-4 items-center gap-1">
                <Label htmlFor="hr-careers-indeed-email" className="text-xs">Indeed account email</Label>
                <InfoTip label="About the Indeed account email">
                  The email address of the company’s Indeed employer account. Indeed requires it on every job in the feed, to check who is posting. Anyone who opens the feed can see it, so use a company address, not a personal one.
                </InfoTip>
              </div>
              <Input
                id="hr-careers-indeed-email"
                className="mt-1"
                type="email"
                autoComplete="off"
                disabled={!canEdit}
                maxLength={254}
                aria-invalid={indeedEmailWrong}
                value={careers.indeedAccountEmail}
                onChange={event => set('indeedAccountEmail', event.target.value)}
              />
              {indeedEmailWrong && <p className="mt-1 text-xs text-rose-700">Enter a valid email address.</p>}
            </div>
          )}
        </div>

        {careers.jobFeed && !indeedEmail && (
          <HrAlertNotice tone="amber" title="Indeed account email missing">
            Indeed requires it on every job. Enter it before giving Indeed the feed address.
          </HrAlertNotice>
        )}

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <div className="min-w-0">
            <div className="flex h-4 items-center gap-1">
              <Label htmlFor="hr-careers-title" className="text-xs">Page title</Label>
              <InfoTip label="About the page title">The heading of the careers page and the title search engines show.</InfoTip>
            </div>
            <Input id="hr-careers-title" className="mt-1" disabled={!canEdit} maxLength={200} value={careers.pageTitle} onChange={event => set('pageTitle', event.target.value)} />
          </div>
          <div className="min-w-0">
            <div className="flex h-4 items-center gap-1">
              <Label htmlFor="hr-careers-open-days" className="text-xs">Days a vacancy stays open</Label>
              <InfoTip label="About the days a vacancy stays open">
                The closing date a new vacancy starts with: today plus these days. HR can change it when publishing. 0 keeps a vacancy open until it is closed.
              </InfoTip>
            </div>
            <HrAdornedInput
              id="hr-careers-open-days"
              className="mt-1"
              type="number"
              inputMode="numeric"
              min={0}
              max={365}
              suffix="days"
              disabled={!canEdit}
              value={careers.defaultOpenDays}
              onChange={event => set('defaultOpenDays', Math.max(0, Math.min(365, Math.round(Number(event.target.value) || 0))))}
            />
          </div>
          <div className="min-w-0 lg:col-span-2">
            <div className="flex h-4 items-center gap-1">
              <Label htmlFor="hr-careers-intro" className="text-xs">Introduction</Label>
              <InfoTip label="About the introduction">The paragraph under the careers page’s heading.</InfoTip>
            </div>
            <Textarea id="hr-careers-intro" className="mt-1" rows={3} disabled={!canEdit} maxLength={2000} value={careers.pageIntro} onChange={event => set('pageIntro', event.target.value)} />
          </div>
          <div className="min-w-0 lg:col-span-2">
            <div className="flex h-4 items-center gap-1">
              <Label htmlFor="hr-careers-consent" className="text-xs">Consent applicants agree to</Label>
              <InfoTip label="About the consent">
                Shown with a tick box above Submit; an applicant must tick it to apply, and the text they agreed to is kept on the application. Leave it blank to ask nothing.
              </InfoTip>
            </div>
            <Textarea id="hr-careers-consent" className="mt-1" rows={2} disabled={!canEdit} maxLength={1000} value={careers.consentText} onChange={event => set('consentText', event.target.value)} />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2 lg:grid-cols-3">
          {switchRow(
            'showCtcRange',
            'Show the CTC range by default',
            'Where a new vacancy starts; HR can switch it per vacancy and writes the range shown. Off keeps pay off the careers page and the portal texts (control rule 63.12).',
          )}
          {switchRow('requireResume', 'Require a resume', 'Off, applicants may apply without attaching one. A resume is needed for the AI resume analysis.')}
          {switchRow(
            'jobFeed',
            'Job feed and search markup',
            'On: the XML job feed above is published, and every vacancy page carries schema.org JobPosting markup, which Google for Jobs and job boards read. Off: no feed (it answers “not found”) and no markup.',
          )}
        </div>
      </div>
    </HrSection>
  );
}
