import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import ServerMonitoringShell from '@/components/server-monitoring/shell';

export const metadata: Metadata = {
  title: 'Server Monitoring | SEL Live',
  description: 'How the servers behind SEL Live are doing.',
};

export default function ServerMonitoringLayout({ children }: { children: ReactNode }) {
  return <ServerMonitoringShell>{children}</ServerMonitoringShell>;
}
