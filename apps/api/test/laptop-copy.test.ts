import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import type { LaptopComparison, LaptopCopyState } from '@fleet-hub/shared';
import { decryptStartCode, encryptStartCode } from '@fleet-hub/shared/crypto';
import { loadTables, TABLES_KEPT, TABLES_MOVED, type Tables } from '../src/lib/laptop-file';
import { createUser, login, makeApp, ORIGIN, PASSWORD } from './helpers';

type App = Awaited<ReturnType<typeof makeApp>>;
// Both installs use the one test database: the laptop's data is copied out, the database is
// changed to stand for the server's, and applying the copy has to bring the first state back.
let laptop: App;
let server: App;
let tmp: string;
let timer: NodeJS.Timeout;
let owner: string;
let otherAdmin: string;
let editor: string;
let asked: string[][] = [];
let answer = 'ok 2026-12-29-130000_snapshot_before-laptop';

const laptopKey = randomBytes(32).toString('base64');
const serverKey = randomBytes(32).toString('base64');
const CODES = 'transfer-words';
const FILE = `2026/12/${'ab'.repeat(16)}.pdf`;
const THUMB = `2026/12/${'ab'.repeat(16)}.thumb.webp`;
const laptopUploads = () => path.join(tmp, 'laptop-uploads');
const serverUploads = () => path.join(tmp, 'server-uploads');

const call = (
  app: App,
  method: 'GET' | 'POST' | 'DELETE',
  url: string,
  cookie: string,
  payload?: object,
) => app.inject({ method, url, headers: { cookie, origin: ORIGIN }, payload });
const send = (cookie: string, body: Buffer, offset: number, size: number) =>
  server.inject({
    method: 'PUT',
    url: `/api/laptop-copy/upload?offset=${offset}&size=${size}`,
    headers: { cookie, origin: ORIGIN, 'content-type': 'application/octet-stream' },
    payload: body,
  });
const state = async (app = server, cookie = owner) =>
  (await call(app, 'GET', '/api/laptop-copy', cookie)).json<LaptopCopyState>();
/** Ids and rows in a fixed order, leaving out the start codes, which are locked afresh. */
const plain = (t: Tables) =>
  Object.fromEntries(
    Object.entries(t).map(([k, rows]) => [
      k,
      rows.map((r) => JSON.stringify({ ...r, startCodeEnc: undefined })).sort(),
    ]),
  );

let copy: Buffer;
let before: Tables;
let typeId: string;
let ghostEmail: string;

