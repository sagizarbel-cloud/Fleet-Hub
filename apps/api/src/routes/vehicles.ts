import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import type { Prisma } from '@prisma/client';
import multipart from '@fastify/multipart';
import {
  canEditField,
  listQuery,
  serialParam,
  usageBody,
  vehiclePictureParams,
} from '@fleet-hub/shared';
import { refreshStatus } from '../lib/status';
import { decryptStartCode } from '@fleet-hub/shared/crypto';
import { HttpError, parse } from '../lib/http';
import { cleanFileName, storePicture } from '../lib/uploads';
import { vehicleDetail } from '../lib/vehicle-detail';
import { noteVehicleUpdate, parseVehicle, saveVehicle, vehicleForm } from '../lib/vehicle-write';
import { readAppSettings } from '../lib/app-settings';
import { canOpenVehicleForm, checkVehicleFields, requireCard } from '../lib/permissions';
import { requireStartCodeView, requireUser } from '../plugins/auth';

/**
 * Fields a vehicle list may return. Never add startCodeEnc here: start codes are
 * only revealed by the permission-checked endpoint below.
 */
export const vehicleListSelect = {
  id: true,
  serial: true,
  vin: true,
  licenseNo: true,
  make: true,
  model: true,
  year: true,
  status: true,
  hasStartCode: true,
  readinessPct: true,
  odometerKm: true,
  engineHours: true,
  nextServiceDate: true,
  annualTestExpiry: true,
  type: { select: { code: true, category: true } },
  department: { select: { code: true } },
  location: { select: { code: true } },
} satisfies Prisma.VehicleSelect;

/** Which Vehicle column holds each picture slot. */
const SLOT_COLUMN = {
  top: 'topPhotoId',
  side: 'sidePhotoId',
  drawing: 'customImageId',
} as const;

