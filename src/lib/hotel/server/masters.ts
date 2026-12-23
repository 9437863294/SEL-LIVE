import 'server-only';

/** Hotels, their places and teams, room types, categories, service vendors and the module settings. */

import { FieldValue } from 'firebase-admin/firestore';

import { userDirectory } from '@/lib/employee-trips/server/lookups';
import { compareRoom, expandRooms, HotelRuleError, indexLocations, isOpenRepair, isWithin, locationPath, partOf, roomKey } from '../domain';
import { codeFormatError, normaliseSettings } from '../settings';
import { GONE_STATUSES, HOTEL_ROLES, LOCATION_LABEL, LOCATION_PARENTS, LOCATION_TYPES, TRACKING_MODES, VENDORS_COLLECTION, stripUndefined, sum, type AssetCategory, type CustomField, type HotelLocation, type HotelMember, type HotelProperty, type LocationType, type RoomBlock, type RoomType, type TemplateLine, type VendorProfile } from '../types';
import { amount, checkedFiles, history, hotelById, hotelsFor, may, need, needText, readForm, readRecord, requestId, stampEdit, stampNew, str, type Body, type HotelContext } from './context';
import { afterDeliver, afterLog } from './notify';
import { assets, categories, col, contracts, db, forgetSettings, forgetVendors, locations, properties, repairs, roomBlocks, roomTypes, settingsFor, stockItems, touched, vendors } from './store';

const fail = (field: string, message: string, status = 400) => new HotelRuleError(message, status, { fields: { [field]: message } });

/* ── what every screen needs ── */

export async function bootstrap(context: HotelContext) {
  const org = context.organizationId;
  const reach = new Set(Object.keys(context.rights.byHotel));
  const [hotels, places, types, cats, directory, vendorRows, items] = await Promise.all([properties(org), locations(org), roomTypes(org), categories(org), userDirectory(), vendors(org), stockItems(org)]);
  // `properties/{id}/team` and Settings show members; the figures behind a hotel need its budget right.
  return {
    me: { id: context.userId, name: context.userName },
    rights: context.rights,
    hotels: hotels.filter((hotel) => reach.has(hotel.id)).sort((a, b) => a.name.localeCompare(b.name)).map((hotel) => (may(context, 'properties.budget', hotel.id) || may(context, 'properties.edit', hotel.id) ? hotel : { ...hotel, monthlyBudget: null, budgets: {} })),
    // Every hotel can be the other end of a transfer, so names and places are listed for all of them.
    otherHotels: hotels.filter((hotel) => !reach.has(hotel.id) && hotel.active).map((hotel) => ({ id: hotel.id, name: hotel.name, code: hotel.code })),
    locations: places.filter((place) => reach.has(place.hotelId) || (place.active && place.type !== 'room')),
    roomTypes: types.sort((a, b) => a.name.localeCompare(b.name)),
    categories: cats,
    items: items.sort((a, b) => a.name.localeCompare(b.name)),
    vendors: vendorRows.map(({ id, code, name, active, phone }) => ({ id, code, name, active, phone })),
    users: [...directory.values()].filter((user) => user.active).map((user) => ({ id: user.id, name: user.name, employeeId: user.employeeId })).sort((a, b) => a.name.localeCompare(b.name)),
    settings: context.settings,
    today: context.today,
  };
}

/* ── hotels ── */

