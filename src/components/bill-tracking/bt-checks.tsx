'use client';

/**
 * Settings → Checks on the screens. The server refuses a save once for each check set to Warn, saying
 * what it found; this shows those messages and, if the person goes on, sends the same save again with
 * them acknowledged. A check set to Stop comes back as an ordinary error.
 */

import { useCallback, useRef, useState } from 'react';

import { ConfirmDialog } from '@/components/shared/confirm-dialog';

import { BtApiError } from './bt-client';

interface Warning {
  check: string;
  message: string;
}

/** Thrown by `run` when the person reads the warning and goes back: nothing was saved, and there is no error to show. */
export class SaveWithdrawn extends Error {
  constructor() {
    super('Not saved.');
    this.name = 'SaveWithdrawn';
  }
}

const warningsOf = (error: unknown): Warning[] | null => {
  if (!(error instanceof BtApiError) || error.status !== 409) return null;
  const warnings = (error.details as { warnings?: Warning[] } | undefined)?.warnings;
  return Array.isArray(warnings) && warnings.length ? warnings : null;
};

/**
 * `const checked = useCheckedSave()`, then `await checked.run((acknowledged) => btFetch(path, { body: { …, acknowledged } }))`
 * and render `checked.dialog`. `run` gives what the save returns; it throws `SaveWithdrawn` if the person
 * goes back, and any other error as it is.
 */
export function useCheckedSave() {
  const [warnings, setWarnings] = useState<Warning[] | null>(null);
  const answer = useRef<((goOn: boolean) => void) | null>(null);
  const reply = (goOn: boolean) => {
    answer.current?.(goOn);
    answer.current = null;
    setWarnings(null);
  };

  const run = useCallback(async <T,>(save: (acknowledged: string[]) => Promise<T>): Promise<T> => {
    const acknowledged: string[] = [];
    for (;;) {
      try {
        return await save(acknowledged);
      } catch (error) {
        const found = warningsOf(error);
        // A warning already accepted coming back would ask the same thing for ever.
        if (!found || found.every((warning) => acknowledged.includes(warning.check))) throw error;
        const goOn = await new Promise<boolean>((resolve) => {
          answer.current = resolve;
          setWarnings(found);
        });
        if (!goOn) throw new SaveWithdrawn();
        acknowledged.push(...found.map((warning) => warning.check));
      }
    }
  }, []);

  const dialog = (
    <ConfirmDialog
      open={warnings !== null}
      onOpenChange={(open) => {
        if (!open) reply(false);
      }}
      title="Check before saving"
      description={warnings?.length === 1 ? 'Something here does not look right.' : 'Some things here do not look right.'}
      confirmLabel="Save anyway"
      cancelLabel="Go back"
      onConfirm={() => reply(true)}
    >
      <ul className="space-y-2 text-sm">
        {(warnings ?? []).map((warning) => (
          <li key={`${warning.check}-${warning.message}`} className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">
            {warning.message}
          </li>
        ))}
      </ul>
    </ConfirmDialog>
  );
  return { run, dialog };
}

/** A new id for one save of a form: kept until it succeeds, so sending it again never records it twice. */
export const newRequestId = (): string => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`);