export const vehicleRoutes: FastifyPluginAsync<{
  codeKey: string;
  uploadDir: string;
  maxMb: number;
}> = async (app, opts) => {
  await app.register(multipart, {
    limits: { fileSize: opts.maxMb * 1024 * 1024, files: 1, fields: 0, parts: 1 },
  });
  // Who may add and edit vehicles, and which fields, is an admin's setting (2026-11-22).
  const vehicleCard = { preHandler: [requireUser, requireCard('vehicle')] };
  const formUser = {
    preHandler: [
      requireUser,
      async (req: FastifyRequest) => {
        const { permissions } = await readAppSettings(
          app.db as unknown as Prisma.TransactionClient,
        );
        if (!canOpenVehicleForm(req.user!, permissions)) throw new HttpError(403, 'forbidden');
      },
    ],
  };

  app.get('/', { preHandler: requireUser }, async (req) => {
    const { cursor, limit } = parse(listQuery, req.query);
    const rows = await app.db.vehicle.findMany({
      select: vehicleListSelect,
      orderBy: { serial: 'asc' },
      take: limit + 1,
      ...(cursor ? { cursor: { serial: cursor }, skip: 1 } : {}),
    });
    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    return { items, nextCursor: hasMore ? items.at(-1)!.serial : null };
  });

  app.get('/:serial', { preHandler: requireUser }, async (req) => {
    const { serial } = parse(serialParam, req.params);
    return vehicleDetail(app, req.user!, serial);
  });

  // ---------- Add / edit (SPEC 5.8): editors and admins ----------

  app.post('/', vehicleCard, async (req, reply) => {
    const user = req.user!;
    const saved = await app.db.$transaction(async (tx) => {
      const { input, typeId } = await parseVehicle(tx, req.body);
      const { permissions } = await readAppSettings(tx);
      await checkVehicleFields(tx, user, permissions, null, input);
      return saveVehicle(tx, user, null, input, typeId, { codeKey: opts.codeKey, ip: req.ip });
    });
    void reply.status(201);
    return saved;
  });

  /** The stepper's values for an existing vehicle: never the start code, only whether one is set. */
  app.get('/:serial/form', formUser, async (req) => {
    const { serial } = parse(serialParam, req.params);
    const form = await vehicleForm(app.db as unknown as Prisma.TransactionClient, serial);
    if (!form) throw new HttpError(404, 'vehicle_not_found');
    return { values: form.values, hasStartCode: form.hasStartCode };
  });

  app.put('/:serial', formUser, async (req) => {
    const { serial } = parse(serialParam, req.params);
    const user = req.user!;
    return app.db.$transaction(async (tx) => {
      const { input, typeId } = await parseVehicle(tx, req.body);
      const { permissions } = await readAppSettings(tx);
      await checkVehicleFields(tx, user, permissions, serial, input);
      return saveVehicle(tx, user, serial, input, typeId, { codeKey: opts.codeKey, ip: req.ip });
    });
  });

  // ---------- Photos and custom drawing (SPEC A4, 5.8) ----------

  app.put('/:serial/pictures/:slot', vehicleCard, async (req) => {
    const { serial, slot } = parse(vehiclePictureParams, req.params);
    const user = req.user!;
    if (!req.isMultipart()) throw new HttpError(415, 'not_multipart');
    const vehicle = await app.db.vehicle.findUnique({ where: { serial }, select: { id: true } });
    if (!vehicle) throw new HttpError(404, 'vehicle_not_found');
    const part = await req.file();
    if (!part) throw new HttpError(400, 'no_files');
    const buf = await part.toBuffer().catch((err: { code?: string }) => {
      if (err.code === 'FST_REQ_FILE_TOO_LARGE') throw new HttpError(413, 'too_large');
      throw err;
    });
    const file = await storePicture(opts.uploadDir, buf, slot === 'drawing');
    return app.db.$transaction(async (tx) => {
      const row = await tx.attachment.create({
        data: {
          ownerType: 'VehiclePicture',
          ownerId: vehicle.id,
          fileName: cleanFileName(part.filename),
          uploadedById: user.id,
          ...file,
        },
        select: { id: true },
      });
      await tx.vehicle.update({ where: { id: vehicle.id }, data: { [SLOT_COLUMN[slot]]: row.id } });
      await noteVehicleUpdate(tx, vehicle.id, user.id, [slot === 'drawing' ? 'drawing' : 'photos']);
      return { id: row.id, mimeType: file.mimeType };
    });
  });

  app.delete('/:serial/pictures/:slot', vehicleCard, async (req) => {
    const { serial, slot } = parse(vehiclePictureParams, req.params);
    const user = req.user!;
    return app.db.$transaction(async (tx) => {
      const v = await tx.vehicle.findUnique({
        where: { serial },
        select: { id: true, topPhotoId: true, sidePhotoId: true, customImageId: true },
      });
      if (!v) throw new HttpError(404, 'vehicle_not_found');
      const current = v[SLOT_COLUMN[slot]];
      if (!current) return { ok: true };
      await tx.vehicle.update({ where: { id: v.id }, data: { [SLOT_COLUMN[slot]]: null } });
      await tx.attachment.update({ where: { id: current }, data: { deletedAt: new Date() } });
      await noteVehicleUpdate(tx, v.id, user.id, [slot === 'drawing' ? 'drawing' : 'photos']);
      return { ok: true };
    });
  });

  /**
   * The only place a start code leaves the database: permission-checked, rate-limited,
   * never cached, and every reveal is written to the audit log.
   */
  app.post(
    '/:serial/start-code/reveal',
    {
      preHandler: requireStartCodeView,
      config: {
        rateLimit: {
          max: 10,
          timeWindow: '1 minute',
          keyGenerator: (req) => req.user?.id ?? req.ip,
        },
      },
    },
    async (req, reply) => {
      const { serial } = parse(serialParam, req.params);
      const vehicle = await app.db.vehicle.findUnique({
        where: { serial },
        select: { id: true, hasStartCode: true, startCodeEnc: true },
      });
      if (!vehicle) throw new HttpError(404, 'not_found');
      if (!vehicle.hasStartCode || !vehicle.startCodeEnc) throw new HttpError(404, 'no_start_code');
      const code = decryptStartCode(vehicle.startCodeEnc, opts.codeKey);
      await app.db.auditLog.create({
        data: {
          userId: req.user!.id,
          action: 'startCode.reveal',
          targetType: 'Vehicle',
          targetId: vehicle.id,
          meta: { serial },
          ip: req.ip,
        },
      });
      void reply.header('cache-control', 'no-store');
      return { code };
    },
  );

  // ---------- Engine hours / odometer on their own (2026-12-29, Tzahi's list) ----------

  /** The readings history, newest first: when, what, the value before, who. */
  app.get('/:serial/usage', { preHandler: requireUser }, async (req) => {
    const { serial } = parse(serialParam, req.params);
    const v = await app.db.vehicle.findUnique({
      where: { serial },
      select: { id: true, type: { select: { usageUnit: true } } },
    });
    if (!v) throw new HttpError(404, 'not_found');
    const unit = v.type.usageUnit;
    const rows = await app.db.usageReading.findMany({
      where: { vehicleId: v.id, [unit === 'KM' ? 'odometerKm' : 'engineHours']: { not: null } },
      orderBy: [{ at: 'desc' }, { createdAt: 'desc' }],
      take: 200,
    });
    const userIds = [...new Set(rows.map((r) => r.userId).filter((x): x is string => !!x))];
    const users = await app.db.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, name: true },
    });
    const nameOf = new Map(users.map((u) => [u.id, u.name]));
    return {
      unit,
      readings: rows.map((r) => ({
        id: r.id,
        at: r.at,
        value: unit === 'KM' ? r.odometerKm : r.engineHours,
        previous: r.previous,
        source: r.source,
        note: r.note,
        by: r.userId ? (nameOf.get(r.userId) ?? null) : null,
      })),
    };
  });

  /**
   * A new reading, typed on the dashboard without opening the vehicle form. Who may do it follows
   * the engine hours (or odometer) field's level. A lower reading is refused unless it is marked
   * as a correction.
   */
  app.post('/:serial/usage', { preHandler: requireUser }, async (req, reply) => {
    const { serial } = parse(serialParam, req.params);
    const input = parse(usageBody, req.body);
    const user = req.user!;
    return app.db.$transaction(async (tx) => {
      const v = await tx.vehicle.findUnique({
        where: { serial },
        select: {
          id: true,
          odometerKm: true,
          engineHours: true,
          type: { select: { usageUnit: true } },
        },
      });
      if (!v) throw new HttpError(404, 'not_found');
      const field = v.type.usageUnit === 'KM' ? 'odometerKm' : 'engineHours';
      const { permissions } = await readAppSettings(tx);
      if (!canEditField(user.role, permissions, field)) throw new HttpError(403, 'forbidden');
      const previous = v[field];
      if (previous !== null && input.value < previous && !input.correction)
        throw Object.assign(new HttpError(400, 'validation_failed'), {
          issues: [{ path: 'value', code: 'below_current' }],
        });
      const at = input.at ?? new Date();
      await tx.vehicle.update({ where: { id: v.id }, data: { [field]: input.value } });
      const row = await tx.usageReading.create({
        data: {
          vehicleId: v.id,
          at,
          [field]: input.value,
          previous,
          source: 'quick',
          note: input.note,
          userId: user.id,
        },
      });
      await tx.event.create({
        data: {
          type: 'USAGE_UPDATED',
          vehicleId: v.id,
          occurredAt: at,
          userId: user.id,
          params: { unit: v.type.usageUnit, from: previous, to: input.value, note: input.note },
          sourceType: 'UsageReading',
          sourceId: row.id,
        },
      });
      await refreshStatus(tx, v.id, user.id);
      void reply.status(201);
      return { value: input.value, previous };
    });
  });
};
