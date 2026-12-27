import 'server-only';

/**
 * Settings → Checks on the server (`../checks.ts`): a check at Stop refuses the save, one at Warn
 * refuses it once with its message, and the screen sends the save again with that check acknowledged.
 */

import { validateBBEntryAgainstClosure, BB_CONTROL_DOCS, BB_SETTINGS_COLLECTION } from '@/lib/bank-balance-entry-controls';
import { resolveMonthClosure } from '@/lib/site-account-statement-month-closure';

import { btCheckLevels, sortFindings, type BtFinding } from '../checks.ts';
import type { BillTrackingConfig } from '../types';
import { BtError, db, indiaToday } from './context';

/** Refuses the save for what the checks found, unless it is only warnings the person has read. */
export function enforceChecks(config: Pick<BillTrackingConfig, 'settings'>, findings: readonly BtFinding[], acknowledged?: readonly string[]): void {
  const { stops, warnings } = sortFindings(findings, btCheckLevels(config.settings.checks), acknowledged);
  const words = (list: readonly BtFinding[]) => list.map((finding) => finding.message).join(' ');
  if (stops.length) throw new BtError(words(stops), 409, { stops });
  if (warnings.length) throw new BtError(words(warnings), 409, { warnings });
}

/** Whether Bank Balance has closed the month a receipt's credit falls in, for the account it is in. */
export async function bankMonthFinding(date: string, account: { id: string; name?: string } | null | undefined): Promise<BtFinding[]> {
  if (!account) return [];
  const snapshot = await db().collection(BB_SETTINGS_COLLECTION).doc(BB_CONTROL_DOCS.monthClosure).get();
  const verdict = validateBBEntryAgainstClosure({ date, settings: resolveMonthClosure(snapshot.data(), indiaToday()), kind: 'receipt', accountIds: [account.id], nameOf: () => account.name || 'this account', label: 'The receipt date' });
  return verdict.ok ? [] : [{ check: 'bankMonthClosed', message: verdict.reason ?? 'That month is closed in Bank Balance.' }];
}