beforeAll(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), 'fh-laptop-'));
  const bridge = path.join(tmp, 'bridge');
  await mkdir(bridge);
  laptop = await makeApp(undefined, {}, { FLEET_CODE_KEY: laptopKey, UPLOAD_DIR: laptopUploads() });
  server = await makeApp(
    undefined,
    {},
    {
      FLEET_CODE_KEY: serverKey,
      UPLOAD_DIR: serverUploads(),
      BACKUP_BRIDGE_DIR: bridge,
      DATA_OWNERS: 'mover@fleethub.test',
    },
  );
  const db = server.db;
  await db.user.deleteMany({ where: { email: 'mover@fleethub.test' } });
  const made = await createUser(server, 'ADMIN');
  await db.user.update({ where: { email: made }, data: { email: 'mover@fleethub.test' } });
  owner = await login(server, 'mover@fleethub.test');
  otherAdmin = await login(server, await createUser(server, 'ADMIN'));
  editor = await login(server, await createUser(server, 'EDITOR'));
  ghostEmail = await createUser(server, 'EDITOR');
  const ghost = await db.user.findUniqueOrThrow({ where: { email: ghostEmail } });

  // Codes left by other tests are locked with a key these two installs don't have.
  await db.vehicle.updateMany({ data: { startCodeEnc: null, hasStartCode: false } });
  const type = await db.vehicleType.create({
    data: {
      code: 'lc_digger',
      nameEn: 'Copy digger',
      nameHe: 'מחפר העתקה',
      category: 'EQUIPMENT',
      usageUnit: 'HOURS',
    },
  });
  typeId = type.id;
  await db.vehicle.create({
    data: {
      serial: 'LC-1',
      typeId,
      make: 'Test',
      model: 'One',
      engineHours: 100,
      purchasePrice: '1234.50',
      hasStartCode: true,
      startCodeEnc: encryptStartCode('4321', laptopKey),
      services: {
        create: [
          { date: new Date('2026-11-02'), description: 'טיפול 500', createdById: ghost.id },
          { date: new Date('2026-11-20'), description: 'Only on the laptop', cost: '99.90' },
        ],
      },
      events: {
        create: { type: 'VEHICLE_CREATED', occurredAt: new Date(), userId: ghost.id },
      },
    },
  });
  await db.vehicle.create({ data: { serial: 'LC-2', typeId, make: 'Test', model: 'Two' } });
  // Saved the way a Windows install did.
  await db.attachment.create({
    data: {
      ownerType: 'Vehicle',
      ownerId: 'x',
      fileName: 'a.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 9,
      storagePath: FILE.replaceAll('/', '\\'),
      thumbPath: THUMB.replaceAll('/', '\\'),
      uploadedById: ghost.id,
    },
  });
  await mkdir(path.join(laptopUploads(), '2026/12'), { recursive: true });
  await writeFile(path.join(laptopUploads(), FILE), '%PDF-test');

  timer = setInterval(() => {
    void (async () => {
      for (const f of await readdir(bridge))
        if (f.endsWith('.req')) {
          const id = path.join(bridge, f.slice(0, -4));
          asked.push((await readFile(`${id}.req`, 'utf8')).trim().split('\n'));
          await rm(`${id}.req`);
          await writeFile(`${id}.tmp`, answer);
          await rename(`${id}.tmp`, `${id}.done`);
        }
    })().catch(() => {});
  }, 50);
});
beforeEach(() => {
  asked = [];
});
afterAll(async () => {
  clearInterval(timer);
  await server.db.importRun.deleteMany({ where: { fileName: 'f', sheet: 's' } });
  await server.db.attachment.deleteMany({ where: { fileName: 'a.pdf' } });
  await server.db.vehicle.deleteMany({ where: { serial: { startsWith: 'LC-' } } });
  await server.db.vehicleType.deleteMany({ where: { code: 'lc_digger' } });
  await server.db.location.deleteMany({ where: { code: 'lc_loc' } });
  await laptop.close();
  await server.close();
  await rm(tmp, { recursive: true, force: true });
});

it('knows every table: each one either moves or stays', () => {
  expect([...TABLES_MOVED, ...TABLES_KEPT].sort()).toEqual(Object.keys(Prisma.ModelName).sort());
});

describe('saving the copy on the laptop', () => {
  it('is for admins, and only on an install without the server backups', async () => {
    expect((await call(laptop, 'POST', '/api/laptop-copy/export', editor, {})).statusCode).toBe(
      403,
    );
    expect((await call(server, 'POST', '/api/laptop-copy/export', owner, {})).statusCode).toBe(404);
    expect(await state(laptop)).toMatchObject({ mode: 'export', startCodes: 1 });
  });

  it('needs a password when there are start codes, and never holds one in the clear', async () => {
    const none = await call(laptop, 'POST', '/api/laptop-copy/export', owner, {});
    expect(none.statusCode).toBe(400);
    expect(none.json().issues).toEqual([{ path: 'codesPassword', code: 'required' }]);

    const res = await call(laptop, 'POST', '/api/laptop-copy/export', owner, {
      codesPassword: CODES,
    });
    expect(res.statusCode).toBe(200);
    copy = res.rawPayload;
    expect(copy.length).toBe(Number(res.headers['content-length']));
    before = await loadTables(server.db);
    for (const a of before.Attachment)
      for (const k of ['storagePath', 'thumbPath'])
        if (typeof a[k] === 'string') a[k] = a[k].replaceAll('\\', '/');
  });
});

