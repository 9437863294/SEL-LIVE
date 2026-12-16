import type { ReactNode } from "react";
import { PmSubmoduleShell } from "@/components/project-management/pm-module-layout-shell";

/** Civil runs inside its own sidebar: its dashboard, the civil BOQ, and the Daily Progress and JMC it works with. */
export default function CivilLayout({ children }: { children: ReactNode }) {
  return <PmSubmoduleShell submodule="civil">{children}</PmSubmoduleShell>;
}
