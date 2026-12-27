import { ApplicationCatalogPage } from '@/components/windows-agent/administration';

/** `?show=review` opens on the programs nobody has classified yet. */
export default async function Page({ searchParams }: { searchParams: Promise<{ show?: string | string[] }> }) {
  const { show } = await searchParams;
  return <ApplicationCatalogPage needsReview={show === 'review'} />;
}
