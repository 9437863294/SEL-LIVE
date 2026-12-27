import { EmployeeActivity } from '@/components/windows-agent/activity';

export default async function Page({ params, searchParams }: { params: Promise<{ userId: string }>; searchParams: Promise<{ date?: string | string[] }> }) {
  const [{ userId }, { date }] = await Promise.all([params, searchParams]);
  const initialDate = typeof date === 'string' ? date : undefined;
  return <EmployeeActivity key={`${userId}|${initialDate ?? ''}`} userId={userId} initialDate={initialDate} />;
}
