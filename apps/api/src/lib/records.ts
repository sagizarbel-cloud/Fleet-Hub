import { Prisma } from '@prisma/client';
import {
  economyPoints,
  hasRole,
  canChangeRow,
  canEditCard,
  type Permissions,
  RECORD_SORTS,
  type EventType,
  type RecordInput,
  type RecordKind,
  type SessionUser,
  type UsageUnit,
  type WiggleProfile,
  wiggleFailed,
  wiggleProblems,
  wiggleProfileOf,
} from '@fleet-hub/shared';
import { HttpError } from './http';
import { readAppSettings } from './app-settings';

type Tx = Prisma.TransactionClient;
type Row = Record<string, unknown> & {
  id: string;
  createdById: string | null;
  deletedAt: Date | null;
};
/** The slice of a Prisma model delegate the generic record code uses. */
interface Delegate {
  findMany(args: object): Promise<Row[]>;
  findFirst(args: object): Promise<Row | null>;
  count(args: object): Promise<number>;
  create(args: object): Promise<Row>;
  update(args: object): Promise<Row>;
}
type ModelName =
  | 'serviceRecord'
  | 'malfunction'
  | 'fluidAddition'
  | 'fuelEntry'
  | 'movement'
  | 'inspection'
  | 'note'
  | 'workCard'
  | 'wiggleTest'
  | 'vehicleDoc'
  | 'transport';

export interface VehicleRef {
  id: string;
  serial: string;
  usageUnit: UsageUnit;
  odometerKm: number | null;
  engineHours: number | null;
}

interface Ctx {
  tx: Tx;
  vehicle: VehicleRef;
  /** Who is writing, for the readings history. */
  userId?: string | null;
}

export interface ListFilters {
  q?: string;
  from?: Date;
  to?: Date;
  state?: string;
  severity?: string;
  accident: boolean;
  fluid?: string;
  fuelType?: string;
  performedBy?: string;
  workType?: string;
  location?: string;
  inspection?: string;
  mine: boolean;
  /** Wiggle tests with at least one X. */
  failed?: boolean;
  docKind?: string;
}

interface KindConfig<K extends RecordKind> {
  model: ModelName;
  /** Event.sourceType and Attachment.ownerType for this kind. */
  sourceType: string;
  dateField: string;
  createType: EventType;
  /** Text columns the search box looks in. */
  search: string[];
  include?: object;
  data(input: RecordInput<K>, ctx: Ctx): Promise<object>;
  /** Template parameters of the record's main event, from the stored row. */
  params(row: Row): Prisma.InputJsonObject;
  filters?(f: ListFilters): object[];
  /** Updates the vehicle's own fields that this kind feeds (usage, location, expiries). */
  after?(ctx: Ctx, input: RecordInput<K> | null, id: string): Promise<void>;
}

const DAY_MS = 86_400_000;
const num = (v: unknown) => (v instanceof Prisma.Decimal ? v.toNumber() : v);
const code = (v: unknown) => (v as { code?: string } | null)?.code ?? null;

async function lookupId(
  tx: Tx,
  list: 'fluidType' | 'fuelType' | 'location',
  value: string,
  field: string,
): Promise<string> {
  const where = { where: { code: value }, select: { id: true } };
  const row =
    list === 'fluidType'
      ? await tx.fluidType.findUnique(where)
      : list === 'fuelType'
        ? await tx.fuelType.findUnique(where)
        : await tx.location.findUnique(where);
  if (!row) {
    const err = new HttpError(400, 'validation_failed');
    Object.assign(err, { issues: [{ path: field, code: 'unknown' }] });
    throw err;
  }
  return row.id;
}

/** Raises the vehicle's odometer or hour meter when a record carries a higher reading. */
async function bumpUsage(
  ctx: Ctx,
  input: { odometerKm: number | null; engineHours: number | null },
) {
  const data: Prisma.VehicleUpdateInput = {};
  if (input.odometerKm !== null && input.odometerKm > (ctx.vehicle.odometerKm ?? -1))
    data.odometerKm = input.odometerKm;
  if (input.engineHours !== null && input.engineHours > (ctx.vehicle.engineHours ?? -1))
    data.engineHours = input.engineHours;
  if (Object.keys(data).length) {
    await ctx.tx.vehicle.update({ where: { id: ctx.vehicle.id }, data });
    // Kept in the readings history with who and when (2026-12-29).
    await ctx.tx.usageReading.create({
      data: {
        vehicleId: ctx.vehicle.id,
        at: new Date(),
        odometerKm: data.odometerKm as number | undefined,
        engineHours: data.engineHours as number | undefined,
        previous: data.odometerKm !== undefined ? ctx.vehicle.odometerKm : ctx.vehicle.engineHours,
        source: 'record',
        userId: ctx.userId ?? null,
      },
    });
  }
}

