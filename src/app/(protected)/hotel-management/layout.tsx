import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import { HotelShell } from '@/components/hotel/shell';

export const metadata: Metadata = {
  title: 'Hotel Management | SEL Live',
  description: 'Hotel assets, rooms, stock, transfers, repairs and maintenance across every property.',
};

export default function HotelManagementLayout({ children }: { children: ReactNode }) {
  return <HotelShell>{children}</HotelShell>;
}
