import type { Metadata } from "next";
import type { ReactNode } from "react";
import ProjectManagementBottomNav from "@/components/project-management/bottom-nav";
import { PmProjectScopeProvider } from "@/components/project-management/pm-project-scope-provider";
import { PmThemeProvider } from "@/components/project-management/pm-theme";

export const metadata: Metadata = {
  title: "Project Management | SEL Live",
  description: "Plan and manage projects in SEL Live.",
};

export default function ProjectManagementLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    // Every Project Management check below takes the open project as its scope, so per-project
    // grants count here (see src/lib/project-management-project-scope.ts).
    <PmProjectScopeProvider>
      {/* One look for the module: every page title on the same gradient band. */}
      <PmThemeProvider>{children}</PmThemeProvider>
      {/* Phones only: the module's screens each bring their own chrome, so the bar that ties them
          together lives here, after whichever page is showing. */}
      <ProjectManagementBottomNav />
    </PmProjectScopeProvider>
  );
}
