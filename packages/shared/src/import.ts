import { z } from 'zod';

/** What an Excel sheet can bring in (Sagi, 2026-10-27): vehicles, the record types, equipment. */
export const IMPORT_TARGETS = [
  'vehicles',
  'service',
  'malfunctions',
  'fluids',
  'fuel',
  'movements',
  'inspections',
  'notes',
  'equipment',
] as const;
export type ImportTarget = (typeof IMPORT_TARGETS)[number];

export type ImportFieldKind = 'text' | 'number' | 'date' | 'bool' | 'list' | 'choice';

export interface ImportField {
  key: string;
  kind: ImportFieldKind;
  required?: boolean;
  /** Header words that suggest this field (lower case, English and Hebrew). */
  aliases: string[];
}

const serial: ImportField = {
  key: 'serial',
  kind: 'text',
  required: true,
  aliases: [
    'serial',
    'serial no',
    'sn',
    'unit',
    'מספר סידורי',
    'מס׳ סידורי',
    'מס סידורי',
    'סידורי',
    'כלי',
    'מס׳ כלי',
    'מספר כלי',
    'קוד כלי',
    'unit no',
    'unit number',
    'asset',
    'asset no',
    'fleet no',
    'fleet number',
    'fleet id',
    'מספר צי',
    'מס׳ צי',
    'מס צי',
    'מספר פנימי',
    'מס׳ פנימי',
    'מס״ד',
    'מזהה',
    'מזהה כלי',
    'מזהה צמ״ה',
    'id',
  ],
};
/**
 * The vehicle a record belongs to. Old sheets name it by serial, plate or VIN, and the
 * import finds it by any of them.
 */
const vehicleRef: ImportField = {
  ...serial,
  aliases: [
    ...serial.aliases,
    'vehicle',
    'רכב',
    'מספר רכב',
    'מס׳ רכב',
    'plate',
    'license',
    'license no',
    'רישוי',
    'מספר רישוי',
    'מס׳ רישוי',
    'vin',
    'שלדה',
  ],
};
const date = (key = 'date', extra: string[] = []): ImportField => ({
  key,
  kind: 'date',
  required: true,
  aliases: ['date', 'תאריך', 'day', 'יום', ...extra],
});
const hours: ImportField = {
  key: 'engineHours',
  kind: 'number',
  aliases: [
    'hours',
    'engine hours',
    'hour meter',
    'hrs',
    'שעות',
    'שעות מנוע',
    'מונה שעות',
    'ש״מ',
    'שע״מ',
    'שעמ',
  ],
};
const km: ImportField = {
  key: 'odometerKm',
  kind: 'number',
  aliases: [
    'km',
    'odometer',
    'mileage',
    'ק"מ',
    'קמ',
    'קילומטרים',
    'קילומטראז׳',
    'מד אוץ',
    'מונה ק"מ',
  ],
};
/**
 * One column with km for road vehicles and engine hours for machines ("ק״מ / שע״מ"): each row's
 * number goes to whichever its vehicle type counts. Listed before km and hours so it takes the
 * column first.
 */
const usage: ImportField = {
  key: 'usage',
  kind: 'number',
  aliases: [
    'ק"מ / שע"מ',
    'שע"מ / ק"מ',
    'ק"מ / ש"מ',
    'km / hours',
    'hours / km',
    'km or hours',
    'מונה',
  ],
};
const cost: ImportField = {
  key: 'cost',
  kind: 'number',
  aliases: [
    'cost',
    'price',
    'amount',
    'total',
    'nis',
    '₪',
    'עלות',
    'מחיר',
    'סכום',
    'סה"כ',
    'תשלום',
  ],
};
const notes: ImportField = {
  key: 'notes',
  kind: 'text',
  aliases: ['notes', 'remarks', 'comments', 'הערות', 'הערה'],
};

