/**
 * The next free request number for a request raised by the system (the Admin SDK flow in
 * src/ai/flows/create-expense-request-flow.ts).
 *
 * The serial counter can point at numbers already used: history imported with its own numbers from
 * the file leaves it where it was. Daily Requisition finds a request by its number, so a repeated
 * one would be received as the wrong request. New Request and the import step over used numbers
 * with `allocateRequestNos`; this does the same for a caller that cannot hold every number in
 * memory, asking about a few candidates at a time.
 *
 * Pure: the caller supplies the lookup. Runs under plain node for tests.
 */

import { allocateRequestNos, type ExpenseSerialConfig } from './expenses-import.ts';

/** Three spellings each keeps one lookup within the 30 values Firestore allows an `in` filter. */
const WINDOW = 10;
/** Past this many used numbers in a row the counter is wrong, not merely behind. */
const MAX_WINDOWS = 100;

/**
 * The first number from the counter on that `takenAmong` does not report, and where the counter
 * goes next. `takenAmong` is given at most 30 numbers and answers with those already recorded.
 */
export async function nextFreeRequestNo(
  config: ExpenseSerialConfig,
  takenAmong: (candidates: string[]) => Promise<string[]>,
): Promise<{ requestNo: string; nextIndex: number }> {
  let startingIndex = Number.isFinite(config.startingIndex) ? Number(config.startingIndex) : 1;
  for (let turn = 0; turn < MAX_WINDOWS; turn += 1) {
    const window = allocateRequestNos({ ...config, startingIndex }, WINDOW);
    const spellings = [...new Set(window.requestNos.flatMap((no) => [no, no.toUpperCase(), no.toLowerCase()]))];
    const taken = await takenAmong(spellings);
    const { requestNos, nextIndex } = allocateRequestNos({ ...config, startingIndex }, 1, taken);
    if (nextIndex <= window.nextIndex) return { requestNo: requestNos[0], nextIndex };
    startingIndex = window.nextIndex;
  }
  throw new Error('No free request number was found near the serial counter. Check the department serial number in Expenses settings.');
}
