'use client';

/** What every screen of the module shares: the caller's rights, the chosen hotel and the lists. */

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';

import { rightsAllow, type HotelAction, type HotelRights } from '@/lib/hotel/access';
import { indexLocations, locationPath, type LocationIndex } from '@/lib/hotel/domain';
import type { HotelSettings } from '@/lib/hotel/settings';
import type { AssetCategory, HotelLocation, HotelProperty, RoomType, StockItem } from '@/lib/hotel/types';
import { useHotelQuery } from './api';

export interface Person { id: string; name: string; employeeId?: string | null }
export interface Bootstrap {
  me: { id: string; name: string };
  rights: HotelRights;
  hotels: HotelProperty[];
  otherHotels: { id: string; name: string; code: string }[];
  locations: HotelLocation[];
  roomTypes: RoomType[];
  categories: AssetCategory[];
  items: StockItem[];
  vendors: { id: string; code: string; name: string; active: boolean; phone: string | null }[];
  users: Person[];
  settings: HotelSettings;
  today: string;
}

export interface HotelValue extends Bootstrap {
  /** The hotel the whole module is showing; null is all of them. */
  hotelId: string | null;
  setHotel: (id: string | null) => void;
  /** At this hotel; with none given, at the hotel shown, or at any when all are. */
  can: (action: HotelAction, hotelId?: string | null) => boolean;
  /** Adds the chosen hotel to an API path. */
  at: (path: string) => string;
  index: LocationIndex;
  hotelName: (id: string | null | undefined) => string;
  place: (id: string | null | undefined) => string;
  userName: (id: string | null | undefined) => string;
  vendorName: (id: string | null | undefined) => string;
  categoryName: (id: string | null | undefined) => string;
  itemOf: (id: string) => StockItem | undefined;
  reload: () => Promise<void>;
}

const Context = createContext<HotelValue | null>(null);
export function useHotel(): HotelValue {
  const value = useContext(Context);
  if (!value) throw new Error('useHotel needs HotelProvider');
  return value;
}
/** For the shell, which also draws while the module loads or is refused. */
const StateContext = createContext<{ loading: boolean; error: string | null; value: HotelValue | null }>({ loading: true, error: null, value: null });
export const useHotelState = () => useContext(StateContext);

const KEY = 'hotel-management:hotel';
const remembered = () => { try { return localStorage.getItem(KEY); } catch { return null; } };

export function HotelProvider({ children }: { children: ReactNode }) {
  const { data, error, loading, reload } = useHotelQuery<Bootstrap>('bootstrap');
  const [stored, setStored] = useState<string | null>(remembered);
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  // A link from a chart or a report names its hotel; it wins while that page is open.
  const linked = params?.get('hotel') ?? null;

  const setHotel = useCallback((id: string | null) => {
    setStored(id);
    try { if (id) localStorage.setItem(KEY, id); else localStorage.removeItem(KEY); } catch { /* private window */ }
    if (linked) {
      const next = new URLSearchParams(params?.toString());
      next.delete('hotel');
      router.replace(`${pathname}${next.size ? `?${next}` : ''}`);
    }
  }, [linked, params, pathname, router]);

  const value = useMemo((): HotelValue | null => {
    if (!data) return null;
    const known = (id: string | null) => (id && data.hotels.some((hotel) => hotel.id === id) ? id : null);
    // Somebody with one hotel is always looking at it.
    const hotelId = data.hotels.length === 1 ? data.hotels[0].id : (known(linked) ?? known(stored));
    const index = indexLocations(data.locations);
    const names = <T extends { id: string; name: string }>(rows: readonly T[]) => { const map = new Map(rows.map((row) => [row.id, row.name])); return (id: string | null | undefined) => (id && map.get(id)) || ''; };
    const items = new Map(data.items.map((item) => [item.id, item]));
    return {
      ...data, hotelId, setHotel, reload, index,
      can: (action, id = hotelId) => rightsAllow(data.rights, action, id),
      at: (path) => (hotelId ? `${path}${path.includes('?') ? '&' : '?'}hotelId=${encodeURIComponent(hotelId)}` : path),
      hotelName: names([...data.hotels, ...data.otherHotels]), place: (id) => locationPath(id, index), userName: names(data.users), vendorName: names(data.vendors), categoryName: names(data.categories), itemOf: (id) => items.get(id),
    };
  }, [data, linked, stored, setHotel, reload]);

  return (
    <StateContext.Provider value={{ loading, error, value }}>
      <Context.Provider value={value}>{children}</Context.Provider>
    </StateContext.Provider>
  );
}