export async function saveProperty(context: HotelContext, body: Body, hotelId?: string) {
  if (hotelId) need(context, 'properties.edit', hotelId);
  else if (!may(context, 'properties.create')) need(context, 'properties.create');
  const values = await readForm(context, 'property', hotelId ? body : { active: true, ...body });
  const code = String(values.code).toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length < 2) throw fail('code', 'The hotel code needs at least two letters or digits.');
  const hotels = await properties(context.organizationId);
  if (hotels.some((hotel) => hotel.id !== hotelId && hotel.code === code)) throw fail('code', `Another hotel already uses ${code}.`, 409);
  const id = hotelId ?? requestId(body);
  const saved = await db().runTransaction(async (tx) => {
    const ref = col('properties').doc(id);
    const snapshot = await tx.get(ref);
    // The code is claimed, so two people adding a hotel at once cannot both take it.
    const claimRef = col('claimsOnce').doc(`${context.organizationId}_hotelcode_${code}`);
    const claim = (await tx.get(claimRef)).data();
    if (claim && claim.recordId !== id) throw fail('code', `Another hotel already uses ${code}.`, 409);
    const before = snapshot.exists ? ({ ...snapshot.data(), id } as HotelProperty) : null;
    if (before && before.organizationId !== context.organizationId) throw new HotelRuleError('That hotel was not found.', 404);
    if (!hotelId && before) return before;
    if (hotelId && !before) throw new HotelRuleError('That hotel was not found.', 404);
    if (before && before.code !== code && (await assets(context.organizationId)).some((asset) => asset.hotelId === id)) throw fail('code', 'The code cannot change: assets are already numbered with it.', 409);
    // Whoever adds a hotel without reaching every hotel would otherwise lose sight of it at once.
    const founder: HotelMember[] = before || context.rights.allHotels ? [] : [{ userId: context.userId, userName: context.userName, role: 'Hotel General Manager' }];
    const next = { ...(before ?? { ...stampNew(context), id, budgets: {}, members: founder, monthlyBudget: null }), ...values, code, ...stampEdit(context) } as HotelProperty;
    tx.set(ref, stripUndefined(next));
    tx.set(claimRef, { recordId: id, at: context.now });
    history(tx, context, { type: 'property', id, ref: next.name, hotelId: id, action: before ? 'Edited hotel' : 'Added hotel', before, after: next });
    return next;
  });
  touched('properties');
  afterLog(context, hotelId ? 'Edit Hotel' : 'Add Hotel', id, saved.name);
  return { property: saved };
}

export async function saveTeam(context: HotelContext, hotelId: string, body: Body) {
  need(context, 'properties.team', hotelId);
  const directory = await userDirectory();
  const members: HotelMember[] = [];
  for (const entry of Array.isArray(body.members) ? (body.members as Body[]) : []) {
    const user = directory.get(String(entry.userId));
    const role = HOTEL_ROLES.find((name) => name === entry.role);
    if (!user || !role) throw new HotelRuleError('Choose a person and a role on every line.');
    if (!members.some((member) => member.userId === user.id && member.role === role)) members.push({ userId: user.id, userName: user.name, role });
  }
  // Nobody hands out rights they do not hold here themselves.
  const mine = context.rights.byHotel[hotelId] ?? [];
  const { before, next } = await db().runTransaction(async (tx) => {
    const { ref, row } = await readRecord<HotelProperty>(tx, context, 'properties', hotelId, 'hotel');
    for (const member of members) {
      if (row.members.some((old) => old.userId === member.userId && old.role === member.role)) continue;
      const beyond = (context.settings.roleActions[member.role] ?? []).filter((action) => !mine.includes(action));
      if (beyond.length) throw new HotelRuleError(`You cannot make someone ${member.role}: the role can do more at this hotel than you can.`, 403);
    }
    const patch = { members, ...stampEdit(context) };
    tx.set(ref, patch, { merge: true });
    history(tx, context, { type: 'property', id: hotelId, ref: row.name, hotelId, action: 'Changed the hotel team', before: { members: row.members }, after: { members } });
    return { before: row, next: { ...row, ...patch } };
  });
  touched('properties');
  const added = members.filter((member) => !before.members.some((old) => old.userId === member.userId));
  afterDeliver(context, added.map((member) => ({ userIds: [member.userId], type: 'assignment', title: `You are on the team of ${before.name}`, body: `Your role is ${member.role}.`, link: '/hotel-management', hotelId })));
  afterLog(context, 'Edit Hotel Team', hotelId, before.name, { members: members.length });
  return { property: next };
}

export async function saveBudget(context: HotelContext, hotelId: string, body: Body) {
  need(context, 'properties.budget', hotelId);
  const monthlyBudget = amount(body, 'monthlyBudget', 'Monthly budget');
  const budgets: Record<string, number> = {};
  for (const [month, value] of Object.entries((body.budgets ?? {}) as Body)) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new HotelRuleError('A budget month is not valid.');
    const figure = amount({ value }, 'value', `Budget for ${month}`);
    if (figure !== null) budgets[month] = figure;
  }
  const next = await db().runTransaction(async (tx) => {
    const { ref, row } = await readRecord<HotelProperty>(tx, context, 'properties', hotelId, 'hotel');
    const after = { ...row, monthlyBudget, budgets, ...stampEdit(context) };
    tx.set(ref, after);
    history(tx, context, { type: 'property', id: hotelId, ref: row.name, hotelId, action: 'Changed the maintenance budget', before: { monthlyBudget: row.monthlyBudget, budgets: row.budgets }, after: { monthlyBudget, budgets }, reason: str(body, 'reason') });
    return after;
  });
  touched('properties');
  return { property: next };
}

