import { COPY_KINDS, type CopyKind, type MergeSummary } from '@fleet-hub/shared';
import { fluidTypes, fuelTypes, receiptCategories, vehicleTypes } from './base-lists';
import { day, itemKey, KINDS, listNames, matchVehicles, norm, recordText } from './laptop-compare';
import { TABLES_MOVED, type Row, type Tables } from './laptop-file';

/** Vehicle details taken from the server when the laptop's are blank. */
const FILL = [
  'year',
  'vin',
  'licenseNo',
  'departmentId',
  'locationId',
  'operatorName',
  'odometerKm',
  'engineHours',
  'nextServiceKm',
  'nextServiceHours',
  'nextServiceDate',
  'annualTestExpiry',
  'insuranceExpiry',
  'safetyCheckExpiry',
  'purchaseDate',
  'supplierId',
  'purchasePrice',
  'warrantyTerms',
  'warrantyExpiry',
  'tool',
  'customImageId',
  'topPhotoId',
  'sidePhotoId',
  'startCodeEnc',
] as const;
const UNIQUE = ['vin', 'licenseNo'];
const PHOTOS = ['customImageId', 'topPhotoId', 'sidePhotoId'];
/** What has at most one of its kind on a day: another one that day is another version of it. */
const ONE_A_DAY: readonly CopyKind[] = ['service', 'workCards', 'inspections', 'wiggleTests'];

const LISTS = {
  typeId: ['VehicleType', vehicleTypes],
  departmentId: ['Department', []],
  locationId: ['Location', []],
  fromLocationId: ['Location', []],
  toLocationId: ['Location', []],
  fluidTypeId: ['FluidType', fluidTypes],
  fuelTypeId: ['FuelType', fuelTypes],
  categoryId: ['ReceiptCategory', receiptCategories],
} as const satisfies Record<string, [keyof Tables, readonly { code: string }[]]>;

const blank = (v: unknown) =>
  v === null || v === undefined || (typeof v === 'string' && v.trim() === '');
/** 2026-02-11 for 2026-11-02: a spreadsheet that read the day as the month. */
const swapped = (d: string) => `${d.slice(0, 4)}-${d.slice(8, 10)}-${d.slice(5, 7)}`;

/**
 * The laptop's data with what only the server has added to it (Sagi, 2026-12-30). Every row of
 * the laptop stays as it is, apart from blank vehicle details the server can fill. A server
 * record is left out when the laptop has the same one or its own version of it.
 */
