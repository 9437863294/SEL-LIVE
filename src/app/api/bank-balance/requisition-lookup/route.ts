import { NextResponse } from 'next/server';
import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { AccessDeniedError, accessErrorResponse, authenticateAccess } from '@/lib/access-control-server';
import { hasPermission } from '@/lib/access-control';
import { MAX_LOOKUP_REFS, MAX_REF_LENGTH } from '@/lib/requisition-lookup-core';
import { findRequisitions } from './find';

/**
 * The Daily Requisitions carrying these numbers, for New Payment.
 *
 * `GET /api/bank-balance/requisition-lookup?ref=<no>&ref=<no>` → `{ results: [{ ref, matches }] }`
 *
 * A payment typed in without a requisition may quote a number that is one: still at verification,
 * say, or paid already. Paying it that way leaves the requisition unpaid in Daily Requisition, to be
 * paid again. New Payment asks here before it issues such a row, because the people who pay
 * (`Bank Balance.Expenses · Add`) may read only the requisitions awaiting payment — not the ones
 * this has to find.
 *
 * So it asks for that same permission, answers only for the numbers given, and returns who is owed,
 * how much and where it stands: no description, no bank account, no tax figures.
 */

export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    const context = await authenticateAccess(request);
    if (!hasPermission(context.access, 'Bank Balance.Expenses', 'Add')) {
      throw new AccessDeniedError('Checking a requisition number needs permission to add payments in Bank Balance.');
    }

    const refs = [
      ...new Set(new URL(request.url).searchParams.getAll('ref').map((ref) => ref.trim()).filter(Boolean)),
    ];
    if (!refs.length) return NextResponse.json({ error: 'Give at least one number to look up.' }, { status: 400 });
    if (refs.length > MAX_LOOKUP_REFS) {
      return NextResponse.json({ error: `Look up at most ${MAX_LOOKUP_REFS} numbers at a time.` }, { status: 400 });
    }
    if (refs.some((ref) => ref.length > MAX_REF_LENGTH)) {
      return NextResponse.json({ error: `A number can be at most ${MAX_REF_LENGTH} characters.` }, { status: 400 });
    }

    const results = await findRequisitions(getFirebaseAdminFirestore(), refs);
    return NextResponse.json({ results }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const { message, status } = accessErrorResponse(error);
    return NextResponse.json({ error: message }, { status });
  }
}
