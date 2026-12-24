"use client";

/**
 * Where Project Management › Settings › Variation Orders used to be. The register moved under BOQ
 * (`/project-management/boq/variation-orders`), because approving a variation changes a BOQ
 * quantity — that is work on the register, not configuration of it. This address stays because it
 * is in bookmarks and in links sent around; it has no menu entry and only points onward.
 *
 * The one part that really is a setting — the tolerance a request is judged against — is on
 * Settings › General.
 */

import { useSearchParams } from "next/navigation";
import { GitPullRequestArrow, Settings2 } from "lucide-react";
import { PmSettingsHubView } from "@/components/project-management/settings-hub-view";
import { PageHeader } from "@/components/shared/page-header";
import { useBackNavigation } from "@/hooks/use-back-navigation";

export default function VariationOrdersMovedPage() {
  const query = useSearchParams()?.toString() ?? "";
  const back = useBackNavigation("/project-management/settings", { fallbackLabel: "Back to Settings" });

  return (
    <main className="min-h-[calc(100dvh-4rem)] space-y-4 p-4 sm:p-6">
      <PageHeader
        title="Variation orders"
        icon={GitPullRequestArrow}
        breadcrumbs={[
          { label: "Project Management", href: "/project-management" },
          { label: "Settings", href: "/project-management/settings" },
        ]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
      />

      <p className="text-sm text-muted-foreground">Variation orders have moved from Settings to BOQ.</p>

      <PmSettingsHubView
        sections={[
          {
            key: "register",
            title: "Variation orders",
            description: "Request, approve and reject changes to BOQ quantities.",
            words: "",
            href: `/project-management/boq/variation-orders${query ? `?${query}` : ""}`,
            icon: GitPullRequestArrow,
          },
          {
            key: "tolerance",
            title: "General settings",
            description: "How far a quantity may go above the BOQ before it needs a variation order.",
            words: "",
            href: "/project-management/settings/general",
            icon: Settings2,
          },
        ]}
      />
    </main>
  );
}
