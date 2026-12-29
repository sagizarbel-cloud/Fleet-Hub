import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUser, login, makeApp, ORIGIN } from './helpers';

// 2026-12-29: the transport log. A transport of a vehicle or an item, kept in its own list and
// in that vehicle's or item's history.

let app: Awaited<ReturnType<typeof makeApp>>;
let editor: string;
let viewer: string;
let seq = 0;
const DAY = 86_400_000;
const isoDay = (offset = 0) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);
const req = (
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  cookie: string,
  payload?: object,
) => app.inject({ method, url, headers: { cookie, origin: ORIGIN }, payload });

async function machine() {
  const serial = `TL-${++seq}`;
  const type = await app.db.vehicleType.findUniqueOrThrow({ where: { code: 'tl_machine' } });
  const yard = await app.db.location.findUniqueOrThrow({ where: { code: 'tl_yard' } });
  const v = await app.db.vehicle.create({
    data: { serial, make: 'Test', model: 'Digger', typeId: type.id, locationId: yard.id },
  });
  return { serial, id: v.id };
}

beforeAll(async () => {
  app = await makeApp();
  editor = await login(app, await createUser(app, 'EDITOR'));
  viewer = await login(app, await createUser(app, 'VIEWER'));
  await app.db.vehicleType.create({
    data: {
      code: 'tl_machine',
      nameEn: 'Machine',
      nameHe: 'כלי',
      category: 'EQUIPMENT',
      usageUnit: 'HOURS',
    },
  });
  await app.db.location.createMany({
    data: [
      { code: 'tl_yard', nameEn: 'Yard', nameHe: 'חצר' },
      { code: 'tl_site', nameEn: 'Site', nameHe: 'אתר' },
      { code: 'tl_store', nameEn: 'Store', nameHe: 'מחסן' },
    ],
  });
});

afterAll(async () => {
  await app.close();
});

const body = (extra: object = {}) => ({
  date: isoDay(-1),
  fromLocation: 'tl_yard',
  toLocation: 'tl_site',
  contractor: 'Haulers Ltd',
  cost: 1_500,
  distanceKm: 38,
  durationHours: 2,
  notes: 'Low-bed trailer',
  ...extra,
});

describe('transport log', () => {
  it("records a vehicle's transport in its history and moves it", async () => {
    const v = await machine();
    const viewerTry = await req(
      'POST',
      `/api/vehicles/${v.serial}/records/transports`,
      viewer,
      body(),
    );
    expect(viewerTry.statusCode).toBe(403);
    const res = await req('POST', `/api/vehicles/${v.serial}/records/transports`, editor, body());
    expect(res.statusCode).toBe(201);
    const event = await app.db.event.findFirstOrThrow({
      where: { vehicleId: v.id, type: 'TRANSPORT' },
    });
    expect(event.params).toMatchObject({
      from: 'tl_yard',
      to: 'tl_site',
      contractor: 'Haulers Ltd',
    });
    const moved = await app.db.vehicle.findUniqueOrThrow({
      where: { id: v.id },
      select: { location: { select: { code: true } } },
    });
    expect(moved.location?.code).toBe('tl_site');

    // A later location change wins over an older transport, and the other way round.
    await req('POST', `/api/vehicles/${v.serial}/records/movements`, editor, {
      date: isoDay(0),
      fromLocation: 'tl_site',
      toLocation: 'tl_store',
    });
    const after = await app.db.vehicle.findUniqueOrThrow({
      where: { id: v.id },
      select: { location: { select: { code: true } } },
    });
    expect(after.location?.code).toBe('tl_store');
  });

  it("records an item's transport in the item's history and keeps it where it went", async () => {
    const item = await app.db.item.create({ data: { kind: 'bucket', name: 'TL bucket' } });
    expect((await req('POST', `/api/items/${item.id}/transports`, viewer, body())).statusCode).toBe(
      403,
    );
    const added = await req('POST', `/api/items/${item.id}/transports`, editor, body());
    expect(added.statusCode).toBe(201);
    const id = added.json().id as string;
    const detail = (await req('GET', `/api/items/${item.id}`, viewer)).json();
    expect(detail.transports).toHaveLength(1);
    expect(detail.transports[0]).toMatchObject({ toLocation: 'tl_site', cost: 1_500 });
    expect(detail.location).toBe('tl_site');

    const edited = await req(
      'PUT',
      `/api/items/${item.id}/transports/${id}`,
      editor,
      body({ toLocation: 'tl_store' }),
    );
    expect(edited.statusCode).toBe(200);
    expect((await req('GET', `/api/items/${item.id}`, viewer)).json().location).toBe('tl_store');

    expect(
      (await req('POST', `/api/items/${item.id}/transports/${id}/delete`, editor)).statusCode,
    ).toBe(200);
    expect((await req('GET', `/api/items/${item.id}`, viewer)).json().transports).toHaveLength(0);
    expect(
      (await req('POST', `/api/items/${item.id}/transports/${id}/restore`, editor)).statusCode,
    ).toBe(200);
    expect((await req('GET', `/api/items/${item.id}`, viewer)).json().transports).toHaveLength(1);
  });

  it('lists every transport of vehicles and items together, with filters and totals', async () => {
    const v = await machine();
    const item = await app.db.item.create({
      data: { kind: 'hammer', name: 'TL hammer', serial: 'TL-H-1' },
    });
    await req('POST', `/api/vehicles/${v.serial}/records/transports`, editor, body({ cost: 100 }));
    await req('POST', `/api/items/${item.id}/transports`, editor, body({ cost: 50 }));

    const all = (await req('GET', '/api/transports?q=TL-', viewer)).json();
    expect(all.transports.some((t: { vehicle: unknown }) => t.vehicle)).toBe(true);
    expect(all.transports.some((t: { item: unknown }) => t.item)).toBe(true);
    expect(all.canAdd).toEqual({ vehicle: false, item: false });
    expect(all.transports[0].canChange).toBe(false);

    const items = (await req('GET', `/api/transports?item=${item.id}`, editor)).json();
    expect(items.total).toBe(1);
    expect(items.totalCost).toBe(50);
    expect(items.transports[0]).toMatchObject({
      item: { name: 'TL hammer', serial: 'TL-H-1' },
      vehicle: null,
      canChange: true,
    });
    expect(items.canAdd).toEqual({ vehicle: true, item: true });

    const one = (await req('GET', `/api/transports?vehicle=${v.serial}`, editor)).json();
    expect(one.total).toBe(1);
    expect(one.transports[0].by).toBeTruthy();

    const bad = await req('GET', '/api/transports?target=truck', editor);
    expect(bad.statusCode).toBe(400);
  });

  it('refuses a transport to the place it came from, or to an unknown place', async () => {
    const v = await machine();
    const same = await req(
      'POST',
      `/api/vehicles/${v.serial}/records/transports`,
      editor,
      body({ toLocation: 'tl_yard' }),
    );
    expect(same.statusCode).toBe(400);
    const item = await app.db.item.create({ data: { kind: 'bucket', name: 'TL other' } });
    const unknown = await req(
      'POST',
      `/api/items/${item.id}/transports`,
      editor,
      body({ toLocation: 'nowhere' }),
    );
    expect(unknown.statusCode).toBe(400);
  });
});