/**
 * The vehicle is where its latest location change or transport took it (a transport from the
 * transport log moves it too, 2026-12-29). With neither, its place stays as it was set.
 */
async function syncLocation(ctx: Ctx) {
  const where = { vehicleId: ctx.vehicle.id, deletedAt: null };
  const orderBy = [{ date: 'desc' as const }, { createdAt: 'desc' as const }];
  const select = { toLocationId: true, date: true, createdAt: true };
  const [move, transport] = await Promise.all([
    ctx.tx.movement.findFirst({ where, orderBy, select }),
    ctx.tx.transport.findFirst({ where, orderBy, select }),
  ]);
  const later = (a: typeof move, b: typeof move) =>
    !b ||
    (!!a &&
      (a.date > b.date || (a.date.getTime() === b.date.getTime() && a.createdAt >= b.createdAt)));
  const last = later(move, transport) ? move : transport;
  if (last)
    await ctx.tx.vehicle.update({
      where: { id: ctx.vehicle.id },
      data: { locationId: last.toLocationId },
    });
}

const EXPIRY_FIELD = {
  ANNUAL_TEST: 'annualTestExpiry',
  INSURANCE: 'insuranceExpiry',
  SAFETY_CHECK: 'safetyCheckExpiry',
} as const;

export const KINDS: { [K in RecordKind]: KindConfig<K> } = {
  service: {
    model: 'serviceRecord',
    sourceType: 'ServiceRecord',
    dateField: 'date',
    createType: 'SERVICE',
    search: ['description', 'vendor'],
    data: async ({ nextServiceDate: _d, nextServiceKm: _k, nextServiceHours: _h, ...rest }) => rest,
    params: (row) => ({ description: row.description as string }),
    after: async (ctx, input) => {
      if (!input) return;
      await bumpUsage(ctx, input);
      const next: Prisma.VehicleUpdateInput = {};
      if (input.nextServiceDate) next.nextServiceDate = input.nextServiceDate;
      if (input.nextServiceKm !== null) next.nextServiceKm = input.nextServiceKm;
      if (input.nextServiceHours !== null) next.nextServiceHours = input.nextServiceHours;
      if (Object.keys(next).length)
        await ctx.tx.vehicle.update({ where: { id: ctx.vehicle.id }, data: next });
    },
  },
  malfunctions: {
    model: 'malfunction',
    sourceType: 'Malfunction',
    dateField: 'reportedAt',
    createType: 'MALFUNCTION_REPORTED',
    search: ['description'],
    data: async (input) => ({
      ...input,
      // Resolving without a date means "resolved now"; reopening clears it.
      resolvedAt: input.state === 'RESOLVED' ? (input.resolvedAt ?? new Date()) : null,
    }),
    params: (row) => ({
      severity: row.severity as string,
      description: row.description as string,
    }),
    filters: (f) => [
      ...(f.state ? [{ state: f.state }] : []),
      ...(f.severity ? [{ severity: f.severity }] : []),
      ...(f.accident ? [{ isAccident: true }] : []),
    ],
  },
  fluids: {
    model: 'fluidAddition',
    sourceType: 'FluidAddition',
    dateField: 'date',
    createType: 'FLUID_ADDED',
    search: ['notes', 'performedBy'],
    include: { fluidType: { select: { code: true } } },
    data: async ({ fluidType, ...rest }, ctx) => ({
      ...rest,
      fluidTypeId: await lookupId(ctx.tx, 'fluidType', fluidType, 'fluidType'),
    }),
    params: (row) => ({ fluid: code(row.fluidType), liters: num(row.liters) as number }),
    filters: (f) => (f.fluid ? [{ fluidType: { code: f.fluid } }] : []),
    // A reading typed with the fluids raises the vehicle's meter, as a fill-up does (2026-12-29).
    after: async (ctx, input) => {
      if (input) await bumpUsage(ctx, input);
    },
  },
  fuel: {
    model: 'fuelEntry',
    sourceType: 'FuelEntry',
    dateField: 'date',
    createType: 'FUEL_ADDED',
    search: ['place', 'fueledBy', 'provider'],
    include: { fuelType: { select: { code: true } } },
    data: async ({ fuelType, ...rest }, ctx) => ({
      ...rest,
      fuelTypeId: fuelType ? await lookupId(ctx.tx, 'fuelType', fuelType, 'fuelType') : null,
    }),
    params: (row) => ({ liters: num(row.liters) as number }),
    filters: (f) => (f.fuelType ? [{ fuelType: { code: f.fuelType } }] : []),
    after: async (ctx, input) => {
      if (input) await bumpUsage(ctx, input);
    },
  },
  movements: {
    model: 'movement',
    sourceType: 'Movement',
    dateField: 'date',
    createType: 'MOVEMENT',
    search: ['notes', 'contractor'],
    include: {
      fromLocation: { select: { code: true } },
      toLocation: { select: { code: true } },
    },
    data: async ({ fromLocation, toLocation, custom: _custom, ...rest }, ctx) => ({
      ...rest,
      fromLocationId: fromLocation
        ? await lookupId(ctx.tx, 'location', fromLocation, 'fromLocation')
        : null,
      toLocationId: await lookupId(ctx.tx, 'location', toLocation, 'toLocation'),
    }),
    params: (row) => ({ from: code(row.fromLocation), to: code(row.toLocation) }),
    filters: (f) =>
      f.location
        ? [
            {
              OR: [{ fromLocation: { code: f.location } }, { toLocation: { code: f.location } }],
            },
          ]
        : [],
    after: (ctx) => syncLocation(ctx),
  },
  inspections: {
    model: 'inspection',
    sourceType: 'Inspection',
    dateField: 'date',
    createType: 'INSPECTION',
    search: ['inspector', 'notes'],
    data: async (input) => input,
    params: (row) => ({ kind: row.kind as string }),
    filters: (f) => (f.inspection ? [{ kind: f.inspection }] : []),
    // Each expiry on the vehicle is the latest passed inspection of that kind.
    after: async (ctx) => {
      const data: Prisma.VehicleUpdateInput = {};
      for (const [kind, field] of Object.entries(EXPIRY_FIELD)) {
        const latest = await ctx.tx.inspection.findFirst({
          where: {
            vehicleId: ctx.vehicle.id,
            deletedAt: null,
            passed: true,
            kind: kind as keyof typeof EXPIRY_FIELD,
          },
          orderBy: { validUntil: 'desc' },
          select: { validUntil: true },
        });
        if (latest) data[field] = latest.validUntil;
      }
      if (Object.keys(data).length)
        await ctx.tx.vehicle.update({ where: { id: ctx.vehicle.id }, data });
    },
  },
  notes: {
    model: 'note',
    sourceType: 'Note',
    dateField: 'createdAt',
    createType: 'NOTE_ADDED',
    search: ['body'],
    data: async (input) => input,
    params: () => ({}),
  },
  workCards: {
    model: 'workCard',
    sourceType: 'WorkCard',
    dateField: 'date',
    createType: 'WORK_CARD',
    search: ['description', 'doneBy', 'place', 'notes'],
    data: async ({ receiptIds: _r, serviceIds: _s, ...rest }) => rest,
    params: (row) => ({
      description: row.description as string,
      performedBy: row.performedBy as string,
      doneBy: (row.doneBy as string | null) ?? null,
    }),
    filters: (f) => [
      ...(f.performedBy ? [{ performedBy: f.performedBy }] : []),
      ...(f.workType ? [{ workType: f.workType }] : []),
    ],
    after: async (ctx, input, id) => {
      if (!input) return;
      await bumpUsage(ctx, input);
      await linkReceipts(ctx, id, input.receiptIds);
      await linkServices(ctx, id, input.serviceIds);
    },
  },
  wiggleTests: {
    model: 'wiggleTest',
    sourceType: 'WiggleTest',
    dateField: 'date',
    createType: 'WIGGLE_TEST',
    search: ['notes', 'inspector'],
    data: async (input, ctx) => {
      const profile = await wiggleProfileFor(ctx);
      const { missing, extra } = wiggleProblems(profile, input.results);
      if (missing.length || extra.length)
        throw Object.assign(new HttpError(400, 'validation_failed'), {
          issues: [
            ...missing.map((i) => ({ path: `results.${i}`, code: 'required' })),
            ...extra.map((i) => ({ path: `results.${i}`, code: 'unknown' })),
          ],
        });
      return {
        profile,
        results: input.results,
        failCount: wiggleFailed(input.results).length,
        notes: input.notes,
        inspector: input.inspector,
      };
    },
    params: (row) => ({
      failed: wiggleFailed((row.results ?? {}) as Record<string, string>),
    }),
    filters: (f) => (f.failed ? [{ failCount: { gt: 0 } }] : []),
  },
  transports: {
    model: 'transport',
    sourceType: 'Transport',
    dateField: 'date',
    createType: 'TRANSPORT',
    search: ['notes', 'contractor'],
    include: {
      fromLocation: { select: { code: true } },
      toLocation: { select: { code: true } },
    },
    data: async ({ fromLocation, toLocation, custom: _custom, ...rest }, ctx) => ({
      ...rest,
      fromLocationId: fromLocation
        ? await lookupId(ctx.tx, 'location', fromLocation, 'fromLocation')
        : null,
      toLocationId: await lookupId(ctx.tx, 'location', toLocation, 'toLocation'),
    }),
    params: (row) => ({
      from: code(row.fromLocation),
      to: code(row.toLocation),
      contractor: (row.contractor as string | null) ?? null,
    }),
    filters: (f) =>
      f.location
        ? [
            {
              OR: [{ fromLocation: { code: f.location } }, { toLocation: { code: f.location } }],
            },
          ]
        : [],
    after: (ctx) => syncLocation(ctx),
  },
  vehicleDocs: {
    model: 'vehicleDoc',
    sourceType: 'VehicleDoc',
    dateField: 'createdAt',
    createType: 'VEHICLE_DOC',
    search: ['title', 'number', 'notes'],
    data: async (input) => input,
    params: (row) => ({ kind: row.kind as string, title: (row.title as string | null) ?? null }),
    filters: (f) => (f.docKind ? [{ kind: f.docKind }] : []),
  },
};

