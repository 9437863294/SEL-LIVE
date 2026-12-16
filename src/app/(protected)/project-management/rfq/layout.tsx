import type { ReactNode } from "react";
import { PmSubmoduleShell } from "@/components/project-management/pm-module-layout-shell";

/** RFQ runs inside its own sidebar: its dashboard, its pages, each approval stage and Settings. */
export default function RFQLayout({ children }: { children: ReactNode }) {
  return <PmSubmoduleShell submodule="rfq">{children}</PmSubmoduleShell>;
}