/* ── places ── */

export async function saveLocation(context: HotelContext, body: Body, locationId?: string) {
  const org = context.organizationId;
  const places = await locations(org);
  const existing = locationId ? places.find((place) => place.id === locationId) : null;
  if (locationId && !existing) throw new HotelRuleError('That location was not found.', 404);
  const hotelId = existing?.hotelId ?? String(body.hotelId ?? '');
  await hotelById(context, hotelId);
  need(context, 'properties.edit', hotelId);
  const type = existing?.type ?? (LOCATION_TYPES.includes(body.type as LocationType) ? (body.type as LocationType) : null);
  if (!type) throw fail('type', 'Choose what kind of place this is.');
  const values = await readForm(context, 'location', locationId ? body : { active: true, ...body });
  const parentId = (values.parentId as string | null) ?? null;
  const index = indexLocations(places);
  const parent = parentId ? index.get(parentId) : null;
  if (parentId && (!parent || parent.hotelId !== hotelId)) throw fail('parentId', 'Choose a place in the same hotel.');
  // A place from before this rule keeps its parent until somebody moves it.
  const moved = !existing || (existing.parentId ?? null) !== parentId;
  if (moved && !LOCATION_PARENTS[type].includes(parent?.type ?? null)) throw fail('parentId', type === 'floor' ? 'Choose the building this floor is in.' : type === 'room' ? 'Choose the floor this room is on.' : `${LOCATION_LABEL[type]} cannot be inside ${parent ? `a ${LOCATION_LABEL[parent.type].toLowerCase()}` : 'the hotel directly'}.`);
  if (parentId && locationId && (parentId === locationId || locationPathHas(parentId, locationId, index))) throw fail('parentId', 'A place cannot be inside itself.');
  const name = String(values.name);
  if (places.some((place) => place.id !== locationId && place.hotelId === hotelId && place.active && place.type === type && (type === 'room' ? roomKey(place.name, place.parentId, index) === roomKey(name, parentId, index) : (place.parentId ?? null) === parentId && place.name.toLowerCase() === name.toLowerCase()))) throw fail('name', `${LOCATION_LABEL[type]} “${name}” already exists${type === 'room' ? ' in this building' : ''}.`, 409);
  if (existing && moved && type === 'floor') {
    const rooms = places.filter((place) => place.type === 'room' && place.active && isWithin(place.id, existing.id, index));
    const held = new Set(places.filter((place) => place.type === 'room' && place.active && place.hotelId === hotelId && !isWithin(place.id, existing.id, index)).map((place) => roomKey(place.name, place.parentId, index)));
    const twice = rooms.filter((room) => held.has(roomKey(room.name, parentId, index)));
    if (twice.length) throw fail('parentId', `That building already has room ${twice.slice(0, 5).map((room) => room.name).join(', ')}.`, 409);
  }
  if (values.roomTypeId && !(await roomTypes(org)).some((entry) => entry.id === values.roomTypeId)) throw fail('roomTypeId', 'Choose a room type from the list.');
  if (existing && values.active === false) {
    const held = (await assets(org)).filter((asset) => asset.locationId === locationId && !GONE_STATUSES.includes(asset.status));
    if (held.length) throw fail('active', `${held.length} asset${held.length === 1 ? ' is' : 's are'} still here. Transfer them first.`, 409);
    if (places.some((place) => place.parentId === locationId && place.active)) throw fail('active', 'Places inside this one are still active.', 409);
  }
  const id = locationId ?? requestId(body);
  const saved = await db().runTransaction(async (tx) => {
    const ref = col('locations').doc(id);
    const snapshot = await tx.get(ref);
    const before = snapshot.exists ? ({ ...snapshot.data(), id } as HotelLocation) : null;
    if (!locationId && before) return before;
    const next = { ...(before ?? { ...stampNew(context), id, blocked: null }), ...values, hotelId, type, parentId, roomTypeId: type === 'room' ? ((values.roomTypeId as string) ?? null) : null, ...stampEdit(context) } as HotelLocation;
    tx.set(ref, stripUndefined(next));
    history(tx, context, { type: 'location', id, ref: next.name, hotelId, action: before ? 'Edited location' : 'Added location', before, after: next });
    return next;
  });
  touched('locations');
  afterLog(context, locationId ? 'Edit Hotel Location' : 'Add Hotel Location', id, saved.name);
  return { location: saved };
}
const locationPathHas = (from: string, target: string, index: Map<string, HotelLocation>): boolean => {
  const seen = new Set<string>();
  for (let at = index.get(from); at && !seen.has(at.id); at = at.parentId ? index.get(at.parentId) : undefined) {
    if (at.id === target) return true;
    seen.add(at.id);
  }
  return false;
};

