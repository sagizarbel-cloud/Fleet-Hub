import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUser, login, makeApp, ORIGIN } from './helpers';

// 2026-12-29 (Tzahi's list from the Windows laptop): vehicle documents, items with their own
// place and repairs, engine hours from the dashboard with history, fluids with hours and who.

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

async function machine(engineHours: number | null = 1_000) {
  const serial = `LF-${++seq}`;
  const type = await app.db.vehicleType.findUniqueOrThrow({ where: { code: 'lf_machine' } });
  await app.db.vehicle.create({
    data: { serial, make: 'Test', model: 'Digger', typeId: type.id, engineHours },
  });
  return serial;
}

beforeAll(async () => {
  app = await makeApp();
  editor = await login(app, await createUser(app, 'EDITOR'));
  viewer = await login(app, await createUser(app, 'VIEWER'));
  await app.db.vehicleType.create({
    data: {
      code: 'lf_machine',
      nameEn: 'Machine',
      nameHe: 'כלי',
      category: 'EQUIPMENT',
      usageUnit: 'HOURS',
    },
  });
  await app.db.fluidType.create({
    data: { code: 'lf_hyd', nameEn: 'Hydraulic', nameHe: 'הידראולי' },
  });
  await app.db.location.create({ data: { code: 'lf_store', nameEn: 'Store', nameHe: 'מחסן' } });
});

afterAll(async () => {
  await app.close();
});

