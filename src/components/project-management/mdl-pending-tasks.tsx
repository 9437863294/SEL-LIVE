"use client";

/**
 * What is still to be done on the drawing register: the items with a drawing planned or ordered and
 * not approved yet, listed as the register lists them, the earliest planned end first.
 */

import type { ComponentProps } from "react";
import { ClipboardCheck } from "lucide-react";
import { MdlDrawingList } from "@/components/project-management/mdl-drawing-list";
import { PmEmptyState } from "@/components/project-management/pm-shell";
import { pendingItems } from "@/lib/project-management-mdl-register";

export default function MdlPendingTasks(props: Omit<ComponentProps<typeof MdlDrawingList>, "mode">) {
  if (!pendingItems(props.items).length) {
    return (
      <section className="rounded-2xl border border-border/60 bg-card shadow-sm">
        <PmEmptyState
          icon={ClipboardCheck}
          title="Nothing is pending"
          description="Every drawing that was planned or ordered has been approved."
        />
      </section>
    );
  }
  return <MdlDrawingList mode="pending" {...props} />;
}
