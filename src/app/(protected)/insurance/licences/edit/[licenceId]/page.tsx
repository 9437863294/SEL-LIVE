'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useToast } from '@/hooks/use-toast';
import { LICENCES } from '@/lib/insurance-service';
import type { InsuranceLicence } from '@/lib/types';
import { Skeleton } from '@/components/ui/skeleton';
import { AccessDenied, LoadFailed } from '@/components/insurance/insurance-ui';
import { LicenceForm } from '@/components/insurance/LicenceForm';

export default function EditLicencePage() {
  const { licenceId } = useParams() as { licenceId: string };
  const router = useRouter();
  const { toast } = useToast();
  const { can, isLoading: authLoading } = useAuthorization();
  const canEdit = can('Edit', 'Insurance.Licences');
  const [licence, setLicence] = useState<InsuranceLicence | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      const snap = await getDoc(doc(db, LICENCES, licenceId));
      if (!snap.exists()) {
        toast({ title: 'Error', description: 'Licence not found.', variant: 'destructive' });
        router.push('/insurance/licences');
        return;
      }
      setLicence({ id: snap.id, ...snap.data() } as InsuranceLicence);
    } catch (error) {
      console.error('Error loading licence:', error);
      setFailed(true);
    }
  }, [licenceId, router, toast]);

  useEffect(() => {
    if (!authLoading && canEdit) load();
  }, [authLoading, canEdit, load]);

  if (!authLoading && !canEdit) return <AccessDenied what="edit licences" />;
  if (failed) return <LoadFailed what="the licence" onRetry={() => { setFailed(false); load(); }} />;
  if (!licence) return <Skeleton className="h-[500px] w-full rounded-xl" />;
  return <LicenceForm licence={licence} />;
}
