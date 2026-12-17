'use client';

import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { InfoTip } from '@/components/shared/info-tip';
import {
  LETTER_DATE_STYLE_LABELS,
  LETTER_FONT_SIZES,
  LETTER_MARGIN_LIMIT_MM,
  LETTER_PAPER_SIZES,
  OFFER_LETTER_TOKENS,
  type LetterAddressStyle,
  type LetterCtcPeriod,
  type LetterDateStyle,
  type LetterPageSetup,
  type LetterPaperSize,
  type OfferLetterTemplate,
} from '@/lib/hr-offer-letter';

type LetterTokenList = ReadonlyArray<{ token: string; meaning: string }>;

/**
 * The offer letter's editors: the text (title, salutation, opening, clauses, closing, signatory,
 * acceptance) — used for the template in HR Settings and for one offer's own letter — and the
 * format (reference series, dates, labels), used in HR Settings only.
 */

function FieldLabel({ children, tip }: { children: React.ReactNode; tip?: React.ReactNode }) {
  return (
    <div className="flex h-4 min-w-0 items-center gap-1">
      <Label className="truncate text-xs">{children}</Label>
      {tip ? <InfoTip label={`About “${typeof children === 'string' ? children : 'this field'}”`}>{tip}</InfoTip> : null}
    </div>
  );
}

/** What the marks and tokens are, behind an (i). */
export function OfferLetterTokenHelp({ tokens = OFFER_LETTER_TOKENS }: { tokens?: LetterTokenList }) {
  return (
    <InfoTip label="About the letter's tokens">
      <span className="block font-semibold">Marks</span>
      <span className="block">**bold**, *italic*, a blank line starts a new paragraph.</span>
      <span className="mt-2 block font-semibold">Tokens</span>
      <span className="block max-h-56 overflow-y-auto">
        {tokens.map(entry => (
          <span key={entry.token} className="block">
            <code className="text-[11px] text-indigo-700">{`{${entry.token}}`}</code> — {entry.meaning}
          </span>
        ))}
      </span>
    </InfoTip>
  );
}