/**
 * The wiggle test checklist this vehicle takes (Sagi, 2026-11-08); a vehicle type that takes
 * none is refused.
 */
async function wiggleProfileFor(ctx: Ctx): Promise<WiggleProfile> {
  const [{ wiggleTypes }, v] = await Promise.all([
    readAppSettings(ctx.tx),
    ctx.tx.vehicle.findUnique({
      where: { id: ctx.vehicle.id },
      select: { type: { select: { code: true } } },
    }),
  ]);
  const profile = wiggleProfileOf(wiggleTypes, v?.type.code);
  if (!profile) throw new HttpError(400, 'no_wiggle_test');
  return profile;
}

/**
 * Keeps only the extra-field values an admin has defined for this card (every card since
 * 2026-11-22), each as its defined type; a list value must be one of its choices. A field the
 * user may not fill in keeps its stored value. Nothing left is stored as no value.
 */
export async function keepDefinedCustom(
  tx: Tx,
  kind: RecordKind,
  user: SessionUser,
  custom: unknown,
  before: unknown = null,
) {
  const { recordFields } = await readAppSettings(tx);
  const defs = recordFields[kind] ?? [];
  const given = (custom && typeof custom === 'object' ? custom : {}) as Record<string, unknown>;
  const stored = (before && typeof before === 'object' ? before : {}) as Record<string, unknown>;
  const out: Record<string, string | number> = {};
  const bad = (key: string, code = 'invalid') =>
    Object.assign(new HttpError(400, 'validation_failed'), {
      issues: [{ path: `custom.${key}`, code }],
    });
  for (const f of defs) {
    const allowed = !f.editLevel || hasRole(user.role, f.editLevel);
    const v = allowed ? given[f.key] : stored[f.key];
    if (
      !allowed &&
      given[f.key] !== undefined &&
      given[f.key] !== stored[f.key] &&
      given[f.key] !== null
    )
      throw bad(f.key, 'forbidden');
    if (v === null || v === undefined || v === '') continue;
    if (f.type === 'number' && typeof v === 'number') out[f.key] = v;
    else if (f.type === 'date' && typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v))
      out[f.key] = v;
    else if (f.type === 'text' && typeof v === 'string') out[f.key] = v;
    else if (
      f.type === 'list' &&
      typeof v === 'string' &&
      (f.free !== false || f.options?.some((o) => o.code === v))
    )
      // A typed value (not one of the choices) is kept as typed.
      out[f.key] = v.trim().slice(0, 200);
    else throw bad(f.key);
  }
  return Object.keys(out).length ? out : Prisma.DbNull;
}