describe('engine hours from the dashboard', () => {
  it('saves a reading, logs who and when, and keeps the history', async () => {
    const serial = await machine(1_000);
    const res = await req('POST', `/api/vehicles/${serial}/usage`, editor, {
      value: 1_130,
      note: 'after the 1000 h service',
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({ value: 1_130, previous: 1_000 });
    const v = await app.db.vehicle.findUniqueOrThrow({ where: { serial } });
    expect(v.engineHours).toBe(1_130);
    const event = await app.db.event.findFirstOrThrow({
      where: { vehicleId: v.id, type: 'USAGE_UPDATED' },
    });
    expect(event.params).toMatchObject({ unit: 'HOURS', from: 1_000, to: 1_130 });
    expect(event.userId).not.toBeNull();

    const history = await req('GET', `/api/vehicles/${serial}/usage`, viewer);
    expect(history.statusCode).toBe(200);
    expect(history.json().readings[0]).toMatchObject({
      value: 1_130,
      previous: 1_000,
      source: 'quick',
      note: 'after the 1000 h service',
    });
    expect(history.json().readings[0].by).toBeTruthy();
  });

  it('refuses a lower reading unless it is a correction', async () => {
    const serial = await machine(1_000);
    const low = await req('POST', `/api/vehicles/${serial}/usage`, editor, { value: 900 });
    expect(low.statusCode).toBe(400);
    expect(low.json().issues).toEqual([{ path: 'value', code: 'below_current' }]);
    const fixed = await req('POST', `/api/vehicles/${serial}/usage`, editor, {
      value: 900,
      correction: true,
    });
    expect(fixed.statusCode).toBe(201);
  });

  it('lets only those who may change engine hours update them', async () => {
    const serial = await machine(1_000);
    const res = await req('POST', `/api/vehicles/${serial}/usage`, viewer, { value: 1_100 });
    expect(res.statusCode).toBe(403);
  });

  it('logs hours typed with a fill-up or fluids in the same history', async () => {
    const serial = await machine(1_000);
    const res = await req('POST', `/api/vehicles/${serial}/records/fluids`, editor, {
      date: isoDay(-1),
      fluidType: 'lf_hyd',
      liters: 65,
      engineHours: 1_119,
      performedBy: 'Almog',
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().item).toMatchObject({ engineHours: 1_119, performedBy: 'Almog' });
    const v = await app.db.vehicle.findUniqueOrThrow({ where: { serial } });
    expect(v.engineHours).toBe(1_119);
    const history = await req('GET', `/api/vehicles/${serial}/usage`, viewer);
    expect(history.json().readings[0]).toMatchObject({ value: 1_119, source: 'record' });
    // Fluids are found by who added them.
    const found = await req('GET', `/api/vehicles/${serial}/records/fluids?q=almog`, viewer);
    expect(found.json().total).toBe(1);
  });
});

describe('vehicle documents', () => {
  it('adds a document with a timeline entry, and viewers may not add one', async () => {
    const serial = await machine();
    const body = { kind: 'INSURANCE', title: 'Policy 2027', expiresAt: isoDay(200) };
    expect(
      (await req('POST', `/api/vehicles/${serial}/records/vehicleDocs`, viewer, body)).statusCode,
    ).toBe(403);
    const res = await req('POST', `/api/vehicles/${serial}/records/vehicleDocs`, editor, body);
    expect(res.statusCode).toBe(201);
    const list = await req(
      'GET',
      `/api/vehicles/${serial}/records/vehicleDocs?docKind=INSURANCE`,
      viewer,
    );
    expect(list.json().total).toBe(1);
    const v = await app.db.vehicle.findUniqueOrThrow({ where: { serial } });
    const event = await app.db.event.findFirstOrThrow({
      where: { vehicleId: v.id, type: 'VEHICLE_DOC' },
    });
    expect(event.params).toMatchObject({ kind: 'INSURANCE', title: 'Policy 2027' });
  });

  it('refuses an expiry before the issue date and an unknown kind', async () => {
    const serial = await machine();
    const url = `/api/vehicles/${serial}/records/vehicleDocs`;
    expect(
      (
        await req('POST', url, editor, {
          kind: 'LICENSE',
          issuedAt: isoDay(0),
          expiresAt: isoDay(-5),
        })
      ).statusCode,
    ).toBe(400);
    expect((await req('POST', url, editor, { kind: 'PASSPORT' })).statusCode).toBe(400);
  });
});

describe('items: own place, condition, purchase and repairs', () => {
  it('keeps a place, purchase details and condition, and filters by place', async () => {
    const res = await req('POST', '/api/items', editor, {
      kind: 'hydraulic_breaker',
      name: 'Breaker LF',
      serial: `LF-AT-${++seq}`,
      location: 'lf_store',
      purchaseDate: isoDay(-100),
      purchasePrice: 42_000,
      vendor: 'Tools Ltd',
      condition: 'READY',
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      location: 'lf_store',
      at: 'lf_store',
      purchasePrice: 42_000,
      vendor: 'Tools Ltd',
      condition: 'READY',
    });
    const id = res.json().id as string;
    const kept = await req('GET', '/api/items?location=lf_store', viewer);
    expect(kept.json().items.map((i: { id: string }) => i.id)).toContain(id);

    // An edit that leaves the new fields out keeps them (older clients, the import).
    const edit = await req('PUT', `/api/items/${id}`, editor, {
      kind: 'hydraulic_breaker',
      name: 'Breaker LF 2',
    });
    expect(edit.json()).toMatchObject({
      name: 'Breaker LF 2',
      location: 'lf_store',
      vendor: 'Tools Ltd',
    });

    // On a vehicle it is where the vehicle is.
    const serial = await machine();
    await app.db.vehicle.update({
      where: { serial },
      data: { location: { connect: { code: 'lf_store' } } },
    });
    await req('POST', `/api/items/${id}/assign`, editor, { vehicle: serial });
    const one = await req('GET', `/api/items/${id}`, viewer);
    expect(one.json().vehicle.serial).toBe(serial);
    expect(one.json().at).toBe('lf_store');
  });

  it('refuses an unknown place', async () => {
    const res = await req('POST', '/api/items', editor, {
      kind: 'bucket',
      name: 'B',
      location: 'nowhere',
    });
    expect(res.statusCode).toBe(400);
  });

  it('adds, edits, deletes and restores repairs; viewers only read', async () => {
    const item = (
      await req('POST', '/api/items', editor, { kind: 'bucket', name: 'Bucket LF' })
    ).json();
    const body = { date: isoDay(-2), description: 'Teeth replaced', doneBy: 'Workshop', cost: 900 };
    expect((await req('POST', `/api/items/${item.id}/repairs`, viewer, body)).statusCode).toBe(403);
    const added = await req('POST', `/api/items/${item.id}/repairs`, editor, body);
    expect(added.statusCode).toBe(201);
    const rid = added.json().id as string;
    const edited = await req('PUT', `/api/items/${item.id}/repairs/${rid}`, editor, {
      ...body,
      cost: 950,
    });
    expect(edited.json().cost).toBe(950);
    let one = await req('GET', `/api/items/${item.id}`, viewer);
    expect(one.json().repairs).toHaveLength(1);
    expect(one.json().repairs[0]).toMatchObject({
      description: 'Teeth replaced',
      cost: 950,
      attachments: [],
    });

    await req('POST', `/api/items/${item.id}/repairs/${rid}/delete`, editor);
    one = await req('GET', `/api/items/${item.id}`, viewer);
    expect(one.json().repairs).toHaveLength(0);
    await req('POST', `/api/items/${item.id}/repairs/${rid}/restore`, editor);
    one = await req('GET', `/api/items/${item.id}`, viewer);
    expect(one.json().repairs).toHaveLength(1);
  });
});
