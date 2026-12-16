import type { ReactNode } from "react";
import { PmSubmoduleShell } from "@/components/project-management/pm-module-layout-shell";

/** Inspections runs inside its own sidebar: its dashboard, its pages, each approval stage and Settings. */
export default function InspectionsLayout({ children }: { children: ReactNode }) {
  return <PmSubmoduleShell submodule="inspections">{children}</PmSubmoduleShell>;
}
