import {
  COPY_DATE_FIELDS,
  COPY_FIELDS,
  COPY_KINDS,
  type CopyField,
  type CopyKind,
  type CopyValue,
  type CopyVehicle,
  type LaptopComparison,
  type VehicleStatus,
} from '@fleet-hub/shared';
import type { Row, Tables } from './laptop-file';

/** Where each record kind lives, its date, and the words that tell one from another. */
export const KINDS: Record<
  CopyKind,
  { table: keyof Tables; date: string; text: (r: Row, names: Names) => unknown[] }
> = {
  service: { table: 'ServiceRecord', date: 'date', text: (r) => [r.description] },
  malfunctions: { table: 'Malfunction', date: 'reportedAt', text: (r) => [r.description] },
  workCards: { table: 'WorkCard', date: 'date', text: (r) => [r.description] },
  fluids: { table: 'FluidAddition', date: 'date', text: (r, n) => [n(r.fluidTypeId), r.liters] },
  fuel: { table: 'FuelEntry', date: 'date', text: (r) => [r.liters, r.place] },
  movements: { table: 'Movement', date: 'date', text: (r, n) => [n(r.toLocationId)] },
  transports: {
    table: 'Transport',
    date: 'date',
    text: (r, n) => [n(r.toLocationId), r.contractor],
  },
  inspections: { table: 'Inspection', date: 'date', text: (r) => [r.inspector, r.notes] },
  wiggleTests: { table: 'WiggleTest', date: 'date', text: (r) => [r.notes] },
  vehicleDocs: { table: 'VehicleDoc', date: 'createdAt', text: (r) => [r.title, r.number] },
  notes: { table: 'Note', date: 'createdAt', text: (r) => [r.body] },
};

/** A place's or fluid's name, by id. Hebrew, as the fleet writes them. */
export type Names = (id: unknown) => string | null;

