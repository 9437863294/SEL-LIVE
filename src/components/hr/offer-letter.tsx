'use client';

import { Fragment } from 'react';
import { LetterheadPage } from '@/components/shared/company-letterhead';
import type { CompanyProfile } from '@/lib/company-profile';
import type { LetterRun, RenderedOfferLetter } from '@/lib/hr-offer-letter';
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

  return (
    <LetterheadPage profile={profile} className={cn('keep-light bg-white text-slate-900 print:text-black', className)}>
      <div className="offer-letter whitespace-pre-line text-[13px] leading-relaxed">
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

        {letter.title && <p className="mt-5 text-center text-sm font-bold underline underline-offset-2">{letter.title}</p>}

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
    </LetterheadPage>
  );
}
