"use client";

import type { ReactNode } from "react";
import { ShieldAlert } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/page-header";
import {
  useStoreBoqAccess,
  type StoreBoqAccess,
} from "@/components/store-stock-management/use-store-boq-access";

/**
 * Renders a Store & Stock BOQ screen only for somebody `allowed` lets in; otherwise Access Denied.
 * The screen gets the resolved rights, so its own buttons can answer to them too.
 */
export function StoreBoqAccessGate({
  projectSlug,
  title,
  allowed,
  children,
}: {
  projectSlug: string;
  title: string;
  allowed: (access: StoreBoqAccess) => boolean;
  children: (access: StoreBoqAccess) => ReactNode;
}) {
  const access = useStoreBoqAccess(projectSlug);

  if (access.isLoading) {
    return (
      <div className="w-full space-y-4 px-4 sm:px-6 lg:px-8">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (!allowed(access)) {
    return (
      <div className="w-full px-4 sm:px-6 lg:px-8">
        <PageHeader
          title={title}
          backHref={`/store-stock-management/${projectSlug}/boq`}
          backLabel="Back to BOQ Management"
        />
        <Card>
          <CardHeader>
            <CardTitle>Access Denied</CardTitle>
            <CardDescription>You do not have permission to use this BOQ screen.</CardDescription>
          </CardHeader>
          <CardContent className="flex justify-center p-8">
            <ShieldAlert className="h-16 w-16 text-destructive" />
          </CardContent>
        </Card>
      </div>
    );
  }

  return <>{children(access)}</>;
}
