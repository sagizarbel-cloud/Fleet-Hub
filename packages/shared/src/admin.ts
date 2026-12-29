import { z } from 'zod';
import {
  CUSTOM_FIELD_KEYS,
  CUSTOM_FIELD_TYPES,
  ROLES,
  VEHICLE_CATEGORIES,
  type VehicleCategory,
} from './enums';
import { DEFAULT_WIGGLE_TYPES, wiggleTypesSchema } from './wiggle';
import { DEFAULT_PERMISSIONS, permissionsSchema } from './permissions';
import { RECORD_KINDS } from './records';

// ---------- Settings lists (SPEC 5.9) ----------

/** The bilingual lists editors and admins manage in Settings. */
export const LOOKUP_KINDS = [
  'departments',
  'locations',
  'vehicleTypes',
  'fluidTypes',
  'fuelTypes',
  'receiptCategories',
] as const;
export type LookupKind = (typeof LOOKUP_KINDS)[number];

const name = z.string().trim().min(1).max(80);
/** Lower-case latin letters, digits and underscores: stable ids used in URLs, exports and imports. */
export const lookupCode = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z][a-z0-9_]{0,39}$/, 'code');

export const lookupParams = z.object({ kind: z.enum(LOOKUP_KINDS) });
export const lookupItemParams = lookupParams.extend({ id: z.string().min(1).max(40) });

export const lookupBody = z.object({
  code: lookupCode,
  nameEn: name,
  nameHe: name,
  /** Hidden values stay on the records that use them but can't be picked for new ones. */
  active: z.boolean().default(true),
  /** Vehicle types only. */
  category: z.enum(VEHICLE_CATEGORIES).optional(),
  usageUnit: z.enum(['KM', 'HOURS']).optional(),
});
export type LookupBody = z.input<typeof lookupBody>;

/**
 * A place typed in a form (Sagi, 2026-11-23: not only admins add places). Anyone who may edit
 * the vehicle's location or its location changes adds one; the same name returns the place
 * that already has it.
 */
export const quickLocationBody = z.object({ name: z.string().trim().min(1).max(80) });

/** A new order for a whole list: ids, first to last. */
export const lookupOrderBody = z.object({
  ids: z.array(z.string().min(1).max(40)).min(1).max(500),
});

// ---------- Users (admin) and passwords ----------

/** At least 10 characters: long enough that the rate-limited login can't be guessed through. */
export const password = z.string().min(10, 'tooShort').max(200);

export const userBody = z.object({
  email: z
    .email()
    .max(254)
    .transform((e) => e.toLowerCase()),
  name: z.string().trim().min(1).max(120),
  role: z.enum(ROLES),
  canViewStartCodes: z.boolean().default(false),
});
export type UserBody = z.input<typeof userBody>;

export const userUpdateBody = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  role: z.enum(ROLES).optional(),
  canViewStartCodes: z.boolean().optional(),
  /** Turned off users can't sign in and lose their sessions; they stay on the history. */
  active: z.boolean().optional(),
});

export const changePasswordBody = z.object({
  current: z.string().min(1).max(200),
  next: password,
});

export const resetPasswordBody = z.object({
  token: z.string().min(20).max(200),
  password,
});

/** How long an admin's reset link works. */
export const RESET_LINK_HOURS = 24;

// ---------- Add / edit vehicle (SPEC 5.8) ----------

/** ISO 3779: 17 characters, letters and digits without I, O and Q. */
export const VIN_PATTERN = /^[A-HJ-NPR-Z0-9]{17}$/;
/**
 * Israeli plates, stored as digits only: road vehicles 7 digits (12-345-67) or 8 (123-45-678);
 * heavy machinery (Sagi, 2026-11-22) 6 digits, or 7–8 when it has a road plate (trailers, road
 * registered machines). Dashes and spaces are allowed and don't count.
 */
export const PLATE_LENGTHS = { ROAD: [7, 8], EQUIPMENT: [6, 7, 8] } as const satisfies Record<
  VehicleCategory,
  readonly number[]
>;
export const PLATE_PATTERN = /^\d{6,8}$/;
export const plateOk = (digits: string, category: VehicleCategory | undefined) =>
  /^\d+$/.test(digits) &&
  (category
    ? (PLATE_LENGTHS[category] as readonly number[]).includes(digits.length)
    : PLATE_PATTERN.test(digits));

/** Digits only, so "12-345-67" and "1234567" are the same plate. */
export const normalizePlate = (s: string) => s.replace(/[\s.-]/g, '');

const DAY_MS = 86_400_000;
const date = z.coerce
  .date()
  .nullish()
  .transform((v) => v ?? null);
const count = z
  .number()
  .int()
  .min(0)
  .max(100_000_000)
  .nullish()
  .transform((v) => v ?? null);
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));
const code = z
  .string()
  .min(1)
  .max(40)
  .nullish()
  .transform((v) => v ?? null);

/**
 * Every field of the stepper. VIN rules depend on the type's category (road vehicles need a
 * real VIN, machines a free-text PIN), so `category` comes along from the chosen type.
 */
