import type { FastifyPluginAsync } from 'fastify';
import { Prisma } from '@prisma/client';
import {
  assignItemBody,
  canEditCard,
  idParam,
  itemBody,
  itemRepairBody,
  itemRepairParams,
  itemsQuery,
  itemTransportParams,
  transportBody,
  type SessionUser,
} from '@fleet-hub/shared';
import { itemData } from '../lib/items';
import {
  itemTransportData,
  syncItemLocation,
  transportSelect,
  serializeTransport,
} from '../lib/transports';
import { attachmentsFor } from '../lib/records';
import { readAppSettings } from '../lib/app-settings';
import { HttpError, parse } from '../lib/http';
import { requireRole, requireUser } from '../plugins/auth';
import { requireCard } from '../lib/permissions';

const requireEditor = requireRole('EDITOR');

const itemSelect = {
  id: true,
  kind: true,
  name: true,
  model: true,
  spec: true,
  serial: true,
  retiredAt: true,
  purchaseDate: true,
  purchasePrice: true,
  vendor: true,
  notes: true,
  condition: true,
  location: { select: { code: true } },
  currentVehicle: {
    select: {
      serial: true,
      type: { select: { code: true } },
      location: { select: { code: true } },
    },
  },
  assignments: {
    where: { removedAt: null },
    select: { assignedAt: true },
    take: 1,
  },
} satisfies Prisma.ItemSelect;

const serialize = ({
  currentVehicle,
  assignments,
  location,
  purchasePrice,
  ...item
}: Prisma.ItemGetPayload<{ select: typeof itemSelect }>) => ({
  ...item,
  purchasePrice: purchasePrice === null ? null : purchasePrice.toNumber(),
  /** Where it is kept when on no vehicle (2026-12-29). */
  location: location?.code ?? null,
  /** Where it is now: its vehicle's place while assigned, else its own. */
  at: currentVehicle ? (currentVehicle.location?.code ?? null) : (location?.code ?? null),
  vehicle: currentVehicle
    ? { serial: currentVehicle.serial, type: currentVehicle.type.code }
    : null,
  since: assignments[0]?.assignedAt ?? null,
});

const repairSelect = {
  id: true,
  date: true,
  description: true,
  doneBy: true,
  cost: true,
  notes: true,
  createdById: true,
  createdAt: true,
} satisfies Prisma.ItemRepairSelect;
const serializeRepair = ({
  cost,
  ...r
}: Prisma.ItemRepairGetPayload<{ select: typeof repairSelect }>) => ({
  ...r,
  cost: cost === null ? null : cost.toNumber(),
});

/** Who may change items follows the "Equipment" card's level (editors by default). */
async function requireItemsCard(app: { db: Prisma.TransactionClient }, user: SessionUser) {
  const { permissions } = await readAppSettings(app.db as never);
  if (!canEditCard(user.role, permissions, 'items')) throw new HttpError(403, 'forbidden');
}

/** A serial already used by another item is a 409, not a server error. */
async function uniqueSerial(
  db: Prisma.TransactionClient | { item: Prisma.TransactionClient['item'] },
  serial: string | null,
  id?: string,
) {
  if (!serial) return;
  const other = await db.item.findFirst({ where: { serial, NOT: id ? { id } : undefined } });
  if (other) throw new HttpError(409, 'serial_taken');
}

/**
 * The equipment catalog (SPEC 5.7), and assigning and removing equipment from a vehicle.
 * Every assignment change writes an Event on each vehicle it touches.
 */
