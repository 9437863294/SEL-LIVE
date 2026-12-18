'use client';

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowLeft, FileCog, Loader2, PanelLeftClose, PencilLine, Printer, RotateCcw, Save, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Textarea } from '@/components/ui/textarea';
import { InfoTip } from '@/components/shared/info-tip';
import {
  LETTER_DATE_STYLE_LABELS,
  LETTER_PAPER_SIZES,
  formatLetterDate,
  letterRunsText,
  type OfferLetterEdition,
  type RenderedOfferLetter,
} from '@/lib/hr-offer-letter';
import { HrAlertNotice } from './hr-ui';
import { HrSuggestInput } from './hr-multi-picker';
import { LetterSheet } from './offer-letter';
import { LetterPageSetupEditor, OfferLetterTextEditor } from './offer-letter-editor';

/**
 * The page an issued letter is prepared and printed from — the offer letter and the appointment
 * letter both. The letter fills the screen on its own paper; the editor opens only when asked for,
 * and the page setup (paper, margins, text size, letterhead) sits in a menu on the toolbar.
 *
 * A `print` route, so the module chrome steps aside and the page prints as just the letter.
 */

const TITLES = ['Mr', 'Ms', 'Mrs', 'Dr'];

function FieldLabel({ children, tip }: { children: ReactNode; tip?: ReactNode }) {
  return (
    <div className="flex h-4 min-w-0 items-center gap-1">
      <Label className="truncate text-xs">{children}</Label>
      {tip ? <InfoTip label={`About “${typeof children === 'string' ? children : 'this field'}”`}>{tip}</InfoTip> : null}
    </div>
  );
}

export interface LetterWorkspaceProps {
  /** e.g. "Offer letter · Name". */
  heading: string;
  /** e.g. the record number and the letter's reference. */
  subheading: string;
  status?: ReactNode;
  back: { href: string; label: string; onClick?: (event: React.MouseEvent<HTMLAnchorElement>) => void };
  letter: RenderedOfferLetter;
  edition: OfferLetterEdition;
  /** Whether this person may change and save the letter now. */
  editable: boolean;
  /** Shown above the letter when it can no longer be changed. */
  lockedNotice?: ReactNode;
  dirty: boolean;
  /** Whether the letter has been saved at least once (has its reference number). */
  saved: boolean;
  saving: boolean;
  onEdition: (patch: Partial<OfferLetterEdition>) => void;
  onSave: () => Promise<boolean>;
  /** Puts the wording back to the current HR Settings template. */
  onResetTemplate: () => void;
  tokens?: ReadonlyArray<{ token: string; meaning: string }>;
  /** What the joining date field says about itself. */
  joiningDateTip: string;
  /** The record's own joining date, offered when the letter's differs from it. */
  joiningDateHint?: { date: string; label: string };
  /** More toolbar buttons, before Print (the appointment letter's Email). */
  extraActions?: ReactNode;
}