/**
 * Many rooms at once: `lines`, each with its own floor and type, or one `rooms` text such as
 * `201-220` for a single floor and type. Rooms the building has already are skipped.
 */
export async function addRooms(context: HotelContext, body: Body) {
  const org = context.organizationId;
  const hotelId = String(body.hotelId ?? '');
  await hotelById(context, hotelId);
  need(context, 'properties.edit', hotelId);
  const many = Array.isArray(body.lines);
  const lines = many ? (body.lines as Body[]) : [body];
  if (!lines.length || lines.length > 300) throw fail('rooms', lines.length ? 'Add at most 300 rooms at a time.' : 'Enter at least one room number.');
  const [places, types] = await Promise.all([locations(org), roomTypes(org)]);
  const errors: Record<string, string> = {};
  const wanted = lines.flatMap((line, position) => {
    const at = (key: string) => (many ? `lines.${position}.${key}` : key);
    const parent = line.parentId ? places.find((place) => place.id === line.parentId && place.hotelId === hotelId && place.active) : null;
    if (!parent || !LOCATION_PARENTS.room.includes(parent.type)) errors[at('parentId')] = 'Choose the floor.';
    const roomTypeId = str(line, 'roomTypeId');
    if (roomTypeId && !types.some((entry) => entry.id === roomTypeId)) errors[at('roomTypeId')] = 'Choose a room type from the list.';
    let names: string[] = [];
    try { names = expandRooms(String(line.rooms ?? '')); } catch (error) { errors[at('rooms')] = (error as Error).message; return []; }
    if (!names.length) errors[at('rooms')] = many ? 'Enter the room number.' : 'Enter room numbers, such as 201-220.';
    return names.map((name) => ({ name, parentId: parent?.id ?? null, roomTypeId }));
  });
  if (Object.keys(errors).length) throw new HotelRuleError([...new Set(Object.values(errors))].join(' '), 400, { fields: errors });
  if (wanted.length > 300) throw fail('rooms', 'Add at most 300 rooms at a time.');
  const index = indexLocations(places);
  const taken = new Set(places.filter((place) => place.hotelId === hotelId && place.type === 'room').map((place) => roomKey(place.name, place.parentId, index)));
  const fresh = wanted.filter(({ name, parentId }) => { const key = roomKey(name, parentId, index); if (taken.has(key)) return false; taken.add(key); return true; });
  const request = requestId(body);
  const batch = db().batch();
  fresh.forEach((room, position) => batch.set(col('locations').doc(`${request}_${position}`), { ...stampNew(context), hotelId, type: 'room', parentId: room.parentId, name: room.name, code: null, use: 'Guest room', roomTypeId: room.roomTypeId, active: true, blocked: null, remarks: null }));
  if (fresh.length) await batch.commit();
  touched('locations');
  afterLog(context, 'Add Hotel Rooms', hotelId, fresh.map((room) => room.name).join(', ').slice(0, 200), { count: fresh.length });
  return { added: fresh.length, skipped: wanted.length - fresh.length };
}

/* ── rooms ── */

