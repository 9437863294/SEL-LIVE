'use client';

import { ArrowDown, ArrowUp, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { InfoTip } from '@/components/shared/info-tip';
import {
  DEFAULT_DOCUMENT_PORTAL_SETTINGS,
  DOCUMENT_FILE_KIND_LABELS,
  DOCUMENT_PORTAL_TOKENS,
  DOCUMENT_PORTAL_WELCOME_FROM_LABELS,
  MAX_FILES_PER_DOCUMENT,
  checklistEntryOf,
  isRequiredLevel,
  suggestedFileLimits,
  type DocumentChecklistEntry,
  type DocumentFileKind,
  type DocumentLevel,
  type DocumentPortalWelcomeFrom,
  type HrDocumentPortalSettings,
} from '@/lib/hr-document-portal';
import { DEFAULT_DOCUMENT_CHECKLIST, EMPLOYMENT_TYPES, type HrSettings } from '@/lib/hr-requirement';
import { HrSection } from './hr-ui';
import { HrAdornedInput } from './hr-form-kit';
import { HrChipToggle, HrTagInput } from './hr-multi-picker';
import { DocumentLevelPicker } from './candidate-documents-dialogs';

type DocumentSettings = HrSettings['documents'];

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** A setting with a switch: the label, its (i) and the switch on one line. */
function SwitchRow({
  label,
  tip,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  tip: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white px-3 py-2.5">
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="text-sm text-slate-800">{label}</span>
        <InfoTip label={`About “${label}”`}>{tip}</InfoTip>
      </div>
      <Switch checked={checked} disabled={disabled} aria-label={label} onCheckedChange={onChange} />
    </div>
  );
}

/** A caption with its (i), above an input. */
function Caption({ label, tip }: { label: string; tip?: string }) {
  return (
    <div className="mb-1 flex items-center gap-1.5">
      <Label className="text-xs">{label}</Label>
      {tip ? <InfoTip label={`About “${label}”`}>{tip}</InfoTip> : null}
    </div>
  );
}

const whole = (value: string, min: number, max: number, fallback: number) => {
  const number = Math.round(Number(value));
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
};

/**
 * HR Settings › Documents: the checklist every new joiner is asked for — each document's level,
 * note and how many files it takes — the candidate upload link, and its email. All of it saves as
 * the one `documents` section.
 */
export function HrDocumentSettings({
  value,
  onChange,
  canEdit,
  actions,
}: {
  value: DocumentSettings;
  onChange: (value: DocumentSettings) => void;
  canEdit: boolean;
  actions?: React.ReactNode;
}) {
  const portal = value.portal || DEFAULT_DOCUMENT_PORTAL_SETTINGS;
  const checklist = value.checklist || [];

  const setChecklist = (next: DocumentChecklistEntry[]) => onChange({ ...value, checklist: next });
  const setEntry = (index: number, patch: Partial<DocumentChecklistEntry>) =>
    setChecklist(checklist.map((entry, i) => (i === index ? { ...entry, ...patch } : entry)));
  const move = (index: number, by: -1 | 1) => {
    const target = index + by;
    if (target < 0 || target >= checklist.length) return;
    const next = [...checklist];
    [next[index], next[target]] = [next[target], next[index]];
    setChecklist(next);
  };
  const setPortal = (patch: Partial<HrDocumentPortalSettings>) => onChange({ ...value, portal: { ...portal, ...patch } });
  const setEmail = (patch: Partial<HrDocumentPortalSettings['email']>) => setPortal({ email: { ...portal.email, ...patch } });
  const linkOff = !portal.enabled;

  return (
    <div className="space-y-3">
      <HrSection
        title="Document checklist"
        tip="What every new joiner is asked for when they accept an offer, and what “the standard checklist” adds on a candidate’s documents page. Each document has a level, an optional note for the candidate, and how many files it takes."
        actions={actions}
      >
        <div className="space-y-3">
          <SwitchRow
            label="Block joining while mandatory documents are outstanding"
            tip="Off by default: HR can still confirm the joining, and the gaps stay flagged against the employee. Priority and mandatory documents both count."
            checked={value.blockJoiningOnPendingDocuments}
            disabled={!canEdit}
            onChange={next => onChange({ ...value, blockJoiningOnPendingDocuments: next })}
          />

          <div className="min-w-0">
            <Caption label="Reminder days before joining" tip="Days before the joining date when HR is reminded of documents still outstanding. 0 is the joining day itself." />
            <HrTagInput
              disabled={!canEdit}
              value={value.reminderDays.map(String)}
              suggestions={['30', '14', '7', '5', '3', '2', '1', '0']}
              placeholder="Days before joining, then Enter"
              validate={entry => {
                const days = Math.round(Number(entry));
                return Number.isFinite(days) && days >= 0 && days <= 365 ? String(days) : null;
              }}
              onChange={days => onChange({ ...value, reminderDays: days.map(Number).sort((a, b) => b - a) })}
            />
          </div>

          <div className="min-w-0">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <Caption label={`Documents · ${checklist.length}`} tip="Listed to the candidate by level, then in this order." />
              {canEdit ? (
                <div className="flex flex-wrap gap-1.5">
                  <Button size="sm" variant="ghost" className="gap-1.5" onClick={() => setChecklist(DEFAULT_DOCUMENT_CHECKLIST.map(entry => ({ ...entry })))}>
                    <RotateCcw className="h-3.5 w-3.5" /> Restore standard list
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="gap-1.5"
                    onClick={() => setChecklist([...checklist, { documentType: '', mandatory: true, level: 'mandatory', minFiles: 1, maxFiles: 3 }])}
                  >
                    <Plus className="h-3.5 w-3.5" /> Add document
                  </Button>
                </div>
              ) : null}
            </div>

            <div className="space-y-2">
              {checklist.map((raw, index) => {
                const entry = checklistEntryOf(raw);
                const appliesTo = entry.appliesTo;
                return (
                  <div key={index} className="rounded-lg border border-slate-200 bg-white p-2.5">
                    <div className="grid grid-cols-1 gap-2 lg:grid-cols-[minmax(0,1fr)_15rem_6.5rem_6.5rem_auto] lg:items-center">
                      <Input
                        disabled={!canEdit}
                        value={raw.documentType}
                        placeholder="Document name"
                        aria-label="Document name"
                        onChange={event => {
                          const name = event.target.value;
                          // A new, still-unnamed row takes the counts its name suggests.
                          const fresh = !raw.documentType.trim();
                          setEntry(index, fresh ? { documentType: name, ...suggestedFileLimits(name) } : { documentType: name });
                        }}
                      />
                      <DocumentLevelPicker
                        size="sm"
                        value={entry.level}
                        disabled={!canEdit}
                        onChange={(level: DocumentLevel) => setEntry(index, { level, mandatory: isRequiredLevel(level) })}
                      />
                      <HrAdornedInput
                        type="number"
                        min={1}
                        max={MAX_FILES_PER_DOCUMENT}
                        inputMode="numeric"
                        suffix="need"
                        aria-label="Files needed"
                        title="Files needed"
                        disabled={!canEdit}
                        value={String(entry.minFiles)}
                        onChange={event => {
                          const min = whole(event.target.value, 1, MAX_FILES_PER_DOCUMENT, 1);
                          setEntry(index, { minFiles: min, maxFiles: Math.max(min, entry.maxFiles) });
                        }}
                      />
                      <HrAdornedInput
                        type="number"
                        min={1}
                        max={MAX_FILES_PER_DOCUMENT}
                        inputMode="numeric"
                        suffix="max"
                        aria-label="Most files allowed"
                        title="Most files allowed"
                        disabled={!canEdit}
                        value={String(entry.maxFiles)}
                        onChange={event => setEntry(index, { maxFiles: whole(event.target.value, entry.minFiles, MAX_FILES_PER_DOCUMENT, entry.minFiles) })}
                      />
                      {canEdit ? (
                        <div className="flex items-center justify-end gap-0.5">
                          <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Move up" disabled={index === 0} onClick={() => move(index, -1)}>
                            <ArrowUp className="h-3.5 w-3.5" />
                          </Button>
                          <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Move down" disabled={index === checklist.length - 1} onClick={() => move(index, 1)}>
                            <ArrowDown className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-8 w-8 text-rose-700"
                            aria-label={`Remove ${raw.documentType || 'document'}`}
                            onClick={() => setChecklist(checklist.filter((_, i) => i !== index))}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      ) : null}
                    </div>
                    <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                      <Input
                        disabled={!canEdit}
                        value={raw.note || ''}
                        maxLength={200}
                        placeholder="Note for the candidate (optional), e.g. Front and back"
                        aria-label="Note for the candidate"
                        className="h-8 text-xs"
                        onChange={event => setEntry(index, { note: event.target.value })}
                      />
                      <Popover>
                        <PopoverTrigger asChild>
                          <Button size="sm" variant="outline" className="h-8 max-w-full justify-start truncate text-xs" disabled={!canEdit}>
                            {appliesTo.length ? `For ${appliesTo.join(', ')}` : 'For every employment type'}
                          </Button>
                        </PopoverTrigger>
                        <PopoverContent align="end" className="w-72">
                          <p className="mb-2 text-xs text-muted-foreground">Ask for it only for these employment types. None ticked = everyone.</p>
                          <HrChipToggle
                            options={EMPLOYMENT_TYPES.map(type => ({ value: type, label: type }))}
                            value={appliesTo}
                            onChange={next => setEntry(index, { appliesTo: next })}
                          />
                        </PopoverContent>
                      </Popover>
                    </div>
                  </div>
                );
              })}
              {checklist.length === 0 ? (
                <p className="rounded-lg border border-dashed border-slate-200 py-6 text-center text-sm text-muted-foreground">
                  No standard documents. New joiners are asked for nothing until HR adds documents to their list.
                </p>
              ) : null}
            </div>
          </div>
        </div>
      </HrSection>

      <HrSection
        title="Candidate upload link"
        tip="The page a candidate opens without signing in, under the company letterhead, to upload their documents. HR creates and sends it from a candidate’s documents page, at any stage."
        actions={actions}
      >
        <div className="space-y-3">
          <SwitchRow
            label="Let HR send upload links"
            tip="Off: the documents pages keep working, but no link can be created or emailed, and links already sent stop opening new uploads only when closed."
            checked={portal.enabled}
            disabled={!canEdit}
            onChange={next => setPortal({ enabled: next })}
          />
          <SwitchRow
            label="Email the link when the candidate accepts the offer"
            tip="When an offer is accepted, the candidate is emailed their upload link with the pre-joining checklist. Needs an email on the candidate’s record."
            checked={portal.autoSendOnOfferAccepted}
            disabled={!canEdit || linkOff}
            onChange={next => setPortal({ autoSendOnOfferAccepted: next })}
          />
          <SwitchRow
            label="Candidates can add documents of their own"
            tip="New links let the candidate upload documents beyond the list — a second experience letter, a certificate. Each link can change this."
            checked={portal.allowCandidateAdditions}
            disabled={!canEdit || linkOff}
            onChange={next => setPortal({ allowCandidateAdditions: next })}
          />

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="min-w-0">
              <Caption label="Link stays open for" tip="Days from when a link is created or reopened. 0 keeps it open until HR closes it." />
              <HrAdornedInput
                type="number"
                min={0}
                max={365}
                inputMode="numeric"
                suffix="days"
                disabled={!canEdit || linkOff}
                value={String(portal.linkValidDays)}
                onChange={event => setPortal({ linkValidDays: whole(event.target.value, 0, 365, portal.linkValidDays) })}
              />
            </div>
            <div className="min-w-0">
              <Caption label="Largest file" tip="Files bigger than this are refused, with a message asking for a smaller copy." />
              <HrAdornedInput
                type="number"
                min={1}
                max={25}
                inputMode="numeric"
                suffix="MB"
                disabled={!canEdit || linkOff}
                value={String(portal.maxFileMb)}
                onChange={event => setPortal({ maxFileMb: whole(event.target.value, 1, 25, portal.maxFileMb) })}
              />
            </div>
            <div className="min-w-0">
              <Caption label="Own documents, at most" tip="How many documents a candidate may add beyond the list." />
              <HrAdornedInput
                type="number"
                min={0}
                max={50}
                inputMode="numeric"
                suffix="docs"
                disabled={!canEdit || linkOff || !portal.allowCandidateAdditions}
                value={String(portal.maxCandidateAdditions)}
                onChange={event => setPortal({ maxCandidateAdditions: whole(event.target.value, 0, 50, portal.maxCandidateAdditions) })}
              />
            </div>
          </div>

          <div className="min-w-0">
            <Caption label="Files accepted" tip="Every file is checked to be what it claims, so a renamed program is refused." />
            <HrChipToggle
              disabled={!canEdit || linkOff}
              options={(Object.keys(DOCUMENT_FILE_KIND_LABELS) as DocumentFileKind[]).map(kind => ({ value: kind, label: DOCUMENT_FILE_KIND_LABELS[kind] }))}
              value={portal.allowedKinds}
              onChange={next => setPortal({ allowedKinds: next.length ? next : portal.allowedKinds })}
            />
          </div>

          <div className="min-w-0">
            <Caption label="Introduction on the page" tip={`Shown at the top of the candidate’s page. Placeholders: ${DOCUMENT_PORTAL_TOKENS.map(token => `{${token}}`).join(' ')}`} />
            <Textarea rows={3} disabled={!canEdit || linkOff} value={portal.pageIntro} onChange={event => setPortal({ pageIntro: event.target.value })} />
          </div>

          <div className="min-w-0">
            <Caption
              label="Welcome as a new joiner"
              tip="From when the page says “Welcome to the team”, shows the joining date and the onboarding journey. Before that it is a plain document request, so nobody who has not been appointed is welcomed."
            />
            <Select
              disabled={!canEdit || linkOff}
              value={portal.welcomeFrom}
              onValueChange={value => setPortal({ welcomeFrom: value as DocumentPortalWelcomeFrom })}
            >
              <SelectTrigger className="text-left [&>span]:truncate"><SelectValue /></SelectTrigger>
              <SelectContent>
                {(Object.keys(DOCUMENT_PORTAL_WELCOME_FROM_LABELS) as DocumentPortalWelcomeFrom[]).map(key => (
                  <SelectItem key={key} value={key}>{DOCUMENT_PORTAL_WELCOME_FROM_LABELS[key]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="min-w-0">
              <Caption label="Welcome line" tip="The small line above “Hello, {name}!” once the candidate is welcomed as a new joiner (the setting above). Before that the page says “Documents requested”." />
              <Input disabled={!canEdit || linkOff} value={portal.welcomeLine} placeholder="Welcome to the team" onChange={event => setPortal({ welcomeLine: event.target.value })} />
            </div>
            <div className="min-w-0">
              <Caption label="Banner caption" tip="The line over the animated skyline in the candidate page’s welcome banner." />
              <Input disabled={!canEdit || linkOff} value={portal.companyHeadline} placeholder="Building connections. Powering progress." onChange={event => setPortal({ companyHeadline: event.target.value })} />
            </div>
          </div>
          <div className="min-w-0">
            <Caption label="About panel headline" tip="The headline of the dark “About” panel beside the documents, above your tagline and head-office address." />
            <Input disabled={!canEdit || linkOff} value={portal.aboutHeadline} placeholder="Engineering a connected tomorrow." onChange={event => setPortal({ aboutHeadline: event.target.value })} />
          </div>
          <div className="min-w-0">
            <Caption label="Need assistance text" tip="Shown under “Need assistance?” with the contact details below." />
            <Textarea rows={2} disabled={!canEdit || linkOff} value={portal.supportText} onChange={event => setPortal({ supportText: event.target.value })} />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="min-w-0">
              <Caption label="Contact name" tip="Shown as “Questions? Contact …” on the page. Leave the three blank to use the company profile’s contact details." />
              <Input disabled={!canEdit || linkOff} value={portal.contactName} placeholder="HR Department" onChange={event => setPortal({ contactName: event.target.value })} />
            </div>
            <div className="min-w-0">
              <Caption label="Contact email" />
              <Input type="email" disabled={!canEdit || linkOff} value={portal.contactEmail} placeholder="From the company profile" onChange={event => setPortal({ contactEmail: event.target.value })} />
            </div>
            <div className="min-w-0">
              <Caption label="Contact phone" />
              <Input type="tel" disabled={!canEdit || linkOff} value={portal.contactPhone} placeholder="From the company profile" onChange={event => setPortal({ contactPhone: event.target.value })} />
            </div>
          </div>
        </div>
      </HrSection>

      <HrSection
        title="Upload link email"
        tip={`What the candidate receives with their link. Placeholders, filled per candidate: ${DOCUMENT_PORTAL_TOKENS.map(token => `{${token}}`).join(' ')}`}
        actions={actions}
      >
        <div className="space-y-3">
          <div className="min-w-0">
            <Caption label="Subject" />
            <Input disabled={!canEdit || linkOff} value={portal.email.subject} onChange={event => setEmail({ subject: event.target.value })} />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="min-w-0">
              <Caption label="Band label" tip="The small capitals line at the top of the email's blue band, under your logo. Leave blank to hide it." />
              <Input disabled={!canEdit || linkOff} value={portal.email.eyebrow} onChange={event => setEmail({ eyebrow: event.target.value })} />
            </div>
            <div className="min-w-0">
              <Caption label="Headline" tip="The big line in the email's blue band. Placeholders work, e.g. {firstName}. Press Enter for a second line." />
              <Textarea rows={2} disabled={!canEdit || linkOff} value={portal.email.headline} onChange={event => setEmail({ headline: event.target.value })} />
            </div>
          </div>
          <div className="min-w-0">
            <Caption label="Message" tip="The upload button goes under this message." />
            <Textarea rows={8} disabled={!canEdit || linkOff} value={portal.email.message} onChange={event => setEmail({ message: event.target.value })} />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {DOCUMENT_PORTAL_TOKENS.map(token => (
              <code key={token} className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600">{`{${token}}`}</code>
            ))}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="min-w-0">
              <Caption label="Button" />
              <Input disabled={!canEdit || linkOff} value={portal.email.buttonLabel} onChange={event => setEmail({ buttonLabel: event.target.value })} />
            </div>
            <div className="min-w-0">
              <Caption label="Replies go to" tip="Blank: replies go to the sending mailbox." />
              <Input type="email" disabled={!canEdit || linkOff} value={portal.email.replyTo} placeholder="hr@company.com" onChange={event => setEmail({ replyTo: event.target.value })} />
            </div>
          </div>
          <div className="min-w-0">
            <Caption label="Copy to" tip="These addresses get a copy of every upload link email — HR’s own inbox, say." />
            <HrTagInput
              disabled={!canEdit || linkOff}
              value={portal.email.cc}
              placeholder="Email address, then Enter"
              validate={entry => (EMAIL_PATTERN.test(entry.trim()) ? entry.trim() : null)}
              onChange={cc => setEmail({ cc })}
            />
          </div>
        </div>
      </HrSection>
    </div>
  );
}