/** Each target's fields, in the order the matching screen lists them. */
export const IMPORT_FIELDS: Record<ImportTarget, ImportField[]> = {
  vehicles: [
    serial,
    {
      key: 'type',
      kind: 'list',
      required: true,
      aliases: ['type', 'vehicle type', 'סוג', 'סוג כלי', 'סוג רכב'],
    },
    {
      key: 'make',
      kind: 'text',
      required: true,
      aliases: ['make', 'manufacturer', 'brand', 'יצרן', 'תוצרת'],
    },
    { key: 'model', kind: 'text', required: true, aliases: ['model', 'דגם'] },
    { key: 'year', kind: 'number', aliases: ['year', 'model year', 'שנה', 'שנת ייצור', 'שנתון'] },
    {
      key: 'vin',
      kind: 'text',
      aliases: ['vin', 'chassis', 'pin', 'שלדה', 'מספר שלדה', 'מס׳ שלדה'],
    },
    {
      key: 'licenseNo',
      kind: 'text',
      aliases: ['license', 'plate', 'licence', 'רישוי', 'מספר רישוי', 'מס׳ רישוי', 'לוחית'],
    },
    {
      key: 'department',
      kind: 'list',
      aliases: ['department', 'dept', 'team', 'מחלקה', 'אגף', 'ציוות', 'צוות', 'שיוך'],
    },
    {
      key: 'location',
      kind: 'list',
      aliases: ['location', 'site', 'yard', 'מיקום', 'אתר', 'מיקום נוכחי'],
    },
    {
      key: 'operatorName',
      kind: 'text',
      aliases: ['operator', 'driver', 'responsible', 'מפעיל', 'נהג', 'אחראי', 'אחריות'],
    },
    usage,
    km,
    hours,
    {
      key: 'nextServiceDate',
      kind: 'date',
      aliases: ['next service date', 'תאריך טיפול הבא', 'תאריך לטיפול הבא'],
    },
    /** A date, or the km / engine hours the next service is due at (by the vehicle's type). */
    {
      key: 'nextService',
      kind: 'text',
      aliases: ['next service', 'next service at', 'טיפול הבא', 'לטיפול הבא', 'טיפול הבא ב'],
    },
    {
      key: 'annualTestExpiry',
      kind: 'date',
      aliases: ['annual test', 'test', 'טסט', 'רישיון רכב', 'טסט שנתי', 'רישיון שנתי'],
    },
    { key: 'insuranceExpiry', kind: 'date', aliases: ['insurance', 'ביטוח'] },
    { key: 'safetyCheckExpiry', kind: 'date', aliases: ['safety', 'תסקיר', 'בטיחות'] },
    { key: 'purchaseDate', kind: 'date', aliases: ['purchase date', 'תאריך רכישה'] },
    {
      key: 'purchasePrice',
      kind: 'number',
      aliases: ['purchase price', 'price', 'מחיר רכישה', 'מחיר'],
    },
    // Not plain "אחריות": in fleet sheets that column names the person responsible.
    {
      key: 'warrantyExpiry',
      kind: 'date',
      aliases: ['warranty', 'warranty expiry', 'תום אחריות', 'אחריות עד', 'תוקף אחריות'],
    },
  ],
  service: [
    vehicleRef,
    date(),
    {
      key: 'description',
      kind: 'text',
      required: true,
      aliases: [
        'description',
        'work',
        'service',
        'service type',
        'תיאור',
        'עבודה',
        'טיפול',
        'פירוט',
        'סוג טיפול',
        'סוג עבודה',
      ],
    },
    /** What was replaced or done: added to the description after a dash. */
    {
      key: 'details',
      kind: 'text',
      aliases: ['details', 'parts', 'replaced', 'מה הוחלף', 'מה בוצע', 'חלקים', 'הוחלף'],
    },
    {
      key: 'vendor',
      kind: 'text',
      aliases: [
        'vendor',
        'garage',
        'supplier',
        'workshop',
        'done by',
        'מוסך',
        'ספק',
        'נותן שירות',
        'שם המבצע',
        'מבצע',
        'בוצע על ידי',
      ],
    },
    cost,
    usage,
    km,
    hours,
  ],
  malfunctions: [
    vehicleRef,
    date('reportedAt', ['reported']),
    {
      key: 'description',
      kind: 'text',
      required: true,
      aliases: ['description', 'fault', 'problem', 'issue', 'תיאור', 'תקלה', 'פירוט'],
    },
    { key: 'severity', kind: 'choice', aliases: ['severity', 'חומרה'] },
    { key: 'state', kind: 'choice', aliases: ['status', 'state', 'מצב', 'סטטוס', 'טופל'] },
    cost,
    {
      key: 'downtimeHours',
      kind: 'number',
      aliases: ['downtime', 'השבתה', 'שעות השבתה', 'זמן השבתה'],
    },
    {
      key: 'resolvedAt',
      kind: 'date',
      aliases: ['resolved', 'fixed', 'תוקן', 'תאריך תיקון', 'תאריך טיפול', 'תאריך סגירה'],
    },
  ],
  fluids: [
    vehicleRef,
    date(),
    {
      key: 'fluidType',
      kind: 'list',
      required: true,
      aliases: ['fluid', 'oil', 'type', 'נוזל', 'שמן', 'סוג'],
    },
    {
      key: 'liters',
      kind: 'number',
      required: true,
      aliases: ['liters', 'litres', 'ליטרים', 'ליטר', 'כמות'],
    },
    notes,
  ],
  fuel: [
    vehicleRef,
    date(),
    {
      key: 'liters',
      kind: 'number',
      required: true,
      aliases: ['liters', 'litres', 'fuel', 'ליטרים', 'ליטר', 'סולר', 'דלק'],
    },
    cost,
    usage,
    km,
    hours,
    // Revisions 1. Never required here, even when an admin makes them mandatory in the form.
    {
      key: 'place',
      kind: 'text',
      aliases: ['place', 'where', 'station', 'fueled at', 'מקום', 'מקום תדלוק', 'תחנה', 'איפה'],
    },
    {
      key: 'fueledBy',
      kind: 'text',
      aliases: ['fueled by', 'fuelled by', 'driver', 'מי תדלק', 'מתדלק', 'נהג', 'תודלק על ידי'],
    },
    {
      key: 'fuelType',
      kind: 'list',
      aliases: ['fuel type', 'type', 'סוג דלק', 'סוג'],
    },
    {
      key: 'provider',
      kind: 'text',
      aliases: ['provider', 'supplier', 'vendor', 'company', 'ספק', 'ספק דלק', 'חברה', 'חברת דלק'],
    },
  ],
  movements: [
    vehicleRef,
    date(),
    {
      key: 'toLocation',
      kind: 'list',
      required: true,
      aliases: ['to', 'to site', 'destination', 'אל', 'יעד', 'לאתר', 'למיקום', 'לאן'],
    },
    {
      key: 'fromLocation',
      kind: 'list',
      aliases: ['from', 'from site', 'origin', 'מ', 'מקור', 'מאתר', 'ממיקום', 'מאיפה'],
    },
    notes,
  ],
  inspections: [
    vehicleRef,
    {
      key: 'kind',
      kind: 'choice',
      required: true,
      aliases: ['kind', 'type', 'inspection', 'סוג', 'בדיקה'],
    },
    date(),
    {
      key: 'validUntil',
      kind: 'date',
      required: true,
      aliases: ['valid until', 'expiry', 'expires', 'due', 'בתוקף עד', 'תוקף', 'תפוגה'],
    },
    { key: 'inspector', kind: 'text', aliases: ['inspector', 'בודק'] },
    { key: 'passed', kind: 'bool', aliases: ['passed', 'result', 'עבר', 'תוצאה', 'תקין'] },
    cost,
    notes,
  ],
  notes: [
    vehicleRef,
    {
      key: 'body',
      kind: 'text',
      required: true,
      aliases: ['note', 'notes', 'text', 'הערה', 'הערות'],
    },
  ],
  equipment: [
    {
      key: 'name',
      kind: 'text',
      required: true,
      aliases: [
        'item',
        'name',
        'description',
        'internal id',
        'פריט',
        'שם',
        'שם פריט',
        'תיאור',
        'מס״ד פנימי',
        'מזהה',
      ],
    },
    { key: 'kind', kind: 'choice', aliases: ['kind', 'type', 'סוג'] },
    { key: 'model', kind: 'text', aliases: ['model', 'דגם'] },
    { key: 'spec', kind: 'text', aliases: ['spec', 'size', 'weight', 'מפרט', 'גודל', 'משקל'] },
    {
      key: 'itemSerial',
      kind: 'text',
      aliases: ['item serial', 'serial', 'serial no', 'sn', 'מספר סידורי', 'מס׳ סידורי', 'מק"ט'],
    },
    {
      key: 'vehicle',
      kind: 'text',
      aliases: [
        'vehicle',
        'on',
        'assigned to',
        'כלי',
        'משויך',
        'משויך לכלי',
        'על כלי',
        'רכב',
        'צמוד לכלי',
      ],
    },
  ],
};

