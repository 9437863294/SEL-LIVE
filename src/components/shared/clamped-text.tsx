'use client';

/**
 * A long text held to a few lines, for BOQ and item descriptions in tables and lists. With the
 * mouse on it the whole text opens beside it; on a touch screen a tap opens it in place. A text
 * that already fits does neither.
 *
 * Not for print sheets: paper has to show everything.
 */

import * as React from 'react';
import { Portal } from '@radix-ui/react-tooltip';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

const LINES = { 1: 'line-clamp-1', 2: 'line-clamp-2', 3: 'line-clamp-3' } as const;

export function ClampedText({
  text,
  lines = 3,
  empty = '—',
  lead,
  leadClassName,
  className,
}: {
  text: string | null | undefined;
  /** How many lines show before the rest is held back. */
  lines?: keyof typeof LINES;
  /** What stands there when there is no text. */
  empty?: string;
  /** The item's number, in front of the text on the same line. */
  lead?: string;
  leadClassName?: string;
  className?: string;
}) {
  const ref = React.useRef<HTMLSpanElement>(null);
  const [isTipOpen, setIsTipOpen] = React.useState(false);
  const [isOpened, setIsOpened] = React.useState(false);
  const whole = text?.trim();
  const number = lead ? (
    <span className={leadClassName}>
      <span className="font-medium">{lead}</span>
      <span className="text-muted-foreground"> · </span>
    </span>
  ) : null;
  if (!whole)
    return (
      <span className={className}>
        {number}
        {empty}
      </span>
    );

  /** Whether anything is held back now; the width decides, so it is asked at the moment it matters. */
  const isCut = () => Boolean(ref.current && ref.current.scrollHeight > ref.current.clientHeight + 1);

  return (
    <TooltipProvider delayDuration={200} skipDelayDuration={100}>
      <Tooltip open={isTipOpen} onOpenChange={(open) => setIsTipOpen(open && !isOpened && isCut())}>
        <TooltipTrigger asChild>
          <span
            ref={ref}
            className={cn('break-words', className, isOpened ? 'block whitespace-pre-line' : LINES[lines])}
            onPointerUp={(event) => {
              if (event.pointerType !== 'mouse' && (isOpened || isCut())) setIsOpened((open) => !open);
            }}
          >
            {number}
            {whole}
          </span>
        </TooltipTrigger>
        <Portal>
          <TooltipContent
            align="start"
            collisionPadding={12}
            className="max-h-[var(--radix-tooltip-content-available-height)] max-w-[min(36rem,calc(100vw-1.5rem))] overflow-y-auto whitespace-pre-line break-words text-left text-sm font-normal leading-relaxed"
          >
            {whole}
          </TooltipContent>
        </Portal>
      </Tooltip>
    </TooltipProvider>
  );
}
