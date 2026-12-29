import type { FastifyPluginAsync } from 'fastify';
import { approvalBody, backupParams } from '@fleet-hub/shared';
import { APPROVAL_LIMIT, hasFleetData } from '../lib/bulk-guard';
import { HttpError, parse } from '../lib/http';
import { requireRole } from '../plugins/auth';

/** Backups of the whole site, and rolling back to one (admins; rolling back: data owners). */
export const backupRoutes: FastifyPluginAsync = async (app) => {
  const admin = { preHandler: requireRole('ADMIN') };

  app.get('/', admin, async (req) => ({
    enabled: app.bulk.enabled,
    canApprove: app.bulk.isOwner(req.user!.email),
    /** Would an Excel import ask for the password right now? */
    importNeedsPassword: app.bulk.enabled && (await hasFleetData(app.db)),
    items: await app.bulk.list(),
  }));

  app.post('/', { ...admin, config: APPROVAL_LIMIT }, async (req, reply) => {
    const me = req.user!;
    const name = await app.bulk.snapshot('manual', me.name);
    await app.db.auditLog.create({
      data: {
        userId: me.id,
        action: 'backup.create',
        targetType: 'Backup',
        targetId: name,
        ip: req.ip,
      },
    });
    void reply.status(201);
    return { name };
  });

  app.post('/:name/restore', { ...admin, config: APPROVAL_LIMIT }, async (req) => {
    const { name } = parse(backupParams, req.params);
    const { password } = parse(approvalBody, req.body);
    const me = req.user!;
    await app.bulk.approve(req, password);
    if (!(await app.bulk.list()).some((b) => b.name === name))
      throw new HttpError(404, 'not_found');
    const undo = await app.bulk.restore(name, me.name);
    // Written into the data that was put back, which may not know this user.
    const known = await app.db.user.findUnique({ where: { id: me.id }, select: { id: true } });
    await app.db.auditLog.create({
      data: {
        userId: known?.id ?? null,
        action: 'backup.restore',
        targetType: 'Backup',
        targetId: name,
        meta: { by: me.name, undo },
        ip: req.ip,
      },
    });
    return { ok: true, undo };
  });
};
