'use client';

import { useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { monthTitle, spanOf, stepSpan } from './calendar-model';

const MONTHS = Array.from({ length: 12 }, (_, index) => ({
  key: String(index + 1).padStart(2, '0'),
  label: new Date(2000, index, 1).toLocaleString('en-IN', { month: 'short' }),
}));

/** Previous, the month or week by name (press it to pick any month), next, and back to today. */
export function PeriodNav({ unit, date, today, onChange }: { unit: 'month' | 'week'; date: string; today: string; onChange: (date: string) => void }) {
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(() => Number(date.slice(0, 4)));
  const span = spanOf(unit, date);
  const previous = spanOf(unit, stepSpan(unit, date, -1));
  const next = spanOf(unit, stepSpan(unit, date, 1));
  const isCurrent = today >= span.from && today <= span.to;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      <Button type="button" variant="outline" size="icon" className="h-9 w-9" aria-label={`Previous ${unit}: ${previous.title}`} title={previous.title} onClick={() => onChange(previous.from)}>
        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
      </Button>
      <Popover
        open={open}
        onOpenChange={(value) => {
          if (value) setYear(Number(date.slice(0, 4)));
          setOpen(value);
        }}
      >
        <h2>
          <PopoverTrigger asChild>
            <Button type="button" variant="ghost" className="h-9 min-w-[10.5rem] justify-between gap-1 px-2.5 text-[15px] font-semibold" aria-label={`${span.title}. Pick a month`}>
              {span.title}
              <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            </Button>
          </PopoverTrigger>
        </h2>
        <PopoverContent align="start" className="w-64 p-3">
          <div className="mb-2 flex items-center justify-between">
            <Button type="button" variant="ghost" size="icon" className="h-8 w-8" aria-label={`Year ${year - 1}`} onClick={() => setYear(year - 1)}>
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </Button>
            <span className="text-sm font-semibold tabular-nums" aria-live="polite">{year}</span>
            <Button type="button" variant="ghost" size="icon" className="h-8 w-8" aria-label={`Year ${year + 1}`} onClick={() => setYear(year + 1)}>
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {MONTHS.map((month) => {
              const key = `${year}-${month.key}`;
              const isShown = date.startsWith(key);
              return (
                <Button
                  key={month.key}
                  type="button"
                  size="sm"
                  variant={isShown ? 'default' : 'outline'}
                  className={cn(today.startsWith(key) && !isShown && 'border-primary')}
                  aria-label={monthTitle(`${key}-01`)}
                  aria-current={isShown ? 'date' : undefined}
                  action={false}
                  onClick={() => {
                    onChange(`${key}-01`);
                    setOpen(false);
                  }}
                >
                  {month.label}
                </Button>
              );
            })}
          </div>
        </PopoverContent>
      </Popover>
      <Button type="button" variant="outline" size="icon" className="h-9 w-9" aria-label={`Next ${unit}: ${next.title}`} title={next.title} onClick={() => onChange(next.from)}>
        <ChevronRight className="h-4 w-4" aria-hidden="true" />
      </Button>
      <Button type="button" variant="outline" className="h-9" disabled={isCurrent} onClick={() => onChange(today)}>Today</Button>
    </div>
  );
}
