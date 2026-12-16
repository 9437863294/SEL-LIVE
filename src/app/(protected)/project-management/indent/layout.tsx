import type { ReactNode } from "react";
import { PmSubmoduleShell } from "@/components/project-management/pm-module-layout-shell";

/** Indent runs inside its own sidebar: its dashboard, its pages, each approval stage and Settings. */
export default function IndentLayout({ children }: { children: ReactNode }) {
  return <PmSubmoduleShell submodule="indent">{children}</PmSubmoduleShell>;
}
