import { serveCompliance } from '@/lib/compliance/server/routes';

export const runtime = 'nodejs';
/** Fetching a month of attendance and pay from greytHR is the slow one. */
export const maxDuration = 300;

/** Labour Compliance's API. The paths are listed in src/lib/compliance/server/routes.ts. */
export const GET = serveCompliance;
export const POST = serveCompliance;
export const PATCH = serveCompliance;
export const DELETE = serveCompliance;
