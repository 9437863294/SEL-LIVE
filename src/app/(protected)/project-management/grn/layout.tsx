import type { ReactNode } from "react";
import { PmSubmoduleShell } from "@/components/project-management/pm-module-layout-shell";

/** GRN runs inside its own sidebar: its dashboard, its pages. */
export default function GRNLayout({ children }: { children: ReactNode }) {
  return <PmSubmoduleShell submodule="grn">{children}</PmSubmoduleShell>;
}