export const norm = (v: unknown) =>
  String(v ?? '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
export const code = (v: unknown) => norm(v).replace(/[^\p{L}\p{N}]/gu, '');
export const live = (rows: Row[]) => rows.filter((r) => !r.deletedAt && !r.retiredAt);
export const day = (v: unknown) => (typeof v === 'string' ? v.slice(0, 10) : '');

/** The words that tell a record of this kind from others, as one line. */
export const recordText = (kind: CopyKind, r: Row, names: Names) =>
  KINDS[kind]
    .text(r, names)
    .filter((w) => w !== null && w !== undefined && w !== '')
    .join(' · ');

export const itemKey = (i: Row) => code(i.serial) || `${norm(i.kind)}|${norm(i.name)}`;

/** Every list entry's names, by id. */
export function listNames(t: Tables) {
  const names = new Map<unknown, { en: string; he: string }>();
  for (const table of ['Department', 'Location', 'VehicleType', 'FluidType'] as const)
    for (const r of t[table]) names.set(r.id, { en: String(r.nameEn), he: String(r.nameHe) });
  return names;
}

type RecordLine = CopyVehicle['records'][number] & { id: unknown };

function side(t: Tables) {
  const names = listNames(t);
  const he: Names = (id) => names.get(id)?.he ?? null;

  const records = new Map<unknown, RecordLine[]>();
  const counts = {} as Record<CopyKind, number>;
  for (const kind of COPY_KINDS) {
    const { table, date } = KINDS[kind];
    // A tool's transport isn't on any vehicle.
    const rows = live(t[table]).filter((r) => r.vehicleId);
    counts[kind] = rows.length;
    for (const r of rows) {
      const list = records.get(r.vehicleId) ?? [];
      list.push({
        id: r.id,
        on: 'server',
        clash: false,
        kind,
        date: day(r[date]),
        text: recordText(kind, r, he).slice(0, 200),
      });
      records.set(r.vehicleId, list);
    }
  }
  const value = (v: Row, key: CopyField): CopyValue => {
    if (key === 'type' || key === 'department' || key === 'location')
      return names.get(v[`${key}Id`]) ?? null;
    if (COPY_DATE_FIELDS.includes(key)) return day(v[key]) || null;
    return (v[key] as string | number | null) ?? null;
  };
  let lastChange = '';
  for (const table of ['Vehicle', 'Item', ...COPY_KINDS.map((k) => KINDS[k].table)] as const)
    for (const r of t[table]) {
      const at = String(r.updatedAt ?? r.createdAt ?? '');
      if (at > lastChange) lastChange = at;
    }
  return {
    vehicles: t.Vehicle,
    items: live(t.Item),
    records,
    value,
    // The database's own times are UTC, written without a zone.
    lastChange: lastChange ? `${lastChange.replace(/(Z|\+00:00)$/, '')}Z` : null,
    totals: {
      vehicles: t.Vehicle.length,
      items: live(t.Item).length,
      ...counts,
      receipts: live(t.Document).length,
      quotes: live(t.Quote).length,
      files: live(t.Attachment).length,
    },
  };
}
type Side = ReturnType<typeof side>;

const sameValue = (key: CopyField, a: CopyValue, b: CopyValue) => {
  if (a && b && typeof a === 'object' && typeof b === 'object')
    return norm(a.he) === norm(b.he) || norm(a.en) === norm(b.en);
  return key === 'serial' || key === 'vin' || key === 'licenseNo'
    ? code(a) === code(b)
    : norm(a) === norm(b);
};

/** The same vehicle in the other copy: by serial, else by VIN, else by plate. */
export function matchVehicles(
  server: { vehicles: Row[] },
  laptop: { vehicles: Row[] },
): [Row | null, Row | null][] {
  const left = new Set(laptop.vehicles);
  const pairs = new Map<Row, Row>();
  for (const key of ['serial', 'vin', 'licenseNo']) {
    const by = new Map([...left].filter((v) => code(v[key])).map((v) => [code(v[key]), v]));
    for (const v of server.vehicles) {
      const other = pairs.has(v) ? undefined : by.get(code(v[key]));
      if (!other || !left.has(other)) continue;
      pairs.set(v, other);
      left.delete(other);
    }
  }
  return [
    ...server.vehicles.map((v): [Row, Row | null] => [v, pairs.get(v) ?? null]),
    ...[...left].map((v): [null, Row] => [null, v]),
  ];
}

/** Records only one side has: the same kind, day and words count as the same record. */
function recordDiff(a: RecordLine[], b: RecordLine[], clashes: ReadonlySet<unknown>) {
  const key = (r: RecordLine) => `${r.kind}|${r.date}|${norm(r.text)}`;
  const spare = new Map<string, number>();
  for (const r of b) spare.set(key(r), (spare.get(key(r)) ?? 0) + 1);
  const onlyA = a.filter((r) => {
    const n = spare.get(key(r)) ?? 0;
    if (n) spare.set(key(r), n - 1);
    return !n;
  });
  const onlyB = b.filter((r) => {
    const n = spare.get(key(r)) ?? 0;
    if (n) spare.set(key(r), n - 1);
    return n > 0;
  });
  return [
    ...onlyA.map(({ id, ...r }) => ({ ...r, on: 'server' as const, clash: clashes.has(id) })),
    ...onlyB.map(({ id: _id, ...r }) => ({ ...r, on: 'laptop' as const })),
  ].sort((x, y) => y.date.localeCompare(x.date));
}

/** What differs between the server's fleet and the laptop's copy, vehicle by vehicle. */
export function compareCopies(
  serverTables: Tables,
  laptopTables: Tables,
  /** Server records a merge would leave out, by id. */
  clashes: ReadonlySet<unknown> = new Set(),
): Pick<LaptopComparison, 'totals' | 'lastChange' | 'vehicles' | 'items'> {
  const server = side(serverTables);
  const laptop = side(laptopTables);

  const vehicles = matchVehicles(server, laptop).map(([s, l]): CopyVehicle => {
    const v = (s ?? l)!;
    const fields: CopyVehicle['fields'] = [];
    if (s && l) {
      for (const key of COPY_FIELDS) {
        const a = server.value(s, key);
        const b = laptop.value(l, key);
        if (!sameValue(key, a, b)) fields.push({ key, server: a, laptop: b });
      }
    }
    return {
      serial: String(v.serial),
      name: [v.make, v.model].filter(Boolean).join(' '),
      on: s && l ? 'both' : s ? 'server' : 'laptop',
      status: {
        server: (s?.status as VehicleStatus | undefined) ?? null,
        laptop: (l?.status as VehicleStatus | undefined) ?? null,
      },
      fields,
      records: recordDiff(
        s ? (server.records.get(s.id) ?? []) : [],
        l ? (laptop.records.get(l.id) ?? []) : [],
        clashes,
      ),
    };
  });
  vehicles.sort((a, b) => a.serial.localeCompare(b.serial, 'en', { numeric: true }));

  const itemsOf = (s: Side) => new Set(s.items.map(itemKey));
  const [si, li] = [itemsOf(server), itemsOf(laptop)];
  return {
    totals: (Object.keys(server.totals) as (keyof typeof server.totals)[]).map((key) => ({
      key,
      server: server.totals[key],
      laptop: laptop.totals[key],
    })),
    lastChange: { server: server.lastChange, laptop: laptop.lastChange },
    vehicles,
    items: [
      ...server.items
        .filter((i) => !li.has(itemKey(i)))
        .map((i) => ({ on: 'server' as const, name: String(i.name) })),
      ...laptop.items
        .filter((i) => !si.has(itemKey(i)))
        .map((i) => ({ on: 'laptop' as const, name: String(i.name) })),
    ],
  };
}
