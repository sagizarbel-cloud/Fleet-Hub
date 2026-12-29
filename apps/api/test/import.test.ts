import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { guessMapping, headerSignature, type ImportTarget } from '@fleet-hub/shared';
import { readDate, readNumber } from '../src/lib/import';
import { createUser, login, makeApp, ORIGIN } from './helpers';

let app: Awaited<ReturnType<typeof makeApp>>;
let admin: string;
let editor: string;

type Cell = string | number | boolean | null;
const req = (method: 'GET' | 'POST', url: string, cookie: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie, origin: ORIGIN }, payload });

/** A sheet as the browser sends it, matched the way the import page first guesses. */
function sheet(target: ImportTarget, headers: string[], rows: Cell[][]) {
  return {
    fileName: 'fleet.xlsx',
    sheet: 'Sheet1',
    headers,
    mapping: guessMapping(target, headers),
    rows,
  };
}
const preview = (target: ImportTarget, body: object, cookie = admin) =>
  req('POST', `/api/import/${target}/preview`, cookie, body);
const commit = (target: ImportTarget, body: object) =>
  req('POST', `/api/import/${target}/commit`, admin, body);

// Hebrew headers, day-first dates and a start-code column, like an old office sheet. All fake.
const VEHICLES = sheet(
  'vehicles',
  ['מספר סידורי', 'סוג', 'יצרן', 'דגם', 'שנה', 'מספר רישוי', 'שעות מנוע', 'טסט', 'קוד התנעה'],
  [
    ['IM-1', 'מחפר', 'Test', 'Digger 30', 2019, null, 4_200, '01/03/2027', '9911'],
    ['IM-2', 'Pickup', 'Test', 'Pickup', 2021, '12-345-68', null, '15.6.27', '9912'],
    ['IM-3', 'Spaceship', 'Test', 'X', 2020, null, null, null, null],
    ['IM-4', 'Pickup', 'Test', 'Pickup', 2021, '1234568', null, 'soon', null],
    [null, null, null, null, null, null, null, null, null],
  ],
);

beforeAll(async () => {
  app = await makeApp();
  admin = await login(app, await createUser(app, 'ADMIN', { canViewStartCodes: true }));
  editor = await login(app, await createUser(app, 'EDITOR'));
  await app.db.vehicleType.createMany({
    data: [
      {
        code: 'im_digger',
        nameEn: 'Excavator',
        nameHe: 'מחפר',
        category: 'EQUIPMENT',
        usageUnit: 'HOURS',
      },
      { code: 'im_pickup', nameEn: 'Pickup', nameHe: 'טנדר', category: 'ROAD', usageUnit: 'KM' },
    ],
  });
  await app.db.location.createMany({
    data: [
      { code: 'im_yard', nameEn: 'Yard', nameHe: 'מגרש' },
      { code: 'im_site', nameEn: 'North site', nameHe: 'אתר צפון' },
      { code: 'im_site_a', nameEn: 'Site Alef', nameHe: 'אתר א׳' },
    ],
  });
  await app.db.fluidType.create({
    data: { code: 'im_engine_oil', nameEn: 'Engine oil', nameHe: 'שמן מנוע' },
  });
});
afterAll(async () => {
  await app.close();
});