async function roomRows(context: HotelContext, hotelId?: string | null) {
  const org = context.organizationId;
  const reach = hotelsFor(context, 'properties.view', hotelId);
  const [places, types, held, open, hotels] = await Promise.all([locations(org), roomTypes(org), assets(org), repairs(org), properties(org)]);
  const index = indexLocations(places);
  const typeById = new Map(types.map((type) => [type.id, type]));
  const hotelNames = new Map(hotels.map((hotel) => [hotel.id, hotel.name]));
  const byRoom = new Map<string, typeof held>();
  for (const asset of held) {
    if (!reach.has(asset.hotelId)) continue;
    const room = partOf(asset.locationId, 'room', index);
    if (room) byRoom.set(room.id, [...(byRoom.get(room.id) ?? []), asset]);
  }
  const repairsByRoom = new Map<string, typeof open>();
  for (const repair of open) {
    const room = partOf(repair.locationId, 'room', index);
    if (room) repairsByRoom.set(room.id, [...(repairsByRoom.get(room.id) ?? []), repair]);
  }
  return places.filter((place) => place.type === 'room' && place.active && reach.has(place.hotelId)).map((room) => {
    const inRoom = (byRoom.get(room.id) ?? []).filter((asset) => !GONE_STATUSES.includes(asset.status));
    const type = room.roomTypeId ? typeById.get(room.roomTypeId) : undefined;
    const comparison = compareRoom(type?.template ?? [], inRoom);
    const count = (...statuses: string[]) => sum(inRoom.filter((asset) => statuses.includes(asset.status)), (asset) => asset.quantity);
    const roomRepairs = repairsByRoom.get(room.id) ?? [];
    return {
      room, inRoom, roomRepairs, comparison, type,
      row: {
        id: room.id, name: room.name, hotelId: room.hotelId, hotelName: hotelNames.get(room.hotelId) ?? '', floor: partOf(room.id, 'floor', index)?.name ?? null, floorId: partOf(room.id, 'floor', index)?.id ?? null, building: partOf(room.id, 'building', index)?.name ?? null, roomType: type?.name ?? null, roomTypeId: room.roomTypeId, blocked: room.blocked,
        total: sum(inRoom, (asset) => asset.quantity), working: count('working'), faulty: count('faulty'), missing: count('missing') + (type ? sum(comparison.filter((line) => line.state === 'missing'), (line) => -line.difference) : 0), underRepair: count('under_repair'),
        excess: type ? comparison.filter((line) => line.state === 'excess' || line.state === 'extra').length : 0, openComplaints: roomRepairs.filter(isOpenRepair).length,
      },
    };
  });
}
export async function listRooms(context: HotelContext, hotelId?: string | null) {
  return { rows: (await roomRows(context, hotelId)).map((entry) => entry.row).sort((a, b) => a.hotelName.localeCompare(b.hotelName) || a.name.localeCompare(b.name, undefined, { numeric: true })) };
}
export async function roomDetail(context: HotelContext, roomId: string) {
  const entry = (await roomRows(context)).find((candidate) => candidate.room.id === roomId);
  if (!entry) throw new HotelRuleError('That room was not found.', 404);
  const blocks = (await roomBlocks(context.organizationId)).filter((block) => block.roomId === roomId).sort((a, b) => b.from.localeCompare(a.from));
  const seeRepairs = may(context, 'repairs.view', entry.room.hotelId);
  return { room: entry.row, path: locationPath(roomId, indexLocations(await locations(context.organizationId))), assets: may(context, 'assets.view', entry.room.hotelId) ? entry.inRoom : [], comparison: entry.comparison, hasTemplate: Boolean(entry.type?.template.length), repairs: seeRepairs ? entry.roomRepairs.sort((a, b) => b.reportedAt.localeCompare(a.reportedAt)) : [], blocks };
}

