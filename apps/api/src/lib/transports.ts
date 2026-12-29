import { Prisma } from '@prisma/client';
import type { TransportBody } from '@fleet-hub/shared';
import { HttpError } from './http';

type Tx = Prisma.TransactionClient;
type Input = Omit<TransportBody, 'date'> & { date: Date };

/** The columns of a transport as the log and an item's history show it. */
export const transportSelect = {
  id: true,
  date: true,
  contractor: true,
  cost: true,
  durationHours: true,
  distanceKm: true,
  notes: true,
  createdById: true,
  createdAt: true,
  fromLocation: { select: { code: true } },
  toLocation: { select: { code: true } },
} satisfies Prisma.TransportSelect;

export const serializeTransport = ({
  cost,
  durationHours,
  fromLocation,
  toLocation,
  ...r
}: Prisma.TransportGetPayload<{ select: typeof transportSelect }>) => ({
  ...r,
  cost: cost === null ? null : cost.toNumber(),
  durationHours: durationHours === null ? null : durationHours.toNumber(),
  fromLocation: fromLocation?.code ?? null,
  toLocation: toLocation.code,
});

async function locationId(tx: Tx, value: string, field: string) {
  const row = await tx.location.findUnique({ where: { code: value }, select: { id: true } });
  if (!row)
    throw Object.assign(new HttpError(400, 'validation_failed'), {
      issues: [{ path: field, code: 'unknown' }],
    });
  return row.id;
}

/** An item transport's form values → the row's columns (places are Settings list codes). */
export async function itemTransportData(tx: Tx, input: Input) {
  const { fromLocation, toLocation, custom: _custom, ...rest } = input;
  return {
    ...rest,
    fromLocationId: fromLocation ? await locationId(tx, fromLocation, 'fromLocation') : null,
    toLocationId: await locationId(tx, toLocation, 'toLocation'),
  };
}

/** An item is kept where its latest transport took it; with none, its place stays as set. */
export async function syncItemLocation(tx: Tx, itemId: string) {
  const last = await tx.transport.findFirst({
    where: { itemId, deletedAt: null },
    orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    select: { toLocationId: true },
  });
  if (last)
    await tx.item.update({ where: { id: itemId }, data: { locationId: last.toLocationId } });
}
