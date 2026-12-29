/**
 * The record types a vehicle page edits (SPEC 5.3). Ownership, documents and quotes have
 * their own shapes and routes; these share the list / add / edit / delete / Undo API.
 */
export const RECORD_KINDS = [
  'service',
  'malfunctions',
  'fluids',
  'fuel',
  'movements',
  'inspections',
  'notes',
  'workCards',
  'wiggleTests',
  'vehicleDocs',
  'transports',
] as const;
export type RecordKind = (typeof RECORD_KINDS)[number];

export const INSPECTION_KINDS = ['ANNUAL_TEST', 'INSURANCE', 'SAFETY_CHECK'] as const;
export type InspectionKind = (typeof INSPECTION_KINDS)[number];

/** Columns each kind can be sorted by. The first is the default (newest first). */
export const RECORD_SORTS = {
  service: ['date', 'cost', 'vendor'],
  malfunctions: ['reportedAt', 'severity', 'state', 'cost', 'downtimeHours'],
  fluids: ['date', 'liters'],
  fuel: ['date', 'liters', 'cost'],
  movements: ['date'],
  inspections: ['date', 'validUntil', 'kind'],
  notes: ['createdAt'],
  workCards: ['date', 'cost', 'laborHours'],
  wiggleTests: ['date', 'failCount'],
  vehicleDocs: ['createdAt', 'expiresAt', 'kind'],
  transports: ['date', 'cost', 'distanceKm'],
} as const satisfies Record<RecordKind, readonly string[]>;

/**
 * Kinds of vehicle papers (2026-12-29, Tzahi's list: "licence, insurance and so on"). Stored as
 * text, so adding one here needs no migration.
 */
export const VEHICLE_DOC_KINDS = [
  'LICENSE',
  'INSURANCE',
  'INSPECTOR',
  'PURCHASE',
  'WARRANTY',
  'MANUAL',
  'OTHER',
] as const;
export type VehicleDocKind = (typeof VEHICLE_DOC_KINDS)[number];

export const SORT_DIRS = ['asc', 'desc'] as const;

/** How long the Undo bar stays after a delete (Sagi, 2026-10-26: 30 seconds). */
export const UNDO_MS = 30_000;

/**
 * Kinds everyone signed in may add, and change their own of: notes (Sagi, 2026-10-26) and
 * wiggle tests, which operators do (2026-11-08). Every other kind needs an editor.
 */
export const OWN_RECORD_KINDS: readonly RecordKind[] = ['notes', 'wiggleTests'];

export function isRecordKind(s: unknown): s is RecordKind {
  return typeof s === 'string' && (RECORD_KINDS as readonly string[]).includes(s);
}