type Tx = FirebaseFirestore.Transaction;
/** Writes only: take a room out of sale, or bring it back. */
export function blockRoom(tx: Tx, context: HotelContext, room: HotelLocation, reason: string, repairId: string | null): void {
  const ref = col('roomBlocks').doc();
  tx.set(ref, { ...stampNew(context), hotelId: room.hotelId, roomId: room.id, roomName: room.name, reason, repairId, from: context.now, to: null, releasedByName: null } satisfies Omit<RoomBlock, 'id'>);
  tx.set(col('locations').doc(room.id), { blocked: { reason, since: context.now, byName: context.userName, repairId, blockId: ref.id }, ...stampEdit(context) }, { merge: true });
  history(tx, context, { type: 'location', id: room.id, ref: room.name, hotelId: room.hotelId, action: 'Blocked room for maintenance', reason });
}
export function releaseRoom(tx: Tx, context: HotelContext, room: HotelLocation, reason: string | null): void {
  if (!room.blocked) return;
  tx.set(col('roomBlocks').doc(room.blocked.blockId), { to: context.now, releasedByName: context.userName, ...stampEdit(context) }, { merge: true });
  tx.set(col('locations').doc(room.id), { blocked: null, ...stampEdit(context) }, { merge: true });
  history(tx, context, { type: 'location', id: room.id, ref: room.name, hotelId: room.hotelId, action: 'Room available again', reason });
}
export async function setRoomBlock(context: HotelContext, roomId: string, body: Body) {
  await db().runTransaction(async (tx) => {
    const { row: room } = await readRecord<HotelLocation>(tx, context, 'locations', roomId, 'room');
    need(context, 'properties.edit', room.hotelId);
    if (room.type !== 'room') throw new HotelRuleError('Only rooms can be blocked.');
    if (body.block) {
      if (room.blocked) throw new HotelRuleError('This room is already blocked.', 409);
      return blockRoom(tx, context, room, needText(body, 'reason', 'The reason'), null);
    }
    if (!room.blocked) throw new HotelRuleError('This room is not blocked.', 409);
    if (room.blocked.repairId) {
      const repair = (await tx.get(col('repairs').doc(room.blocked.repairId))).data();
      if (repair && !['closed', 'cancelled', 'beyond_repair'].includes(repair.status)) throw new HotelRuleError(`The room comes back on sale when repair ${repair.number} is verified.`, 409);
    }
    releaseRoom(tx, context, room, needText(body, 'reason', 'The reason'));
  });
  touched('locations', 'roomBlocks');
  return { ok: true };
}

/* ── room types and categories ── */

export async function saveRoomType(context: HotelContext, body: Body, id?: string) {
  need(context, 'settings.edit');
  const name = needText(body, 'name', 'Room type', 100);
  const known = await categories(context.organizationId);
  const template: TemplateLine[] = (Array.isArray(body.template) ? (body.template as Body[]) : []).slice(0, 100).map((line) => {
    const category = known.find((entry) => entry.id === line.categoryId);
    const quantity = Number(line.quantity);
    if (!category) throw new HotelRuleError('Choose a category on every line of the standard list.');
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 1000) throw new HotelRuleError('Every line of the standard list needs a whole quantity of at least 1.');
    return { categoryId: category.id, subcategory: str(line, 'subcategory', 100), label: str(line, 'label', 100) ?? str(line, 'subcategory', 100) ?? category.name, quantity };
  });
  if ((await roomTypes(context.organizationId)).some((entry) => entry.id !== id && entry.active && entry.name.toLowerCase() === name.toLowerCase())) throw fail('name', `“${name}” already exists.`, 409);
  return { roomType: await saveSimple<RoomType>(context, 'roomTypes', 'room_type', id ?? requestId(body), Boolean(id), name, { name, description: str(body, 'description'), template, active: body.active !== false }) };
}

export async function saveCategory(context: HotelContext, body: Body, id?: string) {
  need(context, 'settings.edit');
  const org = context.organizationId;
  const all = await categories(org);
  const before = id ? all.find((entry) => entry.id === id) : undefined;
  if (id && !before) throw new HotelRuleError('That category was not found.', 404);
  const name = needText(body, 'name', 'Category name', 100);
  const code = needText(body, 'code', 'Category code', 6).toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length < 2) throw fail('code', 'The category code needs at least two letters or digits.');
  if (all.some((entry) => entry.id !== id && entry.code === code)) throw fail('code', `Another category uses ${code}.`, 409);
  if (all.some((entry) => entry.id !== id && entry.active && entry.name.toLowerCase() === name.toLowerCase())) throw fail('name', `“${name}” already exists.`, 409);
  const tracking = TRACKING_MODES.find((mode) => mode === body.tracking);
  if (!tracking) throw fail('tracking', 'Choose how assets of this category are tracked.');
  if (before && before.tracking !== tracking && (await assets(org)).some((asset) => asset.categoryId === id)) throw fail('tracking', 'Assets are already registered in this category, so how it is tracked cannot change.', 409);
  const seen = new Set<string>();
  const customFields: CustomField[] = (Array.isArray(body.customFields) ? (body.customFields as Body[]) : []).slice(0, 60).map((field) => {
    const label = needText(field, 'label', 'Field name', 80);
    const key = str(field, 'key', 80) ?? label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    if (!key || seen.has(key)) throw new HotelRuleError(`“${label}” is listed twice.`);
    seen.add(key);
    const type = (['text', 'number', 'date', 'select', 'bool', 'textarea'] as const).find((entry) => entry === field.type) ?? 'text';
    const options = Array.isArray(field.options) ? field.options.map((entry) => String(entry).trim()).filter(Boolean).slice(0, 50) : [];
    if (type === 'select' && !options.length) throw new HotelRuleError(`“${label}” needs its choices.`);
    return { key, label, type, required: field.required === true, ...(type === 'select' ? { options } : {}) };
  });
  const list = (key: string) => [...new Set((Array.isArray(body[key]) ? (body[key] as unknown[]) : []).map((entry) => String(entry).trim()).filter(Boolean))].slice(0, 100);
  return { category: await saveSimple<AssetCategory>(context, 'categories', 'category', id ?? requestId(body), Boolean(id), name, { name, code, tracking, subcategories: list('subcategories'), serviceTypes: list('serviceTypes'), customFields, usefulLifeYears: amount(body, 'usefulLifeYears', 'Useful life'), salvagePercent: amount(body, 'salvagePercent', 'Salvage value'), active: body.active !== false }) };
}

