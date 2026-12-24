import type { ReactNode } from "react";
import { PmSubmoduleShell } from "@/components/project-management/pm-module-layout-shell";

/** Project Controls runs inside its own sidebar: its dashboard, its registers, its settings. */
export default function ControlsLayout({ children }: { children: ReactNode }) {
  return <PmSubmoduleShell submodule="controls">{children}</PmSubmoduleShell>;
}