const newClauseId = () => `clause-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

export function OfferLetterTextEditor({
  template,
  onChange,
  disabled,
  tokens,
}: {
  template: OfferLetterTemplate;
  onChange: (template: OfferLetterTemplate) => void;
  disabled?: boolean;
  /** The tokens this kind of letter can name; the offer letter's when left out. */
  tokens?: LetterTokenList;
}) {
  const set = <K extends keyof OfferLetterTemplate>(key: K, value: OfferLetterTemplate[K]) => onChange({ ...template, [key]: value });
  const clauses = template.clauses;
  const setClauses = (next: OfferLetterTemplate['clauses']) => set('clauses', next);
  const move = (index: number, by: number) => {
    const target = index + by;
    if (target < 0 || target >= clauses.length) return;
    const next = [...clauses];
    [next[index], next[target]] = [next[target], next[index]];
    setClauses(next);
  };
  // Each switched-on term's number in the letter (a switched-off one is skipped).
  const numbers = clauses.reduce<number[]>((list, entry) => [...list, (list.length ? list[list.length - 1] : 0) + (entry.enabled ? 1 : 0)], []);

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-1 text-xs text-muted-foreground">
        Use {'{tokens}'} for the facts and **bold** / *italic* for emphasis. <OfferLetterTokenHelp tokens={tokens} />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="min-w-0">
          <FieldLabel>Title</FieldLabel>
          <Input disabled={disabled} value={template.title} onChange={event => set('title', event.target.value)} />
        </div>
        <div className="min-w-0">
          <FieldLabel>Salutation</FieldLabel>
          <Input disabled={disabled} value={template.salutation} onChange={event => set('salutation', event.target.value)} />
        </div>
      </div>

      <div>
        <FieldLabel tip="The paragraph before the numbered terms.">Opening paragraph</FieldLabel>
        <Textarea rows={4} disabled={disabled} value={template.opening} onChange={event => set('opening', event.target.value)} />
      </div>

      <div>
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <FieldLabel tip="Numbered in the order shown. A switched-off term stays here but is left out of the letter.">
            Terms and conditions ({clauses.filter(entry => entry.enabled).length} of {clauses.length} on)
          </FieldLabel>
          {!disabled && (
            <Button size="sm" variant="outline" className="h-7 gap-1.5" onClick={() => setClauses([...clauses, { id: newClauseId(), text: '', enabled: true }])}>
              <Plus className="h-3.5 w-3.5" /> Add term
            </Button>
          )}
        </div>
        <div className="space-y-2">
          {clauses.map((entry, index) => {
            return (
              <div key={entry.id} className="flex items-start gap-2 rounded-lg border border-slate-200 bg-white p-2">
                <span className="mt-2 w-6 shrink-0 text-right text-xs font-semibold tabular-nums text-slate-500">
                  {entry.enabled ? `${numbers[index]}.` : '–'}
                </span>
                <Textarea
                  // Tall enough to read the whole term without scrolling inside the box.
                  rows={Math.min(10, Math.max(2, Math.ceil(entry.text.length / 62)))}
                  disabled={disabled}
                  className="min-h-[3.25rem] flex-1 text-sm"
                  value={entry.text}
                  aria-label={`Term ${index + 1}`}
                  onChange={event => setClauses(clauses.map((row, i) => (i === index ? { ...row, text: event.target.value } : row)))}
                />
                {!disabled && (
                  <div className="flex shrink-0 flex-col items-center gap-0.5">
                    <Switch
                      checked={entry.enabled}
                      aria-label={`Include term ${index + 1}`}
                      onCheckedChange={value => setClauses(clauses.map((row, i) => (i === index ? { ...row, enabled: value } : row)))}
                    />
                    <div className="flex">
                      <Button size="icon" variant="ghost" className="h-7 w-7" disabled={index === 0} onClick={() => move(index, -1)} aria-label="Move up">
                        <ArrowUp className="h-3.5 w-3.5" />
                      </Button>
                      <Button size="icon" variant="ghost" className="h-7 w-7" disabled={index === clauses.length - 1} onClick={() => move(index, 1)} aria-label="Move down">
                        <ArrowDown className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7 text-rose-700"
                        onClick={() => setClauses(clauses.filter((_, i) => i !== index))}
                        aria-label={`Remove term ${index + 1}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
          {clauses.length === 0 && <p className="rounded-lg border border-dashed border-slate-200 p-3 text-center text-xs text-muted-foreground">No terms.</p>}
        </div>
      </div>

      <div>
        <FieldLabel tip="After the terms. A blank line starts a new paragraph.">Closing</FieldLabel>
        <Textarea rows={4} disabled={disabled} value={template.closing} onChange={event => set('closing', event.target.value)} />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="min-w-0">
          <FieldLabel>Sign-off</FieldLabel>
          <Input disabled={disabled} value={template.signOff} onChange={event => set('signOff', event.target.value)} />
        </div>
        <div className="min-w-0">
          <FieldLabel tip="Printed above the signatory's title; leave blank to sign by hand.">Signatory name</FieldLabel>
          <Input disabled={disabled} value={template.signatoryName} onChange={event => set('signatoryName', event.target.value)} />
        </div>
        <div className="min-w-0">
          <FieldLabel>Signatory title</FieldLabel>
          <Input disabled={disabled} value={template.signatoryTitle} onChange={event => set('signatoryTitle', event.target.value)} />
        </div>
      </div>

      <div>
        <FieldLabel tip="One line each, printed on the right. Leave blank for no acceptance block.">Candidate’s acceptance</FieldLabel>
        <Textarea rows={2} disabled={disabled} value={template.acceptance} onChange={event => set('acceptance', event.target.value)} />
      </div>
    </div>
  );
}

