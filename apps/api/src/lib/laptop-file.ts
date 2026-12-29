import { createReadStream } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { createHash, randomBytes, scrypt } from 'node:crypto';
import { promisify } from 'node:util';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { Prisma, PrismaClient } from '@prisma/client';
import { decryptStartCode, encryptStartCode } from '@fleet-hub/shared/crypto';
import { HttpError } from './http';
import { resolveStored } from './uploads';

/**
 * The tables that make up the fleet's data, each after the ones it points at. Moving a copy
 * replaces all of these; TABLES_KEPT stay as they are on the server.
 */
export const TABLES_MOVED = [
  'Department',
  'Location',
  'VehicleType',
  'FluidType',
  'FuelType',
  'ReceiptCategory',
  'Supplier',
  'Vehicle',
  'ImportRun',
  'Event',
  'WorkCard',
  'ServiceRecord',
  'Malfunction',
  'MalfunctionProgress',
  'WiggleTest',
  'FluidAddition',
  'FuelEntry',
  'TelematicsDevice',
  'FuelLevel',
  'FuelLevelReading',
  'Movement',
  'Item',
  'Transport',
  'Inspection',
  'Note',
  'Attachment',
  'ItemRepair',
  'ItemAssignment',
  'VehicleDoc',
  'UsageReading',
  'Document',
  'DocumentVehicle',
  'Quote',
  'QuoteLine',
  'QuoteVehicle',
  'AppSetting',
] as const;
/** Accounts, sign-ins, personal settings and the audit log belong to the server. */
export const TABLES_KEPT = [
  'User',
  'Session',
  'PasswordResetToken',
  'UserPreference',
  'SavedView',
  'ImportMapping',
  'AuditLog',
] as const;

export type Row = Record<string, unknown>;
export type Tables = Record<(typeof TABLES_MOVED)[number], Row[]>;
type Db = PrismaClient | Prisma.TransactionClient;

/** Every row as the database writes it in JSON, so it goes back in exactly as it was. */
export async function loadTables(db: Db): Promise<Tables> {
  const out = {} as Tables;
  for (const t of TABLES_MOVED) {
    const rows = await db.$queryRawUnsafe<{ r: Row }[]>(`SELECT to_jsonb(t) AS r FROM "${t}" t`);
    out[t] = rows.map((x) => x.r);
  }
  return out;
}

/** The newest database change this install has. */
export async function schemaVersion(db: Db): Promise<string> {
  const rows = await db.$queryRaw<{ v: string }[]>`
    SELECT migration_name AS v FROM "_prisma_migrations"
    WHERE finished_at IS NOT NULL ORDER BY migration_name DESC LIMIT 1`;
  return rows[0]?.v ?? '';
}

export interface LaptopHeader {
  format: 1;
  id: string;
  schema: string;
  exportedAt: string;
  exportedBy: string;
  /** Set when start codes are inside, locked with a key made from this and the typed password. */
  codesSalt: string | null;
  users: { id: string; email: string; name: string }[];
  tables: Tables;
  files: { path: string; size: number }[];
  missingFiles: number;
}

// The file: magic, the header's length, the header (gzipped JSON), the uploads one after the
// other, then a SHA-256 of all of it.
const MAGIC = Buffer.from('FLEETHUB-COPY-1\n');
const PREFIX = MAGIC.length + 8;
const HASH = 32;
const MAX_HEADER = 1024 * 1024 * 1024;
const STORED = /^\d{4}\/\d{2}\/[0-9a-f]{32}(\.thumb)?\.[a-z]{2,5}$/;

const codesKey = async (password: string, salt: string) =>
  (
    (await promisify<string, Buffer, number, Buffer>(scrypt)(
      password,
      Buffer.from(salt, 'base64'),
      32,
    )) as Buffer
  ).toString('base64');

/** Re-locks every start code from one key to another. */
function relock(vehicles: Row[], from: string, to: string) {
  for (const v of vehicles)
    if (typeof v.startCodeEnc === 'string')
      v.startCodeEnc = encryptStartCode(decryptStartCode(v.startCodeEnc, from), to);
}

