import type { Instrumentation } from 'next';

/**
 * Starts the tracker of Server Monitoring (src/lib/server-monitoring/server/instrument.ts). Only on
 * Cloud Run: elsewhere there is no log to read back. The app runs the same if it does not start.
 *
 * NEXT_RUNTIME is compared in place, not in a helper: that is how the build knows to leave the Node
 * code out of the edge bundle.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.K_SERVICE) {
    try {
      const { startInstrumentation, watchReads } = await import('@/lib/server-monitoring/server/instrument');
      startInstrumentation();
      // Loaded from outside the bundle, so these are the very classes the app uses.
      const { DocumentReference, Firestore, Query, Transaction } = await import('firebase-admin/firestore');
      watchReads({ DocumentReference, Firestore, Query, Transaction } as unknown as Parameters<typeof watchReads>[0]);
    } catch (error) {
      console.error('[server-monitoring] The tracker did not start:', error);
    }
  }
}

export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.K_SERVICE) {
    try {
      const { reportRequestError } = await import('@/lib/server-monitoring/server/instrument');
      reportRequestError(error, request, context);
    } catch {
      // Next has already written the error itself to the log.
    }
  }
};
