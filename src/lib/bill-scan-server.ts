import 'server-only';

import { NextResponse } from 'next/server';
import { AccessDeniedError, accessErrorResponse, type AccessRequestContext } from '@/lib/access-control-server';
import { logServerActivity, requestProvenance } from '@/lib/activity-logger-server';
import {
  BILL_SCAN_SCHEMA,
  BILL_SCAN_SYSTEM,
  billBytesMatch,
  billFileProblem,
  billScanFound,
  billScanInstruction,
  billScanTypeOf,
  sanitizeBillScan,
  type BillScan,
  type BillScanType,
} from '@/lib/bill-scan';
import { askClaudeJson, hrAiConfigured, HrAiError, indiaToday, type HrAiContentBlock } from '@/lib/hr-ai-server';

/**
 * Reads one bill with Claude for the two forms that offer it (`/api/recurring-payments/bill-scan`,
 * `/api/expenses/bill-scan`). Each route decides who may ask; this reads the upload, calls the
 * shared Claude helper and checks the answer. Nothing is stored here, the file included.
 */

export const NO_STORE = { 'Cache-Control': 'private, no-store' };

/** Whether this server can read bills at all: it holds a Claude API key. */
export const billScanConfigured = () => hrAiConfigured();

export async function readBill(input: { bytes: Uint8Array; type: BillScanType; subHeads?: readonly string[] }): Promise<BillScan> {
  const data = Buffer.from(input.bytes).toString('base64');
  const bill: HrAiContentBlock =
    input.type === 'application/pdf'
      ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } }
      : { type: 'image', source: { type: 'base64', media_type: input.type, data } };
  return askClaudeJson({
    label: 'bill scan',
    system: BILL_SCAN_SYSTEM,
    content: [bill, { type: 'text', text: billScanInstruction({ today: indiaToday(), subHeads: input.subHeads }) }],
    schema: BILL_SCAN_SCHEMA,
    sanitize: (raw) => sanitizeBillScan(raw, input.subHeads),
    failure: 'The bill could not be read.',
  });
}

/** The bill in a multipart upload (field `file`), checked. Throws what the screen should say. */
async function billFrom(form: FormData): Promise<{ bytes: Uint8Array; type: BillScanType }> {
  const file = form.get('file');
  if (!file || typeof file === 'string') throw new AccessDeniedError('Choose the bill to read.', 400);
  const problem = billFileProblem({ name: file.name, type: file.type, size: file.size });
  if (problem) throw new AccessDeniedError(problem, 422);
  const type = billScanTypeOf(file.name, file.type)!;
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!billBytesMatch(type, bytes)) throw new AccessDeniedError('This file is not a readable PDF or photo. Save it again and retry.', 422);
  return { bytes, type };
}

/**
 * The part both routes share: read the form, let the route say who may ask (`authorize` throws to
 * refuse), read the bill, and log that it was read. The log has no figure or name from the bill.
 */
export async function answerBillScan(
  request: Request,
  context: AccessRequestContext,
  options: {
    module: string;
    authorize: (form: FormData) => Promise<{ subHeads?: readonly string[]; recordId?: string; recordRef?: string }>;
  },
): Promise<NextResponse> {
  const form = await request.formData().catch(() => {
    throw new AccessDeniedError('Send the bill as a form upload.', 400);
  });
  const { subHeads, recordId, recordRef } = await options.authorize(form);
  const { bytes, type } = await billFrom(form);
  const scan = await readBill({ bytes, type, subHeads });
  await logServerActivity({
    userId: context.userId,
    userName: context.userName,
    userEmail: context.userEmail ?? undefined,
    module: options.module,
    action: 'Bill Read by AI',
    source: 'api',
    ...(recordId ? { recordId } : {}),
    ...(recordRef ? { recordRef } : {}),
    details: { contentType: type, looksLikeBill: scan.isBill, fieldsFound: billScanFound(scan) },
    ...requestProvenance(request),
  }).catch(() => undefined);
  return NextResponse.json({ scan }, { headers: NO_STORE });
}

export function billScanFailure(error: unknown): NextResponse {
  if (error instanceof HrAiError) return NextResponse.json({ error: error.message }, { status: error.status, headers: NO_STORE });
  const { message, status } = accessErrorResponse(error);
  return NextResponse.json({ error: message }, { status, headers: NO_STORE });
}
