import { serveMonitoring } from '@/lib/server-monitoring/server/routes';

/** Server Monitoring's API. The sections are listed in src/lib/server-monitoring/server/routes.ts. */
export const GET = serveMonitoring;
export const PUT = serveMonitoring;
