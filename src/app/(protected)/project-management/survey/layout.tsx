import type { ReactNode } from "react";
import { PmSubmoduleShell } from "@/components/project-management/pm-module-layout-shell";

/** Survey runs inside its own sidebar: its dashboard, its pages, each approval stage and Settings. */
export default function SurveyLayout({ children }: { children: ReactNode }) {
  return <PmSubmoduleShell submodule="survey">{children}</PmSubmoduleShell>;
}
