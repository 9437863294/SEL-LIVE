import { z } from 'zod';

import { btRoute, readJson } from '@/lib/bill-tracking/server/context';
import { importProcessSchema } from '@/lib/bill-tracking/schemas';
import { processImport } from '@/lib/bill-tracking/server/import-service';

export const runtime = 'nodejs';
export const maxDuration = 60;

/** `afterRow`: a retry goes on after the last row it tried, so a row that fails again is not tried twice. */
const processSchema = importProcessSchema.extend({ afterRow: z.number().int().min(0).default(0) });

export const POST = btRoute<{ jobId: string }>('import.process', async ({ request, context, params }) => {
  const body = processSchema.parse(await readJson(request));
  return processImport(context, params.jobId, body.chunkSize, body.retryFailed, body.afterRow);
});