describe('on the server', () => {
  let shown: LaptopComparison;

  beforeAll(async () => {
    const db = server.db;
    // Now the database plays the server: other hours, one service short, one vehicle apart.
    const one = await db.vehicle.update({ where: { serial: 'LC-1' }, data: { engineHours: 150 } });
    await db.serviceRecord.deleteMany({ where: { description: 'Only on the laptop' } });
    await db.note.create({ data: { vehicleId: one.id, body: 'Only on the server' } });
    await db.vehicle.delete({ where: { serial: 'LC-2' } });
    await db.vehicle.create({ data: { serial: 'LC-3', typeId, make: 'Test', model: 'Three' } });
    await db.attachment.deleteMany({ where: { fileName: 'a.pdf' } });
    // Someone the server doesn't know.
    await db.event.updateMany({ where: { user: { email: ghostEmail } }, data: { userId: null } });
    await db.user.delete({ where: { email: ghostEmail } });
  });

  it('refuses anything that is not a whole copy', async () => {
    expect((await send(editor, Buffer.from('x'), 0, 1)).statusCode).toBe(403);
    const junk = randomBytes(200);
    expect((await send(owner, junk, 0, junk.length)).json().error).toBe('not_a_copy');
    const damaged = Buffer.from(copy);
    damaged[damaged.length - 40]! ^= 1;
    expect((await send(owner, damaged, 0, damaged.length)).json().error).toBe('copy_damaged');
    expect((await send(owner, copy.subarray(10), 10, copy.length)).statusCode).toBe(409);
    expect((await state()).comparison).toBeNull();
  });

  it('takes the copy in parts and changes nothing yet', async () => {
    const mine = plain(await loadTables(server.db));
    const half = Math.floor(copy.length / 2);
    const first = await send(owner, copy.subarray(0, half), 0, copy.length);
    expect(first.json()).toEqual({ done: false });
    const last = await send(owner, copy.subarray(half), half, copy.length);
    expect(last.json()).toEqual({ done: true });
    expect(plain(await loadTables(server.db))).toEqual(mine);
  });

  it('shows what differs, vehicle by vehicle', async () => {
    const res = await call(server, 'GET', '/api/laptop-copy', owner);
    expect(res.body).not.toContain('4321');
    expect(res.body).not.toContain('startCodeEnc');
    shown = res.json<LaptopCopyState>().comparison!;
    expect(shown).toMatchObject({
      exportedBy: 'Test ADMIN',
      files: 1,
      missingFiles: expect.any(Number),
      startCodes: 1,
    });
    expect(shown.missingFiles).toBeGreaterThanOrEqual(1);
    const by = (serial: string) => shown.vehicles.find((v) => v.serial === serial);
    expect(by('LC-1')).toMatchObject({
      on: 'both',
      fields: [{ key: 'engineHours', server: 150, laptop: 100 }],
    });
    expect(by('LC-1')!.records).toHaveLength(2);
    expect(by('LC-1')!.records).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ on: 'server', kind: 'notes', text: 'Only on the server' }),
        {
          on: 'laptop',
          clash: false,
          kind: 'service',
          date: '2026-11-20',
          text: 'Only on the laptop',
        },
      ]),
    );
    expect(by('LC-2')!.on).toBe('laptop');
    expect(by('LC-3')!.on).toBe('server');
  });

  it("changes nothing without a data owner's password, the codes password and a snapshot", async () => {
    const mine = plain(await loadTables(server.db));
    const apply = (cookie: string, extra: object) =>
      call(server, 'POST', '/api/laptop-copy/apply', cookie, {
        how: 'laptop',
        password: PASSWORD,
        codesPassword: CODES,
        copyId: shown.copyId,
        ...extra,
      });
    expect((await apply(otherAdmin, {})).json().error).toBe('owner_only');
    expect((await apply(owner, { password: 'nope' })).json().issues[0].path).toBe('password');
    expect((await apply(owner, { codesPassword: 'not-the-words' })).json().issues).toEqual([
      { path: 'codesPassword', code: 'wrong' },
    ]);
    expect((await apply(owner, { copyId: 'another' })).json().error).toBe('copy_changed');
    expect(asked).toEqual([]);
    const ok = answer;
    answer = 'failed';
    expect((await apply(owner, {})).json().error).toBe('backup_failed');
    answer = ok;
    expect(plain(await loadTables(server.db))).toEqual(mine);
  });

  it("puts the laptop's data in place and keeps the server's accounts", async () => {
    const res = await call(server, 'POST', '/api/laptop-copy/apply', owner, {
      how: 'laptop',
      password: PASSWORD,
      codesPassword: CODES,
      copyId: shown.copyId,
    });
    expect(res.statusCode).toBe(200);
    expect(asked.map((a) => a.slice(0, 2))).toEqual([['snapshot', 'before-laptop']]);

    const ghost = await server.db.user.findUniqueOrThrow({ where: { email: ghostEmail } });
    expect(ghost).toMatchObject({ active: false, role: 'VIEWER' });
    // Every row is back as it was, apart from who that person is on this server.
    const old = before.Event.find(
      (e) =>
        e.vehicleId &&
        e.userId &&
        String(e.type) === 'VEHICLE_CREATED' &&
        before.Vehicle.some((v) => v.id === e.vehicleId && v.serial === 'LC-1'),
    )!.userId as string;
    const want = JSON.parse(JSON.stringify(plain(before)).replaceAll(old, ghost.id)) as ReturnType<
      typeof plain
    >;
    for (const rows of Object.values(want)) rows.sort();
    expect(plain(await loadTables(server.db))).toEqual(want);

    const one = await server.db.vehicle.findUniqueOrThrow({ where: { serial: 'LC-1' } });
    expect(decryptStartCode(one.startCodeEnc!, serverKey)).toBe('4321');
    expect(await readFile(path.join(serverUploads(), FILE), 'utf8')).toBe('%PDF-test');
    // Still signed in, and the copy is gone.
    expect((await state()).comparison).toBeNull();
  });

  it('merges: the laptop as it is, plus what only the server has', async () => {
    const db = server.db;
    // The database again stands for a server filled on its own, with ids of its own.
    const one = await db.vehicle.findUniqueOrThrow({ where: { serial: 'LC-1' } });
    await db.vehicle.deleteMany({ where: { serial: { in: ['LC-1', 'LC-2'] } } });
    const site = await db.location.create({
      data: { code: 'lc_loc', nameEn: 'אתר מיזוג', nameHe: 'אתר מיזוג' },
    });
    const run = await db.importRun.create({
      data: { target: 'service', fileName: 'f', sheet: 's', created: 1, updated: 0, skipped: 0 },
    });
    const base = { typeId: one.typeId, make: 'Test', model: 'Server' };
    const mine = await db.vehicle.create({
      data: {
        ...base,
        serial: 'lc-1',
        engineHours: 150,
        operatorName: 'Dana',
        locationId: site.id,
        services: {
          create: [
            // The laptop has these two: once exactly, once with the day read as the month.
            { date: new Date('2026-11-02'), description: 'טיפול 500 — כ"ע 1' },
            { date: new Date('2026-02-11'), description: 'טיפול 500' },
            { date: new Date('2026-10-01'), description: 'Only the server knows' },
          ],
        },
        malfunctions: {
          create: {
            reportedAt: new Date('2026-12-01'),
            severity: 'CRITICAL',
            description: 'Broken',
          },
        },
        usageReadings: { create: { at: new Date(), engineHours: 150, source: 'form' } },
      },
      include: { services: true },
    });
    const kept = mine.services.find((s) => s.description === 'Only the server knows')!;
    for (const s of mine.services)
      await db.event.create({
        data: {
          type: 'SERVICE',
          vehicleId: mine.id,
          occurredAt: s.date,
          sourceType: 'ServiceRecord',
          sourceId: s.id,
          importRunId: run.id,
        },
      });
    await db.vehicle.create({
      data: {
        ...base,
        serial: 'LC-9',
        events: { create: { type: 'VEHICLE_CREATED', occurredAt: new Date() } },
      },
    });
    await db.item.create({
      data: { kind: 'bucket', name: 'LC merge bucket', currentVehicleId: mine.id },
    });

    await send(owner, copy, 0, copy.length);
    const shownNow = (await state()).comparison!;
    const seen = shownNow.vehicles.find((v) => v.serial.toUpperCase() === 'LC-1')!;
    expect(
      seen.records
        .filter((r) => r.clash)
        .map((r) => r.date)
        .sort(),
    ).toEqual(['2026-02-11', '2026-11-02']);
    const res = await call(server, 'POST', '/api/laptop-copy/apply', owner, {
      how: 'merge',
      password: PASSWORD,
      codesPassword: CODES,
      copyId: shownNow.copyId,
    });
    expect(res.statusCode).toBe(200);
    expect(asked.map((a) => a.slice(0, 2))).toEqual([['snapshot', 'before-merge']]);
    expect(shownNow.merge).toMatchObject({ vehicles: 1, items: 1, keptRecords: 2 });

    const merged = await db.vehicle.findUniqueOrThrow({
      where: { serial: 'LC-1' },
      include: { services: true, malfunctions: true, location: true, usageReadings: true },
    });
    // The laptop's own values stay; blanks are filled; its two services and one more.
    expect(merged).toMatchObject({ id: one.id, model: 'One', engineHours: 100 });
    expect(merged).toMatchObject({ operatorName: 'Dana', location: { nameHe: 'אתר מיזוג' } });
    expect(merged.services.map((s) => s.description).sort()).toEqual(
      ['Only on the laptop', 'Only the server knows', 'טיפול 500'].sort(),
    );
    expect(merged.malfunctions).toHaveLength(1);
    expect(merged.status).toBe('RED');
    expect(merged.usageReadings).toEqual([]); // it says 150, the laptop 100
    const events = await db.event.findMany({ where: { vehicleId: one.id, type: 'SERVICE' } });
    expect(events).toEqual([expect.objectContaining({ sourceId: kept.id, importRunId: run.id })]);
    expect(await db.vehicle.count({ where: { serial: { in: ['LC-2', 'LC-9'] } } })).toBe(2);
    const bucket = await db.item.findFirstOrThrow({ where: { name: 'LC merge bucket' } });
    expect(bucket.currentVehicleId).toBe(one.id);
    // Every laptop row is still there.
    for (const t of TABLES_MOVED) {
      const ids = new Set((await loadTables(db))[t].map((r) => r.id));
      expect(before[t].filter((r) => r.id && !ids.has(r.id))).toEqual([]);
    }

    // Merging the same copy again adds nothing.
    await send(owner, copy, 0, copy.length);
    const again = (await state()).comparison!;
    const total = await db.serviceRecord.count();
    await call(server, 'POST', '/api/laptop-copy/apply', owner, {
      how: 'merge',
      password: PASSWORD,
      codesPassword: CODES,
      copyId: again.copyId,
    });
    expect(await db.serviceRecord.count()).toBe(total);
    await db.item.deleteMany({ where: { name: 'LC merge bucket' } });
  });

  it('drops the copy when the server data is kept', async () => {
    await send(owner, copy, 0, copy.length);
    expect((await call(server, 'DELETE', '/api/laptop-copy', otherAdmin)).statusCode).toBe(403);
    expect((await call(server, 'DELETE', '/api/laptop-copy', owner)).statusCode).toBe(204);
    expect((await state()).comparison).toBeNull();
  });
});
