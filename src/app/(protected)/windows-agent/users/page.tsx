import { EmployeeActivityDirectory } from '@/components/windows-agent/activity';

export default async function Page({ searchParams }: { searchParams: Promise<{ date?: string | string[] }> }) {
  const { date } = await searchParams;
  return <EmployeeActivityDirectory initialDate={typeof date === 'string' ? date : undefined} />;
}
