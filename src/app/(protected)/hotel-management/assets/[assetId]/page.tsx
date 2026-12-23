import { AssetScreen } from '@/components/hotel/assets';

export default async function Page({ params }: { params: Promise<{ assetId: string }> }) {
  const { assetId } = await params;
  return <AssetScreen key={assetId} assetId={assetId} />;
}