export const vehicleBody = z
  .object({
    /** A vehicle-type code from Settings; the API fills `category` from it. */
    type: z.string().min(1).max(40),
    category: z.enum(VEHICLE_CATEGORIES),
    serial: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9][A-Z0-9-]{0,39}$/, 'serial'),
    vin: optText(40).transform((v) => (v ? v.toUpperCase().replace(/\s/g, '') : null)),
    licenseNo: optText(20).transform((v) => (v ? normalizePlate(v) : null)),
    make: z.string().trim().min(1).max(60),
    model: z.string().trim().min(1).max(60),
    year: z
      .number()
      .int()
      .min(1950)
      .max(new Date().getFullYear() + 1)
      .nullish()
      .transform((v) => v ?? null),
    department: code,
    location: code,
    operatorName: optText(120),
    odometerKm: count,
    engineHours: count,
    nextServiceDate: date,
    nextServiceKm: count,
    nextServiceHours: count,
    annualTestExpiry: date,
    insuranceExpiry: date,
    safetyCheckExpiry: date,
    purchaseDate: date,
    purchasePrice: z
      .number()
      .min(0)
      .max(100_000_000)
      .nullish()
      .transform((v) => v ?? null),
    warrantyTerms: optText(500),
    warrantyExpiry: date,
    /**
     * Start code: absent = unchanged, null = remove, text = set. Only users with the
     * start-code permission may send it.
     */
    startCode: z.string().trim().min(1).max(40).nullable().optional(),
  })
  .superRefine((v, ctx) => {
    // Trailers carry a local chassis number, not a 17-character VIN (seen in the real fleet sheet).
    if (v.category === 'ROAD' && v.type !== 'trailer' && v.vin && !VIN_PATTERN.test(v.vin))
      ctx.addIssue({ code: 'custom', path: ['vin'], message: 'vin' });
    if (v.licenseNo && !plateOk(v.licenseNo, v.category))
      ctx.addIssue({ code: 'custom', path: ['licenseNo'], message: 'plate' });
    if (v.purchaseDate && v.purchaseDate.getTime() > Date.now() + DAY_MS)
      ctx.addIssue({ code: 'custom', path: ['purchaseDate'], message: 'future' });
  });
export type VehicleBody = z.input<typeof vehicleBody>;
export type VehicleInput = z.output<typeof vehicleBody>;

/** Vehicle fields a VEHICLE_UPDATED event can name (start codes are logged without a value). */
export const VEHICLE_FIELDS = [
  'type',
  'serial',
  'vin',
  'licenseNo',
  'make',
  'model',
  'year',
  'department',
  'location',
  'operatorName',
  'odometerKm',
  'engineHours',
  'nextServiceDate',
  'nextServiceKm',
  'nextServiceHours',
  'annualTestExpiry',
  'insuranceExpiry',
  'safetyCheckExpiry',
  'purchaseDate',
  'purchasePrice',
  'warrantyTerms',
  'warrantyExpiry',
  'startCode',
  'photos',
  'drawing',
] as const;
export type VehicleField = (typeof VEHICLE_FIELDS)[number];

/** Which picture a vehicle upload replaces: the photo pair, or a custom drawing (SPEC A4). */
export const VEHICLE_PICTURES = ['top', 'side', 'drawing'] as const;
export type VehiclePicture = (typeof VEHICLE_PICTURES)[number];
export const vehiclePictureParams = z.object({
  serial: z.string().min(1).max(40),
  slot: z.enum(VEHICLE_PICTURES),
});

// ---------- App settings (admin) ----------

/** Fuel entry fields an admin can make mandatory (Revisions 1). */
export const FUEL_DETAIL_FIELDS = ['place', 'fueledBy', 'fuelType', 'provider'] as const;
export type FuelDetailField = (typeof FUEL_DETAIL_FIELDS)[number];

export const fuelRequiredSchema = z.object({
  place: z.boolean().default(false),
  fueledBy: z.boolean().default(false),
  fuelType: z.boolean().default(false),
  provider: z.boolean().default(false),
});
export type FuelRequired = z.output<typeof fuelRequiredSchema>;

/** One choice of a list field, named in both languages. */
export const customFieldOption = z.object({
  code: z.string().trim().min(1).max(40),
  labelEn: z.string().trim().min(1).max(60),
  labelHe: z.string().trim().min(1).max(60),
});
export type CustomFieldOption = z.output<typeof customFieldOption>;

/**
 * An extra field an admin adds to a card (Revisions 1; every card since 2026-11-22), named in
 * both languages. A list field offers fixed choices. A header field (at most one per card) leads
 * the card's table and names each record in its report, like a service's type.
 */
