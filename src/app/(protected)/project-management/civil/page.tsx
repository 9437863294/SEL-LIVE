"use client";

/**
 * Civil hub — progress against plan and JMC, the civil BOQ, and the registers it runs on.
 * The page itself is shared with Erection: see
 * src/components/project-management/execution-scope-hub.tsx and ./execution-hub.
 */

import { ExecutionScopeHub } from "@/components/project-management/execution-scope-hub";

export default function CivilPage() {
  return <ExecutionScopeHub scope="Civil" />;
}
