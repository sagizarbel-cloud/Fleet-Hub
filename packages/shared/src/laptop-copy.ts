import { z } from 'zod';
import type { VehicleStatus } from './enums';

// ---------- Moving the laptop's data to the server (Sagi, 2026-12-29) ----------

/** The laptop's data comes up in parts, well under the 100 MB Cloudflare takes in one request. */
export const LAPTOP_COPY_PART = 8 * 1024 * 1024;
export const LAPTOP_COPY_MAX = 20 * 1024 * 1024 * 1024;

/** Start codes leave the laptop locked with a password typed there, and again on the server. */
export const laptopExportBody = z.object({ codesPassword: z.string().min(8).max(200).optional() });
export const laptopPartQuery = z.object({
  offset: z.coerce.number().int().min(0),
  size: z.coerce.number().int().min(1).max(LAPTOP_COPY_MAX),
});
export const laptopApplyBody = z.object({
  /** `merge` adds what only the server has and doesn't conflict (Sagi, 2026-12-30). */
  how: z.enum(['laptop', 'merge']),
  password: z.string().min(1).max(200),
  codesPassword: z.string().max(200).optional(),
  /** The copy the user was looking at, so another one can't slip in under the same page. */
  copyId: z.string().min(1).max(100),
});

/** The record kinds the comparison counts, in the order it lists them. */
export const COPY_KINDS = [
  'service',
  'malfunctions',
  'workCards',
  'fluids',
  'fuel',
  'movements',
  'transports',
  'inspections',
  'wiggleTests',
  'vehicleDocs',
  'notes',
] as const;
export type CopyKind = (typeof COPY_KINDS)[number];

/** The vehicle fields the comparison looks at (labels: `vehicleForm.field.*`). */
export const COPY_FIELDS = [
  'serial',
  'type',
  'make',
  'model',
  'year',
  'vin',
  'licenseNo',
  'department',
  'location',
  'operatorName',
  'odometerKm',
  'engineHours',
  'nextServiceKm',
  'nextServiceHours',
  'nextServiceDate',
  'annualTestExpiry',
  'insuranceExpiry',
  'safetyCheckExpiry',
  'purchaseDate',
  'warrantyExpiry',
] as const;
export type CopyField = (typeof COPY_FIELDS)[number];
export const COPY_DATE_FIELDS: readonly CopyField[] = [
  'nextServiceDate',
  'annualTestExpiry',
  'insuranceExpiry',
  'safetyCheckExpiry',
  'purchaseDate',
  'warrantyExpiry',
];

/** A value as stored, or a list entry's name in both languages. */
export type CopyValue = string | number | { en: string; he: string } | null;
export interface Sides<T> {
  server: T;
  laptop: T;
}

export interface CopyVehicle {
  serial: string;
  name: string;
  /** Which copies have it. */
  on: 'both' | 'server' | 'laptop';
  status: Sides<VehicleStatus | null>;
  fields: ({ key: CopyField } & Sides<CopyValue>)[];
  /** Records that only one of the copies has. */
  records: {
    on: 'server' | 'laptop';
    /** Only on the server, but the laptop has its own version: a merge keeps the laptop's. */
    clash: boolean;
    kind: CopyKind;
    date: string;
    text: string;
  }[];
}

/** What a merge does: the laptop's data stays whole, and these come from the server. */
export interface MergeSummary {
  vehicles: number;
  items: number;
  records: number;
  /** Details blank on the laptop, filled in from the server. */
  details: number;
  /** Details that differ, where the laptop's value stays. */
  keptDetails: number;
  /** Server records left out because the laptop has its own version of them. */
  keptRecords: number;
}

export interface LaptopComparison {
  merge: MergeSummary;
  copyId: string;
  exportedAt: string;
  exportedBy: string;
  /** Photos and papers in the copy, and how many its laptop had already lost. */
  files: number;
  missingFiles: number;
  /** Vehicles whose start codes need the password typed on the laptop. */
  startCodes: number;
  totals: ({
    key: 'vehicles' | 'items' | 'receipts' | 'quotes' | 'files' | CopyKind;
  } & Sides<number>)[];
  /** When a record was last added or changed. */
  lastChange: Sides<string | null>;
  vehicles: CopyVehicle[];
  /** Tools only one of the copies has. */
  items: { on: 'server' | 'laptop'; name: string }[];
}

export interface LaptopCopyState {
  /** `export` on the laptop, `compare` on the server. */
  mode: 'export' | 'compare';
  canApprove: boolean;
  /** Laptop: vehicles with a start code, which makes the export ask for a password. */
  startCodes: number;
  comparison: LaptopComparison | null;
}
