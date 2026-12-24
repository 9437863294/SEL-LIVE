"use client";

/**
 * On a sub-module's Settings page: the card that opens its form in Settings › Field Control, where
 * each field can be renamed, hidden or made compulsory.
 *
 * The forms are set up once for the whole of Project Management, under its own right, so the card
 * is only there for somebody who may open that page.
 */

import { SlidersHorizontal } from "lucide-react";
import { PmLinkCard } from "@/components/project-management/pm-link-card";
import { useAuthorization } from "@/hooks/useAuthorization";
import type { PMFormKey } from "@/lib/project-management-field-registry";

const PM_SETTINGS = "Project Management.Settings";

export function PmFormFieldsCard({ form, projectId }: { form: PMFormKey; projectId: string }) {
  const { can } = useAuthorization();
  if (!can("View", PM_SETTINGS) && !can("Manage Field Control", PM_SETTINGS)) return null;
  const query = new URLSearchParams({ ...(projectId ? { project: projectId } : {}), form });
  return (
    <PmLinkCard
      title="Form fields"
      description="Which fields the form shows, their names, and which must be filled in"
      href={`/project-management/settings/field-control?${query.toString()}`}
      icon={SlidersHorizontal}
    />
  );
}
