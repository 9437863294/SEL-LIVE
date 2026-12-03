"use client";

/**
 * Erection hub — the tower line, progress against plan and JMC, the erection BOQ, and the registers it runs on.
 * The work-package register moved to ./work-packages.
 * The page itself is shared with Civil: see
 * src/components/project-management/execution-scope-hub.tsx and ./execution-hub.
 */

import { ExecutionScopeHub } from "@/components/project-management/execution-scope-hub";

export default function ErectionPage() {
  return <ExecutionScopeHub scope="Erection" />;
}