/** A master record with no rules of its own. A built-in category is stored on its first edit. */
async function saveSimple<T>(context: HotelContext, collection: 'roomTypes' | 'categories', type: string, id: string, editing: boolean, ref: string, values: Record<string, unknown>): Promise<T> {
  const saved = await db().runTransaction(async (tx) => {
    const doc = col(collection).doc(id);
    const snapshot = await tx.get(doc);
    const before = snapshot.data() ?? null;
    if (before && before.organizationId !== context.organizationId) throw new HotelRuleError('That record was not found.', 404);
    if (before && !editing) return { ...before, id };
    const next = { ...(before ?? stampNew(context)), ...values, ...stampEdit(context), id };
    tx.set(doc, stripUndefined(next));
    history(tx, context, { type, id, ref, hotelId: null, action: editing ? 'Edited' : 'Added', before, after: values });
    return next;
  });
  touched(collection);
  afterLog(context, `${editing ? 'Edit' : 'Add'} Hotel ${type === 'category' ? 'Asset Category' : 'Room Type'}`, id, ref);
  return saved as T;
}

/* ── service vendors ── */

export async function listVendors(context: HotelContext) {
  need(context, 'vendors.view');
  const { vendorPerformance } = await import('../domain');
  const [rows, work, amcs] = await Promise.all([vendors(context.organizationId), repairs(context.organizationId), contracts(context.organizationId)]);
  const reach = hotelsFor(context, 'vendors.view');
  return {
    rows: rows.map((vendor) => {
      const jobs = work.filter((repair) => repair.vendorId === vendor.id && reach.has(repair.hotelId));
      const agreements = amcs.filter((contract) => contract.vendorId === vendor.id && reach.has(contract.hotelId));
      return { ...vendor, performance: vendorPerformance(jobs), contracts: agreements.map(({ id, number, endDate, hotelId }) => ({ id, number, endDate, hotelId })), repairs: jobs.sort((a, b) => b.reportedAt.localeCompare(a.reportedAt)).slice(0, 50).map(({ id, number, equipmentName, status, totalCost, vendorBillNumber, paymentReference, reportedAt }) => ({ id, number, equipmentName, status, totalCost, vendorBillNumber, paymentReference, reportedAt })) };
    }),
  };
}

