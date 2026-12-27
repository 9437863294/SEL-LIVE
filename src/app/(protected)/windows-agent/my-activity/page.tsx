import { MyActivityPage } from '@/components/windows-agent/my-activity';

export default async function Page({ searchParams }: { searchParams: Promise<{ date?: string | string[] }> }) {
  const { date } = await searchParams;
  return <MyActivityPage initialDate={typeof date === 'string' ? date : undefined} />;
}
