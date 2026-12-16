import type { ReactNode } from "react";
import { PmSubmoduleShell } from "@/components/project-management/pm-module-layout-shell";

/** Erection runs inside its own sidebar: its dashboard, the erection BOQ, work packages and Tower Progress (which keeps its own sidebar). */
export default function ErectionLayout({ children }: { children: ReactNode }) {
  return <PmSubmoduleShell submodule="erection">{children}</PmSubmoduleShell>;
}
