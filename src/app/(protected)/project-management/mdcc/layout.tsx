import type { ReactNode } from "react";
import { PmSubmoduleShell } from "@/components/project-management/pm-module-layout-shell";

/** MDCC runs inside its own sidebar: its dashboard, its pages. */
export default function MDCCLayout({ children }: { children: ReactNode }) {
  return <PmSubmoduleShell submodule="mdcc">{children}</PmSubmoduleShell>;
}
