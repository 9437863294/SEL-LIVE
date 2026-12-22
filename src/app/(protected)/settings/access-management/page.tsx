/**
 * `/settings/access-management` — the Enterprise Access Control Center.
 *
 * A thin route: everything lives in `@/components/access-management`, matching how the other large
 * modules in this app are laid out (`components/hr`, `components/recurring-payments`). Keeping the
 * route file to an import means the workspace can be reused — the user access profile route renders
 * pieces of it — without a page importing another page.
 */

import { AccessControlCenter } from '@/components/access-management/access-control-center';

type AccessManagementPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function firstSearchParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

export default async function AccessManagementPage({ searchParams }: AccessManagementPageProps) {
  const query = await searchParams;

  return (
    <AccessControlCenter
      initialAssignTo={firstSearchParam(query.assignTo)}
      initialAssignRole={firstSearchParam(query.assignRole)}
      initialTab={firstSearchParam(query.tab)}
    />
  );
}
