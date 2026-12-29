import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import fp from 'fastify-plugin';
import type { FastifyRequest } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { verify } from '@node-rs/argon2';
import type { BackupInfo } from '@fleet-hub/shared';
import { HttpError } from './http';

/** Under the 100 s Cloudflare gives a request. */
const ANSWER_MS = 90_000;
const POLL_MS = 200;

/** The password check is limited like changing a password is. */
export const APPROVAL_LIMIT = {
  rateLimit: {
    max: 20,
    timeWindow: '1 minute',
    keyGenerator: (r: FastifyRequest) => r.user?.id ?? r.ip,
  },
};

export const hasFleetData = async (db: PrismaClient) =>
  (await db.vehicle.findFirst({ select: { id: true } })) !== null ||
  (await db.item.findFirst({ select: { id: true } })) !== null;

export interface BulkGuard {
  /** A backup container is there: bulk changes need approval and a snapshot. */
  enabled: boolean;
  isOwner(email: string): boolean;
  /** Throws unless the signed-in user is a data owner and typed their own password. */
  approve(req: FastifyRequest, password: string | undefined): Promise<void>;
  list(): Promise<BackupInfo[]>;
  /** Saves everything now and returns the backup's name; throws when it couldn't. */
  snapshot(reason: string, by: string): Promise<string>;
  /** Puts a backup back. What was there is snapshotted first; that snapshot's name is returned. */
  restore(name: string, by: string): Promise<string>;
  /** Runs a change to the whole fleet with every other write refused meanwhile. */
  alone<T>(change: () => Promise<T>): Promise<T>;
}

declare module 'fastify' {
  interface FastifyInstance {
    bulk: BulkGuard;
  }
}

/**
 * Password, snapshot and rollback for changes to the whole fleet (Sagi, 2026-12-29). The backup
 * container does the work: requests go in as small files and answers come back the same way, so
 * this process never holds the backups or the tools to read them.
 */
export const bulkGuardPlugin = fp<{
  bridgeDir?: string;
  owners: string[];
  databaseUrl: string;
}>(async (app, { bridgeDir, owners, databaseUrl }) => {
  let restoring = false;

  // Anything saved while the data is being swapped would be lost, so it is refused instead.
  app.addHook('onRequest', async (req) => {
    if (restoring && !['GET', 'HEAD', 'OPTIONS'].includes(req.method))
      throw new HttpError(503, 'restoring');
  });

  const ask = async (action: 'snapshot' | 'restore', arg: string, by: string) => {
    if (!bridgeDir) throw new HttpError(404, 'not_found');
    const id = randomUUID();
    const file = path.join(bridgeDir, id);
    await writeFile(`${file}.tmp`, `${action}\n${arg}\n${JSON.stringify(by)}\n`);
    await rename(`${file}.tmp`, `${file}.req`);
    const until = Date.now() + ANSWER_MS;
    while (Date.now() < until) {
      const answer = await readFile(`${file}.done`, 'utf8').catch(() => null);
      if (answer !== null) {
        await rm(`${file}.done`, { force: true });
        const [state, name] = answer.trim().split(' ');
        if (state === 'ok' && name) return name;
        throw new HttpError(503, 'backup_failed');
      }
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
    // Not picked up yet: take it back, so it doesn't run later with nobody waiting.
    await rm(`${file}.req`, { force: true });
    throw new HttpError(503, 'backup_failed');
  };

  const guard: BulkGuard = {
    enabled: !!bridgeDir,
    isOwner: (email) => !owners.length || owners.includes(email.toLowerCase()),

    async approve(req, password) {
      const me = req.user!;
      if (!guard.isOwner(me.email)) throw new HttpError(403, 'owner_only');
      const user = await app.db.user.findUniqueOrThrow({ where: { id: me.id } });
      if (!password || !(await verify(user.passwordHash, password)))
        throw Object.assign(new HttpError(400, 'validation_failed'), {
          issues: [{ path: 'password', code: password ? 'wrong' : 'required' }],
        });
    },

    async list() {
      if (!bridgeDir) return [];
      const text = await readFile(path.join(bridgeDir, 'backups.json'), 'utf8').catch(() => '[]');
      return JSON.parse(text) as BackupInfo[];
    },

    snapshot: (reason, by) => ask('snapshot', reason, by),

    async alone(change) {
      if (restoring) throw new HttpError(503, 'restoring');
      restoring = true;
      try {
        return await change();
      } finally {
        restoring = false;
      }
    },

    restore: (name, by) =>
      guard.alone(async () => {
        const undo = await ask('restore', name, by);
        // The old connections were closed by the swap. An older backup also lacks the newest
        // tables, so bring it up to date as a start does.
        await app.db.$disconnect();
        await promisify(execFile)(path.resolve('node_modules/.bin/prisma'), ['migrate', 'deploy'], {
          env: { ...process.env, DATABASE_URL: databaseUrl },
        });
        await app.db.$connect();
        return undo;
      }),
  };
  app.decorate('bulk', guard);
});
