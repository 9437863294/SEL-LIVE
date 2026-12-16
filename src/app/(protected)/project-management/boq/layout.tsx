import type { ReactNode } from "react";
import { PmSubmoduleShell } from "@/components/project-management/pm-module-layout-shell";

/** BOQ runs inside its own sidebar: its dashboard, costing, operational BOQ, breakdown, variation orders, import and add. */
export default function BoqLayout({ children }: { children: ReactNode }) {
  return <PmSubmoduleShell submodule="boq">{children}</PmSubmoduleShell>;
}