describe('reading cells', () => {
  it('reads day-first, ISO and Excel dates, and money with symbols', () => {
    expect(readDate('27/10/2026')?.toISOString().slice(0, 10)).toBe('2026-10-27');
    expect(readDate('1.2.27')?.toISOString().slice(0, 10)).toBe('2027-02-01');
    expect(readDate('2026-10-27T00:00:00.000Z')?.toISOString().slice(0, 10)).toBe('2026-10-27');
    expect(readDate(46_322)?.toISOString().slice(0, 10)).toBe('2026-10-27');
    expect(readDate('31/02/2026')).toBeNull();
    expect(readNumber('₪ 1,250.50')).toBe(1250.5);
    expect(readNumber('900 ש"ח')).toBe(900);
    expect(readNumber('abc')).toBeNull();
  });

  it('reads units typed next to numbers, and a time after the day', () => {
    expect(readNumber("20 ל'")).toBe(20);
    expect(readNumber('97,900 km')).toBe(97_900);
    expect(readNumber('8,450 שעות')).toBe(8450);
    expect(readNumber('NIS 640')).toBe(640);
    expect(readNumber('₪430.50')).toBe(430.5);
    expect(readNumber('12/03')).toBeNull();
    expect(readNumber('1,25')).toBeNull();
    expect(readDate('12/03/2026 08:30')?.toISOString().slice(0, 10)).toBe('2026-03-12');
    expect(readDate('2026/03/12')?.toISOString().slice(0, 10)).toBe('2026-03-12');
  });

  it('guesses the matching from Hebrew headers and never offers a start-code field', () => {
    const m = VEHICLES.mapping;
    expect(m).toMatchObject({ serial: 0, type: 1, make: 2, model: 3, year: 4, licenseNo: 5 });
    expect(m.engineHours).toBe(6);
    expect(m.annualTestExpiry).toBe(7);
    expect(Object.keys(m)).not.toContain('startCode');
  });
});

describe('importing vehicles', () => {
  it('only admins import', async () => {
    expect((await preview('vehicles', VEHICLES, editor)).statusCode).toBe(403);
  });

  it('a dry run reports each row and writes nothing', async () => {
    const res = await preview('vehicles', VEHICLES);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.runId).toBeNull();
    expect(body.counts).toEqual({ created: 2, updated: 0, skipped: 2, errors: 2 });
    expect(body.results).toEqual([
      expect.objectContaining({ row: 2, action: 'create', key: 'IM-1' }),
      expect.objectContaining({ row: 3, action: 'create', key: 'IM-2' }),
      expect.objectContaining({
        row: 4,
        action: 'error',
        errors: [{ field: 'type', code: 'unknown', value: 'Spaceship' }],
      }),
      expect.objectContaining({
        row: 5,
        action: 'error',
        errors: [{ field: 'annualTestExpiry', code: 'date', value: 'soon' }],
      }),
    ]);
    expect(await app.db.vehicle.count({ where: { serial: { startsWith: 'IM-' } } })).toBe(0);
    expect(await app.db.importRun.count()).toBe(0);
  });

  it('a column the sheet lacks can take one value for every row (Sagi, 2026-12-02)', async () => {
    const headers = ['מספר צי', 'סוג', 'דגם'];
    const rows: Cell[][] = [['IM-9', 'מחפר', 'Digger 30']];
    const without = (await preview('vehicles', sheet('vehicles', headers, rows))).json();
    expect(without.results[0].errors).toEqual([{ field: 'make', code: 'required' }]);
    const body = { ...sheet('vehicles', headers, rows), fixed: { make: 'Test Works' } };
    const res = (await preview('vehicles', body)).json();
    expect(res.results[0]).toMatchObject({ action: 'create', key: 'IM-9', errors: [] });
    // A column that is matched wins over a typed value.
    const both = { ...body, fixed: { make: 'Test Works', model: 'Other' } };
    expect((await preview('vehicles', both)).json().results[0].action).toBe('create');
  });

  it('the import writes the good rows, marks their events, saves the matching and skips start codes', async () => {
    const res = await commit('vehicles', VEHICLES);
    const body = res.json();
    expect(body.runId).toEqual(expect.any(String));
    expect(body.counts.created).toBe(2);
    const v1 = await app.db.vehicle.findUniqueOrThrow({ where: { serial: 'IM-1' } });
    expect(v1).toMatchObject({ engineHours: 4_200, hasStartCode: false, startCodeEnc: null });
    expect(v1.annualTestExpiry?.toISOString().slice(0, 10)).toBe('2027-03-01');
    const v2 = await app.db.vehicle.findUniqueOrThrow({ where: { serial: 'IM-2' } });
    expect(v2.licenseNo).toBe('1234568');
    const created = await app.db.event.findFirstOrThrow({
      where: { vehicleId: v1.id, type: 'VEHICLE_CREATED' },
    });
    expect(created.importRunId).toBe(body.runId);
    const run = await app.db.importRun.findUniqueOrThrow({ where: { id: body.runId } });
    expect(run).toMatchObject({ target: 'vehicles', created: 2, updated: 0, skipped: 2 });
    const saved = await req(
      'GET',
      `/api/import/mapping?target=vehicles&signature=${encodeURIComponent(headerSignature(VEHICLES.headers))}`,
      admin,
    );
    expect(saved.json().mapping).toEqual(VEHICLES.mapping);
    const timeline = (await req('GET', `/api/events?vehicle=IM-1`, admin)).json();
    expect(timeline.items[0].imported).toBe(true);
  });

  it('importing again changes nothing, and a later sheet updates only the cells it fills', async () => {
    const again = (await commit('vehicles', VEHICLES)).json();
    expect(again.counts).toMatchObject({ created: 0, updated: 0 });
    expect(again.results[0]).toMatchObject({ key: 'IM-1', action: 'unchanged' });

    const hours = sheet('vehicles', ['serial', 'make', 'engine hours'], [['im-1', null, 4_350]]);
    const res = (await commit('vehicles', hours)).json();
    expect(res.results).toEqual([
      expect.objectContaining({ action: 'update', changes: ['engineHours'] }),
    ]);
    const v1 = await app.db.vehicle.findUniqueOrThrow({ where: { serial: 'IM-1' } });
    expect(v1).toMatchObject({ engineHours: 4_350, make: 'Test', model: 'Digger 30' });
  });

  it('a new vehicle still needs its type, make and model; a taken plate is a row error', async () => {
    const res = (
      await preview(
        'vehicles',
        sheet(
          'vehicles',
          ['serial', 'make', 'plate'],
          [
            ['IM-9', 'Test', null],
            ['IM-10', null, '1234568'],
          ],
        ),
      )
    ).json();
    expect(res.results[0].errors).toEqual([
      { field: 'type', code: 'required' },
      { field: 'model', code: 'required' },
    ]);
    expect(res.results[1].errors).toEqual([{ field: 'licenseNo', code: 'taken' }]);
  });
});