/** Normalised header text, for matching and for the saved-mapping signature. */
export const normHeader = (h: string) =>
  h
    .toLowerCase()
    .replace(/[֑-ׇ]/g, '')
    .replace(/[׳'`"״’]+/g, '"')
    .replace(/[_\-./:()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** The same sheet layout gives the same signature, so its saved matching comes back. */
export const headerSignature = (headers: string[]) => headers.map(normHeader).join('|');

/**
 * A first guess at the matching. Exact header matches go first for every field, so a field
 * that only partly matches can't take a column another field names exactly; then the longest
 * partial match anywhere goes next, so "ק״מ / שע״מ לטיפול הבא" is the next service rather
 * than the odometer.
 */
export function guessMapping(
  target: ImportTarget,
  headers: string[],
  rows: unknown[][] = [],
): Record<string, number | null> {
  const normed = headers.map(normHeader);
  const fields = IMPORT_FIELDS[target].map((f) => ({ f, aliases: f.aliases.map(normHeader) }));
  const taken = new Set<number>();
  const out: Record<string, number | null> = {};
  for (const { f, aliases } of fields) {
    const pick = normed.findIndex((h, i) => !taken.has(i) && aliases.includes(h));
    out[f.key] = pick === -1 ? null : pick;
    if (pick !== -1) taken.add(pick);
  }
  const partial: { key: string; col: number; length: number; order: number }[] = [];
  fields.forEach(({ f, aliases }, order) => {
    if (out[f.key] !== null) return;
    normed.forEach((h, col) => {
      if (taken.has(col) || h.length < 2) return;
      const length = Math.max(
        0,
        ...aliases.filter((a) => a.length > 2 && h.includes(a)).map((a) => a.length),
      );
      if (length) partial.push({ key: f.key, col, length, order });
    });
  });
  partial.sort((x, y) => y.length - x.length || x.order - y.order || x.col - y.col);
  for (const p of partial)
    if (out[p.key] === null && !taken.has(p.col)) {
      out[p.key] = p.col;
      taken.add(p.col);
    }
  if (out.serial === null) {
    const col = serialColumn(headers, rows, taken);
    if (col !== null) out.serial = col;
  }
  return out;
}

/** A fleet number as sheets write them: SN1, C12, EX-102. */
const FLEET_NO = /^[a-z]{1,4}[- ]?\d{1,5}$/i;

/**
 * The serial column of a sheet whose header doesn't say so (blank, or Google's "Column 4"):
 * the one column left whose every value looks like a fleet number, each written once.
 */
function serialColumn(headers: string[], rows: unknown[][], taken: Set<number>): number | null {
  const fits = headers.flatMap((h, col) => {
    if (taken.has(col) || !(h.trim() === '' || /^column \d+$/i.test(h.trim()))) return [];
    const values = rows.map((r) => r[col]).filter((v) => v !== null && v !== undefined && v !== '');
    if (values.length < 2 || new Set(values).size !== values.length) return [];
    return values.every((v) => typeof v === 'string' && FLEET_NO.test(v.trim())) ? [col] : [];
  });
  return fits.length === 1 ? fits[0]! : null;
}

/** The most rows one import takes (bigger sheets: split them). */
export const IMPORT_MAX_ROWS = 5_000;

const cell = z.union([z.string().max(2_000), z.number(), z.boolean(), z.null()]);

export const importBody = z.object({
  fileName: z.string().trim().min(1).max(200),
  sheet: z.string().trim().min(1).max(100),
  headers: z.array(z.string().max(200)).min(1).max(100),
  /** Field key → column index in `headers`, or null to leave the field out. */
  mapping: z.record(z.string().max(40), z.number().int().min(0).max(99).nullable()),
  /** Field key → one value for every row, for a field the sheet has no column for. */
  fixed: z.record(z.string().max(40), z.string().trim().max(200)).optional(),
  rows: z.array(z.array(cell).max(100)).min(1).max(IMPORT_MAX_ROWS),
  /** The data owner's password again, when the server protects bulk changes. */
  password: z.string().max(200).optional(),
});
export type ImportBody = z.infer<typeof importBody>;

export const importParams = z.object({ target: z.enum(IMPORT_TARGETS) });
export const importMappingQuery = z.object({
  target: z.enum(IMPORT_TARGETS),
  signature: z.string().max(10_000),
});

export const IMPORT_ACTIONS = [
  'create',
  'update',
  'unchanged',
  'duplicate',
  /** A totals row ("סה״כ") under the data: skipped. */
  'summary',
  'error',
] as const;
export type ImportAction = (typeof IMPORT_ACTIONS)[number];
