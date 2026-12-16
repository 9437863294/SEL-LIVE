import type { ReactNode } from "react";
import { PmSubmoduleShell } from "@/components/project-management/pm-module-layout-shell";

/** Manufacturing Clearance runs inside its own sidebar: its dashboard, its pages, each approval stage and Settings. */
export default function ManufacturingClearanceLayout({ children }: { children: ReactNode }) {
  return <PmSubmoduleShell submodule="manufacturing-clearance">{children}</PmSubmoduleShell>;
}
