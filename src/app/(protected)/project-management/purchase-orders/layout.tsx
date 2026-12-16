import type { ReactNode } from "react";
import { PmSubmoduleShell } from "@/components/project-management/pm-module-layout-shell";

/** Purchase Orders runs inside its own sidebar: its dashboard, its pages, each approval stage and Settings. */
export default function PurchaseOrdersLayout({ children }: { children: ReactNode }) {
  return <PmSubmoduleShell submodule="purchase-orders">{children}</PmSubmoduleShell>;
}
