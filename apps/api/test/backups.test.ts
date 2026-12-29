import { mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { guessMapping } from '@fleet-hub/shared';
import { createUser, login, makeApp, ORIGIN, PASSWORD } from './helpers';

let app: Awaited<ReturnType<typeof makeApp>>;
let bridge: string;
let timer: NodeJS.Timeout;
let owner: string;
let ownerId: string;
let otherAdmin: string;
let editor: string;

const NAME = '2026-12-29-120000_nightly_daily';
const UNDO = '2026-12-29-130000_snapshot_before-restore';
/** What the stand-in backup container was asked, and how it should answer. */
let asked: string[][] = [];
let answer: (action: string) => string = () => `ok ${UNDO}`;

const req = (method: 'GET' | 'POST', url: string, cookie: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie, origin: ORIGIN }, payload });

const HEADERS = ['Serial', 'Type', 'Make', 'Model'];
const importOne = (serial: string, cookie: string, password?: string) =>
  req('POST', '/api/import/vehicles/commit', cookie, {
    fileName: 'f.xlsx',
    sheet: 'S',
    headers: HEADERS,
    mapping: guessMapping('vehicles', HEADERS),
    rows: [[serial, 'Backup digger', 'Test', 'X']],
    password,
  });
const exists = async (serial: string) =>
  (await app.db.vehicle.findUnique({ where: { serial } })) !== null;

beforeAll(async () => {
  bridge = await mkdtemp(path.join(tmpdir(), 'fh-bridge-'));
  await writeFile(
    path.join(bridge, 'backups.json'),
    JSON.stringify([
      {
        name: NAME,
        at: '2026-12-29T10:00:00Z',
        kind: 'nightly',
        reason: 'daily',
        by: null,
        files: 0,
      },
    ]),
  );
  // Needed before the app reads its settings, so the emails are made up front.
  const owners = 'Owner@fleethub.test, second@fleethub.test';
  app = await makeApp(undefined, {}, { BACKUP_BRIDGE_DIR: bridge, DATA_OWNERS: owners });
  const made = await createUser(app, 'ADMIN');
  await app.db.user.deleteMany({ where: { email: 'owner@fleethub.test' } });
  ownerId = (
    await app.db.user.update({ where: { email: made }, data: { email: 'owner@fleethub.test' } })
  ).id;
  owner = await login(app, 'owner@fleethub.test');
  otherAdmin = await login(app, await createUser(app, 'ADMIN'));
  editor = await login(app, await createUser(app, 'EDITOR'));
  await app.db.vehicleType.create({
    data: {
      code: 'bk_digger',
      nameEn: 'Backup digger',
      nameHe: 'מחפר גיבוי',
      category: 'EQUIPMENT',
      usageUnit: 'HOURS',
    },
  });
  timer = setInterval(() => {
    void (async () => {
      for (const f of await readdir(bridge))
        if (f.endsWith('.req')) {
          const id = path.join(bridge, f.slice(0, -4));
          const lines = (await readFile(`${id}.req`, 'utf8')).trim().split('\n');
          await rm(`${id}.req`);
          asked.push(lines);
          await writeFile(`${id}.tmp`, answer(lines[0]!));
          await rename(`${id}.tmp`, `${id}.done`);
        }
    })().catch(() => {});
  }, 50);
});
beforeEach(() => {
  asked = [];
  answer = () => `ok ${UNDO}`;
});
afterAll(async () => {
  clearInterval(timer);
  await app.db.importRun.deleteMany();
  await app.db.vehicle.deleteMany({ where: { serial: { startsWith: 'BK-' } } }).catch(() => {});
  await app.close();
  await rm(bridge, { recursive: true, force: true });
});

