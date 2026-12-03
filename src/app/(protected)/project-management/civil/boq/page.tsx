"use client";

/**
 * Civil › BOQ — every civil BOQ line with its progress, JMC and value, opened from the Civil hub's
 * BOQ tile (the hub itself keeps no item lists). See execution-hub/scope-boq-page.tsx.
 */

import { ScopeBoqPage } from "@/components/project-management/execution-hub/scope-boq-page";

export default function CivilBoqPage() {
  return <ScopeBoqPage scope="Civil" />;
}