export function mergeCopies(server: Tables, laptop: Tables) {
  const out = Object.fromEntries(
    TABLES_MOVED.map((t) => [t, laptop[t].map((r) => ({ ...r }))]),
  ) as Tables;
  const there = new Map(TABLES_MOVED.map((t) => [t, new Set(laptop[t].map((r) => r.id))]));
  const has = (t: keyof Tables, id: unknown) => there.get(t)!.has(id);
  const add = (t: keyof Tables, row: Row) => {
    if (row.id !== undefined && has(t, row.id)) return false;
    out[t].push(row);
    there.get(t)!.add(row.id);
    return true;
  };

  // ----- Lists and suppliers: the laptop's entry of the same name, else the server's is added.
  const mapped = new Map<unknown, unknown>();
  const listId = (key: keyof typeof LISTS, id: unknown): unknown => {
    if (blank(id)) return null;
    if (mapped.has(id)) return mapped.get(id);
    const [table, base] = LISTS[key];
    const mine = server[table].find((r) => r.id === id);
    if (!mine) return null;
    const names = [norm(mine.nameHe), norm(mine.nameEn)];
    const same =
      out[table].find((r) => names.includes(norm(r.nameHe)) || names.includes(norm(r.nameEn))) ??
      // Only the built-in codes mean the same on both; the rest are numbered as they are made.
      (base.some((b) => b.code === mine.code)
        ? out[table].find((r) => r.code === mine.code)
        : undefined);
    if (!same) {
      let code = String(mine.code);
      for (let n = 2; out[table].some((r) => r.code === code); n++) code = `${mine.code}_s${n}`;
      add(table, { ...mine, code });
    }
    mapped.set(id, same ? same.id : id);
    return mapped.get(id);
  };
  const supplierId = (id: unknown): unknown => {
    if (blank(id)) return null;
    const mine = server.Supplier.find((r) => r.id === id);
    if (!mine) return null;
    const same = out.Supplier.find((r) => r.id === id || norm(r.name) === norm(mine.name));
    if (!same) add('Supplier', { ...mine });
    return same ? same.id : id;
  };

  // ----- Vehicles
  const vehicleIds = new Map<unknown, unknown>();
  const itemIds = new Map<unknown, unknown>();
  const newVehicles = new Set<unknown>();
  /** Vehicles whose status must be worked out again. */
  const touched = new Set<string>();
  const wantedFiles = new Map<unknown, unknown>();
  let details = 0;
  const point = (row: Row): Row => {
    const r = { ...row };
    for (const key of Object.keys(LISTS) as (keyof typeof LISTS)[])
      if (key in r) r[key] = listId(key, r[key]);
    if ('supplierId' in r) r.supplierId = supplierId(r.supplierId);
    if ('vehicleId' in r) r.vehicleId = vehicleIds.get(r.vehicleId) ?? null;
    if ('itemId' in r) r.itemId = itemIds.get(r.itemId) ?? null;
    return r;
  };
  for (const [s, l] of matchVehicles({ vehicles: server.Vehicle }, { vehicles: laptop.Vehicle })) {
    if (!s) continue;
    if (!l) {
      vehicleIds.set(s.id, s.id);
      newVehicles.add(s.id);
      add('Vehicle', point(s));
      for (const key of PHOTOS) if (s[key]) wantedFiles.set(s[key], s.id);
      continue;
    }
    vehicleIds.set(s.id, l.id);
    const row = out.Vehicle.find((r) => r.id === l.id)!;
    const from = point(s);
    for (const key of FILL) {
      if (!blank(row[key]) || blank(from[key])) continue;
      if (UNIQUE.includes(key) && out.Vehicle.some((r) => norm(r[key]) === norm(from[key])))
        continue;
      row[key] = from[key];
      if (key === 'startCodeEnc') row.hasStartCode = true;
      if (PHOTOS.includes(key)) wantedFiles.set(from[key], l.id);
      details++;
      touched.add(String(l.id));
    }
    if (blank(row.statusOverride) && !blank(s.statusOverride))
      for (const key of [
        'statusOverride',
        'statusOverrideReason',
        'statusOverrideById',
        'statusOverrideAt',
      ])
        row[key] = s[key];
  }

  // ----- Tools, with their own history
  const known = new Map(laptop.Item.map((i) => [itemKey(i), i.id]));
  const newItems = new Set<unknown>();
  for (const s of server.Item) {
    const same = has('Item', s.id) ? s.id : known.get(itemKey(s));
    itemIds.set(s.id, same ?? s.id);
    if (same !== undefined || s.retiredAt) continue;
    newItems.add(s.id);
    const row = point(s);
    row.currentVehicleId = vehicleIds.get(s.currentVehicleId) ?? null;
    add('Item', row);
  }
  for (const t of ['ItemAssignment', 'ItemRepair'] as const)
    for (const r of server[t]) if (newItems.has(r.itemId) && !r.deletedAt) add(t, point(r));

  // ----- Records of vehicles
  const hName = (tables: Tables) => {
    const names = listNames(tables);
    return (id: unknown) => names.get(id)?.he ?? null;
  };
  const [sName, lName] = [hName(server), hName(laptop)];
  const added = new Set<unknown>();
  const clashes = new Set<unknown>();
  let records = 0;
  for (const kind of COPY_KINDS) {
    const { table, date } = KINDS[kind];
    // Deleted ones count too: what was deleted on the laptop stays deleted.
    const mine = new Map<unknown, { date: string; text: string }[]>();
    for (const r of laptop[table]) {
      const list = mine.get(r.vehicleId) ?? [];
      list.push({ date: day(r[date]), text: norm(recordText(kind, r, lName)) });
      mine.set(r.vehicleId, list);
    }
    for (const r of server[table]) {
      if (r.deletedAt || !r.vehicleId || has(table, r.id)) continue;
      const list = mine.get(vehicleIds.get(r.vehicleId)) ?? [];
      const [d, text] = [day(r[date]), norm(recordText(kind, r, sName))];
      const equal = list.findIndex((x) => x.date === d && x.text === text);
      if (equal !== -1) {
        // Two identical ones on the server need two on the laptop.
        list.splice(equal, 1);
        continue;
      }
      const clash = list.some((x) => {
        const alike =
          x.text === text ||
          (!!x.text && !!text && (x.text.includes(text) || text.includes(x.text)));
        if (x.date === d) return alike || ONE_A_DAY.includes(kind);
        return alike && x.date === swapped(d);
      });
      if (clash) {
        clashes.add(r.id);
        continue;
      }
      add(table, point(r));
      added.add(r.id);
      records++;
      if (!newVehicles.has(r.vehicleId)) touched.add(String(vehicleIds.get(r.vehicleId)));
    }
  }
  for (const s of out.ServiceRecord)
    if (s.workCardId && !has('WorkCard', s.workCardId)) s.workCardId = null;
  for (const p of server.MalfunctionProgress)
    if (added.has(p.malfunctionId) && !p.deletedAt) add('MalfunctionProgress', { ...p });
  for (const t of server.Transport)
    if (newItems.has(t.itemId) && !t.deletedAt && add('Transport', point(t))) added.add(t.id);

  // ----- Readings and live data. A reading that disagrees with the laptop's meter stays out.
  const usage = (v: Row | undefined) => v?.engineHours ?? v?.odometerKm ?? null;
  const vehicleOf = (tables: Tables, id: unknown) => tables.Vehicle.find((v) => v.id === id);
  for (const r of server.UsageReading) {
    const to = vehicleIds.get(r.vehicleId);
    if (!to) continue;
    const agrees =
      usage(vehicleOf(server, r.vehicleId)) === usage(vehicleOf(out, to)) &&
      !laptop.UsageReading.some(
        (x) =>
          x.vehicleId === to && x.engineHours === r.engineHours && x.odometerKm === r.odometerKm,
      );
    if (agrees && add('UsageReading', point(r))) added.add(r.id);
  }
  for (const d of server.TelematicsDevice)
    if (!out.TelematicsDevice.some((x) => x.tokenHash === d.tokenHash))
      add('TelematicsDevice', point(d));
  const fuelOnLaptop = new Set(
    [...laptop.FuelLevel, ...laptop.FuelLevelReading].map((f) => f.vehicleId),
  );
  for (const t of ['FuelLevel', 'FuelLevelReading'] as const)
    for (const f of server[t]) {
      const row = point(f);
      if (!row.vehicleId || fuelOnLaptop.has(row.vehicleId)) continue;
      if (row.deviceId && !has('TelematicsDevice', row.deviceId)) row.deviceId = null;
      if (t === 'FuelLevel') out[t].push(row);
      else if (add(t, row)) added.add(f.id);
    }

  // ----- Receipts and quotes
  const joinKeys = {
    Document: (r: Row) => [day(r.date), norm(r.vendor), Number(r.amount ?? 0)].join('|'),
    Quote: (r: Row, t: Tables) =>
      [day(r.date), norm(t.Supplier.find((s) => s.id === r.supplierId)?.name)].join('|'),
  };
  for (const [t, link, column] of [
    ['Document', 'DocumentVehicle', 'documentId'],
    ['Quote', 'QuoteVehicle', 'quoteId'],
  ] as const) {
    const mine = new Set(laptop[t].map((r) => joinKeys[t](r, laptop)));
    for (const r of server[t]) {
      if (r.deletedAt || has(t, r.id) || mine.has(joinKeys[t](r, server))) continue;
      const row = point(r);
      if (row.linkedRecordId && !added.has(row.linkedRecordId)) {
        row.linkedRecordId = null;
        row.linkedRecordType = null;
      }
      add(t, row);
      added.add(r.id);
      records++;
      for (const v of server[link]) if (v[column] === r.id) out[link].push(point(v));
    }
  }
  for (const l of server.QuoteLine) if (added.has(l.quoteId)) add('QuoteLine', { ...l });

  // ----- What hangs on the rows that were added
  for (const s of server.AppSetting)
    if (!laptop.AppSetting.some((x) => x.key === s.key)) out.AppSetting.push({ ...s });
  const repairs = new Set(out.ItemRepair.map((r) => r.id));
  for (const a of server.Attachment) {
    const owner =
      wantedFiles.get(a.id) ??
      (added.has(a.ownerId) ||
      newVehicles.has(a.ownerId) ||
      newItems.has(a.ownerId) ||
      (a.ownerType === 'ItemRepair' && repairs.has(a.ownerId))
        ? a.ownerId
        : null);
    if (owner && !a.deletedAt) add('Attachment', { ...a, ownerId: owner });
  }
  for (const e of server.Event)
    if (
      newVehicles.has(e.vehicleId) ||
      added.has(e.sourceId) ||
      (e.sourceType === 'Item' && newItems.has(e.sourceId))
    ) {
      if (e.importRunId && !has('ImportRun', e.importRunId)) {
        const run = server.ImportRun.find((r) => r.id === e.importRunId);
        if (run) add('ImportRun', { ...run });
      }
      if (vehicleIds.get(e.vehicleId)) add('Event', point(e));
    }

  const summary: Omit<MergeSummary, 'keptDetails'> = {
    vehicles: newVehicles.size,
    items: newItems.size,
    records,
    details,
    keptRecords: clashes.size,
  };
  return { tables: out, summary, clashes, touched: [...touched] };
}
