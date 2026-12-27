import { btRoute } from '@/lib/bill-tracking/server/context';
import { abandonImport } from '@/lib/bill-tracking/server/import-service';

export const runtime = 'nodejs';
export const maxDuration = 60;

/** Ends a paused import: its pending rows are left out, and it can then be rolled back. */
export const POST = btRoute<{ jobId: string }>('import.abandon', async ({ context, params }) => abandonImport(context, params.jobId));