describe('importing on the server', () => {
  it('goes straight in while the fleet is empty, and asks once it has data', async () => {
    const empty = (await app.db.vehicle.count()) === 0 && (await app.db.item.count()) === 0;
    if (empty) {
      expect((await importOne('BK-1', otherAdmin)).statusCode).toBe(200);
      expect(asked).toEqual([]);
    } else {
      await importOne('BK-1', owner, PASSWORD);
      asked = [];
    }
    const status = await req('GET', '/api/backups', owner);
    expect(status.json()).toMatchObject({
      enabled: true,
      canApprove: true,
      importNeedsPassword: true,
    });

    const none = await importOne('BK-2', owner);
    expect(none.statusCode).toBe(400);
    expect(none.json().issues).toEqual([{ path: 'password', code: 'required' }]);
    const wrong = await importOne('BK-2', owner, 'nope');
    expect(wrong.json().issues).toEqual([{ path: 'password', code: 'wrong' }]);
    expect(asked).toEqual([]);
    expect(await exists('BK-2')).toBe(false);
  });

  it('refuses an admin who is not a data owner, even with their password', async () => {
    const res = await importOne('BK-3', otherAdmin, PASSWORD);
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toBe('owner_only');
    expect(await exists('BK-3')).toBe(false);
  });

  it('snapshots first, and changes nothing when that fails', async () => {
    answer = () => 'failed';
    const res = await importOne('BK-4', owner, PASSWORD);
    expect(res.statusCode).toBe(503);
    expect(res.json().error).toBe('backup_failed');
    expect(await exists('BK-4')).toBe(false);

    answer = () => `ok ${UNDO}`;
    asked = [];
    expect((await importOne('BK-4', owner, PASSWORD)).statusCode).toBe(200);
    expect(asked).toEqual([['snapshot', 'before-import', '"Test ADMIN"']]);
    expect(await exists('BK-4')).toBe(true);
  });
});

describe('rolling back', () => {
  const url = `/api/backups/${NAME}/restore`;

  it('needs an owner, the password and a backup that exists', async () => {
    expect((await req('GET', '/api/backups', editor)).statusCode).toBe(403);
    expect((await req('POST', url, otherAdmin, { password: PASSWORD })).statusCode).toBe(403);
    expect((await req('POST', url, owner, { password: 'nope' })).statusCode).toBe(400);
    const gone = `/api/backups/2020-01-01-000000_nightly_daily/restore`;
    expect((await req('POST', gone, owner, { password: PASSWORD })).statusCode).toBe(404);
    const sneaky = `/api/backups/${encodeURIComponent('../x')}/restore`;
    expect((await req('POST', sneaky, owner, { password: PASSWORD })).statusCode).toBe(400);
    expect(asked).toEqual([]);
  });

  it('restores, logs who did it, and refuses writes meanwhile', async () => {
    answer = (action) => (action === 'restore' ? `ok ${UNDO}` : 'failed');
    const running = req('POST', url, owner, { password: PASSWORD });
    // Wait for the request to reach the container, then try to save something.
    while (!asked.length) await new Promise((r) => setTimeout(r, 10));
    const during = await req('POST', '/api/backups', owner, {});
    expect(during.statusCode).toBe(503);
    expect(during.json().error).toBe('restoring');

    const res = await running;
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, undo: UNDO });
    expect(asked).toEqual([['restore', NAME, '"Test ADMIN"']]);
    const log = await app.db.auditLog.findFirst({ where: { action: 'backup.restore' } });
    expect(log).toMatchObject({ userId: ownerId, targetId: NAME });
    // Writes work again.
    expect((await req('POST', '/api/backups', owner, {})).statusCode).toBe(503); // answered 'failed'
    answer = () => `ok ${NAME}`;
    expect((await req('POST', '/api/backups', owner, {})).statusCode).toBe(201);
  });

  it("keeps other admins from resetting a data owner's password", async () => {
    const link = `/api/users/${ownerId}/reset-link`;
    const res = await req('POST', link, otherAdmin, {});
    expect(res.statusCode).toBe(403);
    expect((await req('POST', link, owner, {})).statusCode).toBe(200);
  });
});

it('changes nothing where there is no backup container (the laptop)', async () => {
  const laptop = await makeApp();
  try {
    const admin = await login(laptop, await createUser(laptop, 'ADMIN'));
    const get = { method: 'GET' as const, url: '/api/backups', headers: { cookie: admin } };
    expect((await laptop.inject(get)).json()).toMatchObject({
      enabled: false,
      importNeedsPassword: false,
      items: [],
    });
  } finally {
    await laptop.close();
  }
});