/**
 * Links the given receipts of this vehicle to a work card and unlinks the card's others
 * (Revisions 1). Only approved, live receipts of the same vehicle can be linked.
 */
async function linkReceipts(ctx: Ctx, cardId: string, ids: string[]) {
  const link = { linkedRecordType: 'WorkCard', linkedRecordId: cardId };
  const usable = await ctx.tx.document.findMany({
    where: {
      id: { in: ids },
      deletedAt: null,
      approvedAt: { not: null },
      vehicles: { some: { vehicleId: ctx.vehicle.id } },
    },
    select: { id: true },
  });
  if (usable.length !== new Set(ids).size)
    throw Object.assign(new HttpError(400, 'validation_failed'), {
      issues: [{ path: 'receiptIds', code: 'unknown' }],
    });
  await ctx.tx.document.updateMany({
    where: { ...link, id: { notIn: ids } },
    data: { linkedRecordType: null, linkedRecordId: null },
  });
  if (ids.length) await ctx.tx.document.updateMany({ where: { id: { in: ids } }, data: link });
}

/**
 * Makes the given services of this vehicle part of a work card and lets go of the card's
 * others (Sagi, 2026-11-05). A service already on another card can't be taken.
 */
async function linkServices(ctx: Ctx, cardId: string, ids: string[]) {
  const usable = await ctx.tx.serviceRecord.findMany({
    where: {
      id: { in: ids },
      vehicleId: ctx.vehicle.id,
      deletedAt: null,
      OR: [{ workCardId: null }, { workCardId: cardId }],
    },
    select: { id: true },
  });
  if (usable.length !== new Set(ids).size)
    throw Object.assign(new HttpError(400, 'validation_failed'), {
      issues: [{ path: 'serviceIds', code: 'unknown' }],
    });
  await ctx.tx.serviceRecord.updateMany({
    where: { workCardId: cardId, id: { notIn: ids } },
    data: { workCardId: null },
  });
  if (ids.length)
    await ctx.tx.serviceRecord.updateMany({
      where: { id: { in: ids } },
      data: { workCardId: cardId },
    });
}