export const customFieldDef = z
  .object({
    key: z.enum(CUSTOM_FIELD_KEYS),
    labelEn: z.string().trim().min(1).max(40),
    labelHe: z.string().trim().min(1).max(40),
    type: z.enum(CUSTOM_FIELD_TYPES),
    options: z.array(customFieldOption).max(40).optional(),
    header: z.boolean().optional(),
    /** Who may fill it in; unset = whoever may edit the card. */
    editLevel: z.enum(ROLES).optional(),
    /**
     * A list also takes a value typed in the form (Sagi, 2026-11-23: "the current options plus a
     * free type option"); unset = allowed. False keeps it to the choices.
     */
    free: z.boolean().optional(),
    /**
     * Where it sits in the form and the table: after this field of the card (a built-in key or
     * another extra field). Unset = after the card's own fields; a header always comes first.
     */
    after: z.string().max(40).optional(),
  })
  .refine((f) => f.type !== 'list' || (f.options?.length ?? 0) > 0, {
    path: ['options'],
    message: 'required',
  })
  .refine((f) => new Set((f.options ?? []).map((o) => o.code)).size === (f.options ?? []).length, {
    path: ['options'],
    message: 'duplicate',
  });
export type CustomFieldDef = z.output<typeof customFieldDef>;
export const customFieldList = z
  .array(customFieldDef)
  .max(CUSTOM_FIELD_KEYS.length)
  .refine((l) => new Set(l.map((f) => f.key)).size === l.length, { message: 'duplicate' })
  .refine((l) => l.filter((f) => f.header).length <= 1, { message: 'header' });

/** The service type, which leads a service (Sagi, 2026-11-22); admins can change the list. */
export const DEFAULT_RECORD_FIELDS: RecordFields = {
  service: [
    {
      key: 'c1',
      labelEn: 'Service type',
      labelHe: 'סוג טיפול',
      type: 'list',
      header: true,
      options: [
        { code: 'general', labelEn: 'General service', labelHe: 'טיפול כללי' },
        { code: 'electrical', labelEn: 'Electrical service', labelHe: 'טיפול חשמל' },
        { code: 'h1000', labelEn: '1000 h service', labelHe: 'טיפול 1000 שעות' },
        { code: 'system', labelEn: 'System addition', labelHe: 'התקנת מערכת' },
      ],
    },
  ],
};
export const recordFieldsSchema = z.partialRecord(z.enum(RECORD_KINDS), customFieldList);
export type RecordFields = z.output<typeof recordFieldsSchema>;

/** Every app setting with its value; each key is stored as one AppSetting row. */
export const appSettingsBody = z.object({
  fuelRequired: fuelRequiredSchema,
  /** Extra fields on each card, by record kind (location changes since Revisions 1). */
  recordFields: recordFieldsSchema.default(DEFAULT_RECORD_FIELDS),
  /** Who may edit each card and vehicle field (Sagi, 2026-11-22). */
  permissions: permissionsSchema.default(DEFAULT_PERMISSIONS),
  /** Which vehicle types take a wiggle test, and which checklist (Sagi, 2026-11-08). */
  wiggleTypes: wiggleTypesSchema.default(DEFAULT_WIGGLE_TYPES),
  /** Yard play, the optional fling mini-game: an admin turns it on (only when the build has it). */
  yardPlay: z.boolean().default(false),
});
export type AppSettings = z.output<typeof appSettingsBody>;
export const settingHistoryQuery = z.object({ key: z.enum(['permissions', 'recordFields']) });
export interface SettingChange {
  id: string;
  at: string;
  by: string | null;
  before: unknown;
  after: unknown;
}
export const DEFAULT_APP_SETTINGS: AppSettings = {
  fuelRequired: { place: false, fueledBy: false, fuelType: false, provider: false },
  recordFields: DEFAULT_RECORD_FIELDS,
  permissions: DEFAULT_PERMISSIONS,
  wiggleTypes: DEFAULT_WIGGLE_TYPES,
  yardPlay: false,
};

/** Image types a company logo can be (Revisions 1); SVG is left out so no script can ride in. */
export const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
/** Largest logo, in bytes. */
export const LOGO_MAX_BYTES = 300 * 1024;
/** A company logo for printed vehicle reports, as a data URL (admins only). */
export const logoBody = z.object({
  dataUrl: z
    .string()
    .max(Math.ceil((LOGO_MAX_BYTES * 4) / 3) + 64)
    .regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/),
});

/** The mandatory fuel fields this input leaves empty. */
export function missingFuelFields(
  required: FuelRequired,
  input: Partial<Record<FuelDetailField, unknown>>,
): FuelDetailField[] {
  return FUEL_DETAIL_FIELDS.filter(
    (f) => required[f] && (input[f] === null || input[f] === undefined || input[f] === ''),
  );
}

// ---------- Backups and bulk changes (Sagi, 2026-12-29) ----------

/** A backup folder's name, as deploy/backup/backup.sh makes it. */
export const backupName = z.string().regex(/^\d{4}-\d{2}-\d{2}-\d{6}_[a-z]+_[A-Za-z0-9-]*$/);
export const backupParams = z.object({ name: backupName });
/** Bulk changes ask for the signed-in data owner's password again. */
export const approvalBody = z.object({ password: z.string().min(1).max(200) });

export interface BackupInfo {
  name: string;
  at: string;
  kind: 'nightly' | 'snapshot';
  /** Why it was taken: `daily`, `manual`, `before-import`, `before-restore`, … */
  reason: string;
  /** Who asked for it; null for the nightly ones. */
  by: string | null;
  files: number;
}
