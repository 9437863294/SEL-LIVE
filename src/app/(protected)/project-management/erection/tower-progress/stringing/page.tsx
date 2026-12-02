"use client";

/** Stringing — the line span by span, and the stretches recorded on it ("Loc 1 → Loc 12"). */

import { StringingView } from "@/components/project-management/tower-progress/stringing-view";
import { TowerProgressGuard } from "@/components/project-management/tower-progress/tower-progress-ui";

export default function StringingPage() {
  return (
    <TowerProgressGuard>
      <StringingView />
    </TowerProgressGuard>
  );
}
