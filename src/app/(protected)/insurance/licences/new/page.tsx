'use client';

import { useAuthorization } from '@/hooks/useAuthorization';
import { Skeleton } from '@/components/ui/skeleton';
import { AccessDenied } from '@/components/insurance/insurance-ui';
import { LicenceForm } from '@/components/insurance/LicenceForm';

export default function NewLicencePage() {
  const { can, isLoading } = useAuthorization();
  if (isLoading) return <Skeleton className="h-[500px] w-full rounded-xl" />;
  if (!can('Add', 'Insurance.Licences')) return <AccessDenied what="add licences" />;
  return <LicenceForm />;
}
