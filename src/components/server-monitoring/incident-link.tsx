'use client';

import Link from 'next/link';
import { Siren } from 'lucide-react';

import { Button } from '@/components/ui/button';
import type { LinkKind } from '@/lib/server-monitoring/ops/incidents';
import { MONITORING_ROOT } from '@/lib/server-monitoring/permissions';

import { useMonitoringRights } from './api';

/** From something that went wrong to a new incident with it linked. Opens the form; nothing is made before it is saved. */
export function OpenIncident({ title, link, startedAt, module: owner }: { title: string; link: { kind: LinkKind; value: string }; startedAt?: number | null; module?: string }) {
  const { rights } = useMonitoringRights();
  if (!rights.incidentsManage) return null;
  const query = new URLSearchParams({ new: '1', title: title.slice(0, 150), kind: link.kind, value: link.value, ...(startedAt ? { started: String(startedAt) } : {}), ...(owner ? { module: owner } : {}) });
  return (
    <Button asChild size="sm" variant="outline">
      <Link href={`${MONITORING_ROOT}/incidents?${query}`}>
        <Siren className="mr-1.5 h-4 w-4" />
        Open an incident
      </Link>
    </Button>
  );
}
