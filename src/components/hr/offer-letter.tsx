'use client';

import { Fragment } from 'react';
import { LetterheadPage } from '@/components/shared/company-letterhead';
import type { CompanyProfile } from '@/lib/company-profile';
import {
  DEFAULT_LETTER_PAGE,
  LETTER_PAPER_SIZES,
  letterPageCss,
  type LetterRun,
  type RenderedOfferLetter,
} from '@/lib/hr-offer-letter';
import { cn } from '@/lib/utils';

/**
 * The offer letter on the company letterhead — the one drawing used by the HR print page, the
 * settings preview and the candidate's portal, so all three read the same.
 *
 * Laid out like the company's own letter: reference and date on one line, the To-block, the
 * underlined title, the salutation, the appointment paragraph, numbered clauses, the closing lines,
 * the signatory, and the candidate's acceptance on the right. Text comes as runs (never HTML).
 */

export function LetterText({ runs }: { runs: LetterRun[] }) {
  return (
    <>
      {runs.map((run, index) => {
        const className = cn(run.bold && 'font-bold', run.italic && 'italic');
        if (run.sup) {
          return (
            <sup key={index} className={className}>
              {run.text}
            </sup>
          );
        }
        return className ? (
          <span key={index} className={className}>
            {run.text}
          </span>
        ) : (
          <Fragment key={index}>{run.text}</Fragment>
        );
      })}
    </>
  );
}

export function OfferLetterDocument({
  letter,
  profile,
  className,
}: {
  letter: RenderedOfferLetter;
  /** The company profile to draw the letterhead from; omit to use the stored one. */
  profile?: CompanyProfile;
  className?: string;
}) {
  const addressClass = cn(
    letter.addressStyle !== 'plain' && 'font-bold',
    letter.addressStyle === 'bold-italic' && 'italic',
  );
  // Letters rendered before page setup existed (the portal's older responses) carry no page.
  const page = letter.page || DEFAULT_LETTER_PAGE;

  const body = (
      <div className="offer-letter whitespace-pre-line leading-relaxed" style={{ fontSize: `${page.fontSizePx}px` }}>
        <div className="mt-4 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 font-bold">
          <p>
            {letter.referenceLabel} <LetterText runs={letter.reference} />
          </p>
          <p>
            {letter.dateLabel} <LetterText runs={letter.date} />
          </p>
        </div>

        {(letter.toLabel || letter.addressLines.length > 0) && (
          <div className="mt-5">
            {letter.toLabel && <p className="font-bold">{letter.toLabel}</p>}
            {letter.addressLines.length > 0 && (
              <div className={cn('mt-3', addressClass)}>
                {letter.addressLines.map((line, index) => (
                  <p key={index}>{line}</p>
                ))}
              </div>
            )}
          </div>
        )}

        {letter.title && <p className="mt-5 text-center text-[1.08em] font-bold underline underline-offset-2">{letter.title}</p>}

        {letter.salutation.length > 0 && (
          <p className="mt-5">
            <LetterText runs={letter.salutation} />
          </p>
        )}

        {letter.opening.length > 0 && (
          <p className="mt-4 text-justify">
            <LetterText runs={letter.opening} />
          </p>
        )}

        {letter.clauses.length > 0 && (
          <ol className="mt-6 list-decimal space-y-2.5 pl-10 text-justify marker:font-normal">
            {letter.clauses.map((runs, index) => (
              <li key={index} className="break-inside-avoid pl-1">
                <LetterText runs={runs} />
              </li>
            ))}
          </ol>
        )}

        {letter.closing.length > 0 && (
          <div className="mt-8 space-y-3">
            {letter.closing.map((runs, index) => (
              <p key={index} className="text-justify">
                <LetterText runs={runs} />
              </p>
            ))}
          </div>
        )}

        <div className="mt-4 break-inside-avoid">
          {letter.signOff.length > 0 && (
            <p>
              <LetterText runs={letter.signOff} />
            </p>
          )}
          <div className="mt-10">
            {letter.signatoryName && <p className="font-semibold">{letter.signatoryName}</p>}
            {letter.signatoryTitle && <p>{letter.signatoryTitle}</p>}
          </div>
          {letter.acceptance.length > 0 && (
            <div className="mt-6 space-y-3 text-right">
              {letter.acceptance.map((line, index) => (
                <p key={index}>{line}</p>
              ))}
            </div>
          )}
        </div>
      </div>
  );

  const surface = cn('keep-light bg-white text-slate-900 print:text-black', className);
  // Off for pre-printed letterhead paper: the top margin leaves room for the printed header.
  return page.printLetterhead ? (
    <LetterheadPage profile={profile} className={surface}>
      {body}
    </LetterheadPage>
  ) : (
    <div className={surface}>{body}</div>
  );
}

/**
 * The letter on a sheet of its paper — size and margins from its page setup — and the print rule
 * that makes the printer use the same. The rule comes after the document so it outranks a custom
 * letterhead's own page margin.
 */
export function LetterSheet({
  letter,
  profile,
  className,
}: {
  letter: RenderedOfferLetter;
  profile?: CompanyProfile;
  className?: string;
}) {
  const page = letter.page || DEFAULT_LETTER_PAGE;
  const paper = LETTER_PAPER_SIZES[page.paperSize] || LETTER_PAPER_SIZES.A4;
  return (
    <>
      <div
        className={cn(
          'keep-light mx-auto w-full bg-white shadow-md print:m-0 print:!min-h-0 print:!max-w-none print:!p-0 print:shadow-none',
          className,
        )}
        style={{
          maxWidth: `${paper.widthMm}mm`,
          minHeight: `${paper.heightMm}mm`,
          padding: `${page.marginTopMm}mm ${page.marginRightMm}mm ${page.marginBottomMm}mm ${page.marginLeftMm}mm`,
        }}
      >
        <OfferLetterDocument letter={letter} profile={profile} />
      </div>
      <style>{`@media print { ${letterPageCss(page)} }`}</style>
    </>
  );
}