export const itemRoutes: FastifyPluginAsync = async (app) => {
  app.get('/', { preHandler: requireUser }, async (req) => {
    const q = parse(itemsQuery, req.query);
    const and: Prisma.ItemWhereInput[] = [{ retiredAt: q.retired ? { not: null } : null }];
    if (q.kind) and.push({ kind: q.kind });
    if (q.vehicle) and.push({ currentVehicle: { serial: q.vehicle } });
    if (q.where) and.push({ currentVehicleId: q.where === 'yard' ? null : { not: null } });
    if (q.location) and.push({ currentVehicleId: null, location: { code: q.location } });
    if (q.q) {
      const has = { contains: q.q, mode: 'insensitive' as const };
      and.push({
        OR: [
          { name: has },
          { model: has },
          { spec: has },
          { serial: has },
          { vendor: has },
          { notes: has },
        ],
      });
    }
    const rows = await app.db.item.findMany({
      where: { AND: and },
      select: itemSelect,
      orderBy: [{ kind: 'asc' }, { name: 'asc' }, { id: 'asc' }],
      take: 2_000,
    });
    return { items: rows.map(serialize) };
  });

  app.get('/:id', { preHandler: requireUser }, async (req) => {
    const { id } = parse(idParam, req.params);
    const row = await app.db.item.findUnique({ where: { id }, select: itemSelect });
    if (!row) throw new HttpError(404, 'not_found');
    const [history, repairs, transports] = await Promise.all([
      app.db.itemAssignment.findMany({
        where: { itemId: id },
        orderBy: [{ assignedAt: 'desc' }, { id: 'desc' }],
        select: {
          assignedAt: true,
          removedAt: true,
          vehicle: { select: { serial: true, type: { select: { code: true } } } },
        },
      }),
      app.db.itemRepair.findMany({
        where: { itemId: id, deletedAt: null },
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        select: repairSelect,
      }),
      app.db.transport.findMany({
        where: { itemId: id, deletedAt: null },
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        select: transportSelect,
      }),
    ]);
    const tx = app.db as unknown as Prisma.TransactionClient;
    const [files, repairFiles, transportFiles] = await Promise.all([
      attachmentsFor(tx, 'Item', [id]),
      attachmentsFor(
        tx,
        'ItemRepair',
        repairs.map((r) => r.id),
      ),
      attachmentsFor(
        tx,
        'Transport',
        transports.map((r) => r.id),
      ),
    ]);
    return {
      ...serialize(row),
      /** Purchase papers and other files of the item itself. */
      attachments: files.get(id) ?? [],
      repairs: repairs.map((r) => ({
        ...serializeRepair(r),
        attachments: repairFiles.get(r.id) ?? [],
      })),
      /** Its transports (2026-12-29: the transport log), newest first. */
      transports: transports.map((r) => ({
        ...serializeTransport(r),
        attachments: transportFiles.get(r.id) ?? [],
      })),
      history: history.map(({ vehicle, ...h }) => ({
        ...h,
        serial: vehicle.serial,
        type: vehicle.type.code,
      })),
    };
  });

  app.post('/', { preHandler: requireEditor }, async (req, reply) => {
    const input = parse(itemBody, req.body);
    await uniqueSerial(app.db, input.serial);
    const row = await app.db.item.create({
      data: await itemData(app.db, input),
      select: itemSelect,
    });
    return reply.status(201).send(serialize(row));
  });

  app.put('/:id', { preHandler: requireEditor }, async (req) => {
    const { id } = parse(idParam, req.params);
    const input = parse(itemBody, req.body);
    const before = await app.db.item.findUnique({ where: { id }, select: { id: true } });
    if (!before) throw new HttpError(404, 'not_found');
    await uniqueSerial(app.db, input.serial, id);
    return serialize(
      await app.db.item.update({
        where: { id },
        data: await itemData(app.db, input),
        select: itemSelect,
      }),
    );
  });

  // Retiring takes an item out of the catalog; it must be off every vehicle first.
  for (const [url, retired] of [
    ['/:id/retire', true],
    ['/:id/unretire', false],
  ] as const) {
    app.post(url, { preHandler: requireEditor }, async (req) => {
      const { id } = parse(idParam, req.params);
      const item = await app.db.item.findUnique({ where: { id } });
      if (!item) throw new HttpError(404, 'not_found');
      if (!!item.retiredAt === retired)
        throw new HttpError(409, retired ? 'already_retired' : 'not_retired');
      if (retired && item.currentVehicleId) throw new HttpError(409, 'assigned');
      return serialize(
        await app.db.item.update({
          where: { id },
          data: { retiredAt: retired ? new Date() : null },
          select: itemSelect,
        }),
      );
    });
  }

  // Items not on any vehicle: the choices for "Assign".
  app.get('/unassigned', { preHandler: [requireUser, requireCard('items')] }, async () => ({
    items: await app.db.item.findMany({
      where: { currentVehicleId: null, retiredAt: null },
      orderBy: { name: 'asc' },
      select: { id: true, kind: true, name: true, model: true, spec: true, serial: true },
    }),
  }));

  app.post('/:id/assign', { preHandler: [requireUser, requireCard('items')] }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { vehicle: serial } = parse(assignItemBody, req.body);
    const userId = req.user!.id;
    return app.db.$transaction(async (tx) => {
      const item = await tx.item.findUnique({ where: { id } });
      if (!item) throw new HttpError(404, 'not_found');
      if (item.retiredAt) throw new HttpError(409, 'retired');
      const vehicle = await tx.vehicle.findUnique({ where: { serial }, select: { id: true } });
      if (!vehicle) throw new HttpError(404, 'vehicle_not_found');
      if (item.currentVehicleId === vehicle.id) throw new HttpError(409, 'already_assigned');

      const at = new Date();
      const params = { item: item.name, serial: item.serial };
      const source = { sourceType: 'Item', sourceId: item.id };
      if (item.currentVehicleId) {
        // Moving from another vehicle: close that assignment and log the removal there too.
        await tx.itemAssignment.updateMany({
          where: { itemId: id, removedAt: null },
          data: { removedAt: at },
        });
        await tx.event.create({
          data: {
            type: 'ITEM_REMOVED',
            vehicleId: item.currentVehicleId,
            occurredAt: at,
            userId,
            params,
            ...source,
          },
        });
      }
      await tx.itemAssignment.create({
        data: { itemId: id, vehicleId: vehicle.id, assignedAt: at },
      });
      await tx.item.update({ where: { id }, data: { currentVehicleId: vehicle.id } });
      await tx.event.create({
        data: {
          type: 'ITEM_ASSIGNED',
          vehicleId: vehicle.id,
          occurredAt: at,
          userId,
          params,
          ...source,
        },
      });
      return { ok: true };
    });
  });

  app.post('/:id/remove', { preHandler: [requireUser, requireCard('items')] }, async (req) => {
    const { id } = parse(idParam, req.params);
    const userId = req.user!.id;
    return app.db.$transaction(async (tx) => {
      const item = await tx.item.findUnique({ where: { id } });
      if (!item) throw new HttpError(404, 'not_found');
      if (!item.currentVehicleId) throw new HttpError(409, 'not_assigned');
      const at = new Date();
      await tx.itemAssignment.updateMany({
        where: { itemId: id, removedAt: null },
        data: { removedAt: at },
      });
      await tx.item.update({ where: { id }, data: { currentVehicleId: null } });
      await tx.event.create({
        data: {
          type: 'ITEM_REMOVED',
          vehicleId: item.currentVehicleId,
          occurredAt: at,
          userId,
          params: { item: item.name, serial: item.serial },
          sourceType: 'Item',
          sourceId: item.id,
        },
      });
      return { ok: true };
    });
  });

  // ---------- Repairs (2026-12-29): each item's own history of repairs ----------

  app.post('/:id/repairs', { preHandler: requireUser }, async (req, reply) => {
    const { id } = parse(idParam, req.params);
    const input = parse(itemRepairBody, req.body);
    await requireItemsCard(app, req.user!);
    const item = await app.db.item.findUnique({ where: { id }, select: { id: true } });
    if (!item) throw new HttpError(404, 'not_found');
    const row = await app.db.itemRepair.create({
      data: { ...input, itemId: id, createdById: req.user!.id },
      select: repairSelect,
    });
    return reply.status(201).send(serializeRepair(row));
  });

  app.put('/:id/repairs/:repairId', { preHandler: requireUser }, async (req) => {
    const { id, repairId } = parse(itemRepairParams, req.params);
    const input = parse(itemRepairBody, req.body);
    await requireItemsCard(app, req.user!);
    const before = await app.db.itemRepair.findFirst({
      where: { id: repairId, itemId: id, deletedAt: null },
    });
    if (!before) throw new HttpError(404, 'not_found');
    const row = await app.db.itemRepair.update({
      where: { id: repairId },
      data: { ...input, updatedById: req.user!.id },
      select: repairSelect,
    });
    return serializeRepair(row);
  });

  /** Delete marks the repair only; `restore` brings it back (Undo). */
  for (const [url, deleted] of [
    ['/:id/repairs/:repairId/delete', true],
    ['/:id/repairs/:repairId/restore', false],
  ] as const) {
    app.post(url, { preHandler: requireUser }, async (req) => {
      const { id, repairId } = parse(itemRepairParams, req.params);
      await requireItemsCard(app, req.user!);
      const before = await app.db.itemRepair.findFirst({ where: { id: repairId, itemId: id } });
      if (!before || !!before.deletedAt === deleted) throw new HttpError(404, 'not_found');
      await app.db.itemRepair.update({
        where: { id: repairId },
        data: { deletedAt: deleted ? new Date() : null },
      });
      return { ok: true };
    });
  }

  // ---------- Transports (2026-12-29): the transport log's entries for an item ----------

  app.post('/:id/transports', { preHandler: requireUser }, async (req, reply) => {
    const { id } = parse(idParam, req.params);
    const input = parse(transportBody, req.body);
    await requireItemsCard(app, req.user!);
    const item = await app.db.item.findUnique({ where: { id }, select: { id: true } });
    if (!item) throw new HttpError(404, 'not_found');
    const row = await app.db.$transaction(async (tx) => {
      const created = await tx.transport.create({
        data: { ...(await itemTransportData(tx, input)), itemId: id, createdById: req.user!.id },
        select: transportSelect,
      });
      await syncItemLocation(tx, id);
      return created;
    });
    return reply.status(201).send(serializeTransport(row));
  });

  app.put('/:id/transports/:transportId', { preHandler: requireUser }, async (req) => {
    const { id, transportId } = parse(itemTransportParams, req.params);
    const input = parse(transportBody, req.body);
    await requireItemsCard(app, req.user!);
    const before = await app.db.transport.findFirst({
      where: { id: transportId, itemId: id, deletedAt: null },
    });
    if (!before) throw new HttpError(404, 'not_found');
    const row = await app.db.$transaction(async (tx) => {
      const updated = await tx.transport.update({
        where: { id: transportId },
        data: { ...(await itemTransportData(tx, input)), updatedById: req.user!.id },
        select: transportSelect,
      });
      await syncItemLocation(tx, id);
      return updated;
    });
    return serializeTransport(row);
  });

  /** Delete marks the transport only; `restore` brings it back (Undo). */
  for (const [url, deleted] of [
    ['/:id/transports/:transportId/delete', true],
    ['/:id/transports/:transportId/restore', false],
  ] as const) {
    app.post(url, { preHandler: requireUser }, async (req) => {
      const { id, transportId } = parse(itemTransportParams, req.params);
      await requireItemsCard(app, req.user!);
      const before = await app.db.transport.findFirst({ where: { id: transportId, itemId: id } });
      if (!before || !!before.deletedAt === deleted) throw new HttpError(404, 'not_found');
      await app.db.$transaction(async (tx) => {
        await tx.transport.update({
          where: { id: transportId },
          data: { deletedAt: deleted ? new Date() : null },
        });
        await syncItemLocation(tx, id);
      });
      return { ok: true };
    });
  }
};
