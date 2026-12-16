import type { ReactNode } from "react";
import { PmSubmoduleShell } from "@/components/project-management/pm-module-layout-shell";

/** Dispatch Instructions runs inside its own sidebar: its dashboard, its pages. */
export default function DispatchInstructionsLayout({ children }: { children: ReactNode }) {
  return <PmSubmoduleShell submodule="dispatch-instructions">{children}</PmSubmoduleShell>;
}