/** Collects everything first, so a problem is an error answer and not half a file. */
export async function buildCopy(
  db: PrismaClient,
  opts: { uploadDir: string; codeKey: string; by: string; codesPassword?: string },
) {
  const { tables, users, schema } = await db.$transaction(
    async (tx) => ({
      tables: await loadTables(tx),
      users: await tx.user.findMany({ select: { id: true, email: true, name: true } }),
      schema: await schemaVersion(tx),
    }),
    { isolationLevel: 'RepeatableRead', timeout: 60_000 },
  );

  let codesSalt: string | null = null;
  if (tables.Vehicle.some((v) => v.startCodeEnc)) {
    if (!opts.codesPassword)
      throw Object.assign(new HttpError(400, 'validation_failed'), {
        issues: [{ path: 'codesPassword', code: 'required' }],
      });
    codesSalt = randomBytes(16).toString('base64');
    relock(tables.Vehicle, opts.codeKey, await codesKey(opts.codesPassword, codesSalt));
  }

  const files: LaptopHeader['files'] = [];
  let missingFiles = 0;
  for (const a of tables.Attachment)
    for (const key of ['storagePath', 'thumbPath'] as const) {
      if (typeof a[key] !== 'string') continue;
      // Windows installs up to 2026-12 saved these with backslashes.
      const rel = a[key].replaceAll('\\', '/');
      a[key] = rel;
      // Every upload is stored under such a name; anything else was never a file of ours.
      const size = STORED.test(rel)
        ? await stat(resolveStored(opts.uploadDir, rel)).then(
            (s) => s.size,
            () => null,
          )
        : null;
      if (size === null) missingFiles++;
      else files.push({ path: rel, size });
    }

  const header: LaptopHeader = {
    format: 1,
    id: randomBytes(12).toString('hex'),
    schema,
    exportedAt: new Date().toISOString(),
    exportedBy: opts.by,
    codesSalt,
    users,
    tables,
    files,
    missingFiles,
  };
  const packed = gzipSync(JSON.stringify(header));
  const length = Buffer.alloc(8);
  length.writeBigUInt64BE(BigInt(packed.length));
  const size = PREFIX + packed.length + files.reduce((n, f) => n + f.size, 0) + HASH;

  async function* body() {
    const hash = createHash('sha256');
    for (const b of [MAGIC, length, packed]) {
      hash.update(b);
      yield b;
    }
    for (const f of files) {
      let sent = 0;
      for await (const chunk of createReadStream(resolveStored(opts.uploadDir, f.path))) {
        const b = chunk as Buffer;
        sent += b.length;
        hash.update(b);
        yield b;
      }
      if (sent !== f.size) throw new Error(`${f.path} changed while it was being copied`);
    }
    yield hash.digest();
  }
  return { size, body, header };
}

/** Reads the header of a copy; `check` also reads all of it and compares its hash. */
export async function readCopy(
  file: string,
  check: boolean,
): Promise<{ header: LaptopHeader; filesAt: number }> {
  const bad = () => new HttpError(400, 'not_a_copy');
  const fh = await open(file, 'r');
  try {
    const { size } = await fh.stat();
    const start = Buffer.alloc(PREFIX);
    if (size < PREFIX + HASH) throw bad();
    await fh.read(start, 0, PREFIX, 0);
    if (!start.subarray(0, MAGIC.length).equals(MAGIC)) throw bad();
    const length = Number(start.readBigUInt64BE(MAGIC.length));
    if (length > MAX_HEADER || PREFIX + length + HASH > size) throw bad();
    if (check) {
      const hash = createHash('sha256');
      for await (const chunk of createReadStream(file, { end: size - HASH - 1 }))
        hash.update(chunk as Buffer);
      const want = Buffer.alloc(HASH);
      await fh.read(want, 0, HASH, size - HASH);
      if (!hash.digest().equals(want)) throw new HttpError(400, 'copy_damaged');
    }
    const packed = Buffer.alloc(length);
    await fh.read(packed, 0, length, PREFIX);
    let header: LaptopHeader;
    try {
      header = JSON.parse(
        gunzipSync(packed, { maxOutputLength: MAX_HEADER }).toString('utf8'),
      ) as LaptopHeader;
    } catch {
      throw bad();
    }
    const filesAt = PREFIX + length;
    const total = header.files?.reduce((n, f) => n + f.size, 0);
    if (
      header.format !== 1 ||
      TABLES_MOVED.some((t) => !Array.isArray(header.tables?.[t])) ||
      filesAt + total + HASH !== size ||
      header.files.some((f) => !STORED.test(f.path))
    )
      throw bad();
    return { header, filesAt };
  } finally {
    await fh.close();
  }
}

/** Locks the copy's start codes with this server's key. A wrong password changes nothing. */
export async function takeStartCodes(
  header: LaptopHeader,
  codeKey: string,
  password: string | undefined,
) {
  if (!header.codesSalt) return;
  const wrong = (code: string) =>
    Object.assign(new HttpError(400, 'validation_failed'), {
      issues: [{ path: 'codesPassword', code }],
    });
  if (!password) throw wrong('required');
  const key = await codesKey(password, header.codesSalt);
  try {
    relock(header.tables.Vehicle, key, codeKey);
  } catch {
    throw wrong('wrong');
  }
}
