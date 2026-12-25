'use client';

/** Settings › Permissions: what each right allows here, and which ones nothing checks. */

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { KeyRound, Users } from 'lucide-react';
import { FilterBar } from '@/components/shared/filter-bar';
import { StatusBadge } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableEmpty, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useAuthorization } from '@/hooks/useAuthorization';
import { permissionModules } from '@/lib/permissions';
import { RP_PERMISSION_GUIDE, RP_ROLE_MODEL } from './settings/permission-guide';
import { RpSettingsPage } from './settings/settings-frame';

const ROWS = Object.entries(permissionModules['Recurring Payments'] as Record<string, string[]>).flatMap(([area, rights]) =>
  rights.length
    ? rights.map((right) => ({ area, right, ...(RP_PERMISSION_GUIDE[area]?.[right] ?? { allows: 'Not described' }) }))
    : [{ area, right: area, allows: 'Open the module at all. Somebody assigned to a workflow step gets in without it.' }],
);
const AREAS = [...new Set(ROWS.map((row) => row.area))];

export default function RecurringPermissionSettings() {
  const { can } = useAuthorization();
  const canManage = can('Manage Permissions', 'Recurring Payments.Settings');
  const [search, setSearch] = useState('');
  const [area, setArea] = useState('all');
  const [use, setUse] = useState('all');

  const rows = useMemo(() => {
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return ROWS.filter((row) => {
      const unused = 'unused' in row && row.unused === true;
      if (area !== 'all' && row.area !== area) return false;
      if (use !== 'all' && unused !== (use === 'unused')) return false;
      const text = `${row.area} ${row.right} ${row.allows}`.toLowerCase();
      return words.every((word) => text.includes(word));
    });
  }, [area, search, use]);

  return (
    <RpSettingsPage
      title="Permissions"
      icon={KeyRound}
      actions={
        canManage ? (
          <Button asChild>
            <Link href="/settings/access-management"><KeyRound className="mr-2 h-4 w-4" aria-hidden="true" /> Access Management</Link>
          </Button>
        ) : undefined
      }
    >
      <TableCard
        icon={KeyRound}
        title="What each right allows"
        count={rows.length}
        total={ROWS.length}
        noun="right"
        descriptionAs="info"
        description="Rights are given to roles and people in Access Management. Work on a payment comes from being named on its workflow step, not from a right."
        toolbar={
          <FilterBar
            search={{ value: search, onChange: setSearch, placeholder: 'Search rights' }}
            activeCount={Number(area !== 'all') + Number(use !== 'all')}
            onClear={() => { setSearch(''); setArea('all'); setUse('all'); }}
          >
            <Select value={area} onValueChange={setArea}>
              <SelectTrigger aria-label="Area"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Every area</SelectItem>
                {AREAS.map((name) => <SelectItem key={name} value={name}>{name}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={use} onValueChange={setUse}>
              <SelectTrigger aria-label="In use or not"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">In use or not</SelectItem>
                <SelectItem value="used">In use</SelectItem>
                <SelectItem value="unused">Not in use</SelectItem>
              </SelectContent>
            </Select>
          </FilterBar>
        }
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Area</TableHead>
              <TableHead>Right</TableHead>
              <TableHead className="min-w-[18rem]">Allows</TableHead>
              <TableHead>In use</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={`${row.area}.${row.right}`}>
                <TableCell className="whitespace-nowrap">{row.area}</TableCell>
                <TableCell className="whitespace-nowrap font-medium">{row.right}</TableCell>
                <TableCell>{row.allows}</TableCell>
                <TableCell>{'unused' in row && row.unused ? <StatusBadge tone="neutral">Not in use</StatusBadge> : <StatusBadge tone="success">In use</StatusBadge>}</TableCell>
              </TableRow>
            ))}
            {!rows.length && <TableEmpty colSpan={4}>No right matches.</TableEmpty>}
          </TableBody>
        </Table>
      </TableCard>

      <TableCard
        icon={Users}
        title="Suggested roles"
        scroll="natural"
        descriptionAs="info"
        description="A starting point, not something the app enforces. It keeps the person who prepares a payment apart from the one who approves it."
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Role</TableHead>
              <TableHead className="min-w-[14rem]">Does</TableHead>
              <TableHead className="min-w-[18rem]">Rights to give</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {RP_ROLE_MODEL.map((item) => (
              <TableRow key={item.role}>
                <TableCell className="whitespace-nowrap font-medium">{item.role}</TableCell>
                <TableCell>{item.does}</TableCell>
                <TableCell>{item.rights}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableCard>
    </RpSettingsPage>
  );
}
