import { receiveVitals } from '@/lib/server-monitoring/server/vitals';

/** Page speed and use, as browsers measure them. Open without sign-in; see the checks in `receiveVitals`. */
export const POST = (request: Request) => receiveVitals(request);
