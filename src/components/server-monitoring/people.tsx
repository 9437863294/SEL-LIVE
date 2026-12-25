'use client';

/** Choosing people: one in a dialog, or a list of them on a form. */

import { useEffect, useState } from 'react';
import { Loader2, Plus, Search, X } from 'lucide-react';

import { ErrorNotice } from '@/components/application-update-status/ui';
import { FormDialog } from '@/components/shared/form-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { monitoringGet } from './api';

export interface Person {
  id: string;
  code: string;
  name: string;
  designation: string;
}
/** Somebody looked up by name or number and chosen. */
export function PersonDialog({ title, open, onOpenChange, onPick, busy }: { title: string; open: boolean; onOpenChange: (open: boolean) => void; onPick: (person: Person) => void; busy: boolean }) {
  const [words, setWords] = useState('');
  const [found, setFound] = useState<{ words: string; people: Person[]; error: string | null }>({ words: '', people: [], error: null });
  const [turn, setTurn] = useState(0);
  const asked = words.trim();
  useEffect(() => {
    if (asked.length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      monitoringGet<{ people: Person[] }>(`people?q=${encodeURIComponent(asked)}`, controller.signal)
        .then(({ people }) => setFound({ words: asked, people, error: null }))
        .catch((error: unknown) => !controller.signal.aborted && setFound({ words: asked, people: [], error: error instanceof Error ? error.message : 'The search failed.' }));
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [asked, turn]);
  const waiting = asked.length >= 2 && found.words !== asked;
  return (
    <FormDialog open={open} onOpenChange={onOpenChange} title={title} size="sm" footer={<Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>}>
      <div className="flex flex-col gap-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input autoFocus aria-label="Name or employee number" placeholder="Name or employee number" className="pl-8" value={words} onChange={(event) => setWords(event.target.value)} />
        </div>
        {found.error && !waiting ? <ErrorNotice message={found.error} onRetry={() => setTurn((value) => value + 1)} /> : null}
        {asked.length < 2 ? (
          <p className="text-sm text-muted-foreground">Type at least two letters.</p>
        ) : waiting ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Searching</p>
        ) : found.people.length ? (
          <ul className="max-h-72 divide-y overflow-y-auto rounded-lg border">
            {found.people.map((person) => (
              <li key={person.id}>
                <button type="button" disabled={busy} onClick={() => onPick(person)} className="w-full px-3 py-2 text-left text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none disabled:opacity-60">
                  {[person.code, person.name, person.designation].filter(Boolean).join(' · ')}
                </button>
              </li>
            ))}
          </ul>
        ) : found.error ? null : (
          <p className="text-sm text-muted-foreground">Nobody found.</p>
        )}
      </div>
    </FormDialog>
  );
}

/** The people of a setting, each with a way out, and a button to add one. */
export function PeopleField({ label, people, onChange, disabled = false }: { label: string; people: ReadonlyArray<{ id: string; name: string }>; onChange: (people: Array<{ id: string; name: string }>) => void; disabled?: boolean }) {
  const [adding, setAdding] = useState(false);
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {people.map((person) => (
          <span key={person.id} className="inline-flex min-w-0 items-center gap-1 rounded-full border bg-muted py-1 pl-3 pr-1 text-sm">
            <span className="truncate">{person.name || person.id}</span>
            <button type="button" disabled={disabled} aria-label={`Remove ${person.name || person.id}`} onClick={() => onChange(people.filter((item) => item.id !== person.id))} className="rounded-full p-0.5 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </span>
        ))}
        {people.length ? null : <span className="text-sm text-muted-foreground">Nobody</span>}
        <Button type="button" size="sm" variant="outline" disabled={disabled || people.length >= 30} onClick={() => setAdding(true)}>
          <Plus className="mr-1.5 h-4 w-4" />
          Add
        </Button>
      </div>
      {adding ? <PersonDialog title={label} open busy={false} onOpenChange={setAdding} onPick={({ id, name }) => { if (!people.some((item) => item.id === id)) onChange([...people, { id, name }]); setAdding(false); }} /> : null}
    </div>
  );
}
