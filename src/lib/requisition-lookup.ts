'use client';

/**
 * Asks whether a number typed on a payment is a real Daily Requisition, through
 * `/api/bank-balance/requisition-lookup` (which says why it is a route and not a query).
 */

import { auth } from './firebase';
import { MAX_LOOKUP_REFS, refKey, type RequisitionLookupMatch, type RequisitionLookupResult } from './requisition-lookup-core';

export type { RequisitionLookupMatch } from './requisition-lookup-core';

async function askFor(refs: string[], token: string): Promise<RequisitionLookupResult[]> {
  const query = new URLSearchParams();
  refs.forEach((ref) => query.append('ref', ref));
  const response = await fetch(`/api/bank-balance/requisition-lookup?${query.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store',
  });
  const data = (await response.json().catch(() => ({}))) as { results?: RequisitionLookupResult[]; error?: unknown };
  if (!response.ok || !Array.isArray(data.results)) {
    throw new Error(typeof data.error === 'string' ? data.error : 'Daily Requisition could not be checked for these numbers.');
  }
  return data.results;
}

/**
 * The requisitions carrying each number as their Reception No. or DEP No., ignoring case and
 * padding: live ones first, and an empty list for a number that is no requisition. Keyed by the
 * number as it was given. Blank ones are left out.
 *
 * Throws when it could not be checked. That is not "no requisition": a payment that depends on the
 * answer must not go out without one.
 */
export async function lookupRequisitions(refs: string[]): Promise<Map<string, RequisitionLookupMatch[]>> {
  const asked = new Map<string, string>();
  for (const ref of refs) if (refKey(ref) && !asked.has(refKey(ref))) asked.set(refKey(ref), ref.trim());
  const found = new Map<string, RequisitionLookupMatch[]>();
  if (!asked.size) return found;

  const user = auth.currentUser;
  if (!user) throw new Error('Your session has expired. Please sign in again.');
  const token = await user.getIdToken();
  const wanted = [...asked.values()];
  const byKey = new Map<string, RequisitionLookupMatch[]>();
  for (let at = 0; at < wanted.length; at += MAX_LOOKUP_REFS) {
    for (const result of await askFor(wanted.slice(at, at + MAX_LOOKUP_REFS), token)) byKey.set(refKey(result.ref), result.matches);
  }
  for (const ref of refs) {
    const key = refKey(ref);
    if (!key) continue;
    const matches = byKey.get(key);
    if (!matches) throw new Error(`${ref.trim()} could not be checked in Daily Requisition.`);
    found.set(ref, matches);
    found.set(ref.trim(), matches);
  }
  return found;
}