/** The services that are part of each work card, newest first. */
async function servicesFor(tx: Tx, ids: string[]) {
  if (!ids.length) return new Map<string, unknown[]>();
  const rows = await tx.serviceRecord.findMany({
    where: { workCardId: { in: ids }, deletedAt: null },
    orderBy: { date: 'desc' },
    select: { id: true, date: true, description: true, vendor: true, cost: true, workCardId: true },
  });
  const map = new Map<string, unknown[]>();
  for (const { workCardId, cost, ...r } of rows)
    map.set(workCardId!, [...(map.get(workCardId!) ?? []), { ...r, cost: num(cost) }]);
  return map;
}

/** The receipts linked to each work card, newest first. */
async function receiptsFor(tx: Tx, ids: string[]) {
  if (!ids.length) return new Map<string, unknown[]>();
  const docs = await tx.document.findMany({
    where: { linkedRecordType: 'WorkCard', linkedRecordId: { in: ids }, deletedAt: null },
    orderBy: { date: 'desc' },
    select: { id: true, kind: true, date: true, vendor: true, amount: true, linkedRecordId: true },
  });
  const map = new Map<string, unknown[]>();
  for (const { linkedRecordId, amount, ...d } of docs)
    map.set(linkedRecordId!, [...(map.get(linkedRecordId!) ?? []), { ...d, amount: num(amount) }]);
  return map;
}

export const delegate = (tx: Tx, kind: RecordKind) => tx[KINDS[kind].model] as unknown as Delegate;

/**
 * Who may add to a card and change its rows is an admin's setting (Sagi, 2026-11-22); by
 * default viewers add notes and wiggle tests and change their own, editors everything else.
 */
export function canCreate(user: SessionUser, kind: RecordKind, perms: Permissions) {
  return canEditCard(user.role, perms, kind);
}
export function canChange(user: SessionUser, kind: RecordKind, row: Row, perms: Permissions) {
  return canChangeRow(user, perms, kind, row.createdById);
}

const LOOKUP_IDS = new Set(['fluidTypeId', 'fuelTypeId', 'fromLocationId', 'toLocationId']);
const LOOKUP_KEYS = new Set(['fluidType', 'fuelType', 'fromLocation', 'toLocation']);

