'use client';

/** Hotel › building › floor › room, the same way in every register: its columns, its filters, its form. */

import type { FormValues } from '@/lib/hotel/forms';
import { isWithin, partOf } from '@/lib/hotel/domain';
import { LOCATION_LABEL, type HotelLocation, type LocationType } from '@/lib/hotel/types';
import { RecordDialog, type Option } from './kit';
import { useHotel, type HotelValue } from './provider';
import type { Column, Filter } from './register';

type At<T> = (row: T) => string | null | undefined;

/** One column for each level. The last is the room, department, area or store itself. */
export function placeColumns<T>(hotel: HotelValue, at: At<T>): Column<T>[] {
  const part = (row: T, type: LocationType) => partOf(at(row), type, hotel.index)?.name;
  return [
    { key: 'building', header: 'Building', value: (row) => part(row, 'building') },
    { key: 'floor', header: 'Floor', value: (row) => part(row, 'floor') },
    { key: 'place', header: 'Room or place', value: (row) => { const place = hotel.index.get(at(row) ?? ''); return place && place.type !== 'building' && place.type !== 'floor' ? place.name : null; } },
  ];
}

/** The places of one level inside what is chosen above them, named from there down. */
export function placesUnder(hotel: HotelValue, hotelId: string | null, wanted: (place: HotelLocation) => boolean, inside: string | null | undefined): Option[] {
  const known = new Set(hotel.hotels.map((entry) => entry.id));
  const above = inside ? hotel.place(inside).length + 3 : 0;
  return hotel.locations
    .filter((place) => place.active && wanted(place) && (hotelId ? place.hotelId === hotelId : known.has(place.hotelId)) && (!inside || isWithin(place.id, inside, hotel.index)))
    .map((place) => ({ value: place.id, label: `${hotelId || inside ? '' : `${hotel.hotelName(place.hotelId)} › `}${hotel.place(place.id).slice(above)}` }))
    .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
}
export const isBuilding = (place: HotelLocation) => place.type === 'building';
export const isFloor = (place: HotelLocation) => place.type === 'floor';
export const isPlace = (place: HotelLocation) => !isBuilding(place) && !isFloor(place);

/** Building, then its floors, then what is on them: choosing one starts those below it again. */
export function placeFilters<T>(hotel: HotelValue, at: At<T>): Filter<T>[] {
  const test = (row: T, value: string) => isWithin(at(row), value, hotel.index);
  return [
    { key: 'building', label: 'Building', find: true, resets: ['floor', 'place'], test, options: () => placesUnder(hotel, hotel.hotelId, isBuilding, null) },
    { key: 'floor', label: 'Floor', find: true, resets: ['place'], test, options: (active) => placesUnder(hotel, hotel.hotelId, isFloor, active.building) },
    { key: 'place', label: 'Room or place', find: true, test, options: (active) => placesUnder(hotel, hotel.hotelId, isPlace, active.floor || active.building) },
  ];
}

/** Add or edit one place. A floor belongs to a building and a room to a floor. */
export function LocationDialog({ hotelId, type, record, parentId, onClose, onSaved }: { hotelId: string; type: LocationType; record?: HotelLocation; parentId?: string | null; onClose: () => void; onSaved?: (place: HotelLocation) => void | Promise<void> }) {
  const { reload } = useHotel();
  return <RecordDialog form="location" size="lg" title={`${record ? 'Edit' : 'Add'} ${LOCATION_LABEL[type].toLowerCase()}`} path="locations" record={record as unknown as FormValues} defaults={{ type, parentId, use: type === 'room' ? 'Guest room' : null }} extra={record ? {} : { type }} omit={[...(type === 'room' ? [] : ['roomTypeId']), ...(type === 'building' ? ['parentId', 'use'] : type === 'floor' ? ['use'] : [])]} hotelId={hotelId} onClose={onClose} onSaved={async (result) => { await reload(); await onSaved?.(result.location as HotelLocation); }} />;
}
