'use client';

import { Loader2, RotateCcw, Save } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { InfoTip } from '@/components/shared/info-tip';
import { DEFAULT_APPOINTMENT_EMAIL_SETTINGS, DEFAULT_OFFER_EMAIL_SETTINGS, isEmailAddress, type HrOfferEmailSettings } from '@/lib/hr-offer-email';
import { APPOINTMENT_LETTER_TOKENS } from '@/lib/hr-offer-letter';
import { HrSection } from './hr-ui';
import { HrTagInput } from './hr-multi-picker';
import { OfferLetterTokenHelp } from './offer-letter-editor';

function FieldLabel({ children, tip }: { children: React.ReactNode; tip?: React.ReactNode }) {
  return (
    <div className="flex h-4 min-w-0 items-center gap-1">
      <Label className="truncate text-xs">{children}</Label>
      {tip ? <InfoTip label={`About “${typeof children === 'string' ? children : 'this field'}”`}>{tip}</InfoTip> : null}
    </div>
  );
}

/**
 * HR Settings › Offers › Offer email: whether the offer is emailed as it is sent, and what the email
 * says. The email always carries the link to accept or decline (when the candidate portal is on),
 * and the letter itself unless switched off here.
 *
 * `variant="appointment"`: HR Settings › Appointment letter › Appointment letter email — the same
 * settings bar the ones that do not apply (no send-on-Send, no button: nothing to accept online).
 */