/** A row as the API returns it: decimals as numbers, lookups as codes. */
function serialize(row: Row) {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (key === 'vehicleId' || key === 'deletedAt') continue;
    if (LOOKUP_KEYS.has(key)) {
      out[key] = code(value);
      continue;
    }
    if (LOOKUP_IDS.has(key)) continue;
    out[key] = num(value);
  }
  return out;
}

export async function attachmentsFor(tx: Tx, ownerType: string, ids: string[]) {
  if (!ids.length) return new Map<string, unknown[]>();
  const rows = await tx.attachment.findMany({
    where: { ownerType, ownerId: { in: ids }, deletedAt: null },
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      ownerId: true,
      fileName: true,
      mimeType: true,
      sizeBytes: true,
      thumbPath: true,
      createdAt: true,
    },
  });
  const map = new Map<string, unknown[]>();
  for (const { ownerId, thumbPath, ...a } of rows) {
    map.set(ownerId, [...(map.get(ownerId) ?? []), { ...a, hasThumb: thumbPath !== null }]);
  }
  return map;
}

/** Adds author names, attachments and (for fuel) per-fill-up economy to serialized rows. */
async function decorate(tx: Tx, kind: RecordKind, vehicle: VehicleRef, rows: Row[]) {
  const ids = rows.map((r) => r.id);
  const authorIds = [
    ...new Set(rows.flatMap((r) => [r.createdById, r.updatedById]).filter((v): v is string => !!v)),
  ];
  const [authors, files, economy, receipts, services] = await Promise.all([
    authorIds.length
      ? tx.user.findMany({ where: { id: { in: authorIds } }, select: { id: true, name: true } })
      : [],
    attachmentsFor(tx, KINDS[kind].sourceType, ids),
    kind === 'fuel' ? fuelEconomy(tx, vehicle) : null,
    kind === 'workCards' ? receiptsFor(tx, ids) : null,
    kind === 'workCards' ? servicesFor(tx, ids) : null,
  ]);
  const names = new Map(authors.map((a) => [a.id, a.name]));
  const points = new Map(economy?.points.map((p) => [p.id, p]));
  return rows.map((row) => {
    const point = points.get(row.id);
    return {
      ...serialize(row),
      createdBy: row.createdById ? (names.get(row.createdById) ?? null) : null,
      updatedBy: row.updatedById ? (names.get(row.updatedById as string) ?? null) : null,
      attachments: files.get(row.id) ?? [],
      ...(kind === 'fuel'
        ? { economy: point?.value ?? null, baseline: point?.baseline ?? null, drop: !!point?.drop }
        : {}),
      ...(receipts ? { receipts: receipts.get(row.id) ?? [] } : {}),
      ...(services ? { services: services.get(row.id) ?? [] } : {}),
    };
  });
}

export async function fuelEconomy(tx: Tx, vehicle: VehicleRef) {
  const entries = await tx.fuelEntry.findMany({
    where: { vehicleId: vehicle.id, deletedAt: null },
    select: { id: true, date: true, liters: true, odometerKm: true, engineHours: true },
  });
  return {
    unit: vehicle.usageUnit,
    points: economyPoints(
      entries.map((e) => ({ ...e, liters: e.liters.toNumber() })),
      vehicle.usageUnit,
    ),
  };
}

export const EXPORT_LIMIT = 5_000;

export async function listRecords(
  tx: Tx,
  user: SessionUser,
  kind: RecordKind,
  vehicle: VehicleRef,
  q: {
    offset: number;
    limit: number;
    all: boolean;
    sort?: string;
    dir: 'asc' | 'desc';
    drops: boolean;
  } & ListFilters,
) {
  const cfg = KINDS[kind];
  const and: object[] = [{ vehicleId: vehicle.id, deletedAt: null }];
  if (q.from) and.push({ [cfg.dateField]: { gte: q.from } });
  if (q.to) and.push({ [cfg.dateField]: { lt: new Date(q.to.getTime() + DAY_MS) } });
  if (q.mine) and.push({ createdById: user.id });
  if (q.q && cfg.search.length)
    and.push({
      OR: cfg.search.map((f) => ({ [f]: { contains: q.q, mode: 'insensitive' } })),
    });
  and.push(...(cfg.filters?.(q) ?? []));
  if (kind === 'fuel' && q.drops) {
    const { points } = await fuelEconomy(tx, vehicle);
    and.push({ id: { in: points.filter((p) => p.drop).map((p) => p.id) } });
  }

  const sorts: readonly string[] = RECORD_SORTS[kind];
  const sort = q.sort && sorts.includes(q.sort) ? q.sort : sorts[0]!;
  const where = { AND: and };
  const take = q.all ? EXPORT_LIMIT : q.limit;
  const skip = q.all ? 0 : q.offset;
  const model = delegate(tx, kind);
  const [rows, total] = await Promise.all([
    model.findMany({
      where,
      include: cfg.include,
      orderBy: [{ [sort]: q.dir }, { [cfg.dateField]: 'desc' }, { id: 'desc' }],
      skip,
      take,
    }),
    model.count({ where }),
  ]);
  return {
    items: await decorate(tx, kind, vehicle, rows),
    total,
    nextOffset: !q.all && skip + rows.length < total ? skip + rows.length : null,
  };
}

