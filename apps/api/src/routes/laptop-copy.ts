import path from 'node:path';
import { createReadStream, createWriteStream } from 'node:fs';
import { link, mkdir, open, rename, rm, stat, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { FastifyPluginAsync } from 'fastify';
import { hash } from '@node-rs/argon2';
import {
  LAPTOP_COPY_PART,
  laptopApplyBody,
  laptopExportBody,
  laptopPartQuery,
  type LaptopCopyState,
} from '@fleet-hub/shared';
import { APPROVAL_LIMIT } from '../lib/bulk-guard';
import { HttpError, parse } from '../lib/http';
import { compareCopies } from '../lib/laptop-compare';
import {
  buildCopy,
  loadTables,
  readCopy,
  schemaVersion,
  TABLES_MOVED,
  takeStartCodes,
  type Row,
  type Tables,
} from '../lib/laptop-file';
import { mergeCopies } from '../lib/laptop-merge';
import { refreshStatus } from '../lib/status';
import { newToken } from '../lib/tokens';
import { resolveStored } from '../lib/uploads';
import { requireRole } from '../plugins/auth';

/** Columns that name a user. */
const USER_KEYS = [
  'createdById',
  'updatedById',
  'approvedById',
  'uploadedById',
  'userId',
  'statusOverrideById',
];
const ROWS_AT_ONCE = 500;

/**
 * Moving the Windows laptop's data to the server (Sagi, 2026-12-29). The laptop saves everything
 * as one file; the server keeps that file apart from its own data, shows what differs, and only
 * swaps it in with a data owner's password and a snapshot first. The server's accounts stay.
 */
export const laptopCopyRoutes: FastifyPluginAsync<{
  codeKey: string;
  uploadDir: string;
  bridgeDir?: string;
}> = async (app, { codeKey, uploadDir, bridgeDir }) => {
  const admin = { preHandler: requireRole('ADMIN') };
  // Next to the backups' mailbox: on the data disk, and not itself copied into every backup.
  const dir = path.join(bridgeDir ?? '.', 'laptop');
  const partFile = path.join(dir, 'upload.part');
  const copyFile = path.join(dir, 'copy.fleethub');

  const onServer = () => {
    if (!app.bulk.enabled) throw new HttpError(404, 'not_found');
  };
  const staged = async () => {
    const there = await stat(copyFile).catch(() => null);
    return there ? readCopy(copyFile, false) : null;
  };

  app.addContentTypeParser(
    'application/octet-stream',
    { parseAs: 'buffer', bodyLimit: LAPTOP_COPY_PART + 1024 },
    (_req, body, done) => done(null, body),
  );

  app.get('/', admin, async (req): Promise<LaptopCopyState> => {
    const base = {
      canApprove: app.bulk.isOwner(req.user!.email),
      startCodes: 0,
      comparison: null,
    };
    if (!app.bulk.enabled)
      return {
        ...base,
        mode: 'export',
        startCodes: await app.db.vehicle.count({ where: { startCodeEnc: { not: null } } }),
      };
    const copy = await staged();
    if (!copy) return { ...base, mode: 'compare' };
    const { header } = copy;
    const mine = await loadTables(app.db);
    const { summary, clashes } = mergeCopies(mine, header.tables);
    const differences = compareCopies(mine, header.tables, clashes);
    return {
      ...base,
      mode: 'compare',
      comparison: {
        copyId: header.id,
        exportedAt: header.exportedAt,
        exportedBy: header.exportedBy,
        files: header.files.length,
        missingFiles: header.missingFiles,
        startCodes: header.tables.Vehicle.filter((v) => v.startCodeEnc).length,
        ...differences,
        merge: {
          ...summary,
          keptDetails: differences.vehicles
            .flatMap((v) => v.fields)
            .filter((f) => f.server !== null && f.laptop !== null).length,
        },
      },
    };
  });

  // On the laptop: everything as one file.
  app.post('/export', { ...admin, config: APPROVAL_LIMIT }, async (req, reply) => {
    if (app.bulk.enabled) throw new HttpError(404, 'not_found');
    const { codesPassword } = parse(laptopExportBody, req.body);
    const me = req.user!;
    const copy = await buildCopy(app.db, { uploadDir, codeKey, by: me.name, codesPassword });
    await app.db.auditLog.create({
      data: {
        userId: me.id,
        action: 'laptop.export',
        targetType: 'LaptopCopy',
        targetId: copy.header.id,
        meta: { files: copy.header.files.length, startCodes: !!copy.header.codesSalt },
        ip: req.ip,
      },
    });
    return reply
      .header('content-type', 'application/octet-stream')
      .header('content-length', copy.size)
      .header('cache-control', 'no-store')
      .send(Readable.from(copy.body()));
  });

  // On the server: the file comes in parts, in order. The last one checks all of it.
  app.put('/upload', admin, async (req) => {
    onServer();
    const { offset, size } = parse(laptopPartQuery, req.query);
    const part = req.body;
    if (!Buffer.isBuffer(part) || !part.length || offset + part.length > size)
      throw new HttpError(400, 'validation_failed');
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const have =
      offset === 0
        ? 0
        : await stat(partFile).then(
            (s) => s.size,
            () => 0,
          );
    if (have !== offset) throw new HttpError(409, 'out_of_order');
    const fh = await open(partFile, offset === 0 ? 'w' : 'a', 0o600);
    try {
      await fh.writeFile(part);
    } finally {
      await fh.close();
    }
    if (offset + part.length < size) return { done: false };
    try {
      const { header } = await readCopy(partFile, true);
      if (header.schema !== (await schemaVersion(app.db)))
        throw new HttpError(409, 'other_version');
      await rename(partFile, copyFile);
      await app.db.auditLog.create({
        data: {
          userId: req.user!.id,
          action: 'laptop.upload',
          targetType: 'LaptopCopy',
          targetId: header.id,
          ip: req.ip,
        },
      });
    } catch (err) {
      await rm(partFile, { force: true });
      throw err;
    }
    return { done: true };
  });

  // Keep the server's data: only the uploaded copy goes.
  app.delete('/', admin, async (req, reply) => {
    onServer();
    if (!app.bulk.isOwner(req.user!.email)) throw new HttpError(403, 'owner_only');
    const copy = await staged();
    if (copy) {
      await rm(copyFile, { force: true });
      await app.db.auditLog.create({
        data: {
          userId: req.user!.id,
          action: 'laptop.discard',
          targetType: 'LaptopCopy',
          targetId: copy.header.id,
          ip: req.ip,
        },
      });
    }
    return reply.status(204).send();
  });

  // Use the laptop's data instead of the server's, or with what only the server has added to it.
  app.post('/apply', { ...admin, config: APPROVAL_LIMIT }, async (req) => {
    onServer();
    const body = parse(laptopApplyBody, req.body);
    const me = req.user!;
    await app.bulk.approve(req, body.password);
    const copy = await staged();
    if (!copy || copy.header.id !== body.copyId) throw new HttpError(409, 'copy_changed');
    const { header, filesAt } = copy;
    if (header.schema !== (await schemaVersion(app.db))) throw new HttpError(409, 'other_version');
    await takeStartCodes(header, codeKey, body.codesPassword);

    const undo = await app.bulk.alone(async () => {
      const name = await app.bulk.snapshot(
        body.how === 'merge' ? 'before-merge' : 'before-laptop',
        me.name,
      );

      // Files first: until the rows name them they are only spare files.
      let at = filesAt;
      for (const f of header.files) {
        const to = resolveStored(uploadDir, f.path);
        const there = await stat(to).catch(() => null);
        if (!there) {
          await mkdir(path.dirname(to), { recursive: true });
          const tmp = `${to}.${randomUUID()}.tmp`;
          if (f.size)
            await pipeline(
              createReadStream(copyFile, { start: at, end: at + f.size - 1 }),
              createWriteStream(tmp, { flags: 'wx' }),
            );
          else await (await open(tmp, 'wx')).close();
          await link(tmp, to);
          await unlink(tmp);
        }
        at += f.size;
      }

      await app.db.$transaction(
        async (tx) => {
          // People are matched by email. Someone only the laptop knows is added turned off, so
          // their name stays on what they did and an admin decides whether they may sign in.
          const ids = new Map<unknown, string>();
          for (const u of header.users) {
            const email = u.email.trim().toLowerCase();
            const known =
              (await tx.user.findUnique({ where: { email }, select: { id: true } })) ??
              (await tx.user.create({
                data: {
                  email,
                  name: u.name,
                  role: 'VIEWER',
                  active: false,
                  passwordHash: await hash(newToken().token),
                },
                select: { id: true },
              }));
            ids.set(u.id, known.id);
          }
          const theirs = Object.fromEntries(
            TABLES_MOVED.map((t) => [
              t,
              header.tables[t].map((r): Row => {
                const row = { ...r };
                for (const key of USER_KEYS)
                  if (row[key]) row[key] = ids.get(row[key]) ?? (t === 'Quote' ? me.id : null);
                return row;
              }),
            ]),
          ) as Tables;
          const merged = body.how === 'merge' ? mergeCopies(await loadTables(tx), theirs) : null;
          const tables = merged?.tables ?? theirs;
          await tx.$executeRawUnsafe(
            `TRUNCATE ${[...TABLES_MOVED].map((t) => `"${t}"`).join(', ')}`,
          );
          for (const t of TABLES_MOVED) {
            const rows = tables[t];
            for (let i = 0; i < rows.length; i += ROWS_AT_ONCE)
              await tx.$executeRawUnsafe(
                `INSERT INTO "${t}" SELECT * FROM jsonb_populate_recordset(NULL::"${t}", $1::text::jsonb)`,
                JSON.stringify(rows.slice(i, i + ROWS_AT_ONCE)),
              );
          }
          for (const id of merged?.touched ?? []) await refreshStatus(tx, id, me.id);
          await tx.auditLog.create({
            data: {
              userId: me.id,
              action: merged ? 'laptop.merge' : 'laptop.apply',
              targetType: 'LaptopCopy',
              targetId: header.id,
              meta: { undo: name, exportedAt: header.exportedAt, ...merged?.summary },
              ip: req.ip,
            },
          });
        },
        { timeout: 80_000, maxWait: 10_000 },
      );
      return name;
    });
    await rm(copyFile, { force: true });
    return { ok: true, undo };
  });
};