export function OfferEmailSettingsSection({
  value,
  onChange,
  canEdit,
  saving,
  onSave,
  variant = 'offer',
}: {
  value: HrOfferEmailSettings;
  onChange: (value: HrOfferEmailSettings) => void;
  canEdit: boolean;
  saving: boolean;
  onSave: () => void;
  variant?: 'offer' | 'appointment';
}) {
  const appointment = variant === 'appointment';
  const shipped = appointment ? DEFAULT_APPOINTMENT_EMAIL_SETTINGS : DEFAULT_OFFER_EMAIL_SETTINGS;
  const set = <K extends keyof HrOfferEmailSettings>(key: K, next: HrOfferEmailSettings[K]) => onChange({ ...value, [key]: next });
  const badCc = value.cc.filter(address => !isEmailAddress(address));
  const badReplyTo = Boolean(value.replyTo.trim()) && !isEmailAddress(value.replyTo);

  return (
    <HrSection
      title={appointment ? 'Appointment letter email' : 'Offer email'}
      tip={
        appointment
          ? 'Sent from the company mailbox when HR uses Email on the appointment letter or the joining’s row. It carries this message and the letter, under your logo.'
          : 'Sent from the company mailbox (Settings › Company Profile names it). The email carries this message, the button to accept or decline, and the letter.'
      }
      actions={
        canEdit ? (
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="outline"
              className="gap-1.5"
              onClick={() =>
                onChange({
                  ...value,
                  subject: shipped.subject,
                  message: shipped.message,
                  buttonLabel: shipped.buttonLabel,
                  eyebrow: shipped.eyebrow,
                  headline: shipped.headline,
                })
              }
            >
              <RotateCcw className="h-3.5 w-3.5" /> Shipped text
            </Button>
            <Button size="sm" onClick={onSave} disabled={saving || badReplyTo} className="gap-1.5">
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} Save
            </Button>
          </div>
        ) : null
      }
    >
      <div className="space-y-3">
        <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
          {!appointment && (
            <label className="flex items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white px-3 py-2.5">
              <span className="flex min-w-0 items-center gap-1 text-sm text-slate-800">
                Email the candidate when the offer is sent
                <InfoTip label="About emailing on send">
                  Off, the offer is only marked sent; HR emails it later with Email on the offer’s row.
                </InfoTip>
              </span>
              <Switch checked={value.autoSend} disabled={!canEdit} onCheckedChange={next => set('autoSend', next)} />
            </label>
          )}
          <label className="flex items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white px-3 py-2.5">
            <span className="flex min-w-0 items-center gap-1 text-sm text-slate-800">
              Attach the letter as a PDF
              <InfoTip label="About the PDF">
                The letter as issued, on its own paper size and margins (its page setup), with the company letterhead unless the
                letter is set for pre-printed paper.
              </InfoTip>
            </span>
            <Switch checked={value.attachPdf} disabled={!canEdit} onCheckedChange={next => set('attachPdf', next)} />
          </label>
          <label className="flex items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white px-3 py-2.5">
            <span className="flex min-w-0 items-center gap-1 text-sm text-slate-800">
              Also put the whole letter in the email
              <InfoTip label="About the letter in the email">
                {appointment ? 'Off, the letter is in the attached PDF.' : 'Off, the letter is in the attached PDF and on the page the button opens.'}
              </InfoTip>
            </span>
            <Switch checked={value.includeLetter} disabled={!canEdit} onCheckedChange={next => set('includeLetter', next)} />
          </label>
        </div>

        <div className="flex items-center gap-1 text-xs text-muted-foreground">
          Use the letter’s {'{tokens}'} — {'{candidateName}'}, {'{designation}'}, {'{joiningDate}'}, {'{validUntil}'}… — and **bold**.
          <OfferLetterTokenHelp {...(appointment ? { tokens: APPOINTMENT_LETTER_TOKENS } : {})} />
        </div>

        <div>
          <FieldLabel>Subject</FieldLabel>
          <Input disabled={!canEdit} value={value.subject} onChange={event => set('subject', event.target.value)} />
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div className="min-w-0">
            <FieldLabel tip="The small capitals line at the top of the blue band, under your logo. Leave blank to hide it.">Band label</FieldLabel>
            <Input disabled={!canEdit} value={value.eyebrow} onChange={event => set('eyebrow', event.target.value)} />
          </div>
          <div className="min-w-0">
            <FieldLabel tip="The big line in the blue band. Tokens work, e.g. {candidateName}. Press Enter for a second line.">Headline</FieldLabel>
            <Textarea rows={2} disabled={!canEdit} value={value.headline} onChange={event => set('headline', event.target.value)} />
          </div>
        </div>
        <div>
          <FieldLabel tip={appointment ? 'A blank line starts a new paragraph.' : 'Above the button. A blank line starts a new paragraph.'}>Message</FieldLabel>
          <Textarea rows={8} disabled={!canEdit} value={value.message} onChange={event => set('message', event.target.value)} />
        </div>

        <div className={appointment ? 'grid grid-cols-1 gap-3 md:grid-cols-2' : 'grid grid-cols-1 gap-3 md:grid-cols-3'}>
          {!appointment && (
            <div className="min-w-0">
              <FieldLabel tip="The button that opens the candidate’s offer page, where they accept or decline.">Button text</FieldLabel>
              <Input disabled={!canEdit} value={value.buttonLabel} onChange={event => set('buttonLabel', event.target.value)} />
            </div>
          )}
          <div className="min-w-0">
            <FieldLabel tip="Where the candidate’s replies go. Leave blank to use the sending mailbox.">Replies go to</FieldLabel>
            <Input
              type="email"
              disabled={!canEdit}
              value={value.replyTo}
              placeholder="hr@company.com"
              onChange={event => set('replyTo', event.target.value)}
              aria-invalid={badReplyTo || undefined}
            />
            {badReplyTo && <p className="mt-1 text-[11px] text-rose-700">Not an email address.</p>}
          </div>
          <div className="min-w-0">
            <FieldLabel tip="Copied on every offer email — HR’s own inbox, say. Press Enter after each address.">Copy to (CC)</FieldLabel>
            <HrTagInput
              value={value.cc}
              onChange={next => set('cc', next.map(address => address.trim()).filter(Boolean))}
              suggestions={[]}
              validate={entry => (isEmailAddress(entry) ? entry.trim().toLowerCase() : null)}
              placeholder="Add an address"
              disabled={!canEdit}
            />
            {badCc.length > 0 && (
              <p className="mt-1 text-[11px] text-rose-700">Not email addresses, and left out when saved: {badCc.join(', ')}</p>
            )}
          </div>
        </div>
      </div>
    </HrSection>
  );
}