export async function findRow(tx: Tx, kind: RecordKind, vehicle: VehicleRef, id: string) {
  const row = await delegate(tx, kind).findFirst({
    where: { id, vehicleId: vehicle.id },
    include: KINDS[kind].include,
  });
  if (!row) throw new HttpError(404, 'not_found');
  return row;
}

const source = (kind: RecordKind, id: string) => ({
  sourceType: KINDS[kind].sourceType,
  sourceId: id,
});

/** The event's date: when the record happened, or now for notes. */
const occurred = (kind: RecordKind, row: Row) => (row[KINDS[kind].dateField] as Date) ?? new Date();

export async function createRecord<K extends RecordKind>(
  tx: Tx,
  user: SessionUser,
  kind: K,
  vehicle: VehicleRef,
  input: RecordInput<K>,
  /** Set when the record comes from an Excel import: its events are marked "imported". */
  importRunId: string | null = null,
  /** Values of the card's extra fields, as sent; left out = none. */
  custom?: unknown,
) {
  const cfg = KINDS[kind] as KindConfig<K>;
  const ctx = { tx, vehicle, userId: user.id };
  const extra =
    custom === undefined ? {} : { custom: await keepDefinedCustom(tx, kind, user, custom) };
  const row = await delegate(tx, kind).create({
    data: {
      ...(await cfg.data(input, ctx)),
      ...extra,
      vehicleId: vehicle.id,
      createdById: user.id,
    },
    include: cfg.include,
  });
  const base = { vehicleId: vehicle.id, userId: user.id, importRunId, ...source(kind, row.id) };
  await tx.event.create({
    data: {
      ...base,
      type: cfg.createType,
      occurredAt: occurred(kind, row),
      params: cfg.params(row),
    },
  });
  if (kind === 'malfunctions' && row.state === 'RESOLVED') {
    await tx.event.create({
      data: {
        ...base,
        type: 'MALFUNCTION_RESOLVED',
        occurredAt: row.resolvedAt as Date,
        params: { description: row.description as string },
      },
    });
  }
  await cfg.after?.(ctx, input, row.id);
  return row;
}

export async function updateRecord<K extends RecordKind>(
  tx: Tx,
  user: SessionUser,
  kind: K,
  vehicle: VehicleRef,
  id: string,
  input: RecordInput<K>,
  /** Values of the card's extra fields, as sent; left out = unchanged. */
  custom?: unknown,
) {
  const cfg = KINDS[kind] as KindConfig<K>;
  const ctx = { tx, vehicle, userId: user.id };
  const before = await findRow(tx, kind, vehicle, id);
  if (before.deletedAt) throw new HttpError(404, 'not_found');
  const { permissions } = await readAppSettings(tx);
  if (!canChange(user, kind, before, permissions)) throw new HttpError(403, 'forbidden');
  const extra =
    custom === undefined
      ? {}
      : { custom: await keepDefinedCustom(tx, kind, user, custom, before.custom) };

  const row = await delegate(tx, kind).update({
    where: { id },
    data: { ...(await cfg.data(input, ctx)), ...extra, updatedById: user.id },
    include: cfg.include,
  });
  // The record's own timeline entry follows the edit, so it never shows stale values.
  await tx.event.updateMany({
    where: { ...source(kind, id), type: cfg.createType },
    data: { occurredAt: occurred(kind, row), params: cfg.params(row) },
  });

  const now = new Date();
  const base = { vehicleId: vehicle.id, userId: user.id, ...source(kind, id) };
  if (kind === 'malfunctions' && before.state !== row.state) {
    const resolved = row.state === 'RESOLVED';
    await tx.event.create({
      data: {
        ...base,
        type: resolved ? 'MALFUNCTION_RESOLVED' : 'MALFUNCTION_UPDATED',
        occurredAt: resolved ? (row.resolvedAt as Date) : now,
        params: { description: row.description as string, state: row.state as string },
      },
    });
  } else {
    await tx.event.create({
      data: {
        ...base,
        type: 'RECORD_EDITED',
        occurredAt: now,
        params: { kind, of: cfg.createType, ...cfg.params(row) },
      },
    });
  }
  await cfg.after?.(ctx, input, id);
  return row;
}

