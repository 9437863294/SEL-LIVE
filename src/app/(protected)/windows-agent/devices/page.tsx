import { DEVICE_VIEWS, type DeviceView } from '@/components/windows-agent/device-words';
import { DevicesPage } from '@/components/windows-agent/devices';

/** `?show=pending` opens the register on the computers a dashboard figure counted. */
export default async function Page({ searchParams }: { searchParams: Promise<{ show?: string | string[] }> }) {
  const { show } = await searchParams;
  const view = (DEVICE_VIEWS as readonly string[]).includes(String(show)) ? (show as DeviceView) : 'all';
  return <DevicesPage key={view} initialView={view} />;
}
