import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import ApplicationUpdateStatusShell from '@/components/application-update-status/module-layout-shell';

export const metadata: Metadata = {
  title: 'Application Update Status | SEL Live',
  description: 'Who added, changed and deleted what across every module.',
};

export default function ApplicationUpdateStatusLayout({ children }: { children: ReactNode }) {
  return <ApplicationUpdateStatusShell>{children}</ApplicationUpdateStatusShell>;
}
