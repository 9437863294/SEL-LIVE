'use client';

/** The pieces the forms of Settings and of alert rules are made of. */

import type { ReactNode } from 'react';

import { SectionTitle } from '@/components/application-update-status/ui';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

export function Section({ title, info, actions, children }: { title: string; info?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <Card className="min-w-0">
      <CardContent className="flex flex-col gap-3 p-4 sm:p-5">
        <SectionTitle info={info} actions={actions}>
          {title}
        </SectionTitle>
        {children}
      </CardContent>
    </Card>
  );
}

export function NumberField({ id, label, value, onChange, disabled, step }: { id: string; label: string; value: number; onChange: (value: number) => void; disabled: boolean; step?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
        {label}
      </label>
      <Input id={id} type="number" inputMode="decimal" step={step ?? 'any'} className="h-9" value={Number.isFinite(value) ? value : ''} disabled={disabled} onChange={(event) => onChange(event.target.value === '' ? Number.NaN : Number(event.target.value))} />
    </div>
  );
}
