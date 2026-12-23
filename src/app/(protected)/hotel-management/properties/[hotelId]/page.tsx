import { PropertyScreen } from '@/components/hotel/properties';

export default async function Page({ params }: { params: Promise<{ hotelId: string }> }) {
  const { hotelId } = await params;
  return <PropertyScreen key={hotelId} hotelId={hotelId} />;
}
