/**
 * Saving something once.
 *
 * A form that adds to the bank ledger could be saved twice in two ways. The button could fire again
 * while the first save was still running, or after it, while the page was leaving with its rows still
 * filled in. And a save whose answer was lost (a dropped connection) could be tried again although
 * the first one had gone through. `createSubmitGuard` closes the first, `commitOnce` the second.
 *
 * Importless, so `node --test` loads it directly (tests/submit-once.test.mjs).
 */

export interface SubmitGuard {
  /** True once per save: false while one is running, and for good after `finish`. */
  tryBegin(): boolean;
  /** The save failed, or the form was cleared for the next one: it may be saved again. */
  release(): void;
  /** Saved and leaving the page: this form is never saved again. */
  finish(): void;
}

export function createSubmitGuard(): SubmitGuard {
  let state: 'open' | 'saving' | 'finished' = 'open';
  return {
    tryBegin() {
      if (state !== 'open') return false;
      state = 'saving';
      return true;
    },
    release() {
      if (state === 'saving') state = 'open';
    },
    finish() {
      state = 'finished';
    },
  };
}

/**
 * Runs a save whose documents have ids fixed before the first attempt, so trying again can only
 * write the same documents. When it fails, asks whether an earlier attempt had in fact saved them:
 * if so that is the answer ('already-saved'); otherwise the failure stands and is thrown. A check
 * that itself fails counts as "not known to be saved".
 */
export async function commitOnce(commit: () => Promise<unknown>, wasSaved: () => Promise<boolean>): Promise<'saved' | 'already-saved'> {
  try {
    await commit();
    return 'saved';
  } catch (error) {
    const saved = await wasSaved().catch(() => false);
    if (saved) return 'already-saved';
    throw error;
  }
}