describe('importing records and equipment', () => {
  it('adds history rows, refuses unknown vehicles, and skips a row imported twice', async () => {
    const fuel = sheet(
      'fuel',
      ['כלי', 'תאריך', 'ליטרים', 'עלות'],
      [
        ['IM-1', '01/09/2026', 180, '₪ 1,260'],
        ['IM-1', '08/09/2026', 175, 1225],
        ['ZZ-404', '08/09/2026', 10, 70],
      ],
    );
    const first = (await commit('fuel', fuel)).json();
    expect(first.results.map((r: { action: string }) => r.action)).toEqual([
      'create',
      'create',
      'error',
    ]);
    expect(first.results[2].errors).toEqual([
      { field: 'serial', code: 'unknown', value: 'ZZ-404' },
    ]);
    const second = (await commit('fuel', fuel)).json();
    expect(second.results.map((r: { action: string }) => r.action)).toEqual([
      'duplicate',
      'duplicate',
      'error',
    ]);
    const v1 = await app.db.vehicle.findUniqueOrThrow({ where: { serial: 'IM-1' } });
    expect(await app.db.fuelEntry.count({ where: { vehicleId: v1.id } })).toBe(2);
    const events = await app.db.event.findMany({ where: { vehicleId: v1.id, type: 'FUEL_ADDED' } });
    expect(events.every((e) => e.importRunId === first.runId)).toBe(true);
  });

  it('reads malfunction words and movement places by their Hebrew names', async () => {
    const faults = sheet(
      'malfunctions',
      ['serial', 'date', 'תקלה', 'חומרה', 'סטטוס', 'תאריך תיקון'],
      [['IM-1', '02/09/2026', 'Track tension low', 'גבוהה', 'תוקן', '05/09/2026']],
    );
    const res = (await commit('malfunctions', faults)).json();
    expect(res.results[0]).toMatchObject({ action: 'create' });
    const m = await app.db.malfunction.findFirstOrThrow({
      where: { description: 'Track tension low' },
    });
    expect(m).toMatchObject({ severity: 'HIGH', state: 'RESOLVED' });

    const moves = sheet(
      'movements',
      ['serial', 'date', 'מ', 'אל'],
      [['IM-1', '06/09/2026', 'מגרש', 'אתר צפון']],
    );
    const move = (await commit('movements', moves)).json();
    expect(move.results[0]).toMatchObject({ action: 'create' });
  });

  it('adds equipment and puts a yard item on the sheet’s vehicle', async () => {
    const items = sheet(
      'equipment',
      ['פריט', 'סוג', 'מספר סידורי', 'משויך'],
      [
        ['Digging bucket 1.2 m³', 'כף', 'BK-T1', 'IM-1'],
        ['Breaker', 'פטיש', 'HB-T1', null],
      ],
    );
    const res = (await commit('equipment', items)).json();
    expect(res.results.map((r: { action: string }) => r.action)).toEqual(['create', 'create']);
    const bucket = await app.db.item.findFirstOrThrow({ where: { serial: 'BK-T1' } });
    const v1 = await app.db.vehicle.findUniqueOrThrow({ where: { serial: 'IM-1' } });
    expect(bucket).toMatchObject({ kind: 'bucket', currentVehicleId: v1.id });
    const again = (await commit('equipment', items)).json();
    expect(again.results.map((r: { action: string }) => r.action)).toEqual([
      'duplicate',
      'duplicate',
    ]);
  });
});

