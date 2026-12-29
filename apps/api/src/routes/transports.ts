import type { FastifyPluginAsync } from 'fastify';
import { Prisma } from '@prisma/client';
import { canChangeRow, canEditCard, transportsQuery } from '@fleet-hub/shared';
import { readAppSettings } from '../lib/app-settings';
import { parse } from '../lib/http';
import { attachmentsFor } from '../lib/records';
import { serializeTransport, transportSelect } from '../lib/transports';
import { requireUser } from '../plugins/auth';

const DAY_MS = 86_400_000;

/**
 * The transport log (2026-12-29): every transport of every vehicle and item in one list, newest
 * first. Adding and changing go through the vehicle's records and the item's routes, so each
 * entry also stays in that vehicle's or item's own history.
 */
export const transportRoutes: FastifyPluginAsync = async (app) => {
  app.get('/', { preHandler: requireUser }, async (req) => {
    const q = parse(transportsQuery, req.query);
    const user = req.user!;
    const and: Prisma.TransportWhereInput[] = [{ deletedAt: null }];
    if (q.target === 'vehicle') and.push({ vehicleId: { not: null } });
    if (q.target === 'item') and.push({ itemId: { not: null } });
    if (q.vehicle) and.push({ vehicle: { serial: q.vehicle } });
    if (q.item) and.push({ itemId: q.item });
    if (q.from) and.push({ date: { gte: q.from } });
    if (q.to) and.push({ date: { lt: new Date(q.to.getTime() + DAY_MS) } });
    if (q.location)
      and.push({
        OR: [{ fromLocation: { code: q.location } }, { toLocation: { code: q.location } }],
      });
    if (q.q) {
      const has = { contains: q.q, mode: 'insensitive' as const };
      and.push({
        OR: [
          { contractor: has },
          { notes: has },
          { vehicle: { serial: has } },
          { item: { name: has } },
          { item: { serial: has } },
        ],
      });
    }
    const where = { AND: and };
    const [rows, total, sum] = await Promise.all([
      app.db.transport.findMany({
        where,
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        take: q.limit,
        select: {
          ...transportSelect,
          vehicle: { select: { serial: true, type: { select: { code: true } } } },
          item: { select: { id: true, name: true, serial: true, kind: true } },
        },
      }),
      app.db.transport.count({ where }),
      app.db.transport.aggregate({ where, _sum: { cost: true, distanceKm: true } }),
    ]);
    const userIds = [...new Set(rows.map((r) => r.createdById).filter((x): x is string => !!x))];
    const [users, files, { permissions }] = await Promise.all([
      userIds.length
        ? app.db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })
        : [],
      attachmentsFor(
        app.db as unknown as Prisma.TransactionClient,
        'Transport',
        rows.map((r) => r.id),
      ),
      readAppSettings(app.db as never),
    ]);
    const nameOf = new Map(users.map((u) => [u.id, u.name]));
    const itemsCard = canEditCard(user.role, permissions, 'items');
    return {
      total,
      totalCost: sum._sum.cost?.toNumber() ?? 0,
      totalKm: sum._sum.distanceKm ?? 0,
      /** What the user may add: vehicles' transports, items' transports. */
      canAdd: {
        vehicle: canEditCard(user.role, permissions, 'transports'),
        item: itemsCard,
      },
      transports: rows.map(({ vehicle, item, ...r }) => ({
        ...serializeTransport(r),
        vehicle: vehicle ? { serial: vehicle.serial, type: vehicle.type.code } : null,
        item,
        by: r.createdById ? (nameOf.get(r.createdById) ?? null) : null,
        attachments: files.get(r.id) ?? [],
        canChange: vehicle
          ? canChangeRow(user, permissions, 'transports', r.createdById)
          : itemsCard,
      })),
    };
  });
};