export async function saveVendor(context: HotelContext, body: Body, vendorId?: string) {
  need(context, 'vendors.edit');
  const values = await readForm(context, 'vendor', body);
  if (values.gstin && !/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/.test(String(values.gstin).toUpperCase())) throw fail('gstin', 'That is not a valid GSTIN.');
  const known = await vendors(context.organizationId);
  const gstin = values.gstin ? String(values.gstin).toUpperCase() : null;
  const twin = known.find((vendor) => vendor.id !== vendorId && ((gstin && vendor.gstin?.toUpperCase() === gstin) || vendor.name.toLowerCase() === String(values.name).toLowerCase()));
  if (twin && !vendorId) throw fail('name', `${twin.name} is already in the vendor list. Edit it instead.`, 409);
  const id = vendorId ?? requestId(body);
  const reach = new Set(Object.keys(context.rights.byHotel));
  const existing = known.find((vendor) => vendor.id === vendorId);
  if (vendorId && !existing) throw new HotelRuleError('That vendor was not found.', 404);
  // Hotels this person cannot see stay linked as they were.
  const hotelIds = [...(existing?.profile?.hotelIds ?? []).filter((entry) => !reach.has(entry)), ...((values.hotelIds as string[]) ?? []).filter((entry) => reach.has(entry))];
  await db().runTransaction(async (tx) => {
    const master = db().collection(VENDORS_COLLECTION).doc(id);
    const profile = col('vendorProfiles').doc(id);
    const [masterDoc, profileDoc] = [await tx.get(master), await tx.get(profile)];
    if (!vendorId && masterDoc.exists) return;
    const shared = { vendorName: values.name, contactPerson: values.contactPerson ?? '', phone: values.phone ?? '', email: values.email ?? '', address: values.address ?? '', gstin: gstin ?? '' };
    tx.set(master, { ...(masterDoc.exists ? {} : { vendorCode: `VEN-${id.slice(-6).toUpperCase()}`, category: 'Service Provider', status: 'Active', createdAt: FieldValue.serverTimestamp(), createdBy: context.userId, createdByName: context.userName }), ...shared, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    const details: Omit<VendorProfile, 'id'> = { organizationId: context.organizationId, serviceCategories: (values.serviceCategories as string[]) ?? [], hotelIds, contractDetails: (values.contractDetails as string) ?? null, rating: (values.rating as number) ?? null, quotations: (profileDoc.data()?.quotations as VendorProfile['quotations']) ?? [], updatedAt: context.now };
    tx.set(profile, details);
    history(tx, context, { type: 'vendor', id, ref: String(values.name), hotelId: null, action: vendorId ? 'Edited vendor' : 'Added vendor', before: { ...(masterDoc.data() ?? {}), ...(profileDoc.data() ?? {}) }, after: { ...shared, ...details } });
  });
  forgetVendors();
  afterLog(context, vendorId ? 'Edit Service Vendor' : 'Add Service Vendor', id, String(values.name));
  return { id };
}

export async function addQuotation(context: HotelContext, vendorId: string, body: Body) {
  need(context, 'vendors.edit');
  if (!(await vendors(context.organizationId)).some((vendor) => vendor.id === vendorId)) throw new HotelRuleError('That vendor was not found.', 404);
  const quotation = { date: /^\d{4}-\d{2}-\d{2}$/.test(String(body.date)) ? String(body.date) : context.today, reference: needText(body, 'reference', 'Quotation number', 100), amount: amount(body, 'amount', 'Amount'), note: str(body, 'note'), repairId: str(body, 'repairId', 100), files: await checkedFiles(context, body.files) };
  await db().runTransaction(async (tx) => {
    const ref = col('vendorProfiles').doc(vendorId);
    const data = (await tx.get(ref)).data();
    const before = (data?.quotations ?? []) as VendorProfile['quotations'];
    if (before.some((entry) => entry.reference === quotation.reference && entry.date === quotation.date)) throw fail('reference', 'That quotation is already recorded.', 409);
    tx.set(ref, { organizationId: context.organizationId, serviceCategories: [], hotelIds: [], contractDetails: null, rating: null, ...(data ?? {}), quotations: [quotation, ...before].slice(0, 200), updatedAt: context.now });
    history(tx, context, { type: 'vendor', id: vendorId, ref: quotation.reference, hotelId: null, action: 'Recorded quotation', after: quotation });
  });
  forgetVendors();
  return { ok: true };
}

/* ── settings ── */

export async function saveSettings(context: HotelContext, body: Body) {
  need(context, 'settings.edit');
  const before = await settingsFor(context.organizationId);
  // Each settings page posts only its own part.
  const next = normaliseSettings({ ...before, ...((body.settings ?? {}) as Body) });
  const format = (body.settings as Body | undefined)?.assetCodeFormat;
  if (typeof format === 'string') {
    const problem = codeFormatError(format.trim().toUpperCase());
    if (problem) throw fail('assetCodeFormat', problem);
  }
  await db().runTransaction(async (tx) => {
    tx.set(col('settings').doc(context.organizationId), stripUndefined({ ...next, ...stampEdit(context) }));
    history(tx, context, { type: 'settings', id: context.organizationId, ref: 'Settings', hotelId: null, action: 'Changed settings', before: before as unknown as Body, after: next as unknown as Body, reason: str(body, 'reason') });
  });
  forgetSettings(context.organizationId);
  afterLog(context, 'Edit Hotel Management Settings', context.organizationId, 'Settings', { parts: Object.keys((body.settings ?? {}) as Body) });
  return { settings: next };
}