// Shaped like the sample sheets in docs/samples: plates instead of serials, Hebrew word forms,
// units in the cells and a totals row. All fake.
describe('sheets kept by hand', () => {
  it('finds the vehicle by plate or a loosely written serial, and skips the totals row', async () => {
    const service = sheet(
      'service',
      ['תאריך', 'מספר רישוי', 'תיאור העבודה', 'מוסך', 'עלות (₪)', 'ק"מ'],
      [
        [
          '12/03/2026 08:30',
          '12-345-68',
          'Oil and filters',
          'Test garage',
          '1,250 ₪',
          '61,240 ק"מ',
        ],
        ['14/03/2026', 'im 1', 'Bucket teeth', 'Test garage', 900, null],
        ['15/03/2026', '99-999-99', 'Brakes', 'Test garage', 400, null],
        ['סה"כ', null, null, null, 2550, null],
      ],
    );
    expect(service.mapping).toMatchObject({ serial: 1, date: 0, description: 2, cost: 4 });
    const res = (await commit('service', service)).json();
    expect(res.results.map((r: { action: string; key: string }) => [r.action, r.key])).toEqual([
      ['create', 'IM-2'],
      ['create', 'IM-1'],
      ['error', '99-999-99'],
      ['summary', null],
    ]);
    const v2 = await app.db.vehicle.findUniqueOrThrow({ where: { serial: 'IM-2' } });
    const record = await app.db.serviceRecord.findFirstOrThrow({ where: { vehicleId: v2.id } });
    expect(Number(record.cost)).toBe(1250);
    expect(record.odometerKm).toBe(61_240);
  });

  it('reads the word forms people write: גבוה, טופל, ביטוח חובה, לא תקין, a longer fluid name', async () => {
    const faults = sheet(
      'malfunctions',
      ['תאריך דיווח', 'כלי', 'תיאור התקלה', 'חומרה', 'סטטוס'],
      [['03/02/2026', 'IM-1', 'Boom cylinder leak', 'גבוה', 'טופל']],
    );
    expect((await commit('malfunctions', faults)).json().results[0].action).toBe('create');
    const fault = await app.db.malfunction.findFirstOrThrow({
      where: { description: 'Boom cylinder leak' },
    });
    expect(fault).toMatchObject({ severity: 'HIGH', state: 'RESOLVED' });

    const checks = sheet(
      'inspections',
      ['כלי', 'סוג בדיקה', 'תאריך בדיקה', 'בתוקף עד', 'תוצאה'],
      [['IM-1', 'ביטוח חובה', '01/01/2026', '31/12/2026', 'לא תקין']],
    );
    expect((await commit('inspections', checks)).json().results[0].action).toBe('create');
    const v1 = await app.db.vehicle.findUniqueOrThrow({ where: { serial: 'IM-1' } });
    expect(
      await app.db.inspection.findFirstOrThrow({ where: { vehicleId: v1.id, kind: 'INSURANCE' } }),
    ).toMatchObject({ passed: false });

    const oil = sheet(
      'fluids',
      ['תאריך', 'כלי', 'סוג שמן / נוזל', 'כמות (ליטר)'],
      [['01/03/2026', 'IM-1', 'שמן מנוע 15W40', "8 ל'"]],
    );
    expect((await commit('fluids', oil)).json().results[0].action).toBe('create');

    const moves = sheet(
      'movements',
      ['תאריך', 'כלי', 'מאתר', 'לאתר'],
      [['12/01/2026', 'IM-1', 'אתר צפון', "אתר א'"]],
    );
    expect(moves.mapping).toMatchObject({ fromLocation: 2, toLocation: 3 });
    expect((await commit('movements', moves)).json().results[0].action).toBe('create');
  });
});