/**
 * Delete and Undo. A delete only marks the record, hides its timeline entries and logs
 * RECORD_DELETED; restore reverses all of it and logs RECORD_RESTORED.
 */
export async function setDeleted(
  tx: Tx,
  user: SessionUser,
  kind: RecordKind,
  vehicle: VehicleRef,
  id: string,
  deleted: boolean,
) {
  const cfg = KINDS[kind];
  const row = await findRow(tx, kind, vehicle, id);
  const { permissions } = await readAppSettings(tx);
  if (!canChange(user, kind, row, permissions)) throw new HttpError(403, 'forbidden');
  if (!!row.deletedAt === deleted)
    throw new HttpError(409, deleted ? 'already_deleted' : 'not_deleted');

  const now = new Date();
  await delegate(tx, kind).update({ where: { id }, data: { deletedAt: deleted ? now : null } });
  await tx.event.updateMany({
    where: {
      ...source(kind, id),
      ...(deleted
        ? { hiddenAt: null }
        : { type: { notIn: ['RECORD_DELETED', 'RECORD_RESTORED'] } }),
    },
    data: { hiddenAt: deleted ? now : null },
  });
  await tx.event.create({
    data: {
      vehicleId: vehicle.id,
      userId: user.id,
      ...source(kind, id),
      type: deleted ? 'RECORD_DELETED' : 'RECORD_RESTORED',
      occurredAt: now,
      params: { kind, of: cfg.createType, ...cfg.params(row) },
    },
  });
  await cfg.after?.({ tx, vehicle }, null, id);
}

export async function serializeOne(tx: Tx, kind: RecordKind, vehicle: VehicleRef, row: Row) {
  const [item] = await decorate(tx, kind, vehicle, [row]);
  return item!;
}

/**
 * One record for its report (Revisions 1): the row as the list returns it, plus every timeline
 * entry about it (reported, updated, resolved, edited, restored) with who wrote it, oldest first.
 */
export async function getRecord(tx: Tx, kind: RecordKind, vehicle: VehicleRef, id: string) {
  const row = await findRow(tx, kind, vehicle, id);
  if (row.deletedAt) throw new HttpError(404, 'not_found');
  const [item, events] = await Promise.all([
    serializeOne(tx, kind, vehicle, row),
    tx.event.findMany({
      where: { ...source(kind, id), hiddenAt: null },
      orderBy: [{ occurredAt: 'asc' }, { createdAt: 'asc' }],
      take: 200,
      select: {
        id: true,
        type: true,
        occurredAt: true,
        params: true,
        sourceType: true,
        sourceId: true,
        importRunId: true,
        user: { select: { name: true } },
      },
    }),
  ]);
  const progress = kind === 'malfunctions' ? await progressOf(tx, id) : undefined;
  return {
    item: progress ? { ...item, progress } : item,
    history: events.map(({ user, importRunId, ...e }) => ({
      ...e,
      imported: importRunId !== null,
      by: user?.name ?? null,
    })),
  };
}

/** A malfunction's progress updates, oldest first, with who wrote each (Revisions 1). */
export async function progressOf(tx: Tx, malfunctionId: string) {
  const rows = await tx.malfunctionProgress.findMany({
    where: { malfunctionId, deletedAt: null },
    orderBy: [{ at: 'asc' }, { createdAt: 'asc' }],
    select: { id: true, at: true, body: true, author: true, createdById: true },
  });
  const ids = [...new Set(rows.map((r) => r.createdById).filter((v): v is string => !!v))];
  const users = ids.length
    ? await tx.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })
    : [];
  const names = new Map(users.map((u) => [u.id, u.name]));
  return rows.map((r) => ({
    ...r,
    createdBy: r.createdById ? (names.get(r.createdById) ?? null) : null,
  }));
}