export function LetterWorkspace({
  heading,
  subheading,
  status,
  back,
  letter,
  edition,
  editable,
  lockedNotice,
  dirty,
  saved,
  saving,
  onEdition,
  onSave,
  onResetTemplate,
  tokens,
  joiningDateTip,
  joiningDateHint,
  extraActions,
}: LetterWorkspaceProps) {
  const [showEditor, setShowEditor] = useState(false);
  const page = edition.template.page;
  const paper = LETTER_PAPER_SIZES[page.paperSize] || LETTER_PAPER_SIZES.A4;
  const hintDiffers = Boolean(joiningDateHint?.date) && joiningDateHint?.date !== edition.joiningDate;

  const print = async () => {
    if (editable && (dirty || !saved)) {
      const ok = await onSave();
      if (!ok) return;
      // Let the saved reference number render before the print dialog takes its snapshot.
      await new Promise(resolve => setTimeout(resolve, 400));
    }
    window.print();
  };

  return (
    <div className="min-h-screen bg-slate-100 print:min-h-0 print:bg-white">
      {/* Toolbar — screen only. */}
      <div className="sticky top-0 z-20 flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white/95 px-3 py-2 backdrop-blur print:hidden sm:px-4">
        <Button asChild size="icon" variant="ghost" className="h-8 w-8" aria-label={back.label} title={back.label}>
          <Link href={back.href} onClick={back.onClick}>
            <ArrowLeft className="h-4 w-4" />
          </Link>
        </Button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-slate-800">{heading}</p>
          <p className="truncate text-xs text-muted-foreground">{subheading}</p>
        </div>
        {status}

        <Popover>
          <PopoverTrigger asChild>
            <Button size="sm" variant="outline" className="gap-1.5">
              <FileCog className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Page setup</span>
              <span className="text-[11px] text-muted-foreground">{page.paperSize}</span>
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-[min(92vw,24rem)] space-y-3 p-4">
            <div>
              <p className="text-sm font-semibold text-slate-800">Page setup</p>
              <p className="text-xs text-muted-foreground">
                {paper.label}. Set your printer’s dialog to the same paper, with margins “Default” and scale 100%.
              </p>
            </div>
            <LetterPageSetupEditor page={page} compact onChange={next => onEdition({ template: { ...edition.template, page: next } })} />
            {!editable && (
              <p className="rounded-md bg-slate-50 px-2.5 py-2 text-xs text-muted-foreground">
                This letter is fixed, so these changes apply to this print only.
              </p>
            )}
          </PopoverContent>
        </Popover>

        {editable && (
          <Button
            size="sm"
            variant={showEditor ? 'secondary' : 'outline'}
            className="gap-1.5"
            aria-label={showEditor ? 'Close editor' : 'Edit letter'}
            onClick={() => setShowEditor(value => !value)}
          >
            {showEditor ? <PanelLeftClose className="h-3.5 w-3.5" /> : <PencilLine className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">{showEditor ? 'Close editor' : 'Edit letter'}</span>
          </Button>
        )}
        {editable && (
          <Button size="sm" variant="outline" className="gap-1.5" aria-label="Save" disabled={saving || (!dirty && saved)} onClick={() => void onSave()}>
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">Save</span>
          </Button>
        )}
        {extraActions}
        <Button size="sm" className="gap-1.5" disabled={saving} onClick={() => void print()}>
          <Printer className="h-3.5 w-3.5" /> Print<span className="hidden sm:inline"> / PDF</span>
        </Button>
      </div>

      <div className="flex flex-col gap-4 p-3 sm:p-4 lg:flex-row lg:items-start print:block print:p-0">
        {editable && showEditor && (
          <aside className="w-full shrink-0 space-y-4 rounded-lg border border-slate-200 bg-white p-4 print:hidden lg:sticky lg:top-16 lg:max-h-[calc(100vh-5rem)] lg:w-[28rem] lg:overflow-y-auto">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-semibold text-slate-800">Edit this letter</p>
              <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Close the editor" onClick={() => setShowEditor(false)}>
                <X className="h-4 w-4" />
              </Button>
            </div>
            {dirty && (
              <HrAlertNotice tone="amber" title="Unsaved changes">
                Save to keep them; printing saves them too.
              </HrAlertNotice>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="min-w-0">
                <FieldLabel tip="Leave blank and the next number of the series is given when the letter is saved. Type one to use your own.">
                  Reference number
                </FieldLabel>
                <Input value={edition.referenceNo} placeholder="Given on save" onChange={event => onEdition({ referenceNo: event.target.value })} />
              </div>
              <div className="min-w-0">
                <FieldLabel tip={`The date the letter is issued, printed beside the reference as ${LETTER_DATE_STYLE_LABELS[edition.template.letterDateStyle]}.`}>
                  Letter date
                </FieldLabel>
                <Input type="date" value={edition.letterDate} onChange={event => onEdition({ letterDate: event.target.value })} />
              </div>
              <div className="min-w-0">
                <FieldLabel tip={joiningDateTip}>Joining date</FieldLabel>
                <Input type="date" value={edition.joiningDate} onChange={event => onEdition({ joiningDate: event.target.value })} />
                {hintDiffers && joiningDateHint && (
                  <button
                    type="button"
                    className="mt-1 text-left text-[11px] font-medium text-indigo-700 hover:underline"
                    onClick={() => onEdition({ joiningDate: joiningDateHint.date })}
                  >
                    Use {letterRunsText(formatLetterDate(joiningDateHint.date, 'day-month-year'))} ({joiningDateHint.label})
                  </button>
                )}
              </div>
              <div className="min-w-0">
                <FieldLabel tip="Mr, Ms, Dr… — leave blank for none.">Candidate’s title</FieldLabel>
                <HrSuggestInput value={edition.candidateTitle} suggestions={TITLES} onChange={value => onEdition({ candidateTitle: value })} />
              </div>
              <div className="min-w-0">
                <FieldLabel>Place of posting</FieldLabel>
                <Input value={edition.workLocation} placeholder="e.g. Site Office" onChange={event => onEdition({ workLocation: event.target.value })} />
              </div>
              <div className="min-w-0">
                <FieldLabel>Reports to</FieldLabel>
                <Input value={edition.reportingTo} onChange={event => onEdition({ reportingTo: event.target.value })} />
              </div>
              <div className="min-w-0 sm:col-span-2">
                <FieldLabel tip="One line each. Filled in from the candidate’s record when it has an address; a change here stays on this letter.">
                  Candidate’s address
                </FieldLabel>
                <Textarea rows={3} value={edition.candidateAddress} onChange={event => onEdition({ candidateAddress: event.target.value })} />
              </div>
            </div>

            <div className="space-y-3 border-t border-slate-100 pt-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-semibold text-slate-800">Wording</p>
                <Button size="sm" variant="ghost" className="h-7 gap-1.5" onClick={onResetTemplate}>
                  <RotateCcw className="h-3.5 w-3.5" /> Use the current template
                </Button>
              </div>
              <OfferLetterTextEditor template={edition.template} tokens={tokens} onChange={template => onEdition({ template })} />
            </div>
          </aside>
        )}

        <div className="min-w-0 flex-1">
          {lockedNotice && <div className="mx-auto mb-3 max-w-[216mm] print:hidden">{lockedNotice}</div>}
          <LetterSheet letter={letter} />
        </div>
      </div>
    </div>
  );
}