// The layout of a real fleet sheet (2026-12-29), with made-up values: no make or model column,
// trade words for the type, one "km / hours" column, a next service as a reading, and places
// the lists don't have yet.
describe('a fleet sheet with its own words', () => {
  beforeAll(async () => {
    for (const t of [
      { code: 'tracked_excavator', nameEn: 'Tracked excavator', nameHe: 'מחפר זחלי' },
      { code: 'pickup', nameEn: 'Pickup', nameHe: 'טנדר' },
      { code: 'trailer', nameEn: 'Equipment trailer', nameHe: 'נגרר ציוד' },
    ])
      await app.db.vehicleType.upsert({
        where: { code: t.code },
        update: {},
        create: {
          ...t,
          category: t.code === 'tracked_excavator' ? 'EQUIPMENT' : 'ROAD',
          usageUnit: t.code === 'tracked_excavator' ? 'HOURS' : 'KM',
        },
      });
  });

  it('reads it, adds the new places, and puts each reading where the type counts it', async () => {
    const headers = [
      'סוג רכב',
      'שלדה',
      'רישוי',
      'Column 4',
      'מיקום',
      'ק"מ / שע"מ נוכחי',
      'ק"מ / שע"מ לטיפול הבא',
      'אחריות',
      'קמ',
    ];
    const rows: Cell[][] = [
      ['באגר', 'FAKEPIN01', '901-001', 'FS1', 'אתר בדיקה חדש', 1500, 2000, null, null],
      [
        'היילקס',
        null,
        '90100104',
        'FS2',
        'אתר בדיקה חדש',
        30_000,
        40_000,
        'בודק',
        '30500 נכון ל-1/12',
      ],
      ['נגרר סגור', 'FAKE123', '901-01-104', 'FS3', '-', null, null, null, null],
    ];
    const body = {
      fileName: 'fleet.xlsx',
      sheet: 'Sheet1',
      headers,
      mapping: guessMapping('vehicles', headers, rows),
      rows,
    };
    expect(body.mapping).toMatchObject({
      serial: 3,
      type: 0,
      usage: 5,
      nextService: 6,
      operatorName: 7,
      odometerKm: 8,
    });
    expect(body.mapping.warrantyExpiry).toBeNull();
    const res = (await commit('vehicles', { ...body, fixed: { make: 'Test' } })).json();
    expect(res.counts).toMatchObject({ created: 3, errors: 0 });
    expect(res.newValues).toEqual([{ list: 'locations', name: 'אתר בדיקה חדש' }]);
    const find = (serial: string) =>
      app.db.vehicle.findUniqueOrThrow({
        where: { serial },
        include: { type: true, location: true },
      });
    const [digger, pickup, trailer] = [await find('FS1'), await find('FS2'), await find('FS3')];
    expect(digger).toMatchObject({
      engineHours: 1500,
      nextServiceHours: 2000,
      odometerKm: null,
      model: 'באגר',
    });
    expect(digger.type.code).toBe('tracked_excavator');
    expect(digger.location?.nameHe).toBe('אתר בדיקה חדש');
    // A km column beside the shared one wins; the remark after the number is dropped.
    expect(pickup).toMatchObject({
      odometerKm: 30_500,
      nextServiceKm: 40_000,
      operatorName: 'בודק',
    });
    expect(pickup.type.code).toBe('pickup');
    // A trailer's chassis number isn't a 17-character VIN, and "-" is no place.
    expect(trailer).toMatchObject({ vin: 'FAKE123', locationId: null });
    expect(trailer.type.code).toBe('trailer');
  });

  it('skips rows of unticked checkboxes, adds a fluid it lacks, and reads "ללא" as no vehicle', async () => {
    const fluids = sheet(
      'fluids',
      ["מס' רישוי / מס''ד", 'תאריך', 'סוג שמן', 'כמות'],
      [
        ['FS1', '2026-11-02', 'נוזל בדיקה', '10 ליטר'],
        [null, null, null, false],
      ],
    );
    const res = (await commit('fluids', fluids)).json();
    expect(res.results.map((r: { action: string }) => r.action)).toEqual(['create']);
    expect(res.newValues).toEqual([{ list: 'fluidTypes', name: 'נוזל בדיקה' }]);
    const items = sheet(
      'equipment',
      ['מס"ד פנימי', 'סוג אביזר', 'מספר סידורי יצרן', 'צמוד לכלי (אופציונלי)'],
      [['FT-01', 'פטיש חציבה', 'FAKE-SN-1', 'ללא']],
    );
    expect((await commit('equipment', items)).json().counts).toMatchObject({
      created: 1,
      errors: 0,
    });
    const item = await app.db.item.findFirstOrThrow({ where: { serial: 'FAKE-SN-1' } });
    expect(item).toMatchObject({
      name: 'FT-01',
      kind: 'hydraulic_breaker',
      currentVehicleId: null,
    });
  });

  it('adds what was replaced to a service description, and reads "שם המבצע" as who did it', async () => {
    const history = sheet(
      'service',
      ['כלי', "מס' טיפול", 'סוג טיפול', 'תאריך טיפול', 'שע"מ', 'שם המבצע', 'מה הוחלף'],
      [['FS1', 'טיפול 1', 'טיפול 500', '02/11/26', 1600, 'מוסך בדיקה', 'פילטרים']],
    );
    expect(history.mapping).toMatchObject({
      serial: 0,
      description: 2,
      date: 3,
      engineHours: 4,
      vendor: 5,
      details: 6,
    });
    expect((await commit('service', history)).json().counts).toMatchObject({
      created: 1,
      errors: 0,
    });
    const v = await app.db.vehicle.findUniqueOrThrow({ where: { serial: 'FS1' } });
    const record = await app.db.serviceRecord.findFirstOrThrow({ where: { vehicleId: v.id } });
    expect(record).toMatchObject({
      description: 'טיפול 500 — פילטרים',
      vendor: 'מוסך בדיקה',
      engineHours: 1600,
    });
  });
});
