import { RoomScreen } from '@/components/hotel/rooms';

export default async function Page({ params }: { params: Promise<{ roomId: string }> }) {
  const { roomId } = await params;
  return <RoomScreen key={roomId} roomId={roomId} />;
}