const MARGINS: Array<{ key: 'marginTopMm' | 'marginRightMm' | 'marginBottomMm' | 'marginLeftMm'; label: string }> = [
  { key: 'marginTopMm', label: 'Top' },
  { key: 'marginBottomMm', label: 'Bottom' },
  { key: 'marginLeftMm', label: 'Left' },
  { key: 'marginRightMm', label: 'Right' },
];

/** Paper size, margins, text size and the letterhead switch — in HR Settings and on each letter. */
export function LetterPageSetupEditor({
  page,
  onChange,
  disabled,
  compact,
}: {
  page: LetterPageSetup;
  onChange: (page: LetterPageSetup) => void;
  disabled?: boolean;
  /** Narrow layout, for the letter page's Page setup menu. */
  compact?: boolean;
}) {
  const set = <K extends keyof LetterPageSetup>(key: K, value: LetterPageSetup[K]) => onChange({ ...page, [key]: value });
  return (
    <div className="space-y-3">
      <div className={compact ? 'grid grid-cols-2 gap-3' : 'grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4'}>
        <div className={compact ? 'col-span-2 min-w-0' : 'min-w-0 sm:col-span-2'}>
          <FieldLabel>Paper</FieldLabel>
          <Select value={page.paperSize} disabled={disabled} onValueChange={value => set('paperSize', value as LetterPaperSize)}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              {(Object.keys(LETTER_PAPER_SIZES) as LetterPaperSize[]).map(size => (
                <SelectItem key={size} value={size}>{LETTER_PAPER_SIZES[size].label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="min-w-0">
          <FieldLabel tip="Body text size. Smaller text fits more on a page.">Text size</FieldLabel>
          <Select value={String(page.fontSizePx)} disabled={disabled} onValueChange={value => set('fontSizePx', Number(value))}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              {LETTER_FONT_SIZES.map(size => (
                <SelectItem key={size} value={String(size)}>{size} px{size === 13 ? ' (standard)' : ''}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="min-w-0">
          <div className="flex h-4 items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1">
              <Label className="truncate text-xs">Print letterhead</Label>
              <InfoTip label="About printing the letterhead">
                Switch off to print on pre-printed letterhead paper. The company letterhead is then left out, so raise the top
                margin to clear the printed header.
              </InfoTip>
            </div>
          </div>
          <div className="mt-1 flex h-10 items-center">
            <Switch checked={page.printLetterhead} disabled={disabled} aria-label="Print the letterhead" onCheckedChange={value => set('printLetterhead', value)} />
            <span className="ml-2 text-xs text-muted-foreground">{page.printLetterhead ? 'Printed' : 'Pre-printed paper'}</span>
          </div>
        </div>
      </div>
      <div>
        <FieldLabel tip={`Space between the paper's edge and the text, in millimetres (0 to ${LETTER_MARGIN_LIMIT_MM}).`}>Margins (mm)</FieldLabel>
        <div className="mt-1 grid grid-cols-4 gap-2">
          {MARGINS.map(margin => (
            <label key={margin.key} className="block min-w-0">
              <span className="mb-0.5 block text-[11px] text-muted-foreground">{margin.label}</span>
              <Input
                type="number"
                inputMode="decimal"
                min={0}
                max={LETTER_MARGIN_LIMIT_MM}
                step={0.5}
                disabled={disabled}
                className="px-2 tabular-nums"
                aria-label={`${margin.label} margin in millimetres`}
                value={page[margin.key]}
                onChange={event => set(margin.key, Math.min(LETTER_MARGIN_LIMIT_MM, Math.max(0, Number(event.target.value) || 0)))}
              />
            </label>
          ))}
        </div>
      </div>
    </div>
  );
}

export function OfferLetterFormatEditor({
  template,
  onChange,
  disabled,
}: {
  template: OfferLetterTemplate;
  onChange: (template: OfferLetterTemplate) => void;
  disabled?: boolean;
}) {
  const set = <K extends keyof OfferLetterTemplate>(key: K, value: OfferLetterTemplate[K]) => onChange({ ...template, [key]: value });
  const dateStyles = Object.keys(LETTER_DATE_STYLE_LABELS) as LetterDateStyle[];

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="min-w-0 sm:col-span-2">
          <FieldLabel tip="Tokens: {companyShort}, {fy} (2026-27), {year} (2026), {seq} (the running number), {offerNumber}.">
            Reference number format
          </FieldLabel>
          <Input disabled={disabled} value={template.referenceFormat} onChange={event => set('referenceFormat', event.target.value)} />
        </div>
        <div className="min-w-0">
          <FieldLabel tip="The first number of each financial year's series. Set it to the next number of a register kept by hand; numbers already given are never reused.">
            Series starts at
          </FieldLabel>
          <Input
            type="number"
            inputMode="numeric"
            disabled={disabled}
            value={template.referenceStartAt}
            onChange={event => set('referenceStartAt', Math.max(1, Math.floor(Number(event.target.value) || 1)))}
          />
        </div>
        <div className="min-w-0">
          <FieldLabel tip="Whether {ctcAmount}, {ctcInWords} and {ctcPeriod} speak of the monthly or the annual CTC.">CTC shown</FieldLabel>
          <Select value={template.ctcPeriod} disabled={disabled} onValueChange={value => set('ctcPeriod', value as LetterCtcPeriod)}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="monthly">Per month</SelectItem>
              <SelectItem value="annual">Per annum</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="min-w-0">
          <FieldLabel>Reference label</FieldLabel>
          <Input disabled={disabled} value={template.referenceLabel} onChange={event => set('referenceLabel', event.target.value)} />
        </div>
        <div className="min-w-0">
          <FieldLabel>Date label</FieldLabel>
          <Input disabled={disabled} value={template.dateLabel} onChange={event => set('dateLabel', event.target.value)} />
        </div>
        <div className="min-w-0">
          <FieldLabel>Letter date style</FieldLabel>
          <Select value={template.letterDateStyle} disabled={disabled} onValueChange={value => set('letterDateStyle', value as LetterDateStyle)}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              {dateStyles.map(style => (
                <SelectItem key={style} value={style}>{LETTER_DATE_STYLE_LABELS[style]}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="min-w-0">
          <FieldLabel tip="How {joiningDate} prints.">Joining date style</FieldLabel>
          <Select value={template.joiningDateStyle} disabled={disabled} onValueChange={value => set('joiningDateStyle', value as LetterDateStyle)}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              {dateStyles.map(style => (
                <SelectItem key={style} value={style}>{LETTER_DATE_STYLE_LABELS[style]}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="min-w-0">
          <FieldLabel>“To” label</FieldLabel>
          <Input disabled={disabled} value={template.toLabel} onChange={event => set('toLabel', event.target.value)} />
        </div>
        <div className="min-w-0">
          <FieldLabel>Address block style</FieldLabel>
          <Select value={template.addressStyle} disabled={disabled} onValueChange={value => set('addressStyle', value as LetterAddressStyle)}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="bold-italic">Bold italic</SelectItem>
              <SelectItem value="bold">Bold</SelectItem>
              <SelectItem value="plain">Plain</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="min-w-0">
          <div className="flex h-4 items-center justify-between gap-2">
            <Label className="text-xs">Mobile line</Label>
            <Switch checked={template.showMobile} disabled={disabled} aria-label="Show the mobile line" onCheckedChange={value => set('showMobile', value)} />
          </div>
          <Input className="mt-1" disabled={disabled || !template.showMobile} value={template.mobileLabel} onChange={event => set('mobileLabel', event.target.value)} />
        </div>
        <div className="min-w-0">
          <div className="flex h-4 items-center justify-between gap-2">
            <Label className="text-xs">Email line</Label>
            <Switch checked={template.showEmail} disabled={disabled} aria-label="Show the email line" onCheckedChange={value => set('showEmail', value)} />
          </div>
          <Input className="mt-1" disabled={disabled || !template.showEmail} value={template.emailLabel} onChange={event => set('emailLabel', event.target.value)} />
        </div>
      </div>
    </div>
  );
}
