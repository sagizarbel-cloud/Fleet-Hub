import { Prisma } from '@prisma/client';
import type { ItemBody } from '@fleet-hub/shared';
import { HttpError } from './http';

type Tx = Prisma.TransactionClient;
type Parsed = Omit<ItemBody, 'purchaseDate'> & { purchaseDate?: Date | null };

/**
 * An item form's values → the row's columns. The place is a Settings list code; the purchase
 * fields and notes (2026-12-29) stay as they are when left out, so older clients and the
 * import don't wipe them.
 */
export async function itemData(tx: Tx, input: Parsed) {
  const { location, purchaseDate, purchasePrice, vendor, notes, condition, ...rest } = input;
  const data: Prisma.ItemUncheckedCreateInput = { ...rest, kind: rest.kind ?? 'other' } as never;
  if (location !== undefined) {
    if (location === null) data.locationId = null;
    else {
      const row = await tx.location.findUnique({ where: { code: location }, select: { id: true } });
      if (!row)
        throw Object.assign(new HttpError(400, 'validation_failed'), {
          issues: [{ path: 'location', code: 'unknown' }],
        });
      data.locationId = row.id;
    }
  }
  if (purchaseDate !== undefined) data.purchaseDate = purchaseDate;
  if (purchasePrice !== undefined) data.purchasePrice = purchasePrice;
  if (vendor !== undefined) data.vendor = vendor || null;
  if (notes !== undefined) data.notes = notes || null;
  if (condition !== undefined) data.condition = condition;
  return data;
}
